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
 * Computes a gap-aware page step for previous/next navigation, leaving ~1 item
 * of visual context and aligning to the item stride when item width is known.
 */
export function computeRailStep(clientWidth: number, itemWidth?: number, gap = 0): number {
  if (clientWidth <= 0) return 0;
  if (itemWidth && itemWidth > 0 && itemWidth < clientWidth) {
    const stride = itemWidth + Math.max(0, gap);
    const itemsPerPage = Math.max(1, Math.floor((clientWidth + Math.max(0, gap)) / stride) - 1);
    return Math.max(stride, Math.floor(itemsPerPage * stride));
  }
  return Math.max(120, Math.floor(clientWidth * 0.85));
}
