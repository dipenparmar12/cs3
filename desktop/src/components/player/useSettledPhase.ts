import { useEffect, useState } from 'react';

/** How long an error must hold before it is shown (ms). */
const ERROR_SETTLE_MS = 1600;

/**
 * An error phase is often a beat before the next recovery starts: a failed
 * source hands over to the next one, a widened search begins. Drawing it for
 * that beat is the flicker of "not responding" cards. Hold the neutral
 * "starting" screen until the error has stood still for a moment.
 */
export function useSettledPhase<P extends string>(
  phase: P,
  settled: P,
  ms = ERROR_SETTLE_MS,
  resetKey?: string
): P {
  const [confirmed, setConfirmed] = useState(false);
  useEffect(() => {
    setConfirmed(false);
    if (phase !== 'error') return;
    const t = window.setTimeout(() => setConfirmed(true), ms);
    return () => window.clearTimeout(t);
  }, [phase, ms, resetKey]);
  return phase === 'error' && !confirmed ? settled : phase;
}
