/** Rows drawn at first, and again each time the end of them comes near. */
export const ROWS = 60;

interface Group {
  key: string;
  tasks: readonly unknown[];
}

/**
 * How many rows of each group to draw, from the top, when only `limit` are.
 * A group that is closed takes one place, its header; one that is not reached
 * is left out. Every task still counts in totals, selecting and bulk actions.
 */
export function drawnRows(groups: readonly Group[], isClosed: (key: string) => boolean, limit: number): { rows: Map<string, number>; all: boolean } {
  const rows = new Map<string, number>();
  let left = limit;
  for (const { key, tasks } of groups) {
    if (left <= 0) return { rows, all: false };
    const count = isClosed(key) ? 0 : Math.min(left, tasks.length);
    rows.set(key, count);
    left -= Math.max(1, count);
    if (!isClosed(key) && count < tasks.length) return { rows, all: false };
  }
  return { rows, all: true };
}
