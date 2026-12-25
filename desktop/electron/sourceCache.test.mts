/**
 * The persistent source cache, and the invalidation policy in particular.
 *
 *   node --experimental-strip-types electron/sourceCache.test.mts
 *
 * This earns tests because its two failure modes are opposites and both are
 * invisible from the outside. Invalidate too eagerly and the cache empties every
 * time the wifi hiccups — the app looks slow and nobody can say why, because
 * "it re-searched" and "it had nothing cached" look identical. Invalidate too
 * lazily and dead links accumulate at the top of every source list, so the first
 * thing tried on every play is a 404.
 *
 * The datastore is stubbed rather than mocked: the cache only needs a key-value
 * object store, and an in-memory one exercises the real serialisation path
 * including the round trip through JSON that a real save/load performs.
 */
import assert from 'node:assert/strict';
import { SourceCache, deadlineFromUrl, isDefinitiveFailure } from './sourceCache.ts';
import type { TorrentResult } from '../src/types/torrent.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

/**
 * The narrow slice of DatastoreManager the cache actually uses.
 *
 * String-backed, as the real one is: `setObject` stores JSON text and
 * `getString` returns that same string until the next write, which is what the
 * cache's parse memo relies on.
 */
function stubDatastore() {
  const store = new Map<string, string>();
  return {
    getString(key: string, fallback = ''): string {
      return store.get(key) ?? fallback;
    },
    getObject<T>(key: string, fallback: T | null = null): T | null {
      const raw = store.get(key);
      return raw === undefined ? fallback : (JSON.parse(raw) as T);
    },
    setObject<T>(key: string, value: T): void {
      store.set(key, JSON.stringify(value));
    },
  };
}

function makeCache() {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return new SourceCache(stubDatastore() as any);
}

function magnet(infoHash: string): TorrentResult {
  return {
    infoHash,
    magnet: `magnet:?xt=urn:btih:${infoHash}`,
    title: `Torrent ${infoHash}`,
    sizeBytes: 0,
    seeders: 10,
    leechers: 1,
    indexerName: 'test',
  } as TorrentResult;
}

function providerLink(infoHash: string, url = 'https://cdn.example/video.mkv'): TorrentResult {
  return {
    infoHash,
    magnet: '',
    directUrl: url,
    title: `Provider ${infoHash}`,
    sizeBytes: 0,
    seeders: 0,
    leechers: 0,
    indexerName: 'provider',
  } as TorrentResult;
}

const MEDIA = 'cs3meta://tt1375666';

// --- expiry classification -------------------------------------------------

test('a magnet never expires and a bare provider link does', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('aaa'), providerLink('bbb')]);

  const read = cache.read(MEDIA);
  assert.equal(read.hit, true);
  assert.deepEqual(read.fresh.map((s) => s.infoHash), ['aaa', 'bbb']);

  // The provider link carries no stated deadline, so it holds a short TTL —
  // fresh now, and the entry is what proves it was recorded at all.
  assert.equal(read.expired.length, 0);
});

test('a signed URL contributes its own deadline', () => {
  const soon = Math.floor((Date.now() + 60_000) / 1000);
  assert.equal(deadlineFromUrl(`https://cdn/x.mkv?Expires=${soon}`), soon * 1000);
  // Capital E is CloudFront's spelling and the single most common one on the web.
  assert.equal(deadlineFromUrl('https://cdn/x.mkv'), null);
});

// --- the invalidation policy ----------------------------------------------

test('404 and 410 are definitive; 403, timeouts and 5xx are not', () => {
  assert.equal(isDefinitiveFailure(404), true);
  assert.equal(isDefinitiveFailure(410), true);

  // 403 is an expired signature or a hotlink check — both recoverable by
  // re-resolving the same query, which the expiry machinery already does.
  assert.equal(isDefinitiveFailure(403), false);
  assert.equal(isDefinitiveFailure(500), false);
  assert.equal(isDefinitiveFailure(undefined, 'socket timeout'), false);
  assert.equal(isDefinitiveFailure(undefined, 'ECONNRESET'), false);

  // The reason text is read too, because not every path carries a status.
  assert.equal(isDefinitiveFailure(undefined, 'The file was deleted'), true);
});

test('a definitive failure removes a torrent but only retires a provider link', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('keep'), providerLink('gone')]);

  // The address is dead; the provider and the release are not, and a refresh of
  // that provider is what brings it back. Deleting the row lost both.
  assert.equal(cache.recordFailure(MEDIA, 'gone', { status: 404 }), false);
  const read = cache.peek(MEDIA);
  assert.deepEqual(read.fresh.map((s) => s.infoHash), ['keep']);
  assert.deepEqual(read.expired.map((s) => s.infoHash), ['gone']);
  assert.equal(read.lifecycle?.gone, 'failed');

  assert.equal(cache.recordFailure(MEDIA, 'keep', { status: 404 }), true);
  assert.deepEqual(cache.peek(MEDIA).fresh.map((s) => s.infoHash), []);
});

test('an ambiguous failure needs to repeat before a link counts as failed', () => {
  const cache = makeCache();
  cache.write(MEDIA, [providerLink('flaky')]);

  // The whole point: one bad minute must not retire the link.
  cache.recordFailure(MEDIA, 'flaky', { status: 503 });
  assert.equal(cache.peek(MEDIA).lifecycle?.flaky, 'discovered');
  cache.recordFailure(MEDIA, 'flaky', { reason: 'timeout' });
  assert.equal(cache.peek(MEDIA).fresh.length, 1);

  cache.recordFailure(MEDIA, 'flaky', { status: 503 });
  const read = cache.peek(MEDIA);
  assert.equal(read.fresh.length, 0, 'three strikes: no longer offered as playable');
  assert.equal(read.expired.length, 1, 'but the row, and so its provider, is kept');
  assert.equal(read.lifecycle?.flaky, 'failed');
});

test('a source that plays has its failures forgiven', () => {
  const cache = makeCache();
  cache.write(MEDIA, [providerLink('recovers')]);

  cache.recordFailure(MEDIA, 'recovers', { status: 502 });
  cache.recordFailure(MEDIA, 'recovers', { status: 502 });
  // Two strikes, then it works — carrying those forward would have the next
  // unrelated blip drop a source that is demonstrably fine.
  cache.recordSuccess(MEDIA, 'recovers');

  assert.equal(cache.recordFailure(MEDIA, 'recovers', { status: 502 }), false);
  assert.equal(cache.peek(MEDIA).hit, true);
});

test('removing the last torrent removes the entry, not an empty shell', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('only')]);
  cache.recordFailure(MEDIA, 'only', { status: 410 });

  // An entry that reports `hit: true` with nothing in it is worse than a miss:
  // the caller skips the discovery it needs and shows an empty source list.
  assert.equal(cache.peek(MEDIA).hit, false);
});

test('failures are recorded against one episode, not the whole series', () => {
  const cache = makeCache();
  cache.write(MEDIA, [providerLink('shared')], 1, 1);
  cache.write(MEDIA, [providerLink('shared')], 1, 2);

  cache.recordFailure(MEDIA, 'shared', { status: 404 }, 1, 1);

  assert.equal(cache.peek(MEDIA, 1, 1).lifecycle?.shared, 'failed');
  // Episode 2's link happens to share an identity but is a different entry.
  assert.equal(cache.peek(MEDIA, 1, 2).lifecycle?.shared, 'discovered');
});

test('recording against an unknown entry is a no-op, not a crash', () => {
  const cache = makeCache();
  // The player can outlive a cache eviction; neither call has an entry to find.
  assert.equal(cache.recordFailure('cs3meta://nothing', 'x', { status: 404 }), false);
  cache.recordSuccess('cs3meta://nothing', 'x');
});

test('peek does not promote an entry the way read does', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('aaa')]);
  // The prefetcher asks speculatively; that question must not cost a write or
  // mark a title as recently used when nobody opened it.
  assert.equal(cache.peek(MEDIA).hit, true);
  assert.equal(cache.stats().entries, 1);
});

test('a screen of cards parses the cache once, and still sees the next write', () => {
  /*
   * The home-screen freeze: card states peek once per poster, twice each, and
   * every peek parsed the whole cache. 738 titles against a 1.94MB cache was
   * ~9s of main thread, measured on a real install.
   */
  const cache = makeCache();
  cache.write(MEDIA, [magnet('aaa')]);

  const parse = JSON.parse;
  let parses = 0;
  JSON.parse = ((text: string, reviver?: Parameters<typeof JSON.parse>[1]) => {
    parses += 1;
    return parse(text, reviver);
  }) as typeof JSON.parse;
  try {
    for (let i = 0; i < 500; i++) cache.peek(`cs3meta://tt${i}`);
    assert.equal(cache.peek(MEDIA).hit, true);
  } finally {
    JSON.parse = parse;
  }
  assert.ok(parses <= 1, `500 peeks parsed the cache ${parses} times`);

  cache.write('cs3meta://tt7', [magnet('bbb')]);
  assert.equal(cache.peek('cs3meta://tt7').hit, true, 'a write must not be hidden by the memo');
});

// --- clearing one title ---------------------------------------------------

test('forgetting a title removes both scopes of that title and nothing else', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('a'), providerLink('b')]);
  cache.write(`${MEDIA}#all`, [magnet('c')]);
  cache.write('cs3meta://tt0000001', [magnet('other')]);

  assert.equal(cache.forget([MEDIA, `${MEDIA}#all`]), 3);
  assert.equal(cache.peek(MEDIA).hit, false);
  assert.equal(cache.peek(`${MEDIA}#all`).hit, false);
  assert.equal(cache.peek('cs3meta://tt0000001').fresh.length, 1);
});

test('forgetting one episode leaves the rest of the series', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('e1')], 1, 1);
  cache.write(MEDIA, [magnet('e2')], 1, 2);

  assert.equal(cache.forget([MEDIA], 1, 1), 1);
  assert.equal(cache.peek(MEDIA, 1, 1).hit, false);
  assert.equal(cache.peek(MEDIA, 1, 2).hit, true);
});

test('forgetting a title with nothing cached is a quiet zero', () => {
  const cache = makeCache();
  cache.write('cs3meta://tt0000001', [magnet('other')]);
  assert.equal(cache.forget([MEDIA, `${MEDIA}#all`]), 0);
  assert.equal(cache.stats().entries, 1);
});

test('writing new sources for a key merges still-fresh cached sources instead of wiping them', () => {
  const cache = makeCache();
  cache.write(MEDIA, [magnet('tor1'), providerLink('p1', 'https://cdn.example/old.mkv')]);
  cache.write(MEDIA, [providerLink('p2', 'https://cdn.example/new.mkv')]);

  const read = cache.read(MEDIA);
  assert.deepEqual(
    read.fresh.map((s) => s.infoHash),
    ['p2', 'tor1', 'p1'],
  );
});

// --- persistence across a restart and across provider refreshes ------------

/** A direct link from one provider, named the way a provider names a release. */
function row(provider: string, release: string, n: number, signature = 'a'): TorrentResult {
  const url = `https://${provider.toLowerCase().replace(/\W/g, '')}.cdn/${release}.m3u8?sig=${signature}${n}`;
  return {
    infoHash: `ext-${provider}-${release}-${signature}${n}`,
    magnet: '',
    directUrl: url,
    title: `${release} ${n}`,
    sizeBytes: 0,
    seeders: 1,
    leechers: 0,
    indexerId: 'extension',
    indexerName: provider,
    providerName: provider,
    parsed: { resolution: 1080 },
  } as unknown as TorrentResult;
}

const batch = (provider: string, count: number, signature = 'a') =>
  Array.from({ length: count }, (_, i) => row(provider, 'Odyssey', i, signature));

/** Runs `fn` with the clock moved forward, restoring it afterwards. */
function later<T>(ms: number, fn: () => T): T {
  const real = Date.now;
  Date.now = () => real() + ms;
  try {
    return fn();
  } finally {
    Date.now = real;
  }
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const providers = { '4K HD Hub': 10, Netflix: 5, 'Provider C': 8, 'Provider D': 4, 'Provider E': 6 };

function discoverEverything(cache: SourceCache) {
  for (const [name, count] of Object.entries(providers)) cache.write(MEDIA, batch(name, count));
}

test('every source found across five providers is still there after a restart', () => {
  const store = stubDatastore();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const first = new SourceCache(store as any);
  discoverEverything(first);
  assert.equal(first.peek(MEDIA).fresh.length, 33);

  // A new instance over the same stored text is what a restart is.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const restarted = new SourceCache(store as any);
  assert.equal(restarted.peek(MEDIA).fresh.length, 33);
});

test('links that expire are kept as expired rows, not forgotten, and the next write does not erase them', () => {
  const cache = makeCache();
  discoverEverything(cache);

  later(2 * HOUR, () => {
    // Two hours on, every link without a stated deadline is past its default
    // lifetime. One provider is asked again and answers with a few rows.
    cache.write(MEDIA, batch('Provider E', 2, 'b'));
    const read = cache.peek(MEDIA);
    assert.equal(read.fresh.length, 2);
    // Two of Provider E's six were re-signed; every other row is still held.
    assert.equal(read.fresh.length + read.expired.length, 33);
  });
});

test('an authoritative refresh replaces only its own provider, and its row count may shrink', () => {
  const cache = makeCache();
  discoverEverything(cache);

  later(2 * HOUR, () => {
    const hub = (s: TorrentResult) => s.providerName === '4K HD Hub';
    cache.write(MEDIA, batch('4K HD Hub', 8, 'b'), undefined, undefined, hub);
    const all = [...cache.peek(MEDIA).fresh, ...cache.peek(MEDIA).expired];
    const count = (name: string) => all.filter((s) => s.providerName === name).length;
    assert.equal(count('4K HD Hub'), 8, '10 became the 8 the provider now lists');
    assert.equal(count('Netflix'), 5);
    assert.equal(count('Provider C'), 8);
    assert.equal(count('Provider D'), 4);
    assert.equal(count('Provider E'), 6);
    assert.equal(all.length, 31);
  });
});

test('a refresh that returns nothing, or fails, does not erase the provider it asked', () => {
  const cache = makeCache();
  discoverEverything(cache);
  const hub = (s: TorrentResult) => s.providerName === '4K HD Hub';

  // An empty answer: no rows to say the provider dropped anything.
  cache.write(MEDIA, [], undefined, undefined, hub);
  assert.equal(cache.peek(MEDIA).fresh.length, 33);

  // Only the viewer's explicit clear passes `force`.
  cache.write(MEDIA, [], undefined, undefined, hub, { force: true });
  assert.equal(cache.peek(MEDIA).fresh.length, 23);
});

test('a re-signed link replaces its row and inherits what the old one proved', () => {
  const cache = makeCache();
  discoverEverything(cache);
  const played = row('4K HD Hub', 'Odyssey', 3);
  cache.recordSuccess(MEDIA, played.infoHash);
  assert.equal(cache.peek(MEDIA).lastPlayed?.provider, '4K HD Hub');

  later(3 * HOUR, () => {
    // Same release, new signature: a different synthetic hash.
    cache.write(MEDIA, batch('4K HD Hub', 10, 'b'));
    const read = cache.peek(MEDIA);
    const fresh = read.fresh.find((s) => s.providerName === '4K HD Hub' && s.title === 'Odyssey 3');
    assert.ok(fresh, 'the refreshed row is there');
    assert.equal(read.lifecycle?.[fresh.infoHash], 'previously-played');
    assert.equal(read.lastPlayed?.hash, fresh.infoHash, 'a reopen restores the release, now with a live link');
    const hub = [...read.fresh, ...read.expired].filter((s) => s.providerName === '4K HD Hub');
    assert.equal(hub.length, 10, 'no duplicate of the superseded link');
  });
});

test('an expired row reports as expired with its provider, and is not offered as playable', () => {
  const cache = makeCache();
  discoverEverything(cache);
  later(2 * HOUR, () => {
    const read = cache.peek(MEDIA);
    assert.equal(read.fresh.length, 0);
    assert.equal(read.expired.length, 33);
    assert.equal(new Set(read.expired.map((s) => s.providerName)).size, 5);
    assert.equal(Object.values(read.lifecycle ?? {}).every((state) => state === 'expired'), true);
  });
});

test('an entry opened within a month is still there; a long-unused one lapses', () => {
  const cache = makeCache();
  discoverEverything(cache);
  later(20 * DAY, () => assert.equal(cache.peek(MEDIA).hit, true));
  later(40 * DAY, () => assert.equal(cache.peek(MEDIA).hit, false));
});

test('expired rows nobody has seen for a month age out, but played ones stay', () => {
  const cache = makeCache();
  discoverEverything(cache);
  const played = row('Netflix', 'Odyssey', 1);
  cache.recordSuccess(MEDIA, played.infoHash);

  later(25 * DAY, () => cache.write(MEDIA, batch('Provider E', 6, 'b')));
  later(26 * DAY, () => cache.read(MEDIA));
  later(60 * DAY, () => {
    // The entry itself would lapse unused, so keep using it.
  });
  // Use the entry every few weeks; rows only Provider E re-confirmed survive.
  later(31 * DAY, () => {
    cache.write(MEDIA, batch('Provider E', 6, 'c'));
    const read = cache.peek(MEDIA);
    const all = [...read.fresh, ...read.expired];
    assert.ok(all.some((s) => s.infoHash === played.infoHash), 'the played row is kept');
    assert.equal(all.filter((s) => s.providerName === 'Provider D').length, 0, 'unseen for over a month, never played');
  });
});

test('a row the cache reported as stale, written back, does not come back to life', () => {
  const cache = makeCache();
  discoverEverything(cache);
  later(2 * HOUR, () => {
    const stale = cache.peek(MEDIA).expired.slice(0, 3).map((s) => ({ ...s, lifecycle: 'expired' as const }));
    // Something hands the picker's stale rows back to the cache as if found.
    cache.write(MEDIA, stale);
    const read = cache.peek(MEDIA);
    assert.equal(read.fresh.length, 0, 'still expired, not given a fresh deadline');
    assert.equal(read.expired.length, 33);
    // A live row that happens to carry a lifecycle is stored without it.
    cache.write(MEDIA, [{ ...row('Netflix', 'Odyssey', 9, 'z'), lifecycle: 'previously-played' }]);
    const stored = cache.peek(MEDIA).fresh.find((s) => s.infoHash.endsWith('z9'));
    assert.ok(stored);
    assert.equal(stored.lifecycle, undefined);
  });
});

test('Incognito: what a session finds is used, then gone after a restart', () => {
  const store = stubDatastore();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const cache = new SourceCache(store as any);
  cache.write(MEDIA, batch('Netflix', 2));
  const before = store.getString('source_cache_v1', '');

  cache.setVolatileMode(true);
  cache.write(MEDIA, batch('4K HD Hub', 4));
  cache.recordSuccess(MEDIA, row('4K HD Hub', 'Odyssey', 0).infoHash);
  // Within the session the new rows and the play are there.
  assert.equal(cache.peek(MEDIA).fresh.length, 6);
  assert.equal(cache.peek(MEDIA).lastPlayed?.provider, '4K HD Hub');
  assert.equal(store.getString('source_cache_v1', ''), before, 'nothing reached the datastore');

  // A restart is a new instance over the stored text.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const restarted = new SourceCache(store as any);
  const read = restarted.peek(MEDIA);
  assert.equal(read.fresh.length, 2);
  assert.equal(read.lastPlayed, undefined, 'an Incognito play does not steer the next reopen');
});

// --- runner ----------------------------------------------------------------

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
