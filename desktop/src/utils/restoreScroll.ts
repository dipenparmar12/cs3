/** What {@link restoreScroll} uses of an element. */
export interface ScrollBox {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
  addEventListener(type: string, listener: () => void, options?: { passive: boolean }): void;
  removeEventListener(type: string, listener: () => void): void;
}

/** How long a screen may take to become as tall as it was. */
const PATIENCE_MS = 3_000;
const TOUCHES = ['wheel', 'pointerdown', 'keydown'];

/**
 * Puts a screen back where it was scrolled to.
 *
 * Two frames late, because the content does not exist yet when the state
 * changes. That was not enough on its own: Home sometimes draws its rows a
 * moment later, and on a page still 757 px tall "scroll to 420" stayed at 0. So
 * it tries again as the page grows, until it fits, the time is up or the viewer
 * moves the page. Returns a cancel for when another screen opens first.
 */
export function restoreScroll(
  box: () => ScrollBox | null,
  target: number,
  nextFrame: (run: () => void) => unknown = requestAnimationFrame,
  now: () => number = () => performance.now()
): () => void {
  const until = now() + PATIENCE_MS;
  let over = false;
  let watched: ScrollBox | null = null;
  const stop = () => {
    over = true;
    for (const type of TOUCHES) watched?.removeEventListener(type, stop);
    watched = null;
  };
  const attempt = (first: boolean) => {
    if (over) return;
    const element = box();
    if (!element) return stop();
    const fits = Math.max(0, element.scrollHeight - element.clientHeight) >= target;
    if (first || fits) element.scrollTop = target;
    if (fits || now() >= until) return stop();
    if (!watched) {
      watched = element;
      for (const type of TOUCHES) element.addEventListener(type, stop, { passive: true });
    }
    nextFrame(() => attempt(false));
  };
  nextFrame(() => nextFrame(() => attempt(true)));
  return stop;
}
