/**
 * An endless list, held as numbered pages.
 *
 * The list has its full length from the first answer, so the scrollbar is
 * honest and any place in it can be shown: what is on screen is asked for, and
 * the rest stays unasked. A directory that does not say how many it has grows
 * by one page at a time instead. Pure.
 */
import type { LiveChannel, LivePage } from '../../types/live.ts';

/** Rows in one page. The radio directory is asked 300 at a time, so three pages are one answer. */
export const PAGE = 100;
/** Places drawn after the last known row while there is more to come. */
const AHEAD = 24;

export interface LiveResults {
  revision: string;
  total: number;
  more: boolean;
  pages: ReadonlyMap<number, LiveChannel[]>;
  /** Everything a page says beside its rows, from the newest answer. */
  about: Omit<LivePage, 'channels' | 'offset' | 'total' | 'more' | 'revision'>;
}

const aboutOf = ({ region, near, options, guide, pending, failed }: LivePage): LiveResults['about'] => ({ region, near, options, guide, pending, failed });

export function firstResults(page: LivePage): LiveResults {
  return {
    revision: page.revision,
    total: page.total,
    more: Boolean(page.more),
    pages: new Map([[Math.floor(page.offset / PAGE), page.channels]]),
    about: aboutOf(page),
  };
}

/**
 * The results with one more page. One cut from another state of the list starts
 * them anew: rows of two states do not fit together, and what is in view is
 * asked for again.
 */
export function withPage(results: LiveResults | null, page: LivePage): LiveResults {
  if (!results || results.revision !== page.revision) return firstResults(page);
  const pages = new Map(results.pages);
  pages.set(Math.floor(page.offset / PAGE), page.channels);
  // A directory names what it has read so far, and an earlier page read less.
  const further = page.more !== undefined && page.total < results.total;
  return {
    revision: page.revision,
    total: further ? results.total : page.total,
    more: further ? results.more : Boolean(page.more),
    pages,
    about: aboutOf(page),
  };
}

/** Places to draw: every row there is, and a few beyond while there is more. */
export const placesIn = ({ total, more }: LiveResults): number => (more ? total + AHEAD : total);

export const channelAt = ({ pages }: LiveResults, index: number): LiveChannel | undefined =>
  pages.get(Math.floor(index / PAGE))?.[index % PAGE];

/** The pages that hold `[from, to)` and are not there yet. */
export function missingPages(results: LiveResults, from: number, to: number): number[] {
  const last = Math.min(to, placesIn(results)) - 1;
  const missing: number[] = [];
  for (let page = Math.floor(Math.max(0, from) / PAGE); page * PAGE <= last; page++) {
    if (!results.pages.has(page)) missing.push(page);
  }
  return missing;
}

/** The rows around one of them as far as they are loaded: what next and previous move through. */
export function neighbours(results: LiveResults, index: number, reach = 200): LiveChannel[] {
  const around: LiveChannel[] = [];
  for (let i = index; i >= Math.max(0, index - reach); i--) {
    const channel = channelAt(results, i);
    if (!channel) break;
    around.unshift(channel);
  }
  for (let i = index + 1; i <= index + reach; i++) {
    const channel = channelAt(results, i);
    if (!channel) break;
    around.push(channel);
  }
  return around;
}
