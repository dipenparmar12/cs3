/**
 * Which source groups start folded, without undoing the viewer's own choices.
 *
 * Sources stream in, so the group list changes many times while the panel is
 * open. Re-deriving the whole fold state on each change reopened groups the
 * viewer had collapsed (and folded ones they had opened, Expand all included).
 * Only a group seen for the first time gets a default: open for a short list
 * (≤ 30 rows), else open only for the best group and the one playing.
 */
export function foldNewGroups(
  collapsed: ReadonlySet<string>,
  seen: ReadonlySet<string>,
  origins: readonly string[],
  totalRows: number,
  playingOrigin: string | undefined,
): Set<string> {
  const next = new Set(collapsed);
  origins.forEach((origin, index) => {
    if (seen.has(origin)) return;
    if (totalRows > 30 && index > 0 && origin !== playingOrigin) next.add(origin);
  });
  return next;
}

/**
 * Persisted group fold preferences shared across `SourcePanel` and
 * `SourcePicker` so collapsing a group — or pressing Collapse all — survives
 * closing the panel, switching episodes, or opening another title.
 */
export interface SourceGroupFoldState {
  defaultCollapsed: boolean;
  /** "Expand all" was pressed: a long list is not folded by itself. */
  defaultExpanded?: boolean;
  collapsed: string[];
  expanded: string[];
}

export const DEFAULT_FOLD_STATE: SourceGroupFoldState = {
  defaultCollapsed: false,
  collapsed: [],
  expanded: [],
};

const FOLD_STORAGE_KEY = 'cs3:sourceGroups:foldState';
const FILTER_BAR_STORAGE_KEY = 'cs3:sourcePanel:showFilterBar';

export function loadFoldState(storage?: Pick<Storage, 'getItem'> | null): SourceGroupFoldState {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return DEFAULT_FOLD_STATE;
  try {
    const raw = store.getItem(FOLD_STORAGE_KEY);
    if (!raw) return DEFAULT_FOLD_STATE;
    const parsed = JSON.parse(raw) as Partial<SourceGroupFoldState>;
    return {
      defaultCollapsed: Boolean(parsed.defaultCollapsed),
      collapsed: Array.isArray(parsed.collapsed) ? parsed.collapsed.filter((s): s is string => typeof s === 'string') : [],
      expanded: Array.isArray(parsed.expanded) ? parsed.expanded.filter((s): s is string => typeof s === 'string') : [],
    };
  } catch {
    return DEFAULT_FOLD_STATE;
  }
}

export function saveFoldState(
  state: SourceGroupFoldState,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return;
  try {
    store.setItem(FOLD_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage quota or restricted mode — keep in-memory state working.
  }
}

export function loadShowFilterBar(storage?: Pick<Storage, 'getItem'> | null): boolean {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return true;
  try {
    const raw = store.getItem(FILTER_BAR_STORAGE_KEY);
    return raw === null ? true : raw === '1';
  } catch {
    return true;
  }
}

export function saveShowFilterBar(
  show: boolean,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store = storage ?? (typeof localStorage !== 'undefined' ? localStorage : null);
  if (!store) return;
  try {
    store.setItem(FILTER_BAR_STORAGE_KEY, show ? '1' : '0');
  } catch {
    // Ignore storage write failures.
  }
}

export function isOriginCollapsed(
  state: SourceGroupFoldState,
  origin: string,
  index: number,
  totalRows: number,
  playingOrigin: string | undefined
): boolean {
  if (state.collapsed.includes(origin)) return true;
  if (state.expanded.includes(origin)) return false;
  if (state.defaultCollapsed) return true;
  if (state.defaultExpanded) return false;
  return totalRows > 30 && index > 0 && origin !== playingOrigin;
}

export function toggleOriginFold(
  state: SourceGroupFoldState,
  origin: string,
  currentlyCollapsed: boolean
): SourceGroupFoldState {
  if (currentlyCollapsed) {
    return {
      ...state,
      collapsed: state.collapsed.filter((o) => o !== origin),
      expanded: state.expanded.includes(origin) ? state.expanded : [...state.expanded, origin],
    };
  }
  return {
    ...state,
    collapsed: state.collapsed.includes(origin) ? state.collapsed : [...state.collapsed, origin],
    expanded: state.expanded.filter((o) => o !== origin),
  };
}

export function expandOriginFold(
  state: SourceGroupFoldState,
  origin: string
): SourceGroupFoldState {
  // "Not folded by the viewer" is not "open": a long list folds groups by itself.
  if (!state.collapsed.includes(origin) && (state.defaultExpanded || state.expanded.includes(origin))) return state;
  return {
    ...state,
    collapsed: state.collapsed.filter((o) => o !== origin),
    expanded: state.expanded.includes(origin) ? state.expanded : [...state.expanded, origin],
  };
}

export function collapseAllOrigins(): SourceGroupFoldState {
  return { defaultCollapsed: true, collapsed: [], expanded: [] };
}

export function expandAllOrigins(): SourceGroupFoldState {
  return { defaultCollapsed: false, defaultExpanded: true, collapsed: [], expanded: [] };
}

/**
 * A picker that opens with every provider folded tells a first-time viewer
 * nothing. "Collapse all" and "Expand all" are choices for the list in front of
 * you, so they do not survive the panel closing; folds picked one by one still do.
 */
export function foldStateOnOpen(state: SourceGroupFoldState): SourceGroupFoldState {
  return state.defaultCollapsed || state.defaultExpanded
    ? { defaultCollapsed: false, collapsed: state.collapsed, expanded: state.expanded }
    : state;
}
