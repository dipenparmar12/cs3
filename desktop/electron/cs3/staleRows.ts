import type { SourceLifecycle, TorrentResult } from '../../src/types/torrent';
import { releaseKeyOf, type CacheReadResult } from '../sourceCache.ts';

/**
 * The cached rows whose links went stale, for the source picker to list.
 *
 * A reopen used to answer with fresh rows only, so a title found across fifty
 * providers came back showing the two whose links were still signed. The
 * other forty-eight were still in the cache (`SourceCache` keeps them as
 * expired rows) but nobody could see them. This picks them out for display:
 * tagged with their lifecycle, never one that discovery just found again under
 * a new link, and never in the list a player walks (`isPlayableAsIs`).
 *
 * Pure: the content service supplies the cache reads, the live answer and the
 * eligibility rule (provider enabled and in scope).
 */

/** Listed first among stale rows: the likeliest to come back on a refresh. */
const ORDER: Record<string, number> = {
  'temporarily-unavailable': 0,
  expired: 1,
  failed: 2,
};

/** Enough to choose from without turning the picker into the cache's dump. */
export const MAX_STALE_ROWS = 150;

export function staleRowsForPicker(
  buckets: CacheReadResult[],
  live: TorrentResult[],
  options: { usable?: (source: TorrentResult) => boolean; limit?: number } = {}
): TorrentResult[] {
  const liveHashes = new Set(live.map((source) => source.infoHash).filter(Boolean));
  const liveReleases = new Set(live.map(releaseKeyOf));
  const seen = new Set<string>();
  const rows: Array<{ source: TorrentResult; order: number; played: boolean; index: number }> = [];

  for (const bucket of buckets) {
    for (const source of bucket.expired) {
      if (!source.infoHash || liveHashes.has(source.infoHash)) continue;
      const release = releaseKeyOf(source);
      // Found again under a fresh link: the live row is the one to show.
      if (liveReleases.has(release) || seen.has(release)) continue;
      if (options.usable && !options.usable(source)) continue;
      seen.add(release);
      const lifecycle: SourceLifecycle = bucket.lifecycle?.[source.infoHash] ?? 'expired';
      rows.push({
        source: { ...source, lifecycle },
        order: ORDER[lifecycle] ?? 1,
        played: Boolean(bucket.evidence?.[source.infoHash]?.playedAt),
        index: rows.length,
      });
    }
  }

  rows.sort((a, b) =>
    Number(b.played) - Number(a.played) ||
    a.order - b.order ||
    (b.source.score ?? 0) - (a.source.score ?? 0) ||
    a.index - b.index
  );
  return rows.slice(0, options.limit ?? MAX_STALE_ROWS).map((row) => row.source);
}
