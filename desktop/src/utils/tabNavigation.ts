/**
 * Where the viewer is in each sidebar screen, kept while they are elsewhere.
 *
 * The app had one `selectedMedia` for all of them, and every sidebar click
 * cleared it: open *The Matrix* from Search, glance at History, come back to
 * Search — and the page you were reading was gone, replaced by the result grid
 * at the top, with nothing to say which result you had opened. Every other
 * screen lost its place the same way.
 *
 * So each screen ("tab") keeps its own stack of opened pages, like a browser
 * tab keeps its history, and a scroll position for each level of it:
 *
 *  - opening a title pushes onto the current screen's stack;
 *  - Back pops it and restores the scroll that level had;
 *  - switching screens changes nothing on either screen;
 *  - pressing the screen you are already on goes to its root, the way tapping
 *    the current tab does in every mobile app;
 *  - a new search empties Search's stack, because it is a new question.
 *
 * Pure, so the rules are tested rather than remembered.
 */
export interface TabNavigationState<T> {
  /** Opened pages per screen, oldest first. Absent means at the screen's root. */
  stacks: Record<string, T[]>;
}

export function emptyNavigation<T>(): TabNavigationState<T> {
  return { stacks: {} };
}

export function topOf<T>(state: TabNavigationState<T>, tab: string): T | null {
  const stack = state.stacks[tab];
  return stack && stack.length > 0 ? stack[stack.length - 1] : null;
}

export function depthOf<T>(state: TabNavigationState<T>, tab: string): number {
  return state.stacks[tab]?.length ?? 0;
}

export interface NavigationItem {
  name?: string;
  url?: string;
  imdbId?: string;
  year?: number;
  type?: string;
  alternates?: ReadonlyArray<{ url?: string }>;
}

const MOVIE_TYPES = new Set(['Movie', 'AnimeMovie']);
const SERIES_TYPES = new Set(['TvSeries', 'Anime', 'AsianDrama']);

function kindOf(type?: string): 'movie' | 'series' | undefined {
  if (!type) return undefined;
  if (MOVIE_TYPES.has(type)) return 'movie';
  if (SERIES_TYPES.has(type)) return 'series';
  return undefined;
}

function foldTitle(title?: string): string {
  if (!title) return '';
  return title
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function imdbIdOf(item: NavigationItem): string | undefined {
  const direct = item.imdbId?.trim().toLowerCase();
  if (direct) return direct;
  const fromUrl = item.url?.match(/\b(tt\d{6,})\b/i)?.[1]?.toLowerCase();
  return fromUrl || undefined;
}

function urlsOf(item: NavigationItem): string[] {
  const out: string[] = [];
  const main = item.url?.trim();
  if (main) out.push(main);
  if (item.alternates) {
    for (const alt of item.alternates) {
      const u = alt.url?.trim();
      if (u) out.push(u);
    }
  }
  return out;
}

/**
 * Whether two navigation targets describe the same title/detail page.
 *
 * Matches by URL (including merged alternates), IMDb id (explicit or embedded
 * in a `cs3meta://` URL), or exact folded title + year + media kind when IMDb
 * ids are not both present.
 */
export function isSameNavigationItem(a: NavigationItem, b: NavigationItem): boolean {
  if (a === b) return true;
  const aUrls = urlsOf(a);
  if (aUrls.length > 0) {
    const bUrls = urlsOf(b);
    for (const u of aUrls) {
      if (bUrls.includes(u)) return true;
    }
  }
  const aImdb = imdbIdOf(a);
  const bImdb = imdbIdOf(b);
  if (aImdb && bImdb) return aImdb === bImdb;

  const aTitle = foldTitle(a.name);
  const bTitle = foldTitle(b.name);
  if (!aTitle || aTitle !== bTitle) return false;
  if (!a.year || !b.year || a.year !== b.year) return false;
  const aKind = kindOf(a.type);
  const bKind = kindOf(b.type);
  if (aKind && bKind && aKind !== bKind) return false;
  return true;
}

export function push<T>(
  state: TabNavigationState<T>,
  tab: string,
  item: T,
  limit = 30,
  isSame: (a: T, b: T) => boolean = Object.is
): TabNavigationState<T> {
  const existing = state.stacks[tab] ?? [];
  const top = existing.length > 0 ? existing[existing.length - 1] : undefined;
  // Opening the page already in view must not add a duplicate entry — otherwise
  // pressing Back lands on the same content again.
  if (top !== undefined && isSame(top, item)) return state;
  // Also collapse any earlier occurrence of the same item in this tab's stack
  // so revisiting a title never leaves it in the back stack twice.
  const stack = [...existing.filter((entry) => !isSame(entry, item)), item];
  // A bounded history: a long session of related-title hopping must not grow
  // without end. The oldest pages go first, as in a browser.
  return { stacks: { ...state.stacks, [tab]: stack.slice(-limit) } };
}

export function pop<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  const stack = state.stacks[tab];
  if (!stack || stack.length === 0) return state;
  return { stacks: { ...state.stacks, [tab]: stack.slice(0, -1) } };
}

export function reset<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  if (!state.stacks[tab]?.length) return state;
  const stacks = { ...state.stacks };
  delete stacks[tab];
  return { stacks };
}

/** Scroll positions per screen and depth: `search:0` is the grid, `search:1` the first page opened. */
export function scrollKey(tab: string, depth: number): string {
  return `${tab}:${depth}`;
}
