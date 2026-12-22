/** Filtering and counting a channel list held in memory. */
import type { LiveChannel, LiveOption, LivePage, LiveQuery } from '../../src/types/live.ts';

const plain = (text: string): string =>
  text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

/** One channel under one name, whatever quality or note a list adds to it: `Rai 1 (1080p) [Geo-blocked]`. */
export const channelKey = (name: string): string =>
  plain(name.replace(/[([][^)\]]*[)\]]/g, '')).replace(/[^\p{L}\p{N}+]/gu, '') || plain(name);

function count(values: Iterable<string>): LiveOption[] {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].map(([value, n]) => ({ value, count: n })).sort((a, b) => b.count - a.count);
}

/**
 * One page of `rows`, and the choices left beside it.
 *
 * Each choice is counted without itself but with the others, so no option on
 * screen leads to an empty list. A name is looked for in every country: someone
 * who types "France 24" while browsing Italy wants the channel.
 */
export function livePage(rows: LiveChannel[], query: LiveQuery): LivePage {
  const text = plain(query.text?.trim() ?? '');
  const named = text ? rows.filter((row) => plain(row.name).includes(text)) : rows;

  const countries = count(named.map((row) => row.country));
  const wanted = text ? '' : (query.country ?? '');
  const country = countries.some((option) => option.value === wanted) ? wanted : '';

  const inCountry = country ? named.filter((row) => row.country === country) : named;
  const inLanguage = (row: LiveChannel) => !query.language || row.language === query.language;
  const inCategory = (row: LiveChannel) =>
    !query.category || row.categories.includes(query.category);
  const matching = inCountry.filter((row) => inLanguage(row) && inCategory(row));

  return {
    channels: inOrder(matching, text).slice(0, query.limit),
    total: matching.length,
    country,
    countries,
    languages: count(inCountry.filter(inCategory).map((row) => row.language)),
    categories: count(inCountry.filter(inLanguage).flatMap((row) => row.categories)),
  };
}

/** By name; names that start with what was typed before names that contain it. */
function inOrder(rows: LiveChannel[], text: string): LiveChannel[] {
  const rank = (row: LiveChannel) => (text && !plain(row.name).startsWith(text) ? 1 : 0);
  return rows.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Several lists answered separately, as one. */
export function mergeLivePages(pages: LivePage[], query: LiveQuery): LivePage {
  if (pages.length === 1) return pages[0]!;
  const sum = (pick: (page: LivePage) => LiveOption[]) => {
    const totals = new Map<string, number>();
    for (const option of pages.flatMap(pick)) {
      totals.set(option.value, (totals.get(option.value) ?? 0) + option.count);
    }
    return [...totals]
      .map(([value, n]) => ({ value, count: n }))
      .sort((a, b) => b.count - a.count);
  };
  return {
    channels: inOrder(
      pages.flatMap((page) => page.channels),
      plain(query.text?.trim() ?? '')
    ).slice(0, query.limit),
    total: pages.reduce((total, page) => total + page.total, 0),
    country: pages.find((page) => page.country)?.country ?? '',
    countries: sum((page) => page.countries),
    languages: sum((page) => page.languages),
    categories: sum((page) => page.categories),
    pending: pages.some((page) => page.pending),
  };
}
