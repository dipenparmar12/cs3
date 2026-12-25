import React, { createContext, useContext } from 'react';

export { rowVisible, offersMoreOptions } from './settingsLevel';
export type { RowLevel } from './settingsLevel';

/**
 * The React half of the settings disclosure rule. The rule itself, and why
 * there is no Simple/Everything switch any more, live in `settingsLevel.ts`:
 * Node's type stripping cannot load JSX, and the rule is the part worth
 * testing.
 *
 * The `Context` suffix is load-bearing on Windows. This file was
 * `SettingsLevel.tsx`, which on a case-insensitive filesystem is the same name
 * as `settingsLevel.ts` beside it — and module resolution tries `.ts` before
 * `.tsx`, so every `./SettingsLevel` import silently resolved to the pure rule
 * instead. A missing named export is an ESM *link* error rather than a runtime
 * one, so it took down the whole `App.tsx` import graph and the window came up
 * blank. Never name a `.tsx` and a `.ts` alike but for their casing.
 */

/**
 * What is typed in "Find a setting". Empty means no search is running.
 *
 * Beside the level because it is the same kind of thing — a filter over rows
 * that each row applies to itself — and every row already reads this file.
 */
const QueryContext = createContext('');

/** "Explain every setting": each row's one-line description under its name. */
const ExplainContext = createContext(false);

export const SettingsQueryProvider: React.FC<{
  query: string;
  explain?: boolean;
  children: React.ReactNode;
}> = ({ query, explain = false, children }) => (
  <QueryContext.Provider value={query}>
    <ExplainContext.Provider value={explain}>{children}</ExplainContext.Provider>
  </QueryContext.Provider>
);

export function useSettingsExplained(): boolean {
  return useContext(ExplainContext);
}

export function useSettingsQuery(): string {
  return useContext(QueryContext);
}
