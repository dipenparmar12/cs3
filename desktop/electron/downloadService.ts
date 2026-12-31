import { etaSeconds, smoothSpeed } from './download/progressSmoothing.ts';
import { AttemptTokens } from './download/attemptTokens.ts';
import { CompletedMedia } from './media/completedMedia.ts';
import fs from 'fs';
import path from 'path';
import type { DownloadRequestResult, DownloadTask, DownloadTidyPlan, DownloadTidyResult } from '../src/types/download';
import { DownloadAction, DownloadState, isFinishedFile } from '../src/types/download';
import {
  downloadTaskId,
  downloadVariantKey,
  variantFromSource,
  variantFromTask,
} from '../src/utils/downloadIdentity.ts';
import { formatInfoFileSize } from '../src/utils/format.ts';
import { keptResolution } from '../src/utils/sourceQuality.ts';
import { historyEventForTask } from '../src/utils/historyEvent.ts';
import type { DatastoreManager } from './datastore';
import {
  clampConcurrency,
  DEFAULT_DOWNLOAD_CONCURRENCY,
  DOWNLOAD_CONCURRENCY_KEY,
} from './download/concurrency.ts';
import type { Aria2Engine } from './aria2Engine';
import { MediaDownloadResolver } from './mediaDownloadResolver';
import { YtDlpEngine } from './ytdlpEngine';
import { startHttpDownload } from './httpDownloader';
import { containersAgree, overlapWindow, planResume } from './download/resumePlan.ts';
import { fetchRemoteWindow, readLocalWindow } from './download/resumeWindow.ts';
import { completedFileState } from './download/fileState.ts';
import { reconcileRestoredTask, wasRunning } from './download/restoredTask.ts';
import type { TorrentEngine } from './torrent/torrentEngine';
import { isInside } from './storage/appStorage.ts';
import type { ContentService } from './contentService';
import type { AnalyticsSink } from './pluginManager';
import type { TorrentResult } from '../src/types/torrent';
import type { HistoryStore } from './cs3/historyStore';
import type { HistoryAction, HistoryStatus } from '../src/types/history';
import { isPrivateSession } from './cs3/privacyMode.ts';
import { currentProfileId, DEFAULT_PROFILE_ID, runAsProfile } from './profiles/profileContext.ts';
import { scopedLogger } from './logging/logger.ts';
import { redactUrl } from './logging/redact.ts';
import { describeError } from '../src/utils/errors.ts';
import { companionPath, languageTag, vttToSrt } from './subtitles/companion.ts';

const log = scopedLogger('download');

/**
 * The download queue, across every kind of source the app can play.
 *
 * There are four transport shapes and each needs a different engine, which is
 * the whole reason this class exists:
 *
 *  | Source                | Engine            | Why                            |
 *  |-----------------------|-------------------|--------------------------------|
 *  | magnet / infohash     | `TorrentEngine`   | reuses pieces already streamed |
 *  | HLS (`.m3u8`) / DASH  | `yt-dlp`          | segments must be concatenated  |
 *  | progressive HTTP      | `aria2c`          | multi-connection, fast         |
 *  | progressive HTTP      | built-in fallback | aria2c is optional             |
 *
 * Previously only the first and third worked: HLS failed with a message, and
 * the built-in fallback lost the file on pause. Every row now completes, resumes
 * and reports progress the same way.
 */


/**
 * Progress alone is written to disk at most this often (AUDIT-0020). Every
 * state change is written at once. Resuming reads the `.part` file, never the
 * stored byte count, so a crash costs only the progress figure shown.
 */
const PROGRESS_CHECKPOINT_MS = 30_000;
/** Progress pushes to the window are coalesced to one per this interval. */
const PROGRESS_PUSH_MS = 250;

const withoutExtension = (file: string) => file.slice(0, file.length - path.extname(file).length);

/** Anything a running transfer needs to be able to stop. */
interface ActiveHandle {
  cancel(): void;
}

export class DownloadService {
  private datastore: DatastoreManager;
  private aria2: Aria2Engine;
  private ytdlp = new YtDlpEngine();
  private resolver: MediaDownloadResolver;
  private torrentEngine: TorrentEngine | null = null;
  private contentService: ContentService | null = null;
  /** Fetches a subtitle as WebVTT; injected so this module stays free of the subtitle service. */
  private subtitleFetcher: ((url: string) => Promise<string>) | null = null;
  private fileCheck?: Promise<void>;
  private queue: Map<string, DownloadTask> = new Map();
  public readonly completedMedia = new CompletedMedia(this.queue);
  private gidToTaskId: Map<string, string> = new Map();
  /** taskId → infoHash, for downloads served by the torrent engine. */
  private torrentTasks: Map<string, string> = new Map();
  /** Which file of its torrent each task downloads (season packs share a torrent). */
  private torrentTaskFile: Map<string, number | undefined> = new Map();
  /** taskId → canceller, for the built-in HTTP downloader and yt-dlp. */
  private handles: Map<string, ActiveHandle> = new Map();
  private pollInterval: NodeJS.Timeout | null = null;
  /** Set by `stop()`; a start that finishes after quit leaves polling off. */
  private stopped = false;
  private onProgressCallback?: (tasks: DownloadTask[]) => void;
  private lastPersistAt = 0;
  private pushTimer: NodeJS.Timeout | null = null;
  private pushedAt = 0;
  /** Where download outcomes are counted, when the host supplies a store. */
  private analytics: AnalyticsSink | null = null;
  /** Where user download events and history records are persisted. */
  private historyStore: HistoryStore | null = null;

  /** Wired by `main.ts`; download outcomes are counted from here onwards. */
  public setAnalytics(sink: AnalyticsSink): void {
    this.analytics = sink;
  }

  public setHistoryStore(sink: HistoryStore): void {
    this.historyStore = sink;
  }

  public recordHistory(
    task: DownloadTask,
    action: HistoryAction,
    status: HistoryStatus,
    failureReason?: string
  ): void {
    if (!this.historyStore || task.isPrivate || isPrivateSession()) return;
    try {
      const store = this.historyStore;
      runAsProfile(task.profileId ?? DEFAULT_PROFILE_ID, () =>
        store.record(historyEventForTask(task, action, status, failureReason))
      );
    } catch (e) {
      console.warn('[downloadService] Failed to record history event:', e);
    }
  }

  constructor(datastore: DatastoreManager, aria2: Aria2Engine) {
    this.datastore = datastore;
    this.aria2 = aria2;
    this.resolver = new MediaDownloadResolver(aria2);
    this.maxConcurrent = clampConcurrency(
      datastore.getInt(DOWNLOAD_CONCURRENCY_KEY, DEFAULT_DOWNLOAD_CONCURRENCY, true)
    );
    this.loadQueueFromStorage();
  }

  /**
   * Transfers running at once (Downloads at once, 1 to 6, default 3). A season
   * batch queues dozens of episodes; starting them all would open dozens of
   * swarms and split the bandwidth so finely that nothing finishes.
   */
  private maxConcurrent: number;

  public getMaxConcurrent(): number {
    return this.maxConcurrent;
  }

  /**
   * Raising the limit starts waiting tasks at once. Lowering it stops nothing:
   * transfers already running finish, and no new one starts until the count
   * is under the new limit.
   */
  public setMaxConcurrent(value: number): number {
    this.maxConcurrent = clampConcurrency(value);
    this.datastore.setInt(DOWNLOAD_CONCURRENCY_KEY, this.maxConcurrent, true);
    this.pump();
    return this.maxConcurrent;
  }

  public setContentService(contentService: ContentService): void {
    this.contentService = contentService;
  }

  /**
   * Torrent downloads reuse the streaming engine rather than aria2.
   *
   * aria2 can handle magnets, but routing them through the engine means a title
   * the user is already streaming continues from the pieces it has instead of
   * restarting the transfer from zero in a second client.
   */
  public setTorrentEngine(engine: TorrentEngine): void {
    this.torrentEngine = engine;
  }

  private static isMagnet(url: string): boolean {
    return url.startsWith('magnet:') || /^[a-f0-9]{40}$/i.test(url);
  }

  private static isSegmented(task: DownloadTask): boolean {
    const url = task.link?.url ?? '';
    const clean = url.split(/[?#]/)[0].toLowerCase();
    return (
      Boolean(task.link?.isM3u8) ||
      Boolean(task.link?.isDash) ||
      clean.endsWith('.m3u8') ||
      clean.endsWith('.m3u') ||
      clean.endsWith('.mpd') ||
      /\/(getm3u8|m3u8|hls|dash|mpd)\b/i.test(clean) ||
      /[?&]format=(m3u8|hls|dash)/i.test(url)
    );
  }

  private loadQueueFromStorage(): void {
    const saved = this.datastore.getObject<DownloadTask[]>('download_queue_list', []);
    if (!saved || !Array.isArray(saved)) return;

    for (const task of saved) {
      // Nothing is running after a restart; see wasRunning.
      if (wasRunning(task.state)) {
        task.state = DownloadState.Paused;
        task.downloadSpeed = 0;
        task.etaSeconds = 0;
      }
      /**
       * Queues written before downloads had a variant identity are given one
       * from what they already carry. The id is left alone: rewriting it would
       * orphan the `.part` file beside it and lose the bytes already fetched.
       */
      if (!task.variantKey) task.variantKey = downloadVariantKey(variantFromTask(task));
      task.resolution = keptResolution(task.resolution, task.link?.name);
      this.queue.set(task.id, task);
    }
  }

  private saveQueueToStorage(): void {
    const list = Array.from(this.queue.values());
    this.datastore.setObject('download_queue_list', list);
    this.lastPersistAt = Date.now();
    this.announce();
  }

  /**
   * Bytes and speed changed, nothing else. Each tick used to rewrite the whole
   * datastore (megabytes) and push the list once per running task.
   */
  private publishProgress(): void {
    if (Date.now() - this.lastPersistAt >= PROGRESS_CHECKPOINT_MS) {
      this.saveQueueToStorage();
      return;
    }
    this.announce();
  }

  /**
   * Sends the list to the window: at once after a quiet moment, else with what
   * else changes meanwhile. It is the whole list, so a season of a thousand
   * sent on each of its thousand additions froze the window for a minute.
   */
  private announce(): void {
    if (this.pushTimer) return;
    const send = () => {
      this.pushTimer = null;
      this.pushedAt = Date.now();
      this.onProgressCallback?.(Array.from(this.queue.values()));
    };
    const wait = this.pushedAt + PROGRESS_PUSH_MS - Date.now();
    if (wait <= 0) send();
    else this.pushTimer = setTimeout(send, wait);
  }

  public setProgressCallback(cb: (tasks: DownloadTask[]) => void): void {
    this.onProgressCallback = cb;
  }

  public async start(): Promise<void> {
    await this.aria2.start();
    // Quit can arrive while aria2 is still starting; polling must not begin after it.
    if (this.stopped) return;
    this.startPolling();
  }

  private startPolling(): void {
    if (this.pollInterval) clearInterval(this.pollInterval);
    this.pollInterval = setInterval(async () => {
      await this.pollStatus();
    }, 1000);
  }

  private async pollStatus(): Promise<void> {
    await this.pollTorrentTasks();
    await this.pollAria2Tasks();
    // Slots free up as transfers finish; pumping here is what turns a queue of
    // 40 episodes into 3 running and 37 waiting rather than 40 stalled.
    this.pump();
  }

  private async pollAria2Tasks(): Promise<void> {
    if (!this.aria2.isRunning()) return;

    for (const [gid, taskId] of this.gidToTaskId.entries()) {
      try {
        const status = await this.aria2.getStatus(gid);
        const task = this.queue.get(taskId);
        if (!task) {
          this.gidToTaskId.delete(gid);
          continue;
        }

        const before = task.state;
        task.bytesDownloaded = status.completedLength;
        // aria2 reports 0 until the server has answered; an unknown size is
        // not a reason to forget the one already known.
        if (status.totalLength > 0) task.totalBytes = status.totalLength;
        task.downloadSpeed = smoothSpeed(task.downloadSpeed, status.downloadSpeed);
        task.etaSeconds = etaSeconds(status.completedLength, task.totalBytes, task.downloadSpeed);

        if (status.status === 'complete') {
          /**
           * `complete`, not `completed` — see `Aria2Progress.status`. The old
           * spelling matched nothing aria2 sends, so every finished aria2
           * transfer stayed `Downloading` at 100% for the life of the session.
           */
          this.gidToTaskId.delete(gid);
          this.finalizeCompletion(task, status.totalLength);
        } else if (status.status === 'removed') {
          /**
           * Removed out from under us — an aria2 restart, or a `remove` we did
           * not initiate. Left unhandled this was the second way a task could
           * stick: the gid is gone, so no further poll will ever change it.
           */
          this.gidToTaskId.delete(gid);
          if (task.state === DownloadState.Downloading) {
            this.markFailed(task, 'The transfer was removed from the download engine.');
          }
        } else if (status.status === 'paused') {
          // Paused inside aria2 (not through us) must still show as paused.
          if (task.state === DownloadState.Downloading) task.state = DownloadState.Paused;
        } else if (status.status === 'error') {
          const isRangeError =
            status.errorMessage &&
            /range|invalid range|416/i.test(status.errorMessage);
          if (isRangeError) {
            console.warn(
              `[downloads] aria2 range error (${status.errorMessage}); falling back to HTTP downloader for task ${taskId}`
            );
            this.gidToTaskId.delete(gid);
            this.startHttpTask(task);
            continue;
          }
          // Through markFailed, as HTTP and yt-dlp failures are: an expired
          // link is refreshed, the failure recorded and the slot freed
          // (AUDIT-0021). It used to go straight to Failed.
          this.gidToTaskId.delete(gid);
          if (task.state === DownloadState.Downloading) {
            void this.markFailed(task, status.errorMessage || 'aria2 transfer error');
          }
        }

        if (task.state !== before) this.saveQueueToStorage();
        else this.publishProgress();
      } catch {
        // A single failed status poll is not worth surfacing; the next tick retries.
      }
    }
  }

  private async pollTorrentTasks(): Promise<void> {
    if (!this.torrentEngine || this.torrentTasks.size === 0) return;

    let changed = false;
    let stateChanged = false;
    for (const [taskId, infoHash] of this.torrentTasks.entries()) {
      const task = this.queue.get(taskId);
      if (!task) {
        this.torrentTasks.delete(taskId); this.torrentTaskFile.delete(taskId);
        continue;
      }

      const stats = await this.torrentEngine.getStats(infoHash, this.torrentTaskFile.get(taskId));
      if (!stats) continue;

      const before = task.state;
      task.bytesDownloaded = stats.downloaded;
      task.totalBytes = stats.fileSize;
      task.downloadSpeed = stats.isPaused ? 0 : smoothSpeed(task.downloadSpeed, stats.downloadSpeed);
      // This file's remaining bytes, not the torrent's `timeRemaining`.
      task.etaSeconds = etaSeconds(stats.downloaded, stats.fileSize, task.downloadSpeed);

      if (stats.error) {
        task.state = DownloadState.Failed;
        task.errorMessage = stats.error;
        this.torrentTasks.delete(taskId); this.torrentTaskFile.delete(taskId);
      } else if (stats.progress >= 1) {
        this.torrentTasks.delete(taskId); this.torrentTaskFile.delete(taskId);
        this.finalizeCompletion(task, stats.fileSize);
      } else if (stats.isStalled && !stats.isPaused) {
        // Say so rather than showing 0 B/s forever with no explanation.
        task.errorMessage = `No data for ${Math.round(stats.stalledMs / 1000)}s — the swarm may be dead.`;
        task.state = DownloadState.Downloading;
      } else {
        task.errorMessage = undefined;
        task.state = stats.isPaused ? DownloadState.Paused : DownloadState.Downloading;
      }
      changed = true;
      if (task.state !== before) stateChanged = true;
    }

    if (stateChanged) this.saveQueueToStorage();
    else if (changed) this.publishProgress();
  }

  // --- queueing ------------------------------------------------------------

  private activeCount(): number {
    let count = 0;
    for (const task of this.queue.values()) {
      if (task.state === DownloadState.Downloading) count++;
    }
    return count;
  }

  /** Promotes queued tasks into running ones while there is capacity. */
  private pump(): void {
    let free = this.maxConcurrent - this.activeCount();
    if (free <= 0) return;

    for (const task of this.queue.values()) {
      if (free <= 0) break;
      if (task.state !== DownloadState.Queued) continue;

      free--;
      void this.startTask(task);
    }
  }

  /**
   * The task already holding this variant, if there is one.
   *
   * Keyed on the variant rather than the title, which is the whole fix: the
   * 2160p and the 1080p release of one film are two entries here, and pressing
   * Download on the second no longer finds the first.
   */
  public findByVariant(variantKey: string): DownloadTask | undefined {
    if (!variantKey) return undefined;
    for (const task of this.queue.values()) {
      if ((task.variantKey ?? downloadVariantKey(variantFromTask(task))) === variantKey) {
        return task;
      }
    }
    return undefined;
  }

  /**
   * A path nothing else uses: no other download in the list, and nothing on
   * disk. The disk matters since a finished film can be removed from the list
   * and stay in its folder; downloading it again used to write over it.
   *
   * Compared without the extension: `Film.mkv` and `Film.mp4` would share their
   * info files.
   */
  private claimTargetPath(task: DownloadTask): string {
    const wanted = this.wantedPath(task);
    return this.freePath(task, withoutExtension(wanted), path.extname(wanted));
  }

  /** Its name in today's layout, whether or not something has that name already. */
  private wantedPath(task: DownloadTask): string {
    const plain = this.resolver.generateTargetFilePath(task);
    return this.isOtherSeries(task, path.dirname(plain)) ? this.resolver.generateTargetFilePath(task, true) : plain;
  }

  /** `<place><ext>`, with a number when a file or another download has that name. */
  private freePath(task: DownloadTask, place: string, ext: string, planned: ReadonlySet<string> = new Set()): string {
    const dir = path.dirname(place);
    const stem = path.basename(place);
    const taken = new Set<string>(planned);
    for (const other of this.queue.values()) {
      for (const file of [other.id === task.id ? undefined : other.targetFilePath, other.replaces]) {
        if (file) taken.add(withoutExtension(file).toLowerCase());
      }
    }
    let onDisk: string[] = [];
    try {
      onDisk = fs.readdirSync(dir).map((name) => name.toLowerCase());
    } catch {
      // No such folder yet: nothing in it.
    }
    const isFree = (name: string) =>
      !taken.has(path.join(dir, name).toLowerCase()) && !onDisk.some((entry) => entry.startsWith(`${name.toLowerCase()}.`));
    for (let n = 1; ; n++) {
      const name = n === 1 ? stem : `${stem} (${n})`;
      if (isFree(name)) return path.join(dir, name + ext);
    }
  }

  /** Where a finished download belongs, or undefined when it is there; a number after its name is no reason to move. */
  private tidyPath(task: DownloadTask, planned?: ReadonlySet<string>): string | undefined {
    const at = withoutExtension(task.targetFilePath).toLowerCase();
    const place = withoutExtension(this.wantedPath(task));
    const wanted = place.toLowerCase();
    if (at === wanted || (at.startsWith(`${wanted} (`) && /^ \(\d+\)$/.test(at.slice(wanted.length)))) return undefined;
    return this.freePath(task, place, path.extname(task.targetFilePath), planned);
  }

  /** What `tidy` would move: finished files from before one folder per title (issue #110). */
  public tidyPlan(): DownloadTidyPlan {
    const folder = path.resolve(this.resolver.getDefaultDirectory());
    const plan: DownloadTidyPlan = { folder, moves: [], torrents: 0, elsewhere: 0 };
    const planned = new Set<string>();
    for (const task of this.queue.values()) {
      if (task.state !== DownloadState.Completed || !fs.existsSync(task.targetFilePath)) continue;
      const to = this.tidyPath(task, planned);
      if (!to) continue;
      if (DownloadService.isMagnet(task.link.url)) plan.torrents++;
      else if (!isInside(folder, path.resolve(task.targetFilePath))) plan.elsewhere++;
      else {
        planned.add(withoutExtension(to).toLowerCase());
        plan.moves.push({ id: task.id, from: path.relative(folder, task.targetFilePath), to: path.relative(folder, to) });
      }
    }
    return plan;
  }

  /** The last tidying, for its Undo. */
  private tidied: Array<{ task: DownloadTask; from: string; to: string }> = [];

  /** Moves them, each with what stands beside it. A file that is open stays, whole, where it was. */
  public async tidy(): Promise<DownloadTidyResult> {
    this.tidied = [];
    const stayed: string[] = [];
    for (const { id } of this.tidyPlan().moves) {
      const task = this.queue.get(id);
      if (task?.state !== DownloadState.Completed) continue;
      const from = task.targetFilePath;
      const to = this.tidyPath(task);
      if (!to) continue;
      if (await this.moveWithCompanions(task, from, to)) this.tidied.push({ task, from, to });
      else stayed.push(path.basename(from));
    }
    if (this.tidied.length > 0) this.saveQueueToStorage();
    log.info('downloads_tidied', { moved: this.tidied.length, stayed: stayed.length });
    return { moved: this.tidied.length, stayed };
  }

  /** Puts back what the last `tidy` moved and what has not been changed since. */
  public async untidy(): Promise<DownloadTidyResult> {
    const stayed: string[] = [];
    let moved = 0;
    for (const { task, from, to } of this.tidied.splice(0).reverse()) {
      if (this.queue.get(task.id) !== task || task.targetFilePath !== to) continue;
      if (!fs.existsSync(from) && (await this.moveWithCompanions(task, to, from))) moved++;
      else stayed.push(path.basename(to));
    }
    if (moved > 0) this.saveQueueToStorage();
    return { moved, stayed };
  }

  /** The film first: if it cannot move, nothing does. */
  private async moveWithCompanions(task: DownloadTask, from: string, to: string): Promise<boolean> {
    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });
      await fs.promises.rename(from, to);
    } catch (error) {
      log.warn('download_tidy_stayed', { mediaTitle: task.title, error: describeError(error) });
      this.removeEmptyFolders(path.dirname(to));
      return false;
    }
    task.targetFilePath = to;
    for (const name of this.beside(task, from)) {
      const rest = name.slice(path.basename(withoutExtension(from)).length);
      const target = withoutExtension(to) + rest;
      try {
        fs.renameSync(path.join(path.dirname(from), name), target);
        if (/\.info\.(json|txt)$/.test(name)) this.correctInfoFile(target, from, to);
      } catch {
        // Its film has moved and plays; this one is found by hand in the old folder.
      }
    }
    const stat = fs.statSync(to);
    this.completedMedia.remember(task, stat, stat.size);
    this.removeEmptyFolders(path.dirname(from));
    return true;
  }

  /** Everything named after this file and after no other download: info files, subtitles, also the viewer's own. */
  private beside(task: DownloadTask, file: string): string[] {
    const dir = path.dirname(file);
    const stem = `${path.basename(withoutExtension(file))}.`.toLowerCase();
    const others = [...this.queue.values()]
      .filter((other) => other !== task && path.dirname(other.targetFilePath) === dir)
      .map((other) => `${path.basename(withoutExtension(other.targetFilePath))}.`.toLowerCase())
      .filter((other) => other.startsWith(stem));
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => name.toLowerCase().startsWith(stem) && !others.some((other) => name.toLowerCase().startsWith(other)));
  }

  /** The info files name the film's place; the rest of them, and when it was downloaded, stays. */
  private correctInfoFile(file: string, from: string, to: string): void {
    const inJson = (value: string) => JSON.stringify(value).slice(1, -1);
    const text = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, text.replaceAll(inJson(from), inJson(to)).replaceAll(from, to), 'utf8');
  }

  /**
   * Whether a series' folder belongs to another series of the same name, known
   * by its year: from the downloads in the list, or the info file of one that
   * is finished. A film's folder has its year in it already.
   */
  private isOtherSeries(task: DownloadTask, folder: string): boolean {
    if (!task.year || (task.seasonNumber === undefined && task.episodeNumber === undefined)) return false;
    for (const other of this.queue.values()) {
      if (other.id !== task.id && other.year && other.targetFilePath && path.dirname(other.targetFilePath) === folder) {
        return other.year !== task.year;
      }
    }
    try {
      const info = fs.readdirSync(folder).find((name) => name.endsWith('.info.json'));
      const year = info && JSON.parse(fs.readFileSync(path.join(folder, info), 'utf8')).year;
      return typeof year === 'number' && year !== task.year;
    } catch {
      return false;
    }
  }

  public async enqueue(task: DownloadTask): Promise<string> {
    if (isPrivateSession()) {
      task.isPrivate = true;
    }
    task.profileId = task.profileId ?? currentProfileId();
    task.state = DownloadState.Queued;
    task.createdTime = task.createdTime || Date.now();
    task.errorMessage = undefined;
    if (!task.variantKey) task.variantKey = downloadVariantKey(variantFromTask(task));
    if (!task.id) task.id = downloadTaskId(variantFromTask(task));

    if (!task.targetFilePath) {
      task.targetFilePath = this.claimTargetPath(task);
    }

    this.recordHistory(task, 'download_started', 'Attempted');
    this.queue.set(task.id, task);
    this.saveQueueToStorage();
    this.pump();
    return task.id;
  }

  /**
   * "The viewer pressed Download", answered according to what already exists.
   *
   * The reported behaviour was that every press on a title with any entry in
   * the list answered `Already downloading` — including when that entry was
   * paused, or had failed, or was a completely different release. Two separate
   * faults: the match was on the title (fixed by the variant key above), and
   * the only outcome was a refusal.
   *
   * A press is a request for the file to make progress. Six states, six useful
   * answers, and only one of them is "nothing to do".
   */
  /**
   * What `request` would do with this task, without doing any of it.
   *
   * Exists for the confirmation dialog, which has to describe a press before it
   * happens. It reserves nothing, because a dialog the viewer cancels must
   * leave the queue exactly as it found it: of two dialogs open at once on the
   * same name, the second gets a number it did not show.
   */
  public preview(task: DownloadTask): {
    targetPath: string;
    directory: string;
    existingState?: DownloadState;
    existingTaskId?: string;
  } {
    const variantKey = task.variantKey || downloadVariantKey(variantFromTask(task));
    const existing = this.findByVariant(variantKey);
    const targetPath = existing?.targetFilePath || this.claimTargetPath(task);
    return {
      targetPath,
      directory: path.dirname(targetPath),
      existingState: existing?.state,
      existingTaskId: existing?.id,
    };
  }

  public async request(task: DownloadTask): Promise<DownloadRequestResult> {
    const variantKey = task.variantKey || downloadVariantKey(variantFromTask(task));
    task.variantKey = variantKey;
    // A download already in the list is meant itself, not another copy of it.
    const existing = this.queue.get(task.id) === task ? task : this.findByVariant(variantKey);

    if (!existing) {
      const id = await this.enqueue(task);
      return { ok: true, action: DownloadAction.Started, taskId: id, message: 'Download started' };
    }

    switch (existing.state) {
      case DownloadState.Downloading:
      case DownloadState.Retrying:
      case DownloadState.RefreshingSource:
        return {
          ok: true,
          action: DownloadAction.Active,
          taskId: existing.id,
          message: 'Already downloading this source',
        };

      case DownloadState.Queued:
        return {
          ok: true,
          action: DownloadAction.Queued,
          taskId: existing.id,
          message: 'Already queued — it starts when a slot frees up',
        };

      case DownloadState.Unavailable:
      case DownloadState.Missing:
      case DownloadState.Completed: {
        /**
         * "Completed" is a claim about a file, so it is checked against one.
         * A download whose file the user has since deleted or moved must be
         * startable again — reporting it as finished would leave the only
         * useful action unavailable, with the reason invisible.
         */
        const state = await completedFileState(existing.targetFilePath, existing.totalBytes);
        if (!isFinishedFile(existing.state) || this.queue.get(existing.id) !== existing) return this.request(task);
        if (state === DownloadState.Unavailable) {
          return { ok: false, action: DownloadAction.Active, taskId: existing.id, message: 'Check the download folder and reconnect the drive, then try again.' };
        }
        if (state === DownloadState.Completed) {
          return {
            ok: true,
            action: DownloadAction.Completed,
            taskId: existing.id,
            message: 'Already downloaded — open Downloads to find it',
          };
        }
        // Back to the place it was, which is free: nothing is moved unasked.
        this.fromTheStart(existing);
        await this.enqueue(existing);
        return {
          ok: true,
          action: DownloadAction.Started,
          taskId: existing.id,
          message: 'The file was gone — downloading it again',
        };
      }

      case DownloadState.Paused:
        await this.resume(existing.id);
        return {
          ok: true,
          action: DownloadAction.Resumed,
          taskId: existing.id,
          message: 'Download resumed',
        };

      case DownloadState.Failed:
        /**
         * `resume` is the recovery path, not a second start: for a direct link
         * it clears the retry budget and re-resolves the source through the
         * provider before retrying. That is what stops the viewer having to
         * delete a failed task by hand and rebuild it from the source list.
         */
        await this.resume(existing.id);
        return {
          ok: true,
          action: DownloadAction.Recovering,
          taskId: existing.id,
          message: 'Retrying — finding the source again',
        };

      default:
        return {
          ok: true,
          action: DownloadAction.Active,
          taskId: existing.id,
          message: `Already in the download list (${existing.state})`,
        };
    }
  }

  private fromTheStart(task: DownloadTask): void {
    task.bytesDownloaded = 0;
    task.downloadSpeed = 0;
    task.etaSeconds = 0;
    task.retryCount = 0;
    task.errorMessage = undefined;
  }

  /**
   * Downloads something again from its beginning (issue #110).
   *
   * An unfinished one loses what it had and starts over. A finished file is
   * replaced only once the new one is here and checked, or kept beside it with
   * `keepBoth`. A link that has expired since is found again on the way, as for
   * any other download.
   */
  public restart(id: string, keepBoth = false): Promise<DownloadRequestResult> {
    // Two presses at once would run two transfers into one file.
    const running = this.restarting.get(id);
    if (running) return running;
    const run = this.startOver(id, keepBoth).finally(() => this.restarting.delete(id));
    this.restarting.set(id, run);
    return run;
  }

  private readonly restarting = new Map<string, Promise<DownloadRequestResult>>();

  private async startOver(id: string, keepBoth: boolean): Promise<DownloadRequestResult> {
    const task = this.queue.get(id);
    if (!task) return { ok: false, action: DownloadAction.Active, message: 'That download is no longer in the list.' };
    const started = (message: string, taskId = id): DownloadRequestResult => ({ ok: true, action: DownloadAction.Started, taskId, message });

    if (!isFinishedFile(task.state)) {
      await this.stopTransfer(task, false);
      this.discardPartial(task);
      // The viewer may have removed it while the transfer was stopping.
      if (this.queue.get(id) !== task) return { ok: false, action: DownloadAction.Active, message: 'That download is no longer in the list.' };
      this.fromTheStart(task);
      await this.enqueue(task);
      return started('Started again from the beginning');
    }

    const onDisk = await completedFileState(task.targetFilePath, task.totalBytes);
    // A second press, or a removal, while the disk was being asked.
    if (this.queue.get(id) !== task || !isFinishedFile(task.state)) return this.request(task);
    if (onDisk !== DownloadState.Completed) return this.request(task);

    if (DownloadService.isMagnet(task.link.url)) {
      if (keepBoth) return { ok: false, action: DownloadAction.Completed, taskId: id, message: 'A torrent keeps one copy of its files.' };
      // The torrent engine checks every piece on disk and fetches the bad ones.
      this.fromTheStart(task);
      await this.enqueue(task);
      return started('Checking the file, and downloading what is missing');
    }

    if (keepBoth) {
      let n = 2;
      while (this.queue.has(`${id}-${n}`)) n++;
      const copy: DownloadTask = { ...structuredClone(task), id: `${id}-${n}`, targetFilePath: '', createdTime: Date.now() };
      this.fromTheStart(copy);
      return started('Downloading a second copy', await this.enqueue(copy));
    }

    // Beside the old one, so that taking its place is only a new name.
    task.replaces = task.targetFilePath;
    const ext = path.extname(this.resolver.generateTargetFilePath(task));
    task.targetFilePath = this.freePath(task, withoutExtension(task.replaces), ext);
    this.fromTheStart(task);
    await this.enqueue(task);
    return started('Downloading again. The file you have stays until this one is complete');
  }

  /** Puts a checked new file in the place of the one it replaces. Returns what to tell the viewer. */
  private finishReplacement(task: DownloadTask): string | undefined {
    const old = task.replaces;
    if (!old) return undefined;
    task.replaces = undefined;
    try {
      fs.rmSync(old, { force: true });
    } catch (error) {
      log.warn('download_replace_kept_old', { mediaTitle: task.title, error: describeError(error) });
      return 'The old file is in use, so both were kept.';
    }
    this.removeCompanions(old, task);
    const place = withoutExtension(old) + path.extname(task.targetFilePath);
    try {
      fs.renameSync(task.targetFilePath, place);
      task.targetFilePath = place;
    } catch (error) {
      // It is whole and in the same folder; only its name has a number.
      log.warn('download_replace_not_renamed', { mediaTitle: task.title, error: describeError(error) });
    }
    return undefined;
  }

  /** What was written beside a file: the info files and the source's subtitles (AUDIT-0022). */
  private removeCompanions(file: string, task: DownloadTask): void {
    const base = withoutExtension(file);
    const companions = [
      `${base}.info.json`,
      `${base}.info.txt`,
      ...(task.subtitles ?? []).map((subtitle) => companionPath(file, languageTag(subtitle.lang))),
    ];
    for (const companion of companions) {
      try {
        fs.rmSync(companion, { force: true });
      } catch {
        // A locked companion just stays, like the file.
      }
    }
  }

  /** Dispatches one task to whichever engine can actually fetch its URL. */
  private async startTask(task: DownloadTask): Promise<void> {
    task.state = DownloadState.Downloading;
    task.errorMessage = undefined;
    this.recordHistory(task, 'download_started', 'Downloaded');
    this.saveQueueToStorage();

    const outputDir = path.dirname(task.targetFilePath);
    try {
      fs.mkdirSync(outputDir, { recursive: true });
    } catch (error) {
      this.markFailed(task, `Could not create the download folder: ${describeError(error)}`);
      return;
    }

    if (DownloadService.isMagnet(task.link.url) && this.torrentEngine) {
      await this.startTorrentTask(task, outputDir);
      return;
    }

    if (DownloadService.isSegmented(task)) {
      this.startSegmentedTask(task);
      return;
    }

    if (this.aria2.isRunning()) {
      try {
        const gid = await this.resolver.dispatchDownload(task);
        this.gidToTaskId.set(gid, task.id);
        this.saveQueueToStorage();
        return;
      } catch {
        console.warn('[downloads] aria2 dispatch failed; using the built-in downloader');
      }
    }

    this.startHttpTask(task);
  }

  private async startTorrentTask(task: DownloadTask, outputDir: string): Promise<void> {
    if (!this.torrentEngine) return;

    try {
      const handle = await this.torrentEngine.startStream({
        torrentId: task.link.url,
        season: task.seasonNumber,
        episode: task.episodeNumber,
        // Per-request rather than mutating the engine-wide path, which used to
        // redirect every *later* torrent — including live streams — into this
        // task's folder.
        downloadPath: outputDir,
        // A download has no playhead. Sequential fetching is what makes a
        // stream playable in seconds and it costs real throughput — a peer
        // holding anything but the exact next piece contributes nothing — so a
        // download that inherits it is slower for no benefit at all.
        mode: 'download',
      });

      this.torrentTasks.set(task.id, handle.infoHash);
      this.torrentTaskFile.set(task.id, handle.fileIndex);
      task.totalBytes = handle.fileSize;
      // Multi-file releases nest the episode inside the torrent's own folder,
      // so the real path comes from the engine rather than being guessed.
      task.targetFilePath = handle.diskPath;
      this.saveQueueToStorage();
    } catch (error) {
      this.markFailed(task, describeError(error));
    }
  }

  /** Which transfer of a task may still report (`download/attemptTokens.ts`). */
  private readonly attempts = new AttemptTokens();

  private startSegmentedTask(task: DownloadTask): void {
    const attempt = this.attempts.begin(task.id);
    const handle = this.ytdlp.download({
      url: task.link.url,
      targetPath: task.targetFilePath,
      headers: task.headers,
      referer: task.link.referer,
      onProgress: this.attempts.guard(task.id, attempt, (downloaded: number, total: number, speed: number) =>
        this.applyProgress(task, downloaded, total, speed)
      ),
      onComplete: this.attempts.guard(task.id, attempt, (total: number) => this.markCompleted(task, total)),
      onError: this.attempts.guard(task.id, attempt, (message: string) => void this.markFailed(task, message)),
    });
    this.handles.set(task.id, handle);
  }

  private startHttpTask(task: DownloadTask): void {
    const attempt = this.attempts.begin(task.id);
    const handle = startHttpDownload({
      url: task.link.url,
      targetPath: task.targetFilePath,
      headers: task.headers,
      referer: task.link.referer,
      onProgress: this.attempts.guard(task.id, attempt, (downloaded: number, total: number, speed: number) =>
        this.applyProgress(task, downloaded, total, speed)
      ),
      onComplete: this.attempts.guard(task.id, attempt, (total: number) => this.markCompleted(task, total)),
      onError: this.attempts.guard(task.id, attempt, (message: string) => void this.markFailed(task, message)),
    });
    this.handles.set(task.id, handle);
  }

  // --- task state transitions ---------------------------------------------

  private applyProgress(
    task: DownloadTask,
    downloaded: number,
    total: number,
    speed: number
  ): void {
    // A cancelled transfer can emit one last progress event; it must not drag
    // the task back out of Paused.
    if (task.state !== DownloadState.Downloading) return;

    task.bytesDownloaded = downloaded;
    if (total > 0) task.totalBytes = total;
    task.downloadSpeed = smoothSpeed(task.downloadSpeed, speed);
    task.etaSeconds = etaSeconds(downloaded, task.totalBytes, task.downloadSpeed);
    this.publishProgress();
  }

  /** An engine reported success. Whether that is true is decided below. */
  private markCompleted(task: DownloadTask, totalBytes: number): void {
    this.finalizeCompletion(task, totalBytes);
  }

  /**
   * The only path to `Completed`, and it verifies rather than trusts.
   *
   * "The engine said 100%" and "there is a playable file on disk" are different
   * claims, and the download list is worthless if it reports the second when it
   * only knows the first. A transfer can report every byte and still leave
   * nothing usable: the rename out of `.part` can fail on a locked file, the
   * target directory can vanish onto a disconnected drive, and a server that
   * ignores Range can satisfy a segmented download with garbage that is exactly
   * the right length.
   *
   * So completion requires all of: the engine finished, the target file exists,
   * and its size agrees with what was expected where an expectation exists. A
   * download that fails any of them becomes `Failed` **with the reason**, which
   * the user can retry — rather than `Completed` over a file that will not open.
   */
  private finalizeCompletion(task: DownloadTask, reportedBytes: number): void {
    this.handles.delete(task.id);
    log.info('download_finalising', {
      mediaTitle: task.title,
      provider: task.providerName,
      sourceId: task.id,
      reportedBytes,
      expectedBytes: task.totalBytes,
      target: task.targetFilePath,
    });

    const expected = reportedBytes || task.totalBytes || 0;
    let actual = 0;
    let fileStat: fs.Stats;
    try {
      fileStat = fs.statSync(task.targetFilePath);
      actual = fileStat.size;
    } catch {
      /**
       * Torrent downloads are the exception worth naming: the engine owns the
       * path and may have nested the episode inside the torrent's folder, in
       * which case `targetFilePath` was already rewritten to the real location.
       * If it still is not there, the file genuinely is not there.
       */
      this.markFailed(
        task,
        'The transfer finished but the downloaded file is not on disk. It may have been ' +
          'moved, or the destination folder is no longer available.'
      );
      return;
    }

    /**
     * A leftover `.part` means the finalising rename never happened, so the
     * target is at best a previous attempt. Reporting success here is how a
     * half-written file ends up in someone's library.
     */
    if (fs.existsSync(`${task.targetFilePath}.part`) && actual < expected) {
      this.markFailed(
        task,
        'The transfer finished but the file could not be finalised — a partial download is ' +
          'still on disk. Retry to finish it.'
      );
      return;
    }

    /**
     * Size is checked only when something credible was expected, and with a
     * tolerance. Plenty of sources never send `Content-Length`, and a strict
     * equality test would fail every one of those on a file that is perfectly
     * fine. A shortfall of more than 1% on a *known* size is a truncated file.
     */
    if (expected > 0 && actual < expected * 0.99) {
      this.markFailed(
        task,
        `The transfer stopped early: ${formatInfoFileSize(actual)} of ` +
          `${formatInfoFileSize(expected)} was written. Retry to resume it.`
      );
      return;
    }

    const note = this.finishReplacement(task);

    // Counted here rather than at the engine: a download that retried through a
    // refreshed source still succeeded, and the provider that supplied the link
    // that finally worked is the one that earned the credit.
    if (!task.isPrivate && !isPrivateSession()) {
      this.analytics?.observe({
        provider: task.providerName,
        stage: 'download',
        outcome: 'success',
        produced: 1,
        latencyMs: Date.now() - task.createdTime,
      });
    }

    task.state = DownloadState.Completed;
    if (process.env.CS3_MEDIA_COMPATIBILITY === '1' && !DownloadService.isSegmented(task)) {
      this.completedMedia.remember(task, fileStat, reportedBytes);
    }
    task.totalBytes = actual || expected || task.totalBytes;
    task.bytesDownloaded = task.totalBytes;
    task.downloadSpeed = 0;
    task.etaSeconds = 0;
    task.errorMessage = note;
    this.writeDownloadInfoFiles(task, task.totalBytes);
    void this.saveCompanionSubtitles(task);
    this.recordHistory(task, 'download_completed', 'Downloaded');
    this.saveQueueToStorage();
    this.pump();
  }

  public setSubtitleFetcher(fetcher: (url: string) => Promise<string>): void {
    this.subtitleFetcher = fetcher;
  }

  /**
   * The source's own subtitles, saved beside the file as `Name.<lang>.srt` so
   * any desktop player picks them up (subtitle PRD §17–19). Only what the
   * provider attached to *this* source: an online search by title cannot be
   * checked against the file's duration here, and a wrong subtitle saved
   * beside a film is worse than none. One per language; an existing file is
   * never overwritten. Never fails the download.
   */
  private async saveCompanionSubtitles(task: DownloadTask): Promise<void> {
    const fetcher = this.subtitleFetcher;
    const target = task.targetFilePath;
    if (!fetcher || !target || !task.subtitles?.length) return;
    const done = new Set<string>();
    for (const subtitle of task.subtitles) {
      const tag = languageTag(subtitle.lang);
      if (done.has(tag) || subtitle.isAutoGenerated) continue;
      const path = companionPath(target, tag);
      if (fs.existsSync(path)) {
        done.add(tag);
        continue;
      }
      try {
        const srt = vttToSrt(await fetcher(subtitle.url));
        if (!srt) continue;
        await fs.promises.writeFile(path, srt, 'utf8');
        done.add(tag);
      } catch (error) {
        log.warn('download_subtitle_failed', { mediaTitle: task.title, lang: tag, error: describeError(error) });
      }
    }
  }

  /**
   * Writes companion metadata files (.info.json and .info.txt) alongside the downloaded media.
   *
   * Preserves full origin provenance (original provider, media details URL, series context,
   * source hashes, and download timestamp) directly on disk. If the app is closed, reinstalled,
   * or if the datastore is reset, the file retains its original identity and can be retried or
   * re-opened in CloudStream Desktop at any time.
   */
  private writeDownloadInfoFiles(task: DownloadTask, actualBytes: number): void {
    try {
      if (!task.targetFilePath) return;
      const targetDir = path.dirname(task.targetFilePath);
      if (!fs.existsSync(targetDir)) {
        fs.mkdirSync(targetDir, { recursive: true });
      }

      const ext = path.extname(task.targetFilePath);
      const basePath = ext ? task.targetFilePath.slice(0, -ext.length) : task.targetFilePath;
      const jsonPath = `${basePath}.info.json`;
      const txtPath = `${basePath}.info.txt`;

      const completedAt = new Date().toISOString();
      const createdAt = task.createdTime ? new Date(task.createdTime).toISOString() : completedAt;

      const metadata = {
        schemaVersion: 1,
        title: task.title,
        parentTitle: task.parentTitle || task.title,
        episodeTitle: task.episodeTitle,
        mediaType: task.mediaType || (task.seasonNumber !== undefined ? 'series' : 'movie'),
        year: task.year,
        originalTitle: task.originalTitle,
        season: task.seasonNumber,
        episode: task.episodeNumber,
        posterUrl: task.posterUrl,
        parentMediaUrl: task.parentMediaUrl,
        mediaUrl: task.mediaUrl,
        providerName: task.providerName,
        source: {
          name: task.link?.name || task.title,
          // Signatures and tokens dropped: the file sits beside the film and
          // travels with it; host and path still say where it came from.
          url: task.link?.url ? redactUrl(task.link.url) : undefined,
          referer: task.link?.referer,
          quality: task.quality,
          resolution: task.resolution,
          infoHash: task.sourceInfoHash,
          isTorrent: task.sourceIsTorrent,
          languages: task.languages,
          audioCodecs: task.audioCodecs,
        },
        download: {
          taskId: task.id,
          variantKey: task.variantKey,
          targetFilePath: task.targetFilePath,
          fileSizeBytes: actualBytes || task.totalBytes,
          fileSizeFormatted: formatInfoFileSize(actualBytes || task.totalBytes),
          createdTime: createdAt,
          downloadCompletedAt: completedAt,
        },
        subtitles: task.subtitles ?? [],
      };

      // 1. Structured JSON for programmatic import and recovery
      fs.writeFileSync(jsonPath, JSON.stringify(metadata, null, 2), 'utf8');

      // 2. Human-readable companion text file
      const isEpisode = task.episodeNumber !== undefined || task.seasonNumber !== undefined;
      const itemLabel = isEpisode
        ? `Season ${task.seasonNumber ?? 1}, Episode ${task.episodeNumber ?? 1}${task.episodeTitle ? ` — ${task.episodeTitle}` : ''}`
        : 'Movie / Feature';

      const readableText = [
        '================================================================================',
        'CloudStream 3 Desktop — Download Provenance & Source Metadata',
        '================================================================================',
        `Title:            ${task.parentTitle || task.title}${task.year ? ` (${task.year})` : ''}`,
        `Item:             ${itemLabel}`,
        `Media Type:       ${metadata.mediaType}`,
        `Provider / Source:${task.providerName || 'Extension / Built-in'}`,
        `Source Release:   ${task.link?.name || task.title}`,
        `Quality:          ${task.quality || (task.resolution ? `${task.resolution}p` : 'Unknown')}`,
        task.languages?.length ? `Languages:        ${task.languages.join(', ')}` : null,
        task.audioCodecs?.length ? `Audio Codecs:     ${task.audioCodecs.join(', ')}` : null,
        `File Size:        ${formatInfoFileSize(actualBytes || task.totalBytes)}`,
        `Downloaded Date:  ${completedAt}`,
        `Target File:      ${path.basename(task.targetFilePath)}`,
        `Task ID:          ${task.id}`,
        task.variantKey ? `Variant Key:      ${task.variantKey}` : null,
        '',
        '--------------------------------------------------------------------------------',
        'ORIGINAL SOURCE & DETAIL PAGE (FOR RE-OPENING / RETRYING)',
        '--------------------------------------------------------------------------------',
        `Original Media URL: ${task.parentMediaUrl || task.mediaUrl || 'N/A'}`,
        task.parentMediaUrl && task.mediaUrl && task.parentMediaUrl !== task.mediaUrl
          ? `Episode Stream URL: ${task.mediaUrl}`
          : null,
        task.link?.url ? `Direct Link / URI:  ${redactUrl(task.link.url)}` : null,
        task.sourceInfoHash ? `Torrent InfoHash:   ${task.sourceInfoHash}` : null,
        '================================================================================',
      ]
        .filter(Boolean)
        .join('\n');

      fs.writeFileSync(txtPath, readableText, 'utf8');
      log.info('download_info_files_written', { jsonPath, txtPath, taskId: task.id });
    } catch (error) {
      console.warn('[downloads] Failed to write download info companion files:', describeError(error));
    }
  }

  /**
   * Classifies whether a download error is recoverable via smart source refresh.
   */
  private isRecoverableError(message: string): boolean {
    if (!message) return true;
    // Non-recoverable: User cancelled, bad target path, unsupported file, filesystem write error
    if (/cancelled|user cancel|invalid path|unsupported format|permission denied|no space/i.test(message)) {
      return false;
    }
    // Recoverable: expired token, 401, 403, 404, 410, connection reset, timeout, range header mismatch, 5xx
    return true;
  }

  /**
   * Intelligently matches a fresh direct source from provider against the download task's original metadata.
   * Prioritises Tier 1 (Provider + Quality + Size), Tier 2 (Provider + Size), Tier 3 (Quality + Size), Tier 4 (Best Fallback).
   */
  private findMatchingSource(
    task: DownloadTask,
    sources: TorrentResult[]
  ): TorrentResult | null {
    const context = {
      mediaUrl: task.mediaUrl,
      season: task.seasonNumber,
      episode: task.episodeNumber,
    };
    const directSources = sources.filter((s) => Boolean(s.directUrl));
    if (directSources.length === 0) return null;

    /**
     * Recovery is per download, so it must find *this* release again.
     *
     * The variant key is exactly the durable description of what was being
     * downloaded — provider, release name, resolution, language — and it
     * survives the re-signed URL that caused the failure in the first place.
     * Asking for it first means the 2160p task recovers the 2160p file even
     * when the 1080p one is listed above it and within the size tolerance.
     */
    const exact = task.variantKey
      ? directSources.find(
          (s) => downloadVariantKey(variantFromSource(s, context)) === task.variantKey
        )
      : undefined;
    if (exact) return exact;

    /**
     * Below this line the match is a guess, and the guard is what keeps it an
     * acceptable one: a different **resolution** is a different file, not a
     * mirror of the same one. Without it the last tiers would hand a 4K task a
     * 480p rip of similar size, write it to the folder labelled 2160p, and
     * report a successful download of something the viewer did not ask for.
     */
    const sameResolution = (s: TorrentResult): boolean => {
      const wanted = task.resolution;
      const got = s.parsed?.resolution;
      if (!wanted || !got) return true;
      return String(wanted) === String(got);
    };

    const isSizeCompatible = (s: TorrentResult): boolean => {
      if (!task.totalBytes || task.totalBytes <= 0 || !s.sizeBytes || s.sizeBytes <= 0) {
        return true; // Size unknown; do not penalise
      }
      // Size matches within 10% tolerance
      const diff = Math.abs(s.sizeBytes - task.totalBytes);
      return diff / task.totalBytes <= 0.10;
    };

    /**
     * Either name may be the one recorded. `providerName` is the extension's
     * provider and `indexerName` is the extractor it chose — a file host, which
     * changes between resolves of the same release — and the four call sites
     * that built these tasks did not previously agree on which to store.
     */
    const matchesProvider = (s: TorrentResult): boolean => {
      const wanted = (task.providerName ?? '').toLowerCase();
      if (!wanted) return false;
      return (
        s.indexerName?.toLowerCase() === wanted ||
        s.providerName?.toLowerCase() === wanted ||
        Boolean(s.title && s.title.toLowerCase().includes(wanted))
      );
    };

    // Tier 1: Exact match on providerName AND resolution AND size compatibility
    let best = directSources.find((s) => {
      const providerMatch = matchesProvider(s);
      const resStr = s.parsed?.resolution ? String(s.parsed.resolution) : '';
      const qualityMatch =
        (task.quality && (resStr === String(task.quality) || resStr === `${task.quality}p`)) ||
        (task.resolution && (resStr === String(task.resolution) || resStr === `${task.resolution}p`));
      return providerMatch && qualityMatch && isSizeCompatible(s);
    });
    if (best) return best;

    // Tier 2: Match on providerName AND size compatibility
    best = directSources.find((s) => {
      const providerMatch = matchesProvider(s);
      return providerMatch && sameResolution(s) && isSizeCompatible(s);
    });
    if (best) return best;

    // Tier 3: Match on quality / resolution AND size compatibility
    best = directSources.find((s) => {
      if (!sameResolution(s)) return false;
      const resStr = s.parsed?.resolution ? String(s.parsed.resolution) : '';
      const qualityMatch =
        (task.quality && (resStr === String(task.quality) || resStr === `${task.quality}p`)) ||
        (task.resolution && (resStr === String(task.resolution) || resStr === `${task.resolution}p`));
      return qualityMatch && isSizeCompatible(s);
    });
    if (best) return best;

    // Tier 4: Any direct source of the same resolution and compatible size
    best = directSources.find((s) => sameResolution(s) && isSizeCompatible(s));
    if (best) return best;

    /**
     * Last resort, and still resolution-bound. Returning `directSources[0]`
     * unconditionally — which is what this used to do — is how a recovery came
     * to substitute an unrelated release; a task that finds nothing of its own
     * resolution is better left Failed with its reason than silently rebound.
     */
    return directSources.find(sameResolution) ?? null;
  }

  /**
   * Whether the bytes already on disk survive the link being replaced.
   *
   * The identity half is cheap and local; the proof is one 64 KB ranged
   * request against the replacement URL, compared byte for byte with the tail
   * of the `.part` file. That single request also establishes whether the new
   * server honours `Range` at all and how long it says the file is, so a
   * resume across a re-signed CDN link costs one round trip rather than three.
   *
   * The decision itself lives in `download/resumePlan.ts` and is pure, because
   * both of its failure modes are silent: resuming when it should not have
   * produces a file that finalises, reports success and does not play, and
   * restarting when it should not have throws away hours of transfer while
   * looking exactly like a download that could never resume.
   */
  private async decideResume(
    task: DownloadTask,
    matched: TorrentResult
  ): Promise<{ action: 'resume' | 'complete' | 'restart'; reason: string }> {
    const partPath = `${task.targetFilePath}.part`;
    const partialBytes = (() => {
      try {
        return fs.statSync(partPath).size;
      } catch {
        return 0;
      }
    })();

    const identity = {
      /**
       * `providerName` is the extension provider, not `indexerName` — that is
       * the *extractor* the provider happened to pick ("Voe", "Server 3") and
       * it changes between resolves of one release, so comparing it would
       * reject nearly every legitimate resume.
       */
      sameProvider:
        !task.providerName ||
        !matched.providerName ||
        task.providerName === matched.providerName,
      /**
       * `parsed.resolution`, matching `findMatchingSource`'s own comparison.
       * A resolution the release name did not state is "no opinion" rather
       * than a mismatch — most direct provider links carry no release name at
       * all, and treating that as a difference would refuse every resume.
       */
      sameResolution:
        !task.resolution ||
        !matched.parsed?.resolution ||
        String(task.resolution) === String(matched.parsed.resolution),
      sameContainer: containersAgree(task.link?.url ?? '', matched.directUrl ?? ''),
    };

    /**
     * `verify` is a real answer from the pure planner — it means "everything
     * cheap agrees, now go and compare the bytes" — and this caller has already
     * done that by the time it asks. Reaching it here therefore means the
     * comparison could not be made: an unreadable part file, or a window the
     * server would not serve. That is not evidence of a match, so it restarts,
     * and it says so in its own words rather than borrowing the mismatch
     * message and telling the user the files differ when nobody knows.
     */
    const settle = (decision: ReturnType<typeof planResume>) =>
      decision.action === 'verify'
        ? {
            action: 'restart' as const,
            reason:
              'The replacement file could not be checked against what has already been ' +
              'downloaded, so the transfer starts again rather than risk a corrupt file.',
          }
        : { action: decision.action, reason: decision.reason };

    const window = overlapWindow(partialBytes);
    if (!window) {
      return settle(
        planResume({
          partialBytes,
          remoteSupportsRange: false,
          ...identity,
        })
      );
    }

    const local = readLocalWindow(partPath, window.start, window.end);
    const remote = await fetchRemoteWindow(
      matched.directUrl ?? '',
      { ...task.headers, ...matched.directHeaders },
      window.start,
      window.end
    );

    return settle(
      planResume({
      partialBytes,
      // The provider's declared size, which is what the task was created with.
      // Frequently absent, and `planResume` treats absent as "no opinion"
      // rather than as agreement.
      expectedTotalBytes: task.totalBytes > 0 ? task.totalBytes : undefined,
      remoteTotalBytes: remote.totalBytes,
      remoteSupportsRange: remote.satisfiedRange,
      /**
       * Left `undefined` when either side could not be read, which `settle`
       * turns into a restart. A failed read is not evidence of a match, and
       * defaulting it to `true` here would put the corruption back with a
       * safety check standing in front of it.
       */
      overlapVerified:
        local && remote.bytes ? local.equals(remote.bytes) : undefined,
      ...identity,
      })
    );
  }

  private async markFailed(task: DownloadTask, message: string): Promise<void> {
    this.handles.delete(task.id);

    const isDirectLink = task.link && task.link.url && !DownloadService.isMagnet(task.link.url);
    const maxRetries = 4;
    const currentRetries = task.retryCount || 0;

    const canRecover =
      Boolean(task.mediaUrl) &&
      this.contentService !== null &&
      isDirectLink &&
      currentRetries < maxRetries &&
      this.isRecoverableError(message);

    /*
     * A refresh waits seconds to a minute on the provider, then on a backoff.
     * The viewer may pause or remove the download meanwhile; carrying on would
     * undo the pause, or download a removed task with no row to stop it
     * (AUDIT-0019). So after every wait, go on only if the queue still holds
     * this task in the state this path set.
     */
    const stillOurs = (state: DownloadState) => this.queue.get(task.id) === task && task.state === state;

    if (canRecover && this.contentService && task.mediaUrl) {
      const attemptNum = currentRetries + 1;
      task.retryCount = attemptNum;
      task.state = DownloadState.RefreshingSource;
      task.errorMessage = `Refreshing source from provider (attempt ${attemptNum}/${maxRetries})...`;
      this.saveQueueToStorage();

      try {
        const response = await this.contentService.getSources(
          {
            mediaUrl: task.mediaUrl,
            season: task.seasonNumber,
            episode: task.episodeNumber,
            // Only the release on disk will do, however many other links there are.
            pauseAfter: 0,
          },
          undefined,
          { bypassCache: true }
        );
        if (!stillOurs(DownloadState.RefreshingSource)) return;

        const matched = this.findMatchingSource(task, response.sources);
        if (matched && matched.directUrl) {
          // 1. Session & Engine Cleanup: Remove old aria2 GID mapping if present
          for (const [gid, taskId] of this.gidToTaskId.entries()) {
            if (taskId === task.id) {
              await this.aria2.remove(gid).catch(() => {});
              this.gidToTaskId.delete(gid);
            }
          }

          /**
           * 2. Decide whether the bytes already on disk survive the new link.
           *
           * Only `restart` needs acting on here. `resume` is the default —
           * every engine already continues from a `.part` file — and
           * `complete` (the partial is exactly the whole file) is carried by
           * machinery that already exists: the transfer asks for `bytes=N-`,
           * the server answers `416`, and `httpDownloader` finalises the part
           * rather than treating it as an error. aria2 routes its own range
           * errors to that same downloader. Adding a rename here would bypass
           * `finalizeCompletion`, which is the only thing that checks the file
           * is actually there and the right size before claiming success.
           */
          const resume = await this.decideResume(task, matched);
          if (!stillOurs(DownloadState.RefreshingSource)) return;
          if (resume.action === 'restart') {
            try {
              fs.rmSync(`${task.targetFilePath}.part`, { force: true });
            } catch {
              // A locked part file falls through: the downloader opens with
              // `w` when it is not resuming, which truncates it anyway.
            }
            task.bytesDownloaded = 0;
          }

          // 3. Update task link & headers
          task.link.url = matched.directUrl;
          if (matched.drm || matched.playlist?.length || matched.isDash || matched.isM3u8) task.skipMediaRecovery = true;
          if (matched.directHeaders) {
            task.headers = { ...task.headers, ...matched.directHeaders };
          }
          if (matched.sizeBytes) task.totalBytes = matched.sizeBytes;

          // 4. Update Source Cache so future requests reuse fresh valid link
          try {
            this.contentService
              .getCache()
              .write(task.mediaUrl, [matched], task.seasonNumber, task.episodeNumber);
          } catch {}

          task.state = DownloadState.Retrying;
          const downloadedMb = task.bytesDownloaded > 0 ? (task.bytesDownloaded / 1e6).toFixed(0) : '0';
          /**
           * The reason travels with the state, and that is the visible half of
           * this fix. A restart that says nothing is indistinguishable from the
           * download having failed and silently begun again — which is what
           * this path looked like when it discarded a partial on a 20% size
           * heuristic and reported "Retrying with fresh link".
           */
          task.errorMessage =
            task.bytesDownloaded > 0
              ? `Resuming from ${downloadedMb} MB — ${resume.reason} (attempt ${attemptNum}/${maxRetries})`
              : `${resume.reason} (attempt ${attemptNum}/${maxRetries})`;
          this.saveQueueToStorage();

          // 5. Exponential Backoff (1s, 2s, 4s, 8s)
          const delay = Math.min(1000 * Math.pow(2, currentRetries), 8000);
          setTimeout(() => {
            if (stillOurs(DownloadState.Retrying)) void this.startTask(task);
          }, delay);
          return;
        }
      } catch (err) {
        console.warn(`[download] Source refresh attempt ${attemptNum} failed:`, err);
      }
      if (!stillOurs(DownloadState.RefreshingSource)) return;
    }

    // Only after every refresh and retry has been exhausted. Counting the first
    // failed attempt would penalise a provider whose links simply expire
    // quickly but always regenerate.
    if (!task.isPrivate && !isPrivateSession()) {
      this.analytics?.observe({
        provider: task.providerName,
        stage: 'download',
        outcome: 'failure',
        latencyMs: Date.now() - task.createdTime,
        error: message,
      });
    }
    task.state = DownloadState.Failed;
    task.errorMessage = message;
    task.downloadSpeed = 0;
    task.etaSeconds = 0;
    this.recordHistory(task, 'download_failed', 'Download Failed', message);
    this.saveQueueToStorage();
    this.pump();
  }

  // --- controls ------------------------------------------------------------

  public async pause(id: string): Promise<void> {
    const task = this.queue.get(id);
    if (!task) return;
    if (isFinishedFile(task.state) || task.state === DownloadState.Failed) return;

    task.state = DownloadState.Paused;
    task.downloadSpeed = 0;
    task.etaSeconds = 0;

    const infoHash = this.torrentTasks.get(id);
    if (infoHash && this.torrentEngine) {
      await this.torrentEngine.setDownloadPaused(infoHash, this.torrentTaskFile.get(id), true);
      this.saveQueueToStorage();
      this.pump();
      return;
    }

    for (const [gid, taskId] of this.gidToTaskId.entries()) {
      if (taskId === id) await this.aria2.pause(gid);
    }

    // The `.part` file stays on disk; resuming continues from it.
    this.attempts.withdraw(id);
    this.handles.get(id)?.cancel();
    this.handles.delete(id);

    this.saveQueueToStorage();
    this.pump();
  }

  public async resume(id: string): Promise<void> {
    const task = this.queue.get(id);
    if (!task) return;
    if (task.state === DownloadState.Missing) {
      await this.request(task);
      return;
    }
    if (task.state !== DownloadState.Paused && task.state !== DownloadState.Failed) return;

    // Reset retry count when manually retried by user to give a full retry budget
    if (task.state === DownloadState.Failed) {
      task.retryCount = 0;
    }

    // If it's a failed direct link download, auto-refresh source before restarting download
    const isDirectLink = task.link && task.link.url && !DownloadService.isMagnet(task.link.url);
    if (task.state === DownloadState.Failed && isDirectLink && task.mediaUrl && this.contentService) {
      void this.markFailed(task, 'Manual user retry requested');
      return;
    }

    const infoHash = this.torrentTasks.get(id);
    if (infoHash && this.torrentEngine) {
      task.state = DownloadState.Downloading;
      task.errorMessage = undefined;
      await this.torrentEngine.setDownloadPaused(infoHash, this.torrentTaskFile.get(id), false);
      this.saveQueueToStorage();
      return;
    }

    // aria2 keeps the transfer in its own queue; unpausing continues it. The old
    // code re-dispatched the URI here, which started a second transfer from zero.
    for (const [gid, taskId] of this.gidToTaskId.entries()) {
      if (taskId === id) {
        try {
          await this.aria2.unpause(gid);
          task.state = DownloadState.Downloading;
          task.errorMessage = undefined;
          this.saveQueueToStorage();
          return;
        } catch {
          // aria2 forgot the gid (it was restarted); fall through to a fresh start.
          this.gidToTaskId.delete(gid);
        }
      }
    }

    task.state = DownloadState.Queued;
    task.errorMessage = undefined;
    this.saveQueueToStorage();
    this.pump();
  }

  /**
   * Whether a listed download's file is at or under `target`. The torrent
   * cache asks before deleting anything: a download started while its torrent
   * was already streaming writes into that cache.
   */
  public holdsPath(target: string): boolean {
    for (const task of this.queue.values()) {
      if ([task.targetFilePath, task.replaces].some((file) => file && isInside(target, file))) return true;
    }
    return false;
  }

  /**
   * Removes a download from the list, and optionally the file it produced.
   *
   * Two genuinely different actions behind one word, which is why `deleteFile`
   * is a parameter rather than a guess. "Remove" on a finished film usually
   * means "tidy the list" — the file is the whole point and deleting it would be
   * unrecoverable — while "remove" on an abandoned one usually means "get rid of
   * it". Neither reading is safe to assume, so the caller decides and the UI asks
   * (see `downloads:deletePreference`).
   */
  public async remove(id: string, deleteFile = false): Promise<void> {
    const task = this.queue.get(id);
    if (!task) return;
    const finished = isFinishedFile(task.state);
    await this.stopTransfer(task, finished && !deleteFile);
    this.discardPartial(task);

    if (task.replaces && !deleteFile) {
      // Only the new copy is given up; the file it was to replace is still here.
      task.targetFilePath = task.replaces;
      task.replaces = undefined;
      this.fromTheStart(task);
      try {
        task.totalBytes = fs.statSync(task.targetFilePath).size;
      } catch {
        // Gone since: the next look at the files says so.
      }
      task.bytesDownloaded = task.totalBytes;
      task.state = DownloadState.Completed;
      this.saveQueueToStorage();
      this.pump();
      return;
    }

    if (deleteFile) {
      /**
       * Failure to delete is reported by leaving the file, not by refusing to
       * remove the entry. A file held open by a player is the common case, and
       * trapping the download in the list because of it helps nobody — the entry
       * is what the user asked to be rid of.
       */
      for (const file of [task.targetFilePath, task.replaces]) {
        if (!file) continue;
        try {
          fs.rmSync(file, { force: true });
        } catch (error) {
          console.warn('[downloads] could not delete file for removed task:', describeError(error));
        }
        this.removeCompanions(file, task);
      }
      this.removeEmptyFolders(path.dirname(task.targetFilePath));
    }

    this.queue.delete(id);
    this.saveQueueToStorage();
    this.pump();
  }

  /** The title's folder goes with its last file, up to the download folder. `rmdir` takes only an empty one. */
  private removeEmptyFolders(folder: string): void {
    const top = path.resolve(this.resolver.getDefaultDirectory());
    try {
      for (let at = path.resolve(folder); at !== top && isInside(top, at); at = path.dirname(at)) fs.rmdirSync(at);
    } catch {
      // Something else is in it.
    }
  }

  /** Ends whatever is fetching this task, in every engine. */
  private async stopTransfer(task: DownloadTask, keepFiles: boolean): Promise<void> {
    const { id } = task;
    const infoHash = this.torrentTasks.get(id);
    if (infoHash && this.torrentEngine) {
      // Keep completed files unless the caller asked for them to go; a finished
      // download must survive removal from the queue by default. A stream of
      // the same torrent keeps it in the client.
      await this.torrentEngine.stopDownload(infoHash, this.torrentTaskFile.get(id), keepFiles);
      this.torrentTasks.delete(id); this.torrentTaskFile.delete(id);
    }

    for (const [gid, taskId] of this.gidToTaskId.entries()) {
      if (taskId === id) {
        this.gidToTaskId.delete(gid);
        await this.aria2.remove(gid);
        // It answers before it has let go of the file and written its `.aria2`.
        for (let tries = 0; tries < 20; tries++) {
          const left = await this.aria2.getStatus(gid).catch(() => null);
          if (!left || left.status === 'removed' || left.status === 'error') break;
          await new Promise((done) => setTimeout(done, 100));
        }
      }
    }

    this.attempts.withdraw(id);
    this.handles.get(id)?.cancel();
    this.handles.delete(id);
  }

  /**
   * The partial always goes: an abandoned `.part` is pure waste, and keeping
   * one for a completed download would leave a stale duplicate beside the real
   * file. aria2 writes under the final name, with a `.aria2` file beside it for
   * as long as it is not whole; that file is what tells it from a finished one.
   */
  private discardPartial(task: DownloadTask): void {
    const file = task.targetFilePath;
    const partial = [`${file}.part`, `${file}.ytdl`];
    if (!isFinishedFile(task.state) && fs.existsSync(`${file}.aria2`)) partial.push(file, `${file}.aria2`);
    for (const path of partial) {
      try {
        fs.rmSync(path, { force: true });
      } catch {
        // A locked file just stays.
      }
    }
  }

  public checkFiles(): Promise<void> {
    this.fileCheck ??= this.checkFinishedFiles().finally(() => { this.fileCheck = undefined; });
    return this.fileCheck;
  }

  private async checkFinishedFiles(): Promise<void> {
    let changed = false;
    for (const task of this.queue.values()) {
      const previous = task.state;
      if (!isFinishedFile(previous)) continue;
      const file = task.targetFilePath;
      const state = await completedFileState(file, task.totalBytes);
      if (state === previous || this.queue.get(task.id) !== task || task.state !== previous || task.targetFilePath !== file) continue;
      task.state = state;
      task.errorMessage = state === DownloadState.Missing ? 'The file was moved or deleted. You can download it again.'
        : state === DownloadState.Unavailable ? 'Check the file and reconnect its drive to play it again.' : undefined;
      changed = true;
    }
    if (changed) this.saveQueueToStorage();
  }

  public getTasks(): DownloadTask[] {
    return Array.from(this.queue.values());
  }

  /**
   * Adds download records from a backup, each re-derived from what is on this
   * disk (`download/restoredTask.ts`). A record already in the list is never
   * touched — this computer's copy is the one describing this computer's file.
   * Nothing is started.
   */
  public restoreTasks(tasks: DownloadTask[]): { added: number; verified: number; partial: number; missing: number } {
    const counts = { added: 0, verified: 0, partial: 0, missing: 0 };
    const probe = {
      size: (filePath: string) => {
        try {
          return fs.statSync(filePath).size;
        } catch {
          return null;
        }
      },
    };
    for (const task of tasks) {
      if (!task?.id || !task.targetFilePath || !task.link || this.queue.has(task.id)) continue;
      const { task: restored, verdict } = reconcileRestoredTask(task, probe);
      if (!restored.variantKey) restored.variantKey = downloadVariantKey(variantFromTask(restored));
      this.queue.set(restored.id, restored);
      counts.added++;
      counts[verdict]++;
    }
    if (counts.added > 0) this.saveQueueToStorage();
    return counts;
  }

  /** Resolves once the aria2 daemon has been ended; the queue is saved at once. */
  public stop(): Promise<void> {
    this.stopped = true;
    if (this.pollInterval) clearInterval(this.pollInterval);
    if (this.pushTimer) clearTimeout(this.pushTimer);
    // The last progress figures, before main flushes the datastore.
    this.datastore.setObject('download_queue_list', Array.from(this.queue.values()));
    for (const handle of this.handles.values()) handle.cancel();
    this.handles.clear();
    return this.aria2.stop();
  }
}
