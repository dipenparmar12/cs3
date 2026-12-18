/**
 * Download batches: the decisions, with no I/O (issue #46).
 *
 * A batch is one "download these episodes" choice, kept until the viewer
 * dismisses it. It holds every episode it was asked for and where each one
 * stands, so a run survives a restart, failures can be retried without
 * re-picking, and the Downloads screen can show episodes that have no task yet
 * (still looking for a source, or none found).
 *
 * The batch never owns a transfer. Once an episode has a source it is handed to
 * `DownloadService.request` like any single download, and from then on the
 * download task is the source of truth for bytes, pause and recovery. The batch
 * only records that hand-over (`queued`, with the task id).
 *
 * Imports types only, so it runs under Node's type stripping in tests.
 */
import type { TorrentResult } from '../../src/types/torrent';
import { matchesLanguage, type LanguageFilterValue } from '../../src/utils/sourceFilter.ts';

/**
 * How strictly the run's quality is applied to each episode.
 *
 * - `preferred`: the target if any source has it, else the nearest below, else
 *   a source of unstated quality, else the nearest above. Never skips an
 *   episode that has any source (the behaviour before batches were kept).
 * - `maximum`: never above the target. Sources with no stated quality are not
 *   used, because they could be anything.
 * - `exact`: only the target.
 * - `minimum`: never below the target.
 *
 * A target of 0 (or none) means best available, whatever the policy.
 */
export type QualityPolicy = 'preferred' | 'maximum' | 'exact' | 'minimum';

export const QUALITY_POLICIES: readonly QualityPolicy[] = ['preferred', 'maximum', 'exact', 'minimum'];

/**
 * The audio language an episode is downloaded in, with the Sources panel's
 * vocabulary (`all` is any). Read from the release name and parsed languages,
 * the only place a provider states it before the file is fetched.
 */
export type BatchLanguage = LanguageFilterValue;

const LANGUAGES: readonly BatchLanguage[] = ['all', 'en', 'dual_multi', 'de', 'fr', 'es', 'ja', 'hi', 'other'];

/**
 * - `prefer`: a source in the language if one exists, else the best other
 *   source, with a note saying the language was not found.
 * - `only`: only a source in the language; otherwise the episode is
 *   unavailable with the reason, and Retry can look again later.
 */
export type LanguagePolicy = 'prefer' | 'only';

export function isBatchLanguage(value: unknown): value is BatchLanguage {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

const LANGUAGE_NAMES: Record<BatchLanguage, string> = {
  all: 'any language',
  en: 'English',
  dual_multi: 'dual or multi audio',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  ja: 'Japanese',
  hi: 'Hindi',
  other: 'non-English',
};

export function languageName(language: BatchLanguage | undefined): string {
  return LANGUAGE_NAMES[language ?? 'all'] ?? 'any language';
}

/**
 * Where one episode stands inside a batch.
 *
 * `queued` means handed to the download queue (the task may since have
 * finished, failed or been paused; the task says which). `unavailable` means
 * sources were found but none met the policy, or none were found at all;
 * `failed` means the lookup itself broke. Both can be retried.
 */
export type BatchItemState =
  | 'pending'
  | 'resolving'
  | 'queued'
  | 'skipped'
  | 'unavailable'
  | 'failed'
  | 'cancelled';

export type BatchStatus = 'running' | 'paused' | 'finished' | 'cancelled';

export interface EpisodeRef {
  url: string;
  name?: string;
  season?: number;
  episode?: number;
  /** This episode's own quality, over the run's `maxResolution`. */
  maxResolution?: number;
  /** This episode's own language, over the run's `language`. */
  language?: BatchLanguage;
}

export interface BatchDownloadRequest {
  parentUrl: string;
  title: string;
  parentTitle?: string;
  posterUrl?: string;
  providerName?: string;
  mediaType?: string;
  year?: number;
  episodes: EpisodeRef[];
  /** Target vertical resolution; 0 or absent is best available. */
  maxResolution?: number;
  /** How strictly `maxResolution` applies. Defaults to `preferred`. */
  qualityPolicy?: QualityPolicy;
  /** Audio language for every episode; `all` or absent is any. */
  language?: BatchLanguage;
  /** How strictly `language` applies. Defaults to `prefer`. */
  languagePolicy?: LanguagePolicy;
  /** Skip episodes already downloaded, downloading or queued. Default true. */
  skipExisting?: boolean;
}

export interface BatchItem extends EpisodeRef {
  /** Stable within the batch: season and episode, else the address. */
  key: string;
  state: BatchItemState;
  /** Why it was skipped, is unavailable or failed, in words for the viewer. */
  reason?: string;
  /** How many lookups this episode has had. */
  attempts: number;
  /** The download task it was handed to. */
  taskId?: string;
  /** Resolution of the source that was queued, when it stated one. */
  resolution?: number;
  /** Something the viewer should know about a queued source (another language). */
  note?: string;
}

export interface DownloadBatch {
  id: string;
  createdAt: number;
  updatedAt: number;
  finishedAt?: number;
  /** Whoever started it; resumed work after a restart runs as them. */
  profileId?: string;
  status: BatchStatus;
  parentUrl: string;
  title: string;
  parentTitle?: string;
  posterUrl?: string;
  providerName?: string;
  mediaType?: string;
  year?: number;
  maxResolution?: number;
  qualityPolicy: QualityPolicy;
  /** Absent on batches saved before languages existed: any language. */
  language?: BatchLanguage;
  languagePolicy?: LanguagePolicy;
  skipExisting: boolean;
  items: BatchItem[];
}

/**
 * What the renderer is told about a batch. Counts, not the item list: a
 * thousand-episode batch would otherwise cross IPC on every state change.
 */
export interface BatchProgress {
  batchId: string;
  title: string;
  parentUrl: string;
  posterUrl?: string;
  providerName?: string;
  status: BatchStatus;
  createdAt: number;
  finishedAt?: number;
  maxResolution?: number;
  qualityPolicy: QualityPolicy;
  language?: BatchLanguage;
  languagePolicy?: LanguagePolicy;
  total: number;
  /** Episodes with an outcome (queued, skipped, unavailable, failed, cancelled). */
  resolved: number;
  pending: number;
  queued: number;
  skipped: number;
  /** Unavailable and failed together: the ones Retry would look up again. */
  failed: number;
  cancelledCount: number;
  /** Labels of the episodes being looked up right now. */
  resolving: string[];
  /** The first of `resolving`, kept for callers written before concurrency. */
  currentEpisode?: string;
  finished: boolean;
  cancelled: boolean;
  /** Per-episode problems, for a report the viewer can act on. */
  failures: Array<{ episode: string; reason: string; key: string }>;
  /** Queued episodes that came with a note (the language was not found). */
  notes: Array<{ episode: string; note: string; key: string }>;
}

export function itemKey(episode: Pick<EpisodeRef, 'season' | 'episode' | 'url'>): string {
  return episode.episode !== undefined ? `${episode.season ?? 1}:${episode.episode}` : `url:${episode.url}`;
}

export function episodeLabel(episode: Pick<EpisodeRef, 'season' | 'episode' | 'name' | 'url'>): string {
  const s = episode.season != null ? `S${String(episode.season).padStart(2, '0')}` : '';
  const e = episode.episode != null ? `E${String(episode.episode).padStart(2, '0')}` : '';
  return `${s}${e}${episode.name ? ` ${episode.name}` : ''}`.trim() || episode.url;
}

/**
 * A new batch from a request. The same episode asked for twice (a provider can
 * list one episode on two pages) becomes one item, keeping the first.
 */
export function createBatch(
  request: BatchDownloadRequest,
  options: { id: string; now: number; profileId?: string }
): DownloadBatch {
  const seen = new Set<string>();
  const items: BatchItem[] = [];
  for (const episode of request.episodes ?? []) {
    if (!episode?.url) continue;
    const key = itemKey(episode);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      url: episode.url,
      name: episode.name,
      season: episode.season,
      episode: episode.episode,
      ...(episode.maxResolution !== undefined ? { maxResolution: episode.maxResolution } : {}),
      ...(isBatchLanguage(episode.language) ? { language: episode.language } : {}),
      state: 'pending',
      attempts: 0,
    });
  }
  return {
    id: options.id,
    createdAt: options.now,
    updatedAt: options.now,
    profileId: options.profileId,
    status: items.length > 0 ? 'running' : 'finished',
    ...(items.length === 0 ? { finishedAt: options.now } : {}),
    parentUrl: request.parentUrl,
    title: request.title,
    parentTitle: request.parentTitle,
    posterUrl: request.posterUrl,
    providerName: request.providerName,
    mediaType: request.mediaType,
    year: request.year,
    maxResolution: request.maxResolution || undefined,
    qualityPolicy: QUALITY_POLICIES.includes(request.qualityPolicy as QualityPolicy)
      ? (request.qualityPolicy as QualityPolicy)
      : 'preferred',
    ...(isBatchLanguage(request.language) && request.language !== 'all' ? { language: request.language } : {}),
    languagePolicy: request.languagePolicy === 'only' ? 'only' : 'prefer',
    skipExisting: request.skipExisting !== false,
    items,
  };
}

const TERMINAL: ReadonlySet<BatchItemState> = new Set(['queued', 'skipped', 'unavailable', 'failed', 'cancelled']);

export function isTerminal(state: BatchItemState): boolean {
  return TERMINAL.has(state);
}

/**
 * A batch read back after a restart. An episode that was being looked up when
 * the app stopped goes back to pending; its lookup's answer was lost. Queuing
 * it again is safe: `DownloadService.request` recognises a task it already
 * holds by variant.
 */
export function recoverBatch(batch: DownloadBatch): DownloadBatch {
  return {
    ...batch,
    items: batch.items.map((item) => (item.state === 'resolving' ? { ...item, state: 'pending' as const } : item)),
  };
}

/** Marks a batch finished once nothing is left to look up. Returns whether it changed. */
export function settleBatch(batch: DownloadBatch, now: number): boolean {
  if (batch.status !== 'running') return false;
  if (batch.items.some((item) => !isTerminal(item.state))) return false;
  batch.status = 'finished';
  batch.finishedAt = now;
  batch.updatedAt = now;
  return true;
}

/**
 * Stops a batch. Episodes not yet looked up are cancelled; one being looked up
 * now is cancelled when its answer arrives (the caller aborts it). Episodes
 * already handed to the queue keep downloading: those are ordinary downloads,
 * paused or removed from the Downloads list like any other.
 */
export function cancelBatch(batch: DownloadBatch, now: number): void {
  for (const item of batch.items) {
    if (item.state === 'pending' || item.state === 'resolving') {
      item.state = 'cancelled';
      item.reason = 'Cancelled before a source was found.';
    }
  }
  batch.status = 'cancelled';
  batch.finishedAt = now;
  batch.updatedAt = now;
}

/** Pause stops new lookups; resume carries on. An in-flight lookup goes back to pending. */
export function pauseBatch(batch: DownloadBatch, now: number): boolean {
  if (batch.status !== 'running') return false;
  for (const item of batch.items) if (item.state === 'resolving') item.state = 'pending';
  batch.status = 'paused';
  batch.updatedAt = now;
  return true;
}

export function resumeBatch(batch: DownloadBatch, now: number): boolean {
  if (batch.status !== 'paused') return false;
  batch.status = 'running';
  batch.updatedAt = now;
  settleBatch(batch, now);
  return true;
}

/**
 * Looks up again every episode that has no download: unavailable, failed and
 * cancelled ones. Returns how many were reset. A finished or cancelled batch
 * runs again.
 */
export function retryBatch(batch: DownloadBatch, now: number, keys?: ReadonlySet<string>): number {
  let count = 0;
  for (const item of batch.items) {
    if (keys && !keys.has(item.key)) continue;
    if (item.state === 'unavailable' || item.state === 'failed' || item.state === 'cancelled') {
      item.state = 'pending';
      item.reason = undefined;
      count++;
    }
  }
  if (count > 0) {
    batch.status = 'running';
    batch.finishedAt = undefined;
    batch.updatedAt = now;
  }
  return count;
}

/**
 * The next episodes to look up, oldest batch first and in episode order within
 * it, so a season downloads from its first episode.
 */
export function nextItems(
  batches: readonly DownloadBatch[],
  limit: number
): Array<{ batch: DownloadBatch; item: BatchItem }> {
  const out: Array<{ batch: DownloadBatch; item: BatchItem }> = [];
  if (limit <= 0) return out;
  const running = batches.filter((b) => b.status === 'running').sort((a, b) => a.createdAt - b.createdAt);
  for (const batch of running) {
    for (const item of batch.items) {
      if (item.state !== 'pending') continue;
      out.push({ batch, item });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/**
 * The download states that mean "already there or on its way": an episode in
 * one of these is skipped when the run skips existing downloads. A failed,
 * missing or unavailable file is not: the viewer asked for the episode, and
 * `DownloadService.request` recovers such a task instead of duplicating it.
 */
const HELD_STATES = new Set(['Completed', 'Downloading', 'Queued', 'Paused', 'Retrying', 'RefreshingSource']);

export interface ExistingTaskLike {
  parentId?: string;
  parentMediaUrl?: string;
  seasonNumber?: number;
  episodeNumber?: number;
  mediaUrl?: string;
  state: string;
}

/**
 * Why an episode should be skipped, or null to look it up. Matches on the
 * series and the episode's numbers, never a source address (those expire), and
 * falls back to the episode's own address for an unnumbered item.
 */
export function existingReason(
  batch: Pick<DownloadBatch, 'parentUrl'>,
  item: Pick<BatchItem, 'season' | 'episode' | 'url'>,
  tasks: readonly ExistingTaskLike[]
): string | null {
  let best: string | null = null;
  for (const task of tasks) {
    if (!HELD_STATES.has(task.state)) continue;
    const sameSeries = task.parentId === batch.parentUrl || task.parentMediaUrl === batch.parentUrl;
    const sameEpisode =
      item.episode !== undefined
        ? sameSeries && (task.seasonNumber ?? 1) === (item.season ?? 1) && task.episodeNumber === item.episode
        : task.mediaUrl === item.url;
    if (!sameEpisode) continue;
    if (task.state === 'Completed') return 'Already downloaded.';
    best = task.state === 'Paused' ? 'Already in Downloads, paused.' : 'Already in Downloads.';
  }
  return best;
}

export interface SourceChoice {
  source: TorrentResult | null;
  /** Set when `source` is null: why nothing was taken. */
  reason?: string;
  /** Set when a source was taken that is not in the asked-for language. */
  note?: string;
}

const resolutionOf = (s: TorrentResult): number => s?.parsed?.resolution ?? 0;
const label = (r: number) => (r >= 2160 ? '4K' : `${r}p`);

/**
 * Chooses one episode's source under the run's quality policy.
 *
 * Sources arrive ranked (seeders, release quality and provider ranking already
 * weighed), so within a resolution the first one is taken. A strict policy
 * never takes a source that breaks it, and never one of unstated quality.
 */
export function pickSource(
  sources: readonly TorrentResult[] | undefined,
  target: number | undefined,
  policy: QualityPolicy = 'preferred',
  language: BatchLanguage = 'all',
  languagePolicy: LanguagePolicy = 'prefer'
): SourceChoice {
  const list = (sources ?? []).filter(Boolean);
  if (list.length === 0) return { source: null, reason: 'No source was found for this episode.' };
  if (!language || language === 'all') return pickByQuality(list, target, policy);

  // Language first, then quality inside it: a 1080p file in the wrong language
  // is worth less to the viewer than a 720p one they can follow.
  const inLanguage = list.filter((s) => matchesLanguage(s, language));
  const name = languageName(language);
  if (inLanguage.length > 0) {
    const choice = pickByQuality(inLanguage, target, policy);
    if (choice.source || languagePolicy === 'only') {
      return choice.source ? choice : { source: null, reason: choice.reason?.replace(/^No /, `No ${name} `) };
    }
    // `prefer`: a strict quality left nothing in the language; the other
    // languages may still meet it.
  } else if (languagePolicy === 'only') {
    return { source: null, reason: `No ${name} source among ${list.length} found.` };
  }
  const fallback = pickByQuality(list, target, policy);
  return fallback.source
    ? { source: fallback.source, note: inLanguage.length ? `No ${name} source at this quality; took another language.` : `No ${name} source; took another language.` }
    : fallback;
}

function pickByQuality(list: readonly TorrentResult[], target: number | undefined, policy: QualityPolicy): SourceChoice {
  if (!target) return { source: list[0] };

  const known = list.filter((s) => resolutionOf(s) > 0);
  const unknown = list.filter((s) => resolutionOf(s) <= 0);
  const exact = known.filter((s) => resolutionOf(s) === target);
  const below = known.filter((s) => resolutionOf(s) < target);
  const above = known.filter((s) => resolutionOf(s) > target);
  // Nearest first; `sort` is stable, so rank order holds within a resolution.
  const nearestBelow = [...below].sort((a, b) => resolutionOf(b) - resolutionOf(a));
  const nearestAbove = [...above].sort((a, b) => resolutionOf(a) - resolutionOf(b));

  const found = () => {
    const qualities = [...new Set(known.map(resolutionOf))].sort((a, b) => b - a).map(label);
    const parts = [qualities.length ? `found ${qualities.join(', ')}` : '', unknown.length ? `${unknown.length} with no stated quality` : '']
      .filter(Boolean)
      .join('; ');
    return parts ? ` (${parts})` : '';
  };

  switch (policy) {
    case 'exact':
      return exact[0]
        ? { source: exact[0] }
        : { source: null, reason: `No ${label(target)} source${found()}.` };
    case 'maximum': {
      const pick = exact[0] ?? nearestBelow[0];
      return pick ? { source: pick } : { source: null, reason: `No source at or below ${label(target)}${found()}.` };
    }
    case 'minimum': {
      const pick = exact[0] ?? nearestAbove[0];
      return pick ? { source: pick } : { source: null, reason: `No source at or above ${label(target)}${found()}.` };
    }
    case 'preferred':
    default:
      return { source: exact[0] ?? nearestBelow[0] ?? unknown[0] ?? nearestAbove[0] ?? list[0] };
  }
}

/** The renderer's view of a batch. */
export function summarise(batch: DownloadBatch): BatchProgress {
  let pending = 0;
  let queued = 0;
  let skipped = 0;
  let failed = 0;
  let cancelledCount = 0;
  const resolving: string[] = [];
  const failures: BatchProgress['failures'] = [];
  const notes: BatchProgress['notes'] = [];
  for (const item of batch.items) {
    switch (item.state) {
      case 'pending':
        pending++;
        break;
      case 'resolving':
        resolving.push(episodeLabel(item));
        break;
      case 'queued':
        queued++;
        if (item.note) notes.push({ episode: episodeLabel(item), note: item.note, key: item.key });
        break;
      case 'skipped':
        skipped++;
        break;
      case 'unavailable':
      case 'failed':
        failed++;
        failures.push({ episode: episodeLabel(item), reason: item.reason ?? 'No source.', key: item.key });
        break;
      case 'cancelled':
        cancelledCount++;
        break;
    }
  }
  const total = batch.items.length;
  return {
    batchId: batch.id,
    title: batch.title,
    parentUrl: batch.parentUrl,
    posterUrl: batch.posterUrl,
    providerName: batch.providerName,
    status: batch.status,
    createdAt: batch.createdAt,
    finishedAt: batch.finishedAt,
    maxResolution: batch.maxResolution,
    qualityPolicy: batch.qualityPolicy,
    ...(batch.language ? { language: batch.language, languagePolicy: batch.languagePolicy ?? 'prefer' } : {}),
    total,
    resolved: total - pending - resolving.length,
    pending,
    queued,
    skipped,
    failed,
    cancelledCount,
    resolving,
    currentEpisode: resolving[0],
    finished: batch.status === 'finished' || batch.status === 'cancelled',
    cancelled: batch.status === 'cancelled',
    failures,
    notes,
  };
}

/**
 * Which kept batches to drop when saving: finished ones beyond the newest
 * `keepFinished`, and any finished more than `maxAgeMs` ago. Running and
 * paused batches are always kept.
 */
export function pruneBatches(
  batches: readonly DownloadBatch[],
  now: number,
  keepFinished = 20,
  maxAgeMs = 14 * 24 * 60 * 60 * 1000
): DownloadBatch[] {
  const done = batches
    .filter((b) => b.status === 'finished' || b.status === 'cancelled')
    .sort((a, b) => (b.finishedAt ?? b.updatedAt) - (a.finishedAt ?? a.updatedAt));
  const keep = new Set(
    done.filter((b, i) => i < keepFinished && now - (b.finishedAt ?? b.updatedAt) <= maxAgeMs).map((b) => b.id)
  );
  return batches.filter((b) => (b.status !== 'finished' && b.status !== 'cancelled') || keep.has(b.id));
}
