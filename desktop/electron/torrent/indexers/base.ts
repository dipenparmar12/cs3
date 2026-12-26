import { createHash } from 'node:crypto';
// Type-only: erased at build, so it does not pull the parser into the graph.
import type { XMLParser } from 'fast-xml-parser';

import type { IndexerConfig, IndexerQuery, TorrentResult } from '../../../src/types/torrent';
import { parseReleaseName } from '../releaseParser.ts';
import { judgeQuality, qualityFields } from '../../../src/utils/sourceQuality.ts';

/**
 * Everything an adapter must produce. Normalisation to `TorrentResult`
 * (parsing, magnet construction, scoring) is handled centrally by
 * `finaliseResult` so adapters stay thin and consistent.
 */
export interface RawTorrent {
  title: string;
  /**
   * Either `infoHash` or `magnet` must be present; the other is derived.
   *
   * Unless `directUrl` is set — see below. An adapter answers with one shape or
   * the other, never both.
   */
  infoHash?: string;
  magnet?: string;
  torrentUrl?: string;
  sizeBytes?: number;
  seeders?: number;
  leechers?: number;
  publishedAt?: number;
  category?: string;
  /** Index of the playable file inside a multi-file torrent, when known. */
  fileIndex?: number;
  expectedFileName?: string;

  /**
   * A direct HTTP(S) stream, for adapters that return one instead of a torrent.
   *
   * The name of this type says torrent and for a long time that was the whole
   * truth, which is how the gap got here: `StremioAddonIndexer` filtered its
   * replies down to the ones carrying an `infoHash` because there was nowhere
   * to put the others. A Stremio `stream` object carries **either** `infoHash`
   * **or** `url`, and the `url` half is what every debrid-configured addon
   * answers with — an already-cached link at line speed, which is the most
   * reliable source shape in the ecosystem and the one this app discarded
   * completely.
   *
   * `TorrentResult` has carried direct links since extension providers started
   * returning them, so this is the adapter boundary catching up with the type it
   * produces, not a new concept. An adapter setting this leaves `infoHash` and
   * `magnet` unset; `finaliseResult` mints the identity.
   */
  directUrl?: string;
  /** Headers the origin requires — typically a Referer it 403s without. */
  directHeaders?: Record<string, string>;
  /** True when `directUrl` is an HLS playlist rather than a progressive file. */
  isM3u8?: boolean;
  /** True when `directUrl` is an MPEG-DASH manifest. */
  isDash?: boolean;
  /** The MIME type the source declared, when it declared one. */
  mimeType?: string;
}

export interface TorrentIndexer {
  readonly id: string;
  readonly name: string;
  /** Declared content specialisation; the registry uses it to skip irrelevant indexers. */
  readonly specialises: 'movie' | 'tv' | 'anime' | 'any';
  /** False when the adapter cannot serve this query (e.g. EZTV without an IMDb id). */
  canHandle(query: IndexerQuery): boolean;
  search(query: IndexerQuery, signal: AbortSignal): Promise<RawTorrent[]>;
}

/** Trackers appended to bare-infohash magnets so DHT-less peers are still reachable. */
export const DEFAULT_TRACKERS: readonly string[] = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.openbittorrent.com:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.tiny-vps.com:6969/announce',
  'udp://tracker.moeking.me:6969/announce',
  'udp://p4p.arenabg.com:1337/announce',
  'udp://movies.zsw.ca:6969/announce',
  'udp://tracker.dler.org:6969/announce',
  'udp://tracker.bitsearch.to:1337/announce',
  'http://tracker.openbittorrent.com:80/announce',
  'wss://tracker.openwebtorrent.com',
  'wss://tracker.btorrent.xyz',
  'wss://tracker.webtorrent.dev',
];

const INFOHASH_HEX_RE = /\b([a-f0-9]{40})\b/i;
const INFOHASH_B32_RE = /\b([a-z2-7]{32})\b/i;

/** Extracts a normalised lowercase hex infohash from a magnet URI. */
export function infoHashFromMagnet(magnet: string): string | undefined {
  const query = magnet.indexOf('?');
  if (query < 0) return undefined;
  const xt = new URLSearchParams(magnet.slice(query + 1)).getAll('xt').find(value => /^urn:btih:/i.test(value));
  if (!xt) return undefined;
  const value = xt.slice('urn:btih:'.length);
  if (INFOHASH_HEX_RE.test(value)) return value.toLowerCase();

  // Base32 infohashes appear on some older trackers; convert to hex.
  if (INFOHASH_B32_RE.test(value)) {
    try {
      return base32ToHex(value.toUpperCase());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function base32ToHex(input: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const char of input) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error(`Invalid base32 character: ${char}`);
    bits += index.toString(2).padStart(5, '0');
  }
  let hex = '';
  for (let i = 0; i + 4 <= bits.length; i += 4) {
    hex += parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex.toLowerCase().slice(0, 40);
}

export function buildMagnet(infoHash: string, displayName?: string): string {
  const params = [`xt=urn:btih:${infoHash.toLowerCase()}`];
  if (displayName) params.push(`dn=${encodeURIComponent(displayName)}`);
  for (const tracker of DEFAULT_TRACKERS) params.push(`tr=${encodeURIComponent(tracker)}`);
  return `magnet:?${params.join('&')}`;
}

/**
 * The `tr=` announce URLs carried by a magnet — `buildMagnet` read backwards.
 *
 * It lives here, beside its inverse, because it exists for a case where the
 * magnet stops being available: `TorrentEngine` hands `add()` a cached
 * `.torrent` buffer when it has one, and a buffer carries no magnet, so any
 * tracker the source named would silently vanish on exactly the second open the
 * cache was supposed to make faster. A swarm that gets quieter the second time
 * reads as the release dying.
 *
 * A regex rather than `new URL()`: a magnet is not hierarchical, and
 * `searchParams` does not survive the repeated-key form every indexer emits.
 * Anything that does not decode to a real announce URL is dropped — a malformed
 * entry here becomes a socket the client retries for the life of the torrent.
 */
export function trackersFromMagnet(magnet: string): string[] {
  const out: string[] = [];
  for (const match of magnet.matchAll(/[?&]tr=([^&]+)/gi)) {
    let url: string;
    try {
      url = decodeURIComponent(match[1]);
    } catch {
      continue;
    }
    if (/^(https?|udp|wss?):\/\/\S+$/i.test(url)) out.push(url);
  }
  return out;
}

/** Announce lists concatenated without duplicates, order preserved. */
export function mergeTrackers(...lists: readonly (readonly string[])[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const url of list) {
      if (seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

/**
 * Parses the size strings indexers emit ("1.4 GB", "700MiB", raw bytes).
 * Returns 0 when unparseable — the ranker treats 0 as "unknown" rather than "tiny".
 */
export function parseSize(value: string | number | undefined): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (!value) return 0;

  const text = String(value).trim();
  if (/^\d+$/.test(text)) return parseInt(text, 10);

  const match = text.match(/([\d.,]+)\s*([kmgt]?i?b)/i);
  if (!match) return 0;

  const amount = parseFloat(match[1].replace(/,/g, ''));
  if (!Number.isFinite(amount)) return 0;

  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    b: 1,
    kb: 1e3,
    kib: 1024,
    mb: 1e6,
    mib: 1024 ** 2,
    gb: 1e9,
    gib: 1024 ** 3,
    tb: 1e12,
    tib: 1024 ** 4,
  };
  return Math.round(amount * (multipliers[unit] ?? 1));
}

/**
 * A swarm count as reported, or `undefined` when the indexer did not say.
 *
 * Distinct from `parseIntSafe`, whose 0 for "missing" read every unreported
 * count as a dead torrent: the ranker's `minSeeders` floor then dropped
 * releases nobody had measured (`TorrentResult.seedersUnknown`).
 */
export function parseCount(value: unknown): number | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  const n = typeof value === 'number' ? value : parseInt(String(value).replace(/,/g, ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

export function parseIntSafe(value: unknown, fallback = 0): number {
  const n = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/**
 * The dedupe identity for a source that has no infohash of its own.
 *
 * A direct link is content-addressed by the only stable thing it has: its URL.
 * `ContentService.extensionSources` has minted ids this way since providers
 * started returning HTTP links, and this is deliberately the *same* function
 * under the same `ext-` prefix rather than a second scheme — an addon and an
 * extension that resolve a title to the same file host produce the same id and
 * collapse into one row, which is what `dedupeByInfoHash` is for. Two schemes
 * would show the viewer the same stream twice and call it two sources.
 *
 * It is not a real infohash and must never be handed to the torrent engine;
 * `directUrl` being set is what keeps it off that path.
 */
export function directSourceIdentity(address: string, headers?: Record<string, string>): string {
  const fields = Object.entries(headers ?? {}).map(([name, value]) => [name.toLowerCase(), value]);
  fields.sort(([left], [right]) => left.localeCompare(right));
  const identity = fields.length ? JSON.stringify([address, fields]) : address;
  return `ext-${createHash('sha1').update(identity).digest('hex').slice(0, 20)}`;
}

/**
 * Normalises a `RawTorrent` into a `TorrentResult`.
 * Returns null when no infohash can be established, since without one the
 * result can be neither deduped nor streamed.
 */
export function finaliseResult(
  raw: RawTorrent,
  indexer: Pick<IndexerConfig, 'id' | 'name'>
): TorrentResult | null {
  /**
   * A direct link is finished here and goes no further into the torrent half.
   *
   * Everything below this point derives, validates or builds a magnet, and none
   * of it applies: there is no swarm, no piece order and no infohash to check
   * against. `seeders: 1` is the same concession `extensionSources` makes for a
   * provider link — swarm health is meaningless for an HTTP stream, and the
   * ranker's `minSeeders` floor (1 by default) would otherwise reject every one
   * of them before the viewer saw it.
   *
   * It also means a debrid link ranks as though it had one seeder, which
   * understates it: a cached HTTP source is more reliable than a 500-seeder
   * torrent, not less. That is left alone deliberately — the provider path has
   * ranked its links this way all along, and a special case here would make two
   * identical sources sort differently depending on which lane found them.
   */
  if (raw.directUrl) {
    const quality = judgeQuality({ name: raw.title, fileName: raw.expectedFileName, url: raw.directUrl });
    return {
      infoHash: directSourceIdentity(raw.directUrl, raw.directHeaders),
      title: raw.title,
      magnet: '',
      directUrl: raw.directUrl,
      directHeaders: raw.directHeaders,
      isM3u8: raw.isM3u8,
      isDash: raw.isDash,
      mimeType: raw.mimeType,
      sizeBytes: raw.sizeBytes ?? 0,
      seeders: raw.seeders ?? 1,
      leechers: 0,
      indexerId: indexer.id,
      indexerName: indexer.name,
      publishedAt: raw.publishedAt,
      category: raw.category,
      // Never `fileIndex`: it names a file *inside* a torrent, and a direct
      // link has no archive to index into.
      expectedFileName: raw.expectedFileName,
      parsed: {
        ...parseReleaseName(raw.expectedFileName || raw.title),
        resolution: quality.resolution as TorrentResult['parsed']['resolution'],
      },
      ...qualityFields(quality),
      score: 0,
      scoreReasons: [],
    };
  }

  let infoHash = raw.infoHash?.toLowerCase();
  let magnet = raw.magnet;

  if (!infoHash && magnet) infoHash = infoHashFromMagnet(magnet);
  if (infoHash && !magnet) magnet = buildMagnet(infoHash, raw.title);

  // Some Torznab indexers only expose a .torrent URL; keep it so the engine can
  // resolve the infohash lazily at stream time.
  if (!infoHash || !magnet) {
    if (!raw.torrentUrl) return null;
    return {
      infoHash: infoHash ?? '',
      title: raw.title,
      magnet: magnet ?? '',
      torrentUrl: raw.torrentUrl,
      sizeBytes: raw.sizeBytes ?? 0,
      seeders: raw.seeders ?? 0,
      ...(raw.seeders === undefined ? { seedersUnknown: true } : {}),
      leechers: raw.leechers ?? 0,
      indexerId: indexer.id,
      indexerName: indexer.name,
      publishedAt: raw.publishedAt,
      category: raw.category,
      fileIndex: raw.fileIndex,
      expectedFileName: raw.expectedFileName,
      parsed: parseReleaseName(raw.expectedFileName || raw.title),
      score: 0,
      scoreReasons: [],
    };
  }

  if (!/^[a-f0-9]{40}$/.test(infoHash)) return null;

  return {
    infoHash,
    title: raw.title,
    magnet,
    torrentUrl: raw.torrentUrl,
    sizeBytes: raw.sizeBytes ?? 0,
    seeders: raw.seeders ?? 0,
    ...(raw.seeders === undefined ? { seedersUnknown: true } : {}),
    leechers: raw.leechers ?? 0,
    indexerId: indexer.id,
    indexerName: indexer.name,
    publishedAt: raw.publishedAt,
    category: raw.category,
    fileIndex: raw.fileIndex,
    expectedFileName: raw.expectedFileName,
    // When the indexer names the exact file, parse that instead of the pack
    // title: a season-pack name carries no episode number, but its file does.
    parsed: parseReleaseName(raw.expectedFileName || raw.title),
    score: 0,
    scoreReasons: [],
  };
}

/**
 * A season/episode folded into free text, which is all most of these sites take.
 *
 * Seven adapters across three files carried this identically. It looks trivial
 * enough to keep inline and is not: `S01E02` is the form indexers and release
 * groups actually name episodes in, so the zero-padding is the whole thing.
 * Drop it on one adapter and it searches `S1E2`, which matches almost nothing
 * in any torrent index — the site answers with a clean empty list, the row
 * reads as "this indexer has nothing for that episode", and it is the one
 * failure shape nobody investigates.
 *
 * A season with no episode is deliberately still narrowed to `S01`: that is how
 * season packs are named, and a bare title returns every episode of every
 * season ahead of the pack.
 */
export function withEpisodeTerms(query: IndexerQuery): string {
  const terms = [query.query];
  if (query.season !== undefined && query.episode !== undefined) {
    terms.push(
      `S${String(query.season).padStart(2, '0')}E${String(query.episode).padStart(2, '0')}`
    );
  } else if (query.season !== undefined) {
    terms.push(`S${String(query.season).padStart(2, '0')}`);
  }
  return terms.join(' ');
}

/**
 * The first mirror that answers, or the last failure.
 *
 * Public indexers move domains constantly, so every adapter here carries a
 * mirror list and needed the same loop around it. Two files had the identical
 * function and four call sites had it written out inline.
 *
 * Rethrowing the *last* error rather than the first is the deliberate part: the
 * first mirror in a list is usually the one that has been dead longest, and its
 * `ENOTFOUND` says nothing about why the others declined. What the diagnostics
 * screen needs is the reason the attempt that got furthest gave up.
 */
export async function tryMirrors<T>(
  mirrors: readonly string[],
  attempt: (base: string) => Promise<T>
): Promise<T> {
  let lastError: unknown = new Error('No mirrors configured');

  for (const base of mirrors) {
    try {
      return await attempt(base);
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

/**
 * An RSS parser built the first time an indexer needs one.
 *
 * `fast-xml-parser` costs **43ms warm and 710ms cold** to evaluate, and a
 * module-scope `new XMLParser(...)` in `builtins.ts` and `torznab.ts` put both
 * of those in front of `app.whenReady()` — for a parser that only ever runs
 * once somebody searches. Two call sites with two different configurations, so
 * the option object stays with the adapter that owns it and only the loading is
 * shared.
 *
 * The parser instance is cached per call site, not per process: it is stateless
 * and cheap to construct, and a shared one would have to reconcile the two
 * configurations — `torznab` needs `isArray`, `builtins` must not have it.
 */
export function lazyXmlParser(
  options: ConstructorParameters<typeof XMLParser>[0]
): () => Promise<XMLParser> {
  let parser: XMLParser | null = null;
  let loading: Promise<XMLParser> | null = null;
  return () => {
    if (parser) return Promise.resolve(parser);
    loading ??= import('fast-xml-parser').then((module) => {
      parser = new module.XMLParser(options);
      return parser;
    });
    return loading;
  };
}
