/**
 * The column layout a viewer chooses for a table: the order of its columns,
 * the width of each, and which are folded to a narrow strip. Kept pure so the
 * rules are tested; `ui/DataTable.tsx` draws them and remembers them per table.
 *
 * Widths are in CSS pixels. A table with no saved width keeps the browser's
 * own layout (columns sized by their content); the first resize, fold or fit
 * freezes every shown column at the width it had on screen, so nothing else
 * jumps when one column changes.
 */

/** Narrower than this and a heading cannot show a word and its sort mark. */
export const MIN_COLUMN_WIDTH = 56;
/** Wider than this is never what a fit or a drag means. */
export const MAX_COLUMN_WIDTH = 960;
/** A folded column: room for the button that opens it again. */
export const COLLAPSED_WIDTH = 36;
/** A column shown after the layout was frozen, until the viewer sizes it. */
export const DEFAULT_COLUMN_WIDTH = 160;
/** Arrow keys on a resize handle; with Shift, `RESIZE_STEP_LARGE`. */
export const RESIZE_STEP = 16;
export const RESIZE_STEP_LARGE = 64;

export function clampWidth(px: number): number {
  if (!Number.isFinite(px)) return DEFAULT_COLUMN_WIDTH;
  return Math.round(Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, px)));
}

function parse(raw: string | null): unknown {
  try {
    return JSON.parse(raw ?? 'null');
  } catch {
    return null;
  }
}

/**
 * A saved order, made to fit the table's columns as they are now: columns
 * that no longer exist are dropped, and a column added since keeps its place
 * beside the column it follows in the table's own definition (or goes first,
 * if it leads it), so a new column never lands at the far end by accident.
 */
export function readOrder(raw: string | null, ids: readonly string[]): string[] {
  const saved = parse(raw);
  if (!Array.isArray(saved)) return [...ids];
  const known = new Set(ids);
  const order = [...new Set(saved.filter((id): id is string => typeof id === 'string' && known.has(id)))];
  return reconcileOrder(order, ids);
}

/** `order` with every id of `ids` present exactly once (see `readOrder`). */
export function reconcileOrder(order: readonly string[], ids: readonly string[]): string[] {
  const known = new Set(ids);
  const next = order.filter((id) => known.has(id));
  ids.forEach((id, index) => {
    if (next.includes(id)) return;
    const before = ids.slice(0, index).reverse().find((prev) => next.includes(prev));
    next.splice(before === undefined ? 0 : next.indexOf(before) + 1, 0, id);
  });
  return next;
}

export const sameOrder = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** `id` taken out and put back just before `target` (or just after it). */
export function moveBeside(order: readonly string[], id: string, target: string, side: 'before' | 'after'): string[] {
  if (id === target || !order.includes(id) || !order.includes(target)) return [...order];
  const rest = order.filter((each) => each !== id);
  const at = rest.indexOf(target) + (side === 'after' ? 1 : 0);
  rest.splice(at, 0, id);
  return rest;
}

/**
 * Moves `id` past its neighbour among the shown columns (`delta` -1 left,
 * +1 right), or to the first or last shown place. Hidden columns keep their
 * places, so showing one again puts it back where it was.
 */
export function stepColumn(
  order: readonly string[],
  shown: readonly string[],
  id: string,
  to: -1 | 1 | 'start' | 'end'
): string[] {
  const visible = order.filter((each) => shown.includes(each));
  const index = visible.indexOf(id);
  if (index < 0) return [...order];
  if (to === 'start') return index === 0 ? [...order] : moveBeside(order, id, visible[0], 'before');
  if (to === 'end') {
    const last = visible[visible.length - 1];
    return last === id ? [...order] : moveBeside(order, id, last, 'after');
  }
  const neighbour = visible[index + to];
  if (neighbour === undefined) return [...order];
  return moveBeside(order, id, neighbour, to === -1 ? 'before' : 'after');
}

/** A shown heading's place on screen, left to right. */
export interface HeadingBox { id: string; left: number; right: number }

/**
 * Where a dragged column lands for a pointer at `x`: before the first other
 * heading whose middle is right of the pointer, or after the last one.
 * `edge` is where the drop line is drawn. `order` is null when the drop
 * would leave the order as it is (the line is not drawn then).
 */
export function dropTarget(
  order: readonly string[],
  boxes: readonly HeadingBox[],
  dragged: string,
  x: number
): { order: string[] | null; edge: number } | null {
  const others = boxes.filter((box) => box.id !== dragged);
  if (others.length === 0) return null;
  const before = others.find((box) => x < (box.left + box.right) / 2);
  const next = before
    ? moveBeside(order, dragged, before.id, 'before')
    : moveBeside(order, dragged, others[others.length - 1].id, 'after');
  const edge = before ? before.left : others[others.length - 1].right;
  return { order: sameOrder(next, order) ? null : next, edge };
}

/** Saved widths for columns that still exist, each within the limits. */
export function readWidths(raw: string | null, ids: readonly string[]): Record<string, number> {
  const saved = parse(raw);
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return {};
  const widths: Record<string, number> = {};
  for (const id of ids) {
    const value = (saved as Record<string, unknown>)[id];
    if (typeof value === 'number' && Number.isFinite(value)) widths[id] = clampWidth(value);
  }
  return widths;
}

/** Saved folded columns that still exist. */
export function readCollapsed(raw: string | null, ids: readonly string[]): string[] {
  const saved = parse(raw);
  if (!Array.isArray(saved)) return [];
  return ids.filter((id) => saved.includes(id));
}

/** The width a column is drawn at once the layout is frozen. */
export function columnWidth(id: string, widths: Readonly<Record<string, number>>, collapsed: readonly string[]): number {
  if (collapsed.includes(id)) return COLLAPSED_WIDTH;
  return widths[id] ?? DEFAULT_COLUMN_WIDTH;
}

/** The next width for a key pressed on a resize handle, or null for a key it does not use. */
export function keyedWidth(current: number, key: string, large: boolean): number | null {
  const step = large ? RESIZE_STEP_LARGE : RESIZE_STEP;
  switch (key) {
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampWidth(current - step);
    case 'ArrowRight':
    case 'ArrowUp':
      return clampWidth(current + step);
    case 'Home':
      return MIN_COLUMN_WIDTH;
    default:
      return null;
  }
}
