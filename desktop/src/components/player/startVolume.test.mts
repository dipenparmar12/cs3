/**
 * The volume a video starts at (issue #52).
 *
 *   node --experimental-strip-types src/components/player/startVolume.test.mts
 */
import assert from 'node:assert/strict';
import {
  DEFAULT_VOLUME,
  sanitizeStartVolume,
  sanitizeStoredVolume,
  startingAudio,
} from './startVolume.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('"last" starts at the stored volume and mute', () => {
  assert.deepEqual(startingAudio({ volume: 0.4, muted: false, startVolume: 'last' }), { volume: 0.4, muted: false });
  assert.deepEqual(startingAudio({ volume: 0.4, muted: true, startVolume: 'last' }), { volume: 0.4, muted: true });
});

test('no choice stored behaves as "last" (upgrades keep what they had)', () => {
  assert.deepEqual(startingAudio({ volume: 0.7, muted: false }), { volume: 0.7, muted: false });
});

test('"muted" starts muted but keeps the level for unmuting', () => {
  assert.deepEqual(startingAudio({ volume: 0.6, muted: false, startVolume: 'muted' }), { volume: 0.6, muted: true });
});

test('an unreadable stored volume is full volume, not silence', () => {
  for (const bad of [undefined, null, '', 'loud', Number.NaN, Infinity]) {
    assert.equal(sanitizeStoredVolume(bad), DEFAULT_VOLUME, String(bad));
  }
});

test('a stored 0 is a real choice and is kept', () => {
  assert.equal(sanitizeStoredVolume(0), 0);
});

test('stored volume is clamped to what the element accepts', () => {
  assert.equal(sanitizeStoredVolume(1.3), 1);
  assert.equal(sanitizeStoredVolume(-0.2), 0);
  assert.equal(sanitizeStoredVolume('0.5'), 0.5);
});

test('only "muted" is a different choice; anything else is "last"', () => {
  assert.equal(sanitizeStartVolume('muted'), 'muted');
  for (const other of ['last', 'MUTED', undefined, null, 3]) {
    assert.equal(sanitizeStartVolume(other), 'last', String(other));
  }
});

test('muted only counts when it is literally true', () => {
  assert.equal(startingAudio({ volume: 0.5, muted: 'yes' }).muted, false);
});

// --- runner ------------------------------------------------------------------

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
