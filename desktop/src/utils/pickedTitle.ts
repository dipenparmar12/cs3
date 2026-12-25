import type { ExactMedia, SearchSuggestion } from '../types/api';

/**
 * Turning a picked suggestion into the work a search is pinned to.
 *
 * Two things the pick used to lose:
 *
 *  - **The year.** The box was rewritten to the bare title, so "Dashavatar
 *    2008" became "Dashavatar" the moment the 2008 row was picked, and the
 *    year the viewer typed seemed to vanish.
 *  - **That the title is shared.** The dropdown had just shown Dashavatar
 *    1977, 2008 and 2025. A provider row called "Dashavatar" with no year could
 *    be any of them, so it cannot be counted as the pick; `ambiguous` tells the
 *    main process so before any catalogue there has answered.
 */

/** Lowercase, accent-folded, unpunctuated, without leading articles. */
function normalise(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\b(?:the|a|an)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function names(suggestion: SearchSuggestion): Set<string> {
  return new Set(
    [suggestion.title, suggestion.originalTitle, ...(suggestion.alternateTitles ?? [])]
      .filter((name): name is string => Boolean(name?.trim()))
      .map(normalise)
      .filter(Boolean)
  );
}

/** Catalogues disagree about a release year by one all the time; that is one work. */
const YEAR_TOLERANCE = 1;

/**
 * Is another row in the list a different work with the same name?
 *
 * Different means a year more than a year apart, or a different IMDb id. Two
 * rows that agree on both are the same work listed twice, not a namesake.
 */
export function hasNamesake(picked: SearchSuggestion, all: readonly SearchSuggestion[]): boolean {
  const mine = names(picked);
  if (mine.size === 0) return false;
  return all.some((other) => {
    if (other === picked) return false;
    if (other.url === picked.url && other.title === picked.title) return false;
    const theirs = names(other);
    if (![...theirs].some((name) => mine.has(name))) return false;
    if (picked.imdbId && other.imdbId) return picked.imdbId !== other.imdbId;
    if (picked.year === undefined || other.year === undefined) return false;
    return Math.abs(picked.year - other.year) > YEAR_TOLERANCE;
  });
}

export function exactFromSuggestion(
  suggestion: SearchSuggestion,
  all: readonly SearchSuggestion[]
): ExactMedia {
  return {
    title: suggestion.title,
    year: suggestion.year,
    type: suggestion.type,
    imdbId: suggestion.imdbId,
    url: suggestion.url,
    posterUrl: suggestion.posterUrl,
    ...(hasNamesake(suggestion, all) ? { ambiguous: true } : {}),
  };
}

/**
 * What the search box shows for a pinned search: the title and its year.
 *
 * Providers are still asked for the title alone (they match text, and most
 * find nothing for "Dashavatar 2008"); the year is what the results are held
 * to. A title that already carries the year as written is left as it is.
 */
export function pickedQueryText(title: string, year?: number): string {
  const trimmed = title.trim();
  if (year === undefined) return trimmed;
  if (new RegExp(`(^|\\D)${year}(\\D|$)`).test(trimmed)) return trimmed;
  return `${trimmed} ${year}`;
}
