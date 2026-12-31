/**
 * Which repositories and extensions a viewer's regions call for — PRD-54.
 *
 * The first run used to choose from the hand-set `bundled` flag and the system
 * locale, so an Indian viewer on an `en-US` install got none of the Indian OTT
 * repositories and an Indonesian one got none of the Indonesian ones. Here the
 * repositories declare where their content is from and the viewer says where
 * theirs is from; the plan is the intersection. Nothing in this file names a
 * repository.
 *
 * Pure, so the rule can be tested without a network or an Electron app.
 */

import { isDefaultOffExtension, isDefaultOffProvider } from '../../src/utils/defaultOff.ts';

export type RegionId =
  | 'GLOBAL'
  | 'IN'
  | 'SEA'
  | 'CN'
  | 'JP'
  | 'KR'
  | 'EU'
  | 'NA'
  | 'LATAM'
  | 'ME'
  | 'AF'
  | 'ALL';

export interface Region {
  id: RegionId;
  label: string;
  /** ISO 639-1 codes the region's content is in. */
  languages: string[];
  /** ISO 3166 codes of the countries its name means, for channels and stations, which have a country. */
  countries?: string[];
}

export const REGIONS: Region[] = [
  { id: 'GLOBAL', label: 'Global (English & multilingual)', languages: ['en'] },
  {
    id: 'IN',
    label: 'India',
    languages: ['hi', 'ta', 'te', 'ml', 'kn', 'bn', 'gu', 'mr', 'pa', 'ur', 'or', 'as', 'ne', 'si'],
    countries: ['IN'],
  },
  { id: 'SEA', label: 'Southeast Asia', languages: ['id', 'ms', 'th', 'vi', 'tl', 'fil', 'my', 'km'], countries: ['ID', 'MY', 'TH', 'VN', 'PH', 'SG', 'MM', 'KH', 'LA', 'BN'] },
  { id: 'CN', label: 'China & Chinese-speaking', languages: ['zh'], countries: ['CN', 'TW', 'HK', 'MO'] },
  { id: 'JP', label: 'Japan', languages: ['ja'], countries: ['JP'] },
  { id: 'KR', label: 'Korea', languages: ['ko'], countries: ['KR'] },
  {
    id: 'EU',
    label: 'Europe',
    languages: ['de', 'fr', 'it', 'es', 'pt', 'nl', 'pl', 'ru', 'uk-ua', 'sv', 'no', 'da', 'fi', 'cs', 'el', 'ro', 'hu'],
    countries: ['DE', 'FR', 'IT', 'ES', 'PT', 'GB', 'IE', 'NL', 'BE', 'LU', 'AT', 'CH', 'PL', 'RU', 'UA', 'SE', 'NO', 'DK', 'FI', 'IS', 'CZ', 'SK', 'GR', 'RO', 'HU', 'BG', 'RS', 'HR', 'SI', 'BA', 'MK', 'AL', 'EE', 'LV', 'LT', 'CY', 'MT'],
  },
  { id: 'NA', label: 'North America', languages: ['en', 'es', 'fr'], countries: ['US', 'CA'] },
  { id: 'LATAM', label: 'Latin & South America', languages: ['es', 'pt'], countries: ['MX', 'BR', 'AR', 'CO', 'CL', 'PE', 'VE', 'EC', 'BO', 'PY', 'UY', 'CR', 'PA', 'GT', 'HN', 'SV', 'NI', 'DO', 'CU', 'PR'] },
  { id: 'ME', label: 'Middle East & Turkey', languages: ['ar', 'tr', 'fa', 'he', 'ku', 'az'], countries: ['TR', 'SA', 'AE', 'EG', 'IR', 'IL', 'IQ', 'SY', 'LB', 'JO', 'KW', 'QA', 'BH', 'OM', 'YE', 'AZ', 'PS'] },
  { id: 'AF', label: 'Africa', languages: ['sw', 'am', 'ha', 'yo', 'zu', 'af', 'ar', 'fr'], countries: ['NG', 'KE', 'ZA', 'ET', 'GH', 'TZ', 'UG', 'SN', 'CI', 'CM', 'CD', 'RW', 'MA', 'DZ', 'TN', 'LY', 'SD'] },
  { id: 'ALL', label: 'All regions', languages: [] },
];

const REGION_IDS = new Set<string>(REGIONS.map((region) => region.id));

/** A repository with no single home: English or multilingual content. */
export const GLOBAL_MARK = '*';

/** What `regions.ts` needs to know about a catalogue entry. */
export interface RegionalRepository {
  rawRepoUrl: string;
  name: string;
  language: string;
  regions?: string[];
  bundled?: boolean;
  adult?: boolean;
  verified?: boolean;
}

export function normaliseSelection(selection: readonly string[]): RegionId[] {
  return [...new Set(selection.map((id) => String(id).toUpperCase()))].filter((id): id is RegionId =>
    REGION_IDS.has(id)
  );
}

/**
 * The languages a selection watches. `null` means every language — `ALL` is a
 * mode, not a long list, so a language nobody has tabled yet is not dropped.
 */
export function wantedLanguages(selection: readonly RegionId[]): string[] | null {
  if (selection.includes('ALL')) return null;
  const languages = REGIONS.filter((region) => selection.includes(region.id)).flatMap((r) => r.languages);
  return [...new Set(languages)];
}

/**
 * The same languages, the viewer's own region first and English last.
 *
 * Order is a ranking wherever slots are limited, and the table order put
 * Global (English) first: an Indian viewer's shared repositories filled their
 * slots with English scrapers before a single Hindi or Tamil one was reached.
 */
export function rankedLanguages(selection: readonly RegionId[]): string[] | null {
  const wanted = wantedLanguages(selection);
  if (wanted === null) return null;
  const regional = regionalLanguages(selection);
  return [...new Set([...regional, ...wanted])];
}

/**
 * The selection's languages that are not the global English catalogue: what a
 * named region adds. Empty for Global (and North America, whose content is the
 * global English catalogue).
 */
export function regionalLanguages(selection: readonly RegionId[]): string[] {
  if (selection.includes('ALL')) return [];
  const languages = REGIONS.filter(
    (region) => selection.includes(region.id) && region.id !== 'GLOBAL' && region.id !== 'NA'
  ).flatMap((region) => region.languages);
  return [...new Set(languages)].filter((code) => code !== 'en');
}

/**
 * How extension and repository indexes spell a language, read as an ISO 639-1
 * code. The catalogue is written by dozens of maintainers: `hi`, `hi-IN`,
 * `Hindi`, `pt-br`, `mx` (Mexican Spanish), `jp`, `kr`, `fil`. Without this a
 * `pt-br` extension never matched a Portuguese viewer and 83 `mx` extensions
 * never matched a Spanish-speaking one.
 *
 * `uk` reads as English: in this corpus it is how the UK repositories tag
 * British English (44 of 44 extensions read on 2026-12-19), not Ukrainian.
 */
export const LANGUAGE_ALIASES: Record<string, string> = {
  eng: 'en', english: 'en', uk: 'en', gb: 'en', us: 'en',
  hin: 'hi', hindi: 'hi', hidhi: 'hi', tamil: 'ta', tam: 'ta', telugu: 'te', tel: 'te',
  malayalam: 'ml', mal: 'ml', kannada: 'kn', kan: 'kn', bengali: 'bn', bangla: 'bn', ben: 'bn',
  gujarati: 'gu', guj: 'gu', marathi: 'mr', mar: 'mr', punjabi: 'pa', pan: 'pa', urdu: 'ur', urd: 'ur',
  odia: 'or', oriya: 'or', assamese: 'as', nepali: 'ne', sinhala: 'si',
  spa: 'es', spanish: 'es', latino: 'es', castellano: 'es', mx: 'es',
  por: 'pt', portuguese: 'pt', br: 'pt',
  ger: 'de', deu: 'de', german: 'de', fre: 'fr', fra: 'fr', french: 'fr', ita: 'it', italian: 'it',
  'uk-ua': 'uk-ua', polish: 'pl', dutch: 'nl', romanian: 'ro', czech: 'cs', greek: 'el', russian: 'ru', ukrainian: 'uk-ua',
  hungarian: 'hu', swedish: 'sv', norwegian: 'no', danish: 'da', finnish: 'fi',
  ara: 'ar', arabic: 'ar', persian: 'fa', farsi: 'fa', turkish: 'tr', tur: 'tr', hebrew: 'he',
  azerbaijani: 'az', kurdish: 'ku',
  ind: 'id', indonesian: 'id', malay: 'ms', vietnamese: 'vi', vie: 'vi', thai: 'th', tha: 'th',
  fil: 'tl', filipino: 'tl', tagalog: 'tl', burmese: 'my', khmer: 'km',
  jp: 'ja', jpn: 'ja', japanese: 'ja', kr: 'ko', kor: 'ko', korean: 'ko', chinese: 'zh', chi: 'zh', zho: 'zh',
  swahili: 'sw', amharic: 'am', hausa: 'ha', yoruba: 'yo', zulu: 'zu', afrikaans: 'af',
};

/** Spellings that mean "several" or "not said": they match every viewer. */
const UNIVERSAL_LANGUAGES = new Set([
  '', 'multi', 'mul', 'multilingual', 'multi-language', 'universal', 'global', 'all', 'none', 'xx', 'null', 'undefined',
]);

/**
 * One declared language as a code, or `null` when it names no particular
 * language ("multi", "all", blank). `ukrainian` comes back as `uk-ua` so it
 * cannot be read as the English `uk`.
 */
export function normaliseLanguage(raw: string | null | undefined): string | null {
  const cleaned = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .trim();
  if (UNIVERSAL_LANGUAGES.has(cleaned)) return null;
  if (LANGUAGE_ALIASES[cleaned]) return LANGUAGE_ALIASES[cleaned];
  const base = cleaned.split(/[-_\s]/)[0];
  if (UNIVERSAL_LANGUAGES.has(base)) return null;
  return LANGUAGE_ALIASES[base] ?? base;
}

/**
 * Every language a declaration names ("Hindi / English" → `['hi', 'en']`),
 * or `null` when it names none in particular.
 */
export function languageCodes(raw: string | null | undefined): string[] | null {
  const codes = String(raw ?? '')
    .split(/[/,|&+;]+/)
    .map(normaliseLanguage)
    .filter((code): code is string => code !== null);
  return codes.length > 0 ? [...new Set(codes)] : null;
}

/** Whether a declaration is in one of `wanted`; one that names no language always is. */
export function speaksAny(raw: string | null | undefined, wanted: ReadonlySet<string>): boolean {
  const codes = languageCodes(raw);
  return codes === null || codes.some((code) => wanted.has(code));
}

/**
 * The regions a repository serves: its declaration, else derived from the
 * free-text `language` the catalogue (and every custom repository) carries.
 * "Multilingual", "Global" and plain English read as global; a named language
 * maps to every region that owns it.
 */
export function repositoryRegions(repo: Pick<RegionalRepository, 'regions' | 'language'>): string[] {
  if (repo.regions && repo.regions.length > 0) return repo.regions;
  const text = String(repo.language ?? '').toLowerCase();
  if (!text || /multi|global/.test(text) || /^\s*english\s*$/.test(text)) return [GLOBAL_MARK];

  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    names = null;
  }
  const found = new Set<string>();
  for (const region of REGIONS) {
    if (region.id === 'GLOBAL' || region.id === 'NA') continue;
    for (const code of region.languages) {
      const name = (names?.of(code) ?? '').toLowerCase();
      // Whole words: "Malayalam" must not read as Malay.
      const named = name !== '' && new RegExp(`\\b${name}\\b`).test(text);
      if (named || new RegExp(`\\(${code}\\)`).test(text)) found.add(region.id);
    }
  }
  return found.size > 0 ? [...found] : [GLOBAL_MARK];
}

/**
 * How a repository matched: through a named region the viewer chose, or only
 * through being global. The difference decides whether its extensions are
 * filtered by language — see {@link planRegionalSetup}.
 */
export type RepositoryMatch = 'regional' | 'global' | null;

export function matchRepository(
  repo: Pick<RegionalRepository, 'regions' | 'language'>,
  selection: readonly RegionId[]
): RepositoryMatch {
  const regions = repositoryRegions(repo);
  if (selection.includes('ALL')) return regions.some((r) => r !== GLOBAL_MARK) ? 'regional' : 'global';
  if (regions.some((r) => r !== GLOBAL_MARK && selection.includes(r as RegionId))) return 'regional';
  if (regions.includes(GLOBAL_MARK) && selection.includes('GLOBAL')) return 'global';
  return null;
}

export interface RegionalPlanEntry<R extends RegionalRepository> {
  repo: R;
  /**
   * Why it is in the plan.
   *
   * - `regional`: matched through a region the viewer named.
   * - `global`: a global (English or multilingual) repository.
   * - `language`: another region's repository, searched for extensions in the
   *   viewer's languages — German Providers carrying an English scraper.
   * - `available`: none of those. Added so it is one click away, nothing
   *   installed from it.
   */
  reason: 'regional' | 'global' | 'language' | 'available';
  /** Install starter extensions from it, not only add it. */
  install: boolean;
  /** Languages its starter extensions must be in, most wanted first; `null` = any. */
  languages: string[] | null;
  /**
   * Only extensions that name one of `languages`. For a repository that is not
   * the viewer's own, where an undeclared or "multi" extension is far more
   * likely to be in its home language than in the viewer's.
   */
  strict: boolean;
}

/**
 * Selection → what to add and what to install from (PRD-54 §5).
 *
 * - **Every** verified catalogue repository is **added**: cheap, reversible,
 *   and it puts the whole catalogue one click away. Adding is availability;
 *   it installs and enables nothing.
 * - Starter extensions are **installed** from a repository matched through a
 *   named region — in any language, because NetMirror tags its Netflix provider
 *   `en` and is still the Indian viewer's repository — and from a bundled
 *   global one, filtered to the selection's languages.
 * - An unbundled global repository is installed from only for the languages a
 *   named region adds (Hindi, Tamil, Telugu for India), and only extensions
 *   that declare one. The large shared packs carry most of the catalogue's
 *   Indian-language extensions (xr3ed: 32 Hindi; one aggregator: 58 Hindi and
 *   26 Tamil), and their English ones stay one click away: `bundled` is the
 *   claim the end-to-end harness drove it, and auto-installing twenty
 *   unverified English packs is the first run this app exists not to have.
 * - Adult repositories are added only when adult content is allowed and the
 *   selection matched them, and never installed from. Unverified (known-dead)
 *   repositories are left out.
 * - With `crossRegion`, every other repository is searched for extensions in
 *   the selection's languages: a regional repository's language is a summary
 *   of most of it, not all of it.
 */
export function planRegionalSetup<R extends RegionalRepository>(
  catalogue: readonly R[],
  selection: readonly RegionId[],
  options: { adultAllowed: boolean; crossRegion?: boolean; skip?: ReadonlySet<string> }
): RegionalPlanEntry<R>[] {
  const ranked = rankedLanguages(selection);
  const regional = regionalLanguages(selection);
  const plan: RegionalPlanEntry<R>[] = [];
  for (const repo of catalogue) {
    if (repo.verified === false) continue;
    if (repo.adult && !options.adultAllowed) continue;
    if (options.skip?.has(repo.rawRepoUrl)) continue;
    const match = matchRepository(repo, selection);
    if (repo.adult) {
      if (match) plan.push({ repo, reason: match, install: false, languages: ranked, strict: false });
      continue;
    }
    if (match === 'regional') {
      const isMultiRegion = repositoryRegions(repo).filter((r) => r !== GLOBAL_MARK).length > 1;
      plan.push({ repo, reason: 'regional', install: true, languages: isMultiRegion ? ranked : null, strict: false });
    } else if (match === 'global' && repo.bundled === true) {
      plan.push({ repo, reason: 'global', install: true, languages: ranked, strict: false });
    } else if (match === 'global' || (regional.length > 0 && repositoryRegions(repo).includes(GLOBAL_MARK))) {
      // A shared pack serves every region: its extensions in the languages a
      // named region adds are that region's, whether or not Global is ticked.
      const install = regional.length > 0;
      plan.push({ repo, reason: 'global', install, languages: install ? regional : ranked, strict: install });
    } else if (options.crossRegion && ranked && ranked.length > 0) {
      plan.push({ repo, reason: 'language', install: true, languages: ranked, strict: true });
    } else {
      plan.push({ repo, reason: 'available', install: false, languages: ranked, strict: true });
    }
  }
  // The viewer's own region's repositories first, so when two list the same
  // extension the regional copy is the one installed.
  const order: Record<RegionalPlanEntry<R>['reason'], number> = { regional: 0, global: 1, language: 2, available: 3 };
  return plan
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => order[a.entry.reason] - order[b.entry.reason] || a.index - b.index)
    .map(({ entry }) => entry);
}

/**
 * Installed catalogue repositories that matched only through regions the
 * viewer has just removed — offered for review, never acted on here. A
 * repository still covered by what remains is not named, and one the
 * catalogue does not know (a custom repository) never is.
 */
export function affectedByRemoval<R extends RegionalRepository>(
  installed: readonly R[],
  before: readonly RegionId[],
  after: readonly RegionId[]
): R[] {
  return installed.filter((repo) => matchRepository(repo, before) && !matchRepository(repo, after));
}

/** The region a computer's country is offered. */
const BY_COUNTRY: Record<string, RegionId> = {
  in: 'IN', pk: 'IN', bd: 'IN', lk: 'IN', np: 'IN',
  id: 'SEA', my: 'SEA', th: 'SEA', vn: 'SEA', ph: 'SEA', sg: 'SEA',
  cn: 'CN', tw: 'CN', hk: 'CN', jp: 'JP', kr: 'KR',
  us: 'NA', ca: 'NA', mx: 'LATAM', br: 'LATAM', ar: 'LATAM', co: 'LATAM', cl: 'LATAM', pe: 'LATAM',
  tr: 'ME', sa: 'ME', ae: 'ME', eg: 'ME', ir: 'ME', il: 'ME', iq: 'ME',
  ng: 'AF', ke: 'AF', za: 'AF', et: 'AF', gh: 'AF',
};

/**
 * The countries whose channels a selection opens on.
 *
 * A region is wider than what somebody watches: *Europe* on a German computer
 * is Germany first. So each region stands for the computer's own country when
 * that lies in it, and for all its countries when it does not (*India* on a
 * computer set to the United States is India). Global and All name no country,
 * which leaves the computer's.
 */
export function liveCountries(selection: readonly RegionId[], computer: string): string[] {
  const home = computer.toUpperCase();
  const chosen = REGIONS.filter((region) => selection.includes(region.id) && region.countries).flatMap((region) =>
    region.countries!.includes(home) || BY_COUNTRY[computer.toLowerCase()] === region.id ? [home] : region.countries!
  );
  return chosen.length > 0 ? [...new Set(chosen)] : home ? [home] : [];
}

/** The languages that go with them, in the words the channel lists use: the regions' own, else the computer's. */
export function liveLanguages(selection: readonly RegionId[], locale: string): string[] {
  const regional = regionalLanguages(selection);
  const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
  return (regional.length > 0 ? regional : [locale]).flatMap((tag) => {
    const code = tag.split(/[-_]/)[0]!.toLowerCase();
    const name = /^[a-z]{2,3}$/.test(code) ? names.of(code) : undefined;
    return name ? [name] : [];
  });
}

/**
 * The selection to offer before the viewer has made one, from the system
 * locale: `en-IN` → India + Global, `id-ID` → Southeast Asia + Global. The
 * country decides when it is a region's; otherwise the language does.
 */
export function suggestRegions(locale: string | undefined): RegionId[] {
  const [language = '', country = ''] = String(locale ?? '')
    .toLowerCase()
    .split(/[-_]/);
  let region: RegionId | undefined = BY_COUNTRY[country];
  if (!region && language && language !== 'en') {
    region = REGIONS.find((r) => r.id !== 'NA' && r.id !== 'GLOBAL' && r.languages.includes(language))?.id;
  }
  // North America's content is the global English catalogue; Global covers it.
  return region && region !== 'NA' ? [region, 'GLOBAL'] : ['GLOBAL'];
}

export interface RegionTreeProvider {
  name: string;
  lang?: string;
}

export interface RegionTreeExtension {
  internalName: string;
  name?: string;
  language?: string;
  providers: readonly RegionTreeProvider[];
}

export interface RegionTreeRepository {
  id?: string;
  url: string;
  language?: string;
  regions?: string[];
  extensions: readonly RegionTreeExtension[];
}

export interface RegionResetPlan {
  enableRepositories: string[];
  disableRepositories: string[];
  enableExtensions: string[];
  disableExtensions: string[];
  enableProviders: string[];
  disableProviders: string[];
}

/**
 * Computes which extensions and providers should be enabled or disabled for a
 * region selection ("Apply & reset to region defaults").
 *
 * Repositories are only ever enabled: availability is not activation, and a
 * repository holding nothing in the viewer's languages stays one click away
 * with its extensions switched off, rather than vanishing from the screen.
 * Multilingual extensions stay on when they carry any matching provider, while
 * their non-matching providers (Spanish when Hindi + English are selected) are
 * turned off.
 *
 * Video-platform extensions and providers (`src/utils/defaultOff.ts`) are left
 * alone either way: they are off by default and on only by the viewer's own
 * hand, and a reset is neither.
 */
export function planRegionReset(
  tree: readonly RegionTreeRepository[],
  selection: readonly RegionId[],
  crossRegion: boolean
): RegionResetPlan {
  const enableRepositories: string[] = [];
  const disableRepositories: string[] = [];
  const enableExtensions: string[] = [];
  const disableExtensions: string[] = [];
  const enableProviders: string[] = [];
  const disableProviders: string[] = [];

  const wanted = wantedLanguages(selection);
  const wantedSet = wanted ? new Set(wanted.flatMap((code) => languageCodes(code) ?? [])) : null;
  // `crossRegion` used to widen which repositories stayed on; repositories now
  // always stay on, and extensions are judged by their own language.
  void crossRegion;

  for (const repo of tree) {
    const repoKey = repo.id || repo.url;
    if (!repoKey) continue;
    enableRepositories.push(repoKey);

    for (const ext of repo.extensions) {
      if (isDefaultOffExtension({ internalName: ext.internalName, name: ext.name })) continue;
      if (wantedSet === null) {
        enableExtensions.push(ext.internalName);
        for (const prov of ext.providers) if (!isDefaultOffProvider(prov.name)) enableProviders.push(prov.name);
        continue;
      }
      if (ext.providers.length > 0) {
        let matchingProviders = 0;
        for (const prov of ext.providers) {
          if (isDefaultOffProvider(prov.name)) continue;
          const lang = prov.lang || ext.language || repo.language;
          if (speaksAny(lang, wantedSet)) {
            enableProviders.push(prov.name);
            matchingProviders++;
          } else {
            disableProviders.push(prov.name);
          }
        }
        if (matchingProviders > 0) enableExtensions.push(ext.internalName);
        else disableExtensions.push(ext.internalName);
      } else if (speaksAny(ext.language || repo.language, wantedSet)) {
        enableExtensions.push(ext.internalName);
      } else {
        disableExtensions.push(ext.internalName);
      }
    }
  }

  return {
    enableRepositories,
    disableRepositories,
    enableExtensions,
    disableExtensions,
    enableProviders,
    disableProviders,
  };
}
