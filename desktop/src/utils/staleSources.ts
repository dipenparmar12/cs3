import type { SourceLifecycle } from '../types/torrent';

/**
 * What the picker says about a row whose link went stale, and how the older
 * rows are grouped under it.
 *
 * Words, not codes: "Link expired" is what happened, and what to do about it
 * (ask the provider again) is the one action the section offers.
 */
export interface StaleBadge {
  label: string;
  /** Why, in a sentence, for the badge's tooltip. */
  detail: string;
  tone: 'neutral' | 'warning' | 'danger';
}

const BADGES: Partial<Record<SourceLifecycle, StaleBadge>> = {
  expired: {
    label: 'Link expired',
    detail: 'This link has run out. Refreshing its provider finds a fresh link to the same release.',
    tone: 'neutral',
  },
  'temporarily-unavailable': {
    label: 'Unavailable',
    detail: 'This link failed recently but may come back. Refreshing its provider asks again.',
    tone: 'warning',
  },
  failed: {
    label: 'Failed before',
    detail: 'This link failed when it was tried. Refreshing its provider may find a working one.',
    tone: 'danger',
  },
  'previously-played': {
    label: 'Played before',
    detail: 'This release played here before.',
    tone: 'neutral',
  },
};

/** The badge for a row, or null when the row carries no lifecycle worth naming. */
export function staleBadge(lifecycle: SourceLifecycle | undefined): StaleBadge | null {
  return (lifecycle && BADGES[lifecycle]) || null;
}
