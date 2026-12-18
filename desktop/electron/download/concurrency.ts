/**
 * How many transfers Downloads runs at once.
 *
 * Three by default, as before this was a setting. The viewer may pick from one
 * (one by one, the whole line to a single episode) up to six. Past six, a
 * season batch opens so many swarms and connections that the bandwidth is
 * split too finely for any episode to finish soon, which is the failure the
 * limit exists to prevent.
 */
export const DOWNLOAD_CONCURRENCY_KEY = 'download_concurrency';
export const DEFAULT_DOWNLOAD_CONCURRENCY = 3;
export const MIN_DOWNLOAD_CONCURRENCY = 1;
export const MAX_DOWNLOAD_CONCURRENCY = 6;

/** A stored or requested value as one the queue can use; junk is the default. */
export function clampConcurrency(value: unknown): number {
  const n = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(n)) return DEFAULT_DOWNLOAD_CONCURRENCY;
  return Math.min(MAX_DOWNLOAD_CONCURRENCY, Math.max(MIN_DOWNLOAD_CONCURRENCY, Math.round(n)));
}

/** The choices both the Downloads settings page and the series panel offer. */
export const DOWNLOAD_CONCURRENCY_OPTIONS: { value: string; label: string }[] = Array.from(
  { length: MAX_DOWNLOAD_CONCURRENCY - MIN_DOWNLOAD_CONCURRENCY + 1 },
  (_, i) => {
    const n = MIN_DOWNLOAD_CONCURRENCY + i;
    return { value: String(n), label: n === 1 ? '1 (one by one)' : String(n) };
  }
);
