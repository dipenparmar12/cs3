import { DEFAULT_DISCOVERY_MODE, DISCOVERY_MODE_KEY, discoveryModeOf, INITIAL_PROVIDER_LIMIT, initialProviderLimit, PAUSE_AFTER_LINKS_KEY, pauseAfterLinks, REUSE_SOURCES_KEY, SOURCE_FALLBACK_KEY, TvType, type ExactMedia, type ExtractorLink, type SearchExpansion, type SearchOptions, type SearchResponse } from '../src/types/api';
import type {
  IndexerQuery,
  ParsedRelease,
  SourcePreferences,
  TorrentResult,
} from '../src/types/torrent';
import { MetadataProvider, parseMetadataUrl, type MetadataDetail } from './metadataProvider';
import {
  CinemetaProvider,
  buildCinemetaUrl,
  imdbIdFromQuery,
  parseBareImdbUrl,
  parseCinemetaUrl,
  type CinemetaDetail,
} from './cinemeta';
import {
  IndexerRegistry,
  type AggregateSearchResult,
  type SearchProgress,
} from './torrent/indexerRegistry';
import { TorrentEngine, type StreamHandle } from './torrent/torrentEngine';
import { directSourceIdentity, infoHashFromMagnet } from './torrent/indexers/base';
import { YtDlpEngine, type YtDlpResolution } from './ytdlpEngine';
import { pickPromoStream } from './ytdlpSources';
import type { PromoResolution } from '../src/types/metadata';
import { looksLikeWebPage, mapYtDlpInfo } from './ytdlpSources.ts';
import { parseReleaseName } from './torrent/releaseParser';
import type { DatastoreManager } from './datastore';
import {
  looksLikeLinksHandle,
  looksLikePageAddress,
  parseExtensionUrl,
} from './cs3/extensionAddress.ts';
import type { AnalyticsSink, PluginManager } from './pluginManager';
import { SourceCache, deadlineFromUrl, type CacheReadResult, type SourceEvidence } from './sourceCache';
import { orderStaleProviders, refreshUntilFirst } from './cs3/staleRefresh.ts';
import { MediaProxy } from './mediaProxy';
import type { MediaTranscoder } from './mediaTranscoder';
import { DetailCache } from './detailCache';
import { mergeSearchResults } from './searchMerge';
import { rawFetch } from './torrent/http';
import { scopedLogger } from './logging/logger.ts';

const log = scopedLogger('sources');
import { SearchScopeStore } from './searchScope';
import { SourceProfileStore } from './cs3/sourceProfileStore.ts';
import { perProfile } from './profiles/perProfile.ts';
import { SearchSessionManager, type SearchSnapshot } from './searchSession';
import type { SourceDiagnosis } from '../src/types/diagnostics';
import { SharedDiscovery } from './sharedDiscovery';
import { isTorrentLink } from './cs3/providerLinks';
import { LinkOrigins, pickRefreshedLink } from './cs3/linkOrigins.ts';
import { NativeProviderRegistry } from './cs3/nativeProviderRegistry.ts';
import { ExtensionChannels } from './cs3/extensionChannels.ts';
import { parseNativeAddress } from './cs3/nativeProviders/types.ts';
import { classifyFailure } from './cs3/failureTaxonomy.ts';
import { planSourceScope, shouldEscalateScope } from './cs3/sourceScope';
import { judgeProviderHit } from './cs3/providerHitMatch.ts';
import { siblingRoutes } from './cs3/searchSiblings.ts';
import { countLinks, enoughLinks, type FoundLink } from './cs3/enoughLinks.ts';
import { planSourceDiscovery, providerCoverage, walkDiscovery, type WalkStop } from './cs3/discoveryWalk.ts';
import { ProviderAttemptStore, reusablePage, type ProviderAttempt } from './cs3/providerAttempts.ts';
import { currentProfileId } from './profiles/profileContext.ts';
import { isPrivateSession } from './cs3/privacyMode.ts';
import { ProviderSlots } from './cs3/providerSlots.ts';
import type { CallScope } from './cs3/sidecarSupervisor';
import { localOutage } from './cs3/localOutage.ts';
import { applyPreferences, hardRejectReason } from './torrent/ranker.ts';
import { createHash } from 'node:crypto';
import { classifyTorrentFailure } from './torrent/torrentFailure.ts';

import { canonicalKey } from './cs3/libraryStore.ts';
import { pickEpisodeHandle } from './cs3/episodeMatch.ts';

/**
 * The widened search asks providers in ranked batches (`cs3/discoveryWalk.ts`).
 * The first batch is small so the likeliest providers answer before anything
 * else competes with them; 45 s is where the player shows what it has and
 * offers "Keep looking" (PRD Part C, about five search-stage p50s).
 */
const WALK_BUDGET_MS = 45_000;
import { describeError } from '../src/utils/errors.ts';
import type { PageSnapshotStore } from './cs3/pageSnapshot.ts';
import { tidyReleaseName } from '../src/utils/releaseName.ts';
import { originOf } from '../src/utils/sourceFilter.ts';
import { applyReliability, type ProviderStanding, type ReliabilityInput } from './cs3/sourceReliability.ts';
import { staleRowsForPicker } from './cs3/staleRows.ts';
import { cacheReadiness, servableRows, type CacheServeContext } from './cs3/cacheServe.ts';
import { extractSizeBytes } from '../src/utils/format.ts';
import { fileNameIn, judgeQuality, linkWeight, qualityFields, resolutionOf, sharedNames } from '../src/utils/sourceQuality.ts';
import type { TierInput } from './cs3/community/viewerStanding.ts';

/** The catalogue's answer to "what is this title", as `TitleEnricher` gives it. */
export interface CanonicalTitle {
  title: string;
  year?: number;
  imdbId?: string;
}

/**
 * Orchestrates the content pipeline: catalogue metadata in, playable stream out.
 *
 *   search ──► MetadataProvider ──► user picks a title/episode
 *                                        │
 *                                        ▼
 *   getSources ──► IndexerRegistry ──► ranked TorrentResult[]
 *                                        │
 *                                        ▼
 *   startStream ──► TorrentEngine ──► http://127.0.0.1:PORT/... ──► <video>
 *
 * Extension-supplied providers (`PluginManager`) are consulted first when any
 * are actually runnable; torrents are the fallback that works today. There is
 * deliberately **no** synthetic fallback source — when nothing real is found the
 * caller gets an empty list and a reason, never a placeholder video.
 */

/** How many ranked sources an automatic start will try before giving up. */
const DEFAULT_FAILOVER_ATTEMPTS = 4;

/** Time each candidate gets to prove its swarm is alive. */
const DEFAULT_SOURCE_BUDGET_MS = 25_000;

/** Enough for a long browsing session; see `ContentService.alternateRoutes`. */
/** A trailer's addresses are signed for hours; well inside that. */
const PROMO_AHEAD_TTL_MS = 30 * 60_000;
const MAX_PROMOS_AHEAD = 8;
const MAX_REMEMBERED_ROUTES = 500;
const MAX_RECENT_SHOWS = 20;

/** One rejected candidate, kept so the UI can say what was tried and why it failed. */
export interface StreamAttempt {
  title: string;
  indexerName: string;
  error: string;
  /** The extension provider behind this source, when it came from one. */
  providerName?: string;
  /**
   * Which source this was, so a caller can rule out exactly what was tried.
   *
   * `startBestStream` is handed a list and tries only the first `maxAttempts`
   * of it, so "the candidates" and "the ones attempted" are different sets. A
   * caller that retires the former walks off the end of the list in one step —
   * measured: a 70-source title retired 64 untried sources on its second pass
   * and reported that nothing was left.
   */
  infoHash?: string;
}

export interface AutoStreamResult {
  handle: StreamHandle;
  /** The source that actually started, which may not be the top-ranked one. */
  source: TorrentResult;
  attempts: StreamAttempt[];
}

/**
 * How wide to cast when looking for something to play.
 *
 * The default is `origin`, and that is the Android behaviour rather than a
 * conservative choice. On Android a search returns one row **per provider**, so
 * opening a row binds you to the provider that produced it and pressing play
 * calls `loadLinks` on that provider alone. Nothing fans out.
 *
 * This app merges those rows — four providers and three catalogues returning
 * one film should be one row, not seven — and merging lost the binding: the
 * merged row is addressed by its catalogue URL, so opening it asked *every*
 * enabled provider and *every* torrent indexer. That is a superset of Android,
 * and supersets are not free. A title carried by two providers was drawing
 * answers from two hundred, most of which have nothing and some of which are
 * slow, dead or blocked — which is what "some of the sources didn't work" is.
 *
 * So the merge stays and the binding comes back: the providers that actually
 * returned this title are remembered as its alternates, and those are who gets
 * asked first.
 */
export type SourceScope =
  /** Only the providers whose search results produced this row. */
  | 'origin'
  /** Every enabled provider and every enabled indexer. An explicit choice. */
  | 'all';

export interface SourceQuery {
  /** A `cs3meta://` URL, a magnet, or a direct http(s) media URL. */
  mediaUrl: string;
  season?: number;
  episode?: number;
  /** Overrides the title derived from metadata. */
  titleOverride?: string;
  /** Defaults to `origin`. See {@link SourceScope}. */
  scope?: SourceScope;
  /**
   * At `all` scope, ask every provider: no time budget and no stop at the
   * first verified source (`cs3/discoveryWalk.ts`). The player's "Keep
   * looking" after a ranked walk stopped early.
   */
  exhaustive?: boolean;
  /** Continue from current evidence, without re-running earlier providers. */
  continuation?: 'auto' | 'more' | SearchExpansion;
  excludeHashes?: string[];
  /**
   * Pause once this many direct links are found (`cs3/enoughLinks.ts`), 0 for
   * never. Unset takes the setting. A caller that needs one exact release says 0.
   */
  pauseAfter?: number;
  /**
   * Restricts discovery to one provider or indexer (case-insensitive origin
   * name) and replaces only that origin's cached rows, for per-source refresh.
   */
  onlyOrigin?: string;
}

/** Providers asked at once when cached links have gone stale, and how long each gets. */
const STALE_REFRESH_CONCURRENCY = 3;
const STALE_REFRESH_TIMEOUT_MS = 15_000;

/** How long a title's search goes on after its page and player have closed. */
const LEAVE_GRACE_MS = 5_000;

/** How long a search across the others waits for the page of the site that had nothing. */
const ESCALATED_PAGE_MS = 3_000;
/** How long the provider a title was opened from may stay silent before others are asked too. */
const SILENT_MS = 8_000;
/** How many providers an open page may ask before Play is pressed. */
const PAGE_PROVIDERS = 18;

/** How long the providers already asked may go on once there are enough links. */
const FINISH_MS = 8_000;
/** And how far they may take the list past the pause: with fifteen at once they could double it. */
const MOST_AFTER_PAUSE = 1.5;

/** Pages and link requests read at once, and as many again for the open title. */
const EXTRACTIONS = 4;

export interface SourceResponse {
  fromCache?: boolean;
  sources: TorrentResult[];
  filtered: Array<{ title: string; reason: string; seeders: number }>;
  indexerOutcomes: AggregateSearchResult['indexerOutcomes'];
  /** Present when zero sources were produced; explains why, for the UI. */
  emptyReason?: string;
  /**
   * The structured form of `emptyReason`.
   *
   * Both, because they serve different readers: the sentence goes on screen and
   * the facts go on the clipboard. Collapsing them would either put a stack of
   * addresses and HTTP statuses in front of a viewer or leave the person
   * helping them with one sentence, which is where this started.
   */
  diagnosis?: SourceDiagnosis;
  query: { title: string; season?: number; episode?: number; imdbId?: string };
  /**
   * The scope this answer was actually produced at.
   *
   * Not always the one that was asked for: a title opened from the home screen
   * has no originating provider to scope to, so `origin` widens on its own. The
   * UI needs to know which happened, or it offers "search everywhere" for a
   * search that already did.
   */
  scopeUsed: SourceScope;
  /** True when widening would ask anything that has not been asked. */
  canWiden: boolean;
  /**
   * How the widened provider search walked the providers, when it ran:
   * why it stopped and how many were never asked (`cs3/discoveryWalk.ts`).
   */
  walk?: { stoppedBy: WalkStop; asked: number; remaining: number; checked?: number; total?: number; retryable?: number };
  /**
   * True when this answer came from an automatic escalation: the providers this
   * row came from had nothing, so everything else was asked without the viewer
   * having to press anything.
   */
  widenedAutomatically?: boolean;
  /**
   * Rows this title had before whose links have gone stale: expired, failing
   * for now, or failed outright (`cs3/staleRows.ts`).
   *
   * Kept apart from `sources` on purpose. Every caller of `getSources` — the
   * walk, the downloader, the prefetcher — takes `sources` as things that can
   * start, and a dead link started as-is is the failure this exists to avoid.
   * The picker lists these with a badge, and choosing one refreshes its
   * provider for a working link to the same release.
   */
  stale?: TorrentResult[];
}

/** Extracts `?s=1&e=2` appended to episode URLs by the metadata provider. */
function parseEpisodeParams(url: string): { season?: number; episode?: number } {
  if (!url.startsWith('cs3meta://')) return {};
  const query = url.includes('?') ? url.slice(url.indexOf('?') + 1) : '';
  if (!query) return {};
  const params = new URLSearchParams(query);
  const s = params.get('s');
  const e = params.get('e');
  return {
    season: s ? parseInt(s, 10) : undefined,
    episode: e ? parseInt(e, 10) : undefined,
  };
}

/**
 * A truthful content type for a direct link.
 *
 * This claimed `video/mp4` for every non-HLS URL, `.mkv` included. The element
 * sniffs the bytes so it did not break playback on its own, but the lie
 * propagated: anything downstream reasoning about the type — an external
 * player, a download's suggested filename, the HLS check itself — was told
 * something false about the stream.
 */
function mimeForStreamUrl(
  url: string,
  isM3u8?: boolean,
  /**
   * What the provider declared, which beats every guess below it. Upstream
   * attaches a MIME type to each `ExtractorLinkType` and that is what Android
   * hands ExoPlayer; a scraper that says `application/dash+xml` knows something
   * the file extension does not.
   */
  declared?: string
): string {
  if (declared) return declared;
  if (isM3u8 || /\.m3u8(\?|$)/i.test(url)) return 'application/x-mpegURL';
  const path = url.split('?')[0].toLowerCase();
  if (path.endsWith('.webm')) return 'video/webm';
  if (path.endsWith('.mkv')) return 'video/x-matroska';
  if (path.endsWith('.avi')) return 'video/x-msvideo';
  if (path.endsWith('.mov')) return 'video/quicktime';
  if (path.endsWith('.ts')) return 'video/mp2t';
  if (path.endsWith('.flv')) return 'video/x-flv';
  if (path.endsWith('.ogv')) return 'video/ogg';
  // Unknown extensions are far more often MP4 than anything else, and a
  // download link commonly has no extension at all.
  return 'video/mp4';
}

/**
 * One line for the source list saying what kind of stream this is.
 *
 * It used to read "HLS stream" or "Progressive stream" and nothing else, which
 * described two of the five shapes a provider can hand back. A torrent listed as
 * "Progressive stream" is not a cosmetic error: it is the row a viewer picks
 * when they are on a metered connection and want the direct link.
 */
function describeLinkShape(link: ExtractorLink): string {
  if (link.drm) {
    const scheme = link.drm.scheme === 'unknown' ? 'Encrypted' : `${link.drm.scheme} DRM`;
    return `${scheme} stream`;
  }
  if (isTorrentLink(link)) return 'Torrent';
  if ((link.playlist?.length ?? 0) > 1) return `${link.playlist!.length}-part stream`;
  if (link.isM3u8) return 'HLS stream';
  if (link.isDash) return 'DASH stream';
  return 'Progressive stream';
}

type EpisodeAddress = { url: string; season?: number; episode?: number };
type EpisodeListing = MetadataDetail & { episodes?: EpisodeAddress[] };

/** What somebody is watching, whatever the search for it is called. */
const watchKey = ({ mediaUrl, season, episode }: SourceQuery) => JSON.stringify([mediaUrl, season, episode]);

function stripQuery(url: string): string {
  // Only catalogue episode addresses add synthetic ?s= and &e= parameters.
  if (!url.startsWith('cs3meta://')) return url;
  const index = url.indexOf('?');
  return index >= 0 ? url.slice(0, index) : url;
}

/** Shared by both catalogue addresses so the two cannot answer differently. */
function catalogueDetail(detail: CinemetaDetail, base: string): MetadataDetail {
  return {
    name: detail.name,
    url: base,
    apiName: 'Catalogue',
    type: detail.type,
    posterUrl: detail.posterUrl,
    year: detail.year,
    plot: detail.plot,
    rating: detail.rating,
    tags: detail.tags,
    actors: detail.actors,
    duration: detail.duration,
    runtimeMinutes: detail.runtimeMinutes,
    // The whole point of this path: an IMDb id, for every type.
    imdbId: detail.imdbId,
    episodes: detail.episodes,
  };
}

function catalogueMiss(imdbId: string): Error {
  return new Error(
    `The catalogue has no entry for ${imdbId}. It may have been removed, or Cinemeta may be unreachable from this network — Settings → Help can test that.`
  );
}

/** A link's quality, from its name, its file, the provider's number and its address. */
const qualityOfLink = (link: ExtractorLink, address: string, shared: ReadonlySet<string>) => judgeQuality({
  name: link.name || link.source,
  fileName: link.fileName,
  url: address,
  declared: link.quality,
  numberFirst: link.isM3u8 || link.isDash || shared.has(link.name),
});

const sizeOfLink = (link: ExtractorLink, address: string): number => link.sizeBytes ||
  extractSizeBytes(link.name || link.source) || extractSizeBytes(link.fileName || fileNameIn(address), address);

export class ContentService {
  private cinemeta = new CinemetaProvider();
  private metadata = new MetadataProvider();
  private registry: IndexerRegistry;
  private engine: TorrentEngine;
  private plugins: PluginManager;
  private cache: SourceCache;
  private scope: SearchScopeStore;
  private profiles: SourceProfileStore;
  private searches: SearchSessionManager;
  /** Providers that ship with the app; see `cs3/nativeProviderRegistry.ts`. */
  private natives: NativeProviderRegistry;
  /**
   * Applies a provider's `Referer`/`User-Agent` to the stream it handed us.
   *
   * A browser cannot send `Referer` itself — it is a forbidden header — so a
   * provider link that requires one can only be played through this.
   */
  private proxy = new MediaProxy((input, init) => rawFetch(input, init));
  private details = new DetailCache();
  /**
   * The last lane asked, and the only one that is a bundled binary.
   *
   * yt-dlp ships with the app and knows on the order of 1,800 sites. It had no
   * caller anywhere in the main process or the renderer until this — the same
   * shape as the local-file capability that was built and left with no entry
   * point. It is consulted for a page address the rest of the app has no route
   * for, and never speculatively: one press, one page, one process.
   */
  private ytdlp = new YtDlpEngine();

  /**
   * Serves a downloaded file over the same loopback origin a stream uses.
   *
   * Exposed here rather than reaching for the proxy directly from `main`
   * because the proxy is this service's, and one owner for the loopback origin
   * is what stops a second server appearing on another port.
   */
  public async serveLocalFile(filePath: string): Promise<string> {
    return this.proxy.serveFile(filePath);
  }

  /** Base URLs with a background refresh already running. */
  private revalidating = new Set<string>();
  /** Notified when a background refresh produced new metadata. */
  private onDetailRefreshed: ((url: string, detail: MetadataDetail) => void) | null = null;

  /**
   * Where playback outcomes are counted.
   *
   * Recorded here rather than in the renderer because this is the layer that
   * knows *which source* started and which ones were tried and discarded first
   * — by the time a stream reaches the `<video>` element the failed candidates
   * are gone.
   */
  private analytics: AnalyticsSink | null = null;

  /** Wired by `main.ts`; playback outcomes are counted from here onwards. */
  public setAnalytics(sink: AnalyticsSink): void {
    this.analytics = sink;
  }

  /**
   * How a provider does across titles, for the reliability nudge on its rows.
   * Wired by `main.ts` to `ProviderRanking.score`; answers null when the
   * viewer has turned analytics off or out of ranking, so the nudge then rests
   * on this title's own history alone.
   */
  private providerStanding: ((provider: string) => ProviderStanding | null) | null = null;
  /** The viewer's thumbs tier, for the built-in providers a search interleaves. */
  private viewerTier: ((provider: string) => TierInput | undefined) | null = null;

  public setViewerTier(lookup: (provider: string) => TierInput | undefined): void {
    this.viewerTier = lookup;
  }

  /** Sites whose links lately were mostly something else (`cs3/validationCounts.ts`). */
  private oftenWrong: (provider: string) => boolean = () => false;

  public setOftenWrong(lookup: (provider: string) => boolean): void {
    this.oftenWrong = lookup;
  }

  public setProviderStanding(lookup: (provider: string) => ProviderStanding | null): void {
    this.providerStanding = lookup;
  }

  /** What reliability is judged on for one row: its own history here, then its provider's. */
  private reliabilityInput(buckets: CacheReadResult[]): (source: TorrentResult) => ReliabilityInput | undefined {
    const evidence: Record<string, SourceEvidence> = {};
    for (const bucket of buckets) {
      for (const [hash, entry] of Object.entries(bucket.evidence ?? {})) evidence[hash] ??= entry;
    }
    return (source) => {
      const own = source.infoHash ? evidence[source.infoHash] : undefined;
      const provider = source.indexerId === 'extension' && source.providerName
        ? this.providerStanding?.(source.providerName) ?? null
        : null;
      return own || provider ? { ...own, provider } : undefined;
    };
  }

  /** Creating a handle can succeed even for HTML or an expired URL. Wait for the player's progress report. */
  public confirmPlayback(source: TorrentResult, latencyMs: number): void {
    if (source.providerName) this.analytics?.observe({
      provider: source.providerName, stage: 'playback', outcome: 'success', produced: 1, latencyMs,
    });
  }

  /**
   * Turns a provider's name for a title into the catalogue's, with its IMDb id.
   *
   * Wired by `main.ts` to `TitleEnricher.resolve`, which is conservative: a
   * disagreeing year or a weak match answers null. See {@link searchTitleFor}.
   */
  private titleResolver:
    | ((raw: string, hint: { type?: TvType; year?: number }) => Promise<CanonicalTitle | null>)
    | null = null;

  public setTitleResolver(
    resolver: (raw: string, hint: { type?: TvType; year?: number }) => Promise<CanonicalTitle | null>
  ): void {
    this.titleResolver = resolver;
  }

  /**
   * What every *other* site is asked for, when a search reaches beyond the
   * provider a title came from.
   *
   * A provider names its row after the file — `Avengers End Game 720p Hindi
   * Dubbed` — and a widened search asked thirty other providers and every
   * torrent indexer for exactly that string, which most of them answer with
   * nothing. So the work is looked up first: the catalogue's title, year and
   * IMDb id, which is also what the torrent indexers match on best. Where the
   * catalogue cannot place it, the name is tidied instead (`releaseName.ts`),
   * which at least stops asking for "720p Hindi Dubbed".
   *
   * Only for a title nothing has identified yet: a catalogue row already
   * carries its IMDb id, and a lookup would spend a request to learn it again.
   */
  private async searchTitleFor(
    title: string,
    detail: MetadataDetail | null
  ): Promise<{ title: string; year?: number; imdbId?: string }> {
    if (detail?.imdbId) return { title, year: detail.year, imdbId: detail.imdbId };
    if (this.titleResolver) {
      try {
        const canonical = await this.titleResolver(title, { type: detail?.type, year: detail?.year });
        if (canonical?.title) {
          return {
            title: canonical.title,
            year: detail?.year ?? canonical.year,
            imdbId: canonical.imdbId,
          };
        }
      } catch {
        // A lookup that failed is no answer; the tidied name below still helps.
      }
    }
    const tidied = tidyReleaseName(title);
    return { title: tidied.title, year: detail?.year ?? tidied.year };
  }

  constructor(datastore: DatastoreManager, plugins: PluginManager, engine: TorrentEngine) {
    this.settings = datastore;
    this.registry = new IndexerRegistry(datastore);
    this.plugins = plugins;
    this.engine = engine;
    this.cache = perProfile((id) => {
      const cache = new SourceCache(datastore.forProfile(id));
      cache.onWrite((key, sources, season, episode) =>
        this.sourcesFound?.(key.endsWith('#all') ? key.slice(0, -4) : key, sources, season, episode)
      );
      return cache;
    }).current;
    this.scope = new SearchScopeStore(datastore);
    /**
     * Profiles sit *above* the scope store, not beside it.
     *
     * Everything downstream — search, discovery, streaming, downloading,
     * refresh — keeps reading one `SearchScope` and never learns that
     * profiles exist. See `sourceProfileStore.ts` for why that indirection
     * is the whole design rather than an extra layer.
     *
     * One per *viewer* profile: each keeps its set-ups in memory and writes
     * them through to its own profile's scope.
     */
    this.profiles = perProfile((profileId) => {
      const view = datastore.forProfile(profileId);
      return new SourceProfileStore(view, new SearchScopeStore(view));
    }).current;
    this.natives = new NativeProviderRegistry(datastore);
    this.attempts = perProfile((id) => new ProviderAttemptStore(datastore.forProfile(id))).current;
    // One switch per service, whichever side it was flipped on.
    this.natives.setServiceGate(() => this.plugins.switchedOffServices());
    this.plugins.setServiceGate(() => this.natives.switchedOffServices());
    const channels = new ExtensionChannels({
      providers: () => this.plugins.getProviders().filter((p) => this.plugins.isProviderEnabled(p.name)),
      sections: (provider) => this.plugins.loadCatalog(provider),
      page: (provider, section, page) => this.plugins.loadCatalogPage(provider, section, page),
    });
    this.natives.setExtensionChannels(() => channels.lists());
    this.searches = new SearchSessionManager({
      plugins: this.plugins,
      registry: this.registry,
      cinemeta: this.cinemeta,
      metadata: this.metadata,
      scope: this.scope,
      natives: this.natives,
      onResults: (results) => this.rememberRoutes(results),
      initialLimit: () => initialProviderLimit(datastore.getString(INITIAL_PROVIDER_LIMIT, '', true)),
      viewerTier: (provider) => this.viewerTier?.(provider),
    });
  }

  public getNativeProviders(): NativeProviderRegistry {
    return this.natives;
  }

  public getScope(): SearchScopeStore {
    return this.scope;
  }

  public getProfiles(): SourceProfileStore {
    return this.profiles;
  }

  public getSearches(): SearchSessionManager {
    return this.searches;
  }

  public setPriorityCoordinator(priority: import('./cs3/workPriority').WorkPriorityCoordinator): void {
    this.searches.setPriorityCoordinator(priority);
  }

  public getCache(): SourceCache {
    return this.cache;
  }

  private discoveryLifetime = new AbortController();

  public setPrivateDiscovery(active: boolean): void {
    this.discoveryLifetime.abort();
    this.discoveryLifetime = new AbortController();
    this.cache.setVolatileMode(active);
    this.attempts.resetPrivate();
    this.alternateRoutes.clear();
    this.expiredRefreshAt.clear();
  }

  public getRegistry(): IndexerRegistry {
    return this.registry;
  }

  public getEngine(): TorrentEngine {
    return this.engine;
  }

  /** Wired by `main.ts` so a refreshed title reaches whoever is viewing it. */
  public setDetailListener(listener: (url: string, detail: MetadataDetail) => void): void {
    this.onDetailRefreshed = listener;
  }

  /**
   * Where every successful detail load is written down.
   *
   * Supplied after construction rather than taken as a constructor argument
   * because a snapshot is an observer of this class, not a collaborator it
   * needs: everything here works identically with no store attached, which is
   * also what keeps the existing tests constructing a `ContentService` without
   * one.
   */
  public setSnapshotStore(store: PageSnapshotStore): void {
    this.snapshots = store;
  }

  /**
   * The transcoder, for the one case that needs two inputs muxed.
   *
   * Injected after construction rather than owned, for `ProviderRanking`'s
   * reason: `main.ts` builds both and each would otherwise need the other
   * first. Optional throughout — without it `resolvePromoVideo` falls back to a
   * single progressive stream, which is lower quality and less reliable but
   * needs nothing installed.
   */
  public setTranscoder(transcoder: MediaTranscoder): void {
    this.transcoder = transcoder;
  }

  private transcoder: MediaTranscoder | null = null;

  /** Which provider answer each direct link came from (`cs3/linkOrigins.ts`). */
  private readonly linkOrigins = new LinkOrigins();

  /**
   * How to get a fresh copy of a provider's link once it has expired, for the
   * playback lease (`media/sourceLease.ts`); `undefined` for a link no
   * provider answer produced this launch. The provider is asked for the same
   * handle again and only the same link is taken.
   */
  public linkResolver(url: string): (() => Promise<{ url: string; headers: Record<string, string> }>) | undefined {
    const origin = this.linkOrigins.get(url);
    if (!origin) return undefined;
    return async () => {
      // Taken the moment the site gives it: the picture stands still meanwhile.
      const fresh = await new Promise<ReturnType<typeof pickRefreshedLink>>((resolve, reject) => {
        const look = (links: ExtractorLink[]) => pickRefreshedLink(origin, links);
        this.plugins
          .loadLinksDetailed(origin.handle, { onLinks: (links) => { const link = look(links); if (link) resolve(link); } })
          .then(({ links }) => resolve(look(links)), reject);
      });
      if (!fresh) throw new Error('The provider no longer offers this link.');
      this.linkOrigins.remember(fresh.url, origin);
      return fresh;
    };
  }

  /** The provider handle a direct link came from, when it was found this launch. */
  public linkHandle(url: string | undefined): string | undefined {
    return url ? this.linkOrigins.get(url)?.handle : undefined;
  }

  public getProxy(): MediaProxy {
    return this.proxy;
  }

  /**
   * A trailer page, turned into something this app's own player can open.
   *
   * ## Why this is not a source
   *
   * It goes nowhere near `getSources`, the source cache, the ranker or the
   * download identity, and that separation is the point. AGENTS.md's standing
   * rule is that **a trailer standing in for a feature is a synthetic source**
   * — the reason `ytsearch1:<query> official trailer` was removed from the
   * yt-dlp lane and the reason Internet Archive sinks trailers below features.
   * That rule is about a trailer being offered when somebody asked for the
   * film. Here somebody asked for the trailer, by pressing it, in a section
   * labelled Trailers. Nothing this returns can reach a source list.
   *
   * ## What comes back, and why it is already proxied
   *
   * A loopback URL, because the extractor negotiates headers the `<video>`
   * element cannot send — the same argument `startStream` makes for provider
   * links. `MediaProxy.wrap` applies them, and the renderer then hands the
   * result to `media:prepare` exactly like any other stream: that stays the
   * only source of a playable URL, and a loopback address is returned from
   * `wrap` untouched, so there is no second hop.
   *
   * `duration` and `upload_date` are taken from the same reply because they are
   * already in it. Nothing keyless publishes a trailer's length at a sane cost
   * (see `metadata/youtube.ts`), so this is where a card eventually gets one.
   */
  /**
   * Trailer pages read ahead of the press, because reading one is most of the
   * wait: 3 to 4 s, of which 1.4 s is only yt-dlp starting (measured
   * 2026-12-22). One read at a time, and each used once, so "Try again" reads
   * the page afresh.
   */
  private readonly promoAhead = new Map<string, { at: number; reading: Promise<YtDlpResolution> }>();
  private readingPromoAhead = false;

  /** Answers with the playlist address the press will open, for the caller to check ahead too. */
  public async prefetchPromoVideo(pageUrl: string): Promise<string | undefined> {
    if (!pageUrl || this.readingPromoAhead || this.promoAhead.has(pageUrl) || !this.ytdlp.isAvailable()) return undefined;
    this.readingPromoAhead = true;
    const reading = this.ytdlp.resolve(pageUrl, { timeoutMs: 25_000 });
    this.promoAhead.set(pageUrl, { at: Date.now(), reading });
    if (this.promoAhead.size > MAX_PROMOS_AHEAD) this.promoAhead.delete(this.promoAhead.keys().next().value!);
    const resolution = await reading;
    this.readingPromoAhead = false;
    if (!resolution.ok) {
      this.promoAhead.delete(pageUrl);
      return undefined;
    }
    const stream = pickPromoStream(resolution.info, Boolean(this.transcoder?.isAvailable()));
    return stream?.isM3u8 ? this.proxy.wrap(stream.url, stream.headers) : undefined;
  }

  /** What was read ahead for this page, if it is still fresh. */
  private takePromoAhead(pageUrl: string): Promise<YtDlpResolution> | undefined {
    const held = this.promoAhead.get(pageUrl);
    this.promoAhead.delete(pageUrl);
    return held && Date.now() - held.at < PROMO_AHEAD_TTL_MS ? held.reading : undefined;
  }

  public async resolvePromoVideo(
    pageUrl: string,
    signal?: AbortSignal
  ): Promise<PromoResolution> {
    if (!pageUrl) return { ok: false, error: 'No video address was given.' };

    if (!this.ytdlp.isAvailable()) {
      // Named as a missing component rather than a failure, so the UI can offer
      // the install instead of reporting that the trailer is broken.
      return {
        ok: false,
        needsComponents: true,
        error: 'Playing trailers needs yt-dlp. Settings → Help can install it.',
      };
    }

    const resolution = await (this.takePromoAhead(pageUrl) ??
      this.ytdlp.resolve(pageUrl, { signal, timeoutMs: 25_000 }));
    if (!resolution.ok) return { ok: false, error: resolution.error };

    const stream = pickPromoStream(resolution.info, Boolean(this.transcoder?.isAvailable()));
    if (!stream) {
      return { ok: false, error: 'That video has no stream this app can play.' };
    }

    /**
     * Both halves go through the proxy first, and ffmpeg is handed the loopback
     * addresses.
     *
     * That keeps the two concerns apart: the proxy knows how to attach the
     * headers the extractor negotiated, and the transcoder knows how to mux.
     * Threading headers into ffmpeg's argument list instead would have put a
     * second, differently-spelled copy of the header logic in the one place
     * that is hardest to test.
     */
    const isYt = /googlevideo\.com|youtube\.com|youtu\.be/i.test(stream.url);
    const videoUrl = await this.proxy.wrap(stream.url, stream.headers, {
      // YouTube's DASH rungs refuse an absent or open-ended `Range`; see
      // `Route.boundedRanges` for the measurement.
      boundedRanges: Boolean(stream.audioUrl) || (isYt && !stream.isM3u8),
    });

    let streamUrl = videoUrl;
    let sessionId: string | undefined;
    if (stream.audioUrl && this.transcoder) {
      const audioUrl = await this.proxy.wrap(
        stream.audioUrl,
        stream.audioHeaders ?? stream.headers,
        { boundedRanges: true }
      );
      const videoCodec = stream.vcodec || 'h264';
      const audioCodec = stream.acodec || 'aac';
      const merged = await this.transcoder.createSession(
        videoUrl,
        // Copy, copy. Both streams are already H.264 and AAC — the only work
        // here is putting them in one container, which costs no encoding.
        {
          videoAction: 'copy',
          audioAction: 'copy',
          selectedAudioIndex: 0,
          containerAction: 'mp4_fragmented',
          subtitleAction: 'ignore',
        },
        'progressive',
        {
          audioUrl,
          outputs: { video: videoCodec, audio: audioCodec },
        }
      );
      // A null session means ffmpeg is unavailable after all; the progressive
      // fallback below is worse but real, and refusing outright would be worse
      // than both.
      if (merged) {
        streamUrl = merged;
        sessionId = merged.match(/\/media\/([^/?#]+)/)?.[1];
      }
    }

    /**
     * Author-supplied subtitles only, and only WebVTT.
     *
     * `<track>` rejects anything else silently — the same trap
     * `subtitleService` documents for SubRip — and the proxy is what makes them
     * readable cross-origin at all.
     */
    const subtitles: Array<{ name: string; url: string }> = [];
    for (const [language, tracks] of Object.entries(resolution.info.subtitles ?? {})) {
      const vtt = tracks?.find((track) => track.ext === 'vtt' && track.url);
      if (!vtt?.url) continue;
      subtitles.push({
        name: vtt.name || language,
        url: await this.proxy.wrap(vtt.url, stream.headers),
      });
      if (subtitles.length >= 8) break;
    }

    const uploaded = resolution.info.upload_date;
    return {
      ok: true,
      streamUrl,
      sessionId,
      title: resolution.info.title?.trim() || 'Trailer',
      durationSeconds: resolution.info.duration,
      // yt-dlp spells it `YYYYMMDD`; everything downstream reads ISO.
      publishedAt: /^[0-9]{8}$/.test(uploaded ?? '')
        ? `${uploaded!.slice(0, 4)}-${uploaded!.slice(4, 6)}-${uploaded!.slice(6, 8)}`
        : undefined,
      subtitles,
      isM3u8: stream.isM3u8,
      isDash: stream.isDash,
      audioLanguage: stream.audioLanguage,
    };
  }

  /** Owns a socket, so it is wired into app shutdown like the other services. */
  public shutdown(): void {
    this.proxy.shutdown();
    this.details.flush();
  }

  // --- search --------------------------------------------------------------

  /**
   * Opens a search and returns immediately.
   *
   * Everything after this point arrives as `search:update` snapshots — the
   * scope it resolved to, each source as it answers, and the merged results so
   * far. See `searchSession.ts` for why a search is push-shaped.
   */
  public startSearch(query: string, options: SearchOptions = {}): SearchSnapshot {
    return this.searches.start(query, options);
  }

  /**
   * A query that is an IMDb id or title page, as the work it names.
   *
   * Providers only accept text, so "tt1160419" or a pasted imdb.com link found
   * nothing anywhere. Resolved to its title and searched in `exact` mode —
   * the same path a picked autocomplete suggestion takes — so the named work
   * leads the results and its catalogue row survives even if no provider has
   * it. `null` for any other query, or when Cinemeta cannot place the id.
   */
  public async exactFromImdbQuery(query: string): Promise<ExactMedia | null> {
    const imdbId = imdbIdFromQuery(query);
    if (!imdbId) return null;
    const work = await this.cinemeta.resolveImdb(imdbId).catch(() => null);
    if (!work) return null;
    const isSeries = work.type === TvType.TvSeries || work.type === TvType.Anime;
    return {
      title: work.title,
      year: work.year,
      type: work.type,
      imdbId,
      url: buildCinemetaUrl(isSeries ? 'series' : 'movie', imdbId),
      posterUrl: work.posterUrl,
    };
  }

  public cancelSearch(id: string): SearchSnapshot | null {
    return this.searches.cancel(id);
  }

  /** Runs a search to completion. For callers that cannot use a partial answer. */
  public async search(query: string, options: SearchOptions = {}): Promise<SearchResponse[]> {
    if (!query.trim()) return [];
    return (await this.searches.runToCompletion(query, options)).results;
  }

  /**
   * A catalogue row, for browsing rather than searching.
   *
   * The home screen used to build its rows with the full search — every enabled
   * extension provider, waited on to completion, three times over in parallel.
   * That made opening the app cost as much as the slowest scraper on the slowest
   * of three queries, and the whole screen sat behind a spinner while it
   * happened. It is also the wrong question: a row titled "Trending" wants a
   * catalogue's idea of a popular film, and a site scraper has no view on that.
   *
   * So: catalogues only, which answer in a few hundred milliseconds. Asking one
   * named provider stays possible, because browsing a specific provider's own
   * library is a real thing the home screen offers — and one provider is fast
   * for the same reason thirty are not.
   */
  public async browse(query: string, provider?: string): Promise<SearchResponse[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    if (provider) {
      const results = await this.plugins.searchAll(trimmed, [provider]);
      return mergeSearchResults(results);
    }

    const [cinemeta, legacy] = await Promise.allSettled([
      this.cinemeta.search(trimmed),
      this.metadata.search(trimmed),
    ]);

    const results = [
      ...(cinemeta.status === 'fulfilled' ? cinemeta.value : []),
      ...(legacy.status === 'fulfilled' ? legacy.value : []),
    ];
    return mergeSearchResults(results);
  }

  /**
   * Title metadata, served from cache the moment there is one.
   *
   * Stale-while-revalidate: a cached answer goes back immediately whatever its
   * age, and a stale one starts a refresh behind it whose result is pushed to
   * whoever is looking. Revisiting a title is then instant, and still correct
   * within a few seconds if anything changed.
   *
   * The alternative — refetching on every visit — meant a blank screen and a
   * network round trip for a plot and a poster the app had displayed minutes
   * earlier, and for extension-sourced titles it meant re-scraping a web page.
   */
  private snapshots: PageSnapshotStore | null = null;

  /**
   * Writes down a page that just loaded, so it can be drawn again without one.
   *
   * Here rather than in the renderer because this is the single funnel every
   * detail load passes through — catalogue, native provider and extension
   * alike — and because the provider's ancestry is only knowable on this side
   * of the bridge. A page is captured by being *looked at*; nothing asks the
   * user to save anything first. See `cs3/pageSnapshot.ts`.
   */
  private rememberPage(url: string, detail: MetadataDetail, verified = true): void {
    if (!this.snapshots || !detail?.name) return;
    try {
      const provenance = detail.apiName ? this.plugins.provenanceOf(detail.apiName) : undefined;
      this.snapshots.capture({
        url,
        title: detail.name,
        year: detail.year,
        type: detail.type,
        apiName: detail.apiName,
        posterUrl: detail.posterUrl,
        plot: detail.plot,
        tags: detail.tags,
        rating: detail.rating,
        duration: detail.duration,
        imdbId: detail.imdbId,
        isLive: detail.isLive,
        actors: detail.actors,
        episodes: detail.episodes,
        recommendations: detail.recommendations,
        routes: this.alternateRoutes.get(url),
        verified,
        origin: {
          // `provenanceOf` answers with the provider name alone for anything it
          // does not own, which is exactly right for a catalogue: recording
          // "Cinemeta" as an extension would be a lie about where the page came
          // from, and this field is read to decide what to offer when it breaks.
          provider: provenance?.repositoryId ? provenance.provider : undefined,
          repositoryId: provenance?.repositoryId,
          repositoryName: provenance?.repositoryName,
          extensionInternalName: provenance?.extensionInternalName,
          extensionName: provenance?.extensionName,
          metadataSource: provenance?.repositoryId ? undefined : detail.apiName,
        },
      });
    } catch {
      // Losing a snapshot costs a re-scrape. Throwing here would cost the page.
    }
  }

  /** The series opened last, each with its episodes' addresses. */
  private readonly recentShows = new Map<string, Set<string>>();

  /**
   * The page an episode belongs to. A series page asks for an episode by the
   * episode's own address, which no search row and no page cache knows.
   */
  private showOf(address: string): string {
    for (const [show, episodes] of this.recentShows) if (episodes.has(address)) return show;
    return address;
  }

  private rememberShow(base: string, detail: MetadataDetail): void {
    const episodes = (detail as EpisodeListing).episodes;
    if (!episodes?.length) return;
    this.recentShows.delete(base);
    this.recentShows.set(base, new Set(episodes.map((episode) => stripQuery(episode.url))));
    if (this.recentShows.size > MAX_RECENT_SHOWS) this.recentShows.delete(this.recentShows.keys().next().value!);
  }

  public async load(url: string): Promise<MetadataDetail | null> {
    const base = stripQuery(url);

    const cached = this.details.read(base);
    if (cached) {
      this.rememberShow(base, cached.detail);
      if (cached.stale) this.revalidateDetail(base);
      /*
       * A cache hit is captured too, but not counted as evidence the page still
       * works — the detail cache predates the snapshot store, so without this
       * every title a user already had cached would stay unsnapshotted until
       * its entry expired, which is precisely the window in which they are most
       * likely to open it from their library.
       */
      this.rememberPage(base, cached.detail, false);
      return cached.detail;
    }

    const detail = await this.readPage(base);
    this.rememberShow(base, detail);
    this.rememberPage(base, detail);
    return detail;
  }

  /** Pages being read from their site now: a second reader waits for the same answer. */
  private readonly reading = new Map<string, Promise<MetadataDetail>>();

  /** Reads a page from its site, whatever the cache has, and keeps it. */
  private readPage(base: string): Promise<MetadataDetail> {
    let page = this.reading.get(base);
    if (!page) {
      page = this.fetchDetail(base)
        .then((detail) => {
          this.details.write(base, detail);
          return detail;
        })
        .finally(() => this.reading.delete(base));
      this.reading.set(base, page);
    }
    return page;
  }

  /**
   * Refreshes a stale entry without making anyone wait for it.
   *
   * Deduplicated: opening the same title twice in quick succession, or a list
   * that renders several cards for one work, must not start several scrapes of
   * the same page. Failures are deliberately swallowed — the viewer already has
   * a usable answer on screen, and replacing it with an error because a
   * *background* refresh failed would be a strictly worse outcome than saying
   * nothing.
   */
  private revalidateDetail(base: string): void {
    if (this.revalidating.has(base)) return;
    this.revalidating.add(base);

    void (async () => {
      try {
        const fresh = await this.readPage(base);
        this.rememberPage(base, fresh);
        this.onDetailRefreshed?.(base, fresh);
      } catch {
        // Keep the stale entry: it is better than nothing, and the next visit
        // will try again.
      } finally {
        this.revalidating.delete(base);
      }
    })();
  }

  /** The actual fetch, by address type. Throws with a reason on every failure. */
  private async fetchDetail(base: string): Promise<MetadataDetail> {
    const cinemetaRef = parseCinemetaUrl(base);
    if (cinemetaRef) {
      const detail = await this.cinemeta.load(cinemetaRef.type, cinemetaRef.imdbId);
      // Named, like the provider path: "the catalogue has no entry" and "the
      // catalogue is unreachable" need different reactions from the user, and
      // a null told them neither.
      if (!detail) throw catalogueMiss(cinemetaRef.imdbId);
      return catalogueDetail(detail, base);
    }

    /**
     * `cs3meta://tt1234567` — a saved OTT catalogue row from before those rows
     * carried a type. The type has to be discovered because the address never
     * recorded it. **Series first**: a film id asked of the series catalogue
     * answers with no `meta`, but a series id asked of the movie catalogue
     * answers 200 with an unrelated film under the same id (measured
     * 2026-10-14: Breaking Bad → "Mirror", The Office → "The Story of an
     * African Farm"). Movie-first opened every saved series as someone else's
     * film. See `CinemetaProvider.resolveImdb`.
     */
    const bareImdbId = parseBareImdbUrl(base);
    if (bareImdbId) {
      for (const type of ['series', 'movie'] as const) {
        // No `meta` (or a 404 that `fetchJson` throws) is this loop's "try the
        // other one", not a failure worth reporting.
        const detail = await this.cinemeta.load(type, bareImdbId).catch(() => null);
        if (detail) return catalogueDetail(detail, base);
      }
      throw catalogueMiss(bareImdbId);
    }

    if (parseMetadataUrl(base)) {
      const detail = await this.metadata.load(base);
      if (!detail) {
        throw new Error(
          'TVmaze/AniList returned no details for this title. It may have been withdrawn, or the catalogue may be unreachable from this network.'
        );
      }
      // Backfill an IMDb id when the catalogue did not supply one; it
      // materially improves indexer precision.
      if (!detail.imdbId) {
        detail.imdbId = await this.metadata.resolveImdbId(detail.name, detail.year);
      }
      return detail;
    }

    /**
     * A built-in provider's own detail page.
     *
     * Checked before the extension path because `plugins.loadMedia` answers
     * `null` for an address it does not recognise, and that null becomes
     * "nothing knows how to open this address" — which would be the message for
     * every native row, naming the app's own routing rather than anything the
     * viewer can act on.
     *
     * `MetadataDetail` extends `LoadResponse`, so a provider's answer needs no
     * translation; only `imdbId` is absent, and honestly so — see the note in
     * `nativeProviders/internetArchive.ts` about why these rows should not be
     * fused with catalogue rows on a guessed identity.
     */
    if (this.natives.handles(base)) {
      const parsed = parseNativeAddress(base)!;
      const provider = this.natives.byId(parsed.providerId)!;
      const controller = new AbortController();
      return (await provider.load(parsed.handle, controller.signal)) as MetadataDetail;
    }

    const fromProvider = await this.plugins.loadMedia(base);
    if (!fromProvider) {
      // `loadMedia` throws with a reason for every failure it can name; a null
      // here means the URL was not addressed to a provider at all.
      throw new Error(`Nothing knows how to open this address: ${base.slice(0, 120)}`);
    }
    // Cached like the catalogue paths, which it previously was not — and it is
    // the expensive one, because it is a scrape rather than an API call.
    return fromProvider as MetadataDetail;
  }

  // --- sources -------------------------------------------------------------

  /**
   * A card has to distinguish two situations that both look like
   * "there is an entry": links that still work, and an entry whose links have
   * all expired. The second is a title that will play after a pause, and
   * badging it "ready" is how a viewer learns the app's readiness claim means
   * nothing.
   *
   * A `peek` for the same reason: this is asked once per row on a scrolled
   * grid, and a read that promoted entries would make drawing the screen change
   * what the cache evicts.
   */
  public peekSourceReadiness(
    mediaUrl: string
  ): { ready: number; expired: boolean } | undefined {
    return this.readinessPeeker()(mediaUrl);
  }

  /**
   * Readiness for a screen of cards at once.
   *
   * Answers with the rule discovery serves the cache by (`cs3/cacheServe.ts`):
   * a card says Ready only for rows that opening the title will list without
   * asking anyone. The provider list and preferences are read once per batch,
   * not once per card. Before extensions have loaded nobody can say which
   * rows are usable, so no card claims anything.
   */
  public readinessPeeker(): (mediaUrl: string) => { ready: number; expired: boolean } | undefined {
    const enabled = this.plugins.enabledProvidersIfLoaded();
    if (!enabled) return () => undefined;
    const providers = this.scope.resolveProviders(enabled).allowed;
    const indexers = new Set(
      this.scope.resolveIndexers(this.registry.getConfigs().filter((c) => c.enabled).map((c) => c.id)).allowed
    );
    const preferences = this.getPreferences();
    const now = Date.now();
    const permitted = (source: TorrentResult) =>
      (!source.directUrl || (deadlineFromUrl(source.directUrl) ?? Infinity) > now)
      && !hardRejectReason(source, { preferences });
    return (mediaUrl) => {
      if (!mediaUrl || mediaUrl.startsWith('magnet:')) return undefined;
      const fromUrl = parseEpisodeParams(mediaUrl);
      const base = stripQuery(mediaUrl);
      // Both scopes, because a widened run is stored beside the scoped one and a
      // title whose sources were found by widening is just as ready.
      const buckets = (['origin', 'all'] as const).map((scope) =>
        this.cache.peek(this.cacheUrlFor(base, scope), fromUrl.season, fromUrl.episode));
      return cacheReadiness(buckets, this.cacheServeContext(base, providers, indexers, permitted));
    };
  }

  /**
   * Everything the cache holds for a page, fresh and expired, across both scopes.
   *
   * For the library, which saves what was found for its titles: an expired
   * provider link still names the release to re-resolve, so it is worth keeping.
   */
  public peekCachedSources(mediaUrl: string, season?: number, episode?: number): TorrentResult[] {
    if (!mediaUrl || mediaUrl.startsWith('magnet:')) return [];
    const fromUrl = parseEpisodeParams(mediaUrl);
    const base = stripQuery(mediaUrl);
    const seen = new Set<string>();
    const out: TorrentResult[] = [];
    for (const scope of ['origin', 'all'] as const) {
      const hit = this.cache.peek(
        this.cacheUrlFor(base, scope),
        season ?? fromUrl.season,
        episode ?? fromUrl.episode
      );
      for (const source of [...hit.fresh, ...hit.expired]) {
        if (seen.has(source.infoHash)) continue;
        seen.add(source.infoHash);
        out.push(source);
      }
    }
    return out;
  }

  /**
   * Forgets what the cache holds for one title or episode — both scopes —
   * so the next discovery for it resolves afresh.
   *
   * The viewer's "these sources are wrong" from the details page. Scoped by the
   * same key discovery reads (`stripQuery` + season/episode, then `origin` and
   * `#all`), so nothing else in the cache moves. Returns how many went.
   */
  /** Empties the provider detail-page cache (re-creatable; refetched on open). */
  public clearDetailCache(): void {
    this.details.clear();
  }

  public clearCachedSources(request: SourceQuery): number {
    const base = stripQuery(request.mediaUrl);
    if (!base || base.startsWith('magnet:')) return 0;
    const fromUrl = parseEpisodeParams(request.mediaUrl);
    return this.cache.forget(
      [this.cacheUrlFor(base, 'origin'), this.cacheUrlFor(base, 'all')],
      request.season ?? fromUrl.season,
      request.episode ?? fromUrl.episode
    );
  }

  /** Invalidates cached sources for a single provider/indexer on this title/episode. */
  public clearCachedOrigin(request: SourceQuery, origin: string): void {
    const base = stripQuery(request.mediaUrl);
    if (!base || base.startsWith('magnet:') || !origin.trim()) return;
    const fromUrl = parseEpisodeParams(request.mediaUrl);
    this.replaceOriginInCache(
      base,
      origin.trim(),
      [],
      request.season ?? fromUrl.season,
      request.episode ?? fromUrl.episode,
      true
    );
  }

  /**
   * Replaces only one origin's rows inside any cached entry for this title/episode,
   * leaving every other provider's cached sources intact.
   */
  private replaceOriginInCache(
    base: string,
    origin: string,
    fresh: TorrentResult[],
    season?: number,
    episode?: number,
    force = false
  ): void {
    const target = origin.toLowerCase();
    for (const key of [this.cacheUrlFor(base, 'origin'), this.cacheUrlFor(base, 'all')]) {
      const existing = this.cache.peek(key, season, episode);
      if (!existing.hit) continue;
      // An empty answer only clears when the viewer asked for that
      // (`clearCachedOrigin`); a refresh that came back empty or failed must not
      // erase what the provider returned before.
      this.cache.write(key, fresh, season, episode, (s) => originOf(s).toLowerCase() === target, { force });
    }
  }

  /**
   * Hears about every discovery that found something, keyed by page address.
   *
   * The cache key carries the scope as a `#all` suffix; that is an implementation
   * detail of the cache, so it is removed before anyone outside sees it.
   */
  private sourcesFound?: (pageUrl: string, sources: TorrentResult[], season?: number, episode?: number) => void;

  public onSourcesFound(
    listener: (pageUrl: string, sources: TorrentResult[], season?: number, episode?: number) => void
  ): void {
    this.sourcesFound = listener;
  }

  /** Identity of a discovery run, so two callers asking the same thing share one. */
  private sourceKey(request: SourceQuery, autoWiden: boolean): string {
    const fromUrl = parseEpisodeParams(request.mediaUrl);
    return JSON.stringify([
      currentProfileId(), isPrivateSession(), this.scope.get(), request.titleOverride,
      request.continuation, request.excludeHashes,
      stripQuery(request.mediaUrl),
      request.season ?? fromUrl.season ?? '',
      request.episode ?? fromUrl.episode ?? '',
      // The scope is part of the identity, not a detail of it. Without this a
      // scoped run and a widened one share an in-flight slot and a cache entry,
      // so "search everywhere" would be answered by the narrow result that just
      // came back — the button would appear to do nothing.
      request.scope ?? 'origin',
      request.onlyOrigin?.toLowerCase() ?? '',
      // And so is whether an empty answer may widen itself, for the same
      // reason one level down. Work done ahead of time does not escalate;
      // without this it would share a slot with the play that does, and the
      // viewer would be handed the narrow empty answer it settled for.
      autoWiden ? 'widen' : 'narrow',
      // A ranked walk and an exhaustive one answer differently, and so does one that pauses.
      request.exhaustive ? 'exhaustive' : 'ranked',
      request.pauseAfter ?? 0,
    ]);
  }

  /**
   * The cache key for a scope.
   *
   * The widened set is stored beside the scoped one rather than replacing it,
   * so widening once does not silently make every later play widened too.
   */
  private cacheUrlFor(base: string, scope: SourceScope): string {
    return scope === 'all' ? `${base}#all` : base;
  }

  /**
   * What a cached row needs to be served as it is (`cs3/cacheServe.ts`): the
   * providers and indexers in scope now, and the rules a run applies to
   * every row. Shared by discovery and by the card's Ready mark.
   */
  private cacheServeContext(
    base: string,
    providers: readonly string[],
    indexers: ReadonlySet<string>,
    permitted: (source: TorrentResult) => boolean
  ): CacheServeContext {
    const handlesNative = this.natives.handles(base);
    return {
      providers: new Set(providers),
      revision: (name) => this.plugins.providerRevision(name),
      indexers,
      nativeAllowed: (name) =>
        handlesNative && (!this.scope.isActive() || this.scope.get().providers.includes(name ?? '')),
      webPage: looksLikeWebPage(base),
      permitted,
    };
  }

  /** Last background refresh per cache entry; one per entry per 10 minutes. */
  private readonly expiredRefreshAt = new Map<string, number>();

  /**
   * A cache hit that is partly expired is served at once, and the expired
   * provider links are found again behind it (AUDIT-0027). Before, a title
   * whose cache held magnets and provider links reopened hours later with the
   * torrents only, until the whole entry lapsed. The next ask (a Play press,
   * reopening the page) gets the refreshed links; `SourceCache.write` keeps
   * the still-valid sources a refresh does not return.
   */
  private refreshExpired(request: SourceQuery, provider: string, base: string, season?: number, episode?: number): void {
    const refresh = { ...request, onlyOrigin: provider, season, episode };
    const key = this.sourceKey(refresh, false);
    const last = this.expiredRefreshAt.get(key) ?? 0;
    if (Date.now() - last < 10 * 60_000) return;
    this.expiredRefreshAt.set(key, Date.now());
    void this.getSources(refresh, undefined, { bypassCache: true, autoWiden: false })
      .catch((error) => log.warn('expired_refresh_failed', { mediaId: base, error: describeError(error) }));
  }
  /**
   * Asks the providers whose cached links went stale, up to three at a time,
   * and answers as soon as one of them produces a link — the rest carry on
   * and write the cache when they land. Each is bounded, so a provider that
   * never answers cannot hold the viewer up; false means none produced one.
   */
  private refreshStaleFirst(
    request: SourceQuery,
    providers: string[],
    base: string,
    season: number | undefined,
    episode: number | undefined,
    { signal, urgent }: CallScope
  ): Promise<boolean> {
    return refreshUntilFirst(
      providers,
      async (provider) => {
        const refresh = { ...request, onlyOrigin: provider, season, episode };
        this.expiredRefreshAt.set(this.sourceKey(refresh, false), Date.now());
        const bound = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(STALE_REFRESH_TIMEOUT_MS)]);
        const answer = await this.getSources(refresh, undefined, { bypassCache: true, autoWiden: false, signal: bound, urgent });
        return answer.sources.length > 0;
      },
      STALE_REFRESH_CONCURRENCY,
      (provider, error) => log.warn('stale_refresh_failed', { mediaId: base, provider, error: describeError(error) })
    );
  }

  /**
   * Discovery runs currently in flight, so a second caller joins rather than
   * starting an identical scrape.
   *
   * This is what makes background prefetching worth doing instead of harmful —
   * see {@link SharedDiscovery}, which owns the refcounted cancellation.
   */
  private inFlightSources = new SharedDiscovery<SourceResponse, SearchProgress>();
  private readonly extractionSlots = new ProviderSlots(EXTRACTIONS, EXTRACTIONS);
  private readonly extracting = new SharedDiscovery<{ sources: TorrentResult[]; diagnosis?: SourceDiagnosis }, { sources: TorrentResult[]; firstAt: number }>();

  public async getSources(
    request: SourceQuery,
    /** Fires as each indexer answers, so a caller can act on partial results. */
    onProgress?: (progress: SearchProgress) => void,
    options: {
      /** Set by an explicit refresh, which must not be answered from cache. */
      bypassCache?: boolean;
      signal?: AbortSignal;
      /**
       * A viewer is waiting for this title: in the player, or on its open page.
       * Its requests go ahead of the app's other work in every queue.
       */
      urgent?: boolean;
      /**
       * Whether an empty `origin` answer may widen itself. Defaults to true.
       *
       * On by default because every path that reaches here is a viewer waiting
       * for something to play, bar work done ahead of time (the next episode, a
       * library entry). Defaulting it off instead would mean opting each real
       * call site in, and the one that got forgotten would be a dead end nobody
       * could see.
       */
      autoWiden?: boolean;
      /** The title's page is open and Play is not pressed: widen, but only so far. */
      browsing?: boolean;
      /** Links that are no news to the caller: listed before, or failed since. Read while the search runs. */
      ruledOut?: ReadonlyArray<ReadonlySet<string>>;
      /** Set only by {@link escalateToAllSources}; changes the wording, nothing else. */
      escalated?: boolean;
    } = {}
  ): Promise<SourceResponse> {
    // Asking on after the first good source is the default, up to enough links.
    // A number of providers, or all of them, is what the viewer asked for: no pause.
    if (request.continuation === 'more' || (!request.continuation && !request.exhaustive && this.discoveryMode() === 'all')) {
      request = { ...request, exhaustive: true, pauseAfter: request.pauseAfter ?? this.pauseAfter() };
    }
    const autoWiden = options.autoWiden ?? true;
    const bypass = Boolean(options.bypassCache || request.continuation || request.onlyOrigin) || (autoWiden && !this.isOn(REUSE_SOURCES_KEY));
    options.signal?.throwIfAborted();
    // Play joins the search its page started, which then goes on without the page's limits.
    const watched = autoWiden && !options.browsing ? watchKey(request) : undefined;
    if (watched) this.playing.add(watched);
    return this.inFlightSources.run(
      this.sourceKey(request, autoWiden),
      bypass ? 'bypass' : 'cached',
      // A plain caller joins any run. A refresh joins only a run that also
      // bypassed the cache — the point of a refresh is that it must not be
      // served by something that may have answered from cache.
      (existingTag) => !bypass || existingTag === 'bypass',
      (emit, signal) =>
        this.runDiscovery(request, emit, {
          bypassCache: bypass,
          signal: AbortSignal.any([signal, this.discoveryLifetime.signal]),
          autoWiden,
          escalated: options.escalated,
          browsing: options.browsing,
          urgent: options.urgent,
          ruledOut: options.ruledOut,
        }),
      {
        onProgress,
        signal: options.signal,
        // A viewer may come straight back. A refresh of one provider has a limit of its own.
        graceMs: options.urgent && !request.onlyOrigin ? LEAVE_GRACE_MS : 0,
      }
    ).finally(() => { if (watched) this.playing.delete(watched); });
  }

  /** Titles somebody pressed Play on that are still being looked for. */
  private readonly playing = new Set<string>();

  /**
   * True while a discovery for this exact query is already running.
   *
   * Both keys are checked, because whether an empty answer may widen itself is
   * part of a run's identity and the caller asking this does not care which of
   * the two is in flight — only that the same question is already being asked.
   */
  public isDiscovering(request: SourceQuery): boolean {
    return (
      this.inFlightSources.has(this.sourceKey(request, true)) ||
      this.inFlightSources.has(this.sourceKey(request, false))
    );
  }

  /**
   * Wrapped so one record covers the whole discovery, however it ends.
   *
   * A scrape across fifteen providers takes 20-40 seconds and the slowest one
   * decides. When "finding sources" feels broken, the two questions are always
   * how long it took and how many answered — and both are here, on one line,
   * without needing the fifteen per-provider records to be correlated first.
   */
  private async runDiscovery(
    request: SourceQuery,
    onProgress?: (progress: SearchProgress) => void,
    options: CallScope & {
      bypassCache?: boolean;
      autoWiden?: boolean;
      browsing?: boolean;
      escalated?: boolean;
      ruledOut?: ReadonlyArray<ReadonlySet<string>>;
    } = {}
  ): Promise<SourceResponse> {
    const finish = log.begin('discovery', {
      mediaId: request.mediaUrl,
      mediaTitle: request.titleOverride,
      season: request.season,
      episode: request.episode,
      bypassCache: Boolean(options.bypassCache),
      urgent: options.urgent,
    });
    // What has arrived so far, so a run that is cancelled or cut short still
    // leaves its findings behind rather than only a run that finishes.
    let partial: TorrentResult[] = [];
    const episode = request.episode ?? parseEpisodeParams(request.mediaUrl).episode;
    const tracked = (progress: SearchProgress) => {
      if (progress.results?.length) {
        partial = this.byPreference(progress.results, episode);
        progress = { ...progress, results: partial };
      }
      onProgress?.(progress);
    };
    try {
      const response = await this.withHistory(request, await this.discover(request, tracked, options));
      finish({
        status: response.sources.length > 0 ? 'ok' : 'empty',
        sources: response.sources.length,
        filtered: response.filtered?.length ?? 0,
        error: response.emptyReason,
      });
      return response;
    } catch (error) {
      finish({ status: 'threw', error: describeError(error) });
      this.keepPartial(request, partial);
      throw error;
    }
  }

  /**
   * Adds what this machine remembers to an answer: reliability on each row's
   * score, and the rows whose links went stale as `stale`.
   *
   * After `discover` rather than inside it, so every way an answer is made
   * (cache, search, refresh) gets the same treatment, and the cache-write
   * paths inside it never see a stale row. A refresh of one provider
   * (`onlyOrigin`) gets the reliability but no stale list: its caller merges
   * it into a list that already has one. Never a reason to fail the answer.
   */
  private async withHistory(request: SourceQuery, response: SourceResponse): Promise<SourceResponse> {
    try {
      const base = stripQuery(request.mediaUrl);
      if (!base || base.startsWith('magnet:')) return response;
      const fromUrl = parseEpisodeParams(request.mediaUrl);
      const season = request.season ?? fromUrl.season;
      const episode = request.episode ?? fromUrl.episode;
      const buckets = [this.cache.peek(base, season, episode), this.cache.peek(this.cacheUrlFor(base, 'all'), season, episode)];
      const sources = applyReliability(this.byPreference(response.sources, episode), this.reliabilityInput(buckets));
      if (request.onlyOrigin || !buckets.some((bucket) => bucket.expired.length)) return { ...response, sources };
      const enabled = new Set(this.scope.resolveProviders(await this.plugins.listEnabledProviders()).allowed);
      const eligibleIndexers = new Set(
        this.scope.resolveIndexers(this.registry.getConfigs().filter((c) => c.enabled).map((c) => c.id)).allowed
      );
      // A stale row is only worth listing if choosing it can do something:
      // its provider can still be asked for a fresh link.
      const usable = (source: TorrentResult) => {
        if (source.indexerId === 'extension') return Boolean(source.providerName && enabled.has(source.providerName));
        if (source.indexerId.startsWith('native:')) return this.natives.handles(base);
        return eligibleIndexers.has(source.indexerId);
      };
      const stale = staleRowsForPicker(buckets, sources, { usable });
      return stale.length ? { ...response, sources, stale } : { ...response, sources };
    } catch (error) {
      log.warn('source_history_failed', { mediaId: request.mediaUrl, error: describeError(error) });
      return response;
    }
  }

  /**
   * Provider links in the viewer's order of preference; indexers' rows come
   * ranked. A channel's streams keep the order their provider gave them.
   */
  private byPreference(sources: TorrentResult[], episode?: number): TorrentResult[] {
    const live = (source: TorrentResult) =>
      source.indexerId.startsWith('native:') && this.natives.byId(source.indexerId.slice('native:'.length))?.liveKinds;
    const ours = (source: TorrentResult) =>
      source.indexerId === 'extension' || (source.indexerId.startsWith('native:') && !live(source));
    const preferences = this.getPreferences();
    return sources.map((source) => (ours(source) ? applyPreferences([source], preferences, episode)[0] : source));
  }

  /** Writes what an interrupted run had found; never a reason to fail the run. */
  private keepPartial(request: SourceQuery, partial: TorrentResult[]): void {
    if (partial.length === 0 || request.onlyOrigin) return;
    try {
      const base = stripQuery(request.mediaUrl);
      if (!base || base.startsWith('magnet:')) return;
      const fromUrl = parseEpisodeParams(request.mediaUrl);
      this.cache.write(
        this.cacheUrlFor(base, request.scope ?? 'origin'),
        partial,
        request.season ?? fromUrl.season,
        request.episode ?? fromUrl.episode
      );
    } catch {
      // The run already failed for its own reason; that is the one to report.
    }
  }

  private async discover(
    request: SourceQuery,
    onProgress?: (progress: SearchProgress) => void,
    options: CallScope & {
      bypassCache?: boolean;
      autoWiden?: boolean;
      browsing?: boolean;
      escalated?: boolean;
      ruledOut?: ReadonlyArray<ReadonlySet<string>>;
    } = {}
  ): Promise<SourceResponse> {
    const fromUrl = parseEpisodeParams(request.mediaUrl);
    const season = request.season ?? fromUrl.season;
    const episode = request.episode ?? fromUrl.episode;
    const base = stripQuery(request.mediaUrl);
    const requestedScope: SourceScope = request.scope ?? 'origin';
    const lifetime = this.discoveryLifetime;

    // Hash opaque provider handles. They can contain credentials and must never
    // appear in attempt history or diagnostics.
    const identityOf = (page: string, s?: number, e?: number) => createHash('sha256').update(JSON.stringify([page, s, e])).digest('hex');
    const identity = identityOf(base, season, episode);
    const revision = (name: string) => this.plugins.providerRevision(name);
    const { answers, pages } = this.attempts.forDiscovery(identity, revision);
    // A search that was stopped goes on for a moment and saves its answers at its
    // end. Resume pressed before that must not ask those providers again.
    for (const other of this.answering.get(identity) ?? []) {
      for (const [name, answer] of other) if (!answers.has(name)) answers.set(name, answer);
    }
    const preferences = this.getPreferences();
    const rejected = new Set(request.excludeHashes);
    const permitted = (source: TorrentResult) => !rejected.has(source.infoHash)
      && (!source.directUrl || (deadlineFromUrl(source.directUrl) ?? Infinity) > Date.now())
      && !hardRejectReason(source, { preferences });
    let scopeProviders: string[] | undefined;
    const providers = async () => {
      if (!scopeProviders) {
        const enabled = await this.plugins.listEnabledProviders();
        options.signal?.throwIfAborted();
        scopeProviders = this.scope.resolveProviders(enabled).allowed;
      }
      return scopeProviders;
    };
    const indexers = this.registry.getConfigs().filter((c) => c.enabled);
    const indexerScope = this.scope.resolveIndexers(indexers.map((c) => c.id));
    const eligibleIndexers = new Set(indexerScope.allowed);
    const origin = parseExtensionUrl(base)?.provider;
    /**
     * The provider the viewer opened this title from: a search row, a bookmark,
     * a revisit (issue #80). It gets the first attempt, ahead of whatever played
     * last or answered before; cached and remembered sources are fallbacks.
     * Only a provider the viewer still has enabled and in scope counts.
     */
    const selectedProvider = origin && !request.onlyOrigin && (await providers()).includes(origin) ? origin : undefined;
    /** What the cache has of a list that was cut short, for when asking for the rest gives nothing. */
    let cutShort: (() => SourceResponse) | undefined;
    if (!options.bypassCache) {
      const peekBuckets = () => {
        const narrow = this.cache.peek(base, season, episode);
        const broad = this.cache.peek(this.cacheUrlFor(base, 'all'), season, episode);
        return { narrow, broad, buckets: requestedScope === 'all' ? [broad, narrow] : [narrow, broad] };
      };
      let { narrow, broad, buckets } = peekBuckets();
      const standalone = this.natives.handles(base) || looksLikeWebPage(base);
      const lastPlayed = buckets
        .map((bucket) => bucket.lastPlayed)
        .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
        .sort((x, y) => y.at - x.at)[0];

      // Links that have gone stale name providers that already answered for this
      // title. Ask those, the last one that played first, before any search
      // across the other providers: a refresh of one provider is one request,
      // a global search is hundreds.
      const staleProviders = async (): Promise<string[]> => {
        const enabled = new Set(await providers());
        const names = new Set<string>();
        for (const bucket of buckets) {
          for (const source of bucket.expired) {
            if (source.indexerId === 'extension' && source.providerName && enabled.has(source.providerName)) {
              names.add(source.providerName);
            }
          }
          // A provider that was updated since can no longer read its old handles.
          for (const source of bucket.fresh) {
            const name = source.providerName;
            if (source.indexerId === 'extension' && name && enabled.has(name) && source.providerRevision !== revision(name)) {
              names.add(name);
            }
          }
        }
        return orderStaleProviders([...names], lastPlayed?.provider, selectedProvider);
      };

      if (!buckets.some((bucket) => bucket.fresh.length) && buckets.some((bucket) => bucket.expired.length) && !standalone) {
        const stale = await staleProviders();
        options.signal?.throwIfAborted();
        if (stale.length) {
          onProgress?.({ results: [], settled: 0, totalRelevant: stale.length, lastIndexerName: `Refreshing ${stale[0]}`, done: false });
          if (await this.refreshStaleFirst(request, stale, base, season, episode, options)) {
            ({ narrow, broad, buckets } = peekBuckets());
          }
        }
      }

      const cached = buckets.flatMap((bucket) => bucket.fresh);
      if (cached.length) {
        const eligible = standalone && !cached.some((s) => s.indexerId === 'extension') ? [] : await providers();
        const names = new Set(eligible);
        // The same rule the card's Ready mark uses (`cs3/cacheServe.ts`), so a
        // title marked Ready opens on these rows rather than on a search.
        const sources = servableRows(buckets, this.cacheServeContext(base, eligible, eligibleIndexers, permitted));
        const seen = new Set(sources.map((source) => source.infoHash));
        const fromSelected = (source: TorrentResult) =>
          source.indexerId === 'extension' && source.providerName === selectedProvider;
        /*
         * Cached sources from other providers do not stand in for the one the
         * viewer opened. When none of the cache is that provider's and it has
         * not already said it has nothing, it is asked first; if it fails, the
         * widening reads this same cache as its fallback.
         */
        const prior = selectedProvider ? answers.get(selectedProvider) : undefined;
        const askSelectedFirst = Boolean(selectedProvider) && requestedScope === 'origin' &&
          !sources.some(fromSelected) && (!prior || prior.outcome === 'sources');
        // Its page was left, or the player closed, while it was still answering:
        // what it gave by then is saved, but its answer never came to an end.
        const unfinished = Boolean(selectedProvider) && requestedScope === 'origin' && !prior && sources.some(fromSelected);
        // The selected provider's own sources lead. Then evidence outranks
        // discovery order: what played last, then whatever has played before,
        // then the rest as they were ordered.
        const proven = (source: TorrentResult) =>
          source.infoHash === lastPlayed?.hash
            ? 2
            : buckets.some((bucket) => bucket.lifecycle?.[source.infoHash] === 'previously-played') ? 1 : 0;
        const lead = (source: TorrentResult) => (fromSelected(source) ? 3 : 0) + proven(source);
        // Reliability first, so the order the session auto-starts from (this
        // progress event) is the same one the final answer carries.
        const judged = applyReliability(sources, this.reliabilityInput(buckets))
          .map((source) => (proven(source) > 0 ? { ...source, lifecycle: 'previously-played' as const } : source));
        sources.splice(0, sources.length, ...judged);
        sources.sort((a, b) => lead(b) - lead(a));
        if (sources.length && (askSelectedFirst || unfinished)) {
          // The rows are listed now and the opened provider is asked behind
          // them: a source list that opens empty and spinning while usable
          // links sit in the cache is what made a Ready title look like it was
          // searching from scratch. Another provider's rows are provisional, so
          // nothing starts from them before the opened one has had its turn (#80).
          onProgress?.({
            results: sources,
            settled: 0,
            totalRelevant: 1,
            lastIndexerName: `Asking ${selectedProvider}`,
            done: false,
            provisional: askSelectedFirst,
            firstAt: 0,
          });
        }
        if (sources.length && !askSelectedFirst) {
          const hasBroad = broad.fresh.some((s) => seen.has(s.infoHash));
          const coverage = providerCoverage(eligible, answers);
          const fromCache = (): SourceResponse => {
            onProgress?.({ results: sources, settled: 1, totalRelevant: 1, lastIndexerName: 'Cached sources', done: true });
            return {
              sources, filtered: [], indexerOutcomes: [],
              query: { title: request.titleOverride ?? '', season, episode },
              scopeUsed: hasBroad ? 'all' : requestedScope,
              fromCache: true,
              widenedAutomatically: hasBroad && requestedScope === 'origin' && !narrow.fresh.some((s) => seen.has(s.infoHash)),
              canWiden: !standalone && (coverage.remaining > 0 || (!hasBroad && eligibleIndexers.size > 0)),
              walk: {
                ...coverage, asked: 0,
                stoppedBy: !coverage.remaining ? 'finished'
                  : request.pauseAfter && sources.filter((source) => source.directUrl).length >= request.pauseAfter ? 'enough' : 'verified',
              },
            };
          };
          // Refresh the rest in the background; the last provider that played
          // goes first. The next ask gets the new links.
          for (const name of (await staleProviders()).slice(0, 4)) {
            if (names.has(name)) this.refreshExpired(request, name, base, season, episode);
          }
          if (!unfinished) return fromCache();
          cutShort = fromCache;
        }
      }
    }
    // A magnet needs no search at all — it *is* the source.
    if (base.startsWith('magnet:')) {
      const infoHash = infoHashFromMagnet(base) ?? '';
      const title = new URL(base).searchParams.get('dn') || 'Magnet link';
      const sources: TorrentResult[] = [
        {
          infoHash,
          title,
          magnet: base,
          sizeBytes: 0,
          seeders: 0,
          leechers: 0,
          indexerId: 'magnet',
          indexerName: 'Direct magnet',
          parsed: parseReleaseName(title),
          score: 0,
          scoreReasons: ['Supplied directly by the user'],
        },
      ];
      // A magnet is already the answer, so the one progress event a caller gets
      // is the terminal one — otherwise a session waiting on `done` would hang.
      onProgress?.({
        results: sources,
        settled: 0,
        totalRelevant: 0,
        lastIndexerName: 'Direct magnet',
        done: true,
      });
      return {
        sources,
        filtered: [],
        indexerOutcomes: [],
        query: { title, season, episode },
        // A magnet is the source. There is no wider search to offer.
        scopeUsed: 'origin',
        canWiden: false,
      };
    }

    /**
     * A built-in provider knows its own links, exactly as an extension does.
     *
     * Checked before the `cs3ext://` branch and before any indexer work for the
     * same reason that branch exists: this address came *from* a provider, so
     * asking a torrent index for the title it already resolved is slower and
     * worse than reading the answer it handed over.
     *
     * Unlike the extension branch this does **not** escalate to a full fan-out
     * when it comes back empty. `shouldEscalateScope` exists because a provider
     * that has never heard of a title is a saving on an answer nobody can play;
     * here the address *names* an item in that provider's own catalogue, so an
     * empty answer means the item has no playable file — which a fan-out across
     * two hundred third-party sites cannot fix, and would misreport as the
     * title being unavailable rather than that item being unplayable.
     */
    const nativeAddress = parseNativeAddress(base);
    if (nativeAddress && (!this.natives.handles(base) || (this.scope.isActive() &&
      !this.scope.get().providers.includes(this.natives.byId(nativeAddress.providerId)?.name ?? '')))) {
      return {
        sources: [], filtered: [], indexerOutcomes: [], query: { title: request.titleOverride ?? '', season, episode },
        scopeUsed: 'origin', canWiden: false, emptyReason: 'This provider is disabled or outside the selected scope.',
      };
    }
    if (nativeAddress) {
      const { sources, diagnosis } = await this.nativeSources(base);
      options.signal?.throwIfAborted();
      onProgress?.({
        results: sources,
        settled: 1,
        totalRelevant: 1,
        lastIndexerName: 'Built-in provider',
        done: true,
      });
      if (sources.length > 0) this.cache.write(base, sources, season, episode);
      return {
        sources,
        filtered: [],
        indexerOutcomes: [],
        emptyReason: sources.length === 0 ? diagnosis?.summary : undefined,
        diagnosis: sources.length === 0 ? diagnosis : undefined,
        query: { title: request.titleOverride ?? '', season, episode },
        scopeUsed: 'origin',
        canWiden: false,
      };
    }

    const onlyOrigin = request.onlyOrigin?.trim() || undefined;
    const originNorm = onlyOrigin?.toLowerCase();

    // An extension provider already knows its own links; there is nothing to
    // search for. Asking indexers for a title the provider serves directly
    // would be slower and worse than what the provider just handed us.
    if (
      origin && (await providers()).includes(origin) &&
      (onlyOrigin
        ? origin.toLowerCase() === originNorm
        : requestedScope === 'origin')
    ) {
      // Season and episode are forwarded because the URL may address the show
      // rather than the episode — the detail view hands over an episode handle,
      // but a quick-play straight from a search row does not.
      const prior = answers.get(origin);
      const skip = !options.bypassCache && prior && prior.outcome !== 'sources';
      const asking = (results: TorrentResult[], more: Partial<SearchProgress>) => onProgress?.({
        results, settled: 0, totalRelevant: 1, lastIndexerName: `Asking ${origin}`, done: false, ...more,
      });
      if (!skip) asking([], { provisional: true });
      /**
       * The provider that produced this row has nothing, so the narrow answer
       * is worth zero and the app asks everybody else rather than reporting a
       * dead end with a button under it. See {@link shouldEscalateScope}.
       *
       * `hasTitle` is a real check rather than `true`: the fan-out needs a
       * title, and it gets one from `titleOverride` or from opening the address
       * as a page. A **links handle** is neither — it is a blob the provider
       * built for its own `loadLinks` — so escalating one with no title
       * supplied would fan out to nothing and replace a specific message with a
       * vague one.
       */
      const othersIfEmpty = !onlyOrigin && shouldEscalateScope({
        scopeUsed: 'origin',
        sourceCount: 0,
        canWiden: true,
        allowed: Boolean(options.autoWiden) && this.isOn(SOURCE_FALLBACK_KEY),
        hasTitle:
          Boolean(request.titleOverride) ||
          !looksLikeLinksHandle(parseExtensionUrl(base)?.target ?? ''),
      });
      const askOthers = (found: TorrentResult[], why?: SourceDiagnosis) => this.escalateToAllSources(
        request, onProgress, options,
        () => this.answerFromExtension(base, found, why, season, episode, request.titleOverride, onProgress),
        why
      );
      let silence: NodeJS.Timeout | undefined;
      const own = skip
        ? { sources: [], diagnosis: undefined }
        : this.extensionSources(base, season, episode, options, (found, firstAt) => {
          const results = found.filter(permitted);
          if (!results.length) return;
          clearTimeout(silence);
          asking(results, { firstAt });
        });
      // Nobody waits for a site whose links are mostly something else.
      const silent = othersIfEmpty && !skip && !cutShort
        ? [this.oftenWrong(origin) ? null : new Promise<null>((resolve) => { silence = setTimeout(resolve, SILENT_MS, null); })]
        : [];
      const answer = await Promise.race([own, ...silent]).finally(() => clearTimeout(silence));
      options.signal?.throwIfAborted();
      // Silent: the others are asked too, and its own answer still counts. The
      // wider search asks it as well, which joins the request that is running.
      if (!answer) return askOthers([]);
      const { sources: raw, diagnosis } = answer;
      const sources = raw.filter(permitted);
      if (!sources.length && cutShort) return cutShort();
      if (!skip && !['runtime-down', 'runtime-unavailable', 'cancelled'].includes(diagnosis?.kind ?? '')) {
        this.attempts.record([{
          work: canonicalKey(request.titleOverride ?? '', undefined), identity, provider: origin,
          revision: revision(origin), page: reusablePage(origin, base), matched: true,
          outcome: raw.length ? 'sources' : diagnosis && diagnosis.kind !== 'no-links' ? 'error' : 'no-sources',
        }]);
      }

      if (onlyOrigin) {
        this.replaceOriginInCache(base, onlyOrigin, sources, season, episode);
        onProgress?.({
          results: sources,
          settled: 1,
          totalRelevant: 1,
          lastIndexerName: onlyOrigin,
          done: true,
        });
        return {
          sources,
          filtered: [],
          indexerOutcomes: [],
          emptyReason:
            sources.length === 0
              ? (diagnosis?.summary ?? `${onlyOrigin} returned no playable links for this item.`)
              : undefined,
          diagnosis: sources.length === 0 ? diagnosis : undefined,
          query: { title: request.titleOverride ?? '', season, episode },
          scopeUsed: requestedScope,
          canWiden: requestedScope === 'origin',
        };
      }

      if (othersIfEmpty && !sources.length) return askOthers(sources, diagnosis);

      return this.answerFromExtension(
        base,
        sources,
        diagnosis,
        season,
        episode,
        request.titleOverride,
        onProgress
      );
    }

    /**
     * A web page the rest of the app has no route for, handed to yt-dlp.
     *
     * Before this, an `http(s)` address that was not a provider handle fell
     * through to `load()` — which asks the metadata catalogues about a URL,
     * finds nothing, and ends at "Could not determine a title to search for."
     * That was the whole user-visible behaviour of a lane with ~1,800
     * extractors sitting inside the installed app.
     *
     * It runs before the catalogue search rather than after it because the two
     * answer different questions: the catalogues would search *for a title* the
     * page never named, and any result they returned would be a different file
     * from the one the viewer pasted a link to.
     *
     * A failure here is reported, not swallowed. yt-dlp says "Unsupported URL",
     * "Video unavailable" or names a geo-block, and those are the three
     * different actions a viewer could take.
     *
     * Scoped to `origin` for the same reason the `cs3ext://` branch above is,
     * and it is not decoration. A page that resolves to nothing falls through
     * to the catalogue path, which escalates — and an escalation re-enters here
     * with the same address. Ungated, that spawns yt-dlp a second time on the
     * page it just failed on and pays its whole timeout again before the
     * fan-out this widening exists to run has started. A manual "Find more
     * sources" arrives the same way and would do the same thing.
     */
    if (looksLikeWebPage(base) && requestedScope === 'origin') {
      const resolution = await this.ytdlp.resolve(base, { signal: options.signal });
      options.signal?.throwIfAborted();
      const sources = resolution.ok ? mapYtDlpInfo(resolution.info, base) : [];

      /**
       * A page yt-dlp cannot read is not the end of the road when a title is
       * already known.
       *
       * A history row records `task.link.url` as its media URL, so re-opening
       * one lands here with an expired CDN address *and* the title it was saved
       * under. Answering with yt-dlp's "Video unavailable" there would replace a
       * search that can still find the film with a sentence about a dead link.
       */
      const searchInstead = sources.length === 0 && Boolean(request.titleOverride);

      if (!searchInstead) {
        onProgress?.({
          results: sources,
          settled: 1,
          totalRelevant: 1,
          lastIndexerName: 'yt-dlp',
          done: true,
        });
        if (sources.length > 0) this.cache.write(base, sources, season, episode);
        return {
          sources,
          filtered: [],
          indexerOutcomes: [],
          emptyReason:
            sources.length > 0
              ? undefined
              : resolution.ok
                ? 'yt-dlp read that page and found no playable video on it.'
                : resolution.error,
          query: { title: request.titleOverride ?? '', season, episode },
          // There is no wider search to offer: the viewer asked for this page,
          // and asking thirty providers about a URL they have never seen
          // returns nothing, slowly.
          scopeUsed: 'origin',
          canWiden: false,
        };
      }

      log.info('ytdlp_fallthrough', {
        error: resolution.ok ? 'no playable formats' : resolution.error,
      });
    }

    /**
     * The detail is enrichment when the title is already known, and a widened
     * run reached by escalation is addressed by whatever the viewer was on —
     * routinely a provider's **links handle**, which `loadMedia` refuses by
     * design (it is a blob the provider built for its own `loadLinks`, not a
     * page anything can open). Letting that throw here would turn "the provider
     * had nothing, so we looked everywhere" into an error message naming a call
     * that should never have been made, which is the exact failure
     * `looksLikeLinksHandle` exists to prevent one layer down.
     *
     * Rethrown when there is no title, because then it is not enrichment — the
     * fan-out has nothing to search for and the reason matters.
     */
    let detail: MetadataDetail | null = null;
    const show = this.showOf(base);
    try {
      if (!origin || (await providers()).includes(origin)) {
        const page = this.load(show);
        // The site that just had nothing is often the one that is down. Its page
        // only helps the search along, so the others do not wait for it.
        detail = options.escalated && request.titleOverride
          ? await Promise.race([page, new Promise<null>((resolve) => setTimeout(resolve, ESCALATED_PAGE_MS, null))])
          : await page;
      }
    } catch (error) {
      if (!request.titleOverride) throw error;
    }
    options.signal?.throwIfAborted();
    const title = request.titleOverride ?? detail?.name;

    if (!title) {
      onProgress?.({
        results: [],
        settled: 0,
        totalRelevant: 0,
        lastIndexerName: '',
        done: true,
      });
      return {
        sources: [],
        filtered: [],
        indexerOutcomes: [],
        emptyReason: 'Could not determine a title to search for.',
        query: { title: '', season, episode },
        scopeUsed: requestedScope,
        canWiden: false,
      };
    }

    const isAnime = detail?.type === TvType.Anime || detail?.type === TvType.AnimeMovie;

    // Asking beyond the originating provider means asking for the work, not for
    // this provider's file name. See `searchTitleFor`.
    const wanted =
      requestedScope === 'all'
        ? await this.searchTitleFor(title, detail)
        : { title, year: detail?.year, imdbId: detail?.imdbId };

    const indexerQuery: IndexerQuery = {
      // Including the year for movies sharply reduces wrong-title matches.
      query: wanted.year && episode === undefined ? `${wanted.title} ${wanted.year}` : wanted.title,
      type: detail?.type,
      season,
      episode,
      year: wanted.year,
      imdbId: wanted.imdbId,
      limit: 100,
    };

    /**
     * Extension providers and torrent indexers answer the same question, so
     * they are asked at the same time and report into the same list.
     *
     * This is what stops the extension ecosystem from being a parallel app the
     * viewer has to opt into by clicking the right search row: a title reached
     * through the catalogue now draws on every installed provider that also
     * carries it. Provider links matter disproportionately for time-to-first-
     * frame — a direct HTTP stream starts in a second where a swarm needs to
     * find peers first — so they are streamed into progress as they land rather
     * than appended once the indexers finish.
     */
    const eligible = (await providers()).filter((name) => !originNorm || name.toLowerCase() === originNorm);
    const allowed = new Set(eligible);
    const routes = new Map<string, string>();
    for (const url of [base, ...(this.alternateRoutes.get(show) ?? [])]) {
      const name = parseExtensionUrl(url)?.provider;
      if (name && allowed.has(name) && !routes.has(name)) routes.set(name, url);
    }
    // The other providers the search screen showed this work from come next, in
    // the screen's order. Only when the title was opened from a provider row:
    // a catalogue title already carries its merged rows as alternates.
    const siblingRows = routes.size ? this.searchSiblings.get(show) : undefined;
    if (siblingRows) {
      const wantedWork = { title: wanted.title, year: isAnime ? undefined : wanted.year, type: detail?.type, imdbId: wanted.imdbId, season };
      for (const url of siblingRoutes(siblingRows, show, wantedWork)) {
        const name = parseExtensionUrl(url)?.provider;
        if (name && allowed.has(name) && !routes.has(name)) routes.set(name, url);
      }
    }
    const plan = planSourceScope({
      requested: onlyOrigin ? 'all' : requestedScope,
      routes: [...routes.values()],
      hasTitle: true,
      providersNarrowedToNothing: !eligible.length,
      indexersExcluded: !eligibleIndexers.size,
    });
    const scopeUsed = onlyOrigin ? requestedScope : plan.scopeUsed;
    const prefetch = !options.autoWiden && !options.bypassCache && requestedScope === 'origin';
    const broad = plan.scopeUsed === 'all' && !prefetch;
    // A continuation is for unasked providers. Repeat indexers only on a
    // refresh or the first step out of an origin-only answer.
    // No torrent is a channel that is on now.
    const askIndexers = broad && plan.askIndexers && detail?.type !== TvType.Live && (!request.continuation ||
      (request.continuation !== 'retry' && [...answers.keys()].every((name) => routes.has(name))));
    const allowedIndexers = new Set(indexers.filter((c) => eligibleIndexers.has(c.id) &&
      (!originNorm || c.name.toLowerCase() === originNorm || c.id.toLowerCase() === originNorm)
    ).map((c) => c.id));
    if (broad) {
      for (const [name, page] of pages) {
        if (allowed.has(name) && !routes.has(name)) routes.set(name, page);
      }
    }

    const work = {
      title: wanted.title, year: isAnime ? undefined : wanted.year,
      type: detail?.type, imdbId: wanted.imdbId, season,
    };
    const workKey = canonicalKey(wanted.title, wanted.year);
    const played = this.playedProviders?.(wanted.title, wanted.year) ?? [];
    const ranked = this.plugins.rankForSearch(broad ? eligible : [...routes.keys()], work.type);
    // Break close ranking ties in favour of providers declaring the requested
    // category. Unsupported or absent declarations are common, never a veto.
    // Only when scores order the search: the default is the configured order,
    // left as the viewer set it (issue #80).
    if (work.type && this.plugins.isSearchOrderScored()) {
      const typed = new Set(this.plugins.getProviders().filter((p) => p.supportedTypes.includes(work.type!)).map((p) => p.name));
      for (let i = 0; i < ranked.length; i += 5) {
        const group = ranked.slice(i, i + 5).sort((a, b) => Number(typed.has(b)) - Number(typed.has(a)));
        ranked.splice(i, group.length, ...group);
      }
    }
    const selection = planSourceDiscovery({
      ranked, played, routes, answers, selected: selectedProvider,
      continuation: options.escalated ? (request.exhaustive ? 'all' : 'auto') : request.continuation,
      exhaustive: request.exhaustive, refresh: options.bypassCache && !options.escalated,
      concurrency: this.plugins.searchConcurrency(),
    });
    const fromExtensions: TorrentResult[] = [];
    const refusedHits: SourceResponse['filtered'] = [];
    const answered: Array<Omit<ProviderAttempt, 'at'>> = [];
    const hashes = new Set<string>();
    let satisfactory = false;
    const target = request.pauseAfter ?? 0;
    const links: FoundLink[] = [];
    const counted = () => countLinks(links, options.ruledOut);
    let finishing: number | undefined;
    let most = Infinity;
    let full = false;
    // Ends the walk's own requests: the caller leaving, or the last ones taking too long after a pause.
    const letGo = new AbortController();
    const walkSignal = options.signal ? AbortSignal.any([options.signal, letGo.signal]) : letGo.signal;
    let extensionsSettled = 0;
    let latestIndexerProgress: SearchProgress | undefined;
    let lastPush = -Infinity;
    // An open page is not yet a wish to watch: a few places at a time, a limited
    // number, and no further than the first good source. Play lifts all of it.
    const browsing = () => Boolean(options.browsing) && !this.playing.has(watchKey(request));
    const limit = () => (browsing() ? Math.min(selection.limit, PAGE_PROVIDERS) : selection.limit);
    const report = (changed = false) => {
      if (!onProgress || options.signal?.aborted) return;
      const now = Date.now();
      if (!changed && now - lastPush < 100) return;
      lastPush = now;
      const progress = latestIndexerProgress;
      onProgress({
        results: [...fromExtensions, ...(progress?.results ?? [])],
        settled: (progress?.settled ?? 0) + extensionsSettled,
        totalRelevant: (progress?.totalRelevant ?? (askIndexers ? allowedIndexers.size : 0)) +
          (finishing === undefined ? Math.min(limit(), selection.names.length) : finishing),
        lastIndexerName: progress?.lastIndexerName ?? 'Extension provider',
        done: false,
        coverage: providerCoverage(eligible, answers),
        goal: target > 0 && !browsing()
          ? { found: counted().links, target, finishing: finishing === undefined ? undefined : finishing - extensionsSettled }
          : undefined,
      });
    };

    // Each provider's own links, kept under that provider's page, so opening
    // its row later shows them at once instead of searching again (dpn, Dec 18).
    // An episode is kept under its own address too: that is what its page asks for.
    const refresh = onlyOrigin || request.continuation === 'retry' || (options.bypassCache && !request.continuation);
    const ownPages: Array<EpisodeAddress & { links: TorrentResult[] }> = [];
    // Known pages and search hits share extraction, filtering and accounting.
    // A link is only a candidate. Only actual media progress earns playback credit.
    const collect = async (name: string, hits: SearchResponse[], error?: string) => {
      if (walkSignal.aborted) return;
      const route = routes.get(name);
      const candidates: Array<{ url: string; matched: boolean; unsure?: boolean }> = [];
      let wrong: string | undefined;
      if (route) candidates.push({ url: route, matched: true });
      for (const hit of hits) {
        if (!hit.url || parseExtensionUrl(hit.url)?.provider !== name) continue;
        const verdict = judgeProviderHit(work, hit);
        if (verdict.kind === 'mismatch') {
          wrong ??= hit.name;
          if (refusedHits.length < 50) refusedHits.push({ title: hit.name, reason: name + ': ' + verdict.reason, seeders: 0 });
        } else {
          candidates.push({
            url: hit.url,
            matched: verdict.kind === 'match',
            unsure: verdict.kind !== 'match' || verdict.weak,
          });
          if (candidates.length === 2) break;
        }
      }
      let page: string | undefined;
      let produced = false;
      let failure = error ? classifyFailure(error) : undefined;
      const own: typeof ownPages = [];
      // The one that fills the list is still an answer; whoever comes after it is asked again on Resume.
      let filled = false;
      const over = () => walkSignal.aborted || (full && !filled);
      for (const candidate of candidates) {
        if (over()) return;
        const take = (found: TorrentResult[], whole = false) => {
          if (over()) return;
          const before = hashes.size;
          for (const source of found) {
            if (!permitted(source) || hashes.has(source.infoHash)) continue;
            hashes.add(source.infoHash);
            fromExtensions.push(candidate.unsure ? { ...source, uncertainMatch: true } : source);
            const languages = source.parsed.languages;
            const languageFits = !preferences.preferredLanguages.length || !languages.length || source.parsed.isMultiAudio ||
              languages.some((lang) => preferences.preferredLanguages.includes(lang));
            const fits = candidate.matched && languageFits && !this.oftenWrong(name);
            if (fits) satisfactory = true;
            links.push({
              hash: source.infoHash, torrent: !source.directUrl, fits,
              sharp: resolutionOf(source) >= preferences.preferredResolution,
            });
          }
          if (!full && counted().links >= most) full = filled = true;
          if (before !== hashes.size) report(whole || before === 0);
        };
        const elsewhere = candidate.matched && candidate.url !== base;
        // The page, and the episode's own address on it when that is known.
        const places = (): EpisodeAddress[] => {
          const listed = this.listedEpisode(candidate.url, season, episode);
          return [{ url: candidate.url, season, episode }, ...(listed ? [listed] : [])];
        };
        if (elsewhere && !refresh) {
          const known = places();
          const kept = known.flatMap((at) => this.cache.peek(at.url, at.season, at.episode).fresh)
            .filter((source) => source.providerName === name && source.providerRevision === revision(name) && permitted(source));
          if (kept.length) {
            take(kept, true);
            produced = true;
            page ??= reusablePage(name, candidate.url);
            continue;
          }
          if (known.some((at) => this.attempts.forDiscovery(identityOf(at.url, at.season, at.episode), revision)
            .answers.get(name)?.outcome === 'no-sources')) continue;
        }
        try {
          const res = await this.extensionSources(candidate.url, season, episode, { signal: walkSignal, urgent: options.urgent }, (found) => take(found));
          if (over()) return;
          if (candidate.matched && (res.sources.length || !page)) page = reusablePage(name, candidate.url);
          const kind = res.diagnosis?.kind;
          if (kind && kind !== 'no-links' && kind !== 'links-unusable' && kind !== 'filtered-out') failure = kind;
          take(res.sources, true);
          produced ||= res.sources.length > 0;
          if (elsewhere && (res.sources.length || !kind || kind === 'no-links')) {
            const links = res.sources.filter(permitted);
            own.push(...places().map((at) => ({ ...at, links })));
          }
        } catch (cause) {
          if (over()) return;
          failure = classifyFailure(describeError(cause));
        }
      }
      ++extensionsSettled;
      if (!produced && failure && (failure === 'runtime-down' || failure === 'runtime-unavailable' ||
        failure === 'provider-missing' || failure === 'cancelled' || localOutage.excuses(name, failure))) return report();
      const mismatch = !candidates.length && wrong;
      const answer: Omit<ProviderAttempt, 'at'> = {
        provider: name, work: workKey, identity, revision: revision(name), page,
        matched: candidates.some((c) => c.matched),
        outcome: produced ? 'sources' : failure ? 'error' : mismatch ? 'wrong-match' : 'no-sources',
        detail: mismatch ? 'Answered with “' + wrong + '”' : failure,
      };
      answered.push(answer);
      // The same whole answer, for when that provider's own page is opened.
      ownPages.push(...own);
      for (const { url, season, episode, links } of own) {
        answered.push({ ...answer, identity: identityOf(url, season, episode), outcome: links.length ? 'sources' : 'no-sources', detail: undefined });
      }
      answers.set(name, { ...answer, at: Date.now() });
      report();
    };

    report(true);
    const lanes = () => this.plugins.searchConcurrency();
    const askOne = async (name: string) => {
      const hits = routes.has(name) ? [] : refresh ? undefined : this.searches.cachedProviderResult(wanted.title, name);
      if (hits) return collect(name, hits);
      await this.plugins.searchEach(wanted.title, [name], async (result) => {
        if (!result.cooling) await collect(result.provider, result.results, result.error);
      }, walkSignal, { ranked: true, ignoreCooldown: Boolean(onlyOrigin || request.continuation === 'retry'), urgent: options.urgent });
    };
    // Resolves for whoever is still silent when the walk lets go of them.
    const released = new Promise<void>((resolve) => letGo.signal.addEventListener('abort', () => resolve(), { once: true }));
    let finishTimer: NodeJS.Timeout | undefined;
    const answering = this.answering.get(identity) ?? new Set();
    this.answering.set(identity, answering.add(answers));
    const [outcome, walked] = await Promise.all([
      this.registry.search(
        indexerQuery,
        { expectedTitle: wanted.title, expectedYear: work.year, season, episode, runtimeMinutes: detail?.runtimeMinutes },
        (progress) => {
          const changed = progress.results.length !== (latestIndexerProgress?.results.length ?? 0);
          latestIndexerProgress = progress;
          report(changed);
        },
        (id) => askIndexers && allowedIndexers.has(id),
        options.signal
      ),
      walkDiscovery({
        names: selection.names,
        first: selection.first,
        // Read again before every request: Play may be pressed meanwhile.
        get lanes() { return browsing() ? Math.min(selection.first, lanes()) : lanes(); },
        get maximum() { return limit(); },
        get budgetMs() { return selection.automatic || browsing() ? WALK_BUDGET_MS : Infinity; },
        enough: () => ((selection.automatic || browsing()) && satisfactory) ||
          (enoughLinks(counted(), target) ? 'enough' : false),
        onStop: (stoppedBy, still) => {
          if (stoppedBy !== 'enough') return;
          finishing = extensionsSettled + still;
          most = Math.max(counted().links, target * MOST_AFTER_PAUSE);
          finishTimer = setTimeout(() => letGo.abort(), FINISH_MS);
          report(true);
        },
        now: Date.now,
        signal: options.signal,
        ask: (name) => {
          const asked = askOne(name).then(() => { if (full) letGo.abort(); });
          // Whoever was let go may still fail; nobody is listening.
          asked.catch(() => {});
          return Promise.race([asked, released]);
        },
      }).finally(() => clearTimeout(finishTimer)),
    ]).finally(() => {
      answering.delete(answers);
      if (!answering.size) this.answering.delete(identity);
    });
    // Keep completed answers on cancellation. An interrupted provider has no
    // entry and is still eligible next time. Never write across privacy changes.
    lifetime.signal.throwIfAborted();
    this.attempts.record(answered);
    for (const own of ownPages) if (own.links.length) this.cache.write(own.url, own.links, own.season, own.episode);
    const coverage = providerCoverage(eligible, answers);
    const walk = { stoppedBy: walked.stoppedBy, asked: extensionsSettled, ...coverage };
    log.info('discovery_walk', walk);
    /**
     * One row per source, even when two paths found the same one.
     *
     * `infoHash` is the identity for both halves — a real infohash for a
     * torrent, a hash of the URL for a provider link — so a provider reached
     * both through a route and through the widened search collapses here rather
     * than appearing twice in the list.
     */
    const seen = new Set<string>();
    const deduped = [...fromExtensions, ...outcome.results].filter((source) => {
      if (seen.has(source.infoHash) || rejected.has(source.infoHash)) return false;
      seen.add(source.infoHash);
      return true;
    });

    const response: SourceResponse = {
      sources: deduped,
      filtered: [
        ...refusedHits,
        ...outcome.rejected.map((r) => ({
          title: r.result.title,
          reason: r.reason,
          seeders: r.result.seeders,
        })),
      ].slice(0, 50),
      indexerOutcomes: outcome.indexerOutcomes,
      query: { title: wanted.title, season, episode, imdbId: wanted.imdbId },
      scopeUsed,
      canWiden: coverage.remaining > 0 || (!broad && eligibleIndexers.size > 0),
      walk,
    };

    if (onlyOrigin) {
      this.replaceOriginInCache(base, onlyOrigin, response.sources, season, episode);
    } else if (response.sources.length === 0) {
      // A merged catalogue row whose originating providers had nothing. Same
      // argument as the `cs3ext://` path above: the saving is on an answer that
      // cannot be played.
      if (
        shouldEscalateScope({
          scopeUsed,
          sourceCount: 0,
          canWiden: plan.canWiden,
          allowed: Boolean(options.autoWiden) && this.isOn(SOURCE_FALLBACK_KEY),
          hasTitle: Boolean(title),
        })
      ) {
        return this.escalateToAllSources(request, onProgress, options, () => ({
          ...response,
          emptyReason: this.explainEmptyResult(outcome, routes.size, scopeUsed),
        }));
      }
      response.emptyReason = coverage.remaining
        ? `No usable sources found so far. ${coverage.remaining} more providers available.`
        : coverage.total
          ? [...answers.values()].some((a) => a.matched)
            ? 'Matching titles found, but no usable sources from the providers checked.'
            : 'No usable sources found across the selected providers.'
          : this.explainEmptyResult(outcome, routes.size, scopeUsed, Boolean(options.escalated));
    } else {
      this.cache.write(this.cacheUrlFor(base, scopeUsed), response.sources, season, episode);
    }
    if (!options.signal?.aborted) onProgress?.({
      results: deduped,
      settled: extensionsSettled + (latestIndexerProgress?.settled ?? 0),
      totalRelevant: extensionsSettled + (latestIndexerProgress?.totalRelevant ?? 0),
      lastIndexerName: latestIndexerProgress?.lastIndexerName ?? 'Extension provider',
      done: true,
    });
    return response;
  }

  /**
   * A `cs3ext://` row's own answer: one provider, its own links, nothing else.
   *
   * Extracted so the escalation can hold it as the thing to fall back to. An
   * escalation that fails must leave the narrow answer standing rather than
   * replacing a specific message ("HDO has no sources for this item") with
   * whatever the fan-out threw — the same rule the `dataUrl` retry in
   * {@link extensionSources} follows, for the same reason.
   */
  private answerFromExtension(
    base: string,
    sources: TorrentResult[],
    diagnosis: SourceDiagnosis | undefined,
    season: number | undefined,
    episode: number | undefined,
    titleOverride: string | undefined,
    onProgress?: (progress: SearchProgress) => void
  ): SourceResponse {
    onProgress?.({
      results: sources,
      settled: 1,
      totalRelevant: 1,
      lastIndexerName: 'Extension provider',
      done: true,
    });
    if (sources.length > 0) this.cache.write(base, sources, season, episode);
    return {
      sources,
      filtered: [],
      indexerOutcomes: [],
      // The specific reason when there is one. The generic sentence remains
      // only as the fallback for a path that produced no verdict at all —
      // it was previously the answer for six distinct situations.
      emptyReason:
        sources.length === 0
          ? (diagnosis?.summary ??
            'The extension provider returned no playable links for this item.')
          : undefined,
      diagnosis: sources.length === 0 ? diagnosis : undefined,
      query: { title: titleOverride ?? '', season, episode },
      /**
       * This row *is* a provider's own result, which is the Android shape
       * exactly: one provider, its own links, nothing else consulted. It has
       * always behaved this way — the divergence was only ever on the merged
       * catalogue row.
       */
      scopeUsed: 'origin',
      canWiden: true,
    };
  }

  /**
   * Widens an answer that came back empty, without anyone having to press a
   * button.
   *
   * The reported shape, verbatim from a user's screen:
   *
   * ```
   * No playable sources found
   * HDO has no sources for this item.
   * Try "Find more sources" to ask the other enabled providers.
   * ```
   *
   * Pressing that button on that exact title found **137 sources** across five
   * other extensions and the torrent indexers, 81 of whose links were still
   * live when probed. So the screen was a dead end offering, as its only useful
   * action, a step the app was perfectly able to take itself — and taking it is
   * strictly better than reporting it, because the narrow scope's entire value
   * (fewer third-party requests, a faster answer, no dead links from sites that
   * never carried the title) is a saving on an answer nobody can play.
   *
   * Three things about how it is done:
   *
   * - **It runs through `getSources`, not `discover`.** That puts the widened
   *   run in the shared in-flight map under its own key, so a viewer who
   *   presses "Find more sources" while this is still going *joins* it instead
   *   of starting a second fan-out across two hundred sites. It also lands in
   *   the `#all` cache entry, so re-opening the title skips straight to the
   *   answer that worked.
   * - **`autoWiden: false` on the nested call**, belt to the braces of
   *   `canWiden` already being false at `all` scope. Two guards, because the
   *   failure mode of one missing guard here is unbounded recursion across the
   *   whole provider corpus.
   * - **The originating provider's diagnosis survives.** The fan-out produces
   *   no `SourceDiagnosis` of its own, and "HDO has no sources for this item"
   *   is still the most specific true thing anyone can be told about why this
   *   started. Only its hint is replaced — it points at a button that is
   *   correctly no longer offered.
   */
  private async escalateToAllSources(
    request: SourceQuery,
    onProgress: ((progress: SearchProgress) => void) | undefined,
    options: { bypassCache?: boolean; signal?: AbortSignal; browsing?: boolean },
    /**
     * The narrow answer, produced lazily so it is not built unless it is needed.
     *
     * An escalation that fails has to leave this standing. Letting the widened
     * run's failure propagate would replace a specific, true message — "HDO has
     * no sources for this item" — with whatever the fan-out threw, which for a
     * links-handle address is a sentence about a call the viewer did not make.
     * A rescue attempt that makes the original failure worse is not one worth
     * having.
     */
    fallback: () => SourceResponse,
    /** What the provider this row came from said, when it said anything. */
    origin?: SourceDiagnosis
  ): Promise<SourceResponse> {
    /**
     * Keeps the caller in its searching state across the handover.
     *
     * Without it the scoped pass's terminal `done: true` has already been
     * emitted, or is about to be, and the UI settles into "found nothing" for
     * the second or two the fan-out takes — so the viewer watches a failure
     * appear and then un-appear. `results: []` is not a loss here: this path is
     * only reached with zero sources.
     */
    /*
     * The viewer has already gone — the page was closed, or a newer search
     * superseded this one. Fanning out across every provider now would be the
     * speculative traffic this whole design is careful about, for a result
     * nobody will read.
     */
    if (options.signal?.aborted) return fallback();

    onProgress?.({
      results: [],
      settled: 0,
      totalRelevant: 0,
      lastIndexerName: '',
      done: false,
      widened: true,
    });

    /**
     * The flag has to be stamped on every event the widened run emits, not just
     * the handover above: the fan-out builds its own progress objects, so
     * without this the explanation appears for one frame and is then overwritten
     * by the next indexer answering.
     */
    const relay = onProgress
      ? (progress: SearchProgress) => onProgress({ ...progress, widened: true })
      : undefined;

    let widened: SourceResponse;
    try {
      widened = await this.getSources({ ...request, scope: 'all' }, relay, {
        ...options,
        autoWiden: false,
        escalated: true,
      });
    } catch (error) {
      log.warn('escalation_failed', {
        mediaId: request.mediaUrl,
        error: describeError(error),
      });
      return fallback();
    }

    if (widened.sources.length > 0) {
      return { ...widened, scopeUsed: 'all', widenedAutomatically: true };
    }

    const reason = widened.emptyReason ?? 'No usable sources found so far.';
    return {
      ...widened,
      scopeUsed: 'all',
      widenedAutomatically: true,
      emptyReason: origin ? `${origin.summary} ${reason}` : reason,
      diagnosis:
        widened.diagnosis ??
        (origin
          ? {
              ...origin,
              hint: widened.canWiden ? 'Find more sources to check additional providers.' : reason,
            }
          : undefined),
    };
  }

  /**
   * Turns an extension provider's links into ranked playable sources.
   *
   * Ordered by the quality the provider declared, descending, which is the only
   * signal available — there is no swarm health to weigh and no release name to
   * parse, so the ranker's usual inputs do not exist here.
   *
   * `onSources` gets what the provider has given so far while it is still asked,
   * and when the first of it came.
   */
  private extensionSources(
    url: string,
    season: number | undefined,
    episode: number | undefined,
    { signal, urgent }: CallScope,
    onSources: (sources: TorrentResult[], firstAt: number) => void
  ) {
    signal?.throwIfAborted();
    const provider = parseExtensionUrl(url)?.provider;
    const revision = provider && this.plugins.providerRevision(provider);
    const key = JSON.stringify([currentProfileId(), isPrivateSession(), url, revision, season, episode]);
    return this.extracting.run(key, '', () => true, (emit, sharedSignal) =>
      this.extractionSlots.run('links', async () => {
        sharedSignal.throwIfAborted();
        let firstAt: number | undefined;
        const result = await this.extractLinks(url, season, episode, { signal: sharedSignal, urgent }, (sources) => emit({ sources, firstAt: firstAt ??= Date.now() }));
        sharedSignal.throwIfAborted();
        return result;
      }, { urgent }), { signal, onProgress: (found) => onSources(found.sources, found.firstAt) });
  }

  private async extractLinks(
    url: string,
    season: number | undefined,
    episode: number | undefined,
    { signal, urgent = false }: CallScope,
    onSources: (sources: TorrentResult[]) => void
  ): Promise<{ sources: TorrentResult[]; diagnosis?: SourceDiagnosis }> {
    const resolved = await this.resolveExtensionTarget(url, season, episode);
    signal?.throwIfAborted();
    if (resolved === null) {
      const provider = parseExtensionUrl(url)?.provider;
      const which = `${season !== undefined ? `season ${season} ` : ''}episode ${episode}`;
      return {
        sources: [],
        diagnosis: {
          kind: 'no-links',
          summary: `${provider ?? 'This provider'} does not list ${which}.`,
          provider,
          address: url,
          stage: 'sources',
          facts: [{ label: 'Requested', value: which }],
          at: Date.now(),
        },
      };
    }
    const target = resolved;
    // `cs3ext://<provider>/<handle>` — the provider is the part worth
    // attributing outcomes to, and the only place it is still available.
    const providerName = target.startsWith('cs3ext://')
      ? decodeURIComponent(target.slice('cs3ext://'.length).split('/')[0] ?? '') || undefined
      : undefined;
    /**
     * A page address handed to `loadLinks` is a guess, and is marked as one.
     *
     * The order below cannot simply be reversed — plenty of providers' link
     * handle really is a URL — so the first call stays. What changes is that
     * when it is made against something that is definitely a page address, its
     * failure is not counted against the provider and is logged as a guess
     * rather than as "the site has probably changed". Measured on three
     * providers in three sessions (BollyFlix, HDO, CineSimkl), all of which
     * went on to work on the retry immediately below.
     *
     * A film's page names its link address. Once the page has been read, as it
     * has when its Play button is pressed, that address is used and nothing is
     * guessed: each wrong guess was one more request to the site.
     */
    const page = episode === undefined ? this.details.read(target) : null;
    const named = page && !page.stale ? (page.detail as { dataUrl?: string }).dataUrl : undefined;
    const speculative = !named && looksLikePageAddress(
      target.startsWith('cs3ext://') ? parseExtensionUrl(target)?.target ?? '' : target
    );
    // The handle that produced `links`, kept so an expired link can be asked for again.
    let linksHandle = named ?? target;
    const onLinks = (found: ExtractorLink[]) => onSources(this.sourcesFrom(found, linksHandle, providerName));
    let attempt = await this.plugins.loadLinksDetailed(linksHandle, { speculative, onLinks, urgent, signal });
    signal?.throwIfAborted();
    let links = attempt.links;
    let diagnosis = attempt.diagnosis;

    // An episode's URL already *is* the provider's playable handle, but a
    // film's is its detail page — and those differ (Internet Archive answers
    // with `https://archive.org/details/<id>` for the page and a bare `<id>`
    // as the handle). When the page address yields nothing, resolving the
    // detail and retrying with its `dataUrl` is what makes films playable.
    /**
     * The retry is an optimisation, so its failure must stay invisible.
     *
     * Two things were wrong here. It called `loadMedia` on *any* target, and a
     * target is frequently already a playback handle — an episode's `data`, or a
     * film's `dataUrl` reached from Continue Watching. `load()` fetches what it
     * is given, so a JSON blob reached OkHttp and threw `Expected URL scheme
     * 'http' or 'https'…`. And that throw was **not caught**, so it rejected the
     * whole discovery: the viewer was shown OkHttp's message about a call we
     * made speculatively, in place of the real reason no links came back.
     *
     * `looksLikeLinksHandle` skips the pointless call; the catch makes sure that
     * even an unforeseen failure leaves the first attempt's diagnosis standing.
     */
    if (links.length === 0 && !looksLikeLinksHandle(target)) {
      try {
        const detail: MetadataDetail & { dataUrl?: string } = await this.readPage(target);
        if (detail.dataUrl && detail.dataUrl !== linksHandle) {
          // The retry's verdict replaces the first one: the first address was
          // never the playable handle, so its failure describes the wrong thing.
          signal?.throwIfAborted();
          linksHandle = detail.dataUrl;
          attempt = await this.plugins.loadLinksDetailed(linksHandle, { onLinks, urgent, signal });
          links = attempt.links;
          diagnosis = attempt.diagnosis;
        }
      } catch {
        // Keep `diagnosis` from the first attempt. That one describes what the
        // viewer actually asked for.
      }
    }

    const sources = this.sourcesFrom(links, linksHandle, providerName);
    return { sources, diagnosis: sources.length === 0 ? diagnosis : undefined };
  }

  /** One provider's links as rows of the source list, best quality first. */
  private sourcesFrom(links: ExtractorLink[], linksHandle: string, providerName: string | undefined): TorrentResult[] {
    /**
     * A link becomes one source, except a playlist, which becomes one per part.
     *
     * `ExtractorLinkPlayList` is a title delivered in ordered pieces by a host
     * that caps upload length. Android concatenates them into a single timeline;
     * nothing here does yet, and the alternative — one row that plays the first
     * part and stops — is the worse failure, because a film that ends after
     * forty minutes with no explanation reads as a broken source. Numbered rows
     * are visibly partial instead of silently truncated, and every part is
     * reachable.
     */
    const expanded = links.flatMap((link) => {
      const parts = link.playlist ?? [];
      if (parts.length <= 1) {
        const address = link.url || parts[0]?.url || '';
        return address ? [{ link, address, part: 0, parts: 1 }] : [];
      }
      return parts.map((part, index) => ({
        link,
        address: part.url,
        part: index + 1,
        parts: parts.length,
      }));
    });

    const shared = sharedNames(links);
    return expanded
      .map(({ link, address, part, parts }, index) => {
        const parsed = parseReleaseName(link.name || link.source || 'Stream');
        const quality = qualityOfLink(link, address, shared);
        const torrent = isTorrentLink(link);

        /**
         * A magnet's real infohash, where there is one.
         *
         * That string is the cross-indexer dedupe key, so a provider handing
         * back the same release a torrent indexer also found should collapse to
         * one row rather than two. Only a link with no infohash of its own gets
         * a synthetic id.
         */
        const identity =
          (address.startsWith('magnet:') ? infoHashFromMagnet(address) : null) ||
          directSourceIdentity(address, torrent ? undefined : link.headers);

        /**
         * A torrent from a provider goes to the torrent engine, not the proxy.
         *
         * `ExtractorLinkType.TORRENT` and `MAGNET` are ordinary provider results
         * upstream — Android hands them to its torrent player the same way it
         * hands an M3U8 to ExoPlayer. Here every one of them was written into
         * `directUrl` and passed to `MediaProxy`, which speaks HTTP: a `magnet:`
         * URI went in and nothing came back. Routing them into `magnet` /
         * `torrentUrl` is the whole fix — the swarm, the sequential piece
         * ordering and the loopback server have all been in place the entire
         * time and were simply never reached from this direction.
         */
        const routing = torrent
          ? {
              magnet: address.startsWith('magnet:') ? address : '',
              torrentUrl: address.startsWith('magnet:') ? undefined : address,
              directUrl: undefined,
              directHeaders: undefined,
            }
          : {
              magnet: '',
              torrentUrl: undefined,
              directUrl: address,
              directHeaders: link.headers,
            };
        if (!torrent) {
          this.linkOrigins.remember(address, {
            handle: linksHandle,
            source: link.source,
            name: link.name,
            quality: link.quality,
            part: parts > 1 ? part : 0,
          });
        }

        return {
          infoHash: identity,
          ...routing,
          isM3u8: Boolean(link.isM3u8),
          isDash: Boolean(link.isDash),
          mimeType: link.mimeType,
          drm: link.drm,
          audioTracks: link.audioTracks,
          /**
           * The whole part list travels with every part, so a future
           * concatenating player has what it needs without re-resolving the
           * link — and so the part list is visible in an error report.
           */
          playlist: link.playlist,
          title:
            parts > 1
              ? `${link.name || link.source || 'Provider stream'} — part ${part} of ${parts}`
              : link.name || link.source || 'Provider stream',
          // A part is not as long as the name says the film is.
          sizeBytes: parts > 1 ? extractSizeBytes(fileNameIn(address), address) : sizeOfLink(link, address),
          // Seeders are meaningless for a direct stream. One keeps it above the
          // `minSeeders` floor that would otherwise filter every provider link.
          seeders: 1,
          leechers: 0,
          indexerId: 'extension',
          indexerName: link.source || 'Extension provider',
          providerName,
          providerRevision: providerName ? this.plugins.providerRevision(providerName) : undefined,
          parsed: { ...parsed, resolution: quality.resolution as ParsedRelease['resolution'] },
          ...qualityFields(quality),
          score: linkWeight(quality.resolution),
          scoreReasons: [
            `Supplied directly by ${link.source || 'the extension provider'}`,
            describeLinkShape(link),
          ],
          /**
           * Ordering for a direct link; **nothing** for a torrent.
           *
           * `fileIndex` means two different things depending on which half of
           * this type is in use, and only one of them is a position in a list:
           * for a torrent it names the file to play *inside* the archive, which
           * is how Torrentio points at one episode of a season pack. Handing the
           * engine a list position there selects an arbitrary file. It was
           * harmless while provider links never reached the torrent engine —
           * they do now.
           */
          fileIndex: torrent ? undefined : index,
        } satisfies TorrentResult;
      })
      .sort((a, b) => b.score - a.score);
  }

  /**
   * A built-in provider's own answer for one of its own addresses.
   *
   * The native counterpart of {@link extensionSources}, and deliberately much
   * shorter — every complication in that method is a property of the `.cs3`
   * lane rather than of providers in general. There is no `dataUrl` retry
   * because a native handle is never a page address that has to be opened
   * first; no playlist expansion because none of these providers splits a title
   * across files; and no torrent routing because none of them returns a magnet.
   * When one does, it takes the same branch that method already has.
   *
   * What is preserved exactly is the *reporting* contract. A failure becomes a
   * `SourceDiagnosis` carrying the provider's own sentence — never an empty
   * list with nothing beside it, which is the habit AGENTS.md records as the
   * most expensive one this codebase has had to unlearn.
   */
  private async nativeSources(
    address: string
  ): Promise<{ sources: TorrentResult[]; diagnosis?: SourceDiagnosis }> {
    const parsed = parseNativeAddress(address);
    const provider = parsed ? this.natives.byId(parsed.providerId) : undefined;
    if (!parsed || !provider) {
      return {
        sources: [],
        diagnosis: {
          // `provider-missing` rather than `runtime-unavailable`: the JVM has
          // nothing to do with a built-in provider, and sending the reader to
          // the runtime status in Settings would point at something working.
          kind: 'provider-missing',
          summary: this.natives.explain(address),
          hint: 'Built-in sources can be switched on again under Extensions.',
          address,
          stage: 'links',
          facts: [{ label: 'Address', value: address }],
          at: Date.now(),
        },
      };
    }

    const controller = new AbortController();
    let links: ExtractorLink[];
    try {
      links = await provider.loadLinks(parsed.handle, controller.signal);
    } catch (error) {
      const message = describeError(error);
      return {
        sources: [],
        diagnosis: {
          // Classified through the shared taxonomy so a built-in provider's
          // failures group with everything else's in the issue ledger — a
          // second vocabulary here would show up as one row per occurrence.
          kind: classifyFailure(message),
          summary: `${provider.name}: ${message}`,
          provider: provider.name,
          hint: 'This item could not be resolved. Other sources for the same title may still work.',
          address,
          stage: 'links',
          facts: [
            { label: 'Provider', value: provider.name },
            { label: 'Address', value: address },
          ],
          at: Date.now(),
        },
      };
    }

    const shared = sharedNames(links);
    const sources = links
      .filter((link) => Boolean(link.url))
      .map((link, index) => {
        const release = parseReleaseName(link.name || link.source || 'Stream');
        const quality = qualityOfLink(link, link.url, shared);
        return {
          infoHash: directSourceIdentity(link.url, link.headers),
          magnet: '',
          torrentUrl: undefined,
          directUrl: link.url,
          directHeaders: link.headers,
          isM3u8: Boolean(link.isM3u8) || link.linkType === 'M3U8',
          isDash: Boolean(link.isDash) || link.linkType === 'DASH',
          mimeType: link.mimeType,
          drm: link.drm,
          audioTracks: link.audioTracks,
          title: link.name || link.source || provider.name,
          sizeBytes: sizeOfLink(link, link.url),
          // Meaningless for a direct stream, and 1 keeps it above the
          // `minSeeders` floor that would otherwise drop every one of these.
          seeders: 1,
          leechers: 0,
          indexerId: `native:${provider.id}`,
          indexerName: link.source || provider.name,
          providerName: provider.name,
          parsed: { ...release, resolution: quality.resolution as ParsedRelease['resolution'] },
          ...qualityFields(quality),
          // A channel's streams come with the ones that open from anywhere first,
          // which a sharper one that does not must not overtake.
          score: provider.liveKinds ? links.length - index : linkWeight(quality.resolution),
          scoreReasons: [`Supplied directly by ${provider.name}`, describeLinkShape(link)],
          fileIndex: index,
        } satisfies TorrentResult;
      })
      .sort((a, b) => b.score - a.score);

    return {
      sources,
      diagnosis:
        sources.length === 0
          ? {
              // Ran cleanly and genuinely had nothing — distinct from a
              // failure, and the ranking must not score it as one.
              kind: 'no-links',
              summary: `${provider.name} returned no playable link for this item.`,
              provider: provider.name,
              address,
              stage: 'links',
              facts: [{ label: 'Provider', value: provider.name }],
              at: Date.now(),
            }
          : undefined,
    };
  }

  /** An episode as its own page numbers it, when that page was read earlier today. */
  private listedEpisode(url: string, season?: number, episode?: number): EpisodeAddress | undefined {
    const page = episode === undefined ? null : this.details.read(url);
    const listed = page && !page.stale ? (page.detail as EpisodeListing).episodes : undefined;
    const handle = listed?.length ? pickEpisodeHandle(listed, season, episode!) : null;
    const found = handle ? listed!.find((entry) => entry.url === handle) : undefined;
    return found && { url: found.url, season: found.season, episode: found.episode };
  }

  /**
   * Narrows an extension URL to the exact thing that should be played.
   *
   * A provider's search hit addresses a *show*, not an episode. Asking it for
   * links directly returns either nothing or the wrong episode, so when a
   * season and episode are wanted the show is loaded and its episode list is
   * consulted — each episode carries its own opaque handle, and that handle is
   * the only thing `loadLinks` can act on.
   *
   * Falling back to the original URL is correct rather than lazy: a film has no
   * episode list, and a provider whose numbering does not line up should still
   * get a chance to answer.
   */
  private async resolveExtensionTarget(
    url: string,
    season?: number,
    episode?: number
  ): Promise<string | null> {
    if (episode === undefined) return url;

    /**
     * The address may already *be* the episode.
     *
     * A quick-play from a search row hands over the show's page and an episode
     * number, which is what the lookup below is for. But Continue Watching, the
     * library and a saved page all hand over the episode's own playback handle —
     * and calling `load()` on that reaches OkHttp with a JSON blob and throws
     * `Expected URL scheme 'http' or 'https'…`, rejecting the whole discovery
     * before a single provider had been asked for links.
     */
    const ref = parseExtensionUrl(url);
    if (ref && looksLikeLinksHandle(ref.target)) return url;

    // A list read earlier today, unless this episode has come out since.
    const known = this.listedEpisode(url, season, episode);
    if (known) return known.url;

    let detail: EpisodeListing;
    try {
      detail = await this.readPage(url);
    } catch {
      // Falling back to the address we were given is right: it is either already
      // the episode, or it is a page whose episode list we could not read — and
      // in both cases asking for links directly is a better answer than failing.
      return url;
    }
    const episodes = detail.episodes;
    if (!episodes?.length) return url;

    /**
     * The provider lists episodes and this one is not among them: there is
     * nothing of it to play here. Falling back to the series page asked
     * `loadLinks` for the page, which most providers answer with their first
     * episode, so "Episode 2" played Episode 1 (2026-10-23).
     */
    return pickEpisodeHandle(episodes, season, episode);
  }

  /**
   * Extension routes to the same work, recorded when the search merged them.
   *
   * Discovery is addressed by a single URL, so without this a title the viewer
   * reached through the catalogue could only ever be played from torrents even
   * when three installed extensions also carry it. The merge already knows they
   * are the same work; this is what keeps that knowledge alive long enough for
   * source discovery to use it.
   *
   * Bounded and insertion-ordered: it is a convenience for the current session,
   * not state worth persisting, and an unbounded map fed by every search is a
   * leak in an app that stays open for days.
   */
  private alternateRoutes = new Map<string, string[]>();

  /**
   * Every row of the search a result was shown in, keyed by that result's
   * address (and its merged alternates'). Source discovery reads it to ask the
   * other providers that showed the same work right after the one the viewer
   * opened (`cs3/searchSiblings.ts`). Same lifetime and bound as the routes.
   */
  private searchSiblings = new Map<string, SearchResponse[]>();

  /**
   * Which providers a source of this work played from, for this viewer
   * (`main.ts` reads the played-source records). Those are asked first by the
   * widened search; nothing about them is skipped or trusted beyond the order.
   */
  private playedProviders: ((title: string, year?: number) => string[]) | null = null;

  /** The answers of searches still going, by title: they are saved when a search ends. */
  private readonly answering = new Map<string, Set<Map<string, ProviderAttempt>>>();

  /** What each provider answered for each work (`cs3/providerAttempts.ts`). */
  private attempts: ProviderAttemptStore;
  private readonly settings: DatastoreManager;

  /**
   * Search mode (Playback Source Resolution PRD §4.4): `ranked` walks providers
   * in ranked batches inside a budget and stops at the first verified source;
   * `all` asks every provider every time, as a second Find more sources does.
   * "Keep looking after the first good source" in Settings.
   */
  private discoveryMode(): 'ranked' | 'all' {
    return discoveryModeOf(this.settings.getString(DISCOVERY_MODE_KEY, DEFAULT_DISCOVERY_MODE, true));
  }

  /** "Pause when there are enough links" in Settings. */
  private pauseAfter(): number {
    return pauseAfterLinks(this.settings.getString(PAUSE_AFTER_LINKS_KEY, '', true));
  }

  /** A switch under Settings → Finding videos that is on until it is turned off. */
  private isOn(key: string): boolean {
    return this.settings.getString(key, 'true', true) !== 'false';
  }

  public getProviderAttempts(): ProviderAttemptStore {
    return this.attempts;
  }

  public setPlayedProviders(lookup: (title: string, year?: number) => string[]): void {
    this.playedProviders = lookup;
  }

  /**
   * Re-teaches the routes a saved search's rows carry.
   *
   * The map is per session, so a search saved last week and reopened today
   * would otherwise open every merged row as a catalogue-only title — asking
   * everything instead of the providers that actually produced it.
   */
  public rememberSearchRows(results: SearchResponse[]): void {
    this.rememberRoutes(results);
  }

  private rememberRoutes(results: SearchResponse[]): void {
    for (const result of results) {
      for (const url of [result.url, ...(result.alternates ?? []).map((alternate) => alternate.url)]) {
        if (!url.startsWith('cs3ext://')) continue;
        this.searchSiblings.delete(url);
        this.searchSiblings.set(url, results);
        if (this.searchSiblings.size > MAX_REMEMBERED_ROUTES * 4) {
          const oldest = this.searchSiblings.keys().next().value;
          if (oldest !== undefined) this.searchSiblings.delete(oldest);
        }
      }
      const routes = (result.alternates ?? [])
        .map((alternate) => alternate.url)
        .filter((url) => url.startsWith('cs3ext://'));
      if (routes.length === 0) continue;

      this.alternateRoutes.set(result.url, routes);
      if (this.alternateRoutes.size > MAX_REMEMBERED_ROUTES) {
        const oldest = this.alternateRoutes.keys().next().value;
        if (oldest !== undefined) this.alternateRoutes.delete(oldest);
      }
    }
  }

  /**
   * Turns "no results" into an actionable message. The distinction between
   * "every indexer is unreachable" and "the indexers worked and nothing matched"
   * is the difference between a network problem and a search problem, and the
   * user cannot fix either without being told which it is.
   */
  private explainEmptyResult(
    outcome: AggregateSearchResult,
    /** Extension providers that also carry this title and were asked too. */
    extensionRoutes = 0,
    scopeUsed: SourceScope = 'all',
    /**
     * True when this run only happened because a scoped one came up empty.
     *
     * It changes exactly one thing: the generic tail stops telling the reader
     * to widen. They did not choose this search, the app did, and there is
     * nothing wider left — advice to take a step already taken is how a message
     * teaches people to stop reading them.
     */
    escalated = false
  ): string {
    /**
     * A scoped search that found nothing is a different sentence entirely.
     *
     * It asked the providers that had this title and they had no playable
     * links — which says nothing about the rest of the app, and the next step
     * is a button rather than a diagnosis. Reporting an indexer failure here
     * would describe indexers that were deliberately never asked.
     */
    if (scopeUsed === 'origin') {
      return extensionRoutes === 1
        ? 'The provider this title came from has no playable links for it right now. Search all sources to ask everything else.'
        : `The ${extensionRoutes} providers this title came from have no playable links for it right now. Search all sources to ask everything else.`;
    }

    const attempted = outcome.indexerOutcomes.filter((o) => !o.skipped);
    const failed = attempted.filter((o) => !o.ok);

    if (attempted.length === 0) {
      return extensionRoutes > 0
        ? `No indexers are enabled for this content type, and the ${extensionRoutes} extension provider(s) carrying this title returned no playable links.`
        : 'No indexers are enabled for this content type. Add a Jackett or Prowlarr indexer in Settings → Sources.';
    }
    if (failed.length === attempted.length) {
      const reasons = [...new Set(failed.map((f) => f.error ?? 'unknown error'))];
      return `All ${failed.length} indexer(s) failed: ${reasons.join('; ')}. Public torrent sites are often DNS-blocked by ISPs — a local Jackett/Prowlarr instance is the reliable route.`;
    }
    if (outcome.rejected.length > 0) {
      return `Found ${outcome.rejected.length} result(s), but all were filtered out by your source preferences. Loosen the filters in Settings → Sources, or view the filtered list.`;
    }
    return escalated
      ? 'Every enabled provider and torrent indexer was asked, and none had a playable source. Try a different episode, or add an indexer in Settings → Sources.'
      : 'No sources found for this title. Try a different episode, or add more indexers.';
  }

  // --- playback ------------------------------------------------------------

  public async startStream(
    source: Pick<
      TorrentResult,
      | 'magnet'
      | 'infoHash'
      | 'torrentUrl'
      | 'fileIndex'
      | 'expectedFileName'
      | 'directUrl'
      | 'directHeaders'
      | 'isM3u8'
      | 'mimeType'
      | 'title'
    >,
    season?: number,
    episode?: number
  ): Promise<StreamHandle> {
    /**
     * A provider stream is already an addressable URL — but usually not one the
     * player can fetch unaided.
     *
     * Most extension links only answer when accompanied by the `Referer` the
     * provider supplied, and a `<video>` element cannot send one. Routing
     * through the proxy is what makes the difference between a 403 and a
     * stream, and it covers hls.js and ffprobe at the same time because they
     * are handed the same URL. A link with no headers is passed through
     * untouched.
     */
    if (source.directUrl) {
      const streamUrl = await this.proxy.wrap(source.directUrl, source.directHeaders);
      return {
        infoHash: source.infoHash,
        streamUrl,
        fileName: source.title ?? 'Stream',
        fileSize: 0,
        diskPath: '',
        files: [],
        subtitleUrls: [],
        mimeType: mimeForStreamUrl(source.directUrl, source.isM3u8, source.mimeType),
      };
    }

    const torrentId = source.magnet || source.torrentUrl || source.infoHash;
    if (!torrentId) {
      throw new Error('This source has no magnet link, torrent file, or infohash.');
    }
    return this.engine.startStream({
      torrentId,
      season,
      episode,
      // Torrentio names the exact file for season packs; trusting it beats
      // re-deriving the episode from file names.
      fileIndex: source.fileIndex,
      expectedFileName: source.expectedFileName,
    });
  }

  /**
   * Starts the best source that actually works, falling through the ranked list.
   *
   * The ranker orders by how good a release *looks*; whether its swarm is alive
   * can only be learned by trying. A top-ranked release with 400 stale seeders
   * reported by an indexer that last scraped a week ago is indistinguishable
   * from a healthy one until bytes either arrive or don't — so each candidate is
   * given a budget to produce playable data, and the first that does wins.
   *
   * Every discarded attempt is torn down, including its partial cache, so a
   * failover does not leave three dead swarms holding sockets.
   */
  public async startBestStream(
    candidates: TorrentResult[],
    season?: number,
    episode?: number,
    options: {
      maxAttempts?: number;
      perSourceMs?: number;
      /**
       * Abandons the walk. Anything already started is torn down, so a
       * superseded attempt stops competing for bandwidth with the one the
       * viewer is actually waiting on.
       */
      signal?: AbortSignal;
      /**
       * Returns as soon as the stream exists rather than waiting for it to
       * become playable. Set for an explicit choice: the viewer picked this
       * release, so they should be watching it buffer, not watching a spinner
       * decide whether their choice was allowed.
       */
      returnImmediately?: boolean;
    } = {}
  ): Promise<AutoStreamResult> {
    const maxAttempts = options.maxAttempts ?? DEFAULT_FAILOVER_ATTEMPTS;
    const perSourceMs = options.perSourceMs ?? DEFAULT_SOURCE_BUDGET_MS;
    const signal = options.signal;
    const attempts: StreamAttempt[] = [];
    const startedAt = Date.now();

    const abortError = () => Object.assign(new Error('Superseded by a newer selection.'), {
      name: 'AbortError',
    });

    const succeed = (
      handle: StreamHandle,
      source: TorrentResult
    ): AutoStreamResult => ({ handle, source, attempts });

    const failed = (source: TorrentResult, error: string): void => {
      attempts.push({
        title: source.title,
        indexerName: source.indexerName,
        providerName: source.providerName,
        infoHash: source.infoHash,
        error,
      });
      if (source.providerName) {
        this.analytics?.observe({
          provider: source.providerName,
          stage: 'playback',
          outcome: 'failure',
          latencyMs: Date.now() - startedAt,
          error,
        });
      }
    };

    const usable = candidates.filter(
      (c) => c.directUrl || c.magnet || c.torrentUrl || c.infoHash
    );
    if (usable.length === 0) {
      throw new Error('None of the sources found carry a usable magnet, torrent or stream link.');
    }

    for (const source of usable.slice(0, maxAttempts)) {
      if (signal?.aborted) throw abortError();

      let handle: StreamHandle | null = null;
      try {
        handle = await this.startStream(source, season, episode);
      } catch (error) {
        const message = describeError(error);
        // Counted by kind and stage, as imported torrents are (Torrent PRD §2.3).
        if (!source.directUrl) {
          log.warn('torrent_start_failed', { ...classifyTorrentFailure(message), infoHash: source.infoHash });
        }
        failed(source, message);
        continue;
      }

      // Started while being superseded: tear it down rather than leave a swarm
      // running for a source nobody is waiting for.
      if (signal?.aborted) {
        await this.engine.stopStream(handle.infoHash, false);
        throw abortError();
      }

      // A direct stream has no swarm to become playable; the URL either serves
      // bytes or the player reports the failure. Waiting on torrent readiness
      // here would block forever on a source that is already ready.
      if (source.directUrl) {
        return succeed(handle, source);
      }

      // An explicit choice starts now. Readiness is the player's problem from
      // here — it already renders buffer progress, peers and speed, which is
      // strictly more informative than a blank wait.
      if (options.returnImmediately) {
        return succeed(handle, source);
      }

      const verdict = await this.engine.waitUntilPlayable(
        handle.infoHash,
        perSourceMs,
        signal
      );

      if (verdict.aborted) {
        await this.engine.stopStream(handle.infoHash, false);
        throw abortError();
      }
      if (verdict.playable) {
        return succeed(handle, source);
      }

      // Not playable inside the budget. A source that is merely slow — bytes are
      // arriving, peers are connected — is still the best answer we have, so it
      // is only discarded when nothing at all came through.
      const stats = await this.engine.getStats(handle.infoHash);
      const makingProgress = Boolean(stats && stats.downloaded > 0 && stats.peers > 0);
      if (makingProgress) {
        return succeed(handle, source);
      }

      failed(source, verdict.reason ?? 'No data arrived within the time budget.');
      // Discard the cache too: a swarm that produced nothing has nothing worth keeping.
      await this.engine.stopStream(handle.infoHash, false);
    }

    const detail = attempts.map((a) => `${a.title} (${a.indexerName}): ${a.error}`).join('; ');
    /**
     * The attempts ride on the error, because the caller needs them.
     *
     * Everything this walk learned is otherwise only in the message, and a
     * caller deciding what to try next cannot act on prose. `PlaybackSession`
     * reads these to rule out exactly the sources that were tried and no more.
     */
    throw Object.assign(
      new Error(
        `Tried ${attempts.length} source${attempts.length === 1 ? '' : 's'} and none started. ${detail}`
      ),
      { attempts: [...attempts] }
    );
  }

  /**
   * Convenience path for "just play this": finds sources and streams the first
   * that works, in one call. Used by in-player episode switching, where bouncing
   * the user back to a source list would defeat the point.
   */
  public async autoPlay(request: SourceQuery): Promise<AutoStreamResult & { query: SourceResponse['query'] }> {
    const found = await this.getSources(request, undefined, { urgent: true });
    if (found.sources.length === 0) {
      throw new Error(found.emptyReason ?? 'No sources found for this episode.');
    }
    // `getSources` also derives season/episode from `?s=&e=` on episode URLs, so
    // its resolved query is authoritative — passing the raw request here would
    // lose the episode for callers that only had a URL.
    const result = await this.startBestStream(found.sources, found.query.season, found.query.episode);
    return { ...result, query: found.query };
  }

  public getPreferences(): SourcePreferences {
    return this.registry.getPreferences();
  }

  public savePreferences(prefs: Partial<SourcePreferences>): SourcePreferences {
    return this.registry.savePreferences(prefs);
  }
}
