/**
 * "Search with": providers picked for searches in this run of the app only.
 *
 * The scope picker in the navbar edits the *saved* configuration — profiles,
 * the draft, the default — and that configuration also governs source
 * discovery, streaming and downloads. Someone who only wants the next few
 * searches to ask the four providers they trust for a show had to rewrite that
 * configuration to get it, and then put it back.
 *
 * This is the other lever. A pick lives in renderer memory, travels on each
 * search as `SearchOptions.providers` (the per-search override the main
 * process already honours for OTT pages), and is gone when the window reloads
 * or the app restarts. The saved scope is never read or written here.
 *
 * Pure except for the tiny store at the bottom, so the rules are tested.
 */
import type { SearchOptions } from '../../types/api';

/** The parts of a per-source outcome this module reads. */
export interface OutcomeLike {
  id: string;
  name: string;
  kind: 'provider' | 'catalogue' | 'indexer';
  state: 'pending' | 'ok' | 'failed' | 'unsupported';
  count: number;
}

export interface PickChoice {
  name: string;
  /** Rows this provider gave the search on screen; absent when it was not asked. */
  count?: number;
  state?: OutcomeLike['state'];
  picked: boolean;
}

function uniq(values: readonly string[]): string[] {
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim().length > 0))];
}

/**
 * Adds the session pick to a search request when nothing more specific is set.
 *
 *  - A caller that names its own providers (an OTT page, a saved search run
 *    again under the scope it was saved with) keeps them.
 *  - A continuation (`extend`) inherits the previous search's providers in the
 *    main process, so adding them here would be redundant at best.
 *  - No pick, or an empty one, changes nothing: an empty `providers` array
 *    means "search nothing" to the main process, never "search everything".
 */
export function withSessionPick(
  options: SearchOptions | undefined,
  pick: readonly string[] | null
): SearchOptions | undefined {
  if (!pick || pick.length === 0) return options;
  if (options?.providers || options?.extend) return options;
  return { ...options, providers: [...pick] };
}

/**
 * True when this search ran on exactly the session pick.
 *
 * Compared against what was asked plus what was missing, because a picked
 * provider that has since been switched off moves from `providers` to
 * `missingProviders` without the search being any less "the pick".
 */
export function ranOnPick(
  scope: { active: boolean; providers: readonly string[]; missingProviders: readonly string[]; indexers: readonly string[] },
  pick: readonly string[] | null
): boolean {
  if (!pick || pick.length === 0 || !scope.active || scope.indexers.length > 0) return false;
  const asked = new Set([...scope.providers, ...scope.missingProviders]);
  const wanted = new Set(pick);
  if (asked.size !== wanted.size) return false;
  for (const name of wanted) if (!asked.has(name)) return false;
  return true;
}

/**
 * The rows of the "Search with" menu.
 *
 * Order is the whole usability of a list of hundreds: what this search found
 * comes first, most results first, so the providers worth keeping are the ones
 * already in view. Then anything already picked that did not answer, then
 * every other enabled provider by name. Catalogues and indexers are not
 * offered — the per-search override is a provider list.
 */
export function pickChoices(
  outcomes: readonly OutcomeLike[],
  enabled: readonly string[],
  picked: ReadonlySet<string>
): PickChoice[] {
  const asked = new Map<string, OutcomeLike>();
  for (const outcome of outcomes) {
    if (outcome.kind !== 'provider' || outcome.state === 'pending') continue;
    asked.set(outcome.name, outcome);
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });

  const answered = [...asked.values()]
    .filter((outcome) => outcome.count > 0)
    .sort((a, b) => b.count - a.count || byName(a.name, b.name));
  const seen = new Set(answered.map((outcome) => outcome.name));

  const rest = uniq([...picked, ...enabled, ...asked.keys()])
    .filter((name) => !seen.has(name))
    .sort((a, b) => Number(picked.has(b)) - Number(picked.has(a)) || byName(a, b));

  return [
    ...answered.map((outcome) => ({
      name: outcome.name,
      count: outcome.count,
      state: outcome.state,
      picked: picked.has(outcome.name),
    })),
    ...rest.map((name) => {
      const outcome = asked.get(name);
      return {
        name,
        count: outcome?.count,
        state: outcome?.state,
        picked: picked.has(name),
      };
    }),
  ];
}

/** The providers on screen that gave this search at least one row. */
export function answeredProviders(outcomes: readonly OutcomeLike[]): string[] {
  return outcomes
    .filter((outcome) => outcome.kind === 'provider' && outcome.state === 'ok' && outcome.count > 0)
    .sort((a, b) => b.count - a.count)
    .map((outcome) => outcome.name);
}

/** "Netflix", "Netflix · Prime", "Netflix · Prime +3". */
export function describePick(pick: readonly string[]): string {
  if (pick.length === 0) return 'No sources';
  if (pick.length <= 2) return pick.join(' · ');
  return `${pick.slice(0, 2).join(' · ')} +${pick.length - 2}`;
}

// --- the store -------------------------------------------------------------

let current: string[] | null = null;
const listeners = new Set<() => void>();

/** The pick, or null when searches use the saved sources. */
export function getSessionPick(): string[] | null {
  return current;
}

/** Replaces the pick. An empty list or null goes back to the saved sources. */
export function setSessionPick(providers: readonly string[] | null): void {
  const next = providers ? uniq(providers) : [];
  current = next.length > 0 ? next : null;
  for (const listener of listeners) listener();
}

export function subscribeSessionPick(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
