/**
 * The geometry of the channel grid and where the arrow keys go in it.
 *
 * A row's height is known before a card is drawn, so 14,000 channels have
 * their place while some sixty are in the page. The numbers are the ones in
 * `views/live.css`; change them together.
 */
export const GAP = 14;
export const MIN_CARD = 150;
/** Between logo and name, then the name's line and the one under it. */
const TEXT = 7 + 19 + 17;

/** One channel to a line, in the list. */
export const LINE = 52;

export const columnsIn = (width: number): number => Math.max(1, Math.floor((width + GAP) / (MIN_CARD + GAP)));

/** From one row's top to the next. */
export function rowHeight(width: number, columns: number): number {
  const card = Math.max(0, (width - GAP * (columns - 1)) / columns);
  return (card * 9) / 16 + TEXT + GAP;
}

/** The card a key moves to, or null for a key that is not the grid's. */
export function moveTo(key: string, whole: boolean, at: number, { count, columns, rowsInView }: { count: number; columns: number; rowsInView: number }): number | null {
  if (count === 0) return null;
  const rowStart = at - (at % columns);
  const screen = Math.max(1, rowsInView - 1) * columns;
  const column = (target: number) => (target < 0 ? at % columns : target >= count ? Math.max(at, lastInColumn(at % columns, count, columns)) : target);
  switch (key) {
    case 'ArrowRight': return Math.min(count - 1, at + 1);
    case 'ArrowLeft': return Math.max(0, at - 1);
    case 'ArrowDown': return column(at + columns);
    case 'ArrowUp': return at < columns ? at : at - columns;
    case 'PageDown': return column(at + screen);
    case 'PageUp': return column(at - screen);
    case 'Home': return whole ? 0 : rowStart;
    case 'End': return whole ? count - 1 : Math.min(count - 1, rowStart + columns - 1);
    default: return null;
  }
}

function lastInColumn(column: number, count: number, columns: number): number {
  const lastRow = Math.floor((count - 1) / columns) * columns;
  return lastRow + column < count ? lastRow + column : count - 1;
}
