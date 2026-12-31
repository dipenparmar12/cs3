/**
 * The one "Fix sources" window and the run behind it, for every screen.
 *
 * Search and a streaming service's page both open it, and it stays while the
 * viewer goes elsewhere, so its state belongs to neither. The run is the main
 * process's; this holds the last state it sent.
 */
import { useSyncExternalStore } from 'react';
import type { SourceFixState } from '../../../electron/cs3/sourceFixes';

interface Snapshot {
  /** The sources the window was opened for, or null when there is none. */
  open: readonly string[] | null;
  minimised: boolean;
  /** Null until something was fixed. */
  run: SourceFixState | null;
  /** Excluded since the search on screen ran, so its warning lets go of them at once. */
  excluded: ReadonlySet<string>;
}

let snapshot: Snapshot = { open: null, minimised: false, run: null, excluded: new Set() };
const listeners = new Set<() => void>();
let listening = false;

function set(patch: Partial<Snapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

const take = (run: SourceFixState) => set({ run: run.asked.length > 0 ? run : null });

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (!listening) {
    listening = true;
    window.cloudstream?.onSourceFix?.(take);
    // A reloaded window finds the run where it is.
    void window.cloudstream?.getSourceFix?.().then(take).catch(() => undefined);
  }
  return () => listeners.delete(listener);
}

export const useSourceFix = (): Snapshot => useSyncExternalStore(subscribe, () => snapshot);

export const sourceFix = {
  open: (providers: readonly string[]) => set({ open: [...providers], minimised: false }),
  minimise: (minimised: boolean) => set({ minimised }),
  close: () => set({ open: null, minimised: false }),
  start: async (providers: readonly string[]) => {
    const run = await window.cloudstream?.startSourceFix?.([...providers]);
    if (run) take(run);
  },
  stop: () => void window.cloudstream?.stopSourceFix?.().then(take),
  dismiss: () => void window.cloudstream?.dismissSourceFix?.().then(take),
  exclude: async (providers: readonly string[]) => {
    const result = await window.cloudstream?.excludeSources?.([...providers]);
    if (!result?.ok) throw new Error(result?.error ?? 'They could not be excluded.');
    set({ excluded: new Set([...snapshot.excluded, ...providers]) });
  },
};
