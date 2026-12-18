/**
 * Overlays to bring back on Back.
 *
 * A window opened over a page (the "More from …" cast window) is not a page
 * of its own, so the per-screen stacks in `tabNavigation.ts` do not hold it.
 * When a title is opened from inside such a window, the window's state is
 * kept here against the page it sat over, and Back to that page opens it
 * again as it was, the way a browser's Back returns to the list you clicked
 * from rather than the page before it.
 *
 * Kept against the stack entry itself (by identity), not its depth: `push`
 * moves a title already in the stack to the top, which shifts every depth
 * above it. At a screen's root, where there is no entry, the anchor is the
 * screen's name.
 */

export type OverlayAnchor = object | `root:${string}`;

/** What an overlay opened over the page now in view on `tab` is kept against. */
export function overlayAnchor(top: object | null | undefined, tab: string): OverlayAnchor {
  return top ?? `root:${tab}`;
}

/** The overlay kept for `anchor`, removed: it is shown once, then the page is plain again. */
export function takeOverlay<V>(overlays: Map<OverlayAnchor, V>, anchor: OverlayAnchor): V | undefined {
  const value = overlays.get(anchor);
  overlays.delete(anchor);
  return value;
}

/**
 * Drops overlays whose page is no longer in any screen's history (popped,
 * pushed out by the history limit, or replaced), and the root overlays of
 * screens that were reset. Mutates and returns `overlays`.
 */
export function pruneOverlays<V>(
  overlays: Map<OverlayAnchor, V>,
  stacks: Readonly<Record<string, readonly object[] | undefined>>,
  resetTabs: readonly string[] = []
): Map<OverlayAnchor, V> {
  const live = new Set<object>();
  for (const stack of Object.values(stacks)) for (const entry of stack ?? []) live.add(entry);
  const reset = new Set(resetTabs.map((tab) => `root:${tab}`));
  for (const anchor of [...overlays.keys()]) {
    if (typeof anchor === 'string' ? reset.has(anchor) : !live.has(anchor)) overlays.delete(anchor);
  }
  return overlays;
}
