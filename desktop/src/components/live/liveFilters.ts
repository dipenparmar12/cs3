/** The filters of the Live screen: what is kept, what is sent, and what the menus offer. Pure. */
import type { LiveChannel, LiveFilters, LiveOption, LiveOrder, LivePage, LiveQuery, LiveSourceOption } from '../../types/live.ts';

/** Who the viewer is: kept over restarts. */
export interface KeptFilters {
  countries: string[];
  languages: string[];
}
export const NOTHING_KEPT: KeptFilters = { countries: [], languages: [] };

/** How the screen is laid out: kept over restarts. */
export interface LiveLook {
  /** `guide` is there while a playlist names one; without it, that is the list. */
  layout: 'grid' | 'list' | 'guide';
  order: LiveOrder;
  /** What the groups beside the list are. */
  groups: GroupedBy;
}
export type GroupedBy = 'categories' | 'countries' | 'languages' | 'sources';
export const DEFAULT_LOOK: LiveLook = { layout: 'grid', order: 'region', groups: 'categories' };

export function readLook(saved: string): LiveLook {
  let kept: Partial<LiveLook> | null = null;
  try {
    kept = JSON.parse(saved || 'null');
  } catch {
    // Not ours any more: as it comes.
  }
  const one = <T extends string>(value: unknown, of: readonly T[]): T => of.find((each) => each === value) ?? of[0]!;
  return {
    layout: one(kept?.layout, ['grid', 'list', 'guide']),
    order: one(kept?.order, ['region', 'name', 'country']),
    groups: one(kept?.groups, ['categories', 'countries', 'languages', 'sources']),
  };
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
    return { countries: strings(kept.countries) ?? [], languages: strings(kept.languages) ?? [] };
  } catch {
    return { countries: country && country !== '-' ? [country] : [], languages: [] };
  }
}

export function queryOf(text: string, kept: KeptFilters, passing: PassingFilters, order: LiveOrder): LiveFilters & Pick<LiveQuery, 'text' | 'order'> {
  const words = text.trim();
  return {
    ...(words ? { text: words } : {}),
    order,
    // A name is looked for in every country, unless some are chosen for the search itself.
    countries: words ? passing.searchCountries : kept.countries,
    languages: kept.languages,
    categories: passing.categories,
    sources: passing.sources,
  };
}

/** Whether anything narrows the list. */
export const isNarrowed = (kept: KeptFilters, passing: PassingFilters): boolean =>
  kept.countries.length + kept.languages.length + passing.categories.length + passing.sources.length + passing.searchCountries.length > 0;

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
