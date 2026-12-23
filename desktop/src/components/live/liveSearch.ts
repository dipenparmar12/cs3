/**
 * What is looked for on the Live screen, and in which half of it.
 *
 * Held outside React because two places far apart show it: the box at the top
 * of the window, which is this screen's search while the screen is open, and
 * the lists themselves. The choice of TV, radio or both is kept over restarts;
 * the text until the app closes.
 */
import type { LiveKind } from '../../types/live.ts';

export type LiveScope = 'both' | LiveKind;

export interface LiveSearch {
  text: string;
  scope: LiveScope;
}

const SCOPE_KEY = 'live_scope';

export const LIVE_SCOPES: ReadonlyArray<{ value: LiveScope; label: string }> = [
  { value: 'both', label: 'TV & radio' },
  { value: 'tv', label: 'TV' },
  { value: 'radio', label: 'Radio' },
];

export const livePlaceholder = (scope: LiveScope): string =>
  ({ both: 'Search TV channels and radio stations', tv: 'Search TV channels', radio: 'Search radio stations' })[scope];

export const kindsOf = (scope: LiveScope): LiveKind[] => (scope === 'both' ? ['tv', 'radio'] : [scope]);
export const scopeOf = (kinds: readonly LiveKind[]): LiveScope => (kinds.length === 1 ? kinds[0] : 'both');

/** The chips under the search box, beside the film ones. None on is a film search. */
export const LIVE_CHIPS: ReadonlyArray<{ kind: LiveKind; label: string }> = [
  { kind: 'tv', label: 'TV channels' },
  { kind: 'radio', label: 'Radio' },
];

export const toggleKind = (kinds: readonly LiveKind[], kind: LiveKind): LiveKind[] =>
  LIVE_CHIPS.map((chip) => chip.kind).filter((each) => (each === kind ? !kinds.includes(each) : kinds.includes(each)));

let current: LiveSearch = { text: '', scope: 'both' };
let asked = false;
/** Chosen in this run: what was saved no longer matters. */
let chosen = false;
const listeners = new Set<() => void>();

export const getLiveSearch = (): LiveSearch => current;

export function setLiveSearch(change: Partial<LiveSearch>): void {
  const next = { ...current, ...change };
  if (next.text === current.text && next.scope === current.scope) return;
  if (next.scope !== current.scope) {
    chosen = true;
    void globalThis.window?.cloudstream?.setSetting?.(SCOPE_KEY, next.scope);
  }
  current = next;
  for (const listener of listeners) listener();
}

export function subscribeLiveSearch(listener: () => void): () => void {
  listeners.add(listener);
  if (!asked) {
    asked = true;
    void globalThis.window?.cloudstream?.getSetting?.(SCOPE_KEY, 'both').then((saved) => {
      const scope = LIVE_SCOPES.find(({ value }) => value === saved)?.value;
      if (chosen || !scope || scope === current.scope) return;
      current = { ...current, scope };
      for (const each of listeners) each();
    });
  }
  return () => {
    listeners.delete(listener);
  };
}
