import assert from 'node:assert/strict';
import type { WatchProgress } from '../../../electron/cs3/libraryStore.ts';
import { formatResumeSubtitle, pickStartupResumeCandidate } from './resumePrompt.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

const row = (overrides: Partial<WatchProgress> = {}): WatchProgress => ({
  key: 'movie:dune:2024',
  title: 'Dune: Part Two',
  mediaUrl: 'cs3ext://Hindmoviez/dune-part-two',
  positionSeconds: 1245,
  durationSeconds: 9960,
  updatedAt: Date.now(),
  completed: false,
  ...overrides,
});

test('picks the first in-progress entry and skips empty, zero-position, completed, or finished items', () => {
  assert.equal(pickStartupResumeCandidate([], { adultAllowed: true, adultProviders: new Set() }), null);
  assert.equal(
    pickStartupResumeCandidate(
      [row({ positionSeconds: 0 }), row({ completed: true }), row({ positionSeconds: 9950 })],
      { adultAllowed: true, adultProviders: new Set() }
    ),
    null
  );
  const picked = pickStartupResumeCandidate(
    [row({ key: 'done', positionSeconds: 9950 }), row({ key: 'active', positionSeconds: 3 })],
    { adultAllowed: true, adultProviders: new Set() }
  );
  assert.equal(picked?.key, 'active');
});

test('respects adult-mode visibility when picking a startup resume candidate', () => {
  const adultRow = row({ key: 'adult', mediaUrl: 'cs3ext://AdultProv/item' });
  const normalRow = row({ key: 'normal', mediaUrl: 'cs3ext://Regular/item' });
  const picked = pickStartupResumeCandidate([adultRow, normalRow], {
    adultAllowed: false,
    adultProviders: new Set(['AdultProv']),
  });
  assert.equal(picked?.key, 'normal');
});

test('formatResumeSubtitle formats movie and series timestamps cleanly', () => {
  assert.equal(formatResumeSubtitle(row({ positionSeconds: 125, durationSeconds: 3600 })), '2:05 / 1:00:00');
  assert.equal(
    formatResumeSubtitle(row({ season: 2, episode: 4, positionSeconds: 862, durationSeconds: 2700 })),
    'S02E04 · 14:22 / 45:00'
  );
  assert.equal(formatResumeSubtitle(row({ positionSeconds: 90, durationSeconds: 0 })), 'Resume at 1:30');
});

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
