/**
 * Tests for sourceReliability.ts
 *
 *   node --experimental-strip-types electron/cs3/sourceReliability.test.mts
 */
import assert from 'node:assert/strict';
import { applyReliability, MAX_POINTS, reliabilityPoints, sourceReliability } from './sourceReliability.ts';
import type { TorrentResult } from '../../src/types/torrent.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

const NOW = Date.UTC(2026, 11, 18);
const DAY = 24 * 60 * 60 * 1000;

function src(infoHash: string, score: number, providerName = 'P'): TorrentResult {
  return {
    infoHash, title: infoHash, magnet: '', directUrl: `https://cdn/${infoHash}`, sizeBytes: 0, seeders: 0, leechers: 0,
    indexerId: 'extension', indexerName: providerName, providerName, parsed: {} as TorrentResult['parsed'],
    score, scoreReasons: ['Exact title (+80)'],
  };
}

test('no evidence at all is neutral and changes nothing (the vacuous case)', () => {
  const result = sourceReliability({}, NOW);
  assert.equal(result.evidenced, false);
  assert.equal(result.score, 0.5);
  const rows = [src('a', 100)];
  assert.equal(applyReliability(rows, () => ({}), NOW)[0], rows[0], 'same object, not a copy');
  assert.equal(applyReliability(rows, () => undefined, NOW)[0], rows[0]);
});

test('a row that played recently outranks one that never ran, which outranks one that keeps failing', () => {
  const played = sourceReliability({ playedAt: NOW - DAY, validatedAt: NOW - DAY }, NOW).score;
  const unknown = sourceReliability({}, NOW).score;
  const failing = sourceReliability({ failures: 2 }, NOW).score;
  assert.ok(played > unknown && unknown > failing, `${played} > ${unknown} > ${failing}`);
});

test('an old success counts for less than a recent one', () => {
  const recent = sourceReliability({ validatedAt: NOW - DAY }, NOW).score;
  const old = sourceReliability({ validatedAt: NOW - 90 * DAY }, NOW).score;
  assert.ok(recent > old);
});

test('a provider with no samples is left out, not scored as zero', () => {
  const none = sourceReliability({ provider: { score: 0, confidence: 0 } }, NOW);
  assert.equal(none.evidenced, false);
  assert.equal(none.score, 0.5);
  const strong = sourceReliability({ provider: { score: 90, confidence: 1 } }, NOW).score;
  const weak = sourceReliability({ provider: { score: 90, confidence: 0.1 } }, NOW).score;
  assert.ok(strong > weak && weak > 0.5);
});

test('one observation cannot reach the ceiling: the prior holds it back', () => {
  const single = sourceReliability({ provider: { score: 100, confidence: 1 } }, NOW).score;
  assert.ok(single < 1);
  assert.ok(reliabilityPoints(single) < MAX_POINTS);
  assert.equal(reliabilityPoints(1), MAX_POINTS);
  assert.equal(reliabilityPoints(0), -MAX_POINTS);
});

test('points reorder close rows but are named, and a second pass does not add them again', () => {
  const proven = src('proven', 100);
  const better = src('better', 120);
  const evidence = new Map([['proven', { playedAt: NOW - DAY, validatedAt: NOW - DAY }]]);
  const once = applyReliability([proven, better], (s) => evidence.get(s.infoHash), NOW);
  const bumped = once.find((s) => s.infoHash === 'proven')!;
  assert.ok(bumped.score > 120, `played row moves above a 20-point better name (${bumped.score})`);
  assert.ok(bumped.scoreReasons.some((r) => /^Reliability \d+% \(\+\d+\)$/.test(r)), bumped.scoreReasons.join('; '));
  assert.equal(proven.score, 100, 'the input row is not mutated');

  const twice = applyReliability(once, (s) => evidence.get(s.infoHash), NOW);
  assert.equal(twice.find((s) => s.infoHash === 'proven')!.score, bumped.score);
  assert.equal(twice.find((s) => s.infoHash === 'proven')!.scoreReasons.filter((r) => r.startsWith('Reliability')).length, 1);

  // Evidence gone (cleared cache): last time's points are taken back off.
  const cleared = applyReliability(once, () => undefined, NOW).find((s) => s.infoHash === 'proven')!;
  assert.equal(cleared.score, 100);
  assert.equal(cleared.scoreReasons.some((r) => r.startsWith('Reliability')), false);
});

test('nothing is dropped: every row comes back, in the order given', () => {
  const rows = [src('a', 1), src('b', 2), src('c', 3)];
  const out = applyReliability(rows, (s) => (s.infoHash === 'b' ? { failures: 3 } : undefined), NOW);
  assert.deepEqual(out.map((s) => s.infoHash), ['a', 'b', 'c']);
  assert.ok(out[1].score < 2);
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
