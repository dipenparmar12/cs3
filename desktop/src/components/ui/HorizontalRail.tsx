import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { computeRailOverflow, computeRailStep, type RailOverflowState } from '../../utils/horizontalRail';

export interface HorizontalRailControlsProps {
  label: string;
  overflow: RailOverflowState;
  onPrev: () => void;
  onNext: () => void;
}

export const HorizontalRailControls: React.FC<HorizontalRailControlsProps> = ({
  label,
  overflow,
  onPrev,
  onNext,
}) => {
  return (
    <span
      className={overflow.overflows ? 'h-rail__controls' : 'h-rail__controls h-rail__controls--hidden'}
      aria-hidden={!overflow.overflows || undefined}
    >
      <button
        type="button"
        className="h-rail__nav-btn"
        onClick={onPrev}
        disabled={!overflow.overflows || !overflow.canScrollPrev}
        tabIndex={overflow.overflows ? 0 : -1}
        aria-label={`Previous in ${label}`}
        title={`Previous in ${label}`}
      >
        <ChevronLeft size={16} aria-hidden />
      </button>
      <button
        type="button"
        className="h-rail__nav-btn"
        onClick={onNext}
        disabled={!overflow.overflows || !overflow.canScrollNext}
        tabIndex={overflow.overflows ? 0 : -1}
        aria-label={`Next in ${label}`}
        title={`Next in ${label}`}
      >
        <ChevronRight size={16} aria-hidden />
      </button>
    </span>
  );
};

/**
 * Shared controller hook for horizontal rails: tracks overflow via ResizeObserver
 * and scroll events (coalesced with rAF) and exposes page-step navigation.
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
