/**
 * Tests for staleRows.ts
 *
 *   node --experimental-strip-types electron/cs3/staleRows.test.mts
 */
import assert from 'node:assert/strict';
import { staleRowsForPicker } from './staleRows.ts';
import type { CacheReadResult } from '../sourceCache.ts';
import type { TorrentResult } from '../../src/types/torrent.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

function row(provider: string, release: string, signature: string, score = 10): TorrentResult {
  return {
    infoHash: `ext-${provider}-${release}-${signature}`,
    title: release, magnet: '', directUrl: `https://${provider}.cdn/${release}?sig=${signature}`,
    sizeBytes: 0, seeders: 0, leechers: 0, indexerId: 'extension', indexerName: provider, providerName: provider,
    parsed: { resolution: 1080 } as TorrentResult['parsed'], score, scoreReasons: [],
  };
}

function bucket(expired: TorrentResult[], extra: Partial<CacheReadResult> = {}): CacheReadResult {
  return { fresh: [], expired, hit: true, lifecycle: {}, ...extra };
}

test('nothing cached, nothing stale (the vacuous case)', () => {
  assert.deepEqual(staleRowsForPicker([], []), []);
  assert.deepEqual(staleRowsForPicker([{ fresh: [], expired: [], hit: false }], []), []);
});

test('expired rows are listed with their lifecycle, as copies', () => {
  const a = row('Hub', 'Odyssey 2160p', 'a');
  const out = staleRowsForPicker([bucket([a], { lifecycle: { [a.infoHash]: 'expired' } })], []);
  assert.equal(out.length, 1);
  assert.equal(out[0].lifecycle, 'expired');
  assert.equal(a.lifecycle, undefined, 'the cache row itself is not tagged');
});

test('a release found again under a fresh link is not listed twice', () => {
  const old = row('Hub', 'Odyssey 2160p', 'old');
  const resigned = row('Hub', 'Odyssey 2160p', 'new');
  const other = row('Netflix', 'Odyssey 1080p', 'x');
  const out = staleRowsForPicker([bucket([old, other])], [resigned]);
  assert.deepEqual(out.map((s) => s.providerName), ['Netflix']);
});

test('the same release in both scopes is listed once; ineligible providers are left out', () => {
  const narrow = row('Hub', 'Odyssey', 'a');
  const broad = row('Hub', 'Odyssey', 'b');
  const off = row('Disabled', 'Odyssey', 'c');
  const out = staleRowsForPicker([bucket([narrow]), bucket([broad, off])], [], {
    usable: (s) => s.providerName !== 'Disabled',
  });
  assert.deepEqual(out.map((s) => s.infoHash), [narrow.infoHash]);
});

test('played rows first, then the ones likeliest to come back, then by score; capped', () => {
  const failed = row('A', 'R1', '1', 99);
  const expired = row('B', 'R2', '2', 50);
  const flaky = row('C', 'R3', '3', 10);
  const played = row('D', 'R4', '4', 1);
  const out = staleRowsForPicker([bucket([failed, expired, flaky, played], {
    lifecycle: { [failed.infoHash]: 'failed', [expired.infoHash]: 'expired', [flaky.infoHash]: 'temporarily-unavailable', [played.infoHash]: 'expired' },
    evidence: { [played.infoHash]: { playedAt: 1 } },
  })], []);
  assert.deepEqual(out.map((s) => s.providerName), ['D', 'C', 'B', 'A']);
  const many = Array.from({ length: 10 }, (_, i) => row('P', `R${i}`, `${i}`));
  assert.equal(staleRowsForPicker([bucket(many)], [], { limit: 4 }).length, 4);
});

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
