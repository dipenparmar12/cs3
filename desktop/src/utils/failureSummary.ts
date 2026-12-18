/**
 * What the player says when a start stops, counted honestly.
 *
 * The heading used to be "None of the N sources started" with N the size of
 * the whole list, so one refused link under a list of 143 read as 143
 * failures (reported on Home Alone, where every other link played by hand).
 * `tried` is the session's own count of sources ruled out; the rest are what
 * "Try the others" will walk.
 */
export interface FailureCounts {
  /** Sources listed for this title. */
  listed: number;
  /** Sources ruled out this session (`unplayable`). */
  tried: number;
  /** Start attempts reported with the error. */
  attempts: number;
}

export function failureSummary({ listed, tried, attempts }: FailureCounts): { heading: string; untried: number } {
  const ruledOut = Math.max(tried, attempts);
  const untried = Math.max(0, listed - ruledOut);
  if (ruledOut === 0) return { heading: 'Could not start playback', untried };
  if (untried === 0) {
    return { heading: ruledOut === 1 ? 'The only source did not start' : `None of the ${ruledOut} sources started`, untried };
  }
  const left = `${untried} not tried yet`;
  return {
    heading: ruledOut === 1 ? `That source did not start, ${left}` : `${ruledOut} sources did not start, ${left}`,
    untried,
  };
}
