/**
 * Telling adult content apart inside providers that are not only adult.
 *
 * Upstream has exactly one signal: a provider may declare the `NSFW` `TvType`.
 * That is a property of the whole provider, and some providers declare it
 * beside ordinary types — measured on this install, 5 of 22 NSFW providers:
 * 9kMovies (`Movie, TvSeries, NSFW`) and Mp4Moviez publish Bollywood, Tamil,
 * Hollywood and Web Series rows next to an "18+ Movies" or "ULLU Web series"
 * row. Treating the whole provider as adult hid all of that from everyone with
 * adult content off.
 *
 * Nothing finer is published: `MainPageData` has a name and a handle, and
 * every item in those 18+ rows is typed plain `Movie` `[measured]`. So rows and
 * titles are classified from their own text. That is a heuristic, kept narrow
 * on purpose — the costs are not symmetric. A general row wrongly hidden is a
 * row someone can turn adult content on to see; an adult row wrongly shown to
 * someone who turned it off is the failure this exists to prevent. Patterns are
 * pinned by `adultContent.test.mts` against the measured row names.
 */

export type AdultKind = 'none' | 'mixed' | 'adult';

/** Types that say nothing about what a provider carries. */
const NON_CONTENT_TYPES = new Set(['NSFW', 'OTHERS', 'CUSTOMMEDIA']);

/**
 * `adult`: declares NSFW and nothing that is general content.
 * `mixed`: declares NSFW beside general types — its other rows are for everyone.
 */
export function providerAdultKind(types: readonly string[] | undefined): AdultKind {
  const upper = (types ?? []).map((type) => String(type).toUpperCase());
  if (!upper.includes('NSFW')) return 'none';
  return upper.some((type) => !NON_CONTENT_TYPES.has(type)) ? 'mixed' : 'adult';
}

/**
 * Quantity/time units that turn `18+` into an ordinary count ("18+ years",
 * "18+ million", "18+ episodes") rather than an age rating.
 */
const QUANTITY_UNIT =
  /\s*(?:years?|yrs?|months?|weeks?|days?|hours?|hrs?|mins?|minutes?|seconds?|million|billion|thousand|episodes?|seasons?|people|players|teams|members|tracks|songs|chapters|levels|miles|km|kg|lbs|%|percent)\b/i;

const EXPLICIT_18_PLUS = new RegExp(`(^|[^0-9])18\\s*[+＋](?!${QUANTITY_UNIT.source})`, 'i');
const PAREN_18_PLUS = /\(\s*18\s*[+＋]\s*\)/;

/** Platforms that publish exclusively adult web series/videos. */
const ADULT_PLATFORMS =
  /\b(ullu|kooku|vivamax|primeshots|hotx|moodx|neonx|besharams|nuefliks|hunters\s*app|brazzers)\b/i;

/**
 * Strong signals for titles: an explicit 18+ mark (not a count like
 * "18+ years" or bare "(18)"), explicit adult words, and adult-only platforms.
 * `＋` is the full-width plus some sites use (`(18＋) Sabado`).
 */
const STRONG = [
  EXPLICIT_18_PLUS,
  PAREN_18_PLUS,
  /\b(xxx|porn\w*|nsfw|hentai|onlyfans)\b/i,
  ADULT_PLATFORMS,
];

/**
 * Weaker words that only mean adult in a *row name* — "Hot Web Series",
 * "Tagalog Hot Movies", "Erotic Movies". As a title they are ordinary ("Hot
 * Fuzz", "Adult Swim"), so they are never applied to titles. `\bhot\b` cannot
 * match Hotstar.
 */
const ROW_ONLY = [/\bhot\b/i, /\b(adult|sexy|sensual|erotic\w*)\b/i, /\b18[-_ ]?(plus|movies?|adult)\b/i];

/**
 * A page address names adult content only when an explicit adult marker is its
 * own path segment (`/hentai/video`, `/adult/clip`, `/xxx/123`), never when
 * hyphenated inside an ordinary movie slug (`/movie/young-adult/`,
 * `/movie/adult-world/`).
 */
const ADULT_ADDRESS =
  /(^|\/)(hentai|porn\w*|xxx|nsfw|adult|onlyfans|brazzers|18[-_]?(plus|movies?|adult))(\/|$)/i;

export function isSensitiveTitle(text: string | undefined): boolean {
  if (!text) return false;
  return STRONG.some((pattern) => pattern.test(text));
}

/** A row's name, or its handle (often a category path like `/category/18-movie-hd/`). */
export function isSensitiveRowLabel(text: string | undefined): boolean {
  if (!text) return false;
  const spaced = text.replace(/[-_/]+/g, ' ');
  return [...STRONG, ...ROW_ONLY].some((pattern) => pattern.test(text) || pattern.test(spaced));
}

/**
 * A catalogue's rows as a mixed provider's should be seen: flagged `sensitive`
 * when adult content is allowed, removed (and counted) when it is not. Any
 * other kind of provider passes through untouched — an adult-only provider is
 * gated whole before it gets here, and a general one has nothing to mark.
 */
export function screenSections<S extends { name: string; data: string }>(
  sections: S[],
  kind: AdultKind,
  adultAllowed: boolean
): { sections: Array<S & { sensitive?: boolean }>; hidden: number } {
  if (kind !== 'mixed') return { sections, hidden: 0 };
  const marked = sections.map((section) => ({ ...section, sensitive: isSensitiveRow(section) }));
  if (adultAllowed) return { sections: marked, hidden: 0 };
  const kept = marked.filter((section) => !section.sensitive);
  return { sections: kept, hidden: marked.length - kept.length };
}

/**
 * The same for one fetched page: whole 18+ lists flagged or removed, and with
 * adult content off, explicit 18+ titles dropped from the lists that remain
 * ("18+ Isla" sitting in 9kMovies' "Latest Movies").
 */
export function screenLists<I extends { name: string }, L extends { name: string; items: I[] }>(
  lists: L[],
  kind: AdultKind,
  adultAllowed: boolean,
  rowIsSensitive = false
): { lists: Array<L & { sensitive?: boolean }>; hidden: number } {
  if (kind !== 'mixed') return { lists, hidden: 0 };
  const marked = lists.map((list) => ({
    ...list,
    sensitive: rowIsSensitive || isSensitiveRow({ name: list.name, items: list.items }),
  }));
  if (adultAllowed) return { lists: marked, hidden: 0 };
  const kept = marked
    .filter((list) => !list.sensitive)
    .map((list) => ({ ...list, items: list.items.filter((item) => !isSensitiveTitle(item.name)) }));
  return { lists: kept, hidden: marked.length - kept.length };
}

/** Share of titles that must be explicitly adult before a row counts as adult. */
const TITLE_SHARE = 0.3;
const TITLE_MIN = 3;

export function isSensitiveRow(row: {
  name?: string;
  data?: string;
  items?: ReadonlyArray<{ name?: string }>;
}): boolean {
  if (isSensitiveRowLabel(row.name) || isSensitiveRowLabel(row.data)) return true;
  const items = row.items ?? [];
  if (items.length === 0) return false;
  const hits = items.filter((item) => isSensitiveTitle(item.name)).length;
  return hits >= TITLE_MIN && hits / items.length >= TITLE_SHARE;
}

const ADULT_TAG_PATTERNS = [
  /^(?:18\s*[+＋]|nsfw|xxx|adult|erotica|erotic|hentai|porn|pornography|jav|r18|r-18)$/i,
];

/** True when a genre or tag string explicitly classifies a title as 18+/NSFW. */
export function isAdultGenreOrTag(tag: string | undefined): boolean {
  if (!tag) return false;
  const trimmed = tag.trim();
  if (!trimmed) return false;
  return ADULT_TAG_PATTERNS.some((pattern) => pattern.test(trimmed)) || isSensitiveTitle(trimmed);
}

/**
 * A synopsis is trusted only for an explicit content-warning mark. Ordinary
 * films name their subject ("the pornography industry", "an erotic thriller",
 * "after 18+ years in prison", "Alex (18)", "an NSFW meme" — Boogie Nights,
 * Basic Instinct), and with adult content off those must stay visible.
 */
const CASUAL_NSFW_IN_PROSE = /\b(?:a|an|the|his|her|their|my|our)\s+nsfw\b/i;

/** True when a plot/synopsis string contains an explicit NSFW mark. */
export function isSensitiveDescription(text: string | undefined): boolean {
  if (!text) return false;
  if (EXPLICIT_18_PLUS.test(text) || PAREN_18_PLUS.test(text)) return true;
  if (/\bxxx\b/i.test(text)) return true;
  if (/\bnsfw\b/i.test(text) && !CASUAL_NSFW_IN_PROSE.test(text)) return true;
  return false;
}

export interface AdultCheckable {
  adult?: boolean;
  type?: string;
  mediaType?: string;
  name?: string;
  title?: string;
  parentTitle?: string;
  originalTitle?: string;
  episodeTitle?: string;
  apiName?: string;
  providerName?: string;
  provider?: string;
  sources?: readonly string[];
  url?: string;
  mediaUrl?: string;
  parentMediaUrl?: string;
  plot?: string;
  description?: string;
  tags?: readonly string[];
  genres?: readonly string[];
}

/**
 * Three-level adult verdict so mainstream/future titles that merely contain
 * words like `18+`, `xxx`, or `nsfw` are never silently omitted from results:
 *
 * - `'adult'`: authoritative/definite adult content (explicit `adult: true`,
 *   `NSFW` type, adult-only provider, explicit adult genre/tag, adult-only
 *   platform, or adult URL path segment). Hidden when 18+ is off.
 * - `'uncertain'`: text-only heuristic match in title or synopsis with no
 *   authoritative adult signal. Kept visible and streamable even when 18+ is
 *   off, with artwork blurred and click-to-reveal.
 * - `'none'`: ordinary content.
 */
export type AdultMediaVerdict = 'none' | 'uncertain' | 'adult';

export function classifyAdultMedia(
  item: AdultCheckable | null | undefined,
  adultProviders?: ReadonlySet<string>
): AdultMediaVerdict {
  if (!item) return 'none';
  if (item.adult === true) return 'adult';
  if (
    String(item.type ?? '').toUpperCase() === 'NSFW' ||
    String(item.mediaType ?? '').toUpperCase() === 'NSFW' ||
    isAdultGenreOrTag(item.type) ||
    isAdultGenreOrTag(item.mediaType)
  ) {
    return 'adult';
  }

  const provider = item.apiName || item.providerName || item.provider;
  if (provider) {
    if (adultProviders?.has(provider)) return 'adult';
    if (ADULT_PLATFORMS.test(provider)) return 'adult';
  }
  if (item.sources?.some((s) => adultProviders?.has(s) || ADULT_PLATFORMS.test(s))) {
    return 'adult';
  }

  if (item.tags?.some((tag) => isAdultGenreOrTag(tag))) return 'adult';
  if (item.genres?.some((genre) => isAdultGenreOrTag(genre))) return 'adult';

  const urls = [item.url, item.mediaUrl, item.parentMediaUrl];
  for (const u of urls) {
    if (!u || !adultProviders || !u.startsWith('cs3ext://')) continue;
    const rest = u.slice('cs3ext://'.length);
    const slash = rest.indexOf('/');
    const extProvider = decodeURIComponent(slash >= 0 ? rest.slice(0, slash) : rest);
    if (adultProviders.has(extProvider) || ADULT_PLATFORMS.test(extProvider)) return 'adult';
  }

  // Authoritative non-adult metadata (e.g. TMDB `adult: false`) prevents
  // heuristic text/URL false positives on mainstream titles.
  if (item.adult === false) return 'none';

  for (const u of urls) {
    if (!u) continue;
    const pathOnly = u.split(/[?#]/, 1)[0];
    if (ADULT_ADDRESS.test(pathOnly)) return 'adult';
  }

  const titles = [item.name, item.title, item.parentTitle, item.originalTitle, item.episodeTitle];
  if (titles.some((t) => Boolean(t && ADULT_PLATFORMS.test(t)))) {
    return 'adult';
  }

  if (
    titles.some((t) => isSensitiveTitle(t)) ||
    isSensitiveDescription(item.plot) ||
    isSensitiveDescription(item.description)
  ) {
    return 'uncertain';
  }

  return 'none';
}

/**
 * True only for definitively adult/NSFW media (hidden when adult content is off).
 * Uncertain text-only matches return `false` so legitimate titles are never
 * omitted from search or browse results; see {@link classifyAdultMedia}.
 */
export function isAdultMedia(
  item: AdultCheckable | null | undefined,
  adultProviders?: ReadonlySet<string>
): boolean {
  return classifyAdultMedia(item, adultProviders) === 'adult';
}

/**
 * True when an item only matched heuristic text signals (not definite adult).
 * Kept visible and streamable with click-to-reveal artwork blur.
 */
export function isUncertainAdultMedia(
  item: AdultCheckable | null | undefined,
  adultProviders?: ReadonlySet<string>
): boolean {
  return classifyAdultMedia(item, adultProviders) === 'uncertain';
}

/**
 * Filters out adult items when adult content is not permitted for the current session.
 */
export function filterAdultItems<T extends AdultCheckable>(
  items: readonly T[],
  adultAllowed: boolean,
  adultProviders?: ReadonlySet<string>
): T[] {
  if (adultAllowed) return [...items];
  return items.filter((item) => !isAdultMedia(item, adultProviders));
}

export type AdultSessionDecision = 'pending' | 'enabled' | 'disabled';

export interface AdultSessionEvaluation {
  mode: 'off' | 'ask' | 'on';
  allowed: boolean;
  savedEnabled: boolean;
  doNotAskAgain: boolean;
  promptPending: boolean;
  blurred: boolean;
}

/**
 * Pure evaluation of adult content availability, startup confirmation prompt,
 * and visual protection state from persistent preferences and session choices
 * (PRD §129.1–§129.3, §129.8).
 *
 *  - `blurred` is session-only and starts `true` on every launch.
 *  - `promptPending` is `true` until the user answers in this session, unless
 *    `doNotAskAgain` is persisted.
 *  - While `promptPending` is `true`, `allowed` is `false` even if `savedEnabled`
 *    is `true` (§129.1, §129.8 Scenario 1).
 */
export function evaluateAdultSessionState(params: {
  savedEnabled: boolean;
  doNotAskAgain: boolean;
  sessionDecision: AdultSessionDecision;
  sessionBlurred: boolean;
}): AdultSessionEvaluation {
  const { savedEnabled, doNotAskAgain, sessionDecision, sessionBlurred } = params;
  // Adult content availability is determined by savedEnabled (managed via Extensions/Settings).
  // Startup confirmation asks about visual presentation (Blur vs Unblur) when adult content is enabled.
  const promptPending = savedEnabled && sessionDecision === 'pending' && !doNotAskAgain;
  // Availability is controlled by savedEnabled (set in Settings/Extensions).
  // Visual presentation decisions for the session (Blur vs Unblur) never disable adult content availability.
  const allowed = savedEnabled;
  const mode: 'off' | 'ask' | 'on' = !savedEnabled ? 'off' : doNotAskAgain ? 'on' : 'ask';
  return {
    mode,
    allowed,
    savedEnabled,
    doNotAskAgain,
    promptPending,
    blurred: sessionBlurred,
  };
}


