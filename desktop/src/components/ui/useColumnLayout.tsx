/**
 * Column order and widths for `DataTable`'s table view: drag a heading to move
 * its column, drag the edge of a heading to resize it, double-click that edge
 * to fit the column to its contents, fold a column to a narrow strip and open
 * it again. Everything is also reachable from the keyboard and from each
 * column's menu, and the result is remembered per table.
 *
 * The rules are pure and tested in `utils/columnLayout.ts`; this file holds
 * the pointer and keyboard handling. During a drag nothing in the table
 * re-renders per frame: the floating heading, the drop line and a column's
 * live width are moved directly, and React only hears the result.
 */
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { GripVertical } from 'lucide-react';
import {
  COLLAPSED_WIDTH,
  DEFAULT_COLUMN_WIDTH,
  clampWidth,
  columnWidth,
  dropTarget,
  keyedWidth,
  readCollapsed,
  readOrder,
  readWidths,
  reconcileOrder,
  sameOrder,
  stepColumn,
  type HeadingBox,
} from '../../utils/columnLayout';

/** Press and hold this long and the heading lifts, even before the pointer moves. */
const HOLD_MS = 320;
/** Moving this far with the button down starts a drag at once. */
const DRAG_SLOP = 5;
/** The tick column's width once the layout is frozen. */
export const CHECK_COLUMN_PX = 36;
/** Within this distance of the table's left or right edge a drag scrolls it. */
const SCROLL_EDGE = 48;

export type MoveTo = -1 | 1 | 'start' | 'end';

interface Options {
  /** Every column id, in the table's own order. */
  ids: readonly string[];
  /** Ids of the columns shown now. */
  shown: readonly string[];
  labelOf: (id: string) => string;
  read: (part: string) => string | null;
  write: (part: string, value: string | null) => void;
  scroller: React.RefObject<HTMLDivElement | null>;
  /** What moves the table sideways, when that is not the scroller itself (`usePageTable.ts`). */
  sideways?: React.RefObject<HTMLDivElement | null>;
}

interface DragState {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
  grabX: number;
  width: number;
  started: boolean;
  timer: number;
  next: string[] | null;
  th: HTMLElement;
  frame: number;
}

const rootClass = (name: string, on: boolean) => document.documentElement.classList.toggle(name, on);

export function useColumnLayout({ ids, shown, labelOf, read, write, scroller, sideways }: Options) {
  const [savedOrder, setSavedOrder] = useState<string[]>(() => readOrder(read('order'), ids));
  const order = useMemo(() => reconcileOrder(savedOrder, ids), [savedOrder, ids]);
  const [widths, setWidths] = useState<Record<string, number>>(() => readWidths(read('widths'), ids));
  const [collapsed, setCollapsed] = useState<string[]>(() => readCollapsed(read('collapsed'), ids));
  const [dragging, setDragging] = useState<string | null>(null);
  const [moved, setMoved] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const sized = Object.keys(widths).length > 0 || collapsed.length > 0;

  const table = useRef<HTMLTableElement | null>(null);
  const ghost = useRef<HTMLDivElement | null>(null);
  const line = useRef<HTMLDivElement | null>(null);
  const drag = useRef<DragState | null>(null);
  const suppressClick = useRef(false);
  const focusAfter = useRef<{ id: string; part: 'head' | 'resize' } | null>(null);

  const commitOrder = useCallback(
    (next: string[]) => {
      setSavedOrder(next);
      write('order', sameOrder(next, ids) ? null : JSON.stringify(next));
    },
    [ids, write]
  );
  const commitWidths = useCallback(
    (next: Record<string, number>) => {
      setWidths(next);
      write('widths', Object.keys(next).length ? JSON.stringify(next) : null);
    },
    [write]
  );
  const commitCollapsed = useCallback(
    (next: string[]) => {
      setCollapsed(next);
      write('collapsed', next.length ? JSON.stringify(next) : null);
    },
    [write]
  );

  // Handlers registered on window read the newest values through this ref.
  const live = useRef({ order, shown, widths, collapsed, sized, labelOf, commitOrder });
  live.current = { order, shown, widths, collapsed, sized, labelOf, commitOrder };

  const heading = (id: string) =>
    table.current?.querySelector<HTMLTableCellElement>(`thead th[data-col="${CSS.escape(id)}"]`) ?? null;

  const boxes = (): HeadingBox[] =>
    [...(table.current?.querySelectorAll<HTMLTableCellElement>('thead th[data-col]') ?? [])].map((th) => {
      const rect = th.getBoundingClientRect();
      return { id: th.dataset.col ?? '', left: rect.left, right: rect.right };
    });

  /**
   * The widths to change from. A table still in the browser's own layout is
   * measured as drawn, so the first resize moves one edge and nothing else.
   */
  const frozen = useCallback((): Record<string, number> => {
    const now = live.current;
    if (now.sized) {
      const base = { ...now.widths };
      for (const id of now.shown) base[id] ??= DEFAULT_COLUMN_WIDTH;
      return base;
    }
    const base: Record<string, number> = {};
    for (const id of now.shown) {
      const th = heading(id);
      base[id] = clampWidth(th ? th.getBoundingClientRect().width : DEFAULT_COLUMN_WIDTH);
    }
    return base;
  }, []);

  /** Each column's width with nothing wrapped and nothing cut: what "fit" means. */
  const natural = useCallback((wanted: readonly string[]): Record<string, number> => {
    const node = table.current;
    const result: Record<string, number> = {};
    if (!node) return result;
    node.classList.add('dt__table--measuring');
    try {
      for (const id of wanted) {
        const th = heading(id);
        // A pixel of slack: sub-pixel text measured at x.4 would otherwise wrap at x.
        if (th) result[id] = clampWidth(Math.ceil(th.getBoundingClientRect().width) + 1);
      }
    } finally {
      node.classList.remove('dt__table--measuring');
    }
    return result;
  }, []);

  const say = (text: string) => setAnnouncement((prev) => (prev === text ? `${text}\u00a0` : text));
  const flashMoved = (id: string) => setMoved(id);
  useEffect(() => {
    if (!moved) return;
    const timer = window.setTimeout(() => setMoved(null), 900);
    return () => window.clearTimeout(timer);
  }, [moved]);

  const positionOf = (next: readonly string[], id: string) => {
    const visible = next.filter((each) => live.current.shown.includes(each));
    return `${visible.indexOf(id) + 1} of ${visible.length}`;
  };

  const move = useCallback(
    (id: string, to: MoveTo, refocus = false) => {
      const now = live.current;
      const next = stepColumn(now.order, now.shown, id, to);
      const label = now.labelOf(id);
      if (sameOrder(next, now.order)) {
        say(`${label} is already ${to === -1 || to === 'start' ? 'first' : 'last'}`);
        return;
      }
      if (refocus) focusAfter.current = { id, part: 'head' };
      commitOrder(next);
      flashMoved(id);
      say(`${label} moved to column ${positionOf(next, id)}`);
    },
    [commitOrder]
  );

  const fit = useCallback(
    (id: string) => {
      if (live.current.collapsed.includes(id)) return;
      const base = frozen();
      const width = natural([id])[id];
      if (width === undefined) return;
      commitWidths({ ...base, [id]: width });
      say(`${live.current.labelOf(id)} fitted to its contents, ${width} pixels`);
    },
    [commitWidths, frozen, natural]
  );

  const fitAll = useCallback(() => {
    const now = live.current;
    const base = frozen();
    const fits = natural(now.shown.filter((id) => !now.collapsed.includes(id)));
    commitWidths({ ...base, ...fits });
    say('Every column fitted to its contents');
  }, [commitWidths, frozen, natural]);

  const setCollapsedFor = useCallback(
    (id: string, fold: boolean) => {
      const now = live.current;
      if (fold === now.collapsed.includes(id)) return;
      if (fold && !now.sized) commitWidths(frozen());
      focusAfter.current = { id, part: 'head' };
      commitCollapsed(fold ? [...now.collapsed, id] : now.collapsed.filter((each) => each !== id));
      say(`${now.labelOf(id)} ${fold ? 'folded' : 'opened'}`);
    },
    [commitCollapsed, commitWidths, frozen]
  );

  const reset = useCallback(() => {
    commitOrder([...ids]);
    commitWidths({});
    commitCollapsed([]);
    say('Columns back to their original order and widths');
  }, [ids, commitOrder, commitWidths, commitCollapsed]);

  // A moved or folded column takes keyboard focus with it, so the next key acts on it again.
  useLayoutEffect(() => {
    const wanted = focusAfter.current;
    if (!wanted) return;
    focusAfter.current = null;
    const th = heading(wanted.id);
    const target =
      wanted.part === 'resize'
        ? th?.querySelector<HTMLElement>('.dt__resize')
        : th?.querySelector<HTMLElement>('.dt__head, .dt__expand, .dt__colmenu button');
    target?.focus();
  }, [order, collapsed, widths]);

  /* ---------- Resize ---------- */

  /** Sets one column's drawn width without a render; the table's floor follows. */
  const drawWidth = (base: Record<string, number>, id: string, width: number) => {
    const node = table.current;
    if (!node) return;
    const col = node.querySelector<HTMLTableColElement>(`col[data-col="${CSS.escape(id)}"]`);
    if (col) col.style.width = `${width}px`;
    const { shown: visible, collapsed: folded } = live.current;
    const sum = visible.reduce((total, each) => total + (each === id ? width : columnWidth(each, base, folded)), 0);
    node.style.minWidth = `${sum + (node.querySelector('col.dt__col-check') ? CHECK_COLUMN_PX : 0)}px`;
  };

  const startResize = (event: React.PointerEvent<HTMLElement>, id: string) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const base = frozen();
    if (!live.current.sized) setWidths(base); // drawn fixed now; saved on release
    const start = base[id] ?? DEFAULT_COLUMN_WIDTH;
    const originX = event.clientX;
    const handle = event.currentTarget;
    let width = start;
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      // A pointer that already ended cannot be captured; the drag ends on its own.
    }
    rootClass('dt-resizing', true);
    handle.classList.add('dt__resize--active');
    const onMove = (ev: PointerEvent) => {
      width = clampWidth(start + ev.clientX - originX);
      drawWidth(base, id, width);
    };
    const finish = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      rootClass('dt-resizing', false);
      handle.classList.remove('dt__resize--active');
      commitWidths({ ...base, [id]: width });
      if (width !== start) say(`${live.current.labelOf(id)} ${width} pixels wide`);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };

  const resizeKey = (event: React.KeyboardEvent<HTMLElement>, id: string) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      focusAfter.current = { id, part: 'resize' };
      fit(id);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const base = frozen();
    const next = keyedWidth(base[id] ?? DEFAULT_COLUMN_WIDTH, event.key, event.shiftKey);
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    focusAfter.current = { id, part: 'resize' };
    commitWidths({ ...base, [id]: next });
  };

  /** Props for the edge of a heading: a vertical separator that resizes its column. */
  const resizeProps = (id: string) => {
    const label = labelOf(id);
    const width = sized ? columnWidth(id, widths, collapsed) : undefined;
    return {
      className: 'dt__resize',
      role: 'separator',
      'aria-orientation': 'vertical' as const,
      'aria-label': `Resize ${label} column`,
      'aria-valuenow': width,
      'aria-valuetext': width ? `${width} pixels` : 'Sized to fit',
      tabIndex: 0,
      title: 'Drag to resize. Double-click to fit the contents.',
      onPointerDown: (event: React.PointerEvent<HTMLElement>) => startResize(event, id),
      onDoubleClick: (event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        fit(id);
      },
      onClick: (event: React.MouseEvent) => event.stopPropagation(),
      onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => resizeKey(event, id),
    };
  };

  /* ---------- Reorder by dragging ---------- */

  const showLine = (edge: number | null) => {
    const node = line.current;
    const box = scroller.current?.getBoundingClientRect();
    const tableBox = table.current?.getBoundingClientRect();
    if (!node || !box || !tableBox) return;
    if (edge === null || edge < box.left - 1 || edge > box.right + 1) {
      node.style.opacity = '0';
      return;
    }
    const top = Math.max(box.top, tableBox.top);
    const bottom = Math.min(box.bottom, tableBox.bottom);
    node.style.opacity = '1';
    node.style.transform = `translate(${Math.round(edge) - 1}px, ${Math.round(top)}px)`;
    node.style.height = `${Math.max(0, bottom - top)}px`;
  };

  const placeGhost = (state: DragState) => {
    const node = ghost.current;
    if (!node) return;
    node.style.width = `${Math.min(state.width, 260)}px`;
    const grab = Math.min(state.grabX, Math.min(state.width, 260) - 12);
    node.style.transform = `translate(${Math.round(state.x - grab)}px, ${Math.round(state.y - 16)}px)`;
  };

  const retarget = (state: DragState) => {
    const result = dropTarget(live.current.order, boxes(), state.id, state.x);
    state.next = result?.order ?? null;
    showLine(result?.order ? result.edge : null);
  };

  const endDrag = (commit: boolean) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    window.clearTimeout(state.timer);
    cancelAnimationFrame(state.frame);
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragUp);
    window.removeEventListener('pointercancel', onDragCancel);
    window.removeEventListener('keydown', onDragKey, true);
    window.removeEventListener('blur', onDragCancel);
    if (!state.started) return;
    rootClass('dt-dragging', false);
    try {
      state.th.releasePointerCapture(state.pointerId);
    } catch {
      // Already released.
    }
    // The press that ends a drag is not a click on the heading (no sort).
    suppressClick.current = true;
    window.setTimeout(() => {
      suppressClick.current = false;
    }, 0);
    setDragging(null);
    if (commit && state.next) {
      live.current.commitOrder(state.next);
      flashMoved(state.id);
      say(`${live.current.labelOf(state.id)} moved to column ${positionOf(state.next, state.id)}`);
    } else if (!commit) {
      say('Move cancelled');
    }
  };

  // Stable listeners that read the current drag from the ref.
  const onDragMove = useRef((event: PointerEvent) => {
    const state = drag.current;
    if (!state || event.pointerId !== state.pointerId) return;
    state.x = event.clientX;
    state.y = event.clientY;
    if (!state.started) {
      if (Math.hypot(state.x - state.startX, state.y - state.startY) < DRAG_SLOP) return;
      begin();
    }
    placeGhost(state);
    retarget(state);
  }).current;
  const onDragUp = useRef((event: PointerEvent) => {
    if (drag.current && event.pointerId === drag.current.pointerId) endDrag(true);
  }).current;
  const onDragCancel = useRef(() => endDrag(false)).current;
  const onDragKey = useRef((event: KeyboardEvent) => {
    if (event.key !== 'Escape' || !drag.current?.started) return;
    event.preventDefault();
    event.stopPropagation();
    endDrag(false);
  }).current;

  const autoScroll = () => {
    const state = drag.current;
    const box = scroller.current?.getBoundingClientRect();
    if (!state || !box || !scroller.current) return;
    let speed = 0;
    if (state.x < box.left + SCROLL_EDGE) speed = -Math.ceil((box.left + SCROLL_EDGE - state.x) / 3);
    else if (state.x > box.right - SCROLL_EDGE) speed = Math.ceil((state.x - (box.right - SCROLL_EDGE)) / 3);
    if (speed !== 0) {
      const mover = sideways?.current ?? scroller.current;
      const before = mover.scrollLeft;
      mover.scrollLeft += speed;
      if (mover.scrollLeft !== before) retarget(state);
    }
    state.frame = requestAnimationFrame(autoScroll);
  };

  function begin() {
    const state = drag.current;
    if (!state || state.started) return;
    state.started = true;
    window.clearTimeout(state.timer);
    try {
      state.th.setPointerCapture(state.pointerId);
    } catch {
      // The window listeners still follow the pointer.
    }
    rootClass('dt-dragging', true);
    setDragging(state.id);
    state.frame = requestAnimationFrame(autoScroll);
  }

  // The floating heading and the line exist only while dragging; place them as they mount.
  useLayoutEffect(() => {
    const state = drag.current;
    if (!dragging || !state) return;
    placeGhost(state);
    retarget(state);
  }, [dragging]);

  // A table that unmounts mid-drag (its tab changed) leaves nothing behind.
  useEffect(() => () => endDrag(false), []);

  const headPointerDown = (event: React.PointerEvent<HTMLTableCellElement>, id: string) => {
    if (event.button !== 0 || drag.current) return;
    // Menus and filters opened from a heading draw in a portal; their presses bubble here through React.
    if (!event.currentTarget.contains(event.target as Node)) return;
    const target = event.target as Element;
    if (target.closest('.dt__resize, .facet, .dt__colmenu, [data-no-drag]')) return;
    if (live.current.shown.length < 2) return;
    const th = event.currentTarget;
    const rect = th.getBoundingClientRect();
    drag.current = {
      id,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      grabX: event.clientX - rect.left,
      width: rect.width,
      started: false,
      timer: window.setTimeout(begin, HOLD_MS),
      next: null,
      th,
      frame: 0,
    };
    window.addEventListener('pointermove', onDragMove);
    window.addEventListener('pointerup', onDragUp);
    window.addEventListener('pointercancel', onDragCancel);
    window.addEventListener('keydown', onDragKey, true);
    window.addEventListener('blur', onDragCancel);
  };

  /** Props for a heading cell: drag to move, Alt+Shift+arrows to move, right-click for its menu. */
  const headProps = (id: string) => ({
    'data-col': id,
    onPointerDown: (event: React.PointerEvent<HTMLTableCellElement>) => headPointerDown(event, id),
    onClickCapture: (event: React.MouseEvent) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
    onKeyDown: (event: React.KeyboardEvent<HTMLTableCellElement>) => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
      const to: MoveTo | null =
        event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : event.key === 'Home' ? 'start' : event.key === 'End' ? 'end' : null;
      if (to === null) return;
      event.preventDefault();
      event.stopPropagation();
      move(id, to, true);
    },
    onContextMenu: (event: React.MouseEvent<HTMLTableCellElement>) => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      const trigger = event.currentTarget.querySelector<HTMLButtonElement>('.dt__colmenu button');
      if (!trigger) return;
      event.preventDefault();
      trigger.click();
    },
  });

  const overlay =
    dragging !== null
      ? createPortal(
          <>
            <div ref={line} className="dt__drop-line" aria-hidden="true" />
            <div ref={ghost} className="dt__ghost" aria-hidden="true">
              <GripVertical size={12} aria-hidden />
              <span>{labelOf(dragging)}</span>
            </div>
          </>,
          document.body
        )
      : null;

  const minWidth = (withCheck: boolean) =>
    shown.reduce((total, id) => total + columnWidth(id, widths, collapsed), 0) + (withCheck ? CHECK_COLUMN_PX : 0);

  return {
    order,
    widths,
    collapsed,
    sized,
    table,
    dragging,
    moved,
    announcement,
    customised: !sameOrder(order, ids) || sized,
    widthOf: (id: string) => columnWidth(id, widths, collapsed),
    isCollapsed: (id: string) => collapsed.includes(id),
    minWidth,
    headProps,
    resizeProps,
    move,
    fit,
    fitAll,
    collapse: (id: string) => setCollapsedFor(id, true),
    expand: (id: string) => setCollapsedFor(id, false),
    reset,
    overlay,
    collapsedWidth: COLLAPSED_WIDTH,
  };
}
