import { useLayoutEffect, useState, type RefObject } from 'react';

export interface GridView {
  /** Width of the grid, 0 until measured. */
  width: number;
  scrollTop: number;
  viewportHeight: number;
  /** The grid's top edge inside what scrolls. */
  gridTop: number;
  scroller: HTMLElement | null;
}

const EMPTY: GridView = { width: 0, scrollTop: 0, viewportHeight: 0, gridTop: 0, scroller: null };

/** Within two pixels is the same place: rounding must not redraw a list. */
const near = (a: number, b: number): boolean => Math.abs(a - b) < 2;

/**
 * Where a long grid stands in the screen's scroller (`.view-viewport`), for
 * `calculateVirtualWindow`. Read once a frame while scrolling, and when the
 * grid, the scroller or `itemCount` changes size.
 */
export function useGridWindow(ref: RefObject<HTMLElement | null>, itemCount: number): GridView {
  const [view, setView] = useState<GridView>(EMPTY);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const scroller = el.closest<HTMLElement>('.view-viewport');
    const read = () => {
      const { top } = el.getBoundingClientRect();
      const scrollTop = scroller ? scroller.scrollTop : window.scrollY;
      const next: GridView = {
        width: el.clientWidth,
        scrollTop,
        viewportHeight: scroller ? scroller.clientHeight : window.innerHeight,
        // Things above the grid change height without touching it, so this is read every time.
        gridTop: Math.round(top - (scroller?.getBoundingClientRect().top ?? 0) + scrollTop),
        scroller,
      };
      setView((last) => {
        const width = next.width || last.width; // hidden behind the player, it has none
        const gridTop = near(next.gridTop, last.gridTop) ? last.gridTop : next.gridTop;
        return width === last.width && gridTop === last.gridTop && scrollTop === last.scrollTop &&
          next.viewportHeight === last.viewportHeight && scroller === last.scroller
          ? last
          : { ...next, width, gridTop };
      });
    };
    read();

    let frame: number | null = null;
    const onScroll = () => {
      frame ??= requestAnimationFrame(() => {
        frame = null;
        read();
      });
    };
    const observer = new ResizeObserver(onScroll);
    observer.observe(el);
    if (scroller) observer.observe(scroller);
    const target: HTMLElement | Window = scroller ?? window;
    target.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      target.removeEventListener('scroll', onScroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [ref, itemCount]);

  return view;
}
