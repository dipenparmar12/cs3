import { useSyncExternalStore } from 'react';
import { getSessionPick, subscribeSessionPick } from './sessionSources';

/** The "Search with" pick, re-rendering whoever reads it when it changes. */
export function useSessionPick(): string[] | null {
  return useSyncExternalStore(subscribeSessionPick, getSessionPick, getSessionPick);
}
