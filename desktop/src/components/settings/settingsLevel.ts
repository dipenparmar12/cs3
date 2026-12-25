/**
 * Which settings rows are drawn.
 *
 * ## What this replaced
 *
 * The screen used to have a Simple/Everything switch, later tied to the
 * app-wide "technical details" mode. In Simple, every row marked `advanced`
 * vanished. It kept the screen short, at three costs:
 *
 * - A setting someone needed was invisible until they found a switch whose
 *   name did not say "the setting you want is behind me". Search said
 *   "technical ones are hidden" and offered to flip the whole app into
 *   developer mode to show one row.
 * - Turning it on to reach one control also changed what the player, the
 *   source list and every error message showed, because the switch meant both.
 * - A whole page could empty itself, which reads as settings failing to load.
 *
 * ## The rule now
 *
 * Every setting is always reachable. A row marked `advanced` sits under its
 * own group's **More options**, next to the everyday rows on the same
 * subject, folded until asked for. A search shows every row it matches,
 * folded or not, because someone who typed the name of a setting has already
 * asked for it. The technical-details mode is left to mean one thing: how much
 * of the app's workings the rest of the app shows.
 *
 * ## What `advanced` means
 *
 * Unchanged: **understanding the label requires knowing how this app is
 * built**, or the setting only matters once something has gone wrong. Not
 * "rare" and not "dangerous". A control whose effect a viewer can describe
 * without that — "where downloads go", "subtitle size" — is basic however
 * obscure it is.
 *
 * Pure and in a `.ts` because Node's type stripping cannot load JSX, and this
 * is the half worth testing.
 */

export type RowLevel = 'basic' | 'advanced';

export interface RowState {
  /** Something is typed in "Find a setting". */
  searching: boolean;
  /** This row, or the group around it, matches what is typed. */
  matched: boolean;
  /** The row's group has its More options open. */
  moreOpen: boolean;
  /** It cannot be used here: only a search shows it, with the reason. */
  unavailable?: boolean;
}

/**
 * Whether a row is drawn.
 *
 * An unclassified row is basic: the cost of that default is a group a little
 * longer than it should be, which someone will notice; the cost of the other
 * is a setting nobody can see, which nobody will.
 */
export function rowVisible(level: RowLevel = 'basic', state: RowState): boolean {
  if (state.searching) return state.matched;
  if (state.unavailable) return false;
  return level === 'basic' || state.moreOpen;
}

/**
 * Whether a group offers More options.
 *
 * Not while searching: the search already shows every folded row it found,
 * and a toggle beside a result would only hide it again.
 */
export function offersMoreOptions(foldedCount: number, searching: boolean): boolean {
  return foldedCount > 0 && !searching;
}
