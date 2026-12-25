import { useEffect, useState } from 'react';

/** Whether something is true after `ms`, for a word that should not flash. */
export function useAfter(active: boolean, ms: number): boolean {
  const [passed, setPassed] = useState(false);
  useEffect(() => {
    if (!active) return setPassed(false);
    const timer = window.setTimeout(() => setPassed(true), ms);
    return () => window.clearTimeout(timer);
  }, [active, ms]);
  return active && passed;
}
