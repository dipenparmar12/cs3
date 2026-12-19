import type { TorrentResult } from '../../src/types/torrent.ts';
import type { SourceReadiness } from '../../src/types/interactions.ts';

/**
 * What the source cache can hand over **now**, without asking any provider.
 *
 * One decision, used twice: by discovery, which serves these rows when a
 * title is opened, and by the card's Ready mark, which promises exactly that.
 * They used to be two answers. The card counted every fresh row in the entry;
 * discovery threw out rows whose provider had since been switched off or
 * updated, rows past the deadline their own URL states, and rows the source
 * preferences refuse. So a card could say Ready about a title that then opened
 * on a search (dpn, Dec 19: "it shows Ready, and Choose sources still
 * searches"). Pure and tested beside this file.
 */
export interface CacheServeContext {
  /** Extension providers that are enabled and in scope right now. */
  providers: ReadonlySet<string>;
  /** The installed build of a provider; a row from another build cannot be resolved. */
  revision: (provider: string) => string;
  /** Torrent indexers that are enabled and in scope right now. */
  indexers: ReadonlySet<string>;
  /** Whether a built-in provider row may be used for this address. */
  nativeAllowed: (providerName: string | undefined) => boolean;
  /** The address is a plain web page, whose own rows need no indexer. */
  webPage: boolean;
  /** Deadline in the link, preferences and rows this run already rejected. */
  permitted: (source: TorrentResult) => boolean;
}

/** Whether one cached row can still be served as it is. */
export function cachedRowUsable(source: TorrentResult, context: CacheServeContext): boolean {
  if (!context.permitted(source)) return false;
  if (source.indexerId === 'extension') {
    const name = source.providerName;
    return Boolean(name && context.providers.has(name) && source.providerRevision === context.revision(name));
  }
  if (source.indexerId.startsWith('native:')) return context.nativeAllowed(source.providerName);
  return context.webPage || context.indexers.has(source.indexerId);
}

/** The usable rows of every bucket, in bucket order, each release once. */
export function servableRows(
  buckets: ReadonlyArray<{ fresh: readonly TorrentResult[] }>,
  context: CacheServeContext
): TorrentResult[] {
  const seen = new Set<string>();
  const out: TorrentResult[] = [];
  for (const bucket of buckets) {
    for (const source of bucket.fresh) {
      if (seen.has(source.infoHash) || !cachedRowUsable(source, context)) continue;
      seen.add(source.infoHash);
      out.push(source);
    }
  }
  return out;
}

/**
 * What a card says about the cache, before anyone opens the title.
 *
 * - **Ready** (`ready > 0`): opening it lists these rows at once.
 * - **Refresh** (`expired`): rows exist, none can be served as they are; their
 *   providers are asked again on open, which takes a moment.
 * - Nothing (`undefined`): no entry; opening it is a fresh search.
 */
export function cacheReadiness(
  buckets: ReadonlyArray<{ hit: boolean; fresh: readonly TorrentResult[]; expired: readonly TorrentResult[] }>,
  context: CacheServeContext
): SourceReadiness | undefined {
  const ready = servableRows(buckets, context).length;
  if (ready > 0) return { ready, expired: false };
  // Only rows whose provider can still be asked: a switched-off provider's
  // rows will not come back by opening the title, so they promise nothing.
  const refreshable = buckets.some((bucket) =>
    bucket.hit && [...bucket.fresh, ...bucket.expired].some((source) => askable(source, context)));
  return refreshable ? { ready: 0, expired: true } : undefined;
}

/** Whether a row's provider or indexer can be asked for a fresh copy. */
function askable(source: TorrentResult, context: CacheServeContext): boolean {
  if (source.indexerId === 'extension') return Boolean(source.providerName && context.providers.has(source.providerName));
  if (source.indexerId.startsWith('native:')) return context.nativeAllowed(source.providerName);
  return context.webPage || context.indexers.has(source.indexerId);
}
