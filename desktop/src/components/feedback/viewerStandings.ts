import { useEffect, useSyncExternalStore } from 'react';
import type { ViewerStanding } from '../../types/community';

export { describeStanding } from './standingText.ts';

/**
 * The viewer's thumbs, per provider, for every screen that shows them.
 *
 * One copy in the renderer, fetched once and refetched after any vote or
 * clear, so a thumbs-down in the player shows in the extension table without
 * each row asking the main process on its own. Only providers the viewer has
 * rated are listed; everything else is neutral.
 */

type Snapshot = ReadonlyMap<string, ViewerStanding>;

let current: Snapshot = new Map();
let loaded = false;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: Snapshot): void {
  current = next;
  for (const listener of listeners) listener();
}

/** Fetches the standings again and tells every subscriber. */
export function refreshViewerStandings(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const response = await window.cloudstream?.getViewerStandings?.();
      if (response?.ok) publish(new Map(response.standings.map((s) => [s.provider, s])));
      loaded = true;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** Puts one provider's new standing in place at once, without a round trip. */
export function updateViewerStanding(standing: ViewerStanding): void {
  const next = new Map(current);
  if (standing.up + standing.down === 0) next.delete(standing.provider);
  else next.set(standing.provider, standing);
  publish(next);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Every rated provider's standing, kept current. */
export function useViewerStandings(): Snapshot {
  const snapshot = useSyncExternalStore(subscribe, () => current);
  useEffect(() => {
    if (!loaded) void refreshViewerStandings();
  }, []);
  return snapshot;
}

/** Takes back every thumb on one provider. */
export async function clearViewerStanding(provider: string): Promise<boolean> {
  const response = await window.cloudstream?.clearProviderVotes?.(provider);
  if (!response?.ok || !response.standing) return false;
  updateViewerStanding(response.standing);
  return true;
}
