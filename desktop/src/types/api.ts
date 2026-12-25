/**
 * Erasable const-object enums. `erasableSyntaxOnly` is enabled in tsconfig.app.json,
 * which forbids TS `enum` declarations. This pattern keeps identical call-site
 * ergonomics (`TvType.Movie` as a value, `TvType` as a type) while emitting nothing
 * that requires type-directed transformation.
 */
export const TvType = {
  Movie: 'Movie',
  TvSeries: 'TvSeries',
  Anime: 'Anime',
  AnimeMovie: 'AnimeMovie',
  OVA: 'OVA',
  Documentary: 'Documentary',
  Live: 'Live',
  NSFW: 'NSFW',
  AsianDrama: 'AsianDrama',
  Torrent: 'Torrent',
} as const;
export type TvType = (typeof TvType)[keyof typeof TvType];

export const DubStatus = {
  Subbed: 'Subbed',
  Dubbed: 'Dubbed',
  Raw: 'Raw',
} as const;
export type DubStatus = (typeof DubStatus)[keyof typeof DubStatus];

export const WatchStatus = {
  Watching: 'Watching',
  Completed: 'Completed',
  OnHold: 'OnHold',
  PlanToWatch: 'PlanToWatch',
  Dropped: 'Dropped',
} as const;
export type WatchStatus = (typeof WatchStatus)[keyof typeof WatchStatus];

export const BUCKET_LABELS: Record<WatchStatus, string> = {
  Watching: 'Watching',
  Completed: 'Completed',
  OnHold: 'On hold',
  PlanToWatch: 'Plan to watch',
  Dropped: 'Dropped',
};

/**
 * The order shelves are offered in, everywhere: a title's life from start to
 * finish (watching, then queued, then done), with the two set-aside states last.
 */
export const BUCKET_ORDER: readonly WatchStatus[] = [
  WatchStatus.Watching,
  WatchStatus.PlanToWatch,
  WatchStatus.Completed,
  WatchStatus.OnHold,
  WatchStatus.Dropped,
];

/**
 * One provider's route to a title, kept alongside the merged row that won.
 *
 * Two providers naming the same work produce one row, but the losing row's URL
 * is not noise — it is a second way to reach the same content, and the source
 * layer asks all of them. Discarding it would mean a title found by both the
 * catalogue and an extension could only ever be played through one of them.
 */
export interface SearchAlternate {
  apiName: string;
  url: string;
}

export interface SearchResponse {
  name: string;
  originalTitle?: string;
  url: string;
  apiName: string;
  type?: TvType;
  /** True when the item or its originating provider/row is classified as adult/NSFW. */
  adult?: boolean;
  posterUrl?: string;
  posterHeaders?: Record<string, string>;
  year?: number;
  quality?: string;
  id?: number;
  /** Canonical genres if enriched by metadata catalogues. */
  genres?: string[];
  /** Present when the identity is known; the strongest merge key there is. */
  imdbId?: string;
  /** Present when the item is the exact selection chosen from search suggestions. */
  isExactMatch?: boolean;
  /**
   * Same title as the picked work, but the row states no year, and another
   * work shares that title. It may be the pick or its namesake; nothing the
   * provider sent can tell them apart, so it is neither "Your selection" nor noise.
   */
  isPossibleMatch?: boolean;
  /** Same title as the picked work, but a different year or IMDb id: a namesake, not the pick. */
  isOtherWork?: boolean;
  /** The other providers that returned this same title. */
  alternates?: SearchAlternate[];
}

/**
 * One autocomplete row under the search box.
 *
 * Distinct from {@link SearchResponse}: this describes a *title* the user might
 * mean, merged across every catalogue that knows about it, and carries the
 * extra context that makes a guess resolvable at a glance — the official
 * spelling, the year, and a line of plot. `sources` records which catalogues
 * agreed, which is the strongest available signal that a row is the real thing
 * rather than one catalogue's fuzzy near-miss.
 */
export interface SearchSuggestion {
  /** The catalogue's official title, which is what should be searched. */
  title: string;
  /**
   * The title in its original language, where it differs.
   *
   * Shown on the row, and matched against. Someone who types `shingeki` means
   * *Attack on Titan* and the English title shares no bigram with what they
   * typed, so without this the row they want cannot be scored above the rows
   * they do not.
   */
  originalTitle?: string;
  /**
   * Other names the catalogues carry — romanisations, regional releases,
   * franchise spellings. Matched against, never displayed: a row listing six
   * aliases is a row nobody can read at a glance.
   */
  alternateTitles?: string[];
  year?: number;
  type?: TvType;
  adult?: boolean;
  posterUrl?: string;
  plot?: string;
  genres: string[];
  /** Primary language of the work, where a catalogue publishes one. */
  language?: string;
  /** Catalogue URL, so a suggestion can open the title directly. */
  url: string;
  imdbId?: string;
  /** Catalogues that independently returned this title. */
  sources: string[];
}

/**
 * One delivery of autocomplete rows for one query.
 *
 * Push-shaped, for the reason `search:*` and `metadata:*` are: the three
 * catalogues answer at very different speeds — measured, TVmaze and AniList in
 * 170–270 ms and Cinemeta's two catalogue endpoints in 290–935 ms — so waiting
 * for all three spends the fastest two on the slowest one. Rows are emitted as
 * each source lands.
 *
 * `query` is echoed because a reply can outlive the keystroke that asked for
 * it; the renderer drops anything that no longer names what is in the box.
 */
/**
 * A person or company the query names, offered beside the title rows.
 * Found by name on Wikidata and kept only with credits on record
 * (`metadata/entitySearch.ts`); picking one opens their work.
 */
/**
 * What the search box looks for. None selected means everything ("All").
 * `title` is the catalogues' titles; the rest are people by a credit they
 * actually hold, and studios by what they produced (`metadata/entitySearch.ts`).
 */
export type SearchCategory = 'title' | 'cast' | 'director' | 'writer' | 'producer' | 'composer' | 'studio' | 'trailer';

/** The credits a person is found to hold, on works with an IMDb id. */
export type EntityRole = 'cast' | 'director' | 'writer' | 'producer' | 'composer';

export interface EntitySuggestion {
  kind: 'person' | 'company';
  /** Wikidata QID. */
  id: string;
  name: string;
  /** Wikidata's one-line description: "American actor and professional wrestler (born 1977)". */
  description?: string;
  imageUrl?: string;
  /** The Wikidata page; `metadata:filmography` resolves the person from it. */
  profileUrl: string;
  /** People only: the credits they hold, which the category chips filter on. */
  roles?: EntityRole[];
}

export interface SuggestionUpdate {
  query: string;
  suggestions: SearchSuggestion[];
  /** People and companies the query names; absent while none are known. */
  entities?: EntitySuggestion[];
  /** False while a catalogue is still expected. */
  done: boolean;
  /** The categories asked for, sorted and joined (`''` is All): a reply for another selection is stale. */
  scope?: string;
  /** The people lookup was refused or failed: `entities` is what was shown before, not "nobody". */
  entitiesFailed?: boolean;
}

/**
 * The exact work the viewer meant, when they picked it rather than typed it.
 *
 * Choosing "Spider-Man: No Way Home" from the dropdown is a much stronger
 * statement than the text "spider-man": it names one work, out of a franchise
 * of a dozen that all match that text. Carrying the identity through to the
 * search is what lets the results honour the choice instead of re-deriving a
 * guess from the title string.
 */
export interface ExactMedia {
  title: string;
  year?: number;
  type?: TvType;
  imdbId?: string;
  /** The catalogue URL the suggestion came from, so the row always survives. */
  url?: string;
  posterUrl?: string;
  /**
   * Another work with this title exists (Dashavatar 2008, 1977 and 2025), so a
   * provider row that names the title without a year cannot be counted as the
   * pick. Set by the suggestion list, which saw the namesakes; the main process
   * also infers it from the catalogue rows a search returns.
   */
  ambiguous?: boolean;
}

export const PROVIDER_BATCH_OPTIONS = [10, 20, 50, 100] as const;
export type SearchExpansion = (typeof PROVIDER_BATCH_OPTIONS)[number] | 'all' | 'retry';
export type TitleSearchExpansion = SearchExpansion | 'scroll' | 'resume';
export const INITIAL_PROVIDER_LIMIT = 'cs3_initial_provider_limit';
/** How many providers every search asks, all of them. */
export const DEFAULT_PROVIDER_LIMIT = 30;
/** How far a search goes on by itself while none of them has the title. */
export const PROVIDERS_WITHOUT_A_MATCH = 90;

export function initialProviderLimit(value: string): number | 'all' {
  if (value === 'all') return value;
  const n = Number(value);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_PROVIDER_LIMIT;
}

/**
 * How a play looks for sources (Settings → Keep looking after the first good source).
 *
 * `all` asks every enabled provider; `ranked` walks them in ranked batches and
 * stops at the first verified source. Every provider is the default: the
 * ranked walk is an opt-in, because stopping after the first few providers
 * left titles with one refused link and 578 providers never asked. Only a
 * stored `ranked` (a viewer who chose it) keeps the walk; anything else,
 * including never having touched the setting, searches everything.
 */
export const DISCOVERY_MODE_KEY = 'cs3_discovery_mode';
export type DiscoveryMode = 'ranked' | 'all';
export const DEFAULT_DISCOVERY_MODE: DiscoveryMode = 'all';

export function discoveryModeOf(value: string | null | undefined): DiscoveryMode {
  return value === 'ranked' ? 'ranked' : 'all';
}

/**
 * How many links a search finds before it pauses (Settings → Pause when there
 * are enough links); `0` never pauses. Torrents do not count. Only while
 * `DISCOVERY_MODE_KEY` is `all`: `ranked` stops sooner by itself.
 */
export const PAUSE_AFTER_LINKS_KEY = 'cs3_pause_after_links';
export const DEFAULT_PAUSE_AFTER_LINKS = 100;
export const PAUSE_AFTER_LINKS_OPTIONS = [50, 100, 150, 200, 300] as const;

export function pauseAfterLinks(value: string | null | undefined): number {
  const n = Number(value || NaN);
  return Number.isSafeInteger(n) && n >= 0 ? n : DEFAULT_PAUSE_AFTER_LINKS;
}

/**
 * Which providers a search asks first (Settings → Sources → How to search).
 *
 * `balanced`, the default, deals a new order on every search from providers that
 * proved reliable, fit the viewer or the title, worked lately or are little
 * tried, and random ones (`mixProviders`). `shuffle` is random alone. Either way
 * no handful of providers always takes the first lanes. With eight
 * lanes and hundreds of providers, the configured (install) order put the same
 * five or six first on every title, and their links led every list whatever
 * their quality. `configured` keeps the extensions screen's order. Pinned
 * providers lead and blocked ones trail either way, and scored ranking, when a
 * viewer turns it on, decides instead of either.
 */
export const PROVIDER_ORDER_KEY = 'cs3_provider_order';
export type ProviderOrder = 'balanced' | 'shuffle' | 'configured';
export const DEFAULT_PROVIDER_ORDER: ProviderOrder = 'balanced';

/** How many of every so many providers are asked for which reason. */
export type ProviderMix = Record<'reliable' | 'random' | 'fits' | 'recent' | 'fresh', number>;
export const DEFAULT_MIX: ProviderMix = { reliable: 4, random: 4, fits: 3, recent: 2, fresh: 2 };
export const PROVIDER_MIX_KEY = 'cs3_provider_mix';
export const MAX_MIX_PLACES = 10;

/** The saved mix, or the default when it is not whole. */
export function mixOf(value: string): ProviderMix {
  try {
    const saved = JSON.parse(value) as ProviderMix;
    const kinds = Object.keys(DEFAULT_MIX) as Array<keyof ProviderMix>;
    if (kinds.every((kind) => Number.isInteger(saved[kind]) && saved[kind] >= 0 && saved[kind] <= MAX_MIX_PLACES) &&
      kinds.some((kind) => saved[kind] > 0)) return saved;
  } catch {
    // Never saved.
  }
  return DEFAULT_MIX;
}

/** Ask others when the source a title was opened from has nothing. On unless 'false'. */
export const SOURCE_FALLBACK_KEY = 'cs3_source_fallback';
/** Answer from links found before. On unless 'false'. */
export const REUSE_SOURCES_KEY = 'cs3_reuse_sources';

export function providerOrderOf(value: string | null | undefined): ProviderOrder {
  return value === 'configured' || value === 'shuffle' ? value : 'balanced';
}

export interface SearchOptions {
  exact?: ExactMedia;
  /** Only the main process knows which providers the previous search reached. */
  extend?: { id: string; count: TitleSearchExpansion };
  /** Discard recently answered searches and ask again within the current scope. */
  refresh?: boolean;
  /**
   * Ask exactly these providers, for this search only.
   *
   * Set by the OTT platform pages, where the scope belongs to the page rather
   * than to a preference: the user is looking at Netflix, so the search box on
   * that page searches Netflix. Deliberately not persisted — a scope that
   * outlives the page it came from is indistinguishable from a stuck filter.
   *
   * An empty array is a caller saying "these providers, and there are none of
   * them", and is honoured as a search of nothing. Omitting the field is what
   * means "use the stored scope".
   */
  providers?: string[];
  /**
   * Keep every other search running (concurrent search sessions, Dec 19).
   *
   * Without it a new search stops the one before, which is right for a caller
   * that owns one search box (a platform page). The main search screen sends
   * it: an earlier search the viewer moved past keeps going in the Searches
   * window, and the renderer stops one itself when it means to.
   */
  concurrent?: boolean;
}

/** One past search, newest first. */
export interface SearchHistoryEntry {
  query: string;
  /** Epoch millis of the most recent time this query was run. */
  at: number;
  /** How many results it produced, so a fruitless query looks different. */
  resultCount?: number;
  /** Identifier of the saved search if results for this query were saved. */
  savedId?: string;
  /** True when results for this search are saved. */
  isSaved?: boolean;
  /** When the search results were saved. */
  savedAt?: number;
  /** Result count captured at the time of saving. */
  savedResultCount?: number;
  /**
   * How the last run of this query went across sources, filled in when it
   * finished: how many were asked, how many gave rows, and — when the search
   * was narrowed — which providers it was narrowed to (at most a dozen named).
   */
  sources?: SearchHistorySources;
}

export interface SearchHistorySources {
  checked: number;
  answered: number;
  /** Present only for a narrowed search. */
  narrowedTo?: string[];
  /** How many it was narrowed to, when more than `narrowedTo` names. */
  narrowedCount?: number;
}

export interface Episode {
  name: string;
  url: string;
  episode?: number;
  season?: number;
  posterUrl?: string;
  rating?: number;
  description?: string;
  date?: string;
}

export interface LoadResponse {
  name: string;
  url: string;
  apiName: string;
  type: TvType;
  adult?: boolean;
  posterUrl?: string;
  year?: number;
  plot?: string;
  rating?: number;
  tags?: string[];
  duration?: string;
  episodes?: Episode[];
  actors?: string[];
  recommendations?: SearchResponse[];
  id?: number;
  /**
   * Promotional trailers provided directly by the extension or scraper.
   *
   * Maps from `TrailerData` on CloudStream Android.
   */
  trailers?: ProviderTrailerData[];
  /**
   * A live channel rather than a recording.
   *
   * `LiveStreamLoadResponse` on the Android side, and a whole content category
   * that was previously dropped: the bridge's `when` had no branch for it, so
   * every `TvType.Live` provider searched, opened a detail page and offered
   * nothing to play. Live changes more than the source — there is no duration
   * to seek within, no position worth resuming, and a stream that ends is a
   * channel going off air rather than a title finishing.
   */
  isLive?: boolean;
}

export interface ProviderTrailerData {
  extractorUrl: string;
  referer?: string;
  raw?: boolean;
  headers?: Record<string, string>;
}

/**
 * How the provider classified this link.
 *
 * `ExtractorLinkType` on the Android side, and the value Android hands ExoPlayer
 * to pick a `MediaSource` factory. It is a statement rather than a guess: where
 * the provider leaves it unset the library infers it from the URL before we ever
 * see it, so by the time it reaches here it is the best answer available.
 */
export type ProviderLinkType = 'VIDEO' | 'M3U8' | 'DASH' | 'TORRENT' | 'MAGNET';

/**
 * An audio track delivered as its own file, beside the video.
 *
 * How a provider ships one video and four language tracks without muxing five
 * copies of the film. The headers travel with it because most hosts that do this
 * 403 a request without the `Referer`, so a URL alone is not a fetchable track.
 */
export interface ProviderAudioTrack {
  url: string;
  headers?: Record<string, string>;
}

/**
 * DRM as the provider declared it, rather than as a probe guessed at it.
 *
 * `scheme` is the resolved name of the system UUID; `unknown` means the provider
 * named a system this build has no name for, which is still very different from
 * "not encrypted" — it must keep the stream off the FFmpeg path either way.
 *
 * ClearKey is the case that is actually playable here: `kid` and `key` are a
 * complete licence, so the renderer can answer its own key request without a
 * server. Widevine and PlayReady play on Windows, in the
 * protected player (`electron/media/protectedEngine.ts`).
 */
export interface ProviderDrm {
  scheme: 'clearkey' | 'widevine' | 'playready' | 'unknown';
  /** The registered DRM system id, hyphenated. */
  uuid?: string;
  /** ClearKey key id, base64url as EME wants it. */
  kid?: string;
  /** ClearKey key, base64url. */
  key?: string;
  /** Multiple ClearKey KID → key pairs (hex or base64url). */
  clearKeys?: Record<string, string>;
  /** JWK key type; `oct` for ClearKey. */
  keyType?: string;
  licenseUrl?: string;
  keyRequestParameters?: Record<string, string>;
  /** Optional base64 or hex DRM service certificate (e.g. Widevine server certificate). */
  serverCertificate?: string;
}

/** One part of a title the provider delivers in several files, in order. */
export interface ProviderPlaylistPart {
  url: string;
  /** Microseconds, as the provider gave it. 0 means it did not say. */
  durationUs?: number;
}

export interface ExtractorLink {
  source: string;
  name: string;
  url: string;
  referer: string;
  /** As the provider sent it: 1080, 720…, and 400 for "unknown". Read it with `declaredResolution`. */
  quality: number;
  /** The file's length, when the source states it as a number. */
  sizeBytes?: number;
  fileName?: string;
  isM3u8?: boolean;
  isDash?: boolean;
  /**
   * The provider's own classification, unmodified.
   *
   * Read in preference to sniffing the URL, which is wrong in both directions:
   * providers serve playlists from `.php` addresses carrying no extension, and a
   * progressive MP4 behind a path containing `dash` is not a manifest.
   */
  linkType?: ProviderLinkType;
  /** The MIME type upstream attaches to `linkType`. */
  mimeType?: string;
  /** The extractor's own opaque state. Carried so it can be handed back. */
  extractorData?: string;
  audioTracks?: ProviderAudioTrack[];
  drm?: ProviderDrm;
  /** Set when the title is delivered in parts rather than as one file. */
  playlist?: ProviderPlaylistPart[];
  headers?: Record<string, string>;
  subtitles?: SubtitleFile[];
}

export interface SubtitleFile {
  url: string;
  lang: string;
  isAutoGenerated?: boolean;
}

export interface Score {
  value: number; // 0 to 10 scale
}

/**
 * One row of a provider's own catalogue — its Android "home" screen.
 *
 * Distinct from `discovery.ts`'s home sections, which come from Cinemeta and
 * AniList and are addressed by IMDb id. These rows come from the provider
 * itself and are addressed by `cs3ext://`, so every item on them is already
 * bound to the provider that can play it. That binding is the point: a
 * catalogue row is the one place in the app where "browse" and "this provider
 * can definitely resolve it" are the same list.
 */
export interface ProviderCatalogSection {
  /** The row's title, as the provider names it ("Trending Now", "Comedy"). */
  name: string;
  /**
   * The provider's opaque handle for the row. Must travel back verbatim to
   * request a further page — it is not a URL and must not be parsed.
   */
  data: string;
  /** Landscape artwork, which changes the card shape rather than the content. */
  horizontalImages?: boolean;
  /**
   * An 18+ row inside a provider that also carries general content (see
   * `src/utils/adultContent.ts`). Inferred from the row's own text — upstream
   * publishes no per-row flag. Only ever set while adult content is allowed;
   * otherwise such rows are removed before they leave the main process.
   */
  sensitive?: boolean;
}

/** One fetched page of one catalogue row. */
export interface ProviderCatalogPage {
  provider: string;
  /** The section this page belongs to, echoed so a late reply can be placed. */
  section: string;
  page: number;
  /** Every item on the page, all lists flattened. */
  items: SearchResponse[];
  /**
   * The lists the provider actually answered with. Usually one; a provider
   * that declares a single unnamed row (upstream's default `mainPage`) answers
   * it with its whole home page — NetMirror returns 18 named rows from one
   * request — and each of those is a row of its own on Android.
   */
  lists: Array<{ name: string; horizontalImages: boolean; items: SearchResponse[]; sensitive?: boolean }>;
  /** 18+ lists removed from this page because adult content is off. */
  hiddenAdultRows?: number;
  /** Whether asking for `page + 1` is worth doing. */
  hasNext: boolean;
  /**
   * Set when the request failed, as opposed to answering with nothing. A row
   * must say "this failed" and offer a retry, not "nothing here".
   */
  error?: string;
  /** Epoch ms this page was fetched; older than now means it came from cache. */
  fetchedAt?: number;
}

/** What a provider offers to browse, before anything is fetched. */
export interface ProviderCatalog {
  provider: string;
  hasMainPage: boolean;
  sections: ProviderCatalogSection[];
  /**
   * Why there is nothing to browse, when there is nothing to browse. A
   * provider with only a search endpoint is working correctly, and saying so
   * is different from reporting a failure.
   */
  unavailableReason?: string;
  /** 18+ rows removed because adult content is off, so the page can say so. */
  hiddenAdultRows?: number;
}
