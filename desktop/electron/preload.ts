import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { SiteState } from './cs3/siteWindow';
import type { LiveAdded, LiveKind, LivePage, LiveQuery } from '../src/types/live';
import type { AspectRatioMode } from '../src/types/player';
import type { LogLevel } from './logging/logger';
import type {
  ProviderCatalog,
  ProviderCatalogPage,
  ProviderDrm,
  SearchHistoryEntry,
  SearchOptions,
  SearchResponse,
  SearchSuggestion,
  SuggestionUpdate,
  EntitySuggestion,
  SearchCategory,
} from '../src/types/api';
import type { OttPlatformView } from './cs3/ottPlatforms';
import type { AppUpdateState } from './appUpdate/appUpdateService';
import type { PlaybackTelemetryRecord, TelemetrySummary } from './media/playbackTelemetry';
import type { ManagedToolName, ToolOrigin, ToolResolution } from './platform/toolResolver.ts';
import type {
  DependencyManagerSnapshot,
  DependencyReminderAction,
  DependencyReminderPrefs,
  OptionalDependencyId,
} from '../src/types/dependencies';
import type { ProfileState, SourceProfile } from './cs3/sourceProfiles.ts';
import type {
  ProfileActionResult,
  ProfileAvatarId,
  ProfileDraft,
  UserProfilesState,
} from '../src/types/profiles';
import type {
  FloatingPlayerAction,
  FloatingPlayerClosedEvent,
  FloatingPlayerPayload,
  FloatingPlayerStateSnapshot,
} from '../src/types/player';

/**
 * The whole profile picture, answered by every profile call.
 *
 * `label` and `narrowed` are derived in the main process rather than in the
 * renderer so the scope button and the search itself cannot disagree about
 * whether anything is narrowed — the disagreement that produced a button
 * reading "1 source" over a search of two hundred.
 */
export interface SourceProfileSnapshot {
  ok: boolean;
  error?: string;
  profiles: SourceProfile[];
  activeId: string;
  draft: ProfileState['draft'];
  /** The profile new searches start from; absent means All sources. */
  defaultId?: string;
  label: string;
  narrowed: boolean;
}
import type { NativeProviderSummary } from './cs3/nativeProviderRegistry';
import type { DownloadRequestResult, DownloadTask, DownloadTidyPlan, DownloadTidyResult } from '../src/types/download';
import type { Segment, SegmentQuery } from '../src/utils/mediaSegments';
import type { SegmentMarks } from '../src/utils/segmentMarks';
import type { AppResetOverview, AppResetRequest, AppResetResult } from '../src/types/appReset';
import type {
  BackupAnalysis,
  BackupOverview,
  BackupSaveRequest,
  BackupSaveResult,
  RestorePlan,
  RestoreSummary,
} from '../src/types/backup';
import type { MeasuredMedia, SwarmReport } from '../src/types/torrent';
import type { SourceVerdict } from '../src/utils/sourceVerdict';
import type { TorrentContents } from './torrent/torrentContents';
import type { TorrentImportRecord } from './torrent/torrentImport';
import type { StorageReport } from './storage/appStorage.ts';
import type { SitePlugin, PluginCompatibilityReport, ProviderTreeRepository } from '../src/types/plugin';
import type {
  IndexerConfig,
  IndexerHealth,
  SourcePreferences,
  TorrentFileEntry,
  TorrentResult,
  TorrentStreamStats,
} from '../src/types/torrent';
import type { OfficialRepository } from './officialRepositories';
import type { ExtensionFailure } from './cs3/extensionFailures';
import type { SourceFixState } from './cs3/sourceFixes';
import type { ExtensionJobRequest, ExtensionJobScope, ExtensionJobsSnapshot, RefusedRequest } from './cs3/extensionJobs';
import type { SaveSearchInput, SavedSearch, SavedSearchSummary } from './savedSearches';
import type { MetadataDetail } from './metadataProvider';
import type { ExtendedMetadata, PromoResolution, TitleVideo } from '../src/types/metadata';
import type { RelatedMediaResult, RelatedMediaSearchRequest } from '../src/types/relatedMedia';
import type { Filmography, FilmographyRequest } from '../src/types/filmography';
import type { CanonicalMediaIdentity, MediaRating } from '../src/types/ratings';
import type {
  TitleInteraction,
  TitleInteractionQuery,
  VisitRecord,
} from '../src/types/interactions';
import type { EnrichmentRequest } from './metadata/enrichmentService';
import type { SourceResponse, StreamAttempt } from './contentService';
import type {
  ExtensionProvider,
  PluginRuntimeReport,
  ProviderLoadProgress,
  RepositoryFetchResult,
} from './pluginManager';
import type { StartupProfile } from './startupProfile.ts';
import type { StartupTaskReport } from './util/startupQueue.ts';
import type { ProbeConfig } from './media/mediaInspector';
import type { SearchScope, SearchScopeEdit } from './searchScope';
import type { SearchSnapshot } from './searchSession';
import type { DnsPreset, NetworkSettings } from './networkSettings';
import type { SystemRuntimeStatus, RuntimeProgress } from './cs3/runtimeProvisioner';
import type { Bookmark } from './cs3/bookmarkStore';
import type { PageSnapshot, PageSnapshotInput } from './cs3/pageSnapshot.ts';
import type { DiscoveryCursor, DiscoveryRow, DiscoverySection } from './cs3/discovery';
import type { PrefetchState } from './cs3/sourcePrefetcher';
import type { EnrichedMetadata } from './cs3/titleEnricher';
import type {
  AnalyticsSettings,
  ProviderAnalyticsRecord,
  ProviderPreference,
  ProviderRecommendation,
  ProviderScore,
  RankingCriterionInfo,
} from '../src/types/analytics';
import type {
  CommunityContentKind,
  CommunitySettings,
  CommunityState,
  DownReason,
  ViewerStanding,
  VoteResult,
} from '../src/types/community';
import type {
  AvailableUpdate,
  IgnoredExtensionUpdate,
  UpdateCheckResult,
  UpdateOutcome,
  UpdateSettings,
} from './cs3/extensionUpdater';
import type { BatchDownloadRequest, BatchProgress } from './cs3/batchDownloader';
import type {
  AdultStateSnapshot,
  BootstrapProgress,
  EverythingOffer,
  EverythingStarted,
  RegionAffectedRepository,
  RegionalPreview,
  RegionState,
} from './cs3/bootstrap';
import type { EverythingOptions } from './cs3/everythingPlan.ts';
import type { TitleOutcome, TitleOutcomeKind } from './cs3/titleOutcomes';
import type { UserDataResetRequest, UserDataResetResult, UserDataSummary } from '../src/types/userData';
import type {
  StoredSource,
  PlayedSource,
  PlaybackPreferences,
} from '../src/types/library';
import type {
  HistoryEvent,
  HistoryFilter,
  HistoryListResponse,
  HistoryStats,
} from '../src/types/history';
import type { DiagnosticRecord, DiagnosticStage } from './cs3/diagnostics';
import type { ExtensionIssue, IssueSummary } from './cs3/extensionIssues';
import type { ExternalPlayer } from './externalPlayer';
import type { ExternalPlaybackSnapshot, StoredPlayerPreferences } from '../src/types/player';
import type {
  LibraryEntry,
  SourceMemory,
  WatchProgress,
  WatchStatus,
} from './cs3/libraryStore';
import type { StreamHandle } from './torrent/torrentEngine';
import type { PlaybackSnapshot, SourceExpansion } from './playbackSession';
import type { SubtitleFindResult, SubtitleQuery, SubtitleSearchResult } from './subtitleService';
import type { SavedSubtitle, SaveRequest as SubtitleSaveRequest } from './subtitles/subtitleLibrary';
export type { SavedSubtitle };
import type { PrivacyState, IncognitoSettings } from './cs3/privacyMode';
export type { PrivacyState, IncognitoSettings };
export type SubtitleDownloadRequest = Omit<SubtitleSaveRequest, 'vtt'> & { vtt?: string };
import type {
  PlaybackDiagnosticEvent,
  PlaybackStreamRequest,
  PlaybackStreamResponse,
  RendererCapabilities,
  SourceCapabilityModel,
  PlaybackRuntimeReport,
  FormatSupportReport,
} from '../src/types/media';
import type { RendererFailure, TelemetryConsent, TelemetryScreen, TelemetrySettings } from '../src/types/telemetry';
import type {
  MpvCommandResult,
  MpvEngineStatus,
  MpvOpenRequest,
  MpvViewport,
  MpvSnapshot,
  PictureAndSoundSettings,
} from '../src/types/mpv';

/**
 * Typed, allow-listed IPC surface (ARCH-2 / SEC-9).
 *
 * Handlers that can fail return an `{ ok, error }` envelope rather than
 * rejecting, so a transport failure surfaces in the UI as a message the user can
 * act on instead of an unhandled rejection in the renderer.
 */

export interface Envelope {
  ok: boolean;
  error?: string;
}

/** The extension sandbox switch and what the running runtime actually has. */
export interface ExtensionSandboxState extends Envelope {
  /** The viewer's switch. */
  enabled: boolean;
  /** Live state; null while the runtime cannot start (`reason` says why). */
  sandbox: { state: 'on' | 'off' | 'unavailable'; detail: string; limits: string[] } | null;
  available: boolean;
  reason: string;
}

export interface CloudStreamElectronAPI {
  // Content
  searchAll: (
    query: string,
    options?: SearchOptions
  ) => Promise<Envelope & { results: SearchResponse[] }>;

  /**
   * Opens a search and returns its opening snapshot immediately.
   *
   * Push-shaped, like `startPlayback`: results, per-source outcomes and the
   * resolved scope all arrive afterwards through {@link onSearchUpdate}. The
   * search can be abandoned with {@link cancelSearch} once the viewer has found
   * what they wanted, which stops the providers still scraping.
   */
  startSearch: (
    query: string,
    options?: SearchOptions
  ) => Promise<Envelope & { snapshot: SearchSnapshot | null }>;
  cancelSearch: (id: string) => Promise<Envelope & { snapshot: SearchSnapshot | null }>;
  /**
   * The search now on screen, when several run at once (null: none of them).
   * Its provider requests go ahead of the others'; nothing else changes.
   */
  focusSearch: (id: string | null) => Promise<Envelope>;
  /** Returns an unsubscribe function. */
  onSearchUpdate: (callback: (snapshot: SearchSnapshot) => void) => () => void;
  /**
   * A catalogue row for browsing, not a search.
   *
   * Answers from the metadata catalogues in a few hundred milliseconds instead
   * of waiting on every installed scraper. Pass a provider name to browse that
   * one provider's own library instead.
   */
  browse: (query: string, provider?: string) => Promise<Envelope & { results: SearchResponse[] }>;
  /**
   * What happened last time each title was opened, keyed by URL.
   *
   * `no-sources` is the source's problem and is worth showing on the row;
   * `app-error` is ours, and is shown as such rather than as the title being
   * unavailable — blaming the content for our own bug is how one broken
   * translation pass came to look like a hundred broken providers.
   */
  getTitleOutcomes: () => Promise<Record<string, TitleOutcome>>;

  /**
   * Recorded provider failures, newest first.
   *
   * What makes one of these actionable is the tuple — which provider, on which
   * query, for which item, at what address — not the message, so all of it is
   * kept and `reportDiagnostics` renders it as pasteable text.
   */
  getDiagnostics: (
    limit?: number,
    /** Defaults to problems only; pass `info` too for the full activity log. */
    levels?: Array<'error' | 'warn' | 'info'>
  ) => Promise<
    Envelope & { records: DiagnosticRecord[]; total: number; filePath: string }
  >;
  clearDiagnostics: () => Promise<Envelope>;
  /** Omit `ids` for the whole log; pass them for the one failure on screen. */
  /**
   * Renders a pasteable report.
   *
   * `mode: 'current'` narrows to the failure described by `context`; `'full'`
   * takes the session. Both deduplicate repeated events into occurrence counts,
   * so the full report stays readable even when a provider failed in a loop.
   */
  reportDiagnostics: (options?: {
    ids?: string[];
    mode?: 'current' | 'full';
    context?: { query?: string; title?: string; url?: string; source?: string; message?: string };
  }) => Promise<Envelope & { text: string; records: number }>;
  recordDiagnostic: (entry: {
    level: 'error' | 'warn';
    stage: DiagnosticStage;
    source?: string;
    query?: string;
    title?: string;
    url?: string;
    message: string;
    detail?: string;
  }) => Promise<Envelope>;
  recordTitleOutcome: (
    url: string,
    kind: TitleOutcomeKind,
    reason?: string
  ) => Promise<Envelope>;
  /**
   * Title metadata, from cache when there is one.
   *
   * Returns immediately on a hit whatever its age; a stale entry is refreshed
   * behind the call and the result arrives through {@link onDetailUpdate}.
   */
  loadMedia: (url: string) => Promise<Envelope & { detail: MetadataDetail | null }>;
  /** Fires when a background refresh produced newer metadata. Returns a disposer. */
  onDetailUpdate: (
    callback: (payload: { url: string; detail: MetadataDetail }) => void
  ) => () => void;
  /**
   * Cast, crew, ratings, the debut date and production notes.
   *
   * Separate from {@link loadMedia} because it answers a different question and
   * costs a different amount: `loadMedia` is what the app can play and a Play
   * press waits for it, this is what the title *is* and nothing waits for it.
   * Resolves at once with whatever is cached; the rest arrives through
   * {@link onExtendedMetadata} as each of the four catalogues answers.
   */
  getExtendedMetadata: (
    request: EnrichmentRequest
  ) => Promise<Envelope & { metadata: ExtendedMetadata | null }>;
  /**
   * What is already cached, contacting nothing.
   *
   * A peek, so the caller can decide whether to draw a cast rail on first paint
   * without that decision starting four requests.
   */
  peekExtendedMetadata: (
    url: string
  ) => Promise<Envelope & { metadata: ExtendedMetadata | null; stale: boolean }>;
  /** Fires as each catalogue lands, with a fuller record. Returns a disposer. */
  onExtendedMetadata: (callback: (metadata: ExtendedMetadata) => void) => () => void;
  /**
   * What the app already knows about each of these titles, for their cards.
   *
   * Batched deliberately: a catalogue page is forty posters and this reads five
   * in-memory maps, so forty round trips would be the cost of drawing one
   * screen. Keyed on the `url` each row asked with, because that is what the
   * caller holds per card.
   */
  summariseInteractions: (
    queries: TitleInteractionQuery[]
  ) => Promise<Envelope & { interactions: Record<string, TitleInteraction> }>;
  /** Records that a details page was opened. Keyed on the work, not the address. */
  recordTitleVisit: (
    title: string,
    year?: number
  ) => Promise<Envelope & { visit: VisitRecord | null }>;
  /** Forgets which titles have been opened. Returns how many there were. */
  clearTitleVisits: () => Promise<Envelope & { cleared: number }>;
  /** Forgets what one provider answered for one work (the card's mark), so it is asked fresh. */
  forgetProviderAttempt: (title: string, year: number | undefined, provider: string) => Promise<Envelope & { forgotten: boolean }>;
  /** Drops every cached record. Returns how many there were. */
  clearExtendedMetadata: () => Promise<Envelope & { cleared: number }>;
  /** Searches public repositories (YouTube) keylessly for trailers and promos of any content. */
  findTrailers: (title: string, year?: number) => Promise<Envelope & { videos: TitleVideo[] }>;
  /** Discovers open trailers, teasers, and clips for any search query across public sources. */
  searchTrailers: (query: string, options?: { maxResults?: number }) => Promise<Envelope & { videos: TitleVideo[] }>;
  /** Discovers on-demand reviews, explanations, recaps, and related media from public sources. */
  /** Everything else a person or studio made — see `metadata/filmography.ts`. */
  getFilmography: (request: FilmographyRequest) => Promise<Envelope & { filmography: Filmography | null }>;
  /** Forgets the reviews and explanations found for one title. */
  forgetRelatedMedia: (request: RelatedMediaSearchRequest) => Promise<Envelope & { removed: boolean }>;
  findRelatedMedia: (
    request: RelatedMediaSearchRequest
  ) => Promise<Envelope & { results: RelatedMediaResult[]; cached?: boolean }>;
  /** Fetches consolidated media ratings across IMDb, Rotten Tomatoes, Metacritic, and TMDB. */
  getMediaRatings: (
    identity: CanonicalMediaIdentity
  ) => Promise<Envelope & { ratings: MediaRating[]; cached?: boolean }>;
  /** Forces a fresh fetch of media ratings, bypassing the cache. */
  refreshMediaRatings: (
    identity: CanonicalMediaIdentity
  ) => Promise<Envelope & { ratings: MediaRating[] }>;
  /**
   * Turns a trailer's page address into a stream the player can open.
   *
   * Spawns yt-dlp, so it is a press rather than a page load — 1–3 seconds, and
   * the card shows it. The reply is a *proxied provider URL*, not a playable
   * one: the caller passes it to {@link preparePlaybackStream} exactly like
   * every other source.
   */
  resolvePromoVideo: (pageUrl: string) => Promise<PromoResolution>;
  /** Reads a trailer's page ahead of the press, so it starts sooner. */
  prefetchPromoVideo: (pageUrl: string) => Promise<void>;
  getSources: (request: {
    mediaUrl: string;
    season?: number;
    episode?: number;
    titleOverride?: string;
  }) => Promise<Envelope & SourceResponse>;
  getPluginRuntimeStatus: () => Promise<{
    available: boolean;
    installedCount: number;
    reason: string;
  }>;

  // Search assistance: what the user probably meant, and what they asked before.
  /**
   * Title autocomplete merged across catalogues; tolerant of misspellings.
   *
   * **Answers at once, then improves.** The reply carries whatever is already
   * cached — this query's rows, or a shorter query's re-filtered — so a
   * keystroke inside a word draws with no network at all. `done` says whether
   * anything more is coming; when it is false, {@link onSuggestionUpdate}
   * carries each catalogue as it lands.
   */
  suggestTitles: (
    query: string,
    /** What to look for; empty or omitted is everything. */
    categories?: SearchCategory[]
  ) => Promise<Envelope & { suggestions: SearchSuggestion[]; done: boolean; entities?: EntitySuggestion[] }>;
  /**
   * Fuller suggestion lists, as each catalogue answers.
   *
   * Carries the query it belongs to: the fan-out outlives the keystroke that
   * started it, so a listener must drop anything that no longer names what is
   * in the box rather than replacing a newer list with an older one.
   */
  onSuggestionUpdate: (callback: (update: SuggestionUpdate) => void) => () => void;
  /**
   * Subtitles for what is playing, from both sources that have them.
   *
   * `imdbId` drives the OpenSubtitles lookup. `mediaUrl` is what unlocks the
   * other half: a `cs3ext://` URL lets the provider be asked for the subtitles
   * it published with the stream, which is often the only set that exists for
   * content the catalogues have never heard of.
   */
  /**
   * Every subtitle worth offering, ranked, with the best per language marked.
   * `sources` says which catalogue failed, so a failure never reads as "none".
   */
  findSubtitles: (
    query: SubtitleQuery & { mediaUrl?: string; sourceUrl?: string }
  ) => Promise<Envelope & Partial<SubtitleFindResult> & { results: SubtitleSearchResult[] }>;
  /** Downloads one subtitle, already converted from SubRip to WebVTT. */
  fetchSubtitle: (url: string) => Promise<Envelope & { vtt: string }>;
  /** Incognito (PRD-52): whole state on every call and every push. */
  getPrivacyState: () => Promise<PrivacyState>;
  setIncognito: (active: boolean) => Promise<PrivacyState>;
  updatePrivacySettings: (partial: Partial<IncognitoSettings>) => Promise<PrivacyState>;
  onPrivacyChanged: (callback: (state: PrivacyState) => void) => () => void;
  /** The adult gate changed, from any screen, the backup restore or the session unlock. */
  onAdultChanged: (
    callback: (
      state: Partial<AdultStateSnapshot> & { mode: 'off' | 'ask' | 'on'; allowed: boolean }
    ) => void
  ) => () => void;
  getTelemetrySettings: () => Promise<TelemetrySettings>;
  setTelemetryConsent: (key: keyof TelemetryConsent, enabled: boolean) => Promise<TelemetrySettings>;
  /** Notes that the viewer was shown what is shared, so it is said once. */
  acknowledgeSharing: () => Promise<void>;
  resetTelemetryIdentity: () => Promise<TelemetrySettings>;
  recordTelemetryScreen: (screen: TelemetryScreen) => Promise<void>;
  reportRendererError: (failure: RendererFailure, stack?: string, errorName?: string) => Promise<void>;
  /** Saves a subtitle to the subtitle folder; reuses an existing copy unless `refresh`. */
  downloadSubtitle: (request: SubtitleDownloadRequest) => Promise<Envelope & { entry: SavedSubtitle | null; reused: boolean }>;
  /** Subtitles saved for one title (and episode). */
  listSavedSubtitles: (
    title: string,
    year?: number,
    season?: number,
    episode?: number
  ) => Promise<Envelope & { entries: SavedSubtitle[] }>;
  readSavedSubtitle: (id: string) => Promise<Envelope & { vtt: string }>;
  removeSavedSubtitle: (id: string) => Promise<{ ok: boolean }>;

  getSearchHistory: () => Promise<SearchHistoryEntry[]>;
  removeSearchHistory: (query: string) => Promise<SearchHistoryEntry[]>;
  clearSearchHistory: () => Promise<SearchHistoryEntry[]>;
  /**
   * Search results kept on request, dated, to reopen later. Unlike history,
   * which keeps only queries, these keep the rows — page addresses, which do
   * not expire — and the screen always says when they were saved.
   */
  saveSearchResults: (
    input: SaveSearchInput
  ) => Promise<Envelope & { saved: SavedSearchSummary | null }>;
  listSavedSearches: () => Promise<SavedSearchSummary[]>;
  getSavedSearch: (id: string) => Promise<SavedSearch | null>;
  removeSavedSearch: (id: string) => Promise<SavedSearchSummary[]>;

  // Torrent streaming
  startStream: (
    source: TorrentResult,
    season?: number,
    episode?: number
  ) => Promise<Envelope & { handle: StreamHandle | null }>;
  /** Tries ranked sources in order until one produces playable data. */
  startBestStream: (
    sources: TorrentResult[],
    season?: number,
    episode?: number
  ) => Promise<
    Envelope & {
      handle: StreamHandle | null;
      source: TorrentResult | null;
      attempts: StreamAttempt[];
    }
  >;
  /** Finds sources and starts the first that works, in one round trip. */
  autoPlay: (request: {
    mediaUrl: string;
    season?: number;
    episode?: number;
    titleOverride?: string;
  }) => Promise<
    Envelope & {
      handle: StreamHandle | null;
      source: TorrentResult | null;
      attempts: StreamAttempt[];
    }
  >;
  // Playback sessions — the progressive "press play, watch it resolve" flow.
  /** Opens the session; returns as soon as it exists, not when a stream is ready. */
  startPlayback: (
    request: { mediaUrl: string; season?: number; episode?: number; titleOverride?: string },
    title: string,
    episodeTitle?: string,
    /**
     * `persistent`: keep trying on its own — every source in turn, then every
     * provider and indexer — instead of stopping to ask. Standard mode.
     */
    options?: { persistent?: boolean; resumeKey?: string; preferSource?: StoredSource }
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  /** Starts the best source found so far instead of waiting for every indexer. */
  /** Abandons a source that started but will not play, and tries the next. */
  skipPlaybackSource: (
    sessionId: string,
    reason: string,
    verdict?: SourceVerdict,
    failedHash?: string
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  playbackPlayNow: (
    sessionId: string
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  playbackSelectSource: (
    sessionId: string,
    infoHash: string,
    options?: { failover?: boolean }
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  /** Refresh, continue within the selected scope, or retry unsuccessful providers. */
  playbackRefreshSources: (
    sessionId: string,
    widen?: boolean | SourceExpansion,
    origin?: string,
    removeOnly?: boolean
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  /**
   * Finds sources without starting one — the detail screen's picker.
   *
   * Reports through `onPlaybackUpdate` like playing does, so the caller filters
   * snapshots by the session id this returns.
   */
  startSourceDiscovery: (
    request: { mediaUrl: string; season?: number; episode?: number; titleOverride?: string },
    title: string,
    episodeTitle?: string,
    options?: { bypassCache?: boolean }
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  /** Stops waiting for the remaining providers; keeps what has been found. */
  playbackCancelSourceSearch: (
    sessionId: string
  ) => Promise<Envelope & { snapshot: PlaybackSnapshot | null }>;
  stopPlayback: (sessionId: string, keepFiles?: boolean) => Promise<Envelope>;
  recordBufferHeartbeat: (
    sessionId: string,
    bufferedSeconds: number,
    currentBitrate?: number
  ) => Promise<Envelope>;
  recordBufferStall: (sessionId: string) => Promise<Envelope>;
  onPlaybackUpdate: (callback: (snapshot: PlaybackSnapshot) => void) => () => void;

  /** Resolved-source cache: how much is stored, and a way to drop it. */
  /** Providers registered by installed extensions, plus which are switched off. */
  /**
   * How many extension providers a search asks at once.
   *
   * Raising it past the machine's core count mostly moves the queue into the
   * sidecar; lowering it helps a slow connection, where every simultaneous
   * scrape contends for the same bandwidth.
   */
  getSearchConcurrency: () => Promise<{ value: number; min: number; max: number; def: number }>;
  setSearchConcurrency: (
    value: number
  ) => Promise<{ value: number; min: number; max: number; def: number }>;

  /** First-run install of the bundled repositories. Returns an unsubscribe fn. */
  getBootstrapProgress: () => Promise<BootstrapProgress>;
  onBootstrapProgress: (callback: (progress: BootstrapProgress) => void) => () => void;
  /**
   * Adult content, off by default. Turning it off hides adult repositories from
   * the catalogue and withdraws every NSFW provider from search immediately.
   */
  setAdultAllowed: (
    enabledOrOptions:
      | boolean
      | { enabled?: boolean; doNotAskAgain?: boolean; blurred?: boolean },
    options?: { doNotAskAgain?: boolean; blurred?: boolean }
  ) => Promise<Envelope & Partial<AdultStateSnapshot> & { enabled: boolean; providers: string[] }>;
  /**
   * Full adult content availability, visual privacy, and startup prompt state.
   */
  getAdultMode: () => Promise<
    Envelope & Partial<AdultStateSnapshot> & { mode: 'off' | 'ask' | 'on'; allowed: boolean }
  >;
  /** PRD-54: the viewer's content regions, and whether they have been asked yet. */
  getRegions: () => Promise<RegionState>;
  /**
   * Stores a selection; additions run in the background (bootstrap progress).
   * `affected` lists what a removed region leaves behind, for review only.
   */
  setRegions: (
    selection: string[],
    options?: {
      crossRegion?: boolean;
      /** Onboarding's review: extensions added to, or left out of, the plan. */
      include?: string[];
      exclude?: string[];
      /** Then read every repository and queue every eligible extension. */
      downloadAll?: boolean;
    }
  ) => Promise<Envelope & { state: RegionState; affected: RegionAffectedRepository[] }>;
  /** What a selection would install, for onboarding's review. Adds nothing. */
  previewRegions: (selection: string[], options?: { crossRegion?: boolean }) => Promise<Envelope & RegionalPreview>;
  /** What "Install everything" would do. Reads every repository's list and adds nothing. */
  offerEverything: () => Promise<Envelope & { offer?: EverythingOffer }>;
  onEverythingReading: (callback: (progress: { read: number; total: number }) => void) => () => void;
  /** Queues it, from the lists the offer was made on; progress is the extension queue's. */
  installEverything: (
    options: EverythingOptions
  ) => Promise<Envelope & Partial<EverythingStarted & { snapshot: ExtensionJobsSnapshot }>>;
  /** The choices of a run that was stopped or cut short, to go on with. */
  getUnfinishedEverything: () => Promise<EverythingOptions | null>;
  setAdultMode: (
    mode: 'off' | 'ask' | 'on',
    options?: { blurred?: boolean; doNotAskAgain?: boolean }
  ) => Promise<
    Envelope &
      Partial<AdultStateSnapshot> & {
        mode: 'off' | 'ask' | 'on';
        allowed?: boolean;
        providers?: string[];
      }
  >;
  unlockAdultForSession: (options?: { doNotAskAgain?: boolean; blurred?: boolean }) => Promise<
    Envelope &
      Partial<AdultStateSnapshot> & {
        mode: 'off' | 'ask' | 'on';
        allowed: boolean;
        providers: string[];
      }
  >;
  lockAdultForSession: (options?: { doNotAskAgain?: boolean; blurred?: boolean }) => Promise<
    Envelope &
      Partial<AdultStateSnapshot> & {
        mode: 'off' | 'ask' | 'on';
        allowed: boolean;
        providers: string[];
      }
  >;

  getExtensionProviders: () => Promise<
    Envelope & { providers: ExtensionProvider[]; disabled: string[] }
  >;
  setProviderEnabled: (name: string, enabled: boolean) => Promise<string[]>;
  setProvidersEnabled: (names: string[], enabled: boolean) => Promise<string[]>;
  getProviderTree: () => Promise<
    Envelope & {
      tree: ProviderTreeRepository[];
      progress: ProviderLoadProgress;
      disabled: string[];
      disabledExtensions: string[];
      disabledRepositories: string[];
    }
  >;

  /**
   * Switch a repository or extension off without deleting it.
   *
   * Distinct from `removeRepository`/`uninstallPlugin`, which delete archives.
   * Each returns the new disabled list so the renderer re-renders from what was
   * stored rather than from what it assumed.
   */
  setRepositoryEnabled: (repositoryId: string, enabled: boolean) => Promise<string[]>;
  setRepositoriesEnabled: (repositoryIds: string[], enabled: boolean) => Promise<string[]>;
  setExtensionEnabled: (internalName: string, enabled: boolean) => Promise<string[]>;
  setExtensionsEnabled: (internalNames: string[], enabled: boolean) => Promise<string[]>;
  /** Turns video platforms on, or back to off by default, by `ext:`/`provider:` key. */
  setDefaultOffAllowed: (keys: string[], allowed: boolean) => Promise<string[]>;

  /** The repository → extension → provider tree, plus the current narrowing. */
  /** DNS configuration, and a reachability check against real indexer hosts. */
  getNetworkSettings: () => Promise<{ settings: NetworkSettings; presets: DnsPreset[] }>;
  setNetworkSettings: (settings: Partial<NetworkSettings>) => Promise<NetworkSettings>;
  resetNetworkSettings: () => Promise<NetworkSettings>;
  /** Probes the catalogues and every configured indexer through the DNS setting. */
  testNetwork: () => Promise<{
    ok: boolean;
    dnsMode: NetworkSettings['dnsMode'];
    results: Array<{
      name: string;
      /** `indexer` rows follow the user's own configuration; `catalogue` are fixed. */
      kind: 'catalogue' | 'indexer';
      /** False for an indexer switched off in Settings → Sources. */
      enabled: boolean;
      ok: boolean;
      status?: number;
      latencyMs: number;
      error?: string;
    }>;
  }>;

  /** What is known now; on a first run it grows (`onProviderLoadProgress`). */
  getSearchScopeOptions: () => Promise<
    Envelope & {
      repositories: ProviderTreeRepository[];
      disabledProviders: string[];
      indexers: Array<{ id: string; name: string }>;
      scope: SearchScope;
      /** False until something has loaded, on a first run. */
      ready: boolean;
      progress: ProviderLoadProgress;
    }
  >;
  setSearchScope: (scope: SearchScopeEdit) => Promise<SearchScope>;

  /**
   * Named search configurations.
   *
   * The reason these exist rather than one selection: "All sources" used to be
   * wired to an *erasure*, so checking something across everything threw away a
   * carefully built list of eleven providers with no undo. Switching is now
   * free in both directions, and a selection worth keeping can be given a name.
   *
   * Every call answers with the whole state — list, active id and the unnamed
   * draft — rather than an acknowledgement, because those three have to agree
   * and rebuilding them from a delta is how they stop agreeing.
   */
  listSourceProfiles: () => Promise<SourceProfileSnapshot>;
  activateSourceProfile: (id: string) => Promise<SourceProfileSnapshot>;
  createSourceProfile: (name: string) => Promise<SourceProfileSnapshot>;
  renameSourceProfile: (id: string, name: string) => Promise<SourceProfileSnapshot>;
  duplicateSourceProfile: (id: string) => Promise<SourceProfileSnapshot>;
  /** Makes a profile the one new searches start from; `all` clears it. */
  setDefaultSourceProfile: (id: string) => Promise<SourceProfileSnapshot>;
  deleteSourceProfile: (id: string) => Promise<SourceProfileSnapshot>;
  /**
   * Viewer profiles: separate libraries, histories and preferences. Optional —
   * every installation has the default profile and opens straight into it.
   * Every answer carries the whole state. A secret (PIN or password) is sent
   * in to unlock or change a locked profile and never comes back out.
   */
  getUserProfiles: () => Promise<UserProfilesState>;
  verifyUserProfile: (id: string, secret: string) => Promise<ProfileActionResult>;
  activateUserProfile: (id: string, secret?: string) => Promise<ProfileActionResult>;
  createUserProfile: (draft: ProfileDraft) => Promise<ProfileActionResult>;
  updateUserProfile: (
    id: string,
    patch: { name?: string; avatar?: ProfileAvatarId },
    secret?: string
  ) => Promise<ProfileActionResult>;
  setUserProfileLock: (id: string, secret: string, currentSecret?: string) => Promise<ProfileActionResult>;
  removeUserProfileLock: (id: string, currentSecret: string) => Promise<ProfileActionResult>;
  duplicateUserProfile: (id: string, secret?: string) => Promise<ProfileActionResult>;
  deleteUserProfile: (id: string, secret?: string) => Promise<ProfileActionResult>;
  onUserProfilesChanged: (callback: (state: UserProfilesState) => void) => () => void;
  /** Fires as each installed extension is loaded, so lists can fill in. */
  onProviderLoadProgress: (
    callback: (progress: ProviderLoadProgress) => void
  ) => () => void;

  /**
   * Inspects a stream's audio tracks. Reports tracks Chromium cannot decode,
   * which a `<video>` element does not expose at all.
   */
  /**
   * Inspects a stream's audio *and* video for codecs Chromium cannot decode.
   *
   * A `<video>` element exposes almost nothing about tracks it cannot decode,
   * so without this the app cannot tell the difference between a file with no
   * sound and one whose AC-3 track was silently dropped — nor between a broken
   * source and an HEVC one.
   */
  inspectMediaSource: (
    request: Pick<PlaybackStreamRequest, 'url' | 'headers' | 'isM3u8' | 'refresh'>
  ) => Promise<Envelope & { capability: SourceCapabilityModel | null }>;
  /**
   * Inspects, decides and opens a playable stream in one call.
   *
   * The whole contract with the player: ask, wait, attach. There is deliberately
   * no way to obtain a URL that has not been classified — that shape is what
   * created the race PRD-37 §4.1 describes, where the element failed on an
   * unsupported bitstream before the probe it was racing had returned.
   */
  preparePlaybackStream: (request: PlaybackStreamRequest, id?: string) => Promise<PlaybackStreamResponse>;
  cancelMediaPreparation: (id: string) => Promise<Envelope>;
  /**
   * Maps a different audio track and resumes at the current position.
   *
   * The element only ever receives the one track selected for it, so switching
   * restarts the conversion with a different `-map`. The returned URL carries
   * the seek, which is the difference between changing track and losing your
   * place in the film.
   */
  switchAudioTrack: (
    sessionId: string,
    audioIndex: number,
    positionSeconds: number
  ) => Promise<Envelope & { url?: string }>;
  closePlaybackStream: (sessionId: string) => Promise<Envelope>;
  /**
   * The keyframe a seek to `seconds` in a muxed trailer stream will start from,
   * or `null` when that is unknown. Seeking to it keeps the clock on the picture.
   */
  keyframeAt: (playbackUrl: string, seconds: number) => Promise<Envelope & { keyframe?: number | null }>;
  /** What the element measured for a prepared stream, sent once when it is left. */
  reportPlayback: (telemetryId: string, report: PlaybackRuntimeReport) => Promise<Envelope>;
  /** Strategy, codecs and encoder timings for every playback attempt. */
  getPlaybackDiagnostics: (
    sessionId?: string
  ) => Promise<
    Envelope & {
      events: PlaybackDiagnosticEvent[];
      /** PRD-40.1 records of this launch, oldest first. */
      telemetry?: PlaybackTelemetryRecord[];
      summary?: TelemetrySummary;
    }
  >;
  /**
   * What this machine's ffmpeg and mpv can read, format by format (issue #64).
   * Remembered per binary; `refresh` asks the tools again.
   */
  getFormatSupport: (options?: { refresh?: boolean }) => Promise<Envelope & { report?: FormatSupportReport }>;
  /** Codec strings to hand `canPlayType`, keyed by ffprobe's name for each. */
  getCodecProbes: () => Promise<Record<string, string>>;
  /**
   * Reports what this build actually decodes.
   *
   * Believed over the main process's own table: Chromium's HEVC support depends
   * on the build and on platform decoders being present, so only the renderer
   * can answer for the machine in front of the user.
   */
  setMediaCapabilities: (capabilities: RendererCapabilities) => Promise<Envelope>;
  /**
   * How long a source gets to describe itself before it is given up on.
   *
   * The default budget is generous on a normal connection and too short on a
   * slow or high-latency one — where the visible result is that *every* source
   * "fails", because ffprobe ran out of time rather than because anything was
   * wrong with the stream. Exposed so the user it affects can raise it; it was
   * registered in the main process with no way to reach it.
   */
  getProbeConfig: () => Promise<Envelope & { config: ProbeConfig }>;
  setProbeConfig: (config: Partial<ProbeConfig>) => Promise<Envelope & { config?: ProbeConfig }>;

  /**
   * Media players installed on this machine, and where to get one.
   *
   * Chromium decodes a subset of what people stream, and this app closes part
   * of the gap by transcoding. Handing the stream to VLC or mpv closes the rest
   * for free — they carry their own ffmpeg and play essentially anything.
   * Nothing is ever downloaded on the user's behalf; `downloads` are links.
   */
  listExternalPlayers: (
    refresh?: boolean
  ) => Promise<
    Envelope & {
      players: ExternalPlayer[];
      downloads: Array<{ id: string; name: string; url: string; note: string }>;
    }
  >;
  /**
   * Opens the OS file picker in main and keeps the chosen player if it is a
   * real program (PRD §121.7). Answers the whole list, like `listExternalPlayers`.
   */
  addCustomExternalPlayer: () => Promise<
    Envelope & {
      cancelled?: boolean;
      players: ExternalPlayer[];
      downloads: Array<{ id: string; name: string; url: string; note: string }>;
    }
  >;
  removeCustomExternalPlayer: (playerId: string) => Promise<
    Envelope & {
      players: ExternalPlayer[];
      downloads: Array<{ id: string; name: string; url: string; note: string }>;
    }
  >;
  /**
   * Opens a stream in one of them.
   *
   * Pass the URL the player is using, proxied and all: external players each
   * have their own incompatible way of setting a `Referer`, and the loopback
   * URL has the provider's headers already applied.
   */
  openInExternalPlayer: (playerId: string, url: string) => Promise<Envelope>;
  /**
   * Puts back the archive an update replaced.
   *
   * A failed update rolls itself back; this is for the case the load check
   * cannot see — an extension that links fine and then scrapes nothing.
   */
  rollbackExtension: (
    repositoryUrl: string,
    internalName: string
  ) => Promise<Envelope & { message: string }>;
  hasPreviousExtensionVersion: (
    repositoryUrl: string,
    internalName: string
  ) => Promise<Envelope & { available: boolean }>;

  // --- external playback, with a control channel where one exists ---
  /**
   * Hands the stream over **and** reports whether we can drive that player.
   *
   * `capability: 'full'` means the controls below reach it and its position
   * comes back; `'none'` means it is playing and we have no channel to it. The
   * player UI must respect the difference rather than showing controls that
   * cannot work.
   */
  openControlledExternal: (
    playerId: string,
    url: string
  ) => Promise<Envelope & { capability: 'full' | 'none'; engine?: string }>;
  getExternalCapability: (
    playerId: string
  ) => Promise<Envelope & { capability: 'full' | 'none' }>;
  getExternalSnapshot: () => Promise<Envelope & { snapshot: ExternalPlaybackSnapshot | null }>;
  onExternalUpdate: (callback: (snapshot: ExternalPlaybackSnapshot) => void) => () => void;
  externalSetPaused: (paused: boolean) => Promise<Envelope>;
  externalSeek: (seconds: number, mode?: 'fast' | 'exact') => Promise<Envelope>;
  externalSetVolume: (percent: number) => Promise<Envelope>;
  externalSetMuted: (muted: boolean) => Promise<Envelope>;
  externalSetSpeed: (rate: number) => Promise<Envelope>;
  externalSetFullscreen: () => Promise<Envelope>;
  externalStop: () => Promise<Envelope>;

  /** Opens an http(s) link in the system browser. Other schemes are refused. */
  openExternalLink: (url: string) => Promise<Envelope>;

  // --- native playback engine (mpv) ---
  /**
   * The engine's controls, mirroring what a `<video>` element would have offered.
   *
   * A stream routed to mpv produces no `timeupdate`, no `buffered` ranges and no
   * track list in the DOM, so the player renders from {@link onMpvUpdate}
   * snapshots and drives playback through these instead. There is deliberately
   * no method that takes a raw URL: everything playable still comes out of
   * `preparePlaybackStream`, which inspects the source first.
   */
  getMpvStatus: () => Promise<Envelope & { status: MpvEngineStatus }>;
  setMpvViewport: (sessionId: string, bounds: MpvViewport | null) => Promise<boolean>;
  openInNativeEngine: (request: MpvOpenRequest) => Promise<MpvCommandResult>;
  mpvSetPaused: (paused: boolean) => Promise<MpvCommandResult>;
  mpvSeek: (seconds: number, mode?: 'fast' | 'exact') => Promise<MpvCommandResult>;
  mpvSetVolume: (volume: number) => Promise<MpvCommandResult>;
  mpvSetMuted: (muted: boolean) => Promise<MpvCommandResult>;
  mpvSetSpeed: (speed: number) => Promise<MpvCommandResult>;
  mpvSetVideoScaling: (mode: AspectRatioMode) => Promise<MpvCommandResult>;
  mpvSetFullscreen: (fullscreen: boolean) => Promise<MpvCommandResult>;
  /** mpv track ids, which are 1-based and per type — not ffprobe ordinals. */
  mpvSetVideoTrack: (id: number | 'auto' | 'no') => Promise<MpvCommandResult>;
  mpvSetAudioTrack: (id: number | null) => Promise<MpvCommandResult>;
  mpvSetSubtitleTrack: (id: number | null) => Promise<MpvCommandResult>;
  /** Shown at once unless `select` is false, which only adds it to the menu. */
  mpvAddSubtitle: (url: string, title?: string, language?: string, select?: boolean) => Promise<MpvCommandResult>;
  mpvSetSubtitleDelay: (seconds: number) => Promise<MpvCommandResult>;
  /** Appearance, already translated to mpv property names. */
  mpvSetSubtitleStyle: (properties: Record<string, unknown>) => Promise<MpvCommandResult>;
  mpvStop: () => Promise<MpvCommandResult>;
  /** A pull, for a player that mounted while something was already playing. */
  getMpvSnapshot: () => Promise<Envelope & { snapshot: MpvSnapshot }>;
  onMpvPointerActivity: (callback: (sessionId: string) => void) => () => void;
  onMpvUpdate: (callback: (snapshot: MpvSnapshot) => void) => () => void;
  /** The licence of the protected stream playing allows less than the source has: highest height left, highest there was. */
  onProtectedLimited: (callback: (limit: { height: number; of: number }) => void) => () => void;
  /** A key pressed in mpv's own window asking the app to do something (`mpvEngine.NATIVE_APP_ACTIONS`). */
  onMpvAction: (callback: (action: 'subtitles' | 'sources') => void) => () => void;
  getNativeEnginePolicy: () => Promise<
    Envelope & { policy: 'off' | 'auto' | 'aggressive'; available: boolean }
  >;
  setNativeEnginePolicy: (
    policy: 'off' | 'auto' | 'aggressive'
  ) => Promise<Envelope & { policy?: string }>;
  getPictureAndSound: () => Promise<Envelope & { settings: PictureAndSoundSettings }>;
  setPictureAndSound: (
    patch: Partial<PictureAndSoundSettings>
  ) => Promise<Envelope & { settings: PictureAndSoundSettings }>;
  /** Fetches mpv. Not part of `setupAllBinaries` — it is the biggest download. */
  setupMpv: () => Promise<Envelope & { status: MpvEngineStatus }>;

  getSourceCacheStats: () => Promise<{ entries: number; sources: number }>;
  clearSourceCache: () => Promise<Envelope>;

  // Storage — where cache, temp, downloads and data live (storage/appStorage.ts)
  getStorageReport: () => Promise<Envelope & Partial<StorageReport>>;
  /** Empties one cache area through its owning service. */
  clearStorageArea: (id: string) => Promise<Envelope>;
  /** Removes the folders earlier builds left in the system temp directory. */
  removeLegacyTemp: () => Promise<Envelope & { removed?: number }>;
  openStorageLocation: (which: 'data' | 'cache' | 'temp' | 'downloads' | 'logs') => Promise<Envelope>;
  /** Where new downloads are written; `isDefault` when the viewer has not chosen one. */
  getDownloadDirectory: () => Promise<Envelope & { directory: string; isDefault: boolean }>;
  /** Sets the folder for new downloads; null returns to the default. */
  setDownloadDirectory: (directory: string | null) => Promise<Envelope & { directory: string }>;
  /** Clears the cached sources of one title or episode only; `removed` counts them. */
  clearCachedSourcesFor: (request: {
    mediaUrl: string;
    season?: number;
    episode?: number;
  }) => Promise<Envelope & { removed: number }>;

  /**
   * Opening a `.torrent` or a magnet as browsable content.
   *
   * Import and read are separate calls for the same reason Add and Install are
   * separate on the repositories screen: importing a file is a read and a cache
   * write, where resolving a magnet has to join a swarm that may be dead.
   * `resolved: false` from `getTorrentContents` is an ordinary answer, not a
   * failure — the page renders the name and offers to fetch the rest.
   */
  /**
   * The on-disk path of a dropped `File`.
   *
   * **`File.path` was removed in Electron 32** and this app is on 43, so the
   * property the drop handler read was simply `undefined` — every dropped file
   * produced an empty path list and the handler returned without a word. That
   * is why drag-and-drop did nothing: not a listener that never fired, but one
   * that fired and found nothing to act on.
   *
   * `webUtils.getPathForFile` is the replacement and has to be called in the
   * preload: `webUtils` is a main-world module, and the renderer cannot reach
   * it under `contextIsolation`. Null for a `File` with no filesystem origin.
   */
  getPathForFile: (file: File) => string | null;
  /**
   * Picks `.torrent` files through the system dialog.
   *
   * Drag-and-drop is a gesture not everyone knows, and one that is awkward on a
   * laptop trackpad. The dialog is the same import with a different door.
   */
  pickTorrentFiles: () => Promise<
    Envelope & {
      cancelled?: boolean;
      results?: Array<{
        path: string;
        ok: boolean;
        infoHash?: string;
        resolved?: boolean;
        duplicate?: boolean;
        error?: string;
      }>;
    }
  >;
  importTorrentFiles: (filePaths: string[]) => Promise<
    Envelope & {
      results?: Array<{
        path: string;
        ok: boolean;
        infoHash?: string;
        resolved?: boolean;
        duplicate?: boolean;
        error?: string;
      }>;
    }
  >;
  importMagnet: (uri: string) => Promise<
    Envelope & { infoHash?: string; resolved?: boolean; duplicate?: boolean }
  >;
  getTorrentContents: (infoHash: string) => Promise<
    Envelope & {
      resolved?: boolean;
      record?: TorrentImportRecord | null;
      contents?: TorrentContents | null;
    }
  >;
  /** Joins the swarm purely to fetch a magnet's file list. */
  resolveMagnet: (infoHash: string) => Promise<
    Envelope & {
      resolved?: boolean;
      record?: TorrentImportRecord | null;
      contents?: TorrentContents | null;
    }
  >;
  listTorrentImports: () => Promise<Envelope & { records?: TorrentImportRecord[] }>;
  removeTorrentImport: (infoHash: string) => Promise<Envelope>;
  isMagnetLink: (text: string) => Promise<Envelope & { magnet?: boolean }>;
  /**
   * Streams one file out of an imported torrent.
   *
   * The engine orders pieces sequentially from that file and deselects the
   * rest, so a season pack delivers the chosen episode rather than splitting
   * the swarm across ten of them.
   */
  playTorrentFile: (
    infoHash: string,
    fileIndex: number
  ) => Promise<Envelope & { handle?: StreamHandle | null }>;
  /** Queues one file as an ordinary download, keyed on infohash + file index. */
  downloadTorrentFile: (request: {
    infoHash: string;
    fileIndex: number;
    fileName: string;
    title: string;
    season?: number;
    episode?: number;
    totalSize?: number;
  }) => Promise<DownloadRequestResult>;
  getStreamStats: (infoHash: string) => Promise<TorrentStreamStats | null>;
  selectStreamFile: (infoHash: string, fileIndex: number) => Promise<StreamHandle | null>;
  stopStream: (infoHash: string, keepFiles?: boolean) => Promise<void>;
  getActiveStreams: () => Promise<TorrentStreamStats[]>;
  clearTorrentCache: () => Promise<Envelope & { removed: number }>;
  getTorrentCachePath: () => Promise<string>;
  /**
   * Saves the torrent's original `.torrent` through a save dialog.
   * `unavailable` when its metadata was never fetched (copy the magnet instead).
   */
  exportTorrentFile: (
    infoHash: string,
    name?: string
  ) => Promise<Envelope & { path?: string; unavailable?: boolean; cancelled?: boolean }>;
  /**
   * Why this torrent is as fast or as slow as it is, including the part no
   * setting can change. See `torrent/swarmHealth.ts`.
   */
  getSwarmReport: (infoHash: string) => Promise<SwarmReport | null>;

  // Indexers and ranking preferences
  getIndexerConfigs: () => Promise<IndexerConfig[]>;
  saveIndexerConfig: (config: IndexerConfig) => Promise<IndexerConfig[]>;
  saveIndexerConfigs: (configs: IndexerConfig[]) => Promise<IndexerConfig[]>;
  removeIndexerConfig: (id: string) => Promise<IndexerConfig[]>;
  testIndexer: (config: IndexerConfig) => Promise<{ ok: boolean; message: string }>;
  getIndexerHealth: () => Promise<IndexerHealth[]>;
  getSourcePreferences: () => Promise<SourcePreferences>;
  saveSourcePreferences: (prefs: Partial<SourcePreferences>) => Promise<SourcePreferences>;

  // Downloads
  enqueueDownload: (task: DownloadTask) => Promise<string>;
  /**
   * Asks for a variant to make progress, and says what that meant.
   *
   * Prefer this to {@link enqueueDownload} for anything a person clicked: it
   * resumes a paused transfer, recovers a failed one and refuses only a genuine
   * duplicate, where enqueue would create a second task for all three.
   */
  requestDownload: (task: DownloadTask) => Promise<DownloadRequestResult>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  /** From the beginning. A finished file is replaced when the new one is complete, or kept beside it. */
  restartDownload: (id: string, keepBoth?: boolean) => Promise<DownloadRequestResult>;
  /** Finished files not yet in their title's folder, and where they would go. Moves nothing. */
  getTidyPlan: () => Promise<DownloadTidyPlan>;
  tidyDownloads: () => Promise<DownloadTidyResult>;
  /** Puts back what the last tidying moved. */
  undoTidyDownloads: () => Promise<DownloadTidyResult>;
  /**
   * Removes a download from the list, and its file when `deleteFile` is true.
   *
   * The flag is required rather than inferred: on a finished film the two are
   * unrecoverably different actions, and the destructive one cannot be undone.
   */
  removeDownload: (id: string, deleteFile?: boolean) => Promise<void>;
  /**
   * Player preferences that outlive one film: volume, mute, speed, and the
   * track *languages* the viewer keeps choosing.
   */
  getPlayerPreferences: () => Promise<
    Envelope & {
      preferences: {
        volume: number;
        muted: boolean;
        speed: number;
        audioLanguage?: string;
        subtitleLanguage?: string;
        /** Multiplier on the base cue size, 0.5–3. */
        subtitleScale: number;
        /** `#rrggbb`; anything else is replaced with the default on read. */
        subtitleColor: string;
        /** How a cue is separated from the picture behind it. */
        subtitleBackground: 'none' | 'shadow' | 'outline' | 'box';
        subtitleWeight: 'normal' | 'bold';
        /** How far up the frame cues sit, 0 (bottom) to 100 (top) of the free space. */
        subtitlePosition: number;
        /** Where across the frame cues sit, 0 (left) to 1 (right); 0.5 is centred. */
        subtitlePositionX?: number;
        /**
         * What "minimise" does. `pip` is Chromium's native Picture-in-Picture
         * and is only reachable while the `<video>` element is what is playing
         * — mpv and an external player have their own windows and there is no
         * surface for PiP to detach.
         */
        floatingMode: 'mini' | 'pip' | 'background';
        /** Whether the film keeps running when it is out of sight. */
        backgroundPlayback: 'continue' | 'audio-only' | 'pause';
        /** Pin the app above other windows while a floating player is showing. */
        /** The small in-app player floats above other apps while the viewer is in one. */
        floatWhenAway: boolean;
        /** The audio bar was left open upwards. */
        audioExpanded?: boolean;
        /** Mouse wheel scroll action in player: 'volume' (default) or 'seek' (timeline). */
        wheelAction?: 'volume' | 'seek';
        /** Whether a video starts at the last volume or muted. */
        startVolume?: 'last' | 'muted';
        /** What to do with an intro, recap or credits the file names. */
        skipSegments?: 'button' | 'auto' | 'off';
        /** Ask public databases for the parts a file does not name. */
        lookUpSegments?: boolean;
      };
    }
  >;
  setPlayerPreferences: (patch: {
    volume?: number;
    muted?: boolean;
    speed?: number;
    audioLanguage?: string;
    subtitleLanguage?: string;
    subtitleScale?: number;
    subtitleColor?: string;
    subtitleBackground?: 'none' | 'shadow' | 'outline' | 'box';
    subtitleWeight?: 'normal' | 'bold';
    subtitlePosition?: number;
    subtitlePositionX?: number;
    floatingMode?: 'mini' | 'pip' | 'background';
    backgroundPlayback?: 'continue' | 'audio-only' | 'pause';
    floatWhenAway?: boolean;
    audioExpanded?: boolean;
    wheelAction?: 'volume' | 'seek';
    startVolume?: 'last' | 'muted';
    skipSegments?: 'button' | 'auto' | 'off';
    lookUpSegments?: boolean;
  }) => Promise<Envelope>;
  /** Intro, recap and credits times for this copy; empty unless the viewer allowed the lookup. */
  findSegments: (query: SegmentQuery) => Promise<Envelope & { segments: Segment[] }>;
  /** Skip times the viewer set by hand for this video. */
  getSegmentMarks: (query: SegmentQuery) => Promise<Envelope & { marks: SegmentMarks }>;
  /** Not kept in Incognito. */
  setSegmentMarks: (query: SegmentQuery, marks: SegmentMarks) => Promise<Envelope>;
  onPlayerPreferencesChanged: (
    callback: (preferences: StoredPlayerPreferences) => void
  ) => () => void;
  openFloatingPlayer: (payload: FloatingPlayerPayload) => Promise<Envelope>;
  updateFloatingPlayer: (payload: FloatingPlayerPayload) => Promise<Envelope>;
  closeFloatingPlayer: (opts?: { restoreMain?: boolean }) => Promise<Envelope>;
  setFloatingPlayerOnTop: (onTop: boolean) => Promise<Envelope & { alwaysOnTop: boolean }>;
  floatingPlayerReady: () => Promise<Envelope>;
  getFloatingPlayerBounds: () => Promise<
    Envelope & { bounds: { x: number; y: number; width: number; height: number } | null }
  >;
  setFloatingPlayerBounds: (bounds: { x: number; y: number; width: number; height: number }) => void;
  reportFloatingPlayerState: (state: FloatingPlayerStateSnapshot) => void;
  sendFloatingPlayerAction: (action: FloatingPlayerAction) => void;
  onFloatingPlayerPayload: (callback: (payload: FloatingPlayerPayload) => void) => () => void;
  onFloatingPlayerState: (callback: (state: FloatingPlayerStateSnapshot) => void) => () => void;
  onFloatingPlayerClosed: (callback: (event: FloatingPlayerClosedEvent) => void) => () => void;
  onFloatingPlayerAction: (callback: (action: FloatingPlayerAction) => void) => () => void;
  onFloatingPlayerOnTopChanged: (callback: (onTop: boolean) => void) => () => void;
  /**
   * The window's fullscreen — the only fullscreen the app has. The player
   * drives this rather than the HTML Fullscreen API so the two never stack;
   * see `window:setFullScreen` in main.
   */
  setWindowFullScreen: (fullScreen?: boolean) => Promise<Envelope & { fullScreen: boolean }>;
  getWindowFullScreen: () => Promise<Envelope & { fullScreen: boolean }>;
  /** Every fullscreen transition, including F11 and the View menu. */
  onWindowFullScreenChanged: (callback: (fullScreen: boolean) => void) => () => void;
  /** The viewer came back to CloudStream (true) or switched to another app (false). */
  onWindowInAppChanged: (callback: (inApp: boolean) => void) => () => void;
  /**
   * Drops mpv's video track for audio-only background playback.
   *
   * Meaningful only on the native engine. An offscreen `<video>` element keeps
   * decoding whatever it is told to, so "audio only" there is a description of
   * what is on screen rather than of what the machine is doing; mpv genuinely
   * stops.
   */
  setMpvVideoEnabled: (enabled: boolean) => Promise<Envelope & { applied: boolean }>;
  getDeleteDownloadPreference: () => Promise<
    Envelope & { preference: 'ask' | 'list-only' | 'list-and-file' }
  >;
  setDeleteDownloadPreference: (
    preference: 'ask' | 'list-only' | 'list-and-file'
  ) => Promise<Envelope & { preference?: string }>;
  /**
   * Whether pressing Download asks first. Defaults to `immediate`, which is
   * what the button has always done.
   */
  /** Transfers Downloads runs at once, 1 to 6 (default 3). */
  getDownloadConcurrency: () => Promise<Envelope & { concurrency: number }>;
  setDownloadConcurrency: (value: number) => Promise<Envelope & { concurrency: number }>;
  getDownloadConfirmPreference: () => Promise<Envelope & { preference: 'ask' | 'immediate' }>;
  setDownloadConfirmPreference: (
    preference: 'ask' | 'immediate'
  ) => Promise<Envelope & { preference?: string }>;
  /**
   * Where a download would land and what the press would do — read-only.
   *
   * The renderer cannot work the path out: the folder layout, the variant
   * segment and the collision suffix are decided in the main process from the
   * whole queue. Asking is the only way for a confirmation dialog to name the
   * real destination rather than a plausible one.
   */
  previewDownload: (task: DownloadTask) => Promise<
    Envelope & {
      targetPath?: string;
      directory?: string;
      existingState?: string;
      existingTaskId?: string;
    }
  >;
  getDownloadQueue: (checkFiles?: boolean) => Promise<DownloadTask[]>;
  /**
   * A finished download, as a URL the player can open.
   *
   * Served from loopback rather than handed over as a path, so the file goes
   * through `media:prepare` like any other source and is classified before
   * anything is attached to it.
   */
  /** Also the subtitles found beside the file (text as WebVTT, bitmap as session token), plus playlist metadata. */
  getPlayableDownloadUrl: (filePath: string) => Promise<
    Envelope & {
      url?: string;
      subtitles?: Array<{ name: string; vtt?: string; url?: string; bitmap?: boolean }>;
      title?: string;
      startSeconds?: number;
      drm?: ProviderDrm;
    }
  >;
  revealInFolder: (filePath?: string) => Promise<void>;
  onDownloadProgress: (callback: (tasks: DownloadTask[]) => void) => () => void;

  // Season / series batch downloads
  startBatchDownload: (
    request: BatchDownloadRequest
  ) => Promise<Envelope & { progress: BatchProgress | null }>;
  cancelBatchDownload: (batchId: string) => Promise<boolean>;
  /** Batches still looking up episodes. */
  getActiveBatches: () => Promise<BatchProgress[]>;
  /** Every kept batch, finished ones included, newest first. */
  getBatchDownloads: () => Promise<BatchProgress[]>;
  pauseBatchDownload: (batchId: string) => Promise<boolean>;
  resumeBatchDownload: (batchId: string) => Promise<boolean>;
  /** Looks up again the episodes with no download (or only `keys`); answers how many. */
  retryBatchDownload: (batchId: string, keys?: string[]) => Promise<number>;
  /** Forgets a finished batch; its downloads stay. */
  dismissBatchDownload: (batchId: string) => Promise<boolean>;
  onBatchProgress: (callback: (progress: BatchProgress) => void) => () => void;

  // Unified Components & Binaries
  getComponentStatus: () => Promise<Envelope & {
    allReady: boolean;
    missingCount: number;
    runtime: SystemRuntimeStatus;
    binaries: { aria2: boolean; ytdlp: boolean; ffmpeg: boolean; ffprobe: boolean; mpv: boolean };
    suites: { runtime: boolean; downloads: boolean; media: boolean; player: boolean };
  }>;
  checkBinaries: () => Promise<{
    aria2: boolean;
    ytdlp: boolean;
    ffmpeg: boolean;
    ffprobe: boolean;
    /**
     * The native engine. Bundled on Windows; on Linux and macOS it comes from
     * the platform's own package, so absent is a normal, working state there.
     */
    mpv: boolean;
    /** Which of these shipped with the app rather than being downloaded. */
    bundled: { ffmpeg: boolean; ffprobe: boolean; mpv: boolean };
    /** Per-tool origin, resolved path, version, and skipped-system diagnostics (PRD-57). */
    origins?: Record<ManagedToolName, ToolResolution>;
  }>;
  testAllBinaries: () => Promise<{
    aria2: { ok: boolean; version?: string; path?: string; error?: string };
    ytdlp: { ok: boolean; version?: string; path?: string; error?: string };
    ffmpeg: { ok: boolean; version?: string; path?: string; error?: string };
    ffprobe: { ok: boolean; version?: string; path?: string; error?: string };
  }>;
  testBinary: (
    name: 'aria2c' | 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'mpv'
  ) => Promise<{ ok: boolean; version?: string; path?: string; error?: string }>;
  removeBinary: (
    name: 'aria2c' | 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'mpv' | 'media' | 'downloads' | 'all'
  ) => Promise<{ ok: boolean }>;
  setupAria2: () => Promise<{ ok: boolean; message: string }>;
  setupYtDlp: () => Promise<{ ok: boolean; message: string }>;
  setupAllBinaries: () => Promise<{ ok: boolean; message: string }>;
  /** Installs FFmpeg + FFprobe. No PATH or codec configuration is exposed. */
  setupFfmpeg: () => Promise<Envelope & { message: string }>;
  onBinarySetupProgress: (
    callback: (progress: { component?: string; status: string; percent: number }) => void
  ) => () => void;

  // Background Optional Dependencies & Smart Reminders
  getDependenciesSnapshot: () => Promise<DependencyManagerSnapshot>;
  installDependencies: (ids: OptionalDependencyId[]) => Promise<DependencyManagerSnapshot>;
  pauseDependencyInstall: (id: OptionalDependencyId) => Promise<DependencyManagerSnapshot>;
  resumeDependencyInstall: (id: OptionalDependencyId) => Promise<DependencyManagerSnapshot>;
  cancelDependencyInstall: (id: OptionalDependencyId) => Promise<DependencyManagerSnapshot>;
  retryDependencyInstall: (id: OptionalDependencyId) => Promise<DependencyManagerSnapshot>;
  onDependenciesChanged: (callback: (snapshot: DependencyManagerSnapshot) => void) => () => void;
  getDependencyReminderPrefs: () => Promise<DependencyReminderPrefs>;
  updateDependencyReminderPrefs: (
    partial: Partial<DependencyReminderPrefs>
  ) => Promise<DependencyReminderPrefs>;
  recordDependencyReminderAction: (
    action: DependencyReminderAction,
    suppressedId?: OptionalDependencyId
  ) => Promise<DependencyReminderPrefs>;
  recordDependencyUsage: (elapsedMs: number) => Promise<DependencyReminderPrefs>;

  // Plug-and-Play Runtime Provisioner
  getSystemRuntimeStatus: () => Promise<Envelope & SystemRuntimeStatus>;
  getRuntimeResolutionPreference: () => Promise<Envelope & { preferBundled: boolean; envOverride: boolean }>;
  setRuntimeResolutionPreference: (
    preferBundled: boolean
  ) => Promise<Envelope & { preferBundled: boolean; envOverride: boolean }>;
  /** Whether extensions run in the OS sandbox (`cs3/extensionSandbox.ts`); starts the runtime to answer. */
  getExtensionSandbox: () => Promise<ExtensionSandboxState>;
  /** Turns the sandbox on or off and restarts the extension runtime. */
  setExtensionSandbox: (enabled: boolean) => Promise<ExtensionSandboxState>;
  provisionSystemRuntime: () => Promise<Envelope & { ready: boolean }>;
  repairSystemRuntime: () => Promise<Envelope & { ready: boolean }>;
  testSystemRuntime: () => Promise<{
    ok: boolean;
    version?: string;
    javaPath?: string;
    javaOrigin?: ToolOrigin;
    sidecarPath?: string;
    runtimeDir?: string;
    error?: string;
  }>;
  cleanSystemRuntime: () => Promise<{ ok: boolean; message: string }>;
  onSystemRuntimeProgress: (
    callback: (progress: RuntimeProgress) => void
  ) => () => void;

  // Background source loading
  /**
   * Starts looking for sources for what this page would play.
   *
   * Fire-and-forget: nothing waits on the reply. Results go into the source
   * cache, so pressing Play afterwards is answered from it — and pressing Play
   * *during* it joins the same run rather than starting a second scrape.
   * Progress arrives through `onSourcePrefetch`.
   */
  prefetchSources: (request: {
    mediaUrl: string;
    season?: number;
    episode?: number;
    titleOverride?: string;
    /** Nobody is waiting for it yet: the next episode, while this one plays. */
    background?: boolean;
  }) => Promise<Envelope>;
  /** Abandons the pending prefetch; safe to call when there is none. */
  cancelSourcePrefetch: () => Promise<Envelope>;
  onSourcePrefetch: (callback: (state: PrefetchState) => void) => () => void;
  getSourcePrefetchSetting: () => Promise<Envelope & { enabled: boolean }>;
  setSourcePrefetchSetting: (enabled: boolean) => Promise<Envelope & { enabled: boolean }>;

  // Discovery — the dynamic home screen
  /**
   * Home-screen sections, already ordered.
   *
   * Answers from cache immediately and refreshes behind that answer, so the
   * page draws at once and quietly improves. Sections with nothing in them are
   * omitted rather than rendered empty.
   */
  getDiscoverySections: (options?: { includeAnime?: boolean; hidden?: string[] }) => Promise<
    Envelope & { sections: DiscoverySection[]; personalGenres: string[] }
  >;
  /**
   * Every row the home screen could show, shown or not, for the row picker.
   * Nothing is fetched to answer it.
   */
  getDiscoveryRows: () => Promise<Envelope & { rows: DiscoveryRow[] }>;
  /**
   * The next page of one row, for "Show all". `skip` is how many items the
   * row has returned so far; `page` is the 1-based page to fetch. Empty means
   * the row has nothing more.
   */
  getMoreDiscovery: (
    section: string,
    cursor: DiscoveryCursor
  ) => Promise<Envelope & { items: SearchResponse[] }>;
  refreshDiscovery: () => Promise<Envelope>;
  /**
   * The catalogue behind the home screen changed; whatever is on screen is now
   * someone else's rows.
   *
   * The main process has always emitted this after a provider switch, and
   * nothing listened for it — so picking a different catalogue in Settings saved
   * the setting, succeeded, and left the previous provider's rows on the home
   * screen until each one aged out six hours later. The user's reasonable
   * conclusion was that the setting did not work.
   */
  onDiscoveryInvalidated: (callback: () => void) => () => void;
  /**
   * Replaces provider release names with catalogue titles and artwork.
   *
   * The source is untouched — only what the user reads changes. A row that
   * cannot be matched confidently keeps its original name rather than being
   * given a plausible wrong one.
   */
  enrichResults: (
    results: SearchResponse[],
    limit?: number
  ) => Promise<Envelope & { results: SearchResponse[] }>;
  resolveTitle: (
    rawTitle: string,
    hint?: { year?: number }
  ) => Promise<Envelope & { metadata: EnrichedMetadata | null }>;

  /** repository ▸ extension ▸ provider, for a provider name. */
  getProviderProvenance: (providerName: string) => Promise<
    Envelope & {
      provenance: {
        provider: string;
        repositoryId?: string;
        repositoryName?: string;
        extensionInternalName?: string;
        extensionName?: string;
      };
    }
  >;

  /**
   * The extension issue ledger — what is actually broken, counted.
   *
   * Separate from `queryLog` and `getDiagnostics` in the question it answers,
   * not in where it is stored. The log is ordered and per-session; the
   * diagnostics describe one failure well enough to hand to a maintainer; this
   * is the only one of the three that answers "how many distinct problems are
   * there, and which of them matter".
   */
  listIssues: (query?: {
    limit?: number;
    cause?: string;
    source?: string;
    includeMuted?: boolean;
    thisSessionOnly?: boolean;
  }) => Promise<
    Envelope & {
      issues: ExtensionIssue[];
      summary: IssueSummary[];
      sources: Array<{ source: string; issues: number; occurrences: number }>;
    }
  >;
  /** Triage. A muted row keeps counting, so a regression is still visible. */
  annotateIssue: (
    id: string,
    changes: { muted?: boolean; note?: string }
  ) => Promise<Envelope>;
  /** A pasteable report, tally first. */
  reportIssues: () => Promise<Envelope & { report: string }>;
  clearIssues: () => Promise<Envelope & { removed: number }>;

  // The structured log. Deliberately a thin surface — the log's job is to be on
  // disk when something goes wrong, not to be browsed.
  queryLog: (filter?: {
    level?: LogLevel;
    scopes?: string[];
    event?: string;
    search?: string;
    since?: number;
    limit?: number;
  }) => Promise<
    Envelope & {
      records: Array<Record<string, unknown>>;
      session: string;
      level: LogLevel;
      file: string;
    }
  >;
  listLogSessions: () => Promise<
    Envelope & {
      sessions: Array<{ file: string; bytes: number; modified: number; current: boolean }>;
      directory: string;
    }
  >;
  setLogLevel: (level: LogLevel) => Promise<Envelope & { level: LogLevel }>;
  revealLogFile: () => Promise<Envelope>;
  exportLogSession: () => Promise<Envelope & { text: string; file: string }>;
  /**
   * The same mapping for many providers at once.
   *
   * A source list routinely holds thirty rows drawn from a dozen providers, and
   * every row wants its origin chain. Asking one at a time is thirty IPC round
   * trips to read from one in-memory Map, so the whole list is answered in one.
   */
  getProviderProvenanceMap: (providerNames: string[]) => Promise<
    Envelope & {
      provenance: Record<
        string,
        { provider: string; repositoryName?: string; extensionName?: string }
      >;
    }
  >;

  // Saved detail pages
  /**
   * Saved pages, newest first, with the facets to filter them by.
   *
   * The facets come from what has been saved rather than from the installed
   * catalogue: "only search this provider next time" needs a list of the
   * providers the user actually keeps things from.
   */
  listBookmarks: () => Promise<
    Envelope & {
      bookmarks: Bookmark[];
      facets: { providers: string[]; repositories: Array<{ id: string; name: string }>; types: string[] };
    }
  >;
  getBookmark: (mediaUrl: string) => Promise<Envelope & { bookmark: Bookmark | null }>;
  /** Save and unsave in one call, so the button and the store cannot disagree. */
  toggleBookmark: (
    input: Omit<Bookmark, 'id' | 'savedAt' | 'openCount'>
  ) => Promise<Envelope & { saved: boolean; bookmark: Bookmark | null }>;
  removeBookmark: (mediaUrl: string) => Promise<Envelope & { removed: boolean }>;
  /** Saves or updates without toggling — the player's "keep this playback". */
  saveBookmark: (
    input: Omit<Bookmark, 'id' | 'savedAt' | 'openCount'>,
    options?: { mode?: 'add' | 'replace' }
  ) => Promise<Envelope & { bookmark: Bookmark | null }>;
  /** Removes one saved source from a bookmark while keeping the page and any other saved sources. */
  removeBookmarkPlayback: (
    mediaUrl: string,
    sourceKey: string
  ) => Promise<Envelope & { bookmark: Bookmark | null }>;
  setBookmarkNote: (
    mediaUrl: string,
    note?: string
  ) => Promise<Envelope & { bookmark: Bookmark | null }>;
  markBookmarkOpened: (mediaUrl: string) => Promise<Envelope>;

  // Saved page snapshots
  /**
   * The last copy of a page that actually loaded.
   *
   * Asked for *beside* the live load rather than after it fails, so a saved or
   * library page draws immediately from what the app already knows and fills in
   * as the provider answers. A page that has never been opened returns `null`,
   * which is not an error — it is the first visit.
   */
  getPageSnapshot: (query: {
    url?: string;
    title?: string;
    year?: number;
  }) => Promise<Envelope & { snapshot: PageSnapshot | null }>;
  /** Records what only this side knows: the query, and the row's other routes. */
  rememberPage: (
    input: PageSnapshotInput
  ) => Promise<Envelope & { snapshot: PageSnapshot | null }>;
  setPageSnapshotPinned: (
    query: { url?: string; title?: string; year?: number },
    pinned: boolean
  ) => Promise<Envelope & { pinned: boolean }>;

  // Provider analytics and ranking
  /**
   * Measured behaviour and the score derived from it, together.
   *
   * They travel as one reply because the UI never wants one without the other:
   * a score with no counters behind it cannot be argued with, and counters with
   * no score are a spreadsheet.
   */
  getProviderLeaderboard: () => Promise<
    Envelope & {
      scores: ProviderScore[];
      records: ProviderAnalyticsRecord[];
      settings?: AnalyticsSettings;
      criteria: RankingCriterionInfo[];
    }
  >;
  getProviderRecommendations: (
    limit?: number
  ) => Promise<Envelope & { recommendations: ProviderRecommendation[] }>;
  getAnalyticsSettings: () => Promise<
    Envelope & { settings: AnalyticsSettings; criteria: RankingCriterionInfo[] }
  >;
  setAnalyticsSettings: (
    next: Partial<AnalyticsSettings>
  ) => Promise<Envelope & { settings: AnalyticsSettings }>;
  setRankingWeight: (
    id: string,
    weight: number
  ) => Promise<Envelope & { criteria: RankingCriterionInfo[] }>;
  resetRankingWeights: () => Promise<Envelope & { criteria: RankingCriterionInfo[] }>;
  /** Pins or blocks a provider by hand; `null` returns it to being measured. */
  setProviderPreference: (
    provider: string,
    preference: ProviderPreference | null
  ) => Promise<Envelope & { score: ProviderScore }>;
  /** Erases measured history. Omit `provider` to erase everything. */
  resetProviderAnalytics: (provider?: string) => Promise<Envelope>;
  applyProviderAutoEnable: () => Promise<Envelope & { enabled: string[] }>;
  /**
   * Records an outcome only the renderer can observe.
   *
   * Playback is why this exists: whether a source produced pictures is known to
   * the `<video>` element and to nothing in the main process.
   */
  recordProviderOutcome: (input: {
    provider: string;
    stage: 'search' | 'detail' | 'links' | 'playback' | 'download';
    outcome: 'success' | 'empty' | 'failure';
    produced?: number;
    latencyMs?: number;
    error?: string;
  }) => Promise<Envelope>;

  // Community source ratings (issue #38)
  getCommunityState: () => Promise<Envelope & { state: CommunityState }>;
  setCommunitySettings: (
    next: Partial<CommunitySettings>
  ) => Promise<Envelope & { settings: CommunitySettings }>;
  getSourceRating: (provider: string, work: string) => Promise<Envelope & { vote: 'up' | 'down' | null }>;
  /**
   * The player's thumbs: set, change or take back (`vote: null`) this title's
   * vote on a provider. Answers with where the provider now stands.
   */
  setSourceVote: (input: {
    provider: string;
    work: string;
    vote: 'up' | 'down' | null;
    reason?: DownReason;
    content?: CommunityContentKind;
  }) => Promise<VoteResult>;
  /** Every provider the viewer has rated, with the tier its thumbs put it in. */
  getViewerStandings: () => Promise<Envelope & { standings: ViewerStanding[] }>;
  /** Forgets the viewer's thumbs on one provider. */
  clearProviderVotes: (provider: string) => Promise<Envelope & { standing?: ViewerStanding }>;
  /** What the player inferred: watched a while, left quickly, or was the wrong media. */
  observeSourceUse: (
    provider: string,
    signal: 'engaged' | 'abandoned' | 'clip',
    content?: CommunityContentKind
  ) => Promise<Envelope>;
  resetCommunity: (kind: 'identity' | 'local') => Promise<Envelope & { state?: CommunityState }>;

  // Extensions
  discoverRepositories: () => Promise<{ addresses: string[]; stale: boolean }>;
  getOfficialRepositories: () => Promise<OfficialRepository[]>;
  fetchRepository: (
    repoUrl: string
  ) => Promise<Envelope & { repository: RepositoryFetchResult | null }>;
  /** The stored listing for a repository, if one has been read before. Fetches nothing. */
  peekRepository: (
    repoUrl: string
  ) => Promise<Envelope & { repository: RepositoryFetchResult | null; fetchedAt: number | null }>;
  analyzePlugin: (plugin: SitePlugin) => Promise<PluginCompatibilityReport>;
  installPlugin: (
    plugin: SitePlugin,
    repoUrl?: string
  ) => Promise<{ ok: boolean; message: string; report?: PluginCompatibilityReport }>;
  uninstallPlugin: (internalName: string) => Promise<boolean>;
  getInstalledRepositories: () => Promise<string[]>;
  /**
   * Adds a repository without installing from it.
   *
   * The address is verified before it is kept — an unreachable one would become
   * a permanent row that fails every time it is opened, and that failure reads
   * as the extensions being broken rather than the address.
   */
  // --- OTT platform destinations -------------------------------------------

  /**
   * The providers compiled into the app, and whether each is switched on.
   *
   * Always the full roster, including any that cannot currently answer, for the
   * same reason `listOttPlatforms` returns platforms nothing serves: a row that
   * silently vanishes tells the user the app cannot do that, where a row
   * carrying `unavailableReason` tells them which switch to flip.
   */
  /** Channels or stations for the Live TV screen. */
  addLive: (address?: string) => Promise<{ ok: boolean; error?: string; added?: LiveAdded }>;
  /** A source's own site: what is kept from a visit, a window on it (answers when it closes), and forgetting it. */
  getSiteState: (provider: string) => Promise<{ ok: boolean; error?: string; state?: SiteState | null }>;
  openSite: (provider: string) => Promise<{ ok: boolean; error?: string; state?: SiteState | null }>;
  forgetSite: (provider: string) => Promise<{ ok: boolean; error?: string; state?: SiteState | null }>;
  getLiveChannels: (query: LiveQuery) => Promise<{ ok: boolean; error?: string; page?: LivePage }>;
  listNativeProviders: () => Promise<{
    ok: boolean;
    error?: string;
    providers: NativeProviderSummary[];
  }>;
  /** Switches one built-in provider on or off; answers with the whole roster. */
  setNativeProviderEnabled: (
    id: string,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string; providers: NativeProviderSummary[] }>;
  /**
   * Adds a Stremio addon by manifest URL, validating it before it is stored.
   *
   * What is supported is the protocol rather than any host, so an addon
   * published after this ships needs no adapter — and a debrid account the user
   * has already configured elsewhere reaches this app by pasting the URL they
   * already have. No addon is bundled and no default is added.
   */
  addStremioAddon: (
    url: string
  ) => Promise<{ ok: boolean; error?: string; providers: NativeProviderSummary[] }>;
  removeStremioAddon: (
    localId: string
  ) => Promise<{ ok: boolean; error?: string; providers: NativeProviderSummary[] }>;
  /**
   * Adds the user's own Jellyfin or Emby server.
   *
   * The key goes one way. It is stored in the main process and stripped from
   * everything sent back, because a long-lived credential for somebody's own
   * server has no business living in the renderer.
   */
  addMediaServer: (
    url: string,
    apiKey: string
  ) => Promise<{ ok: boolean; error?: string; providers: NativeProviderSummary[] }>;
  removeMediaServer: (
    localId: string
  ) => Promise<{ ok: boolean; error?: string; providers: NativeProviderSummary[] }>;
  /**
   * Every OTT platform the app knows, with what is installed behind it.
   *
   * Always the full list, including platforms nothing can serve. A sidebar that
   * silently omitted Sony LIV would leave a user who came looking for it to
   * conclude the app cannot do that, when the truth is one repository install
   * away and `availability` says so.
   */
  listOttPlatforms: () => Promise<{
    ok: boolean;
    error?: string;
    platforms: OttPlatformView[];
  }>;
  /** What this platform offers to browse, before any row is fetched. */
  getOttCatalog: (
    platformId: string
  ) => Promise<{ ok: boolean; error?: string; catalog: ProviderCatalog | null }>;
  /** One provider's catalogue, so a page can draw each provider as it lands. */
  /** Answered from cache when there is one; `refresh` asks the provider. */
  getOttProviderCatalog: (
    platformId: string,
    provider: string,
    options?: { refresh?: boolean }
  ) => Promise<{
    ok: boolean;
    error?: string;
    catalog: (ProviderCatalog & { fetchedAt?: number }) | null;
  }>;
  /** Every matching provider's own catalogue, richest first. */
  getOttCatalogs: (platformId: string) => Promise<{
    ok: boolean;
    error?: string;
    catalogs: ProviderCatalog[];
    unavailable: Array<{ provider: string; reason: string }>;
  }>;
  /**
   * One page of one catalogue row.
   *
   * `section` travels back exactly as it arrived: `data` is the provider's own
   * opaque handle for the row and is not a URL. Rebuilding it here — or
   * "cleaning" it — is how a browse request stops matching the row it names.
   */
  /** Answered from cache when there is one; `refresh` asks the provider. */
  getOttCatalogPage: (
    provider: string,
    section: { name: string; data: string; horizontalImages?: boolean },
    page: number,
    options?: { refresh?: boolean }
  ) => Promise<{ ok: boolean; error?: string; page: ProviderCatalogPage | null }>;
  /**
   * The providers a search from this platform's page should be scoped to.
   *
   * Pass the result as `SearchOptions.providers`. It is fetched rather than
   * derived in the renderer so the page's "searching Netflix, Prime Video"
   * caption cannot disagree with what the main process actually asks.
   */
  getOttSearchScope: (
    platformId: string
  ) => Promise<{ ok: boolean; error?: string; providers: string[] }>;
  /** Repositories to offer when nothing installed serves this platform. */
  getOttSuggestions: (platformId: string) => Promise<{
    ok: boolean;
    error?: string;
    suggestions: Array<{
      id: string;
      name: string;
      description: string;
      url: string;
      rawRepoUrl: string;
      installed: boolean;
    }>;
  }>;
  /**
   * Installs one of this platform's suggested repositories.
   *
   * By id, never by URL. This channel is reachable from the renderer, and
   * accepting an address here would turn "set up Netflix" into a way to make
   * the app install code from anywhere; adding a repository by hand stays a
   * separate, deliberate action on the extensions screen.
   */
  installOttSuggestion: (
    platformId: string,
    repositoryId: string
  ) => Promise<{ ok: boolean; message: string; installed: number; failed: number }>;

  addRepository: (
    url: string
  ) => Promise<{ ok: boolean; message: string; name?: string; plugins?: number }>;
  /**
   * Installs a repository's extensions in one action.
   *
   * `limit` defaults to unlimited, unlike the first-run bootstrap's cap of 12:
   * that cap protects a user who has not seen the app work yet, and this is a
   * user who has explicitly asked for this repository. Adult extensions are
   * skipped unless the setting is on, and the setting is read in the main
   * process — never passed from here.
   */
  installRepository: (
    url: string,
    options?: { limit?: number }
  ) => Promise<{
    ok: boolean;
    message: string;
    installed: number;
    failed: number;
    skipped: number;
  }>;
  /**
   * Uninstalls the repository *and* the extensions it installed, reporting
   * both. To silence one reversibly, use `setRepositoryEnabled`.
   */
  removeRepository: (
    repoUrl: string
  ) => Promise<{ repositories: string[]; removedExtensions: string[] }>;
  getInstalledPlugins: () => Promise<SitePlugin[]>;
  /**
   * What the runtime made of one archive: its compatibility tier, and — when it
   * is `T4_BLOCKED` — the reason verbatim.
   *
   * This is the only place the app can answer "the extension is installed and
   * registered nothing, why?", and it was registered in the main process with no
   * way for the renderer to call it. Without it an extension that failed to link
   * is indistinguishable from one that simply has no providers.
   */
  getExtensionRuntimeReport: (internalName: string) => Promise<PluginRuntimeReport | null>;
  /**
   * The background extension queue.
   *
   * Install, update and repository presses are enqueued and return at once, so
   * any number can be pending; the reply and every `onExtensionJobs` push carry
   * the whole queue. A press on something already queued joins that job.
   */
  enqueueExtensionJobs: (
    requests: ExtensionJobRequest[]
  ) => Promise<Envelope & { snapshot: ExtensionJobsSnapshot; refused?: RefusedRequest[] }>;
  getExtensionJobs: () => Promise<ExtensionJobsSnapshot>;
  /** What could not be installed or updated, kept until it is or until its maker publishes another file. */
  getExtensionFailures: () => Promise<ExtensionFailure[]>;
  onExtensionFailuresChanged: (callback: () => void) => () => void;
  cancelExtensionJob: (id: string) => Promise<ExtensionJobsSnapshot>;
  cancelQueuedExtensionJobs: (scope?: ExtensionJobScope) => Promise<ExtensionJobsSnapshot>;
  retryExtensionJob: (id: string | string[]) => Promise<ExtensionJobsSnapshot>;
  clearFinishedExtensionJobs: (scope?: ExtensionJobScope) => Promise<ExtensionJobsSnapshot>;
  onExtensionJobs: (callback: (snapshot: ExtensionJobsSnapshot) => void) => () => void;
  onExtensionInstallProgress: (
    callback: (progress: {
      internalName: string;
      name: string;
      step: 'downloading' | 'verifying' | 'analyzing' | 'complete' | 'error';
      downloadedBytes?: number;
      totalBytes?: number;
      percent: number;
      message?: string;
    }) => void
  ) => () => void;

  // Extension updates (over-the-air; independent of app updates)
  checkExtensionUpdates: () => Promise<Envelope & { result: UpdateCheckResult | null }>;
  getCachedExtensionUpdates: () => Promise<AvailableUpdate[]>;
  getIgnoredExtensionUpdates: () => Promise<Record<string, IgnoredExtensionUpdate>>;
  ignoreExtensionUpdate: (internalName: string, reason?: string) => Promise<{ ok: boolean }>;
  unignoreExtensionUpdate: (internalName: string) => Promise<{ ok: boolean }>;
  updateExtension: (internalName: string) => Promise<UpdateOutcome>;
  updateAllExtensions: (internalNames?: string[]) => Promise<UpdateOutcome[]>;
  getUpdateSettings: () => Promise<UpdateSettings>;
  saveUpdateSettings: (patch: Partial<UpdateSettings>) => Promise<UpdateSettings>;
  /** Subscribes to update lifecycle events; returns an unsubscribe function. */
  onExtensionUpdateEvent: (
    callback: (event: string, payload: unknown) => void
  ) => () => void;

  // Library, watch progress and source memory
  getLibraryEntries: (status?: WatchStatus) => Promise<LibraryEntry[]>;
  upsertLibraryEntry: (input: {
    title: string;
    year?: number;
    type?: string;
    posterUrl?: string;
    mediaUrl: string;
    status?: WatchStatus;
    sources?: StoredSource[];
    /**
     * What discovery is asked for on this title's behalf when that is not its
     * page — the episode on screen — so the sources found for it are saved too.
     */
    sourceQuery?: { mediaUrl: string; season?: number; episode?: number };
    /** Where the title was found (provider), kept so it can be found again. */
    metadata?: { provider?: string };
  }) => Promise<LibraryEntry | null>;
  setLibraryStatus: (key: string, status: WatchStatus) => Promise<LibraryEntry | null>;
  setLibraryUserRating: (key: string, rating?: number) => Promise<LibraryEntry | null>;
  removeLibraryEntry: (key: string, mediaUrl?: string) => Promise<boolean>;
  getLibraryEntryForUrl: (mediaUrl: string) => Promise<LibraryEntry | null>;
  recordWatchProgress: (input: {
    title: string;
    year?: number;
    mediaUrl: string;
    posterUrl?: string;
    episodeTitle?: string;
    season?: number;
    episode?: number;
    positionSeconds: number;
    durationSeconds: number;
    type?: string;
  }) => Promise<WatchProgress | null>;
  getProgressForKey: (key: string) => Promise<WatchProgress[]>;
  getContinueWatching: (limit?: number) => Promise<WatchProgress[]>;
  // The home screen's catalogue source. Only a provider that is actually
  // answering can be selected — see `home:selectProvider`.
  listHomeProviders: (force?: boolean) => Promise<
    Envelope & {
      providers: Array<{
        id: string;
        name: string;
        description: string;
        requiresKey: boolean;
        catalogs: string[];
        genres: number;
        selectable: boolean;
        active: boolean;
        accent?: string;
        category?: 'general' | 'streaming' | 'anime';
        health: {
          status: 'healthy' | 'degraded' | 'unavailable' | 'unchecked';
          latencyMs?: number;
          items?: number;
          withArtwork?: number;
          reason?: string;
          needsKey?: boolean;
          checkedAt: number;
        } | null;
      }>;
      selected: string;
      tmdbKeySet: boolean;
      customUrl: string;
    }
  >;
  selectHomeProvider: (id: string) => Promise<Envelope & { id: string }>;
  setTmdbKey: (key: string) => Promise<Envelope & { health: unknown }>;
  setCustomCatalogUrl: (url: string) => Promise<Envelope & { health: unknown }>;

  /** Takes one title off the row. The watch position is kept. */
  dismissContinueWatching: (key: string) => Promise<Envelope & { removed: boolean }>;
  /** Empties the row. Nothing is deleted; positions survive. */
  clearContinueWatching: () => Promise<Envelope & { cleared: number }>;
  getContinueWatchingEnabled: () => Promise<Envelope & { enabled: boolean }>;
  setContinueWatchingEnabled: (enabled: boolean) => Promise<Envelope & { enabled: boolean }>;
  clearWatchProgress: (key: string, season?: number, episode?: number) => Promise<boolean>;

  // --- the source that actually played ---
  /**
   * Saves the exact stream that delivered playback, with the query to rebuild it.
   *
   * Distinct from `rememberSource`, which records what the viewer *picked*. A
   * release that is chosen and then fails to start is not one that works, and
   * saving it as one sends them straight back to a stream that already failed.
   */
  recordPlayedSource: (input: {
    sessionId?: string;
    title: string;
    year?: number;
    mediaUrl: string;
    episodeTitle?: string;
    season?: number;
    episode?: number;
    source: TorrentResult;
    measured?: MeasuredMedia;
    positionSeconds?: number;
    durationSeconds?: number;
    provenance?: { provider?: string; extensionName?: string; repositoryName?: string };
    originalTitle?: string;
    posterUrl?: string;
    imdbId?: string;
    preferences?: PlaybackPreferences;
  }) => Promise<Envelope & { record: PlayedSource | null }>;
  /** Updates the track choices (and position) on the record for what is playing. */
  updatePlayedSourcePreferences: (input: {
    title: string;
    year?: number;
    season?: number;
    episode?: number;
    preferences?: PlaybackPreferences;
    positionSeconds?: number;
  }) => Promise<Envelope & { updated: boolean }>;
  getPlayedSource: (
    key: string,
    season?: number,
    episode?: number
  ) => Promise<Envelope & { record: PlayedSource | null }>;
  listPlayedSources: (limit?: number) => Promise<Envelope & { records: PlayedSource[] }>;
  getPlayedSourcesForKey: (key: string) => Promise<Envelope & { records: PlayedSource[] }>;
  forgetPlayedSource: (
    key: string,
    season?: number,
    episode?: number
  ) => Promise<Envelope & { removed: boolean }>;
  /**
   * Hands back a playable source for a saved record, refreshing a dead link.
   *
   * `resolution` says which happened — `reused` (the stored link still holds),
   * `refreshed` (the same release re-resolved), or `unavailable` (the provider
   * no longer offers it, and `sources` carries the alternatives).
   */
  resolvePlayedSource: (
    key: string,
    season?: number,
    episode?: number
  ) => Promise<
    Envelope & {
      resolution: 'reused' | 'refreshed' | 'unavailable' | null;
      record?: PlayedSource;
      source?: TorrentResult;
      sources: TorrentResult[];
    }
  >;

  rememberSource: (input: Omit<SourceMemory, 'chosenAt'>) => Promise<void>;
  recallSource: (key: string, season?: number, episode?: number) => Promise<SourceMemory | null>;
  exportLibrary: () => Promise<{
    entries: LibraryEntry[];
    progress: WatchProgress[];
    sources: SourceMemory[];
  }>;
  importLibrary: (payload: {
    entries?: LibraryEntry[];
    progress?: WatchProgress[];
    sources?: SourceMemory[];
  }) => Promise<{ entries: number; progress: number; sources: number }>;

  setLibrarySources: (key: string, sources: StoredSource[]) => Promise<StoredSource[]>;
  getLibrarySources: (key: string) => Promise<StoredSource[]>;
  refreshLibrarySources: (
    mediaUrl: string,
    title: string,
    year?: number,
    season?: number,
    episode?: number
  ) => Promise<Envelope & { sources: TorrentResult[]; storedSources: StoredSource[] }>;

  // Media History
  recordHistoryEvent: (
    event: Omit<HistoryEvent, 'id' | 'timestamp' | 'mediaKey'> & {
      id?: string;
      timestamp?: number;
      mediaKey?: string;
    }
  ) => Promise<HistoryEvent>;
  updateHistoryEvent: (id: string, updates: Partial<HistoryEvent>) => Promise<HistoryEvent | null>;
  listHistory: (filter?: HistoryFilter) => Promise<HistoryListResponse>;
  getHistory: (id: string) => Promise<HistoryEvent | null>;
  deleteHistoryItem: (id: string) => Promise<boolean>;
  deleteHistoryItems: (ids: string[]) => Promise<number>;
  clearHistory: () => Promise<Envelope>;
  /** The channels and stations played last, each once: up to `limit` of each kind, newest first. */
  getRecentChannels: (limit: number) => Promise<Envelope & { events: HistoryEvent[] }>;
  /** Takes one channel off the Recent row. History keeps it. */
  dismissRecentChannel: (mediaUrl: string) => Promise<Envelope & { removed: boolean }>;
  /** Empties the Recent row of these kinds. Nothing is deleted from History. */
  clearRecentChannels: (kinds: LiveKind[]) => Promise<Envelope & { cleared: number }>;
  getHistoryStats: () => Promise<HistoryStats>;
  exportHistory: () => Promise<HistoryEvent[]>;

  // Datastore
  getSetting: (key: string, defaultValue?: unknown) => Promise<string>;
  setSetting: (key: string, value: unknown) => Promise<void>;
  getObject: <T>(key: string, defaultValue?: T) => Promise<T>;
  setObject: <T>(key: string, value: T) => Promise<void>;
  importBackup: (filePath: string) => Promise<boolean>;
  exportBackup: () => Promise<string>;
  selectDirectory: () => Promise<string | null>;
  /** Windows: lists CloudStream in Open with, Explorer context menu, and opens Default apps. */
  chooseAsPlayer: () => Promise<Envelope>;
  /** Windows: removes per-user Open with and Explorer context menu entries. */
  unregisterAsPlayer: () => Promise<Envelope>;
  /** Expands any mix of local files, folders, and playlists into an ordered playback queue. */
  expandLocalMediaTargets: (paths: string[]) => Promise<
    Envelope & {
      label?: string;
      truncated?: boolean;
      items?: Array<{
        target: string;
        isRemote: boolean;
        title: string;
        artist?: string;
        startSeconds?: number;
        headers?: Record<string, string>;
        drm?: ProviderDrm;
      }>;
    }
  >;
  /** Current startup mode (`standalone-media` defers streaming services until activated). */
  getLaunchMode: () => Promise<{ mode: 'streaming' | 'standalone-media'; streamingActivated: boolean }>;
  /** Promotes a standalone local-media launch to full streaming mode (idempotent). */
  activateStreaming: () => Promise<{ mode: 'streaming' | 'standalone-media'; promoted: boolean }>;
  reloadApp: () => Promise<void>;
  relaunchApp: () => Promise<void>;

  /**
   * What this launch cost, stage by stage, plus the background queue's state.
   *
   * Shown in Developer mode. `stalls` is the half worth reading when the
   * complaint is "Not Responding" rather than "slow": it lists the intervals
   * where the main thread stopped answering, which a list of stage durations
   * cannot distinguish from an app that was merely busy.
   */
  /** App update notifications (App Update PRD). Whole state every time. */
  getAppUpdateState: () => Promise<AppUpdateState>;
  checkAppUpdate: () => Promise<AppUpdateState>;
  setAppUpdateSettings: (patch: { channel?: 'stable' | 'beta'; autoCheck?: boolean; autoDownload?: boolean }) => Promise<AppUpdateState>;
  skipAppUpdate: (version: string) => Promise<AppUpdateState>;
  unskipAppUpdate: () => Promise<AppUpdateState>;
  openAppUpdateDownload: () => Promise<{ ok: boolean }>;
  /** Downloads and verifies the offered file (SHA256SUMS.txt); progress arrives on the push. */
  downloadAppUpdate: () => Promise<AppUpdateState>;
  /** Runs the verified file; refused for anything not verified this launch. */
  installAppUpdate: () => Promise<{ ok: boolean; error?: string }>;
  onAppUpdateChanged: (callback: (state: AppUpdateState) => void) => () => void;
  getStartupProfile: () => Promise<
    | { ok: true; profile: StartupProfile; tasks: StartupTaskReport[] }
    | { ok: false; error: string }
  >;

  /**
   * A whole-installation backup, and the way back from one.
   *
   * Distinct from `exportDatastoreBackup`, which writes the *Android* format so
   * a backup can move between the phone app and this one. This carries every
   * store — library, history, saved pages, searches, settings, repositories,
   * which extensions are off, indexer configuration — so a new machine can be
   * made into this one.
   *
   * `inspectBackup` compares a file (asking for one when none is named) with
   * this installation without changing anything: what each category holds, what
   * each restore mode would do, and the choices only the reader can make.
   * `restoreUserData` applies a plan built from that; `undoRestore` puts back
   * what the last restore changed; `finishRestore` runs one again that the app
   * went away in the middle of.
   *
   * `view` holds the preferences the window keeps itself (`utils/viewPrefs.ts`);
   * a summary's own `view` is what the window has to write. `backupClient` does
   * both, so a screen calls that and not these.
   */
  getBackupOverview: (view: Record<string, string>) => Promise<Envelope & { overview?: BackupOverview }>;
  saveBackup: (request: BackupSaveRequest, view: Record<string, string>) => Promise<BackupSaveResult>;
  inspectBackup: (
    filePath: string | null,
    view: Record<string, string>
  ) => Promise<Envelope & { cancelled?: boolean; analysis?: BackupAnalysis }>;
  restoreUserData: (filePath: string, plan: RestorePlan, view: Record<string, string>) => Promise<RestoreSummary>;
  undoRestore: (view: Record<string, string>) => Promise<RestoreSummary>;
  finishRestore: (view: Record<string, string>) => Promise<RestoreSummary>;
  dismissInterruptedRestore: () => Promise<Envelope>;
  /** Opens the folder of a backup on this computer; refused for any other file. */
  showBackupFile: (filePath: string) => Promise<Envelope>;

  /**
   * "Reset the app": back to its first start, after a backup of every profile.
   * `runAppReset` answers and then the app closes and starts again.
   */
  getAppResetOverview: () => Promise<Envelope & { overview?: AppResetOverview }>;
  runAppReset: (request: AppResetRequest) => Promise<AppResetResult>;

  /**
   * "Erase my data": what each area holds, and erasing the chosen ones.
   * Infrastructure (media tools, the JVM, extensions, settings) is never in
   * the list — see `cs3/userDataReset.ts`.
   */
  getUserDataSummary: () => Promise<Envelope & UserDataSummary>;
  /** Developer mode UI inspector: opens a source file at a line in the chosen editor. */
  openInEditor: (file: string, line?: number, column?: number, editor?: string) => Promise<Envelope>;
  eraseUserData: (request: UserDataResetRequest) => Promise<UserDataResetResult>;

  /**
   * Making a provider a saved page names answer again.
   *
   * Two calls, because the fix can be a repository fetch and an extension
   * install. `planProviderRecovery` says what pressing the button would do and
   * changes nothing; `recoverProvider` does it and reports each step. Folding
   * them together would commit someone who only wanted to know why their title
   * would not open.
   *
   * Neither takes a repository URL. The address comes from what this machine
   * has already recorded — see `providerRecovery.ts` for why accepting one from
   * a `cs3ext://` address would be a way to make the app install code from
   * anywhere.
   */
  /**
   * What is on this streaming service, from a keyless metadata catalogue.
   *
   * A claim about the *platform*, not about this app: these rows carry no
   * source and are resolved by searching installed providers when one is
   * opened. `supported` is false for a platform the catalogue does not cover,
   * which is a real answer — the alternative is showing a generic popularity
   * list under a brand name it has nothing to do with.
   */
  getOttMetadataCatalog: (platformId: string) => Promise<
    Envelope & {
      supported?: boolean;
      sections?: Array<{
        id: string;
        title: string;
        origin: 'metadata';
        items: import('../src/types/api').SearchResponse[];
      }>;
    }
  >;
  /** The pinned services, all of them and in order; one that was hidden is shown again. */
  setOttPinned: (ids: string[]) => Promise<Envelope>;
  /** Hidden services are left out of the lists, and lose their pin. Their extensions stay on. */
  setOttHidden: (ids: string[], hidden: boolean) => Promise<Envelope>;
  /** Remembers that a service was opened; not in Incognito. */
  noteOttOpened: (id: string) => Promise<Envelope>;
  forgetOttOpened: () => Promise<Envelope>;
  /** Nothing pinned, nothing hidden. */
  restoreOttDefaults: () => Promise<Envelope>;
  planProviderRecovery: (provider: string) => Promise<
    Envelope & {
      plan?: {
        provider: string;
        steps: Array<{
          kind:
            | 'add-repository'
            | 'install-extension'
            | 'enable-repository'
            | 'enable-extension'
            | 'enable-provider';
          target: string;
          label: string;
          costly?: boolean;
        }>;
        blocked?: string;
        extension?: { internalName: string; name: string; repositoryUrl?: string };
      };
    }
  >;
  recoverProvider: (provider: string) => Promise<
    Envelope & {
      provider?: string;
      done?: Array<{ kind: string; target: string; ok: boolean; error?: string }>;
    }
  >;
  /**
   * The same two calls for a list.
   *
   * One round trip rather than one per provider: the case that motivated them
   * is a scope warning naming seventy, and seventy `invoke`s each rebuilding
   * the same context is a visibly slow modal for a checklist.
   */
  planProviderRecoveryBulk: (providers: string[]) => Promise<
    Envelope & {
      plans?: Array<{
        provider: string;
        steps: Array<{ kind: string; target: string; label: string; costly?: boolean }>;
        blocked?: string;
        extension?: { internalName: string; name: string; repositoryUrl?: string };
        /** The viewer excluded it: listed, and not counted as something to fix. */
        excluded?: boolean;
      }>;
    }
  >;
  /**
   * Fixes them in the background, one run for the whole app. Answers at once
   * with the state; every change after that is pushed whole.
   */
  startSourceFix: (providers: string[]) => Promise<SourceFixState>;
  getSourceFix: () => Promise<SourceFixState>;
  /** Those already started finish. */
  stopSourceFix: () => Promise<SourceFixState>;
  dismissSourceFix: () => Promise<SourceFixState>;
  onSourceFix: (callback: (state: SourceFixState) => void) => () => void;
  /** Leaves sources out of searches and their warning. They are listed under Extensions, Excluded. */
  excludeSources: (providers: string[]) => Promise<Envelope>;
  /** Commands from the application menu. */
  onShowLicences: (callback: () => void) => () => void;
  onOpenSettings: (callback: () => void) => () => void;
  /** A file the user picked from File → Open, to be prepared and played. */
  onOpenLocalFile: (callback: (filePath: string | string[]) => void) => () => void;
  /** A `cloudstream://` link the app was opened with, or handed while running. */
  onOpenShareLink: (callback: (link: string) => void) => () => void;
}

export type { TorrentFileEntry };

/**
 * Subscribes to a pushed channel and hands back a disposer.
 *
 * Fourteen `on*` methods each wrote this out: name a listener so it can be
 * removed, register it, close over it in a teardown function. The teardown is
 * the part that matters and the part that is easy to leave out — an earlier
 * version of this file registered listeners that accumulated on every React
 * remount, which shows up as a snapshot handler firing five times for one
 * update rather than as an error.
 *
 * The `IpcRendererEvent` is dropped on the way through: no subscriber in the
 * app uses it, and every one of them had to write `_: unknown` to get past it.
 */
function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: unknown, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api: CloudStreamElectronAPI = {
  searchAll: (query, options) => ipcRenderer.invoke('api:searchAll', query, options),
  startSearch: (query, options) => ipcRenderer.invoke('search:start', query, options),
  cancelSearch: (id) => ipcRenderer.invoke('search:cancel', id),
  focusSearch: (id) => ipcRenderer.invoke('search:focus', id),
  onSearchUpdate: (callback) => subscribe('search:update', callback),
  browse: (query, provider) => ipcRenderer.invoke('api:browse', query, provider),
  getTitleOutcomes: () => ipcRenderer.invoke('api:getTitleOutcomes'),
  getDiagnostics: (limit, levels) => ipcRenderer.invoke('diagnostics:list', limit, levels),
  clearDiagnostics: () => ipcRenderer.invoke('diagnostics:clear'),
  reportDiagnostics: (options) => ipcRenderer.invoke('diagnostics:report', options ?? {}),
  recordDiagnostic: (entry) => ipcRenderer.invoke('diagnostics:record', entry),
  recordTitleOutcome: (url, kind, reason) =>
    ipcRenderer.invoke('api:recordTitleOutcome', url, kind, reason),
  loadMedia: (url) => ipcRenderer.invoke('api:loadMedia', url),
  onDetailUpdate: (callback) => subscribe('detail:update', callback),
  getExtendedMetadata: (request) => ipcRenderer.invoke('metadata:getExtended', request),
  peekExtendedMetadata: (url) => ipcRenderer.invoke('metadata:peekExtended', url),
  onExtendedMetadata: (callback) => subscribe('metadata:extendedUpdate', callback),
  summariseInteractions: (queries) => ipcRenderer.invoke('interactions:summarise', queries),
  recordTitleVisit: (title, year) => ipcRenderer.invoke('interactions:visit', title, year),
  clearTitleVisits: () => ipcRenderer.invoke('interactions:clearVisits'),
  forgetProviderAttempt: (title, year, provider) => ipcRenderer.invoke('interactions:forgetAttempt', title, year, provider),
  clearExtendedMetadata: () => ipcRenderer.invoke('metadata:clearCache'),
  findTrailers: (title, year) => ipcRenderer.invoke('metadata:findTrailers', title, year),
  searchTrailers: (query, options) => ipcRenderer.invoke('metadata:searchTrailers', query, options),
  findRelatedMedia: (request) => ipcRenderer.invoke('metadata:findRelatedMedia', request),
  forgetRelatedMedia: (request) => ipcRenderer.invoke('metadata:forgetRelatedMedia', request),
  getFilmography: (request) => ipcRenderer.invoke('metadata:filmography', request),
  getMediaRatings: (identity) => ipcRenderer.invoke('ratings:get', identity),
  refreshMediaRatings: (identity) => ipcRenderer.invoke('ratings:refresh', identity),
  resolvePromoVideo: (pageUrl) => ipcRenderer.invoke('videos:resolve', pageUrl),
  prefetchPromoVideo: (pageUrl) => ipcRenderer.invoke('videos:prefetch', pageUrl),
  getSources: (request) => ipcRenderer.invoke('api:getSources', request),
  getPluginRuntimeStatus: () => ipcRenderer.invoke('api:getPluginRuntimeStatus'),

  suggestTitles: (query, categories) => ipcRenderer.invoke('api:suggest', query, categories),
  onSuggestionUpdate: (callback) => subscribe('search:suggestUpdate', callback),
  findSubtitles: (query) => ipcRenderer.invoke('subtitles:find', query),
  fetchSubtitle: (url) => ipcRenderer.invoke('subtitles:fetch', url),
  getPrivacyState: () => ipcRenderer.invoke('privacy:getState'),
  setIncognito: (active) => ipcRenderer.invoke('privacy:setActive', active),
  updatePrivacySettings: (partial) => ipcRenderer.invoke('privacy:updateSettings', partial),
  onPrivacyChanged: (callback) => subscribe('privacy:changed', callback),
  onAdultChanged: (callback) => subscribe('adult:changed', callback),
  downloadSubtitle: (request) => ipcRenderer.invoke('subtitles:download', request),
  listSavedSubtitles: (title, year, season, episode) =>
    ipcRenderer.invoke('subtitles:listSaved', title, year, season, episode),
  readSavedSubtitle: (id) => ipcRenderer.invoke('subtitles:readSaved', id),
  removeSavedSubtitle: (id) => ipcRenderer.invoke('subtitles:removeSaved', id),

  getSearchHistory: () => ipcRenderer.invoke('api:getSearchHistory'),
  removeSearchHistory: (query) => ipcRenderer.invoke('api:removeSearchHistory', query),
  clearSearchHistory: () => ipcRenderer.invoke('api:clearSearchHistory'),
  saveSearchResults: (input) => ipcRenderer.invoke('search:saveResults', input),
  listSavedSearches: () => ipcRenderer.invoke('search:listSaved'),
  getSavedSearch: (id) => ipcRenderer.invoke('search:getSaved', id),
  removeSavedSearch: (id) => ipcRenderer.invoke('search:removeSaved', id),

  startStream: (source, season, episode) =>
    ipcRenderer.invoke('torrent:startStream', source, season, episode),
  startBestStream: (sources, season, episode) =>
    ipcRenderer.invoke('torrent:startBestStream', sources, season, episode),
  autoPlay: (request) => ipcRenderer.invoke('torrent:autoPlay', request),
  startPlayback: (request, title, episodeTitle, options) =>
    ipcRenderer.invoke('playback:start', request, title, episodeTitle, options),
  playbackPlayNow: (sessionId) => ipcRenderer.invoke('playback:playNow', sessionId),
  getTelemetrySettings: () => ipcRenderer.invoke('telemetry:getSettings'),
  acknowledgeSharing: () => ipcRenderer.invoke('telemetry:acknowledge'),
  setTelemetryConsent: (key, enabled) => ipcRenderer.invoke('telemetry:setConsent', key, enabled),
  resetTelemetryIdentity: () => ipcRenderer.invoke('telemetry:resetIdentity'),
  recordTelemetryScreen: (screen) => ipcRenderer.invoke('telemetry:screen', screen),
  reportRendererError: (failure, stack, errorName) =>
    ipcRenderer.invoke('telemetry:rendererError', failure, stack, errorName),
  skipPlaybackSource: (sessionId, reason, verdict, failedHash) =>
    ipcRenderer.invoke('playback:skipSource', sessionId, reason, verdict, failedHash),
  playbackSelectSource: (sessionId, infoHash, options) =>
    ipcRenderer.invoke('playback:selectSource', sessionId, infoHash, options),
  playbackRefreshSources: (sessionId, widen, origin, removeOnly) =>
    ipcRenderer.invoke('playback:refreshSources', sessionId, widen ?? false, origin, removeOnly ?? false),
  startSourceDiscovery: (request, title, episodeTitle, options) =>
    ipcRenderer.invoke('playback:startDiscovery', request, title, episodeTitle, options),
  playbackCancelSourceSearch: (sessionId) =>
    ipcRenderer.invoke('playback:cancelSourceSearch', sessionId),
  stopPlayback: (sessionId, keepFiles) =>
    ipcRenderer.invoke('playback:stop', sessionId, keepFiles),
  recordBufferHeartbeat: (sessionId, bufferedSeconds, currentBitrate) =>
    ipcRenderer.invoke('playback:recordBufferHeartbeat', sessionId, bufferedSeconds, currentBitrate),
  recordBufferStall: (sessionId) =>
    ipcRenderer.invoke('playback:recordBufferStall', sessionId),
  onPlaybackUpdate: (callback) => subscribe('playback:update', callback),

  getSearchConcurrency: () => ipcRenderer.invoke('search:getConcurrency'),
  setSearchConcurrency: (value) => ipcRenderer.invoke('search:setConcurrency', value),

  getBootstrapProgress: () => ipcRenderer.invoke('extension:getBootstrapProgress'),
  onBootstrapProgress: (callback) => subscribe('extension:bootstrapProgress', callback),
  setAdultAllowed: (enabledOrOptions, options) =>
    ipcRenderer.invoke('extension:setAdultAllowed', enabledOrOptions, options),
  getAdultMode: () => ipcRenderer.invoke('extension:getAdultMode'),
  getRegions: () => ipcRenderer.invoke('regions:get'),
  setRegions: (selection, options) => ipcRenderer.invoke('regions:set', selection, options),
  previewRegions: (selection, options) => ipcRenderer.invoke('regions:preview', selection, options),
  offerEverything: () => ipcRenderer.invoke('extension:offerEverything'),
  onEverythingReading: (callback) => subscribe('extension:everythingReading', callback),
  installEverything: (options) => ipcRenderer.invoke('extension:installEverything', options),
  getUnfinishedEverything: () => ipcRenderer.invoke('extension:getUnfinishedEverything'),
  setAdultMode: (mode, options) => ipcRenderer.invoke('extension:setAdultMode', mode, options),
  unlockAdultForSession: (options) =>
    ipcRenderer.invoke('extension:unlockAdultForSession', options),
  lockAdultForSession: (options) => ipcRenderer.invoke('extension:lockAdultForSession', options),

  getExtensionProviders: () => ipcRenderer.invoke('extension:getProviders'),
  setProviderEnabled: (name, enabled) =>
    ipcRenderer.invoke('extension:setProviderEnabled', name, enabled),
  setProvidersEnabled: (names: string[], enabled: boolean) =>
    ipcRenderer.invoke('extension:setProvidersEnabled', names, enabled),
  getProviderTree: () => ipcRenderer.invoke('extension:getProviderTree'),
  setRepositoryEnabled: (repositoryId, enabled) =>
    ipcRenderer.invoke('extension:setRepositoryEnabled', repositoryId, enabled),
  setRepositoriesEnabled: (repositoryIds, enabled) =>
    ipcRenderer.invoke('extension:setRepositoriesEnabled', repositoryIds, enabled),
  setExtensionEnabled: (internalName, enabled) =>
    ipcRenderer.invoke('extension:setExtensionEnabled', internalName, enabled),
  setExtensionsEnabled: (internalNames, enabled) =>
    ipcRenderer.invoke('extension:setExtensionsEnabled', internalNames, enabled),
  setDefaultOffAllowed: (keys, allowed) => ipcRenderer.invoke('extension:setDefaultOffAllowed', keys, allowed),
  getNetworkSettings: () => ipcRenderer.invoke('network:get'),
  setNetworkSettings: (settings) => ipcRenderer.invoke('network:set', settings),
  resetNetworkSettings: () => ipcRenderer.invoke('network:reset'),
  testNetwork: () => ipcRenderer.invoke('network:test'),
  getSearchScopeOptions: () => ipcRenderer.invoke('search:getScopeOptions'),
  setSearchScope: (scope) => ipcRenderer.invoke('search:setScope', scope),
  onProviderLoadProgress: (callback) => subscribe('extension:providerLoadProgress', callback),

  inspectMediaSource: (request) => ipcRenderer.invoke('media:inspect', request),
  preparePlaybackStream: (request, id) => ipcRenderer.invoke('media:prepare', request, id),
  cancelMediaPreparation: (id) => ipcRenderer.invoke('media:cancelPreparation', id),
  switchAudioTrack: (sessionId, audioIndex, positionSeconds) =>
    ipcRenderer.invoke('media:switchAudio', sessionId, audioIndex, positionSeconds),
  closePlaybackStream: (sessionId) => ipcRenderer.invoke('media:closeStream', sessionId),
  keyframeAt: (playbackUrl, seconds) => ipcRenderer.invoke('media:keyframeAt', playbackUrl, seconds),
  reportPlayback: (telemetryId, report) => ipcRenderer.invoke('media:reportPlayback', telemetryId, report),
  getPlaybackDiagnostics: (sessionId) =>
    ipcRenderer.invoke('media:getPlaybackDiagnostics', sessionId),
  getFormatSupport: (options) => ipcRenderer.invoke('media:getFormatSupport', options),
  getCodecProbes: () => ipcRenderer.invoke('media:getCodecProbes'),
  getProbeConfig: () => ipcRenderer.invoke('media:getProbeConfig'),
  setProbeConfig: (config) => ipcRenderer.invoke('media:setProbeConfig', config),
  setMediaCapabilities: (capabilities) =>
    ipcRenderer.invoke('media:setCapabilities', capabilities),
  listExternalPlayers: (refresh) => ipcRenderer.invoke('player:listExternal', refresh),
  addCustomExternalPlayer: () => ipcRenderer.invoke('player:addCustom'),
  removeCustomExternalPlayer: (playerId) => ipcRenderer.invoke('player:removeCustom', playerId),
  openInExternalPlayer: (playerId, url) =>
    ipcRenderer.invoke('player:openExternal', playerId, url),
  rollbackExtension: (repositoryUrl, internalName) =>
    ipcRenderer.invoke('extension:rollback', repositoryUrl, internalName),
  hasPreviousExtensionVersion: (repositoryUrl, internalName) =>
    ipcRenderer.invoke('extension:hasPreviousVersion', repositoryUrl, internalName),
  openControlledExternal: (playerId, url) => ipcRenderer.invoke('external:open', playerId, url),
  getExternalCapability: (playerId) => ipcRenderer.invoke('external:capability', playerId),
  getExternalSnapshot: () => ipcRenderer.invoke('external:snapshot'),
  onExternalUpdate: (callback) => subscribe('external:update', callback),
  externalSetPaused: (paused) => ipcRenderer.invoke('external:setPaused', paused),
  externalSeek: (seconds, mode) => ipcRenderer.invoke('external:seek', seconds, mode),
  externalSetVolume: (percent) => ipcRenderer.invoke('external:setVolume', percent),
  externalSetMuted: (muted) => ipcRenderer.invoke('external:setMuted', muted),
  externalSetSpeed: (rate) => ipcRenderer.invoke('external:setSpeed', rate),
  externalSetFullscreen: () => ipcRenderer.invoke('external:setFullscreen'),
  externalStop: () => ipcRenderer.invoke('external:stop'),
  openExternalLink: (url) => ipcRenderer.invoke('shell:openExternal', url),

  getMpvStatus: () => ipcRenderer.invoke('mpv:status'),
  setMpvViewport: (sessionId, bounds) => ipcRenderer.invoke('mpv:setViewport', sessionId, bounds),
  openInNativeEngine: (request) => ipcRenderer.invoke('mpv:open', request),
  mpvSetPaused: (paused) => ipcRenderer.invoke('mpv:setPaused', paused),
  mpvSeek: (seconds, mode) => ipcRenderer.invoke('mpv:seek', seconds, mode),
  mpvSetVolume: (volume) => ipcRenderer.invoke('mpv:setVolume', volume),
  mpvSetMuted: (muted) => ipcRenderer.invoke('mpv:setMuted', muted),
  mpvSetSpeed: (speed) => ipcRenderer.invoke('mpv:setSpeed', speed),
  mpvSetVideoScaling: (mode) => ipcRenderer.invoke('mpv:setVideoScaling', mode),
  mpvSetFullscreen: (fullscreen) => ipcRenderer.invoke('mpv:setFullscreen', fullscreen),
  mpvSetVideoTrack: (id) => ipcRenderer.invoke('mpv:setVideoTrack', id),
  mpvSetAudioTrack: (id) => ipcRenderer.invoke('mpv:setAudioTrack', id),
  mpvSetSubtitleTrack: (id) => ipcRenderer.invoke('mpv:setSubtitleTrack', id),
  mpvAddSubtitle: async (url, title, language, select) => {
    let target = url;
    if (url && typeof url === 'string' && url.startsWith('blob:')) {
      try {
        const response = await fetch(url);
        target = await response.text();
      } catch {
        // Fall back to url
      }
    }
    return ipcRenderer.invoke('mpv:addSubtitle', target, title, language, select);
  },
  mpvSetSubtitleDelay: (seconds) => ipcRenderer.invoke('mpv:setSubtitleDelay', seconds),
  mpvSetSubtitleStyle: (properties) => ipcRenderer.invoke('mpv:setSubtitleStyle', properties),
  mpvStop: () => ipcRenderer.invoke('mpv:stop'),
  getMpvSnapshot: () => ipcRenderer.invoke('mpv:snapshot'),
  onMpvPointerActivity: (callback) => subscribe('mpv:pointerActivity', callback),
  onMpvUpdate: (callback) => subscribe('mpv:update', callback),
  onProtectedLimited: (callback) => subscribe('protected:limited', callback),
  onMpvAction: (callback) => subscribe('mpv:action', callback),
  getNativeEnginePolicy: () => ipcRenderer.invoke('mpv:getPolicy'),
  setNativeEnginePolicy: (policy) => ipcRenderer.invoke('mpv:setPolicy', policy),
  getPictureAndSound: () => ipcRenderer.invoke('mpv:getPictureAndSound'),
  setPictureAndSound: (patch) => ipcRenderer.invoke('mpv:setPictureAndSound', patch),
  setupMpv: () => ipcRenderer.invoke('binary:setupMpv'),

  getSourceCacheStats: () => ipcRenderer.invoke('sources:getCacheStats'),
  clearSourceCache: () => ipcRenderer.invoke('sources:clearCache'),
  getStorageReport: () => ipcRenderer.invoke('storage:getReport'),
  clearStorageArea: (id) => ipcRenderer.invoke('storage:clearArea', id),
  removeLegacyTemp: () => ipcRenderer.invoke('storage:removeLegacyTemp'),
  openStorageLocation: (which) => ipcRenderer.invoke('storage:openLocation', which),
  getDownloadDirectory: () => ipcRenderer.invoke('download:getDirectory'),
  setDownloadDirectory: (directory) => ipcRenderer.invoke('download:setDirectory', directory),
  clearCachedSourcesFor: (request) => ipcRenderer.invoke('sources:clearForMedia', request),

  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || null;
    } catch {
      // A `File` that came from anywhere but the filesystem — a paste, a
      // generated blob — has no path, and asking throws rather than answering.
      return null;
    }
  },
  pickTorrentFiles: () => ipcRenderer.invoke('torrent:pickFiles'),
  importTorrentFiles: (filePaths) => ipcRenderer.invoke('torrent:importFiles', filePaths),
  importMagnet: (uri) => ipcRenderer.invoke('torrent:importMagnet', uri),
  getTorrentContents: (infoHash) => ipcRenderer.invoke('torrent:getContents', infoHash),
  resolveMagnet: (infoHash) => ipcRenderer.invoke('torrent:resolveMagnet', infoHash),
  listTorrentImports: () => ipcRenderer.invoke('torrent:listImports'),
  removeTorrentImport: (infoHash) => ipcRenderer.invoke('torrent:removeImport', infoHash),
  isMagnetLink: (text) => ipcRenderer.invoke('torrent:isMagnet', text),
  playTorrentFile: (infoHash, fileIndex) =>
    ipcRenderer.invoke('torrent:playFile', infoHash, fileIndex),
  downloadTorrentFile: (request) => ipcRenderer.invoke('torrent:downloadFile', request),
  getStreamStats: (infoHash) => ipcRenderer.invoke('torrent:getStats', infoHash),
  selectStreamFile: (infoHash, fileIndex) =>
    ipcRenderer.invoke('torrent:selectFile', infoHash, fileIndex),
  stopStream: (infoHash, keepFiles) =>
    ipcRenderer.invoke('torrent:stopStream', infoHash, keepFiles),
  getActiveStreams: () => ipcRenderer.invoke('torrent:getActiveStreams'),
  clearTorrentCache: () => ipcRenderer.invoke('torrent:clearCache'),
  getTorrentCachePath: () => ipcRenderer.invoke('torrent:getCachePath'),
  exportTorrentFile: (infoHash, name) => ipcRenderer.invoke('torrent:exportFile', infoHash, name),
  getSwarmReport: (infoHash) => ipcRenderer.invoke('torrent:getSwarmReport', infoHash),

  getIndexerConfigs: () => ipcRenderer.invoke('indexer:getConfigs'),
  saveIndexerConfig: (config) => ipcRenderer.invoke('indexer:saveConfig', config),
  saveIndexerConfigs: (configs) => ipcRenderer.invoke('indexer:saveConfigs', configs),
  removeIndexerConfig: (id) => ipcRenderer.invoke('indexer:removeConfig', id),
  testIndexer: (config) => ipcRenderer.invoke('indexer:test', config),
  getIndexerHealth: () => ipcRenderer.invoke('indexer:getHealth'),
  getSourcePreferences: () => ipcRenderer.invoke('sources:getPreferences'),
  saveSourcePreferences: (prefs) => ipcRenderer.invoke('sources:savePreferences', prefs),

  enqueueDownload: (task) => ipcRenderer.invoke('download:enqueue', task),
  requestDownload: (task) => ipcRenderer.invoke('download:request', task),
  pauseDownload: (id) => ipcRenderer.invoke('download:pause', id),
  resumeDownload: (id) => ipcRenderer.invoke('download:resume', id),
  restartDownload: (id, keepBoth) => ipcRenderer.invoke('download:restart', id, keepBoth),
  getTidyPlan: () => ipcRenderer.invoke('download:tidyPlan'),
  tidyDownloads: () => ipcRenderer.invoke('download:tidy'),
  undoTidyDownloads: () => ipcRenderer.invoke('download:untidy'),
  removeDownload: (id, deleteFile) => ipcRenderer.invoke('download:remove', id, deleteFile),
  getPlayerPreferences: () => ipcRenderer.invoke('player:getPreferences'),
  findSegments: (query) => ipcRenderer.invoke('media:findSegments', query),
  getSegmentMarks: (query) => ipcRenderer.invoke('media:getSegmentMarks', query),
  setSegmentMarks: (query, marks) => ipcRenderer.invoke('media:setSegmentMarks', query, marks),
  setPlayerPreferences: (patch) => ipcRenderer.invoke('player:setPreferences', patch),
  onPlayerPreferencesChanged: (callback) => subscribe('player:preferencesChanged', callback),
  openFloatingPlayer: (payload) => ipcRenderer.invoke('floating:open', payload),
  updateFloatingPlayer: (payload) => ipcRenderer.invoke('floating:update', payload),
  closeFloatingPlayer: (opts) => ipcRenderer.invoke('floating:close', opts),
  setFloatingPlayerOnTop: (onTop) => ipcRenderer.invoke('floating:setOnTop', onTop),
  floatingPlayerReady: () => ipcRenderer.invoke('floating:ready'),
  getFloatingPlayerBounds: () => ipcRenderer.invoke('floating:getBounds'),
  setFloatingPlayerBounds: (bounds) => ipcRenderer.send('floating:setBounds', bounds),
  reportFloatingPlayerState: (state) => ipcRenderer.send('floating:reportState', state),
  sendFloatingPlayerAction: (action) => ipcRenderer.send('floating:action', action),
  onFloatingPlayerPayload: (callback) => subscribe('floating:payload', callback),
  onFloatingPlayerState: (callback) => subscribe('floating:state', callback),
  onFloatingPlayerClosed: (callback) => subscribe('floating:closed', callback),
  onFloatingPlayerAction: (callback) => subscribe('floating:actionEvent', callback),
  onFloatingPlayerOnTopChanged: (callback) => subscribe('floating:onTopChanged', callback),
  setWindowFullScreen: (fullScreen) => ipcRenderer.invoke('window:setFullScreen', fullScreen),
  getWindowFullScreen: () => ipcRenderer.invoke('window:getFullScreen'),
  onWindowFullScreenChanged: (callback) => subscribe('window:fullScreenChanged', callback),
  onWindowInAppChanged: (callback) => subscribe('window:inAppChanged', callback),
  setMpvVideoEnabled: (enabled) => ipcRenderer.invoke('mpv:setVideoEnabled', enabled),
  listSourceProfiles: () => ipcRenderer.invoke('profiles:list'),
  activateSourceProfile: (id) => ipcRenderer.invoke('profiles:activate', id),
  createSourceProfile: (name) => ipcRenderer.invoke('profiles:create', name),
  renameSourceProfile: (id, name) => ipcRenderer.invoke('profiles:rename', id, name),
  duplicateSourceProfile: (id) => ipcRenderer.invoke('profiles:duplicate', id),
  setDefaultSourceProfile: (id) => ipcRenderer.invoke('profiles:setDefault', id),
  deleteSourceProfile: (id) => ipcRenderer.invoke('profiles:delete', id),
  getUserProfiles: () => ipcRenderer.invoke('userProfiles:get'),
  verifyUserProfile: (id, secret) => ipcRenderer.invoke('userProfiles:verify', id, secret),
  activateUserProfile: (id, secret) => ipcRenderer.invoke('userProfiles:activate', id, secret),
  createUserProfile: (draft) => ipcRenderer.invoke('userProfiles:create', draft),
  updateUserProfile: (id, patch, secret) => ipcRenderer.invoke('userProfiles:update', id, patch, secret),
  setUserProfileLock: (id, secret, currentSecret) =>
    ipcRenderer.invoke('userProfiles:setLock', id, secret, currentSecret),
  removeUserProfileLock: (id, currentSecret) => ipcRenderer.invoke('userProfiles:removeLock', id, currentSecret),
  duplicateUserProfile: (id, secret) => ipcRenderer.invoke('userProfiles:duplicate', id, secret),
  deleteUserProfile: (id, secret) => ipcRenderer.invoke('userProfiles:delete', id, secret),
  onUserProfilesChanged: (callback) => subscribe('userProfiles:changed', callback),
  getDeleteDownloadPreference: () => ipcRenderer.invoke('download:getDeletePreference'),
  setDeleteDownloadPreference: (preference) =>
    ipcRenderer.invoke('download:setDeletePreference', preference),
  getDownloadConcurrency: () => ipcRenderer.invoke('download:getConcurrency'),
  setDownloadConcurrency: (value) => ipcRenderer.invoke('download:setConcurrency', value),
  getDownloadConfirmPreference: () => ipcRenderer.invoke('download:getConfirmPreference'),
  setDownloadConfirmPreference: (preference) =>
    ipcRenderer.invoke('download:setConfirmPreference', preference),
  previewDownload: (task) => ipcRenderer.invoke('download:preview', task),
  getDownloadQueue: (checkFiles) => ipcRenderer.invoke('download:getQueue', checkFiles),
  getPlayableDownloadUrl: (filePath) => ipcRenderer.invoke('download:getPlayableUrl', filePath),
  revealInFolder: (filePath) => ipcRenderer.invoke('download:revealInFolder', filePath),
  onDownloadProgress: (callback) => subscribe('download:progress', callback),

  startBatchDownload: (request) => ipcRenderer.invoke('download:startBatch', request),
  cancelBatchDownload: (batchId) => ipcRenderer.invoke('download:cancelBatch', batchId),
  getActiveBatches: () => ipcRenderer.invoke('download:getActiveBatches'),
  getBatchDownloads: () => ipcRenderer.invoke('download:getBatches'),
  pauseBatchDownload: (batchId) => ipcRenderer.invoke('download:pauseBatch', batchId),
  resumeBatchDownload: (batchId) => ipcRenderer.invoke('download:resumeBatch', batchId),
  retryBatchDownload: (batchId, keys) => ipcRenderer.invoke('download:retryBatch', batchId, keys),
  dismissBatchDownload: (batchId) => ipcRenderer.invoke('download:dismissBatch', batchId),
  onBatchProgress: (callback) => subscribe('download:batchProgress', callback),

  // Unified Components & Binaries
  getComponentStatus: () => ipcRenderer.invoke('components:getStatus'),
  checkBinaries: () => ipcRenderer.invoke('binary:checkBinaries'),
  testAllBinaries: () => ipcRenderer.invoke('binary:testAll'),
  testBinary: (name) => ipcRenderer.invoke('binary:testOne', name),
  removeBinary: (name) => ipcRenderer.invoke('binary:remove', name),
  setupAria2: () => ipcRenderer.invoke('binary:setupAria2'),
  setupYtDlp: () => ipcRenderer.invoke('binary:setupYtDlp'),
  setupAllBinaries: () => ipcRenderer.invoke('binary:setupAll'),
  setupFfmpeg: () => ipcRenderer.invoke('binary:setupFfmpeg'),
  onBinarySetupProgress: (callback) => subscribe('binary:setupProgress', callback),

  // Background Optional Dependencies & Smart Reminders
  getDependenciesSnapshot: () => ipcRenderer.invoke('deps:getSnapshot'),
  installDependencies: (ids) => ipcRenderer.invoke('deps:install', ids),
  pauseDependencyInstall: (id) => ipcRenderer.invoke('deps:pause', id),
  resumeDependencyInstall: (id) => ipcRenderer.invoke('deps:resume', id),
  cancelDependencyInstall: (id) => ipcRenderer.invoke('deps:cancel', id),
  retryDependencyInstall: (id) => ipcRenderer.invoke('deps:retry', id),
  onDependenciesChanged: (callback) => subscribe('deps:stateChanged', callback),
  getDependencyReminderPrefs: () => ipcRenderer.invoke('deps:getReminderPrefs'),
  updateDependencyReminderPrefs: (partial) => ipcRenderer.invoke('deps:updateReminderPrefs', partial),
  recordDependencyReminderAction: (action, suppressedId) =>
    ipcRenderer.invoke('deps:reminderAction', action, suppressedId),
  recordDependencyUsage: (elapsedMs) => ipcRenderer.invoke('deps:recordUsage', elapsedMs),

  // Plug-and-Play Runtime Provisioner
  getSystemRuntimeStatus: () => ipcRenderer.invoke('runtime:getStatus'),
  getRuntimeResolutionPreference: () => ipcRenderer.invoke('runtime:getPreference'),
  setRuntimeResolutionPreference: (preferBundled) =>
    ipcRenderer.invoke('runtime:setPreference', preferBundled),
  getExtensionSandbox: () => ipcRenderer.invoke('runtime:getSandbox'),
  setExtensionSandbox: (enabled) => ipcRenderer.invoke('runtime:setSandbox', enabled),
  provisionSystemRuntime: () => ipcRenderer.invoke('runtime:provision'),
  repairSystemRuntime: () => ipcRenderer.invoke('runtime:repair'),
  testSystemRuntime: () => ipcRenderer.invoke('runtime:test'),
  cleanSystemRuntime: () => ipcRenderer.invoke('runtime:clean'),
  onSystemRuntimeProgress: (callback) => subscribe('runtime:progress', callback),

  prefetchSources: (request) => ipcRenderer.invoke('sources:prefetch', request),
  cancelSourcePrefetch: () => ipcRenderer.invoke('sources:cancelPrefetch'),
  onSourcePrefetch: (callback) => subscribe('sources:prefetch', callback),
  getSourcePrefetchSetting: () => ipcRenderer.invoke('sources:getPrefetchSetting'),
  setSourcePrefetchSetting: (enabled) =>
    ipcRenderer.invoke('sources:setPrefetchSetting', enabled),

  getDiscoverySections: (options) => ipcRenderer.invoke('discover:sections', options),
  getDiscoveryRows: () => ipcRenderer.invoke('discover:rows'),
  getMoreDiscovery: (section, cursor) => ipcRenderer.invoke('discover:more', section, cursor),
  refreshDiscovery: () => ipcRenderer.invoke('discover:refresh'),
  onDiscoveryInvalidated: (callback) => subscribe('discover:invalidated', callback),
  enrichResults: (results, limit) => ipcRenderer.invoke('discover:enrich', results, limit),
  resolveTitle: (rawTitle, hint) => ipcRenderer.invoke('discover:resolveTitle', rawTitle, hint),

  getProviderProvenance: (providerName) =>
    ipcRenderer.invoke('api:getProviderProvenance', providerName),
  getProviderProvenanceMap: (providerNames) =>
    ipcRenderer.invoke('api:getProviderProvenanceMap', providerNames),

  listIssues: (query) => ipcRenderer.invoke('issues:list', query),
  annotateIssue: (id, changes) => ipcRenderer.invoke('issues:annotate', id, changes),
  reportIssues: () => ipcRenderer.invoke('issues:report'),
  clearIssues: () => ipcRenderer.invoke('issues:clear'),

  queryLog: (filter) => ipcRenderer.invoke('log:query', filter),
  listLogSessions: () => ipcRenderer.invoke('log:sessions'),
  setLogLevel: (level) => ipcRenderer.invoke('log:setLevel', level),
  revealLogFile: () => ipcRenderer.invoke('log:reveal'),
  exportLogSession: () => ipcRenderer.invoke('log:exportSession'),

  listBookmarks: () => ipcRenderer.invoke('bookmarks:list'),
  getBookmark: (mediaUrl) => ipcRenderer.invoke('bookmarks:get', mediaUrl),
  toggleBookmark: (input) => ipcRenderer.invoke('bookmarks:toggle', input),
  saveBookmark: (input, options) => ipcRenderer.invoke('bookmarks:save', input, options),
  removeBookmarkPlayback: (mediaUrl, sourceKey) =>
    ipcRenderer.invoke('bookmarks:removePlayback', mediaUrl, sourceKey),
  removeBookmark: (mediaUrl) => ipcRenderer.invoke('bookmarks:remove', mediaUrl),
  setBookmarkNote: (mediaUrl, note) => ipcRenderer.invoke('bookmarks:setNote', mediaUrl, note),
  markBookmarkOpened: (mediaUrl) => ipcRenderer.invoke('bookmarks:markOpened', mediaUrl),

  getPageSnapshot: (query) => ipcRenderer.invoke('pages:getSnapshot', query),
  rememberPage: (input) => ipcRenderer.invoke('pages:remember', input),
  setPageSnapshotPinned: (query, pinned) =>
    ipcRenderer.invoke('pages:setPinned', query, pinned),

  getProviderLeaderboard: () => ipcRenderer.invoke('analytics:getLeaderboard'),
  getProviderRecommendations: (limit) =>
    ipcRenderer.invoke('analytics:getRecommendations', limit),
  getAnalyticsSettings: () => ipcRenderer.invoke('analytics:getSettings'),
  setAnalyticsSettings: (next) => ipcRenderer.invoke('analytics:setSettings', next),
  setRankingWeight: (id, weight) => ipcRenderer.invoke('analytics:setWeight', id, weight),
  resetRankingWeights: () => ipcRenderer.invoke('analytics:resetWeights'),
  setProviderPreference: (provider, preference) =>
    ipcRenderer.invoke('analytics:setPreference', provider, preference),
  resetProviderAnalytics: (provider) => ipcRenderer.invoke('analytics:reset', provider),
  applyProviderAutoEnable: () => ipcRenderer.invoke('analytics:applyAutoEnable'),
  recordProviderOutcome: (input) => ipcRenderer.invoke('analytics:observe', input),

  getCommunityState: () => ipcRenderer.invoke('community:getState'),
  setCommunitySettings: (next) => ipcRenderer.invoke('community:setSettings', next),
  getSourceRating: (provider, work) => ipcRenderer.invoke('community:hasRated', provider, work),
  setSourceVote: (input) => ipcRenderer.invoke('community:setVote', input),
  getViewerStandings: () => ipcRenderer.invoke('community:standings'),
  clearProviderVotes: (provider) => ipcRenderer.invoke('community:clearProviderVotes', provider),
  observeSourceUse: (provider, signal, content) =>
    ipcRenderer.invoke('community:observe', provider, signal, content),
  resetCommunity: (kind) => ipcRenderer.invoke('community:reset', kind),

  discoverRepositories: () => ipcRenderer.invoke('extension:discoverRepositories'),
  getOfficialRepositories: () => ipcRenderer.invoke('extension:getOfficialRepositories'),
  fetchRepository: (repoUrl) => ipcRenderer.invoke('extension:fetchRepository', repoUrl),
  peekRepository: (repoUrl) => ipcRenderer.invoke('extension:peekRepository', repoUrl),
  analyzePlugin: (plugin) => ipcRenderer.invoke('extension:analyzePlugin', plugin),
  installPlugin: (plugin, repoUrl) =>
    ipcRenderer.invoke('extension:installPlugin', plugin, repoUrl),
  uninstallPlugin: (internalName) =>
    ipcRenderer.invoke('extension:uninstallPlugin', internalName),
  getInstalledRepositories: () => ipcRenderer.invoke('extension:getInstalledRepositories'),
  addLive: (address?: string) => ipcRenderer.invoke('live:add', address),
  getSiteState: (provider) => ipcRenderer.invoke('site:state', provider),
  openSite: (provider) => ipcRenderer.invoke('site:open', provider),
  forgetSite: (provider) => ipcRenderer.invoke('site:forget', provider),
  getLiveChannels: (query: LiveQuery) => ipcRenderer.invoke('live:channels', query),
  listNativeProviders: () => ipcRenderer.invoke('natives:list'),
  setNativeProviderEnabled: (id: string, enabled: boolean) =>
    ipcRenderer.invoke('natives:setEnabled', id, enabled),
  addStremioAddon: (url: string) => ipcRenderer.invoke('natives:addAddon', url),
  removeStremioAddon: (localId: string) => ipcRenderer.invoke('natives:removeAddon', localId),
  addMediaServer: (url: string, apiKey: string) =>
    ipcRenderer.invoke('natives:addServer', url, apiKey),
  removeMediaServer: (localId: string) => ipcRenderer.invoke('natives:removeServer', localId),
  listOttPlatforms: () => ipcRenderer.invoke('ott:listPlatforms'),
  getOttCatalog: (platformId) => ipcRenderer.invoke('ott:getCatalog', platformId),
  getOttCatalogs: (platformId) => ipcRenderer.invoke('ott:getCatalogs', platformId),
  getOttProviderCatalog: (platformId, provider, options) =>
    ipcRenderer.invoke('ott:getProviderCatalog', platformId, provider, options),
  getOttCatalogPage: (provider, section, page, options) =>
    ipcRenderer.invoke('ott:getCatalogPage', provider, section, page, options),
  getOttSearchScope: (platformId) => ipcRenderer.invoke('ott:getSearchScope', platformId),
  getOttSuggestions: (platformId) => ipcRenderer.invoke('ott:getSuggestions', platformId),
  installOttSuggestion: (platformId, repositoryId) =>
    ipcRenderer.invoke('ott:installSuggestion', platformId, repositoryId),
  getOttMetadataCatalog: (platformId) =>
    ipcRenderer.invoke('ott:getMetadataCatalog', platformId),
  setOttPinned: (ids) => ipcRenderer.invoke('ott:setPinned', ids),
  setOttHidden: (ids, hidden) => ipcRenderer.invoke('ott:setHidden', ids, hidden),
  noteOttOpened: (id) => ipcRenderer.invoke('ott:opened', id),
  forgetOttOpened: () => ipcRenderer.invoke('ott:forgetOpened'),
  restoreOttDefaults: () => ipcRenderer.invoke('ott:restoreDefaults'),
  addRepository: (url) => ipcRenderer.invoke('extension:addRepository', url),
  installRepository: (url, options) => ipcRenderer.invoke('extension:installRepository', url, options),
  removeRepository: (repoUrl) => ipcRenderer.invoke('extension:removeRepository', repoUrl),
  getInstalledPlugins: () => ipcRenderer.invoke('extension:getInstalledPlugins'),
  getExtensionRuntimeReport: (internalName) =>
    ipcRenderer.invoke('extension:getRuntimeReport', internalName),
  enqueueExtensionJobs: (requests) => ipcRenderer.invoke('extension:enqueueJobs', requests),
  getExtensionJobs: () => ipcRenderer.invoke('extension:getJobs'),
  getExtensionFailures: () => ipcRenderer.invoke('extension:getFailures'),
  onExtensionFailuresChanged: (callback) => subscribe('extension:failuresChanged', callback),
  cancelExtensionJob: (id) => ipcRenderer.invoke('extension:cancelJob', id),
  cancelQueuedExtensionJobs: (scope) => ipcRenderer.invoke('extension:cancelQueuedJobs', scope),
  retryExtensionJob: (id) => ipcRenderer.invoke('extension:retryJob', id),
  clearFinishedExtensionJobs: (scope) => ipcRenderer.invoke('extension:clearFinishedJobs', scope),
  onExtensionJobs: (callback) => subscribe('extension:jobsUpdate', callback),
  onExtensionInstallProgress: (callback) => subscribe('extension:installProgress', callback),

  checkExtensionUpdates: () => ipcRenderer.invoke('extension:checkUpdates'),
  getCachedExtensionUpdates: () => ipcRenderer.invoke('extension:getCachedUpdates'),
  getIgnoredExtensionUpdates: () => ipcRenderer.invoke('extension:getIgnoredUpdates'),
  ignoreExtensionUpdate: (internalName, reason) =>
    ipcRenderer.invoke('extension:ignoreUpdate', internalName, reason),
  unignoreExtensionUpdate: (internalName) =>
    ipcRenderer.invoke('extension:unignoreUpdate', internalName),
  updateExtension: (internalName) => ipcRenderer.invoke('extension:update', internalName),
  updateAllExtensions: (internalNames) =>
    ipcRenderer.invoke('extension:updateAll', internalNames),
  getUpdateSettings: () => ipcRenderer.invoke('extension:getUpdateSettings'),
  saveUpdateSettings: (patch) => ipcRenderer.invoke('extension:saveUpdateSettings', patch),
  /**
   * The one subscription that does not go through `subscribe`: it carries a
   * discriminator alongside the payload rather than a single snapshot, and
   * widening the helper to a variadic signature to absorb one caller would cost
   * every other subscriber its argument type.
   */
  onExtensionUpdateEvent: (callback) => {
    const listener = (_: unknown, event: string, payload: unknown) => callback(event, payload);
    ipcRenderer.on('extension:updateEvent', listener);
    return () => ipcRenderer.removeListener('extension:updateEvent', listener);
  },

  getLibraryEntries: (status) => ipcRenderer.invoke('library:getEntries', status),
  upsertLibraryEntry: (input) => ipcRenderer.invoke('library:upsertEntry', input),
  setLibraryStatus: (key, status) => ipcRenderer.invoke('library:setStatus', key, status),
  setLibraryUserRating: (key, rating) => ipcRenderer.invoke('library:setUserRating', key, rating),
  removeLibraryEntry: (key, mediaUrl) => ipcRenderer.invoke('library:removeEntry', key, mediaUrl),
  getLibraryEntryForUrl: (mediaUrl) => ipcRenderer.invoke('library:getEntryForUrl', mediaUrl),
  recordWatchProgress: (input) => ipcRenderer.invoke('library:recordProgress', input),
  getProgressForKey: (key) => ipcRenderer.invoke('library:getProgressForKey', key),
  getContinueWatching: (limit) => ipcRenderer.invoke('library:getContinueWatching', limit),
  listHomeProviders: (force) => ipcRenderer.invoke('home:listProviders', force),
  selectHomeProvider: (id) => ipcRenderer.invoke('home:selectProvider', id),
  setTmdbKey: (key) => ipcRenderer.invoke('home:setTmdbKey', key),
  setCustomCatalogUrl: (url) => ipcRenderer.invoke('home:setCustomCatalogUrl', url),

  dismissContinueWatching: (key) => ipcRenderer.invoke('library:dismissContinueWatching', key),
  clearContinueWatching: () => ipcRenderer.invoke('library:clearContinueWatching'),
  getContinueWatchingEnabled: () => ipcRenderer.invoke('library:getContinueWatchingEnabled'),
  setContinueWatchingEnabled: (enabled) =>
    ipcRenderer.invoke('library:setContinueWatchingEnabled', enabled),
  clearWatchProgress: (key, season, episode) =>
    ipcRenderer.invoke('library:clearProgress', key, season, episode),
  recordPlayedSource: (input) => ipcRenderer.invoke('library:recordPlayedSource', input),
  updatePlayedSourcePreferences: (input) =>
    ipcRenderer.invoke('library:updatePlayedSourcePreferences', input),
  getPlayedSource: (key, season, episode) =>
    ipcRenderer.invoke('library:getPlayedSource', key, season, episode),
  listPlayedSources: (limit) => ipcRenderer.invoke('library:listPlayedSources', limit),
  getPlayedSourcesForKey: (key) => ipcRenderer.invoke('library:getPlayedSourcesForKey', key),
  forgetPlayedSource: (key, season, episode) =>
    ipcRenderer.invoke('library:forgetPlayedSource', key, season, episode),
  resolvePlayedSource: (key, season, episode) =>
    ipcRenderer.invoke('library:resolvePlayedSource', key, season, episode),
  rememberSource: (input) => ipcRenderer.invoke('library:rememberSource', input),
  recallSource: (key, season, episode) =>
    ipcRenderer.invoke('library:recallSource', key, season, episode),
  exportLibrary: () => ipcRenderer.invoke('library:export'),
  importLibrary: (payload) => ipcRenderer.invoke('library:import', payload),
  setLibrarySources: (key, sources) => ipcRenderer.invoke('library:setSources', key, sources),
  getLibrarySources: (key) => ipcRenderer.invoke('library:getSources', key),
  refreshLibrarySources: (mediaUrl, title, year, season, episode) =>
    ipcRenderer.invoke('library:refreshSources', mediaUrl, title, year, season, episode),

  // Media History
  recordHistoryEvent: (event) => ipcRenderer.invoke('history:recordEvent', event),
  updateHistoryEvent: (id, updates) => ipcRenderer.invoke('history:updateEvent', id, updates),
  listHistory: (filter) => ipcRenderer.invoke('history:list', filter),
  getHistory: (id) => ipcRenderer.invoke('history:get', id),
  deleteHistoryItem: (id) => ipcRenderer.invoke('history:deleteItem', id),
  deleteHistoryItems: (ids) => ipcRenderer.invoke('history:deleteItems', ids),
  clearHistory: () => ipcRenderer.invoke('history:clearAll'),
  getRecentChannels: (limit) => ipcRenderer.invoke('history:recentChannels', limit),
  dismissRecentChannel: (mediaUrl) => ipcRenderer.invoke('history:dismissRecentChannel', mediaUrl),
  clearRecentChannels: (kinds) => ipcRenderer.invoke('history:clearRecentChannels', kinds),
  getHistoryStats: () => ipcRenderer.invoke('history:getStats'),
  exportHistory: () => ipcRenderer.invoke('history:exportAll'),

  getSetting: (key, defaultValue) => ipcRenderer.invoke('datastore:getSetting', key, defaultValue),
  setSetting: (key, value) => ipcRenderer.invoke('datastore:setSetting', key, value),
  getObject: (key, defaultValue) => ipcRenderer.invoke('datastore:getObject', key, defaultValue),
  setObject: (key, value) => ipcRenderer.invoke('datastore:setObject', key, value),
  importBackup: (filePath) => ipcRenderer.invoke('datastore:importBackup', filePath),
  exportBackup: () => ipcRenderer.invoke('datastore:exportBackup'),
  selectDirectory: () => ipcRenderer.invoke('dialog:selectDirectory'),
  chooseAsPlayer: () => ipcRenderer.invoke('app:chooseAsPlayer'),
  unregisterAsPlayer: () => ipcRenderer.invoke('app:unregisterAsPlayer'),
  expandLocalMediaTargets: (paths) => ipcRenderer.invoke('media:expandLocalTargets', paths),
  getLaunchMode: () => ipcRenderer.invoke('app:getLaunchMode'),
  activateStreaming: () => ipcRenderer.invoke('app:activateStreaming'),
  reloadApp: () => ipcRenderer.invoke('app:reload'),
  relaunchApp: () => ipcRenderer.invoke('app:relaunch'),
  getAppUpdateState: () => ipcRenderer.invoke('appUpdate:getState'),
  checkAppUpdate: () => ipcRenderer.invoke('appUpdate:check'),
  setAppUpdateSettings: (patch) => ipcRenderer.invoke('appUpdate:setSettings', patch),
  skipAppUpdate: (version) => ipcRenderer.invoke('appUpdate:skip', version),
  unskipAppUpdate: () => ipcRenderer.invoke('appUpdate:unskip'),
  openAppUpdateDownload: () => ipcRenderer.invoke('appUpdate:openDownload'),
  downloadAppUpdate: () => ipcRenderer.invoke('appUpdate:download'),
  installAppUpdate: () => ipcRenderer.invoke('appUpdate:install'),
  onAppUpdateChanged: (callback) => subscribe('appUpdate:changed', callback),
  getStartupProfile: () => ipcRenderer.invoke('app:getStartupProfile'),
  getBackupOverview: (view) => ipcRenderer.invoke('backup:overview', view),
  saveBackup: (request, view) => ipcRenderer.invoke('backup:save', request, view),
  inspectBackup: (filePath, view) => ipcRenderer.invoke('backup:inspect', filePath, view),
  restoreUserData: (filePath, plan, view) => ipcRenderer.invoke('backup:restore', filePath, plan, view),
  undoRestore: (view) => ipcRenderer.invoke('backup:undoRestore', view),
  finishRestore: (view) => ipcRenderer.invoke('backup:finishRestore', view),
  dismissInterruptedRestore: () => ipcRenderer.invoke('backup:dismissInterrupted'),
  showBackupFile: (filePath) => ipcRenderer.invoke('backup:showFile', filePath),
  getAppResetOverview: () => ipcRenderer.invoke('appReset:overview'),
  runAppReset: (request) => ipcRenderer.invoke('appReset:run', request),
  getUserDataSummary: () => ipcRenderer.invoke('userData:summary'),
  openInEditor: (file, line, column, editor) =>
    ipcRenderer.invoke('dev:openInEditor', file, line, column, editor),
  eraseUserData: (request) => ipcRenderer.invoke('userData:erase', request),
  planProviderRecovery: (provider) =>
    ipcRenderer.invoke('extension:planProviderRecovery', provider),
  recoverProvider: (provider) => ipcRenderer.invoke('extension:recoverProvider', provider),
  planProviderRecoveryBulk: (providers) =>
    ipcRenderer.invoke('extension:planProviderRecoveryBulk', providers),
  startSourceFix: (providers) => ipcRenderer.invoke('extension:startSourceFix', providers),
  getSourceFix: () => ipcRenderer.invoke('extension:getSourceFix'),
  stopSourceFix: () => ipcRenderer.invoke('extension:stopSourceFix'),
  dismissSourceFix: () => ipcRenderer.invoke('extension:dismissSourceFix'),
  onSourceFix: (callback) => subscribe('extension:sourceFixUpdate', callback),
  excludeSources: (providers) => ipcRenderer.invoke('extension:excludeSources', providers),
  onShowLicences: (callback) => subscribe('app:showLicences', callback),
  onOpenSettings: (callback) => subscribe('app:openSettings', callback),
  onOpenLocalFile: (callback) => {
    const unsubscribe = subscribe('app:openLocalFile', callback);
    // What the app was started with is held until someone listens.
    void ipcRenderer.invoke('app:readyToOpen');
    return unsubscribe;
  },
  onOpenShareLink: (callback) => subscribe('app:openShareLink', callback),
};

contextBridge.exposeInMainWorld('cloudstream', api);
