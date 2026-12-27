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
 *  - Back pops it and restores the scroll that level had; Forward undoes Back,
 *    until another page is opened, as in a browser;
 *  - the sidebar opens a screen itself, never a page inside it (issue #109:
 *    Search showing last hour's film read as the wrong screen). The pages that
 *    were open wait in `forward`, and `left` says how many of them "Resume"
 *    puts back;
 *  - a new search empties Search's stack, because it is a new question.
 *
 * Pure, so the rules are tested rather than remembered.
 */
export interface TabNavigationState<T> {
  /** Opened pages per screen, oldest first. Absent means at the screen's root. */
  stacks: Record<string, T[]>;
  /** Pages stepped back from per screen, the next one first. */
  forward: Record<string, T[]>;
  /** How deep the viewer was when the sidebar took them to a screen's root. */
  left: Record<string, number>;
}

export function emptyNavigation<T>(): TabNavigationState<T> {
  return { stacks: {}, forward: {}, left: {} };
}

/** One screen changed; its entries are dropped when empty. */
function withTab<T>(state: TabNavigationState<T>, tab: string, stack: T[], forward: T[] = [], left = 0): TabNavigationState<T> {
  const next = { stacks: { ...state.stacks }, forward: { ...state.forward }, left: { ...state.left } };
  if (stack.length) next.stacks[tab] = stack; else delete next.stacks[tab];
  if (forward.length) next.forward[tab] = forward; else delete next.forward[tab];
  if (left) next.left[tab] = left; else delete next.left[tab];
  return next;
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
  return withTab(state, tab, stack.slice(-limit));
}

export function pop<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  const stack = state.stacks[tab];
  if (!stack || stack.length === 0) return state;
  return withTab(state, tab, stack.slice(0, -1), [stack[stack.length - 1], ...(state.forward[tab] ?? [])]);
}

/** Undoes `steps` of Back. */
export function advance<T>(state: TabNavigationState<T>, tab: string, steps = 1): TabNavigationState<T> {
  const ahead = state.forward[tab] ?? [];
  if (!ahead.length || steps < 1) return state;
  return withTab(state, tab, [...(state.stacks[tab] ?? []), ...ahead.slice(0, steps)], ahead.slice(steps));
}

/** The screen itself, with the pages open on it kept for {@link resume}. */
export function toRoot<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  const stack = state.stacks[tab];
  if (!stack?.length) return state;
  return withTab(state, tab, [], [...stack, ...(state.forward[tab] ?? [])], stack.length);
}

/** The page {@link resume} would show, or null when nothing was left open. */
export function leftPage<T>(state: TabNavigationState<T>, tab: string): T | null {
  return state.forward[tab]?.[(state.left[tab] ?? 0) - 1] ?? null;
}

/** Back to where the viewer was before the sidebar took them to the root. */
export function resume<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  return advance(state, tab, state.left[tab] ?? 0);
}

/** The offer to resume was declined. Forward still works. */
export function decline<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  return state.left[tab] ? withTab(state, tab, state.stacks[tab] ?? [], state.forward[tab]) : state;
}

export function reset<T>(state: TabNavigationState<T>, tab: string): TabNavigationState<T> {
  if (!state.stacks[tab]?.length && !state.forward[tab]?.length) return state;
  return withTab(state, tab, []);
}

/** Every page Back, Forward or Resume can still reach. */
export function reachable<T>(state: TabNavigationState<T>): Record<string, T[]> {
  const pages = { ...state.stacks };
  for (const [tab, ahead] of Object.entries(state.forward)) pages[tab] = [...(pages[tab] ?? []), ...ahead];
  return pages;
}

/** Scroll positions per screen and depth: `search:0` is the grid, `search:1` the first page opened. */
export function scrollKey(tab: string, depth: number): string {
  return `${tab}:${depth}`;
}
