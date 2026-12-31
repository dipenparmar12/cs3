import type { SearchResponse } from '../types/api';

/**
 * Sorts a result set into what the viewer asked for, what is nearby, and noise.
 *
 * Extension providers do not all honour a query. Some scrape a search page;
 * others answer any request with a slice of their own catalogue, so a search for
 * "Rick and Morty" comes back carrying whatever that site happened to have on
 * its front page. Shown inline with the real matches, those rows are not merely
 * useless — they push the thing the user typed below the fold and make the whole
 * result set look wrong.
 *
 * Three groups, which is the distinction that actually exists:
 *
 *  1. **Chosen** — the viewer picked this work from the suggestion list, so its
 *     identity is known rather than guessed. There is nothing to rank here.
 *  2. **Matches** — the title contains what was typed. Expanded, because this is
 *     the answer to the question.
 *  3. **Also returned** — everything else. Collapsed, and kept rather than
 *     discarded: a provider that names a film differently ("Rick & Morty",
 *     a transliteration, a local release title) lands here, and throwing it away
 *     would lose real results to protect against noise.
 */

export type ResultGroupId = 'chosen' | 'possible' | 'matches' | 'otherWorks' | 'other';

export interface ResultGroup {
  id: ResultGroupId;
  label: string;
  items: SearchResponse[];
  /** Whether the group starts open. Only `otherWorks` and `other` do not. */
  defaultOpen: boolean;
}

/** Lowercase, accent-folded, unpunctuated, single-spaced — the form both sides are compared in. */
function normalise(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[‘’“”]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Words worth requiring a match on.
 *
 * One- and two-letter tokens are dropped: "of", "a" and "the" appear in most
 * titles ever made, so requiring them classifies nothing, and requiring *all*
 * words including them would reject "Rick and Morty" for a row called
 * "Rick & Morty".
 */
function significantWords(normalised: string): string[] {
  return normalised
    .split(' ')
    .filter((word) => word.length > 2);
}

const TRAILING_YEAR = /^(.*\S)\s+((?:19|20)\d{2})$/;

/** "spiderman" in "spider man 2": whole neighbouring words only, or "sintel" is found in "sin television". */
function joinsTo(haystack: string, joined: string): boolean {
  const words = haystack.split(' ');
  return words.some((_, start) => {
    let text = '';
    for (let at = start; at < words.length && text.length < joined.length; at += 1) text += words[at];
    return text === joined;
  });
}

function textMatches(haystack: string, needle: string): boolean {
  if (haystack.includes(needle)) return true;

  const compactNeedle = needle.replace(/ /g, '');
  if (compactNeedle.length >= 4 && (haystack.includes(compactNeedle) || joinsTo(haystack, compactNeedle))) return true;

  const words = significantWords(needle);
  if (words.length === 0) return false;

  const hits = words.filter(
    (word) => haystack.includes(word) || (word.length >= 4 && joinsTo(haystack, word))
  ).length;
  if (hits === words.length) return true;
  // "Rick and Morty: The Anime" against "rick and morty" is 3/3; a two-word
  // query needs both, and only longer queries get to lose one word.
  return words.length >= 3 && hits >= words.length - 1;
}

/**
 * Does this row plausibly answer the query?
 *
 * Deliberately generous. The cost of a near-miss landing in "also returned" is
 * that someone has to open one collapsed group; the cost of a real match landing
 * there is that they conclude the app cannot find their film. So a row qualifies
 * on any of: the whole query appearing in the title (with or without its release
 * year), every significant word appearing somewhere in it, or — for a multi-word
 * query — most of them.
 */
export function isRelevant(item: SearchResponse, query: string): boolean {
  const candidates = [item.name, item.originalTitle]
    .filter((value): value is string => Boolean(value))
    .map(normalise)
    .filter(Boolean);
  if (candidates.length === 0) return false;

  const needle = normalise(query);
  if (!needle) return !query.trim();

  for (const haystack of candidates) {
    const withYear = item.year !== undefined ? `${haystack} ${item.year}` : haystack;
    if (textMatches(withYear, needle)) return true;
  }

  // Queries like "Reva 2018" or "The Matrix (1999)" carry a release year that
  // providers rarely include in `item.name` (and often omit from `item.year`
  // too). When the trailing year does not contradict `item.year`, match on the
  // title portion alone.
  const yearMatch = needle.match(TRAILING_YEAR);
  if (yearMatch) {
    const [, titlePart, yearText] = yearMatch;
    const queryYear = Number(yearText);
    const yearCompatible = item.year === undefined || Math.abs(item.year - queryYear) <= 1;
    if (yearCompatible && candidates.some((haystack) => textMatches(haystack, titlePart))) {
      return true;
    }
  }

  return false;
}

const ARTICLE = /^(?:the|a|an) /;

/**
 * How close a matching row is: 0 is the title typed, 1 a title containing it,
 * 2 any other match. Providers answer in any order, so without this the film
 * asked for sat under whatever a faster site had with the same word in it.
 */
function distance(item: SearchResponse, needle: string): 0 | 1 | 2 {
  const [, untilYear, yearText] = needle.match(TRAILING_YEAR) ?? [];
  const names = [item.name, item.originalTitle].filter((name): name is string => Boolean(name)).map(normalise);
  const wanted = needle.replace(ARTICLE, '');
  const sameYear = item.year === undefined || Math.abs(item.year - Number(yearText)) <= 1;
  const isTitle = (name: string) => {
    const title = name.replace(ARTICLE, '');
    return title === wanted || title.match(TRAILING_YEAR)?.[1] === wanted
      || (sameYear && untilYear !== undefined && title === untilYear.replace(ARTICLE, ''));
  };
  if (names.some(isTitle)) return 0;
  return names.some((name) => name.includes(untilYear ?? needle)) ? 1 : 2;
}

/** Closest first; rows equally close stay in the order they arrived. */
function closestFirst(items: SearchResponse[], query: string): SearchResponse[] {
  const needle = normalise(query);
  if (!needle) return items;
  return items
    .map((item) => ({ item, at: distance(item, needle) }))
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
}

export function groupResults(items: SearchResponse[], query: string): ResultGroup[] {
  const chosen: SearchResponse[] = [];
  const possible: SearchResponse[] = [];
  const matches: SearchResponse[] = [];
  const otherWorks: SearchResponse[] = [];
  const other: SearchResponse[] = [];

  for (const item of items) {
    // `isExactMatch` is set by the main process when the row is the work the
    // viewer selected from suggestions. That is a statement about identity, not
    // about the text, so it outranks any title comparison. The other two marks
    // are the same kind of statement: "may be it" and "a namesake, not it".
    if (item?.isExactMatch) chosen.push(item);
    else if (item?.isPossibleMatch) possible.push(item);
    else if (item?.isOtherWork) otherWorks.push(item);
    else if (isRelevant(item, query)) matches.push(item);
    else other.push(item);
  }

  return [
    { id: 'chosen', label: 'Your selection', items: chosen, defaultOpen: true },
    { id: 'possible', label: 'Same title, no year given', items: possible, defaultOpen: true },
    { id: 'matches', label: 'Matching results', items: closestFirst(matches, query), defaultOpen: true },
    { id: 'otherWorks', label: 'Same title, other years', items: otherWorks, defaultOpen: false },
    { id: 'other', label: 'Also returned by these sources', items: other, defaultOpen: false },
  ].filter((group) => group.items.length > 0) as ResultGroup[];
}

/** Groups that start folded, behind a preview and a "Show all". */
export function isFoldedGroup(id: ResultGroupId): boolean {
  return id === 'other' || id === 'otherWorks';
}

/**
 * Whether the selection holds only the catalogue's own row for the pick: no
 * provider confirmed it. Opening that row still looks for sources by title
 * and year, so the page says so rather than looking like a dead end.
 */
export function onlyCatalogueRow(group: ResultGroup): boolean {
  return group.id === 'chosen' && group.items.every((item) => item.apiName === 'Catalogue');
}

/**
 * Whether a single group can be drawn as a bare grid without a section header.
 *
 * Non-matching results (`other`, `otherWorks`) must never bypass their collapsed disclosure,
 * even when they are the only group left (e.g. after filtering by a source
 * that returned only unrelated catalogue items).
 */
export function isBareGroup(groups: readonly ResultGroup[]): boolean {
  return groups.length === 1 && !isFoldedGroup(groups[0].id);
}
