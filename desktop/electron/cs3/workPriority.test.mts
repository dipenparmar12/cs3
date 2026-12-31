/**
 *   node --experimental-strip-types --test electron/cs3/workPriority.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  isPlaybackStable,
  MAX_STABLE_PLAYBACK_MS,
  MIN_STABLE_PLAYBACK_MS,
  stablePlaybackWindowMs,
  WorkPriorityCoordinator,
} from './workPriority.ts';

test('idle runs at full configured background concurrency', () => {
  const priority = new WorkPriorityCoordinator();
  assert.equal(priority.mode(), 'idle');
  assert.equal(priority.effectiveBackgroundConcurrency(5), 5);
  assert.equal(priority.effectiveBackgroundConcurrency(12), 12);
  assert.equal(priority.isForegroundBusy(), false);
  assert.equal(priority.isBackgroundHeld(), false);
});

test('highest active lease wins and releasing steps cleanly down the ladder', () => {
  const priority = new WorkPriorityCoordinator();
  const changes: string[] = [];
  priority.onChange(() => changes.push(priority.mode()));

  const search = priority.enter('foreground-search');
  assert.equal(priority.mode(), 'foreground-search');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 1);

  const player = priority.enter('playback-waiting');
  assert.equal(priority.mode(), 'playback-waiting');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 0);
  assert.equal(priority.isBackgroundHeld(), true);

  // Playback begins actively playing while search is still open -> search still outranks active playback
  player.update('playback-active');
  assert.equal(priority.mode(), 'foreground-search');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 1);

  // Search finishes -> playback-active gets elevated headroom (40% background)
  search.release();
  assert.equal(priority.mode(), 'playback-active');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 4);
  assert.equal(priority.isForegroundBusy(), false);

  // Playback stabilises -> 60% background
  player.update('playback-stable');
  assert.equal(priority.mode(), 'playback-stable');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 6);

  // Stall / failover re-escalates immediately back to highest priority
  player.update('playback-waiting');
  assert.equal(priority.mode(), 'playback-waiting');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 0);

  // Release is idempotent
  player.release();
  player.release();
  assert.equal(priority.mode(), 'idle');
  assert.equal(priority.effectiveBackgroundConcurrency(10), 10);
  assert.deepEqual(changes, [
    'foreground-search',
    'playback-waiting',
    'foreground-search',
    'playback-active',
    'playback-stable',
    'playback-waiting',
    'idle',
  ]);
  priority.dispose();
});

test('anti-starvation opens one trickle slot after holdMs while playback stays waiting', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1_000;
  const priority = new WorkPriorityCoordinator({ now: () => clock, holdMs: 5_000 });
  let notifications = 0;
  priority.onChange(() => { notifications++; });

  const lease = priority.enter('playback-waiting');
  assert.equal(priority.effectiveBackgroundConcurrency(8), 0);
  assert.equal(priority.metrics().trickleActive, false);

  clock += 4_999;
  t.mock.timers.tick(4_999);
  assert.equal(priority.effectiveBackgroundConcurrency(8), 0);

  clock += 1;
  t.mock.timers.tick(1);
  assert.equal(priority.effectiveBackgroundConcurrency(8), 1);
  assert.equal(priority.metrics().trickleActive, true);
  assert.ok(notifications >= 2, 'listeners are notified when trickle opens');

  lease.release();
  priority.dispose();
});

test('waitForBackgroundTurn pauses while foreground is busy and wakes immediately when released', async () => {
  const priority = new WorkPriorityCoordinator({ serialYieldMs: 10_000 });
  const search = priority.enter('foreground-search');

  let resumed = false;
  const waiting = priority.waitForBackgroundTurn().then(() => { resumed = true; });
  await new Promise((r) => setImmediate(r));
  assert.equal(resumed, false);

  search.release();
  await waiting;
  assert.equal(resumed, true);
  assert.equal(priority.metrics().backgroundYields, 1);
  priority.dispose();
});

test('waitForBackgroundTurn respects serialYieldMs anti-starvation cap and abort signal', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 0;
  const priority = new WorkPriorityCoordinator({ now: () => clock, serialYieldMs: 2_000 });
  const lease = priority.enter('playback-waiting');

  let resumed = false;
  const waiting = priority.waitForBackgroundTurn().then(() => { resumed = true; });
  clock += 2_000;
  t.mock.timers.tick(2_000);
  await waiting;
  assert.equal(resumed, true);

  const ac = new AbortController();
  let aborted = false;
  const waitingAbort = priority.waitForBackgroundTurn(ac.signal).then(() => { aborted = true; });
  ac.abort();
  await waitingAbort;
  assert.equal(aborted, true);

  lease.release();
  priority.dispose();
});

test('adaptive playback stability window scales with stalls and buffer health', () => {
  assert.equal(stablePlaybackWindowMs({ stallsCount: 0, bufferedSeconds: 15 }), MIN_STABLE_PLAYBACK_MS);
  assert.equal(stablePlaybackWindowMs({ stallsCount: 1, bufferedSeconds: 15 }), 40_000);
  assert.equal(stablePlaybackWindowMs({ stallsCount: 0, bufferedSeconds: 2 }), 40_000);
  assert.equal(stablePlaybackWindowMs({ stallsCount: 4, bufferedSeconds: 15 }), MAX_STABLE_PLAYBACK_MS);
  assert.equal(stablePlaybackWindowMs({ stallsCount: 0, underrunDetected: true }), MAX_STABLE_PLAYBACK_MS);

  // Clean playback becomes stable at 30s
  assert.equal(isPlaybackStable({ playedSinceMs: 1_000, now: 30_999, stallsCount: 0, bufferedSeconds: 12 }), false);
  assert.equal(isPlaybackStable({ playedSinceMs: 1_000, now: 31_000, stallsCount: 0, bufferedSeconds: 12 }), true);

  // A recent stall resets the stability clock and extends the window to 40s
  assert.equal(
    isPlaybackStable({ playedSinceMs: 1_000, now: 50_000, stallsCount: 1, lastStallAt: 20_000, bufferedSeconds: 12 }),
    false
  );
  assert.equal(
    isPlaybackStable({ playedSinceMs: 1_000, now: 60_000, stallsCount: 1, lastStallAt: 20_000, bufferedSeconds: 12 }),
    true
  );

  // Underrun is never stable
  assert.equal(
    isPlaybackStable({ playedSinceMs: 0, now: 120_000, stallsCount: 0, underrunDetected: true }),
    false
  );
});
