import assert from 'node:assert/strict';
import test from 'node:test';
import { isLiveStream, reconnects, rewindable, secondsBehind } from './liveState.ts';

test('the stream decides whether it is live; the page only where the stream is silent', () => {
  assert.equal(isLiveStream(true, false), true);
  assert.equal(isLiveStream(false, true), false, 'a recording on a live page keeps its timeline');
  assert.equal(isLiveStream(null, true), true);
  assert.equal(isLiveStream(null, true, 5400), false);
  assert.equal(isLiveStream(null, false), false, 'a missing length proves nothing');
});

test('a few seconds of buffer are not something to rewind in', () => {
  assert.equal(rewindable({ start: 100, edge: 118 }), null);
  assert.deepEqual(rewindable({ start: 100, edge: 400 }), { start: 100, edge: 400 });
  assert.equal(rewindable(null), null);
});

test('behind counts from the live edge, or from the pause where there is no window', () => {
  assert.equal(secondsBehind({ start: 0, edge: 100 }, 94, 0), 0);
  assert.equal(secondsBehind({ start: 0, edge: 100 }, 40, 0), 60);
  assert.equal(secondsBehind(null, 40, 0), 0);
  assert.equal(secondsBehind(null, 40, 42.4), 42);
});

test('a stream that keeps breaking is given up; one that breaks now and then is not', () => {
  let breaks: number[] = [];
  const waits = [1_000, 20_000, 40_000, 60_000].map((at) => {
    const next = reconnects(breaks, at);
    breaks = next.breaks;
    return next.waitMs;
  });
  assert.deepEqual(waits, [0, 5_000, 15_000, null]);
  assert.equal(reconnects(breaks, 600_000).waitMs, 0);
});
