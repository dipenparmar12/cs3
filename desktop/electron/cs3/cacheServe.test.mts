/**
 * The card's Ready mark and discovery's cache answer are one decision.
 *
 *   node --experimental-strip-types electron/cs3/cacheServe.test.mts
 *
 * dpn, Dec 19: a search card said Ready, and Choose sources on that title
 * still searched. The card counted every fresh row in the cache entry;
 * discovery served only the rows it could still use. Each case below is a row
 * the old count called ready and discovery threw away.
 */
import assert from 'node:assert/strict';
import { cacheReadiness, cachedRowUsable, servableRows, type CacheServeContext } from './cacheServe.ts';
import type { TorrentResult } from '../../src/types/torrent.ts';

const row = (provider: string, hash: string, extra: Partial<TorrentResult> = {}): TorrentResult =>
  ({
    title: `${provider} 1080p`,
    infoHash: hash,
    directUrl: `https://${provider.toLowerCase()}.example/${hash}`,
    indexerId: 'extension',
    indexerName: provider,
    providerName: provider,
    providerRevision: 'r1',
    ...extra,
  }) as unknown as TorrentResult;

const context = (over: Partial<CacheServeContext> = {}): CacheServeContext => ({
  providers: new Set(['CineTv', 'Castle']),
  revision: () => 'r1',
  indexers: new Set(['torrentio']),
  nativeAllowed: () => false,
  webPage: false,
  permitted: () => true,
  ...over,
});

const bucket = (fresh: TorrentResult[], expired: TorrentResult[] = []) => ({ hit: true, fresh, expired });

const tests: Array<[string, () => void]> = [
  ['a usable row is Ready, counted once across both scopes', () => {
    const a = row('CineTv', 'a');
    assert.deepEqual(cacheReadiness([bucket([a]), bucket([a, row('Castle', 'b')])], context()), { ready: 2, expired: false });
  }],
  ['no entry says nothing', () => {
    assert.equal(cacheReadiness([{ hit: false, fresh: [], expired: [] }], context()), undefined);
  }],
  ['a row from a provider switched off since is not Ready, and promises nothing', () => {
    const off = row('Gone', 'g');
    assert.equal(cachedRowUsable(off, context()), false);
    assert.equal(cacheReadiness([bucket([off])], context()), undefined);
  }],
  ['a row from an updated provider needs a refresh, not Ready', () => {
    const old = row('CineTv', 'o', { providerRevision: 'r0' } as Partial<TorrentResult>);
    assert.deepEqual(cacheReadiness([bucket([old])], context()), { ready: 0, expired: true });
  }],
  ['a row the run refuses (dead deadline, preferences) needs a refresh, not Ready', () => {
    const late = row('Castle', 'l');
    assert.deepEqual(
      cacheReadiness([bucket([late])], context({ permitted: (s) => s.infoHash !== 'l' })),
      { ready: 0, expired: true }
    );
  }],
  ['only expired rows of an enabled provider: refresh', () => {
    assert.deepEqual(cacheReadiness([bucket([], [row('CineTv', 'x')])], context()), { ready: 0, expired: true });
  }],
  ['torrent rows follow the indexer scope; a web page serves its own rows', () => {
    const t = { ...row('x', 't'), indexerId: 'torrentio', providerName: undefined, directUrl: undefined } as unknown as TorrentResult;
    const off = { ...t, infoHash: 'u', indexerId: 'yts' } as TorrentResult;
    assert.deepEqual(servableRows([bucket([t, off])], context()).map((s) => s.infoHash), ['t']);
    assert.deepEqual(servableRows([bucket([off])], context({ webPage: true })).map((s) => s.infoHash), ['u']);
  }],
  ['the order is the buckets\', so discovery serves rows as it always did', () => {
    const rows = [row('Castle', '1'), row('CineTv', '2'), row('Castle', '3')];
    assert.deepEqual(servableRows([bucket(rows.slice(0, 2)), bucket(rows.slice(1))], context()).map((s) => s.infoHash), ['1', '2', '3']);
  }],
];

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${err instanceof Error ? err.message : String(err)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
