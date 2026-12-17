/**
 * Pure geometry and state calculations for horizontal content rails.
 */

export interface RailOverflowState {
  overflows: boolean;
  canScrollPrev: boolean;
  canScrollNext: boolean;
}

const EDGE_TOLERANCE_PX = 2;

export function computeRailOverflow(
  scrollLeft: number,
  clientWidth: number,
  scrollWidth: number
): RailOverflowState {
  if (clientWidth <= 0 || scrollWidth <= clientWidth + EDGE_TOLERANCE_PX) {
    return { overflows: false, canScrollPrev: false, canScrollNext: false };
  }
  const maxScroll = Math.max(0, scrollWidth - clientWidth);
  const clamped = Math.max(0, Math.min(Math.abs(scrollLeft), maxScroll));
  return {
    overflows: true,
    canScrollPrev: clamped > EDGE_TOLERANCE_PX,
    canScrollNext: clamped < maxScroll - EDGE_TOLERANCE_PX,
  };
}

/**
 * Computes a page step for previous/next navigation, leaving ~1 item (or ~15%)
 * of visual context so the user does not lose their place.
 */
export function computeRailStep(clientWidth: number, itemWidth?: number): number {
  if (clientWidth <= 0) return 0;
  if (itemWidth && itemWidth > 0 && itemWidth < clientWidth) {
    const step = clientWidth - itemWidth;
    return Math.max(itemWidth, Math.floor(step));
  }
  return Math.max(120, Math.floor(clientWidth * 0.85));
}
