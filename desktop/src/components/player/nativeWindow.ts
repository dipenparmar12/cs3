/**
 * Whether mpv opens in a window of its own instead of inside the player.
 *
 * Inside is the default and only Windows can do it; elsewhere mpv always has its
 * own window, so a remembered choice means nothing there. The button in the player
 * decides for the film on screen, the setting for every film after it. Protected
 * streams stay inside: their player is a page the app draws.
 */
export function opensInOwnWindow(state: {
  windows: boolean;
  protectedStream: boolean;
  /** The button's answer for this film; absent until it is pressed. */
  chosen: boolean | undefined;
  remembered: boolean;
}): boolean {
  if (state.chosen !== undefined) return state.chosen;
  return state.windows && !state.protectedStream && state.remembered;
}
