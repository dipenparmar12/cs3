/**
 * Unit tests for the pure seek controller: leading-edge immediate dispatch,
 * rapid burst coalescing, delta accumulation, transcode debouncing, and
 * anti-snapback settling.
 *
 *   node --experimental-strip-types src/components/player/seekController.test.mts
 */
import assert from 'node:assert/strict';
import {
  BURST_COALESCE_MS,
  SEEK_SETTLE_TIMEOUT_MS,
  SeekController,
  TRANSCODE_DEBOUNCE_MS,
  shouldAcceptEnginePosition,
  type SeekRequest,
} from './seekController.ts';

const tests: Array<[string, () => void | Promise<void>]> = [];
const test = (name: string, fn: () => void | Promise<void>) => tests.push([name, fn]);

test('single seek on direct/mpv stream dispatches immediately with 0ms delay', () => {
  const displayed: number[] = [];
  const committed: SeekRequest[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: (t) => displayed.push(t),
    onCommit: (req) => committed.push(req),
  });

  const res = ctrl.seekTo(120, { isConverted: false, duration: 600, currentPosition: 10, now: 1000 });
  assert.equal(res.delayMs, 0);
  assert.deepEqual(displayed, [120]);
  assert.deepEqual(committed, [{ target: 120, mode: 'exact' }]);
});

test('rapid consecutive +10s seekBy presses accumulate without losing inputs and coalesce dispatch', () => {
  const displayed: number[] = [];
  const committed: SeekRequest[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: (t) => displayed.push(t),
    onCommit: (req) => committed.push(req),
  });

  // Press 1: dispatches immediately (+10s -> 60s, fast keyframe mode)
  const r1 = ctrl.seekBy(10, { isConverted: false, duration: 600, currentPosition: 50, now: 1000 });
  // Press 2 (+10ms later): accumulates to 70s, coalesced
  const r2 = ctrl.seekBy(10, { isConverted: false, duration: 600, currentPosition: 50, now: 1010 });
  // Press 3 (+20ms later): accumulates to 80s, supersedes 70s
  const r3 = ctrl.seekBy(10, { isConverted: false, duration: 600, currentPosition: 50, now: 1020 });

  assert.equal(r1.delayMs, 0);
  assert.equal(r2.delayMs, BURST_COALESCE_MS - 10);
  assert.equal(r3.delayMs, BURST_COALESCE_MS - 20);
  assert.deepEqual(displayed, [60, 70, 80]);
  assert.deepEqual(committed, [{ target: 60, mode: 'fast' }]);

  // Flush fires only the latest target (80s), skipping intermediate 70s
  ctrl.flush(1050);
  assert.deepEqual(committed, [
    { target: 60, mode: 'fast' },
    { target: 80, mode: 'fast' },
  ]);
  ctrl.reset();
});

test('rapid alternating forward and backward seeks land on exact net offset', () => {
  const committed: SeekRequest[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: () => {},
    onCommit: (req) => committed.push(req),
  });

  ctrl.seekBy(10, { isConverted: false, duration: 600, currentPosition: 100, now: 1000 }); // 110
  ctrl.seekBy(10, { isConverted: false, duration: 600, currentPosition: 100, now: 1010 }); // 120
  ctrl.seekBy(-10, { isConverted: false, duration: 600, currentPosition: 100, now: 1020 }); // 110
  ctrl.flush(1050);

  assert.equal(committed[committed.length - 1].target, 110);
  ctrl.reset();
});

test('fine ±3s nudge uses exact mode while ±10s skip uses fast mode', () => {
  const committed: SeekRequest[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: () => {},
    onCommit: (req) => committed.push(req),
  });

  ctrl.seekBy(3, { isConverted: false, duration: 600, currentPosition: 100, now: 1000 });
  ctrl.seekBy(10, { isConverted: false, duration: 600, currentPosition: 103, now: 2000 });

  assert.deepEqual(committed, [
    { target: 103, mode: 'exact' },
    { target: 113, mode: 'fast' },
  ]);
  ctrl.reset();
});

test('live FFmpeg transcode seeks debounce to avoid spawning throwaway processes', () => {
  const committed: SeekRequest[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: () => {},
    onCommit: (req) => committed.push(req),
  });

  const res = ctrl.seekTo(200, { isConverted: true, duration: 600, currentPosition: 10, now: 1000 });
  assert.equal(res.delayMs, TRANSCODE_DEBOUNCE_MS);
  assert.equal(committed.length, 0);
  ctrl.flush(1100);
  assert.deepEqual(committed, [{ target: 200, mode: 'exact' }]);
  ctrl.reset();
});

test('clamps targets cleanly to [0, duration] and handles empty/unknown duration', () => {
  const committed: SeekRequest[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: () => {},
    onCommit: (req) => committed.push(req),
  });

  ctrl.seekBy(-50, { isConverted: false, duration: 100, currentPosition: 10, now: 1000 });
  ctrl.seekTo(999, { isConverted: false, duration: 100, currentPosition: 0, now: 2000 });
  ctrl.seekTo(45, { isConverted: false, duration: 0, currentPosition: 0, now: 3000 });

  assert.deepEqual(
    committed.map((c) => c.target),
    [0, 100, 45]
  );
  ctrl.reset();
});

test('stale pre-seek engine positions are rejected until seek lands or safety timeout elapses', () => {
  // Stale position (50s) reported 200ms after seeking to 120s -> rejected (no snap-back!)
  assert.deepEqual(shouldAcceptEnginePosition(120, 'fast', 1000, 50, 1200, false), {
    accept: false,
    clearPending: false,
  });
  // Still stale at 600ms (previously the 400ms timer would have snapped back!) -> still rejected
  assert.deepEqual(shouldAcceptEnginePosition(120, 'fast', 1000, 50, 1600, false), {
    accept: false,
    clearPending: false,
  });
  // Landed on nearby keyframe (118.4s within 2.5s fast tolerance) -> accepted & cleared immediately!
  assert.deepEqual(shouldAcceptEnginePosition(120, 'fast', 1000, 118.4, 1250, false), {
    accept: true,
    clearPending: true,
  });
  // Safety timeout elapsed -> accepted & cleared so UI never gets permanently stuck
  assert.deepEqual(shouldAcceptEnginePosition(120, 'exact', 1000, 50, 1000 + SEEK_SETTLE_TIMEOUT_MS, false), {
    accept: true,
    clearPending: true,
  });
  // Never accept while a newer commit is still queued
  assert.deepEqual(shouldAcceptEnginePosition(120, 'exact', 1000, 120, 1010, true), {
    accept: false,
    clearPending: false,
  });
});

test('onSeekSettled clears pending target unless a newer seek is queued', () => {
  const displayed: number[] = [];
  const ctrl = new SeekController({
    onDisplayPosition: (t) => displayed.push(t),
    onCommit: () => {},
  });

  ctrl.seekTo(100, { isConverted: false, duration: 600, currentPosition: 0, now: 1000 });
  ctrl.seekTo(200, { isConverted: false, duration: 600, currentPosition: 0, now: 1010 }); // queued
  // Stale seeked event from 100s arrives while 200s is still queued -> ignored!
  assert.equal(ctrl.onSeekSettled(100), false);
  assert.equal(ctrl.getPendingTarget(), 200);

  ctrl.flush(1050);
  assert.equal(ctrl.onSeekSettled(200.1), true);
  assert.equal(ctrl.getPendingTarget(), null);
  assert.equal(displayed[displayed.length - 1], 200.1);
  ctrl.reset();
});

let failed = 0;
for (const [name, run] of tests) {
  try {
    await run();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
