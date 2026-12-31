import type { WatchProgress } from '../../../electron/cs3/libraryStore';
import { formatTimecode } from '../../utils/format.ts';
import { isAdultMedia } from '../../utils/adultContent.ts';

const END_MARGIN_SECONDS = 15;

/**
 * Picks the most recent in-progress item to offer in the startup resume toast.
 * Respects adult-mode visibility and skips finished items.
 */
export function pickStartupResumeCandidate(
  rows: readonly WatchProgress[],
  options: { adultAllowed: boolean; adultProviders: ReadonlySet<string> }
): WatchProgress | null {
  for (const row of rows) {
    if (!row || !row.mediaUrl || !row.title || row.completed) continue;
    if (
      !options.adultAllowed &&
      isAdultMedia({ title: row.title, url: row.mediaUrl }, options.adultProviders)
    ) {
      continue;
    }
    const pos = Number(row.positionSeconds) || 0;
    const dur = Number(row.durationSeconds) || 0;
    if (pos <= 0) continue;
    if (dur > 0 && pos >= dur - END_MARGIN_SECONDS) continue;
    return row;
  }
  return null;
}

/** Compact secondary line for the floating resume prompt, e.g. `S01E03 · 14:22`. */
export function formatResumeSubtitle(row: WatchProgress): string {
  const parts: string[] = [];
  if (row.season !== undefined && row.episode !== undefined) {
    const s = String(row.season).padStart(2, '0');
    const e = String(row.episode).padStart(2, '0');
    parts.push(`S${s}E${e}`);
  } else if (row.episodeTitle) {
    parts.push(row.episodeTitle);
  }
  const pos = Number(row.positionSeconds) || 0;
  const dur = Number(row.durationSeconds) || 0;
  if (pos > 0) {
    parts.push(
      dur > 0 ? `${formatTimecode(pos)} / ${formatTimecode(dur)}` : `Resume at ${formatTimecode(pos)}`
    );
  }
  return parts.join(' · ') || 'Continue watching';
}
