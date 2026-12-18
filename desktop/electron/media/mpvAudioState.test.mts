/**
 * The native engine's volume, mute and speed survive a cleared property map
 * (issue #52: playback started silent).
 *
 *   node --experimental-strip-types electron/media/mpvAudioState.test.mts
 *
 * Pure: the first half drives the record directly, the second half drives a
 * real `MpvEngine` without spawning mpv, by feeding it the same frames mpv
 * sends and clearing its property map the way `open` and `teardown` do. The
 * live-process half of the story is in `mpvEngine.test.mts` (skips without mpv).
 */
import assert from 'node:assert/strict';
import {
  MPV_DEFAULT_AUDIO,
  audioAtLaunch,
  rememberObserved,
  rememberRequested,
} from './mpvAudioState.ts';
import { MpvEngine } from './mpvEngine.ts';
import type { MpvSnapshot } from '../../src/types/mpv.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

// --- the record ---------------------------------------------------------------

test('a launch remembers the volume it was started with, not 0', () => {
  assert.deepEqual(audioAtLaunch({ volume: 35 }), { volume: 35, muted: false, speed: 1 });
});

test('a launch with no volume is at mpv default, not the old process level', () => {
  assert.deepEqual(audioAtLaunch({}), MPV_DEFAULT_AUDIO);
});

test('what mpv reports is adopted, including changes made in its own window', () => {
  let known = audioAtLaunch({ volume: 35 });
  known = rememberObserved(known, 'volume', 60);
  known = rememberObserved(known, 'mute', true);
  known = rememberObserved(known, 'speed', 1.25);
  assert.deepEqual(known, { volume: 60, muted: true, speed: 1.25 });
});

test('an unavailable property (null data) is not read as zero or unmuted', () => {
  const known = { volume: 60, muted: true, speed: 1.5 };
  assert.deepEqual(rememberObserved(known, 'volume', null), known);
  assert.deepEqual(rememberObserved(known, 'mute', null), known);
  assert.deepEqual(rememberObserved(known, 'speed', 0), known);
  assert.deepEqual(rememberObserved(known, 'volume', Number.NaN), known);
});

test('a real 0 from mpv is still adopted: the viewer can choose silence', () => {
  assert.equal(rememberObserved({ volume: 60, muted: false, speed: 1 }, 'volume', 0).volume, 0);
});

test('other properties leave the levels alone', () => {
  const known = { volume: 60, muted: true, speed: 1.5 };
  assert.equal(rememberObserved(known, 'time-pos', 12), known);
});

test('a request only changes the fields it asked for', () => {
  const known = { volume: 60, muted: false, speed: 1 };
  assert.deepEqual(rememberRequested(known, { muted: true }), { volume: 60, muted: true, speed: 1 });
  assert.deepEqual(rememberRequested(known, { speed: undefined }), known);
});

// --- the engine ---------------------------------------------------------------

function engine(): MpvEngine {
  return new MpvEngine({ resolveBinary: () => null, onUpdate: () => {} });
}

/** The frames mpv sends, without a process. */
function observe(target: MpvEngine, name: string, data: unknown): void {
  (target as unknown as { handleEvent(frame: Record<string, unknown>): void }).handleEvent({
    event: 'property-change',
    name,
    data,
  });
}

/** What `open` does before every `loadfile`. */
function loadNextFile(target: MpvEngine): void {
  (target as unknown as { properties: Map<string, unknown> }).properties.clear();
}

function audioOf(snapshot: MpvSnapshot) {
  return { volume: snapshot.volume, muted: snapshot.muted, speed: snapshot.speed };
}

test('engine: before mpv has said anything the snapshot is not at 0', () => {
  assert.notEqual(engine().snapshot().volume, 0);
});

test('engine: the next episode in the same process keeps the level (#52)', () => {
  const mpv = engine();
  observe(mpv, 'volume', 45);
  observe(mpv, 'mute', true);
  observe(mpv, 'speed', 1.5);
  // mpv does not send volume again after loadfile: it did not change.
  loadNextFile(mpv);
  observe(mpv, 'time-pos', 0);
  assert.deepEqual(audioOf(mpv.snapshot()), { volume: 45, muted: true, speed: 1.5 });
});

test('engine: the first observation wiped by the clear after launch is not lost (#52)', () => {
  const mpv = engine();
  // Fresh process: mpv's initial observations arrive, then `open` clears.
  observe(mpv, 'volume', 70);
  loadNextFile(mpv);
  assert.equal(mpv.snapshot().volume, 70);
});

test('engine: mpv closed from its own window does not report 0 on the way out', () => {
  const mpv = engine();
  observe(mpv, 'volume', 30);
  (mpv as unknown as { teardown(): void }).teardown();
  assert.equal(mpv.snapshot().volume, 30);
});

test('engine: a level changed in mpv after the clear is still adopted', () => {
  const mpv = engine();
  observe(mpv, 'volume', 30);
  loadNextFile(mpv);
  observe(mpv, 'volume', 55);
  assert.equal(mpv.snapshot().volume, 55);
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
