import type { DownloadTask, DownloadRequestResult } from '../../src/types/download';
import type { TorrentResult } from '../../src/types/torrent';
import { buildDownloadTask } from '../../src/utils/downloadIdentity.ts';
import { describeError } from '../../src/utils/errors.ts';
import { currentProfileId, runAsProfile, DEFAULT_PROFILE_ID } from '../profiles/profileContext.ts';
import {
  cancelBatch,
  createBatch,
  existingReason,
  nextItems,
  pauseBatch,
  pickSource,
  pruneBatches,
  recoverBatch,
  resumeBatch,
  retryBatch,
  settleBatch,
  summarise,
  type BatchDownloadRequest,
  type BatchItem,
  type BatchProgress,
  type DownloadBatch,
} from './batchPlan.ts';

export type { BatchDownloadRequest, BatchProgress, EpisodeRef, QualityPolicy } from './batchPlan.ts';

/**
 * Queues a whole season, a whole series or a hand-picked set of episodes from
 * one choice, and keeps that choice until the viewer dismisses it (issue #46).
 *
 * Downloading 100 episodes one at a time means 100 source searches and 100
 * picks. The viewer makes one decision, "get me this season at 1080p", and
 * the rest happens here, in the main process, so it keeps going when they
 * leave the detail page and carries on after a restart.
 *
 * Each episode is looked up on its own (its own sources, never another
 * episode's address), a few at a time, and handed to `DownloadService.request`
 * the moment it has a source, so the first episodes download while later ones
 * are still being looked up. From then on it is an ordinary download task:
 * pause, recovery and resume belong to the download queue, not here.
 */

/** What a lookup asks: one episode's own address and numbers. */
export interface BatchSourceQuery {
  mediaUrl: string;
  season?: number;
  episode?: number;
  titleOverride?: string;
  /** Goes on with a search that paused at enough links. */
  scope?: 'all';
  continuation?: 'more';
}

/** The slice of the content service a batch needs. */
export interface BatchSourceLookup {
  getSources(
    request: BatchSourceQuery,
    onProgress?: undefined,
    options?: { signal?: AbortSignal }
  ): Promise<{ sources: TorrentResult[]; emptyReason?: string; walk?: { stoppedBy: string } }>;
}

/** The slice of the download service a batch needs. */
export interface BatchDownloadQueue {
  getTasks(): DownloadTask[];
  request(task: DownloadTask): Promise<DownloadRequestResult>;
}

/** The slice of the datastore a batch needs. Shared across profiles, like downloads. */
export interface BatchStore {
  getObject<T>(key: string, defaultValue?: T | null): T | null;
  setObject<T>(key: string, value: T): void;
}

export interface BatchDownloaderOptions {
  /**
   * Episodes looked up at once, across every batch. Small on purpose: these
   * are searches against the provider sites the app depends on, and a season
   * fired all at once gets the viewer rate-limited by them.
   */
  concurrency?: number;
  /** Least time between starting two lookups. */
  spacingMs?: number;
  /** How long state changes wait before being written, so a burst is one write. */
  saveDelayMs?: number;
  now?: () => number;
}

export const BATCH_STORE_KEY = 'download_batch_list';

export class BatchDownloader {
  private readonly content: BatchSourceLookup;
  private readonly downloads: BatchDownloadQueue;
  private readonly store: BatchStore | null;
  private readonly concurrency: number;
  private readonly spacingMs: number;
  private readonly saveDelayMs: number;
  private readonly now: () => number;

  private notify: ((progress: BatchProgress) => void) | null = null;
  private batches = new Map<string, DownloadBatch>();
  /** Lookups in flight, by `batchId|itemKey`, so pause and cancel can abort them. */
  private inFlight = new Map<string, AbortController>();
  private lastStart = Number.NEGATIVE_INFINITY;
  private pumpTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private sequence = 0;
  private disposed = false;

  constructor(
    content: BatchSourceLookup,
    downloads: BatchDownloadQueue,
    store: BatchStore | null = null,
    options: BatchDownloaderOptions = {}
  ) {
    this.content = content;
    this.downloads = downloads;
    this.store = store;
    this.concurrency = Math.max(1, options.concurrency ?? 2);
    this.spacingMs = Math.max(0, options.spacingMs ?? 600);
    this.saveDelayMs = Math.max(0, options.saveDelayMs ?? 1000);
    this.now = options.now ?? Date.now;
  }

  public setNotifier(notify: (progress: BatchProgress) => void): void {
    this.notify = notify;
  }

  /**
   * Reads kept batches and carries on with any that were running. Called once,
   * after the download queue has loaded, so skip checks see its tasks.
   */
  public load(): void {
    const saved = this.store?.getObject<DownloadBatch[]>(BATCH_STORE_KEY, []) ?? [];
    for (const raw of Array.isArray(saved) ? saved : []) {
      if (!raw?.id || !Array.isArray(raw.items)) continue;
      this.batches.set(raw.id, recoverBatch(raw));
    }
    this.pump();
  }

  /** Every kept batch, newest first. */
  public getBatches(): BatchProgress[] {
    return [...this.batches.values()].sort((a, b) => b.createdAt - a.createdAt).map(summarise);
  }

  /** Batches still looking up episodes (running or paused). */
  public getActive(): BatchProgress[] {
    return this.getBatches().filter((b) => !b.finished);
  }

  /**
   * Starts a batch and answers at once with its first summary. Lookups run in
   * the background; progress arrives through the notifier.
   */
  public start(request: BatchDownloadRequest): BatchProgress {
    const now = this.now();
    const id = `batch-${now.toString(36)}-${(++this.sequence).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const batch = createBatch(request, { id, now, profileId: currentProfileId() });
    this.batches.set(id, batch);
    this.changed(batch);
    this.pump();
    return summarise(batch);
  }

  public cancel(batchId: string): boolean {
    const batch = this.batches.get(batchId);
    if (!batch || batch.status === 'finished' || batch.status === 'cancelled') return false;
    this.abortLookups(batchId);
    cancelBatch(batch, this.now());
    this.changed(batch);
    return true;
  }

  public pause(batchId: string): boolean {
    const batch = this.batches.get(batchId);
    if (!batch || batch.status !== 'running') return false;
    this.abortLookups(batchId);
    pauseBatch(batch, this.now());
    this.changed(batch);
    return true;
  }

  public resume(batchId: string): boolean {
    const batch = this.batches.get(batchId);
    if (!batch || !resumeBatch(batch, this.now())) return false;
    this.changed(batch);
    this.pump();
    return true;
  }

  /** Looks up again the episodes that got no download, or only those in `keys`. */
  public retry(batchId: string, keys?: string[]): number {
    const batch = this.batches.get(batchId);
    if (!batch) return 0;
    const count = retryBatch(batch, this.now(), keys ? new Set(keys) : undefined);
    if (count > 0) {
      this.changed(batch);
      this.pump();
    }
    return count;
  }

  /** Forgets a finished or cancelled batch. Its downloads are untouched. */
  public dismiss(batchId: string): boolean {
    const batch = this.batches.get(batchId);
    if (!batch || (batch.status !== 'finished' && batch.status !== 'cancelled')) return false;
    this.batches.delete(batchId);
    this.scheduleSave();
    return true;
  }

  /** Writes now; for quit. */
  public flush(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    this.save();
  }

  /**
   * Stops timers and lookups and writes state. A lookup cut off here is
   * written as pending (`recoverBatch` on the next load), so it runs again.
   */
  public dispose(): void {
    this.disposed = true;
    if (this.pumpTimer) clearTimeout(this.pumpTimer);
    this.pumpTimer = null;
    for (const controller of this.inFlight.values()) controller.abort();
    this.inFlight.clear();
    this.flush();
  }

  /** Starts lookups up to the limit, spaced out. */
  private pump(): void {
    if (this.disposed || this.pumpTimer) return;
    if (this.inFlight.size >= this.concurrency) return;
    const next = nextItems([...this.batches.values()], 1);
    if (next.length === 0) return;

    const wait = this.lastStart + this.spacingMs - this.now();
    if (wait > 0) {
      this.pumpTimer = setTimeout(() => {
        this.pumpTimer = null;
        this.pump();
      }, wait);
      return;
    }
    const { batch, item } = next[0];
    this.lastStart = this.now();
    void this.lookUp(batch, item);
    this.pump();
  }

  private async lookUp(batch: DownloadBatch, item: BatchItem): Promise<void> {
    const flightKey = `${batch.id}|${item.key}`;
    const controller = new AbortController();
    this.inFlight.set(flightKey, controller);
    item.state = 'resolving';
    item.attempts++;
    this.changed(batch);

    // Run as whoever started the batch: after a restart there is no IPC
    // context, and the download's history row belongs to them.
    await runAsProfile(batch.profileId ?? DEFAULT_PROFILE_ID, async () => {
      try {
        // Checked now, not when the batch began: episodes queued or finished
        // since (by this batch or by hand) count.
        if (batch.skipExisting) {
          const reason = existingReason(batch, item, this.downloads.getTasks());
          if (reason) {
            this.settle(batch, item, 'skipped', reason);
            return;
          }
        }

        const query = { mediaUrl: item.url, season: item.season, episode: item.episode, titleOverride: batch.title };
        const pick = (sources: TorrentResult[] | undefined) => pickSource(
          sources,
          item.maxResolution ?? batch.maxResolution,
          batch.qualityPolicy,
          item.language ?? batch.language ?? 'all',
          batch.languagePolicy ?? 'prefer'
        );
        let response = await this.content.getSources(query, undefined, { signal: controller.signal });
        if (!this.stillWanted(batch, item, controller)) return;
        let choice = pick(response?.sources);
        // The search pauses at enough links. None of them is what was asked for:
        // go on with the providers not asked yet, until one is or all have answered.
        while (!choice.source && response?.walk?.stoppedBy === 'enough') {
          response = await this.content.getSources(
            { ...query, scope: 'all', continuation: 'more' }, undefined, { signal: controller.signal }
          );
          if (!this.stillWanted(batch, item, controller)) return;
          choice = pick(response?.sources);
        }
        if (!choice.source) {
          const reason =
            (response?.sources?.length ?? 0) === 0 && response?.emptyReason ? response.emptyReason : choice.reason;
          this.settle(batch, item, 'unavailable', reason ?? 'No source matched.');
          return;
        }

        const task = buildTask(batch, item, choice.source);
        if (!task) {
          this.settle(batch, item, 'failed', 'That source carries no address to download from.');
          return;
        }
        /**
         * `request`, not `enqueue`: running a season again after a few
         * episodes failed is the common case, and this way the ones already
         * on disk are recognised and the failed ones recovered rather than
         * duplicated. Once asked, the task exists whatever happens to the
         * batch meanwhile, so its outcome is recorded either way.
         */
        const result = await this.downloads.request(task);
        if (!result.ok) {
          this.settle(batch, item, 'failed', result.error || result.message || 'The download could not be queued.');
          return;
        }
        item.taskId = result.taskId ?? task.id;
        item.resolution = choice.source.parsed?.resolution || undefined;
        item.note = choice.note;
        if (result.action === 'completed') this.settle(batch, item, 'skipped', 'Already downloaded.');
        else if (result.action === 'cancelled') this.settle(batch, item, 'cancelled', result.message);
        else this.settle(batch, item, 'queued');
      } catch (error) {
        if (!this.stillWanted(batch, item, controller)) return;
        this.settle(batch, item, 'failed', describeError(error));
      } finally {
        if (this.inFlight.get(flightKey) === controller) this.inFlight.delete(flightKey);
        this.pump();
      }
    });
  }

  /**
   * Whether a lookup's answer still counts. Pause puts the episode back to
   * pending and cancel marks it cancelled, both before the answer arrives;
   * either way the answer is dropped.
   */
  private stillWanted(batch: DownloadBatch, item: BatchItem, controller: AbortController): boolean {
    return (
      !controller.signal.aborted &&
      this.batches.get(batch.id) === batch &&
      batch.status === 'running' &&
      item.state === 'resolving'
    );
  }

  private settle(batch: DownloadBatch, item: BatchItem, state: BatchItem['state'], reason?: string): void {
    item.state = state;
    item.reason = reason;
    batch.updatedAt = this.now();
    settleBatch(batch, this.now());
    this.changed(batch);
  }

  private abortLookups(batchId: string): void {
    for (const [key, controller] of this.inFlight) {
      if (key.startsWith(`${batchId}|`)) {
        controller.abort();
        this.inFlight.delete(key);
      }
    }
  }

  private changed(batch: DownloadBatch): void {
    this.scheduleSave();
    try {
      this.notify?.(summarise(batch));
    } catch {
      // A dead renderer must not stop a running batch.
    }
  }

  private scheduleSave(): void {
    if (!this.store || this.saveTimer || this.disposed) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.save();
    }, this.saveDelayMs);
  }

  private save(): void {
    if (!this.store) return;
    const kept = pruneBatches([...this.batches.values()], this.now());
    if (kept.length !== this.batches.size) {
      this.batches = new Map(kept.map((b) => [b.id, b]));
    }
    this.store.setObject(BATCH_STORE_KEY, kept);
  }
}

/**
 * One episode's task, built exactly as a single download would be, so its
 * identity matches a press of Download on that episode.
 */
function buildTask(batch: DownloadBatch, item: BatchItem, source: TorrentResult): DownloadTask | null {
  return buildDownloadTask(source, {
    title: batch.title,
    parentTitle: batch.parentTitle || batch.title,
    episodeTitle: item.name || (item.episode !== undefined ? `Episode ${item.episode}` : undefined),
    mediaUrl: item.url,
    parentMediaUrl: batch.parentUrl,
    providerName: batch.providerName || source.providerName || source.indexerName,
    posterUrl: batch.posterUrl,
    season: item.season,
    episode: item.episode,
    mediaType: batch.mediaType,
    year: batch.year,
  });
}
