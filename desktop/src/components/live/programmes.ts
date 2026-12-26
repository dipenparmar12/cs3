import { useEffect, useState } from 'react';
import type { LiveProgramme } from '../../types/live';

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
