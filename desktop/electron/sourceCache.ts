import type { MeasuredMedia, SourceLifecycle, TorrentResult } from '../src/types/torrent';
import type { Datastore } from './datastore';
import { normaliseReleaseName } from '../src/utils/sourceIdentity.ts';
import { rejudged } from '../src/utils/sourceQuality.ts';

/**
 * Remembers which sources a title resolved to, so opening it again is instant.
 *
 * The governing rule is that **a resolved URL is a cached result, not the
 * source of truth**. The durable thing is the query that produced it — the
 * media URL plus season and episode — which is what a refresh replays. A cache
 * that stored only URLs would hand the player dead links and have no way to
 * recover.
 *
 * Expiry is per-source, not per-entry, because the two kinds of source age
 * completely differently:
 *
 * - A **magnet** never expires. Its infohash addresses content, not a server,
 *   and re-running discovery to "refresh" it is pure waste — the same magnet
 *   comes back. These are kept until the entry itself is evicted.
 * - A **provider link** is a temporary URL from someone else's CDN, frequently
 *   signed and typically valid for minutes to hours. These carry a deadline
 *   taken from the URL when it states one, and a conservative default when it
 *   does not.
 *
 * So a cache hit can be partially stale: the torrents in it are still good
 * while the provider links beside them have died. `read` reports exactly that,
 * and the caller refreshes only what actually needs refreshing.
 */

const KEY = 'source_cache_v1';

/**
 * How long a whole entry stays worth consulting. Beyond this, indexers have
 * likely picked up better releases and the entry is re-discovered from scratch.
 */
const ENTRY_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * How long an expired provider link is kept without any discovery returning it.
 *
 * An expired URL is worthless, but the row around it — which provider, which
 * release, at what resolution, and whether it ever played — is exactly what a
 * targeted refresh needs. It was thrown away on the next write after the link's
 * deadline (20 minutes for a link that states none), so one provider refresh
 * erased every other provider's findings. Rows are now kept this long unless a
 * successful refresh says the provider no longer lists them.
 */
const STALE_KEEP_MS = 30 * 24 * 60 * 60 * 1000;

/** Rows per entry; the oldest never-played expired rows go first. */
const MAX_SOURCES_PER_ENTRY = 400;

/**
 * Assumed lifetime for a provider link whose URL states no deadline.
 * Deliberately short: serving a dead link costs a failed playback and a
 * confused viewer, while re-resolving costs one provider call.
 */
const DEFAULT_LINK_TTL_MS = 20 * 60 * 1000;

/**
 * How many ambiguous failures a source survives before it is dropped.
 *
 * Three, and the number matters in both directions. A source removed on its
 * first failure would be removed by any passing network blip — and the cache
 * exists precisely to survive those. A source never removed accumulates
 * permanently dead links that get tried first on every play, which is the
 * failure mode a cache is supposed to prevent.
 */
const MAX_VALIDATION_FAILURES = 3;

/**
 * Whether a failure means the source is *gone*, or merely that this attempt
 * did not work.
 *
 * The distinction is the whole invalidation policy: a definitive answer removes
 * the source immediately, while anything else only counts against it. Getting
 * this wrong in the eager direction empties the cache every time the wifi drops;
 * getting it wrong in the lazy direction keeps serving 404s forever.
 *
 * `410 Gone` and `404 Not Found` are the server saying so outright. `403` is
 * deliberately **not** here: expired signed URLs and hotlink protection both
 * answer 403, and both are recoverable by re-resolving the same query — the
 * expiry machinery already handles them. Timeouts, resets, DNS failures and 5xx
 * are the server or the network having a bad moment, and none of them are
 * evidence about whether the file exists.
 */
export function isDefinitiveFailure(status: number | undefined, reason?: string): boolean {
  if (status === 404 || status === 410) return true;
  return /\b(410 gone|404 not found|no longer (exists|available)|file (was )?(deleted|removed))\b/i.test(
    reason ?? ''
  );
}

/** Entries are small, but an unbounded cache in a JSON datastore is not free. */
const MAX_ENTRIES = 600;

interface CacheEntry {
  key: string;
  /** The query that produced these sources — replayed to refresh them. */
  query: { mediaUrl: string; season?: number; episode?: number };
  sources: TorrentResult[];
  /** Epoch millis per source infohash, for links that carry a deadline. */
  expiresAt: Record<string, number>;
  /**
   * When each source was last confirmed to work, and how many times running it
   * has failed for a reason that was not conclusive.
   *
   * Kept per source rather than per entry because they age independently — the
   * whole reason `read` splits fresh from expired. A source that plays resets
   * its own counter; one that keeps failing is dropped without taking its
   * neighbours with it.
   */
  validatedAt?: Record<string, number>;
  failures?: Record<string, number>;
  /** When discovery last returned each row. Expired rows age out from here. */
  seenAt?: Record<string, number>;
  /** When each row last played for real (10 s of playback, not a click). */
  playedAt?: Record<string, number>;
  /** The release that played most recently: what a reopen restores first. */
  lastPlayed?: { hash: string; releaseKey: string; provider: string; at: number };
  createdAt: number;
  lastUsedAt: number;
}

/** Where a cached row is in its life; defined beside `TorrentResult`. */
export type { SourceLifecycle };

export interface CacheReadResult {
  /** Sources still believed good. May be empty even when an entry exists. */
  fresh: TorrentResult[];
  /** Sources whose links have expired and need re-resolving. */
  expired: TorrentResult[];
  /** True when an entry existed at all. */
  hit: boolean;
  /** Per infohash, for the rows above. */
  lifecycle?: Record<string, SourceLifecycle>;
  /** What played last, so a reopen restores it and refreshes its provider first. */
  lastPlayed?: { hash: string; releaseKey: string; provider: string; at: number };
  /** What each row has proved, per infohash, for ranking (`cs3/sourceReliability.ts`). */
  evidence?: Record<string, SourceEvidence>;
}

/** What one cached row has shown about itself. Absent fields were never observed. */
export interface SourceEvidence {
  playedAt?: number;
  validatedAt?: number;
  failures?: number;
}

/**
 * What makes two rows the same release across re-resolves.
 *
 * A direct link's `infoHash` is the hash of its URL, so a freshly signed link
 * is a different id for the identical file. The provider, the release name and
 * the resolution are what stay put; a torrent is its real hash.
 */
export function releaseKeyOf(source: TorrentResult): string {
  if (!source.directUrl && source.infoHash) return `hash:${source.infoHash.toLowerCase()}`;
  const provider = normaliseReleaseName(source.providerName || source.indexerName);
  const resolution = source.parsed?.resolution ?? '';
  return `${provider}|${normaliseReleaseName(source.title)}|${resolution}`;
}

/** Rows from before the provider's number was judged; see `rejudged`. */
const judged = (entry: CacheEntry): CacheEntry =>
  Array.isArray(entry?.sources) ? { ...entry, sources: entry.sources.map(rejudged) } : entry;

function providerOf(source: TorrentResult): string {
  return (source.providerName || source.indexerName || 'Other').split(',')[0].trim() || 'Other';
}

const STALE_LIFECYCLES: ReadonlySet<SourceLifecycle> = new Set(['expired', 'temporarily-unavailable', 'failed']);

function withoutLifecycle(source: TorrentResult): TorrentResult {
  const { lifecycle: _lifecycle, ...rest } = source;
  return rest;
}

/** A source that plays from a magnet or infohash never needs refreshing. */
function isPermanent(source: TorrentResult): boolean {
  return !source.directUrl && Boolean(source.magnet || source.infoHash);
}

/**
 * Reads a deadline out of a signed URL.
 *
 * CDNs advertise expiry in the query string far more often than in a header,
 * and the handful of parameter names below cover the great majority of what
 * providers actually hand back. A JWT-style token is also checked, because
 * several providers sign links that way and the `exp` claim is authoritative.
 * Anything unrecognised falls back to a TTL rather than being assumed eternal.
 */
export function deadlineFromUrl(url: string): number | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }

  // Case-insensitively: CloudFront signs with `Expires` (capital E) and
  // `URLSearchParams.get` is case-sensitive, so a literal lookup misses the
  // single most common signed-URL scheme on the web.
  const params = new Map<string, string>();
  for (const [name, value] of parsed.searchParams) {
    if (!params.has(name.toLowerCase())) params.set(name.toLowerCase(), value);
  }

  for (const name of ['expires', 'expire', 'expiry', 'exp', 'e', 'valid_until', 'oe']) {
    const raw = params.get(name);
    if (!raw) continue;

    // Seconds and milliseconds are both used; hex appears in some CDN schemes.
    const asNumber = /^[0-9a-f]{8,}$/i.test(raw) && !/^\d+$/.test(raw)
      ? parseInt(raw, 16)
      : Number(raw);
    if (!Number.isFinite(asNumber) || asNumber <= 0) continue;

    const millis = asNumber > 1e12 ? asNumber : asNumber * 1000;
    // Guard against a parameter that merely looks like a timestamp.
    if (millis > Date.now() - 86_400_000 && millis < Date.now() + 365 * 86_400_000) {
      return millis;
    }
  }

  // JWT in the path or a token parameter: decode the payload's `exp` claim.
  const jwt = url.match(/eyJ[A-Za-z0-9_-]{8,}\.([A-Za-z0-9_-]{8,})\./);
  if (jwt) {
    try {
      const payload = JSON.parse(
        Buffer.from(jwt[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')
      ) as { exp?: number };
      if (typeof payload.exp === 'number' && payload.exp > 0) return payload.exp * 1000;
    } catch {
      // Not a JWT after all; the TTL fallback covers it.
    }
  }

  return null;
}

export class SourceCache {
  private datastore: Datastore;
  /**
   * The cache as parsed from one particular stored string.
   *
   * Every read used to `JSON.parse` the whole cache — 1.94MB on a real install,
   * 6.07ms a parse — and card states ask once per poster, twice (origin and all
   * scopes). A home screen of 738 titles was therefore **~9 seconds of main
   * thread**, during which Windows marks the window Not Responding; a search
   * re-asked on every provider that answered. The datastore hands back the same
   * string until something writes, so comparing it is a pointer check and the
   * parse happens once per write rather than once per card.
   *
   * Read-only, and only for {@link peek}. Paths that modify an entry still
   * parse their own copy, so nothing they change can leak into this one.
   */
  private parsed: { raw: string; byKey: Map<string, CacheEntry> } | null = null;

  constructor(datastore: Datastore) {
    this.datastore = datastore;
  }

  /**
   * Incognito (PRD-52 §9). While set, the cache answers from an in-memory copy
   * seeded with what was persisted, and every write — new sources, successes,
   * failures — lands in that copy only. Reuse, expiry and failure suppression
   * keep working for the session; nothing about it reaches the datastore, and
   * leaving the mode discards it.
   */
  private volatile: CacheEntry[] | null = null;

  public setVolatileMode(active: boolean): void {
    if (active === Boolean(this.volatile)) return;
    this.volatile = active ? this.persisted() : null;
  }

  /**
   * Told about every discovery that produced sources.
   *
   * The library keeps a durable copy of what was found for the titles on it;
   * this is how it hears, without every discovery path having to remember to
   * tell it.
   */
  private writeListener:
    | ((mediaUrl: string, sources: TorrentResult[], season?: number, episode?: number) => void)
    | null = null;

  public onWrite(
    listener: (mediaUrl: string, sources: TorrentResult[], season?: number, episode?: number) => void
  ): void {
    this.writeListener = listener;
  }

  private static keyFor(mediaUrl: string, season?: number, episode?: number): string {
    return `${mediaUrl}|${season ?? ''}|${episode ?? ''}`;
  }

  private load(): CacheEntry[] {
    if (this.volatile) return structuredClone(this.volatile);
    return this.persisted();
  }

  private persisted(): CacheEntry[] {
    const stored = this.datastore.getObject<CacheEntry[]>(KEY, []);
    return Array.isArray(stored) ? stored.map(judged) : [];
  }

  private snapshot(): Map<string, CacheEntry> {
    if (this.volatile) return new Map(this.volatile.map((entry) => [entry.key, entry]));
    const raw = this.datastore.getString(KEY, '');
    if (this.parsed?.raw === raw) return this.parsed.byKey;
    let entries: unknown = [];
    try {
      entries = raw ? JSON.parse(raw) : [];
    } catch {
      entries = [];
    }
    const byKey = new Map<string, CacheEntry>();
    for (const entry of Array.isArray(entries) ? (entries as CacheEntry[]) : []) {
      if (entry?.key) byKey.set(entry.key, judged(entry));
    }
    this.parsed = { raw, byKey };
    return byKey;
  }

  private save(entries: CacheEntry[]): void {
    const pruned = entries
      .filter((entry) => Date.now() - (entry.lastUsedAt ?? entry.createdAt) < ENTRY_TTL_MS)
      .sort((a, b) => b.lastUsedAt - a.lastUsedAt)
      .slice(0, MAX_ENTRIES);
    if (this.volatile) {
      this.volatile = pruned;
      return;
    }
    this.datastore.setObject(KEY, pruned);
  }

  /**
   * Returns what is cached for a query, split into usable and expired.
   *
   * Splitting rather than invalidating wholesale is the point: a title cached a
   * day ago typically still has perfectly good magnets sitting next to dead
   * provider links, and throwing both away would make the cache useless exactly
   * when it is most valuable.
   */
  public read(mediaUrl: string, season?: number, episode?: number): CacheReadResult {
    const result = this.peek(mediaUrl, season, episode);
    if (result.hit) {
      const key = SourceCache.keyFor(mediaUrl, season, episode);
      const entries = this.load();
      const entry = entries.find((item) => item.key === key);
      if (entry) entry.lastUsedAt = Date.now();
      this.save(entries);
    }
    return result;
  }
  /**
   * The same split as {@link read}, without recording a use.
   *
   * `read` stamps `lastUsedAt` and writes the whole cache back, which is right
   * when something is about to be played from it and wrong for a question asked
   * speculatively. The prefetcher asks "would this be answered from cache?"
   * before deciding whether to scrape at all, and that question must not itself
   * cost a datastore write — nor should it promote an entry the user never
   * actually opened.
   */
  public peek(mediaUrl: string, season?: number, episode?: number): CacheReadResult {
    const entry = this.snapshot().get(SourceCache.keyFor(mediaUrl, season, episode));
    if (!entry || !Array.isArray(entry.sources) || !entry.expiresAt || Date.now() - (entry.lastUsedAt ?? entry.createdAt) >= ENTRY_TTL_MS) {
      return { fresh: [], expired: [], hit: false };
    }

    const now = Date.now();
    const fresh: TorrentResult[] = [];
    const expired: TorrentResult[] = [];
    const lifecycle: Record<string, SourceLifecycle> = {};
    const evidence: Record<string, SourceEvidence> = {};
    for (const source of entry.sources) {
      const hash = source.infoHash;
      const proof: SourceEvidence = {};
      if (entry.playedAt?.[hash]) proof.playedAt = entry.playedAt[hash];
      if (entry.validatedAt?.[hash]) proof.validatedAt = entry.validatedAt[hash];
      if (entry.failures?.[hash]) proof.failures = entry.failures[hash];
      if (proof.playedAt || proof.validatedAt || proof.failures) evidence[hash] = proof;
      const failures = entry.failures?.[hash] ?? 0;
      const played = Boolean(entry.playedAt?.[hash]);
      if (isPermanent(source)) {
        fresh.push(source);
        lifecycle[hash] = played ? 'previously-played' : entry.validatedAt?.[hash] ? 'available' : 'discovered';
        continue;
      }
      const deadline = entry.expiresAt[hash];
      // A link that failed for good is not offered as playable, whatever its
      // stated deadline says; the row stays so its provider can be asked again.
      if (deadline && deadline > now && failures < MAX_VALIDATION_FAILURES) {
        fresh.push(source);
        lifecycle[hash] = played ? 'previously-played' : entry.validatedAt?.[hash] ? 'available' : 'discovered';
      } else {
        expired.push(source);
        lifecycle[hash] = failures >= MAX_VALIDATION_FAILURES ? 'failed' : failures > 0 ? 'temporarily-unavailable' : 'expired';
      }
    }
    return { fresh, expired, hit: true, lifecycle, lastPlayed: entry.lastPlayed, evidence };
  }

  /**
   * Records the sources a discovery run produced, merging with what is cached.
   *
   * Nothing a run did not mention is lost merely because it was not mentioned:
   * a refresh of one provider says nothing about the others, and a link past its
   * deadline is a stale *address*, not a vanished source. A row leaves only when
   *
   * - an authoritative refresh of its provider (`replace`) returned rows and
   *   this one is not among them;
   * - a fresher link for the same release replaced it (its play history moves
   *   to the new row);
   * - it has been expired and unseen for {@link STALE_KEEP_MS}; or
   * - the viewer cleared it (`force`).
   *
   * `replace` with nothing returned by that provider changes nothing: a failed
   * or empty answer is not evidence that the provider dropped the title.
   */
  public write(
    mediaUrl: string,
    sources: TorrentResult[],
    season?: number,
    episode?: number,
    replace?: (source: TorrentResult) => boolean,
    options: { force?: boolean } = {}
  ): void {
    if (sources.length === 0 && !options.force) return;

    const key = SourceCache.keyFor(mediaUrl, season, episode);
    const now = Date.now();
    const allEntries = this.load();
    const previous = allEntries.find((e) => e.key === key);

    const expiresAt: Record<string, number> = {};
    const seenAt: Record<string, number> = {};
    const seen = new Set<string>();
    const merged: TorrentResult[] = [];

    for (const tagged of sources) {
      // A row the cache itself reported as stale is not a discovery answer:
      // writing it back would stamp it seen now and give it a fresh deadline,
      // reviving a dead link as playable. The lifecycle is the cache's to work
      // out on read, never something stored.
      if (tagged.lifecycle && STALE_LIFECYCLES.has(tagged.lifecycle)) continue;
      const source = tagged.lifecycle ? withoutLifecycle(tagged) : tagged;
      if (source.infoHash && seen.has(source.infoHash)) continue;
      if (source.infoHash) seen.add(source.infoHash);
      merged.push(source);
      seenAt[source.infoHash] = now;
      if (isPermanent(source)) continue;
      const stated = source.directUrl ? deadlineFromUrl(source.directUrl) : null;
      expiresAt[source.infoHash] = stated ?? now + DEFAULT_LINK_TTL_MS;
    }

    const authoritative = Boolean(replace) && (options.force || sources.some((s) => replace!(s)));
    const newReleases = new Map<string, string>();
    for (const source of merged) if (!isPermanent(source)) newReleases.set(releaseKeyOf(source), source.infoHash);

    // What a superseded row knew about itself moves to the row replacing it.
    const playedAt: Record<string, number> = {};
    const validatedAt: Record<string, number> = {};
    const failures: Record<string, number> = {};
    let lastPlayed = previous?.lastPlayed;
    const keepMeasured = ({ measured }: TorrentResult, hash: string) => {
      const at = measured ? merged.findIndex((row) => row.infoHash === hash && !row.measured) : -1;
      if (at >= 0) merged[at] = { ...merged[at], measured };
    };

    if (previous) {
      for (const prev of previous.sources) {
        if (authoritative && replace!(prev)) continue;
        if (prev.infoHash && seen.has(prev.infoHash)) {
          if (previous.playedAt?.[prev.infoHash]) playedAt[prev.infoHash] = previous.playedAt[prev.infoHash];
          if (previous.validatedAt?.[prev.infoHash]) validatedAt[prev.infoHash] = previous.validatedAt[prev.infoHash];
          if (previous.failures?.[prev.infoHash]) failures[prev.infoHash] = previous.failures[prev.infoHash];
          keepMeasured(prev, prev.infoHash);
          continue;
        }
        if (!isPermanent(prev)) {
          const fresherHash = newReleases.get(releaseKeyOf(prev));
          if (fresherHash) {
            const playedWhen = previous.playedAt?.[prev.infoHash];
            if (playedWhen) playedAt[fresherHash] = Math.max(playedAt[fresherHash] ?? 0, playedWhen);
            const validatedWhen = previous.validatedAt?.[prev.infoHash];
            if (validatedWhen) validatedAt[fresherHash] = Math.max(validatedAt[fresherHash] ?? 0, validatedWhen);
            keepMeasured(prev, fresherHash);
            if (previous.lastPlayed?.hash === prev.infoHash) {
              lastPlayed = { ...previous.lastPlayed, hash: fresherHash };
            }
            continue;
          }
        }
        const lastSeen = previous.seenAt?.[prev.infoHash] ?? previous.createdAt;
        const deadline = previous.expiresAt[prev.infoHash];
        const expired = !isPermanent(prev) && !(deadline && deadline > now);
        if (expired && now - lastSeen > STALE_KEEP_MS && !previous.playedAt?.[prev.infoHash]) continue;
        if (prev.infoHash) seen.add(prev.infoHash);
        merged.push(prev);
        seenAt[prev.infoHash] = lastSeen;
        if (!isPermanent(prev)) expiresAt[prev.infoHash] = deadline ?? 0;
        if (previous.playedAt?.[prev.infoHash]) playedAt[prev.infoHash] = previous.playedAt[prev.infoHash];
        if (previous.validatedAt?.[prev.infoHash]) validatedAt[prev.infoHash] = previous.validatedAt[prev.infoHash];
        if (previous.failures?.[prev.infoHash]) failures[prev.infoHash] = previous.failures[prev.infoHash];
      }
    }

    // A bound, not a policy: expired, never-played rows go first, oldest first.
    if (merged.length > MAX_SOURCES_PER_ENTRY) {
      const rank = (source: TorrentResult): number => {
        if (playedAt[source.infoHash]) return 3;
        if (isPermanent(source) || (expiresAt[source.infoHash] ?? 0) > now) return 2;
        return 1;
      };
      merged.sort((a, b) => rank(b) - rank(a) || (seenAt[b.infoHash] ?? 0) - (seenAt[a.infoHash] ?? 0));
      merged.length = MAX_SOURCES_PER_ENTRY;
    }

    const kept = new Set(merged.map((source) => source.infoHash));
    const only = (record: Record<string, number>) =>
      Object.fromEntries(Object.entries(record).filter(([hash]) => kept.has(hash)));

    const entries = allEntries.filter((e) => e.key !== key);
    if (merged.length) entries.push({
      key,
      query: { mediaUrl, season, episode },
      sources: merged,
      expiresAt: only(expiresAt),
      seenAt: only(seenAt),
      playedAt: only(playedAt),
      validatedAt: only(validatedAt),
      failures: only(failures),
      lastPlayed: lastPlayed && kept.has(lastPlayed.hash) ? lastPlayed : previous?.lastPlayed,
      createdAt: previous?.createdAt ?? now,
      lastUsedAt: now,
    });
    this.save(entries);

    try {
      if (!this.volatile && merged.length) this.writeListener?.(mediaUrl, merged, season, episode);
    } catch {
      // A listener is a convenience; the cache write above is what matters.
    }
  }

  /**
   * Records that a source was just proved to work.
   *
   * Clears its failure count as well as stamping the time: a source that plays
   * has demonstrably recovered, and carrying two old failures forward would
   * have it dropped by the next unrelated blip.
   */
  public recordSuccess(
    mediaUrl: string,
    infoHash: string,
    season?: number,
    episode?: number,
    measured?: MeasuredMedia
  ): void {
    const entries = this.load();
    const matches = this.containing(entries, mediaUrl, infoHash, season, episode);
    if (!matches.length) return;
    for (const entry of matches) {
      const now = Date.now();
      (entry.validatedAt ??= {})[infoHash] = now;
      (entry.playedAt ??= {})[infoHash] = now;
      entry.lastUsedAt = now;
      const row = entry.sources.find((source) => source.infoHash === infoHash);
      if (row && measured) row.measured = measured;
      if (row) entry.lastPlayed = { hash: infoHash, releaseKey: releaseKeyOf(row), provider: providerOf(row), at: now };
      if (entry.failures) delete entry.failures[infoHash];
    }
    this.save(entries);
  }

  /** Playback knows the title, not which of the two buckets supplied this hash. */
  private containing(entries: CacheEntry[], mediaUrl: string, hash: string, season?: number, episode?: number) {
    const keys = new Set([mediaUrl, mediaUrl + '#all'].map((url) => SourceCache.keyFor(url, season, episode)));
    return entries.filter((e) => keys.has(e.key) && e.sources.some((s) => s.infoHash === hash));
  }
  /**
   * Records that a source failed, and drops it when that verdict is final.
   *
   * The two paths are the policy §2 asks for. A definitive answer — the server
   * saying the file is not there — removes the source now, because no amount of
   * retrying changes a 404. Anything else is counted: a timeout, a reset, a 5xx
   * or a 403 is the network or the host having a moment, and a cache that
   * forgets everything on the first bad minute is worse than no cache. Only
   * after {@link MAX_VALIDATION_FAILURES} such failures is the source dropped.
   *
   * Returns whether the source was removed, so the caller can say so.
   */
  public recordFailure(
    mediaUrl: string,
    infoHash: string,
    failure: { status?: number; reason?: string },
    season?: number,
    episode?: number
  ): boolean {
    const entries = this.load();
    const matches = this.containing(entries, mediaUrl, infoHash, season, episode);
    if (!matches.length) return false;
    const failures = Math.max(...matches.map((entry) => entry.failures?.[infoHash] ?? 0)) + 1;
    const definitive = isDefinitiveFailure(failure.status, failure.reason);
    // A provider link that died keeps its row: the address is dead, the provider
    // and release are not, and a refresh of that provider replaces the row. Only
    // a torrent, which is content-addressed, has nothing to come back to.
    const direct = matches.every((entry) => entry.sources.some((s) => s.infoHash === infoHash && !isPermanent(s)));
    const remove = !direct && (definitive || failures >= MAX_VALIDATION_FAILURES);
    for (const entry of matches) {
      if (entry.validatedAt) delete entry.validatedAt[infoHash];
      if (direct) {
        (entry.failures ??= {})[infoHash] = definitive ? Math.max(failures, MAX_VALIDATION_FAILURES) : failures;
        if (definitive) entry.expiresAt[infoHash] = 0;
      } else if (remove) {
        entry.sources = entry.sources.filter((source) => source.infoHash !== infoHash);
        if (entry.failures) delete entry.failures[infoHash];
        delete entry.expiresAt[infoHash];
      } else {
        (entry.failures ??= {})[infoHash] = failures;
      }
    }
    this.save(entries.filter((entry) => entry.sources.length > 0));
    return remove;
  }
  /** Drops one entry, for when its sources turn out to be permanently dead. */
  public invalidate(mediaUrl: string, season?: number, episode?: number): void {
    const key = SourceCache.keyFor(mediaUrl, season, episode);
    this.save(this.load().filter((e) => e.key !== key));
  }

  /**
   * Drops what is cached for one title (or one episode of it), and nothing else.
   *
   * `cacheKeys` are the addresses the title is stored under — the page and its
   * widened `#all` twin — so the viewer's "these sources are wrong" removes both
   * answers rather than leaving the other scope to serve the same stale list.
   * Returns how many sources went, so the caller can say so; zero is an
   * ordinary answer, not an error.
   */
  public forget(cacheKeys: string[], season?: number, episode?: number): number {
    const keys = new Set(cacheKeys.map((url) => SourceCache.keyFor(url, season, episode)));
    const entries = this.load();
    let removed = 0;
    const kept = entries.filter((entry) => {
      if (!keys.has(entry.key)) return true;
      removed += entry.sources.length;
      return false;
    });
    if (kept.length !== entries.length) this.save(kept);
    return removed;
  }

  public clear(): void {
    if (this.volatile) this.volatile = [];
    this.datastore.setObject(KEY, []);
  }

  public stats(): { entries: number; sources: number } {
    const entries = this.load();
    return {
      entries: entries.length,
      sources: entries.reduce((total, entry) => total + entry.sources.length, 0),
    };
  }
}
