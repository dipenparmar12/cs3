import { reconcileOrder, sameOrder } from './columnLayout.ts';

/**
 * The sidebar's own rows as the viewer arranged them (issue #103): their order,
 * and the ones taken out. Saved per profile as one value, so a backup carries
 * both. The streaming services below them have their own order.
 */
export const SIDEBAR_ROWS = ['home', 'search', 'live', 'library', 'history', 'downloads', 'extensions', 'settings'] as const;
export type SidebarRow = (typeof SIDEBAR_ROWS)[number];

export const SIDEBAR_LABELS: Record<SidebarRow, string> = {
  home: 'Home',
  search: 'Search',
  live: 'Live TV & radio',
  library: 'Library',
  history: 'History',
  downloads: 'Downloads',
  extensions: 'Extensions',
  settings: 'Settings',
};

/** The app opens on Home, and Settings is where a hidden row is brought back. */
export const canHideRow = (row: SidebarRow): boolean => row !== 'home' && row !== 'settings';

export interface SidebarRows {
  order: SidebarRow[];
  hidden: SidebarRow[];
}

export const DEFAULT_SIDEBAR_ROWS: SidebarRows = { order: [...SIDEBAR_ROWS], hidden: [] };

/** A row added in a later version takes its own place without moving the others. */
export function readSidebarRows(raw: string | null | undefined): SidebarRows {
  let saved: { order?: unknown; hidden?: unknown } | null = null;
  try {
    saved = JSON.parse(raw || 'null');
  } catch {
    // Not ours any more: the usual order.
  }
  const known = (value: unknown): SidebarRow[] => SIDEBAR_ROWS.filter((row) => Array.isArray(value) && value.includes(row));
  const order = Array.isArray(saved?.order) ? [...new Set(saved.order.filter((row): row is SidebarRow => SIDEBAR_ROWS.includes(row)))] : [];
  return {
    order: order.length > 0 ? (reconcileOrder(order, SIDEBAR_ROWS) as SidebarRow[]) : [...SIDEBAR_ROWS],
    hidden: known(saved?.hidden).filter(canHideRow),
  };
}

export const withRowShown = (rows: SidebarRows, row: SidebarRow, shown: boolean): SidebarRows => ({
  ...rows,
  hidden: shown ? rows.hidden.filter((each) => each !== row) : [...rows.hidden.filter((each) => each !== row), row],
});

export const isDefaultSidebarRows = ({ order, hidden }: SidebarRows): boolean => hidden.length === 0 && sameOrder(order, SIDEBAR_ROWS);

/** Which side of `target` a dragged row lands on: past it when dragged down, before it when dragged up. */
export const dropSide = (order: readonly string[], dragged: string, target: string): 'before' | 'after' =>
  order.indexOf(dragged) < order.indexOf(target) ? 'after' : 'before';
