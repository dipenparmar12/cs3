export type FloatingPresentationMode = 'mini' | 'pip' | 'background';

export type ActiveMiniPresentation = 'windows' | 'app' | 'none';

export interface FloatingPresentationInput {
  mini: boolean;
  hidden: boolean;
  isFloatingWindowOpen: boolean;
  isNativePipOpen: boolean;
}

/**
 * Resolves which mini-player surface owns playback right now.
 *
 * Windows-level floating playback and the in-app corner mini player are
 * mutually exclusive: when an OS-level floating window or Picture-in-Picture
 * window is open, the in-app `.player--mini` overlay must never render beside
 * it.
 */
export function resolveFloatingPresentation(input: FloatingPresentationInput): ActiveMiniPresentation {
  if (input.isFloatingWindowOpen || input.isNativePipOpen) {
    return 'windows';
  }
  if (input.mini && !input.hidden) {
    return 'app';
  }
  return 'none';
}

export interface MinimizeTargetInput {
  floatingMode: FloatingPresentationMode;
  /** The native engine's picture cannot leave the app window. */
  isNativeEngine: boolean;
  /** The stream has shown its first frame. */
  started: boolean;
  /** Something covers the stream: a search, a switch, an error, privacy. */
  interrupted: boolean;
  /** This stream can be handed to a window of its own. */
  canOpenWindow: boolean;
}

/**
 * Where C and the Minimise button put the player.
 *
 * Every state has an answer. The separate window plays an address of its own,
 * so it needs a stream that is already playing; until there is one the player
 * goes to the corner of the app, where the search or the load carries on.
 * Asking for the window alone is what made both do nothing, without a word,
 * until the film had started.
 */
export function minimizeTarget(input: MinimizeTargetInput): 'window' | 'app' {
  return input.floatingMode === 'pip' &&
    !input.isNativeEngine &&
    input.started &&
    !input.interrupted &&
    input.canOpenWindow
    ? 'window'
    : 'app';
}

export interface FloatWhileAwayInput {
  /** The viewer's setting (`floatWhenAway`), which only the in-app style has. */
  enabled: boolean;
  floatingMode: FloatingPresentationMode;
  /** The in-app corner player is what is showing. */
  showingMini: boolean;
  isPlaying: boolean;
  /** The native engine's picture is mpv's own window; there is no stream to hand over. */
  isNativeEngine: boolean;
  /** Privacy has the video covered: nothing may put it on screen. */
  protectedVideo: boolean;
  /** A floating or Picture-in-Picture window already holds the film. */
  alreadyFloating: boolean;
}

/**
 * Whether the small player moves to the floating window because the viewer
 * switched to another app. Drawn inside CloudStream's window, the corner
 * player otherwise went behind whatever they switched to. With the separate
 * window as the style, a corner player is one minimised before its film had
 * started: that style is always above other apps, so there is no switch to
 * ask. Audio only shows no picture to float.
 */
export function shouldFloatWhileAway(input: FloatWhileAwayInput): boolean {
  return (
    (input.floatingMode === 'pip' || (input.floatingMode === 'mini' && input.enabled)) &&
    input.showingMini &&
    input.isPlaying &&
    !input.isNativeEngine &&
    !input.protectedVideo &&
    !input.alreadyFloating
  );
}

export interface MiniKeydownGuardInput {
  hidden: boolean;
  mini: boolean;
  isFocusInsidePlayer: boolean;
  isTextEntryTarget: boolean;
  isModalBlocking: boolean;
}

/**
 * Decides whether a keyboard shortcut should drive the in-app player.
 *
 * Full-screen/overlay mode owns shortcuts everywhere except text inputs.
 * Mini mode owns shortcuts whenever focus or interaction is inside `.player--mini`
 * (and not inside an editable text field), while yielding keys typed into app
 * search boxes or library filters outside the mini window.
 */
export interface KeyControlYieldInput {
  key: string;
  onButton: boolean;
  onSlider: boolean;
  inSidePanel?: boolean;
}

/**
 * Decides whether a keydown event should stay with a focused native control
 * instead of firing a player shortcut.
 *
 * Buttons keep Enter/Space for Tab accessibility and side-panel sliders keep
 * arrows, but player transport/volume range sliders must never hijack
 * ArrowLeft/ArrowRight (±10s seek) or ArrowUp/ArrowDown (volume) after a click.
 */
export function shouldYieldKeyToControl(input: KeyControlYieldInput): boolean {
  if (input.key === 'Tab') return true;
  if (input.onButton && (input.key === 'Enter' || input.key === ' ')) return true;
  if (input.onSlider && input.inSidePanel && input.key.startsWith('Arrow')) return true;
  return false;
}

/**
 * True only for controls where the viewer is typing or choosing text options
 * (`<textarea>`, `<select>`, `contentEditable`, or text-like `<input>`).
 * Range sliders, checkboxes and buttons are NOT text entry targets.
 */
export function isTextEntryTarget(target: {
  tagName?: string;
  type?: string;
  isContentEditable?: boolean;
} | null): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target.type ?? '').toLowerCase();
    return type !== 'range' && type !== 'checkbox' && type !== 'button' && type !== 'submit' && type !== 'reset' && type !== 'radio';
  }
  return Boolean(target.isContentEditable);
}

export function shouldHandlePlayerKeydown(input: MiniKeydownGuardInput): boolean {
  if (input.hidden || input.isModalBlocking || input.isTextEntryTarget) {
    return false;
  }
  if (input.mini) {
    return input.isFocusInsidePlayer;
  }
  return true;
}

export interface WorkAreaRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const DEFAULT_FLOAT_WIDTH = 440;
const FLOAT_MARGIN = 24;
const MIN_FLOAT_WIDTH = 280;
const MIN_FLOAT_HEIGHT = 158;

/**
 * Computes clamped 16:9 screen bounds for the detached Windows-level floating
 * player window, defaulting to the bottom-right corner of the primary display.
 */
export function computeFloatingWindowBounds(
  workArea: WorkAreaRect,
  saved?: Partial<WorkAreaRect> | null
): WorkAreaRect {
  const maxWidth = Math.max(MIN_FLOAT_WIDTH, Math.round(workArea.width - FLOAT_MARGIN * 2));
  const maxHeight = Math.max(MIN_FLOAT_HEIGHT, Math.round(workArea.height - FLOAT_MARGIN * 2));

  const rawWidth = saved?.width ?? DEFAULT_FLOAT_WIDTH;
  const width = Math.max(MIN_FLOAT_WIDTH, Math.min(maxWidth, Math.round(rawWidth)));
  const rawHeight = saved?.height ?? Math.round((width * 9) / 16);
  const height = Math.max(MIN_FLOAT_HEIGHT, Math.min(maxHeight, Math.round(rawHeight)));

  const defaultX = workArea.x + workArea.width - width - FLOAT_MARGIN;
  const defaultY = workArea.y + workArea.height - height - FLOAT_MARGIN;

  const rawX = saved?.x ?? defaultX;
  const rawY = saved?.y ?? defaultY;

  const minX = workArea.x;
  const maxX = Math.max(minX, workArea.x + workArea.width - width);
  const minY = workArea.y;
  const maxY = Math.max(minY, workArea.y + workArea.height - height);

  return {
    x: Math.round(Math.max(minX, Math.min(maxX, rawX))),
    y: Math.round(Math.max(minY, Math.min(maxY, rawY))),
    width,
    height,
  };
}

/**
 * Distinguishes an intentional click/tap from a window drag gesture.
 */
export function isPointerTap(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  maxDistancePx = 5
): boolean {
  const dx = endX - startX;
  const dy = endY - startY;
  return dx * dx + dy * dy <= maxDistancePx * maxDistancePx;
}

/**
 * How long the film is, when the `<video>` reports a length. A converted stream
 * reports what has arrived, from where it was started: every jump was held back
 * to that, and the clock read "0:29 / 0:25". There the length already known stands.
 */
export function filmLength(reported: number, stream: { isConverted: boolean; offset: number; known: number }): number | null {
  if (!Number.isFinite(reported) || reported <= 0) return null;
  if (!stream.isConverted) return reported;
  return Math.max(stream.known, stream.offset + reported);
}
