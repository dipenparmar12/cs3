/**
 * Decides when an in-flight source discovery should auto-start playback.
 *
 * Torrent indexers typically answer in 200–500 ms while direct HTTP streaming
 * providers take 1.5–4 s. Starting playback the instant a torrent arrives
 * locks the player into negotiating a swarm (which may have scarce seeders or
 * stall) while faster, directly playable HTTP streams land a second later.
 *
 * Direct links keep their immediate start on a sure preferred-quality hit.
 * Torrents wait a brief grace window while direct providers are still
 * answering — shorter for healthy swarms, longer for scarce-seeder swarms —
 * so direct streams win naturally without starving torrent-only titles.
 *
 * Pure and deterministic so tests run without timers or Electron.
 */
import type { TorrentResult } from '../../src/types/torrent.ts';

/** How long a first direct link waits for a better one from the same search. */
export const BETTER_LINK_WAIT_MS = 2_000;

/** How long an uncertain-match link waits for a confirmed match. */
export const SURE_LINK_WAIT_MS = 8_000;

/** Minimum seeders for a torrent to be treated as a healthy swarm at auto-start. */
export const HEALTHY_TORRENT_SEEDERS = 15;

/**
 * Grace window given to direct streaming providers before auto-starting a
 * healthy torrent that answered early.
 */
export const DIRECT_PROVIDER_GRACE_MS = 3_500;

/**
 * Longer grace window when only a scarce- or unknown-seeder torrent has
 * arrived while direct streaming providers are still answering.
 */
export const LOW_SEEDER_TORRENT_WAIT_MS = 6_000;

export type AutoStartDecision =
  | { action: 'start' }
  | { action: 'wait'; waitMs: number };

export function autoStartDecision(input: {
  best: Pick<TorrentResult, 'directUrl' | 'uncertainMatch' | 'seeders' | 'seedersUnknown' | 'parsed'>;
  wantedResolution: number;
  /** Elapsed ms since the first link arrived (for direct links) or since discovery began (for torrents). */
  waitedMs: number;
  /** True while other providers (e.g. direct extension providers) are still answering. */
  hasOtherProvidersPending: boolean;
}): AutoStartDecision {
  const { best, wantedResolution, waitedMs, hasOtherProvidersPending } = input;
  const sure = !best.uncertainMatch;
  const resolution = best.parsed?.resolution ?? 0;

  if (best.directUrl) {
    if (sure && resolution >= wantedResolution) return { action: 'start' };
    const waitMs = (sure ? BETTER_LINK_WAIT_MS : SURE_LINK_WAIT_MS) - waitedMs;
    return waitMs <= 0 ? { action: 'start' } : { action: 'wait', waitMs };
  }

  // Torrent candidate: if direct providers are still answering, give them a
  // fair window rather than locking the player onto a torrent at 300 ms.
  if (hasOtherProvidersPending) {
    const healthySwarm = !best.seedersUnknown && best.seeders >= HEALTHY_TORRENT_SEEDERS;
    const baseWait = !sure
      ? SURE_LINK_WAIT_MS
      : healthySwarm
        ? DIRECT_PROVIDER_GRACE_MS
        : LOW_SEEDER_TORRENT_WAIT_MS;
    const waitMs = baseWait - waitedMs;
    return waitMs <= 0 ? { action: 'start' } : { action: 'wait', waitMs };
  }

  if (sure && resolution >= wantedResolution) return { action: 'start' };
  const waitMs = (sure ? BETTER_LINK_WAIT_MS : SURE_LINK_WAIT_MS) - waitedMs;
  return waitMs <= 0 ? { action: 'start' } : { action: 'wait', waitMs };
}
