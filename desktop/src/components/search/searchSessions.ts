/**
 * Searches kept running while the viewer moves on (concurrent search
 * sessions PRD, dpn, Dec 19).
 *
 * The search screen shows one search. Starting another used to stop it and
 * throw its results away; now the earlier one is *kept*: it carries on in the
 * Searches window (`SearchSessionsTray`), docked there as one row, or popped
 * out into its own small window, and comes back to the full screen with its
 * results, filters and progress as they were. The main process runs them all
 * on one shared pool of provider requests (`ProviderSearchQueue`), with the
 * one on screen first in line.
 *
 * This file is the pure half: which search is worth keeping, how many are
 * kept, where a pushed snapshot belongs, and the words and status a row
 * shows. Presentation lives in the tray; execution in `searchSession.ts`.
 */
import type { SearchSnapshot } from '../../../electron/searchSession';
import type { SearchOptions } from '../../types/api';
import type { SearchUiState } from '../../views/searchUiState';

/** Where a kept search is drawn: a row in the Searches window, or its own window. */
export type SessionPlace = 'docked' | 'floating';
/** The floating window's own states (same as `FloatingTrayView`). */
export type SessionView = 'collapsed' | 'open' | 'minimized';
export type SessionTone = 'busy' | 'paused' | 'failed' | 'done';

export interface KeptSearch {
  /** Stable for the row's life; the snapshot id changes when it is continued. */
  key: string;
  snapshot: SearchSnapshot;
  /** What the search box said (a picked suggestion keeps its year). */
  query: string;
  /** What it was run with, so Search again asks the same sources. */
  options?: SearchOptions;
  /** Its filters and open groups, as the viewer left them on the full screen. */
  ui: SearchUiState;
  error: string | null;
  startedAt: number;
  place: SessionPlace;
  view: SessionView;
  /** Which floating spot it took, so two windows do not open on top of each other. */
  slot?: number;
}

/** Kept searches beyond the one on screen. More would be a list nobody reads. */
export const MAX_KEPT_SEARCHES = 6;
/** Searches popped out into their own window at once; the rest stay docked. */
export const MAX_FLOATING_SEARCHES = 3;
/**
 * A search replaced this soon with nothing found yet was a correction ("dun"
 * then "dune"), not a search to keep. Measured against Enter, not keystrokes:
 * the box searches only when submitted.
 */
export const CORRECTION_MS = 4_000;

export function sameQuery(a: string, b: string): boolean {
  const fold = (value: string) => value.trim().replace(/\s+/g, ' ').toLocaleLowerCase();
  return fold(a) === fold(b);
}

/**
 * Whether the search on screen should be kept running when another replaces it.
 *
 * Not kept: no search, a saved copy (it is on disk already), the same question
 * asked again (a re-run, a retry, "search everywhere"), a search that finished
 * with nothing, and a correction made before anything came back.
 */
export function shouldKeep(
  current: { snapshot: SearchSnapshot | null; startedAt: number } | null,
  nextQuery: string,
  now: number,
): boolean {
  const snapshot = current?.snapshot;
  if (!snapshot || snapshot.id.startsWith('saved:')) return false;
  if (sameQuery(snapshot.query, nextQuery)) return false;
  if (snapshot.results.length > 0) return true;
  if (snapshot.done) return false;
  return now - current!.startedAt >= CORRECTION_MS;
}

const running = (entry: KeptSearch) => !entry.snapshot.done;

/**
 * Adds a kept search, newest last, and returns the ones that no longer fit.
 * The caller stops any of those still running.
 *
 * What goes first: the oldest finished search still docked, then the oldest
 * finished one anywhere, and only then the oldest running one. A window the
 * viewer popped out, or a search still working, is what they are watching.
 */
export function keepSearch(
  list: readonly KeptSearch[],
  entry: KeptSearch,
  limit = MAX_KEPT_SEARCHES,
): { list: KeptSearch[]; dropped: KeptSearch[] } {
  const next = [...list.filter((item) => item.key !== entry.key), entry];
  const dropped: KeptSearch[] = [];
  const pick = (test: (item: KeptSearch) => boolean) => {
    const index = next.findIndex((item) => item !== entry && test(item));
    if (index === -1) return false;
    dropped.push(...next.splice(index, 1));
    return true;
  };
  while (next.length > limit) {
    if (pick((item) => !running(item) && item.place === 'docked')) continue;
    if (pick((item) => !running(item))) continue;
    if (!pick(() => true)) break;
  }
  return { list: next, dropped };
}

/**
 * Where a pushed snapshot belongs. Returns the same list when it belongs to
 * none of them (it is the one on screen, or one already let go).
 */
export function routeSnapshot(list: readonly KeptSearch[], snapshot: SearchSnapshot): readonly KeptSearch[] {
  const index = list.findIndex((item) => item.snapshot.id === snapshot.id);
  if (index === -1) return list;
  const next = [...list];
  next[index] = { ...next[index], snapshot };
  return next;
}

/** A kept search asking the same question, so a second Enter brings it back instead of asking twice. */
export function findSameSearch(
  list: readonly KeptSearch[],
  query: string,
  options?: SearchOptions,
): KeptSearch | undefined {
  if (options?.refresh || options?.extend) return undefined;
  const providers = (value?: SearchOptions) => (value?.providers ? [...value.providers].sort().join('\u0000') : null);
  const exact = (value?: SearchOptions) => (value?.exact ? `${value.exact.title}|${value.exact.year ?? ''}|${value.exact.url ?? ''}` : null);
  return list.find((item) =>
    sameQuery(item.snapshot.query, query)
    && !item.snapshot.cancelled
    && providers(item.options) === providers(options)
    && exact(item.options) === exact(options));
}

/** The lowest floating spot free, or undefined when every one is taken. */
export function nextSlot(list: readonly KeptSearch[], limit = MAX_FLOATING_SEARCHES): number | undefined {
  const taken = new Set(list.filter((item) => item.place === 'floating').map((item) => item.slot));
  for (let slot = 0; slot < limit; slot++) if (!taken.has(slot)) return slot;
  return undefined;
}

export function sessionTone(snapshot: SearchSnapshot): SessionTone {
  if (!snapshot.done) return 'busy';
  if (snapshot.cancelled) return 'paused';
  const failed = snapshot.outcomes.length > 0 && snapshot.outcomes.every((outcome) => outcome.state === 'failed');
  return failed && snapshot.results.length === 0 ? 'failed' : 'done';
}

const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;

/** The second line of a row: what it found and where it is. */
export function sessionLine(snapshot: SearchSnapshot): string {
  const found = plural(snapshot.results.length, 'result');
  if (!snapshot.done) {
    return snapshot.total > 0 ? `${found} · ${snapshot.settled} of ${snapshot.total} sources checked` : `${found} · starting`;
  }
  if (snapshot.stoppedForRoom) return `${found} · paused so newer searches could run`;
  if (snapshot.cancelled) return `${found} · stopped`;
  if (snapshot.results.length === 0) return 'Nothing found';
  return `${found} · finished`;
}

/**
 * The short notice shown when a new search sets this one aside, so the
 * Searches window appearing in the corner explains itself.
 */
export function keptNotice(snapshot: SearchSnapshot, query: string): string {
  const name = `“${query.trim() || snapshot.query}”`;
  return snapshot.done
    ? `${name} is kept in the Searches window`
    : `Still searching ${name} in the Searches window`;
}

/** 0–100 while running, for the row's bar. */
export function sessionPercent(snapshot: SearchSnapshot): number {
  return snapshot.total > 0 ? Math.round((snapshot.settled / snapshot.total) * 100) : 0;
}

/** The Searches window's title line, status and pill number. */
export function trayState(snapshots: readonly SearchSnapshot[]): { summary: string; tone: SessionTone; count: number } {
  const busy = snapshots.filter((snapshot) => !snapshot.done).length;
  const results = snapshots.reduce((sum, snapshot) => sum + snapshot.results.length, 0);
  if (snapshots.length === 1) {
    const only = snapshots[0];
    return {
      summary: `“${only.query}” · ${plural(only.results.length, 'result')}${busy ? ' so far' : ''}`,
      tone: sessionTone(only),
      count: only.results.length,
    };
  }
  const tone: SessionTone = busy ? 'busy'
    : snapshots.some((snapshot) => snapshot.cancelled) ? 'paused'
      : 'done';
  return {
    summary: `${plural(snapshots.length, 'search', 'searches')}${busy ? ` · ${busy} running` : ''} · ${plural(results, 'result')}`,
    tone,
    count: results,
  };
}

/** The results a small window previews: posters first, then the rest, as the screen orders them. */
export function previewResults<T extends { posterUrl?: string; apiName?: string }>(
  results: readonly T[],
  hiddenProviders: readonly string[],
  limit: number,
): T[] {
  const shown = results.filter((item) => !item.apiName || !hiddenProviders.includes(item.apiName));
  return [...shown.filter((item) => item.posterUrl), ...shown.filter((item) => !item.posterUrl)].slice(0, limit);
}
