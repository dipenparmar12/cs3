import type { SitePlugin } from '../../src/types/plugin';
import { providerAdultKind } from '../../src/utils/adultContent.ts';
import { extensionHeldOff, type AllowedKeys } from '../../src/utils/defaultOff.ts';
import { normaliseLanguage } from './regions.ts';

/**
 * Which extensions a new install starts with, from each bundled repository.
 *
 * The first launch used to install the first twelve entries of each bundled
 * repository in whatever order its index listed them — which in the large
 * mixed repositories meant Hindi, Tamil, Indonesian and Turkish scrapers
 * ahead of English ones, and a new viewer's first search drawing on sites in
 * languages they do not watch. The Android app starts with nothing installed;
 * starting with extensions at all is this app's choice, so they should be the
 * ones a viewer would have picked.
 *
 * So the viewer's own language and English come first, "multi" and
 * undeclared after, and nothing else at all; within those, what the
 * maintainer calls working before beta before slow, and never anything they
 * have marked down. The rest of each repository is one click away in the
 * extensions screen.
 *
 * Pure, so the rule can be tested without a network or an Electron app.
 */

/** Upstream's status codes, ranked by what a first search should draw on. */
const STATUS_RANK: Record<number, number> = { 1: 0, 3: 1, 2: 2 };

export interface StarterPreferences {
  /** Language codes wanted, most wanted first. */
  languages: string[];
  /**
   * Keep every language, still ranking the wanted ones first. A repository
   * matched through the viewer's own region (PRD-54) is theirs whatever its
   * plugins' language tags say.
   */
  anyLanguage?: boolean;
  /**
   * Only plugins that name a wanted language. For another region's repository
   * (PRD-54 cross-region), where an undeclared or "multi" plugin is far more
   * likely to be in that region's language than in the viewer's.
   */
  strictLanguage?: boolean;
  allowAdult: boolean;
  limit: number;
  /**
   * At most this many from any one language. Without it the first language in
   * the ranking takes every slot: phisher98 lists more English extensions than
   * a repository's whole allowance, so an Indian viewer got no Tamil ones.
   */
  perLanguage?: number;
  /**
   * The viewer's allowances for video-platform extensions
   * (`src/utils/defaultOff.ts`); anything not in it is left out.
   */
  defaultOffAllowed?: AllowedKeys;
}

/** The viewer's own language first, then English: `en-IN` → `['en']`, `de-DE` → `['de', 'en']`. */
export function preferredLanguages(locale: string | undefined): string[] {
  const own = (locale ?? '').toLowerCase().split(/[-_]/)[0];
  return [...new Set([own, 'en'].filter(Boolean))];
}

/**
 * Whether a repository's declared language is one the viewer uses.
 *
 * The catalogue writes it as free text — "English", "German (DE)", "Hindi /
 * English", "Multilingual" — so it is read the way a person would read it: a
 * repository that names any wanted language, or serves several, qualifies.
 */
export function repositorySpeaks(declared: string | undefined, languages: string[]): boolean {
  const text = String(declared ?? '').toLowerCase();
  if (!text || /multi|global/.test(text)) return true;
  let names: Intl.DisplayNames | null = null;
  try {
    names = new Intl.DisplayNames(['en'], { type: 'language' });
  } catch {
    names = null;
  }
  return languages.some((code) => {
    if (!/^[a-z]{2,3}$/.test(code)) return false;
    const name = (names?.of(code) ?? '').toLowerCase();
    return (name !== '' && text.includes(name)) || new RegExp(`\\b${code}\\b`).test(text);
  });
}

export function isAdultPlugin(plugin: SitePlugin): boolean {
  return providerAdultKind(plugin.tvTypes) === 'adult';
}

const NOTHING_ALLOWED: AllowedKeys = new Set<string>();

/** A plugin's declared language as a code (`pt-br` → `pt`, `mx` → `es`); `null` = several or unsaid. */
function languageOf(plugin: SitePlugin): string | null {
  return normaliseLanguage(plugin.language);
}

/**
 * Every plugin a repository could start with, ranked, before any cap: what the
 * onboarding review lists, with the capped pick ticked.
 */
export function rankStarterCandidates(plugins: SitePlugin[], preferences: StarterPreferences): SitePlugin[] {
  return rankCandidates(plugins, preferences).map(({ plugin }) => plugin);
}

function rankCandidates(
  plugins: SitePlugin[],
  preferences: StarterPreferences
): Array<{ plugin: SitePlugin; language: number; code: string }> {
  const wanted = preferences.languages.map((code) => normaliseLanguage(code) ?? code.toLowerCase());
  const languageRank = (plugin: SitePlugin): number => {
    const language = languageOf(plugin);
    const index = language === null ? -1 : wanted.indexOf(language);
    if (index >= 0) return index;
    if (preferences.strictLanguage) return -1;
    if (language === null) return wanted.length;
    return preferences.anyLanguage ? wanted.length + 1 : -1;
  };

  return plugins
    .map((plugin, order) => ({ plugin, order, language: languageRank(plugin), code: languageOf(plugin) ?? '*' }))
    .filter(({ plugin, language }) => {
      if (!plugin?.url || !plugin?.internalName) return false;
      // The maintainer's own word that it is down: installing it would spend
      // the viewer's first minute on an empty result.
      if (Number(plugin.status) === 0) return false;
      if (!preferences.allowAdult && isAdultPlugin(plugin)) return false;
      // A video platform answers every search with noise; off until allowed.
      if (extensionHeldOff(plugin, preferences.defaultOffAllowed ?? NOTHING_ALLOWED)) return false;
      return language >= 0;
    })
    .sort(
      (a, b) =>
        a.language - b.language ||
        (STATUS_RANK[Number(a.plugin.status)] ?? 1) - (STATUS_RANK[Number(b.plugin.status)] ?? 1) ||
        a.order - b.order
    );
}

export function pickStarterPlugins(plugins: SitePlugin[], preferences: StarterPreferences): SitePlugin[] {
  const ranked = rankCandidates(plugins, preferences);
  const cap = preferences.perLanguage ?? Number.POSITIVE_INFINITY;
  const taken = new Map<string, number>();
  const picked: SitePlugin[] = [];
  for (const { plugin, code } of ranked) {
    if (picked.length >= preferences.limit) break;
    const count = taken.get(code) ?? 0;
    if (count >= cap) continue;
    taken.set(code, count + 1);
    picked.push(plugin);
  }
  return picked;
}
