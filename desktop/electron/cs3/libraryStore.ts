import type { Datastore } from '../datastore';
import type { TvType } from '../../src/types/api';
import { WatchStatus } from '../../src/types/api.ts';
import type {
  StoredSource,
  SourceStatus,
  LibraryEntry,
  LibraryItemMetadata,
  PlayedSource,
} from '../../src/types/library';
import type { TorrentResult } from '../../src/types/torrent';
import { resolveSourceSize } from '../../src/utils/format.ts';
import { describeQuality, rejudgedStored } from '../../src/utils/sourceQuality.ts';
import { deadlineFromUrl } from '../sourceCache.ts';
import { addressKey, looksLikeLinksHandle, parseExtensionUrl, urlsMatch } from './extensionAddress.ts';
import { isPrivateSession, allowsExplicitSaves } from './privacyMode.ts';

export { WatchStatus };

/**
 * The reopenable address for a row, or nothing.
 *
 * `mediaUrl` on a library or progress row is the address the app calls
 * `load()` on when someone clicks the row later — a **page**, never the opaque
 * blob `loadLinks` consumes. The two are both strings and both arrive here
 * under the same field name, so nothing but this stops one being written in
 * place of the other. Three renderer call sites have made that mistake; the
 * user-visible shape is "a title I saved and watched now opens blank", which
 * reads as data rot rather than as the wrong address having been stored.
 *
 * Dropping it costs nothing that can be measured. Progress is keyed on
 * `canonicalKey(title, year)` plus season and episode — never on the URL — so a
 * row with no address still records and resumes; what it loses is a link that
 * was going to fail anyway, in exchange for the UI being able to offer "find
 * this title again" instead of an empty page.
 */
function reopenableUrl(mediaUrl: string | undefined): string | undefined {
  if (!mediaUrl) return undefined;
  const target = parseExtensionUrl(mediaUrl)?.target;
  if (target !== undefined && looksLikeLinksHandle(target)) return undefined;
  return looksLikeLinksHandle(mediaUrl) ? undefined : mediaUrl;
}

export interface WatchProgress {
  key: string;
  season?: number;
  episode?: number;
  positionSeconds: number;
  durationSeconds: number;
  updatedAt: number;
  /** Set once the position passes the completion threshold. */
  completed: boolean;
  /** Denormalised for rendering a resume row without a second lookup. */
  title: string;
  episodeTitle?: string;
  posterUrl?: string;
  /** A provider URL that plays this item, for resuming without a search. */
  mediaUrl: string;
  /**
   * When the viewer removed this from Continue Watching.
   *
   * A dismissal, deliberately, rather than deleting the progress. "Remove this
   * from the row" and "forget where I was" are different intentions, and the
   * destructive reading of the first is unrecoverable: someone tidying their
   * home screen would silently lose the resume point on a film they were
   * halfway through.
   *
   * Compared against `updatedAt` rather than being a boolean, which is what
   * makes "Play again" work with no extra machinery: watching more of the title
   * moves `updatedAt` past the dismissal and the row comes back on its own.
   */
  dismissedAt?: number;
}

/** The source the user chose last time, so the same pick can be reused. */
export interface SourceMemory {
  key: string;
  season?: number;
  episode?: number;
  infoHash: string;
  sourceTitle: string;
  indexerName: string;
  resolution?: number;
  magnet?: string;
  chosenAt: number;
}

export type { LibraryEntry, StoredSource, SourceStatus, LibraryItemMetadata, PlayedSource };

const ENTRIES_KEY = 'library_entries';
const PROGRESS_KEY = 'watch_progress';
const SOURCE_MEMORY_KEY = 'source_memory';
/** The source that actually played, per title/season/episode. See `PlayedSource`. */
const PLAYED_SOURCE_KEY = 'played_sources';

/**
 * Cap on remembered played sources, oldest evicted first.
 *
 * These live in the datastore that Android backups round-trip through, so an
 * unbounded list grows someone's backup file without limit.
 */
const MAX_PLAYED_SOURCES = 400;

/**
 * Fraction of the runtime past which an item counts as finished.
 */
const COMPLETION_THRESHOLD = 0.92;

/** Below this, playback is treated as "not really started" and is not resumed. */
const RESUME_FLOOR_SECONDS = 30;

/** Cap on retained progress rows, oldest evicted first. */
const MAX_PROGRESS_ROWS = 500;

/**
 * Derives a provider-independent identity for a title.
 */
export function canonicalKey(title: string, year?: number): string {
  const normalised = title
    .toLowerCase()
    .replace(/\(\d{4}\)/g, '')
    .replace(/\b(19|20)\d{2}\b/g, '')
    // Release-tag noise that providers append to titles.
    .replace(/\b(1080p|720p|2160p|4k|hdr|web-?dl|bluray|x264|x265|hevc)\b/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .replace(/^(the|a|an)\s+/, '')
    .replace(/\s+/g, '-');

  return year ? `${normalised}:${year}` : normalised;
}

/**
 * Converts a live TorrentResult into a durable StoredSource for Library persistence.
 */
export function torrentResultToStoredSource(res: TorrentResult): StoredSource {
  const expiresAt = res.directUrl
    ? deadlineFromUrl(res.directUrl) ?? Date.now() + 20 * 60 * 1000
    : undefined;
  const isExpired = expiresAt ? expiresAt < Date.now() : false;

  return {
    id: res.infoHash || `src-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    infoHash: res.infoHash,
    title: res.title,
    sourceName: res.indexerName || res.providerName || 'Unknown Source',
    providerName: res.providerName,
    indexerId: res.indexerId,
    indexerName: res.indexerName,
    directUrl: res.directUrl,
    directHeaders: res.directHeaders,
    isM3u8: res.isM3u8,
    magnet: res.magnet,
    torrentUrl: res.torrentUrl,
    resolution: res.parsed?.resolution,
    quality: describeQuality(res).label || undefined,
    qualityBasis: res.qualityBasis,
    videoCodec: res.parsed?.videoCodec,
    audioCodecs: res.parsed?.audioCodecs,
    languages: res.parsed?.languages,
    sizeBytes: resolveSourceSize(res),
    seeders: res.seeders,
    leechers: res.leechers,
    status: isExpired ? 'Expired' : 'Available',
    capabilities: {
      canPlay: true,
      canDownload: Boolean(res.directUrl || res.magnet),
    },
    parsed: res.parsed,
    score: res.score,
    scoreReasons: res.scoreReasons,
    discoveredAt: Date.now(),
    expiresAt,
  };
}

/**
 * Sources kept per library title.
 *
 * The library lives in the datastore, which is written whole; thirty sources
 * with the bulky derived fields dropped is a few kilobytes a title, and the
 * newest discoveries are the ones worth keeping.
 */
export const MAX_STORED_SOURCES = 120;

/** Episode addresses remembered per title; the newest win. */
const MAX_SOURCE_ADDRESSES = 40;

/**
 * What makes two stored sources the same release, across re-resolves.
 *
 * A provider link's `infoHash` is synthesised from its URL, so it changes every
 * time the link is re-signed — keying on it would store every refresh of one
 * release as a new row. Torrents have a real infohash; everything else is the
 * provider, the release name and the resolution, the same triple
 * `cs3/playedSource.ts` re-finds a release by.
 */
function releaseIdentity(source: StoredSource): string {
  const scope = `${source.season ?? ''}|${source.episode ?? ''}`;
  if (!source.directUrl && source.infoHash) return `${scope}|hash:${source.infoHash.toLowerCase()}`;
  const provider = (source.providerName || source.indexerName || '').toLowerCase();
  const release = (source.title || '').toLowerCase().replace(/\s+/g, ' ').trim();
  return `${scope}|${provider}|${release}|${source.resolution ?? ''}`;
}

/**
 * Folds newly discovered sources into what a library title already holds.
 *
 * A newer copy of a release replaces the older one in place — its link is the
 * fresh one — while keeping when it was first found. Nothing is dropped for
 * being expired: a magnet never expires, and an expired provider link still
 * names the release to re-resolve. Newest first, capped.
 */
export function mergeStoredSources(
  existing: StoredSource[],
  incoming: StoredSource[],
  cap = MAX_STORED_SOURCES
): StoredSource[] {
  const firstSeen = new Map(existing.map((source) => [releaseIdentity(source), source.discoveredAt]));
  const merged = new Map<string, StoredSource>();
  for (const source of incoming) {
    const id = releaseIdentity(source);
    if (merged.has(id)) continue;
    merged.set(id, { ...source, discoveredAt: firstSeen.get(id) ?? source.discoveredAt });
  }
  for (const source of existing) {
    const id = releaseIdentity(source);
    if (!merged.has(id)) merged.set(id, source);
  }
  return [...merged.values()].slice(0, cap);
}

/** The stored form, without what can be rebuilt on the way back out. */
function compactStoredSource(source: StoredSource): StoredSource {
  const { parsed: _parsed, scoreReasons: _reasons, ...rest } = source;
  return rest;
}


/**
 * Converts a StoredSource back into a TorrentResult format for playback or download.
 */
export function storedSourceToTorrentResult(src: StoredSource): TorrentResult {
  return {
    infoHash: src.infoHash || src.id,
    directUrl: src.directUrl,
    directHeaders: src.directHeaders,
    isM3u8: src.isM3u8,
    title: src.title,
    magnet: src.magnet || '',
    torrentUrl: src.torrentUrl,
    sizeBytes: src.sizeBytes || 0,
    seeders: src.seeders || 1,
    leechers: src.leechers || 0,
    indexerId: src.indexerId || 'library',
    indexerName: src.indexerName || src.sourceName || 'Stored source',
    providerName: src.providerName,
    parsed: src.parsed || {
      cleanTitle: src.title,
      resolution: (src.resolution as any) || 0,
      source: 'Unknown' as any,
      videoCodec: (src.videoCodec as any) || 'Unknown',
      audioCodecs: src.audioCodecs || [],
      hdr: [],
      languages: src.languages || [],
      isMultiAudio: (src.audioCodecs?.length ?? 0) > 1,
      isDualAudio: (src.audioCodecs?.length ?? 0) === 2,
      hasHardcodedSubs: false,
      isRepack: false,
      isProper: false,
      isRemastered: false,
      is3D: false,
      isSeasonPack: false,
      isCompleteSeries: false,
    },
    score: src.score || 0,
    qualityBasis: src.qualityBasis,
    scoreReasons: src.scoreReasons || ['Restored from saved Library sources'],
  };
}

export class LibraryStore {
  private datastore: Datastore;
  private entries = new Map<string, LibraryEntry>();
  private progress = new Map<string, WatchProgress>();
  private sources = new Map<string, SourceMemory>();

  constructor(datastore: Datastore) {
    this.datastore = datastore;
    this.restore();
  }

  private restore(): void {
    const entries = this.datastore.getObject<LibraryEntry[]>(ENTRIES_KEY, []);
    if (Array.isArray(entries)) for (const e of entries) if (e?.key) {
      if (e.sources) e.sources = e.sources.map(rejudgedStored);
      this.entries.set(e.key, e);
    }

    const progress = this.datastore.getObject<WatchProgress[]>(PROGRESS_KEY, []);
    if (Array.isArray(progress)) for (const p of progress) this.progress.set(progressId(p), p);

    const sources = this.datastore.getObject<SourceMemory[]>(SOURCE_MEMORY_KEY, []);
    if (Array.isArray(sources)) for (const s of sources) this.sources.set(progressId(s), s);
  }

  private persistEntries(): void {
    this.datastore.setObject(ENTRIES_KEY, [...this.entries.values()]);
  }

  private persistProgress(): void {
    const rows = [...this.progress.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    if (rows.length > MAX_PROGRESS_ROWS) {
      const keep = rows.slice(0, MAX_PROGRESS_ROWS);
      this.progress = new Map(keep.map((p) => [progressId(p), p]));
      this.datastore.setObject(PROGRESS_KEY, keep);
      return;
    }
    this.datastore.setObject(PROGRESS_KEY, rows);
  }

  private persistSources(): void {
    this.datastore.setObject(SOURCE_MEMORY_KEY, [...this.sources.values()]);
  }

  // --- library entries -----------------------------------------------------

  public upsertEntry(input: {
    title: string;
    originalTitle?: string;
    year?: number;
    type?: TvType;
    posterUrl?: string;
    backdropUrl?: string;
    plot?: string;
    genres?: string[];
    duration?: string;
    mediaUrl: string;
    status?: WatchStatus;
    sources?: StoredSource[];
    metadata?: LibraryItemMetadata;
  }): LibraryEntry | null {
    if (isPrivateSession()) {
      // Automatic add (no status provided, e.g. on playback) is never persisted in Incognito.
      if (!input.status) return null;
      // Explicit bucket selection is gated by allowExplicitSaves.
      if (!allowsExplicitSaves()) return null;
    }

    const key = canonicalKey(input.title, input.year);
    const now = Date.now();
    const existing = this.entries.get(key);

    // `urls` is what reopens this row; a links handle would be a dead one.
    const url = reopenableUrl(input.mediaUrl);

    const mergedSources = input.sources && input.sources.length > 0
      ? input.sources
      : existing?.sources;

    const entry: LibraryEntry = existing
      ? {
          ...existing,
          originalTitle: input.originalTitle ?? existing.originalTitle,
          posterUrl: input.posterUrl ?? existing.posterUrl,
          backdropUrl: input.backdropUrl ?? existing.backdropUrl,
          plot: input.plot ?? existing.plot,
          genres: input.genres ?? existing.genres,
          duration: input.duration ?? existing.duration,
          type: input.type ?? existing.type,
          urls: !url || existing.urls.includes(url) ? existing.urls : [...existing.urls, url],
          status: input.status ?? existing.status,
          sources: mergedSources,
          metadata: { ...existing.metadata, ...input.metadata },
          updatedAt: now,
        }
      : {
          key,
          title: input.title,
          originalTitle: input.originalTitle,
          year: input.year,
          type: input.type,
          posterUrl: input.posterUrl,
          backdropUrl: input.backdropUrl,
          plot: input.plot,
          genres: input.genres,
          duration: input.duration,
          urls: url ? [url] : [],
          status: input.status ?? WatchStatus.Watching,
          sources: input.sources,
          metadata: input.metadata,
          addedAt: now,
          updatedAt: now,
        };

    this.entries.set(key, entry);
    this.persistEntries();
    return entry;
  }

  public setStatus(key: string, status: WatchStatus): LibraryEntry | null {
    if (isPrivateSession() && !allowsExplicitSaves()) return null;
    const entry = this.entries.get(key);
    if (!entry) return null;
    entry.status = status;
    entry.updatedAt = Date.now();
    this.persistEntries();
    return entry;
  }

  public setUserRating(key: string, rating: number | undefined): LibraryEntry | null {
    if (isPrivateSession() && !allowsExplicitSaves()) return null;
    const entry = this.entries.get(key);
    if (!entry) return null;
    entry.userRating = rating;
    entry.updatedAt = Date.now();
    this.persistEntries();
    return entry;
  }

  public removeEntry(key: string, mediaUrl?: string): boolean {
    if (isPrivateSession() && !allowsExplicitSaves()) return false;
    const entry = this.entries.get(key);
    if (!entry) return false;

    if (mediaUrl && entry.urls.length > 1) {
      entry.urls = entry.urls.filter((u) => !urlsMatch(u, mediaUrl));
      if (entry.sourceAddresses) {
        entry.sourceAddresses = entry.sourceAddresses.filter((u) => !urlsMatch(u, mediaUrl));
      }
      entry.updatedAt = Date.now();
      for (const [id, p] of this.progress) {
        if (p.key === key && urlsMatch(p.mediaUrl, mediaUrl)) {
          this.progress.delete(id);
        }
      }
      this.persistEntries();
      this.persistProgress();
      return true;
    }

    const removed = this.entries.delete(key);
    if (removed) {
      for (const [id, p] of this.progress) if (p.key === key) this.progress.delete(id);
      this.persistEntries();
      this.persistProgress();
    }
    return removed;
  }

  public getEntries(status?: WatchStatus): LibraryEntry[] {
    const all = [...this.entries.values()];
    const filtered = status ? all.filter((e) => e.status === status) : all;
    return filtered.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public getEntry(key: string): LibraryEntry | null {
    return this.entries.get(key) ?? null;
  }

  public getEntryForUrl(mediaUrl: string): LibraryEntry | null {
    if (!mediaUrl) return null;
    for (const entry of this.entries.values()) {
      if (
        entry.urls.some((u) => urlsMatch(u, mediaUrl)) ||
        entry.sourceAddresses?.some((u) => urlsMatch(u, mediaUrl))
      ) {
        return entry;
      }
    }
    return null;
  }

  // --- source persistence --------------------------------------------------

  public setSources(key: string, sources: StoredSource[]): StoredSource[] {
    if (isPrivateSession()) return sources;
    const entry = this.entries.get(key);
    if (!entry) return sources;
    entry.sources = sources;
    entry.lastSourcesRefreshedAt = Date.now();
    entry.updatedAt = Date.now();
    this.persistEntries();
    return sources;
  }

  /**
   * Remembers that discovery for `address` is discovery for this title.
   *
   * A series is searched episode by episode, by each episode's own handle, and
   * none of those is the page address the entry is keyed by — so without this
   * no episode's sources would ever reach the library. An address belongs to
   * the first title that claims it and is never linked to two.
   */
  public linkSourceAddress(key: string, address: string): void {
    if (isPrivateSession()) return;
    const entry = this.entries.get(key);
    if (!entry || !address) return;
    const wanted = addressKey(address);
    if (entry.urls.some((url) => addressKey(url) === wanted)) return;
    if (entry.sourceAddresses?.some((known) => addressKey(known) === wanted)) return;
    for (const other of this.entries.values()) {
      if (other.sourceAddresses?.some((known) => addressKey(known) === wanted)) return;
    }
    entry.sourceAddresses = [address, ...(entry.sourceAddresses ?? [])].slice(0, MAX_SOURCE_ADDRESSES);
    this.persistEntries();
  }

  public getStoredSources(key: string): StoredSource[] {
    const entry = this.entries.get(key);
    return entry?.sources ?? [];
  }

  /**
   * Keeps what a discovery found for a title that is in the library.
   *
   * Called for every discovery the source cache records, so a title's saved
   * sources stay current without anyone pressing Refresh — the library is where
   * someone comes back to, and "the sources I found last time" is the part of
   * that visit a re-search cannot give back once a site has gone down.
   *
   * Matched on the page address the cache was keyed by. Returns the key of the
   * entry updated, or null when the address is not in the library.
   */
  public mergeDiscoveredSources(
    pageUrl: string,
    results: TorrentResult[],
    season?: number,
    episode?: number
  ): string | null {
    if (isPrivateSession()) return null;
    if (!pageUrl || results.length === 0) return null;
    const address = addressKey(pageUrl);
    const entry = [...this.entries.values()].find((candidate) =>
      [...candidate.urls, ...(candidate.sourceAddresses ?? [])].some(
        (url) => addressKey(url) === address
      )
    );
    if (!entry) return null;

    const incoming = results.map((result) =>
      compactStoredSource({ ...torrentResultToStoredSource(result), season, episode })
    );
    entry.sources = mergeStoredSources(entry.sources ?? [], incoming);
    entry.lastSourcesRefreshedAt = Date.now();
    // Deliberately not `updatedAt`: the library is ordered by what the viewer
    // did, and a background discovery is not something they did.
    this.persistEntries();
    return entry.key;
  }

  public updateSourceStatus(
    key: string,
    sourceId: string,
    status: SourceStatus,
    failureReason?: string
  ): void {
    if (isPrivateSession()) return;
    const entry = this.entries.get(key);
    if (!entry || !entry.sources) return;

    let modified = false;
    for (const s of entry.sources) {
      if (s.id === sourceId || s.infoHash === sourceId) {
        s.status = status;
        s.lastCheckedAt = Date.now();
        if (failureReason) s.failureReason = failureReason;
        modified = true;
      }
    }
    if (modified) {
      entry.updatedAt = Date.now();
      this.persistEntries();
    }
  }

  // --- the source that actually played -------------------------------------

  /**
   * Records the exact stream that delivered playback, with the query to
   * re-resolve it when its link expires.
   *
   * A source is recorded as working only after playback has genuinely run for a
   * few seconds — not when it was selected, and not when a URL was merely
   * attached. A release that opens and dies on the second GOP looks identical
   * to a good one at attach time, and saving it would send the viewer straight
   * back to a stream that already failed them.
   */
  public recordPlayedSource(input: {
    key: string;
    season?: number;
    episode?: number;
    source: StoredSource;
    origin: PlayedSource['origin'];
    positionSeconds?: number;
    durationSeconds?: number;
    preferences?: PlayedSource['preferences'];
  }): PlayedSource {
    const played = this.loadPlayedSources();
    const slot = LibraryStore.playedSlot(input.key, input.season, input.episode);
    const existing = played.get(slot);

    /**
     * The link is refreshed on every play, the identity is not.
     *
     * A source re-resolved through a new provider call carries a new signed URL
     * for the same release, and that is the value worth keeping — while
     * `playCount` and the original discovery time describe the release across
     * all of them.
     */
    const record: PlayedSource = {
      key: input.key,
      season: input.season,
      episode: input.episode,
      source: {
        ...input.source,
        status: 'Played',
        lastCheckedAt: Date.now(),
        failureReason: undefined,
      },
      origin: input.origin,
      playedAt: Date.now(),
      positionSeconds: input.positionSeconds,
      durationSeconds: input.durationSeconds,
      // A replay of the same release keeps the tracks chosen last time until
      // the player reports new ones.
      preferences:
        input.preferences ??
        (existing && LibraryStore.sameRelease(existing.source, input.source)
          ? existing.preferences
          : undefined),
      playCount: (existing?.playCount ?? 0) + 1,
    };

    // Incognito: a source learned privately must not steer normal mode.
    if (isPrivateSession()) return record;
    played.set(slot, record);
    this.persistPlayedSources(played);
    return record;
  }

  /**
   * Track choices and position, written onto an existing record only.
   *
   * Returns false when nothing was recorded for the slot — the source has not
   * yet played long enough to be one worth resuming.
   */
  public updatePlayedSourcePreferences(
    key: string,
    season: number | undefined,
    episode: number | undefined,
    patch: { preferences?: PlayedSource['preferences']; positionSeconds?: number }
  ): boolean {
    if (isPrivateSession()) return false;
    const played = this.loadPlayedSources();
    const slot = LibraryStore.playedSlot(key, season, episode);
    const existing = played.get(slot);
    if (!existing) return false;
    played.set(slot, {
      ...existing,
      preferences: patch.preferences
        ? { ...existing.preferences, ...patch.preferences }
        : existing.preferences,
      positionSeconds: patch.positionSeconds ?? existing.positionSeconds,
    });
    this.persistPlayedSources(played);
    return true;
  }

  /** Whether two stored sources name the same release (provider + title). */
  private static sameRelease(a: StoredSource, b: StoredSource): boolean {
    return (
      (a.providerName ?? a.indexerName) === (b.providerName ?? b.indexerName) && a.title === b.title
    );
  }

  public getPlayedSource(key: string, season?: number, episode?: number): PlayedSource | null {
    return this.loadPlayedSources().get(LibraryStore.playedSlot(key, season, episode)) ?? null;
  }

  /**
   * Every remembered source, newest first.
   *
   * The library screen's answer to "which of my titles have I actually got a
   * working stream for, and where did it come from?".
   */
  public listPlayedSources(limit = 200): PlayedSource[] {
    return [...this.playedSnapshot().all]
      .sort((a, b) => b.playedAt - a.playedAt)
      .slice(0, limit);
  }

  /** Every remembered source for one title, across its episodes. */
  public getPlayedSourcesForKey(key: string): PlayedSource[] {
    return [...(this.playedSnapshot().byKey.get(key) ?? [])].sort(
      (a, b) => (a.season ?? 0) - (b.season ?? 0) || (a.episode ?? 0) - (b.episode ?? 0)
    );
  }

  /**
   * The stored records, parsed once per stored value and indexed by title.
   *
   * Card states ask this once per poster, and each ask parsed the whole list —
   * 113KB on a real install, ~0.4s across one home screen. Read-only: the
   * methods that change a record parse their own copy through
   * {@link loadPlayedSources}, so nothing they touch leaks into this one.
   */
  private playedCache: {
    raw: string;
    all: PlayedSource[];
    byKey: Map<string, PlayedSource[]>;
  } | null = null;

  private playedSnapshot(): { all: PlayedSource[]; byKey: Map<string, PlayedSource[]> } {
    const raw = this.datastore.getString(PLAYED_SOURCE_KEY, '');
    if (this.playedCache?.raw === raw) return this.playedCache;
    const all = [...this.loadPlayedSources().values()];
    const byKey = new Map<string, PlayedSource[]>();
    for (const record of all) {
      const bucket = byKey.get(record.key);
      if (bucket) bucket.push(record);
      else byKey.set(record.key, [record]);
    }
    this.playedCache = { raw, all, byKey };
    return this.playedCache;
  }

  /**
   * Replaces the stored link after a re-resolve, keeping everything else.
   *
   * The release did not change — its provider, quality and identity are the
   * same — so overwriting the whole record would throw away `playCount` and the
   * original `playedAt` to save one URL.
   */
  public updatePlayedSourceLink(
    key: string,
    source: Pick<StoredSource, 'directUrl' | 'directHeaders' | 'magnet' | 'expiresAt' | 'isM3u8'>,
    season?: number,
    episode?: number
  ): PlayedSource | null {
    if (isPrivateSession()) return null;
    const played = this.loadPlayedSources();
    const slot = LibraryStore.playedSlot(key, season, episode);
    const record = played.get(slot);
    if (!record) return null;

    record.source = {
      ...record.source,
      ...source,
      status: 'Played',
      lastCheckedAt: Date.now(),
      failureReason: undefined,
    };
    played.set(slot, record);
    this.persistPlayedSources(played);
    return record;
  }

  /**
   * Marks a saved source as no longer obtainable.
   *
   * Kept rather than deleted, and that is deliberate. "This is the release that
   * used to work and the provider no longer has it" is more useful than the
   * entry silently vanishing, which reads as the app having forgotten. The UI
   * can offer to find something else from the same title.
   */
  public markPlayedSourceUnavailable(
    key: string,
    reason: string,
    season?: number,
    episode?: number
  ): void {
    if (isPrivateSession()) return;
    const played = this.loadPlayedSources();
    const slot = LibraryStore.playedSlot(key, season, episode);
    const record = played.get(slot);
    if (!record) return;

    record.source = {
      ...record.source,
      status: 'Unavailable',
      failureReason: reason,
      lastCheckedAt: Date.now(),
    };
    played.set(slot, record);
    this.persistPlayedSources(played);
  }

  public forgetPlayedSource(key: string, season?: number, episode?: number): boolean {
    const played = this.loadPlayedSources();
    const removed = played.delete(LibraryStore.playedSlot(key, season, episode));
    if (removed) this.persistPlayedSources(played);
    return removed;
  }

  /**
   * One slot per episode, not per title.
   *
   * A series is watched an episode at a time and each one resolves to its own
   * release; keying on the title alone would have episode 6 overwrite the
   * source that played episode 5.
   */
  private static playedSlot(key: string, season?: number, episode?: number): string {
    return `${key}::${season ?? ''}::${episode ?? ''}`;
  }

  private loadPlayedSources(): Map<string, PlayedSource> {
    const stored = this.datastore.getObject<PlayedSource[]>(PLAYED_SOURCE_KEY, []);
    const map = new Map<string, PlayedSource>();
    for (const record of Array.isArray(stored) ? stored : []) {
      if (!record?.key || !record.source) continue;
      record.source = rejudgedStored(record.source);
      map.set(LibraryStore.playedSlot(record.key, record.season, record.episode), record);
    }
    return map;
  }

  private persistPlayedSources(played: Map<string, PlayedSource>): void {
    /**
     * Bounded, oldest-played evicted first. Each record is a fraction of a KB,
     * but this lives in the datastore that Android backups round-trip through,
     * and an unbounded list there grows a user's backup without limit.
     */
    const all = [...played.values()].sort((a, b) => b.playedAt - a.playedAt);
    this.datastore.setObject(PLAYED_SOURCE_KEY, all.slice(0, MAX_PLAYED_SOURCES));
  }

  // --- watch progress ------------------------------------------------------

  public recordProgress(input: {
    title: string;
    year?: number;
    mediaUrl: string;
    posterUrl?: string;
    episodeTitle?: string;
    season?: number;
    episode?: number;
    positionSeconds: number;
    durationSeconds: number;
    type?: TvType;
  }): WatchProgress | null {
    // Incognito: no Continue Watching, no resume point.
    if (isPrivateSession()) return null;
    if (!Number.isFinite(input.positionSeconds) || !Number.isFinite(input.durationSeconds)) {
      return null;
    }
    if (input.durationSeconds <= 0) return null;

    const key = canonicalKey(input.title, input.year);
    const id = progressId({ key, season: input.season, episode: input.episode });
    const existing = this.progress.get(id);

    if (
      existing &&
      input.positionSeconds < RESUME_FLOOR_SECONDS &&
      existing.positionSeconds > RESUME_FLOOR_SECONDS
    ) {
      return existing;
    }

    const completed = input.positionSeconds / input.durationSeconds >= COMPLETION_THRESHOLD;

    const row: WatchProgress = {
      key,
      season: input.season,
      episode: input.episode,
      positionSeconds: input.positionSeconds,
      durationSeconds: input.durationSeconds,
      updatedAt: Date.now(),
      completed,
      title: input.title,
      episodeTitle: input.episodeTitle,
      posterUrl: input.posterUrl,
      // Continue Watching clicks this. A links handle here is the blank-page bug.
      mediaUrl: reopenableUrl(input.mediaUrl) ?? '',
    };

    this.progress.set(id, row);
    this.persistProgress();

    const entry = this.entries.get(key);
    if (!entry) {
      this.upsertEntry({
        title: input.title,
        year: input.year,
        type: input.type,
        posterUrl: input.posterUrl,
        mediaUrl: input.mediaUrl,
        status: WatchStatus.Watching,
      });
    } else if (entry.status === WatchStatus.PlanToWatch) {
      entry.status = WatchStatus.Watching;
      entry.updatedAt = Date.now();
      this.persistEntries();
    }

    return row;
  }

  public getProgress(key: string, season?: number, episode?: number): WatchProgress | null {
    return this.progress.get(progressId({ key, season, episode })) ?? null;
  }

  public getProgressForKey(key: string): WatchProgress[] {
    return [...this.progress.values()].filter((p) => p.key === key);
  }

  public getContinueWatching(limit = 20): WatchProgress[] {
    const newestPerKey = new Map<string, WatchProgress>();

    for (const row of this.progress.values()) {
      if (row.completed) continue;
      if (row.positionSeconds < RESUME_FLOOR_SECONDS) continue;
      // Dismissed, and not watched since. See `dismissedAt`.
      if (row.dismissedAt !== undefined && row.dismissedAt >= row.updatedAt) continue;
      const seen = newestPerKey.get(row.key);
      if (!seen || row.updatedAt > seen.updatedAt) newestPerKey.set(row.key, row);
    }

    return [...newestPerKey.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, limit);
  }

  /**
   * Takes one title off the Continue Watching row, keeping where it got to.
   *
   * Applied to every episode of the title rather than to one row, because the
   * row is *per title* — it shows the newest episode of a series as one card,
   * so dismissing only that episode would put the previous one back in its
   * place, which reads as the remove button not working.
   */
  public dismissFromContinueWatching(key: string): boolean {
    const at = Date.now();
    let changed = false;
    for (const row of this.progress.values()) {
      if (row.key !== key) continue;
      row.dismissedAt = at;
      changed = true;
    }
    if (changed) this.persistProgress();
    return changed;
  }

  /**
   * Empties the row without touching a single watch position.
   *
   * The confirmation says exactly this, because a "clear all" that people
   * expect to be destructive and is not would be its own surprise — and one
   * they would discover by finding their positions intact, which is the good
   * direction to be wrong in.
   */
  public clearContinueWatching(): number {
    const at = Date.now();
    let cleared = 0;
    for (const row of this.progress.values()) {
      if (row.completed) continue;
      if (row.dismissedAt !== undefined && row.dismissedAt >= row.updatedAt) continue;
      row.dismissedAt = at;
      cleared++;
    }
    if (cleared > 0) this.persistProgress();
    return cleared;
  }

  public clearProgress(key: string, season?: number, episode?: number): boolean {
    if (season === undefined && episode === undefined) {
      let removed = false;
      for (const [id, p] of this.progress) {
        if (p.key === key) {
          this.progress.delete(id);
          removed = true;
        }
      }
      if (removed) this.persistProgress();
      return removed;
    }
    const removed = this.progress.delete(progressId({ key, season, episode }));
    if (removed) this.persistProgress();
    return removed;
  }

  // --- source memory -------------------------------------------------------

  public rememberSource(input: Omit<SourceMemory, 'chosenAt'>): void {
    if (isPrivateSession()) return;
    this.sources.set(progressId(input), { ...input, chosenAt: Date.now() });
    this.persistSources();
  }

  public recallSource(key: string, season?: number, episode?: number): SourceMemory | null {
    return this.sources.get(progressId({ key, season, episode })) ?? null;
  }

  // --- portability ---------------------------------------------------------

  /**
   * Empties the library, so a Replace restore can make it match the file.
   *
   * Only `importAll`'s three maps are cleared. Played sources are keyed by
   * title/season/episode and are re-derived from what actually plays, so
   * dropping them here would lose the record of which source worked while
   * restoring nothing in its place — the backup does not carry them.
   */
  public clearAll(): { entries: number; progress: number; sources: number } {
    const counts = {
      entries: this.entries.size,
      progress: this.progress.size,
      sources: this.sources.size,
    };
    this.entries.clear();
    this.progress.clear();
    this.sources.clear();
    this.persistEntries();
    this.persistProgress();
    this.persistSources();
    return counts;
  }

  public exportAll(): {
    entries: LibraryEntry[];
    progress: WatchProgress[];
    sources: SourceMemory[];
  } {
    return {
      entries: [...this.entries.values()],
      progress: [...this.progress.values()],
      sources: [...this.sources.values()],
    };
  }

  /*
   * Whole-collection writes for a backup restore. The restore has already
   * decided row by row what each collection should hold; these only store it,
   * in one write each, so an interrupted restore never leaves half a merge.
   */

  public replaceEntries(rows: LibraryEntry[]): void {
    this.entries = new Map(rows.filter((row) => row?.key).map((row) => [row.key, row]));
    this.persistEntries();
  }

  public replaceProgress(rows: WatchProgress[]): void {
    this.progress = new Map(rows.filter((row) => row?.key).map((row) => [progressId(row), row]));
    this.persistProgress();
  }

  public replaceSourceMemory(rows: SourceMemory[]): void {
    this.sources = new Map(rows.filter((row) => row?.key).map((row) => [progressId(row), row]));
    this.persistSources();
  }

  /** Every played source, unbounded by the list limit, for a backup. */
  public exportPlayedSources(): PlayedSource[] {
    return [...this.loadPlayedSources().values()];
  }

  public replacePlayedSources(rows: PlayedSource[]): void {
    const map = new Map<string, PlayedSource>();
    for (const row of rows) {
      if (!row?.key || !row.source) continue;
      map.set(LibraryStore.playedSlot(row.key, row.season, row.episode), row);
    }
    this.persistPlayedSources(map);
  }

  public importAll(payload: {
    entries?: LibraryEntry[];
    progress?: WatchProgress[];
    sources?: SourceMemory[];
  }): { entries: number; progress: number; sources: number } {
    let entryCount = 0;
    let progressCount = 0;
    let sourceCount = 0;

    for (const entry of payload.entries ?? []) {
      if (!entry?.key) continue;
      const existing = this.entries.get(entry.key);
      if (!existing || entry.updatedAt > existing.updatedAt) {
        this.entries.set(entry.key, {
          ...entry,
          urls: [...new Set([...(existing?.urls ?? []), ...(entry.urls ?? [])])],
        });
        entryCount++;
      }
    }

    for (const row of payload.progress ?? []) {
      if (!row?.key) continue;
      const id = progressId(row);
      const existing = this.progress.get(id);
      if (!existing || row.updatedAt > existing.updatedAt) {
        this.progress.set(id, row);
        progressCount++;
      }
    }

    for (const source of payload.sources ?? []) {
      if (!source?.key) continue;
      const id = progressId(source);
      const existing = this.sources.get(id);
      if (!existing || source.chosenAt > existing.chosenAt) {
        this.sources.set(id, source);
        sourceCount++;
      }
    }

    this.persistEntries();
    this.persistProgress();
    this.persistSources();
    return { entries: entryCount, progress: progressCount, sources: sourceCount };
  }
}

function progressId(row: { key: string; season?: number; episode?: number }): string {
  return `${row.key}|${row.season ?? ''}|${row.episode ?? ''}`;
}
