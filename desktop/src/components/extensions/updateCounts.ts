/**
 * The Updates tab's tally (waiting, ignored, failed), which the tab reports up
 * to the Extensions screen for its badge.
 *
 * The report is an effect in the tab and a state change in the screen, so it
 * must settle: the screen keeps the object it has when the numbers are the
 * same (React then skips the render), and the tab reports when a number
 * changes, not when the screen hands it a new callback. With neither rule,
 * opening Updates looped until React stopped it with "Maximum update depth
 * exceeded" (2026-12-19).
 */
export interface UpdateCounts {
  pending: number;
  ignored: number;
  failed: number;
}

export const NO_UPDATE_COUNTS: UpdateCounts = { pending: 0, ignored: 0, failed: 0 };

export function sameUpdateCounts(a: UpdateCounts, b: UpdateCounts): boolean {
  return a.pending === b.pending && a.ignored === b.ignored && a.failed === b.failed;
}

/** For `setState(prev => …)`: the same object back when nothing changed, so nothing re-renders. */
export function settleUpdateCounts(prev: UpdateCounts, next: Partial<UpdateCounts>): UpdateCounts {
  const merged = { ...prev, ...next };
  return sameUpdateCounts(prev, merged) ? prev : merged;
}
