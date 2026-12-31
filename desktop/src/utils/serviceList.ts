/**
 * The streaming services window (issue #103): what its search, filters,
 * grouping and order make of the list. Kept apart from the drawing.
 */

export interface Service {
  id: string;
  name: string;
  accent: string;
  availability: 'ready' | 'disabled' | 'missing';
  /** The extension it comes from; absent for the few the app lists itself. */
  extension?: string;
  types?: string[];
  lang?: string;
  adult?: boolean;
  mixedAdult?: boolean;
  pinned?: boolean;
  /** Place among the services opened lately, 0 the latest. */
  recent?: number;
  hidden?: boolean;
}

export type ServiceGrouping = 'name' | 'type' | 'language' | 'extension';
export type ServiceOrder = 'name' | 'recent';

export interface ServiceFilters {
  query: string;
  types: string[];
  langs: string[];
  extensions: string[];
  adult: 'all' | 'hide' | 'only';
  showHidden: boolean;
}

export const NO_FILTERS: ServiceFilters = { query: '', types: [], langs: [], extensions: [], adult: 'all', showHidden: false };

/** Upstream `TvType` names, as a viewer would say them. */
const TYPE_LABELS: Record<string, string> = {
  Movie: 'Movies',
  TvSeries: 'TV series',
  Anime: 'Anime',
  AnimeMovie: 'Anime films',
  Cartoon: 'Cartoons',
  Documentary: 'Documentaries',
  AsianDrama: 'Asian drama',
  Live: 'Live TV',
  Torrent: 'Torrents',
  AudioBook: 'Audiobooks',
  Podcast: 'Podcasts',
  CustomMedia: 'Other',
  Others: 'Other',
  NSFW: 'Adult (18+)',
};
export const typeLabel = (type: string): string => TYPE_LABELS[type] ?? type;

const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'code' });
export function languageLabel(code: string): string {
  if (code === 'multi' || code === 'mul') return 'Multilingual';
  try {
    return languageNames.of(code) ?? code;
  } catch {
    return code.toUpperCase();
  }
}

const words = (text: string): string[] => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** "net" finds Netflix, "primev" Prime Video, "disney plus" Disney+; an extension, a type or a language counts too. */
export function matchesService(service: Service, query: string): boolean {
  const asked = words(query.replace(/\+/g, ' plus '));
  const name = words(service.name.replace(/\+/g, ' plus '));
  const about = [...name, ...words([service.extension ?? '', service.lang ? languageLabel(service.lang) : '', ...(service.types ?? []).map(typeLabel)].join(' '))];
  const joined = name.join('');
  return asked.every((word) => about.some((each) => each.startsWith(word)) || joined.includes(word));
}

/** Any of the choices within one filter, and all the filters together. */
export function filterServices(services: readonly Service[], filters: ServiceFilters): Service[] {
  return services.filter(
    (service) =>
      (filters.showHidden || !service.hidden) &&
      (filters.adult === 'all' || Boolean(service.adult) === (filters.adult === 'only')) &&
      (filters.types.length === 0 || (service.types ?? []).some((type) => filters.types.includes(typeLabel(type)))) &&
      (filters.langs.length === 0 || filters.langs.includes(service.lang ?? '')) &&
      (filters.extensions.length === 0 || filters.extensions.includes(service.extension ?? '')) &&
      matchesService(service, filters.query)
  );
}

/** Whether anything narrows the list. Showing the hidden ones adds to it. */
export const isNarrowed = ({ query, types, langs, extensions, adult }: ServiceFilters): boolean =>
  query.trim() !== '' || types.length > 0 || langs.length > 0 || extensions.length > 0 || adult !== 'all';

/** What a filter offers, with how many services each choice has; the most common first. */
export function serviceFacet(services: readonly Service[], values: (service: Service) => string[]): Array<{ value: string; count: number }> {
  const counts = new Map<string, number>();
  for (const service of services) for (const value of new Set(values(service))) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count || a.value.localeCompare(b.value));
}

export interface ServiceSection {
  heading: string;
  services: Service[];
}

const byName = (a: Service, b: Service) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base', numeric: true });
const byRecent = (a: Service, b: Service) => (a.recent ?? Number.MAX_SAFE_INTEGER) - (b.recent ?? Number.MAX_SAFE_INTEGER) || byName(a, b);

const headingsOf: Record<ServiceGrouping, (service: Service) => string[]> = {
  name: (service) => [/^\p{L}/u.test(service.name) ? service.name[0].toUpperCase() : '#'],
  // A service with films and series is under both.
  type: (service) => [...new Set((service.types ?? []).map(typeLabel))],
  language: (service) => (service.lang ? [languageLabel(service.lang)] : []),
  extension: (service) => (service.extension ? [service.extension] : []),
};
const OTHERS = 'Not stated';

/** The list under its headings. By name in the order last opened has none: a letter says nothing there. */
export function sectionsOf(services: readonly Service[], grouping: ServiceGrouping, order: ServiceOrder): ServiceSection[] {
  const sorted = [...services].sort(order === 'recent' ? byRecent : byName);
  if (grouping === 'name' && order === 'recent') return sorted.length > 0 ? [{ heading: '', services: sorted }] : [];
  const sections = new Map<string, Service[]>();
  for (const service of sorted) {
    const headings = headingsOf[grouping](service);
    for (const heading of headings.length > 0 ? headings : [OTHERS]) sections.set(heading, [...(sections.get(heading) ?? []), service]);
  }
  return [...sections]
    .map(([heading, list]) => ({ heading, services: list }))
    .sort((a, b) => Number(a.heading === OTHERS) - Number(b.heading === OTHERS) || a.heading.localeCompare(b.heading, 'en'));
}

/** The app opens nothing 18+ by itself, so what was opened there is not put on show in the sidebar. */
export const recentlyOpened = (services: readonly Service[], most: number): Service[] =>
  services.filter((service) => service.recent !== undefined && !service.pinned && !service.hidden && !service.adult).sort(byRecent).slice(0, most);

/**
 * The sidebar's streaming services: every non-hidden service by default, with
 * pinned ones first in their chosen order. Hiding a service removes it from
 * the sidebar without disabling its provider or excluding it from search.
 * 18+ services stay in the All Services dialog unless pinned or currently open.
 */
export function sidebarServices(services: readonly Service[], openId: string | null): Service[] {
  const pinned = services.filter((service) => service.pinned && !service.hidden);
  const rest = services.filter((service) => !service.pinned && !service.hidden && !service.adult);
  const list = [...pinned, ...rest];
  const open = services.find((service) => service.id === openId);
  return open && !list.includes(open) ? [...list, open] : list;
}
