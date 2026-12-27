import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocksIn, guideWindow, halfHours, placeOf } from './programmes.ts';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const now = 100 * HOUR + 47 * MINUTE;
const p = (title: string, start: number, stop: number) => ({ title, start, stop });

test('the window starts at the half hour that is on, and moves by two hours', () => {
  const window = guideWindow(now, 0, 3);
  assert.deepEqual(window, { from: 100 * HOUR + 30 * MINUTE, to: 103 * HOUR + 30 * MINUTE });
  assert.equal(guideWindow(now, 2, 3).from - window.from, 4 * HOUR);
  assert.equal(halfHours(window).length, 6);
  assert.equal(placeOf(window.to, window), 100);
});

test('programmes are cut at the edges of the window, and gaps stay gaps', () => {
  const window = { from: 0, to: 2 * HOUR };
  const blocks = blocksIn([p('Before', -HOUR, 0), p('On', -HOUR, HOUR), p('Later', 90 * MINUTE, 4 * HOUR), p('After', 4 * HOUR, 5 * HOUR)], window);
  assert.deepEqual(blocks.map((b) => [b.programme.title, b.left, b.width, b.begun]), [['On', 0, 50, true], ['Later', 75, 25, false]]);
});

test('two programmes at one time do not cover each other', () => {
  const blocks = blocksIn([p('Long', 0, 2 * HOUR), p('News', HOUR, 2 * HOUR), p('Again', HOUR, 2 * HOUR)], { from: 0, to: 2 * HOUR });
  assert.deepEqual(blocks.map((b) => [b.programme.title, b.left, b.width]), [['Long', 0, 50], ['Again', 50, 50]]);
});
