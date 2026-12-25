import type { SearchResponse } from '../types/api';

/**
 * The home banner: which titles it shows, whether it is shown, and the random pick.
 *
 * The banner used to be `sections[0].items[0]`, one title, always the first of
 * the catalogue's popular-films list. Cinemeta's list moves slowly at the top,
 * so the same film held the banner for weeks while the rows under it changed
 * daily; nothing was stale, the banner just never looked past position one.
 * It now rotates through the head of the row, starting somewhere different on
 * each visit, and the viewer can switch it off.
 *
 * Pure, so the rules that fail quietly are tested: a stored "hidden" that stops
 * being read (the banner returns every launch and the close button looks
 * broken), and a random pick that keeps landing on what is already on screen.
 */

/** How far down the row the banner looks: the head of "Trending now", not the tail. */
export const HERO_POOL = 8;

/** Seconds each title stays before the banner moves on. */
export const HERO_INTERVAL_MS = 9_000;

const HIDDEN_KEY = 'home_hero_hidden';

/**
 * Dispatched on `window` when the switch changes. Quick settings opens over
 * Home, so the banner can be switched on while Home is the screen underneath;
 * without the event it would stay hidden until Home was opened again.
 */
export const HERO_CHANGED_EVENT = 'cs3:home-hero-changed';

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

/**
 * The titles the banner rotates through.
 *
 * Titles with artwork first: a banner is a picture, and a card with no poster
 * draws as an empty dark box with a name in it. Titles without one are kept
 * only when nothing has artwork, so a catalogue with no posters still gets a
 * banner rather than none. Duplicates by address are dropped, since a
 * catalogue can list a film twice and the banner would show it twice running.
 */
export function heroCandidates(
  items: readonly SearchResponse[],
  limit: number = HERO_POOL
): SearchResponse[] {
  const seen = new Set<string>();
  const unique: SearchResponse[] = [];
  for (const item of items) {
    if (!item?.name || !item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    unique.push(item);
  }
  const withArt = unique.filter((item) => Boolean(item.posterUrl));
  return (withArt.length > 0 ? withArt : unique).slice(0, Math.max(0, limit));
}

/** A step through the banner, wrapping both ways. */
export function stepIndex(current: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  return (((current + delta) % length) + length) % length;
}

/**
 * One title at random, never the one named in `avoid` when there is another.
 *
 * `random` is injected so the test can pin it. De-duplicated by address, so a
 * title listed in three rows is not three times as likely as one listed once.
 */
export function pickRandom(
  items: readonly SearchResponse[],
  random: () => number = Math.random,
  avoid?: string
): SearchResponse | null {
  const seen = new Set<string>();
  const pool: SearchResponse[] = [];
  for (const item of items) {
    if (!item?.url || seen.has(item.url)) continue;
    seen.add(item.url);
    pool.push(item);
  }
  const choices = pool.length > 1 && avoid ? pool.filter((item) => item.url !== avoid) : pool;
  if (choices.length === 0) return null;
  const index = Math.min(choices.length - 1, Math.floor(random() * choices.length));
  return choices[index];
}

/** Whether the viewer closed the banner. Shown unless they did. */
export function readHeroHidden(storage: ReadableStorage | null | undefined): boolean {
  try {
    return storage?.getItem(HIDDEN_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeHeroHidden(storage: WritableStorage | null | undefined, hidden: boolean): void {
  try {
    storage?.setItem(HIDDEN_KEY, hidden ? 'true' : 'false');
  } catch {
    // A refused write still applies for this session; nothing to report.
  }
}
