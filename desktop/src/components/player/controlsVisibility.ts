/**
 * Pure state-machine decisions for media player controls visibility and cursor
 * auto-hiding across fullscreen, windowed, and streaming playback modes.
 *
 * Design invariants:
 * - Zero-delta synthetic `mousemove` events (dispatched by Chromium whenever
 *   controls hide or `cursor: none` toggles) are never treated as user activity,
 *   whether controls are currently visible or hidden.
 * - Fullscreen uses a shorter inactivity timeout than windowed mode.
 * - Pausing/resuming via Spacebar (` ` / `K`) or clicking/double-clicking the
 *   video surface does not force hidden controls to appear.
 * - Two-tier pinning: `forcePinned` (errors, open panels/menus, active drag,
 *   windowed docked layout) always shows controls; `holdWhileVisible` (keyboard
 *   `:focus-visible` inside controls, or paused state) holds already-visible
 *   controls open without forcing hidden controls to reveal.
 * - A pointer resting on the control bars only doubles the timeout. Holding for
 *   as long as it rested there kept the bars up for the whole film after a click
 *   on the fullscreen button.
 * - The mouse cursor auto-hides in fullscreen mode once controls are hidden.
 */

/** Fullscreen inactivity timeout before controls and cursor auto-hide. */
export const CONTROLS_IDLE_FULLSCREEN_MS = 1_500;

/** Windowed inactivity timeout before controls auto-hide (longer for accessibility). */
export const CONTROLS_IDLE_WINDOWED_MS = 3_000;

/** A pointer resting on the bars is probably choosing a button: give it longer. */
export const CONTROLS_HOVER_FACTOR = 2;

/** Stored when the viewer wants the controls to stay. */
export const CONTROLS_NEVER_HIDE = 0;

/** Inactivity timeouts (ms) per mode; `CONTROLS_NEVER_HIDE` keeps the controls up. */
export interface ControlsHideDelays {
  fullscreen: number;
  windowed: number;
}

export const DEFAULT_CONTROLS_HIDE_DELAYS: ControlsHideDelays = {
  fullscreen: CONTROLS_IDLE_FULLSCREEN_MS,
  windowed: CONTROLS_IDLE_WINDOWED_MS,
};

/** What Settings offers for each mode. */
export const CONTROLS_HIDE_CHOICES: Record<keyof ControlsHideDelays, readonly number[]> = {
  fullscreen: [1_000, CONTROLS_IDLE_FULLSCREEN_MS, 3_000, 5_000, CONTROLS_NEVER_HIDE],
  windowed: [2_000, CONTROLS_IDLE_WINDOWED_MS, 5_000, 10_000, CONTROLS_NEVER_HIDE],
};

/** A stored delay, or the mode's default when it is missing or not one on offer. */
export function parseHideDelay(mode: keyof ControlsHideDelays, stored: unknown): number {
  const ms = stored === '' || stored === null || stored === undefined ? NaN : Number(stored);
  return CONTROLS_HIDE_CHOICES[mode].includes(ms) ? ms : DEFAULT_CONTROLS_HIDE_DELAYS[mode];
}

export interface PointerPosition {
  x: number;
  y: number;
}

export interface PointerMoveSample {
  movementX?: number;
  movementY?: number;
  clientX: number;
  clientY: number;
}

export interface ControlsVisibilityInput {
  /** Whether controls were revealed by recent user activity. */
  controlsVisible: boolean;
  /** Whether media is currently playing. */
  isPlaying: boolean;
  /** Whether the player is in fullscreen mode. */
  isFullscreen: boolean;
  /** Dedicated/docked control bar layout (applies in windowed mode only). */
  dedicatedControls: boolean;
  /** Whether the player is in mini-player mode. */
  isMini: boolean;
  /** Whether a playback error panel is active. */
  hasError: boolean;
  /** Whether any player side panel (episodes, sources, subtitles, downloads, skip times) is open. */
  hasOpenPanel: boolean;
  /** Whether any dropdown, hover menu, or player popover is open. */
  hasOpenMenu: boolean;
  /** Whether the user is actively dragging a seek bar, volume slider, or subtitle. */
  isInteracting: boolean;
  /** Whether the pointer is hovering over the top or bottom control bars. */
  isHoveringControls: boolean;
  /** Whether keyboard `:focus-visible` is currently inside `.player__top` or `.player__controls`. */
  hasVisibleFocusInControls: boolean;
  /** Whether the pointer is inside the player viewport (or activity came from keyboard). */
  pointerInside: boolean;
  /** Timestamp (ms) of the last qualifying user activity. */
  lastActivityAt: number;
  /** Current timestamp (ms). */
  now: number;
  /** The viewer's timeouts; the defaults when left out. */
  hideDelays?: ControlsHideDelays;
}

export interface ControlsVisibilityDecision {
  /** Whether the top bar and bottom control chrome should be shown right now. */
  showControls: boolean;
  /** Whether the mouse cursor should be hidden (fullscreen + hidden controls). */
  hideCursor: boolean;
  /** Whether the polled timer should transition `controlsVisible` to `false`. */
  shouldAutoHide: boolean;
  /** Whether controls are force-pinned visible regardless of `controlsVisible`. */
  forcePinned: boolean;
  /** Effective inactivity timeout (ms) for the current mode and hover state. */
  idleTimeoutMs: number;
}

/** Returns the mode-appropriate inactivity timeout. */
export function idleTimeoutForMode(
  isFullscreen: boolean,
  delays: ControlsHideDelays = DEFAULT_CONTROLS_HIDE_DELAYS
): number {
  return isFullscreen ? delays.fullscreen : delays.windowed;
}

/**
 * Classifies whether a `mousemove` event represents real user pointer motion.
 *
 * Chromium synthesises `mousemove` with `movementX === 0 && movementY === 0`
 * whenever hiding controls or toggling `cursor: none` changes hit-testing under
 * a stationary cursor. Treating `last === null` with zero deltas as synthetic
 * also closes the post-leave / initial-mount bounce hole while still recording
 * the baseline coordinates so the next real movement registers immediately.
 */
export function isRealPointerMove(
  sample: PointerMoveSample,
  last: PointerPosition | null
): { real: boolean; next: PointerPosition } {
  const next: PointerPosition = { x: sample.clientX, y: sample.clientY };
  const hasDelta = typeof sample.movementX === 'number' && typeof sample.movementY === 'number';
  if (hasDelta && (sample.movementX !== 0 || sample.movementY !== 0)) {
    return { real: true, next };
  }
  if (!last) {
    return { real: false, next };
  }
  return { real: sample.clientX !== last.x || sample.clientY !== last.y, next };
}

const QUIET_KEYS = new Set([
  ' ',
  'Spacebar',
  'k',
  'K',
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'ContextMenu',
  'Dead',
  'Process',
]);

/**
 * Whether pressing `key` should reveal player controls.
 *
 * Spacebar / `K` toggle play/pause quietly without pulling all player chrome
 * over the video; pure modifier keys are ignored so chords do not flicker.
 * Relevant playback, seek, volume, track, panel, and navigation keys reveal
 * controls as expected.
 */
export function shouldRevealControlsForKey(key: string): boolean {
  if (!key) return false;
  return !QUIET_KEYS.has(key);
}

/**
 * Evaluates control visibility, cursor hiding, and whether the idle poll should
 * hide currently visible controls.
 */
export function evaluateControlsVisibility(input: ControlsVisibilityInput): ControlsVisibilityDecision {
  const modeTimeoutMs = idleTimeoutForMode(input.isFullscreen, input.hideDelays);
  const neverHide = modeTimeoutMs === CONTROLS_NEVER_HIDE;
  const idleTimeoutMs = input.isHoveringControls ? modeTimeoutMs * CONTROLS_HOVER_FACTOR : modeTimeoutMs;

  const forcePinned =
    (!input.isMini && !input.isFullscreen && input.dedicatedControls) ||
    input.hasError ||
    input.hasOpenPanel ||
    input.hasOpenMenu ||
    input.isInteracting;

  const showControls = input.controlsVisible || forcePinned;

  const holdWhileVisible =
    input.controlsVisible &&
    (input.hasVisibleFocusInControls || !input.isPlaying);

  const elapsed = Math.max(0, input.now - input.lastActivityAt);
  const idle = elapsed >= idleTimeoutMs;

  // Auto-hide applies only when controls are currently visible, not pinned, and
  // media is actively playing (paused controls that were explicitly revealed
  // stay visible until playback resumes, while quiet pause never reveals them).
  const shouldAutoHide =
    input.controlsVisible &&
    !forcePinned &&
    !holdWhileVisible &&
    !neverHide &&
    input.isPlaying &&
    ((!input.pointerInside && !input.isHoveringControls) || idle);

  const hideCursor = input.isFullscreen && !showControls && !input.isMini;

  return {
    showControls,
    hideCursor,
    shouldAutoHide,
    forcePinned,
    idleTimeoutMs,
  };
}
