import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SearchSnapshot } from '../../../electron/searchSession';
import { describeError } from '../../utils/errors';
import {
  keepSearch,
  nextSlot,
  routeSnapshot,
  type KeptSearch,
  type SessionView,
} from './searchSessions';

/**
 * How often a kept search's progress is drawn. The one on screen is drawn at
 * the main process's own pace (150 ms); a row in the corner needs far less.
 * A finished search is drawn at once.
 */
const KEPT_REDRAW_MS = 400;

export interface SearchSessions {
  kept: readonly KeptSearch[];
  /** Keeps a search running in the Searches window. */
  keep: (entry: Omit<KeptSearch, 'place' | 'view'> & Partial<Pick<KeptSearch, 'place' | 'view'>>) => void;
  /** Takes a search out of the window (to put it on the full screen). */
  take: (key: string) => KeptSearch | undefined;
  /** A pushed snapshot; true when it was one of the kept searches'. */
  route: (snapshot: SearchSnapshot) => boolean;
  stop: (key: string) => Promise<void>;
  resume: (key: string) => Promise<void>;
  searchAgain: (key: string) => Promise<void>;
  /** Stops it if it is still running, and lets it go. */
  close: (key: string) => void;
  float: (key: string) => void;
  dock: (key: string) => void;
  setView: (key: string, view: SessionView) => void;
  /** Lets every kept search go (incognito toggled, profile switch). */
  clear: () => void;
}

/**
 * The kept searches and what can be done to them, for `App` and the tray.
 * Pure decisions are in `searchSessions.ts`; this holds the state and makes
 * the calls.
 */
export function useSearchSessions(): SearchSessions {
  const [kept, setKept] = useState<readonly KeptSearch[]>([]);
  // The list as last changed, ahead of the render: every change is made from
  // it and written to both, so two changes in one tick never lose each other.
  const keptRef = useRef(kept);
  const commit = useCallback((next: readonly KeptSearch[]) => {
    if (next === keptRef.current) return;
    keptRef.current = next;
    setKept(next);
  }, []);

  const pending = useRef(new Map<string, SearchSnapshot>());
  const timer = useRef<number | null>(null);
  const flush = useCallback(() => {
    timer.current = null;
    const snapshots = [...pending.current.values()];
    pending.current.clear();
    if (snapshots.length === 0) return;
    commit(snapshots.reduce((list, snapshot) => routeSnapshot(list, snapshot), keptRef.current));
  }, [commit]);
  useEffect(() => () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
  }, []);

  const update = useCallback((key: string, change: (entry: KeptSearch) => KeptSearch) => {
    commit(keptRef.current.map((entry) => (entry.key === key ? change(entry) : entry)));
  }, [commit]);

  const cancel = (snapshot: SearchSnapshot) => {
    if (!snapshot.done) void window.cloudstream?.cancelSearch(snapshot.id);
  };

  const keep = useCallback<SearchSessions['keep']>((entry) => {
    const { list, dropped } = keepSearch(keptRef.current, { place: 'docked', view: 'collapsed', ...entry });
    for (const item of dropped) cancel(item.snapshot);
    commit(list);
  }, [commit]);

  const take = useCallback((key: string) => {
    const entry = keptRef.current.find((item) => item.key === key);
    if (!entry) return undefined;
    // Its latest progress, even if the redraw had not caught up yet.
    const latest = pending.current.get(entry.snapshot.id);
    pending.current.delete(entry.snapshot.id);
    commit(keptRef.current.filter((item) => item.key !== key));
    return latest ? { ...entry, snapshot: latest } : entry;
  }, [commit]);

  const route = useCallback((snapshot: SearchSnapshot) => {
    if (!keptRef.current.some((entry) => entry.snapshot.id === snapshot.id)) return false;
    pending.current.set(snapshot.id, snapshot);
    if (snapshot.done) {
      if (timer.current !== null) window.clearTimeout(timer.current);
      flush();
    } else if (timer.current === null) {
      timer.current = window.setTimeout(flush, KEPT_REDRAW_MS);
    }
    return true;
  }, [flush]);

  const stop = useCallback(async (key: string) => {
    const entry = keptRef.current.find((item) => item.key === key);
    if (!entry || entry.snapshot.done) return;
    const response = await window.cloudstream?.cancelSearch(entry.snapshot.id);
    const snapshot = response?.snapshot;
    if (snapshot) update(key, (item) => (item.snapshot.id === snapshot.id ? { ...item, snapshot } : item));
  }, [update]);

  /** A continuation: same rows on screen, a new id from the main process (or the same one when it joined). */
  const continueWith = useCallback(async (key: string, run: (entry: KeptSearch) => ReturnType<NonNullable<typeof window.cloudstream>['startSearch']>) => {
    const entry = keptRef.current.find((item) => item.key === key);
    if (!entry || !window.cloudstream) return;
    update(key, (item) => ({ ...item, error: null }));
    try {
      const { snapshot, error } = await run(entry);
      if (snapshot) {
        update(key, (item) => ({
          ...item,
          snapshot: snapshot.id === item.snapshot.id
            ? { ...item.snapshot, total: snapshot.total, remainingProviders: snapshot.remainingProviders, outcomes: snapshot.outcomes }
            : { ...item.snapshot, id: snapshot.id, done: false, cancelled: false, stoppedForRoom: undefined, emptyReason: undefined },
        }));
      } else if (error) {
        update(key, (item) => ({ ...item, error }));
      }
    } catch (error) {
      update(key, (item) => ({ ...item, error: describeError(error) }));
    }
  }, [update]);

  const resume = useCallback((key: string) => continueWith(key, (entry) =>
    window.cloudstream!.startSearch(entry.snapshot.query, { extend: { id: entry.snapshot.id, count: 'resume' }, concurrent: true })), [continueWith]);

  const searchAgain = useCallback((key: string) => continueWith(key, (entry) =>
    window.cloudstream!.startSearch(entry.snapshot.query, { ...entry.options, extend: undefined, refresh: true, concurrent: true })), [continueWith]);

  const close = useCallback((key: string) => {
    const entry = take(key);
    if (entry) cancel(entry.snapshot);
  }, [take]);

  const float = useCallback((key: string) => {
    const slot = nextSlot(keptRef.current);
    if (slot === undefined) return;
    update(key, (item) => ({ ...item, place: 'floating', view: 'open', slot }));
  }, [update]);

  const dock = useCallback((key: string) => {
    update(key, (item) => ({ ...item, place: 'docked', view: 'collapsed', slot: undefined }));
  }, [update]);

  const setView = useCallback((key: string, view: SessionView) => update(key, (item) => ({ ...item, view })), [update]);

  const clear = useCallback(() => {
    for (const entry of keptRef.current) cancel(entry.snapshot);
    pending.current.clear();
    commit([]);
  }, [commit]);

  return useMemo(
    () => ({ kept, keep, take, route, stop, resume, searchAgain, close, float, dock, setView, clear }),
    [kept, keep, take, route, stop, resume, searchAgain, close, float, dock, setView, clear]
  );
}
