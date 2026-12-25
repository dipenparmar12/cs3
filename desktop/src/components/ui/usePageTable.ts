/**
 * A table that is part of its page: the page scrolls, the table does not.
 *
 * Its bar (search, filters, selection) and its headings stick to the top of
 * the page's scroller, which only works while no ancestor in between scrolls.
 * So a table wider than the screen is not given a scrolling box: it is clipped
 * and moved by a scrollbar of its own, stuck to the foot of the window, where
 * it can be reached without scrolling to the end of a thousand rows. Shift and
 * the wheel, a sideways swipe and tabbing into a hidden cell move it too.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export function usePageTable(
  on: boolean,
  scroller: React.RefObject<HTMLDivElement | null>,
  table: React.RefObject<HTMLTableElement | null>,
  /** What the size depends on besides the elements themselves (the view: cards have no table). */
  key: unknown
) {
  const root = useRef<HTMLDivElement | null>(null);
  const stick = useRef<HTMLDivElement | null>(null);
  const bar = useRef<HTMLDivElement | null>(null);
  /** The table's own width while it does not fit, else 0. */
  const [wide, setWide] = useState(0);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (!on || !box) {
      setWide(0);
      return;
    }
    const measure = () => {
      root.current?.style.setProperty('--dt-stick', `${stick.current?.offsetHeight ?? 0}px`);
      const width = table.current?.offsetWidth ?? 0;
      // A few pixels are the last column's padding, not a reason for a bar.
      setWide(width > box.clientWidth + 8 ? width : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const node of [box, table.current, stick.current]) if (node) observer.observe(node);
    return () => observer.disconnect();
  }, [on, scroller, table, key]);

  const follow = useCallback(() => {
    if (table.current) table.current.style.left = `${-(bar.current?.scrollLeft ?? 0)}px`;
  }, [table]);
  useLayoutEffect(follow, [follow, wide, key]);

  useEffect(() => {
    const box = scroller.current;
    if (!wide || !box) return;
    // Not passive: a sideways wheel would otherwise move the page's history or nothing at all.
    const wheel = (event: WheelEvent) => {
      const across = event.shiftKey && !event.deltaX ? event.deltaY : event.deltaX;
      if (!bar.current || Math.abs(across) <= (event.shiftKey ? 0 : Math.abs(event.deltaY))) return;
      event.preventDefault();
      bar.current.scrollLeft += across;
    };
    const focus = (event: FocusEvent) => {
      const cell = (event.target as Element).closest('th, td')?.getBoundingClientRect();
      if (!cell || !bar.current) return;
      const frame = box.getBoundingClientRect();
      if (cell.left < frame.left) bar.current.scrollLeft += cell.left - frame.left;
      else if (cell.right > frame.right) bar.current.scrollLeft += Math.min(cell.right - frame.right, cell.left - frame.left);
    };
    box.addEventListener('wheel', wheel, { passive: false });
    box.addEventListener('focusin', focus);
    return () => {
      box.removeEventListener('wheel', wheel);
      box.removeEventListener('focusin', focus);
    };
  }, [wide, scroller]);

  return { root, stick, bar, wide, follow };
}
