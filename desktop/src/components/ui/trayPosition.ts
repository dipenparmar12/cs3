/**
 * Where the floating jobs window sits, as distances from the bottom-right
 * corner. Anchoring to that corner keeps it in place when the window resizes
 * (it is where the pop-up starts) and makes "back to default" one value.
 *
 * Pure so the clamping is tested: a saved spot from a larger monitor, or a
 * window that grew when its list opened, must still land fully on screen.
 */
export interface TrayOffset {
  right: number;
  bottom: number;
}

export interface Size {
  width: number;
  height: number;
}

export const DEFAULT_TRAY_OFFSET: TrayOffset = { right: 20, bottom: 16 };
export const TRAY_MARGIN = 8;

/** Keeps the whole tray inside the viewport, at least `margin` from every edge. */
export function clampTrayOffset(offset: TrayOffset, tray: Size, viewport: Size, margin = TRAY_MARGIN): TrayOffset {
  const maxRight = Math.max(margin, viewport.width - tray.width - margin);
  const maxBottom = Math.max(margin, viewport.height - tray.height - margin);
  const clamp = (value: number, max: number) =>
    Math.round(Math.min(Math.max(Number.isFinite(value) ? value : margin, margin), max));
  return { right: clamp(offset.right, maxRight), bottom: clamp(offset.bottom, maxBottom) };
}

/** The offset after dragging by (dx, dy) from where the drag started. */
export function dragTrayOffset(start: TrayOffset, dx: number, dy: number): TrayOffset {
  return { right: start.right - dx, bottom: start.bottom - dy };
}

/** A saved offset, or null when nothing usable was saved. */
export function parseTrayOffset(raw: string | null | undefined): TrayOffset | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TrayOffset>;
    if (typeof value?.right === 'number' && typeof value?.bottom === 'number'
      && Number.isFinite(value.right) && Number.isFinite(value.bottom)) {
      return { right: value.right, bottom: value.bottom };
    }
  } catch {
    // A hand-edited or old value: fall back to the default corner.
  }
  return null;
}

/** A window the viewer resized: its width and its body's height, in pixels. */
export interface TraySize {
  width: number;
  height: number;
}

export const TRAY_SIZE_LIMITS = { minWidth: 300, maxWidth: 760, minHeight: 140, maxHeight: 720 } as const;

/**
 * The size after dragging the top-left grip by (dx, dy) from where the drag
 * started. The window is anchored to the bottom-right, so moving the grip
 * left or up makes it larger. Kept within the limits and within `viewport`
 * (less a margin), so a window can never be dragged larger than the app.
 */
export function resizeTray(start: TraySize, dx: number, dy: number, viewport: Size, chrome = 0): TraySize {
  const { minWidth, maxWidth, minHeight, maxHeight } = TRAY_SIZE_LIMITS;
  const widest = Math.max(minWidth, Math.min(maxWidth, viewport.width - 2 * TRAY_MARGIN));
  const tallest = Math.max(minHeight, Math.min(maxHeight, viewport.height - 2 * TRAY_MARGIN - chrome));
  const clamp = (value: number, min: number, max: number) =>
    Math.round(Math.min(Math.max(Number.isFinite(value) ? value : min, min), max));
  return { width: clamp(start.width - dx, minWidth, widest), height: clamp(start.height - dy, minHeight, tallest) };
}

/** A saved size, or null when nothing usable was saved. */
export function parseTraySize(raw: string | null | undefined): TraySize | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TraySize>;
    if (typeof value?.width === 'number' && typeof value?.height === 'number'
      && Number.isFinite(value.width) && Number.isFinite(value.height)) {
      return { width: value.width, height: value.height };
    }
  } catch {
    // An old or hand-edited value: the window opens at its usual size.
  }
  return null;
}
