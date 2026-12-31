import { useEffect, useState } from 'react';
import type { LiveProgramme } from '../../types/live';

const HALF_HOUR = 30 * 60_000;
/** The guide's window moves by this much, and no further than a day ahead. */
const STEP = 2 * 60 * 60_000;
const FURTHEST = 24 * 60 * 60_000;

/** The part of the day the guide shows. */
export interface GuideWindow {
  from: number;
  to: number;
}

export const LAST_STEP = FURTHEST / STEP;

/** `step` 0 starts at the half hour that is on; each further one is two hours on. */
export function guideWindow(now: number, step: number, hours: number): GuideWindow {
  const from = Math.floor(now / HALF_HOUR) * HALF_HOUR + step * STEP;
  return { from, to: from + hours * 60 * 60_000 };
}

export const halfHours = ({ from, to }: GuideWindow): number[] =>
  Array.from({ length: (to - from) / HALF_HOUR }, (_, i) => from + i * HALF_HOUR);

/** Where a time stands in the window, in per cent. */
export const placeOf = (at: number, { from, to }: GuideWindow): number => ((at - from) / (to - from)) * 100;

export interface GuideBlock {
  programme: LiveProgramme;
  left: number;
  width: number;
  /** It began before the window does. */
  begun: boolean;
}

/** The programmes in the window, cut at its edges. Two that overlap: the later one ends the earlier. */
export function blocksIn(programmes: LiveProgramme[] | undefined, window: GuideWindow): GuideBlock[] {
  const inside = (programmes ?? []).filter((p) => p.stop > window.from && p.start < window.to);
  return inside.flatMap((programme, i) => {
    const start = Math.max(programme.start, window.from);
    const stop = Math.min(programme.stop, window.to, inside[i + 1]?.start ?? Infinity);
    if (stop <= start) return [];
    const left = placeOf(start, window);
    return [{ programme, left, width: placeOf(stop, window) - left, begun: programme.start < window.from }];
  });
}

/** The programme on now and the one after it. */
export function nowAndNext(programmes: LiveProgramme[] | undefined, now: number) {
  const coming = (programmes ?? []).filter((programme) => programme.stop > now);
  const on = coming[0] && coming[0].start <= now ? coming[0] : undefined;
  return { on, next: on ? coming[1] : coming[0] };
}

export const clock = (at: number): string =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** The time, a minute at a time, so that what is on stays true on an open screen. */
export function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
