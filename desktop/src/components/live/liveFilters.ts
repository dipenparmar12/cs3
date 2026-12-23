/** The filters of the Live screen: what is kept, what is sent, and what the menus offer. Pure. */
import type { LiveChannel, LiveFilters, LiveOption, LivePage, LiveQuery, LiveSourceOption } from '../../types/live.ts';

/** Who the viewer is: kept over restarts. No countries is the viewer's region; an empty list, every country. */
export interface KeptFilters {
  countries?: string[];
  languages: string[];
}

/** What they want just now: kept until the app closes. */
export interface PassingFilters {
  categories: string[];
  sources: string[];
  /** For a search by name only, which starts out in every country. */
  searchCountries: string[];
}

export const NO_FILTERS: PassingFilters = { categories: [], sources: [], searchCountries: [] };

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined;

/** `country` is what the first version kept: one code, empty for every country, `-` for no choice. */
export function readKept(saved: string, country: string): KeptFilters {
  try {
    const kept = JSON.parse(saved) as Record<string, unknown>;
    return { countries: strings(kept.countries), languages: strings(kept.languages) ?? [] };
  } catch {
    return { countries: country === '-' ? undefined : country ? [country] : [], languages: [] };
  }
}

export function queryOf(text: string, kept: KeptFilters, passing: PassingFilters): Partial<LiveFilters> & Pick<LiveQuery, 'text'> {
  const words = text.trim();
  return {
    ...(words ? { text: words } : {}),
    countries: words ? (passing.searchCountries.length > 0 ? passing.searchCountries : undefined) : kept.countries,
    languages: kept.languages,
    categories: passing.categories,
    sources: passing.sources,
  };
}

/** Whether anything narrows the list beyond the viewer's region. */
export const isNarrowed = (kept: KeptFilters, passing: PassingFilters): boolean =>
  kept.countries !== undefined || kept.languages.length + passing.categories.length + passing.sources.length + passing.searchCountries.length > 0;

/** Choices of TV and radio as one; a choice in force that has nothing now stays, to be taken off. */
export function together(options: LiveOption[][], chosen: readonly string[]): LiveOption[] {
  const counts = new Map<string, number>();
  for (const { value, count } of options.flat()) counts.set(value, (counts.get(value) ?? 0) + count);
  for (const value of chosen) if (!counts.has(value)) counts.set(value, 0);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);
}

const ORIGINS: LiveSourceOption['origin'][] = ['yours', 'extension', 'open'];

/** Own playlists, then extensions, then the open lists, each by name. */
export function sourcesOf(pages: Array<Pick<LivePage, 'options'> | undefined>): LiveSourceOption[] {
  return pages
    .flatMap((page) => page?.options.sources ?? [])
    .sort((a, b) => ORIGINS.indexOf(a.origin) - ORIGINS.indexOf(b.origin) || a.name.localeCompare(b.name));
}

/** An extension's address can change with each reading; its name on its platform does not. */
export const sameChannel = (a: LiveChannel, b: LiveChannel): boolean =>
  a.url === b.url || (Boolean(a.from) && a.from === b.from && a.name === b.name);
