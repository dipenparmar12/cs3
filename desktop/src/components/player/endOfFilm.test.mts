import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reachedTheEnd } from './endOfFilm.ts';

test('a link cut ten minutes into an episode is not its end', () => {
  assert.equal(reachedTheEnd(600, 2700), false);
});

test('the credits, and a length that was a little too long, are the end', () => {
  assert.equal(reachedTheEnd(2698, 2700), true);
  assert.equal(reachedTheEnd(2500, 2700), true);
});

test('an unknown position or length is believed', () => {
  for (const [at, of] of [[0, 2700], [600, 0], [NaN, NaN]]) assert.equal(reachedTheEnd(at, of), true);
});
