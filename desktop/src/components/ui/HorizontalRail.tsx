import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { computeRailOverflow, computeRailStep, type RailOverflowState } from '../../utils/horizontalRail';

export interface HorizontalRailProps {
  /** Accessible label for the rail (used in "Previous in <label>" / "Next in <label>"). */
  label: string;
  /** Track class name (e.g. "home-rail", "credit-rail", "video-rail"). */
  trackClassName: string;
  /** Re-measures overflow whenever item count changes. */
  itemCount?: number;
  children: React.ReactNode;
}

/**
 * Shared controller hook for horizontal rails: tracks overflow via ResizeObserver
 * and scroll events (coalesced with rAF) and exposes gap-aware, RTL-safe page-step navigation.
 */
export function useHorizontalRail() {
  const trackRef = useRef<HTMLDivElement>(null);
  const rafRef = useRef<number | null>(null);
  const [overflow, setOverflow] = useState<RailOverflowState>({
    overflows: false,
    canScrollPrev: false,
    canScrollNext: false,
  });

  const measure = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    const next = computeRailOverflow(el.scrollLeft, el.clientWidth, el.scrollWidth);
    setOverflow((prev) =>
      prev.overflows === next.overflows &&
      prev.canScrollPrev === next.canScrollPrev &&
      prev.canScrollNext === next.canScrollNext
        ? prev
        : next
    );
  }, []);

  const scheduleMeasure = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      measure();
    });
  }, [measure]);

  useEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    measure();
    el.addEventListener('scroll', scheduleMeasure, { passive: true });
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(scheduleMeasure);
      observer.observe(el);
    }
    return () => {
      el.removeEventListener('scroll', scheduleMeasure);
      observer?.disconnect();
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [measure, scheduleMeasure]);

  const scrollByDirection = useCallback((direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const style = getComputedStyle(el);
    const gap = Number.parseFloat(style.columnGap) || 0;
    const firstChild = el.firstElementChild as HTMLElement | null;
    const step = computeRailStep(el.clientWidth, firstChild?.offsetWidth, gap);
    if (step <= 0) return;
    const rtl = style.direction === 'rtl';
    const reducedMotion =
      typeof document !== 'undefined' && document.documentElement.dataset.motion === 'reduced';
    el.scrollBy({
      left: (rtl ? -direction : direction) * step,
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, []);

  const scrollPrev = useCallback(() => scrollByDirection(-1), [scrollByDirection]);
  const scrollNext = useCallback(() => scrollByDirection(1), [scrollByDirection]);

  return { trackRef, overflow, scrollPrev, scrollNext, measure };
}

/**
 * Modern horizontal rail with vertically-centered floating circular prev/next
 * buttons on each side of the track. Buttons appear only when scrollable in
 * that direction and never shift surrounding layout.
 */
export const HorizontalRail: React.FC<HorizontalRailProps> = ({
  label,
  trackClassName,
  itemCount,
  children,
}) => {
  const { trackRef, overflow, scrollPrev, scrollNext, measure } = useHorizontalRail();

  useEffect(() => {
    measure();
  }, [itemCount, measure]);

  return (
    <div className="h-rail">
      <button
        type="button"
        className={
          overflow.canScrollPrev
            ? 'h-rail__edge-zone h-rail__edge-zone--prev'
            : 'h-rail__edge-zone h-rail__edge-zone--prev h-rail__edge-zone--hidden'
        }
        onClick={scrollPrev}
        disabled={!overflow.canScrollPrev}
        tabIndex={overflow.canScrollPrev ? 0 : -1}
        aria-hidden={!overflow.canScrollPrev || undefined}
        aria-label={`Previous in ${label}`}
        title={`Previous in ${label}`}
      >
        <span className="h-rail__edge-pill" aria-hidden>
          <ChevronLeft size={20} strokeWidth={2.2} />
        </span>
      </button>

      <div className={`${trackClassName} h-rail__track`} ref={trackRef}>
        {children}
      </div>

      <button
        type="button"
        className={
          overflow.canScrollNext
            ? 'h-rail__edge-zone h-rail__edge-zone--next'
            : 'h-rail__edge-zone h-rail__edge-zone--next h-rail__edge-zone--hidden'
        }
        onClick={scrollNext}
        disabled={!overflow.canScrollNext}
        tabIndex={overflow.canScrollNext ? 0 : -1}
        aria-hidden={!overflow.canScrollNext || undefined}
        aria-label={`Next in ${label}`}
        title={`Next in ${label}`}
      >
        <span className="h-rail__edge-pill" aria-hidden>
          <ChevronRight size={20} strokeWidth={2.2} />
        </span>
      </button>
    </div>
  );
};
