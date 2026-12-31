/**
 * The search screen's view state, which `App` owns and `SearchView` renders.
 *
 * Its own module because of who holds it: the filter, the type tab and which
 * groups are open survive the screen being unmounted — that is the point, a
 * viewer who opens a result and comes back finds the list as they left it — so
 * the state lives in `App` and the component is handed it.
 *
 * Keeping it in `SearchView.tsx` made that impossible to act on. `App` needed
 * the initial value, so it imported it, and a value import pulls the whole
 * module: the search screen could not be split out of the first paint while a
 * three-field object lived inside it.
 */
export interface SearchUiState {
  sourceFilter: string;
  typeTab: string;
  openGroups: Record<string, boolean>;
  /** Providers hidden, excluded or disabled from this search's results. */
  hiddenProviders: readonly string[];
  /** Whether dead rows (no playable source last time) are revealed for this search. */
  showDead: boolean;
}

export const EMPTY_SEARCH_UI: SearchUiState = {
  sourceFilter: 'all',
  typeTab: 'all',
  openGroups: {},
  hiddenProviders: [],
  showDead: false,
};

/**
 * Adds a provider to the current search's hidden list and clears `sourceFilter`
 * if it was pinned to that same provider.
 */
export function hideSearchProvider(ui: SearchUiState, provider: string): SearchUiState {
  if (!provider) return ui;
  const alreadyHidden = ui.hiddenProviders.includes(provider);
  const resetFilter = ui.sourceFilter === provider;
  if (alreadyHidden && !resetFilter) return ui;
  return {
    ...ui,
    hiddenProviders: alreadyHidden ? ui.hiddenProviders : [...ui.hiddenProviders, provider],
    sourceFilter: resetFilter ? 'all' : ui.sourceFilter,
  };
}

/** Restores a single hidden provider back into the current search's results. */
export function unhideSearchProvider(ui: SearchUiState, provider: string): SearchUiState {
  if (!ui.hiddenProviders.includes(provider)) return ui;
  return {
    ...ui,
    hiddenProviders: ui.hiddenProviders.filter((name) => name !== provider),
  };
}

/** Restores all hidden providers back into the current search's results. */
export function clearHiddenSearchProviders(ui: SearchUiState): SearchUiState {
  if (ui.hiddenProviders.length === 0) return ui;
  return { ...ui, hiddenProviders: [] };
}
