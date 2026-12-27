import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leftEarly, nowWatched } from './sourceUse.ts';

const use = { provider: 'A', work: 'film', streamUrl: 'x', seconds: 20 };

test('a source left at once for another provider counts against it, and only then', () => {
  assert.equal(leftEarly(use, { provider: 'B', work: 'film' }), true);
  assert.equal(leftEarly(use, { provider: 'A', work: 'film' }), false, 'another quality of the same provider');
  assert.equal(leftEarly(use, { provider: 'B', work: 'other film' }), false, 'the viewer went to something else');
  assert.equal(leftEarly({ ...use, seconds: 0 }, { provider: 'B', work: 'film' }), false, 'it never played: a failure, counted elsewhere');
  assert.equal(leftEarly({ ...use, seconds: 60 }, { provider: 'B', work: 'film' }), false);
});

test('watched is said once, however the time adds up', () => {
  const said = [0, 290, 299, 301, 600].map((seconds, i, all) => nowWatched(all[i - 1] ?? 0, seconds));
  assert.deepEqual(said, [false, false, false, true, false]);
});
