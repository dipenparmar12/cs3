/**
 * Where on the picture subtitles sit, as two numbers both renderers share.
 *
 * `x` runs 0 (flush left) to 1 (flush right) with 0.5 meaning truly centred.
 * `lift` runs 0 (resting on the bottom) to 100 (touching the top), in percent.
 *
 * Both are fractions of the *free* space, not of the frame: the box's own edge
 * is anchored by the same fraction as the point it is placed at, so a line at
 * x = 0 starts at the left margin and a line at x = 1 ends at the right one,
 * whatever its width. That is what keeps a long line on screen without having
 * to measure it, and why a short line and a long line placed at 0.5 share the
 * exact centre of the frame.
 *
 * The earlier model shifted a container by a percentage of the frame from a
 * box that was already off centre, so "Left" could push text past the edge and
 * "Center" sat 5% left of the middle.
 */

export const SUBTITLE_X_CENTER = 0.5;
export const SUBTITLE_LIFT_MAX = 100;
/** How close to the centre line (px) a dragged line snaps onto it. */
export const SUBTITLE_SNAP_PX = 16;
/** How far (px) a press has to travel before it counts as a drag, not a click. */
export const SUBTITLE_DRAG_THRESHOLD_PX = 6;
/** How long (ms) a still press is held before the line picks up. */
export const SUBTITLE_HOLD_MS = 350;

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SubtitlePlacement {
  x: number;
  lift: number;
}

export const DEFAULT_SUBTITLE_PLACEMENT: SubtitlePlacement = { x: SUBTITLE_X_CENTER, lift: 0 };

const finite = (value: unknown, fallback: number): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : fallback;

export function clampSubtitleX(value: unknown): number {
  return Math.min(1, Math.max(0, finite(value, SUBTITLE_X_CENTER)));
}

export function clampSubtitleLift(value: unknown): number {
  return Math.min(SUBTITLE_LIFT_MAX, Math.max(0, finite(value, 0)));
}

/**
 * CSS for the subtitle box inside its placement area.
 *
 * `left`/`top` place the anchor point and the matching `translate` pulls the
 * box back by the same fraction of its own size, so the box never leaves the
 * area and x = 0.5 is centred to the pixel.
 */
export function subtitleBoxStyle(placement: SubtitlePlacement): {
  left: string;
  top: string;
  transform: string;
} {
  const x = clampSubtitleX(placement.x) * 100;
  const fromTop = 100 - clampSubtitleLift(placement.lift);
  return {
    left: `${round(x)}%`,
    top: `${round(fromTop)}%`,
    transform: `translate(${round(-x)}%, ${round(-fromTop)}%)`,
  };
}

/**
 * The placement that puts a box of the given size where it is now.
 *
 * Used while dragging: the pointer moves the box, and this reads back the
 * numbers that would draw it there. Snaps onto the vertical centre line within
 * `snapPx`, and onto the resting bottom position the same way.
 */
export function placementFromBox(
  area: Rect,
  box: Rect,
  snapPx: number = SUBTITLE_SNAP_PX,
): SubtitlePlacement & { snappedX: boolean } {
  const freeX = area.width - box.width;
  const freeY = area.height - box.height;
  const boxCenter = box.left + box.width / 2;
  const areaCenter = area.left + area.width / 2;
  const snappedX = Math.abs(boxCenter - areaCenter) <= snapPx;

  const x = snappedX || freeX <= 0 ? SUBTITLE_X_CENTER : clampSubtitleX((box.left - area.left) / freeX);

  const fromBottom = area.top + area.height - (box.top + box.height);
  const lift = freeY <= 0 || fromBottom <= snapPx ? 0 : clampSubtitleLift((fromBottom / freeY) * 100);

  return { x: round(x, 4), lift: round(lift, 1), snappedX };
}

/** The box's top-left for a placement, the inverse of `placementFromBox`. */
export function boxOrigin(area: Rect, size: { width: number; height: number }, placement: SubtitlePlacement) {
  const x = clampSubtitleX(placement.x);
  const lift = clampSubtitleLift(placement.lift) / 100;
  return {
    left: area.left + x * (area.width - size.width),
    top: area.top + (1 - lift) * (area.height - size.height),
  };
}

/**
 * The box's new top-left while a drag is in progress.
 *
 * `grab` is where inside the box the pointer went down, so the line moves with
 * the hand rather than jumping its corner to it. Clamped to the area.
 */
export function dragBoxOrigin(
  area: Rect,
  size: { width: number; height: number },
  pointer: { x: number; y: number },
  grab: { x: number; y: number },
): { left: number; top: number } {
  const maxLeft = area.left + Math.max(0, area.width - size.width);
  const maxTop = area.top + Math.max(0, area.height - size.height);
  return {
    left: Math.min(maxLeft, Math.max(area.left, pointer.x - grab.x)),
    top: Math.min(maxTop, Math.max(area.top, pointer.y - grab.y)),
  };
}

export type SubtitleAlignChoice = 'left' | 'center' | 'right' | 'custom';

/** Which of the panel's Left / Center / Right chips a placement matches. */
export function alignChoiceFor(x: number): SubtitleAlignChoice {
  const value = clampSubtitleX(x);
  if (Math.abs(value - SUBTITLE_X_CENTER) < 0.005) return 'center';
  if (value < 0.005) return 'left';
  if (value > 0.995) return 'right';
  return 'custom';
}

export function xForAlignChoice(choice: Exclude<SubtitleAlignChoice, 'custom'>): number {
  return choice === 'left' ? 0 : choice === 'right' ? 1 : SUBTITLE_X_CENTER;
}

/**
 * The nearest mpv can come to a horizontal placement.
 *
 * mpv aligns a line to the left, centre or right with a margin, measured in its
 * 720-line reference frame (1280 wide at 16:9). It cannot anchor an arbitrary
 * point, so a line off centre is held at the margin it would have on the side it
 * is nearer to, scaled across the half frame. Exact at the three chip settings.
 */
export function mpvHorizontalPlacement(x: number): { align: 'left' | 'center' | 'right'; margin: number } {
  const value = clampSubtitleX(x);
  const edgeMargin = 25;
  if (Math.abs(value - SUBTITLE_X_CENTER) < 0.005) return { align: 'center', margin: edgeMargin };
  const halfFrame = 640;
  if (value < SUBTITLE_X_CENTER) {
    return { align: 'left', margin: Math.round(edgeMargin + (value / SUBTITLE_X_CENTER) * (halfFrame / 2)) };
  }
  return { align: 'right', margin: Math.round(edgeMargin + ((1 - value) / SUBTITLE_X_CENTER) * (halfFrame / 2)) };
}

function round(value: number, places = 3): number {
  const factor = 10 ** places;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}
