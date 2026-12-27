import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SegmentMarkStore } from '../../electron/media/segmentMarkStore.ts';
import type { Segment } from './mediaSegments.ts';
import { readMarks, setEdge, withMarks } from './segmentMarks.ts';

const found = (kind: Segment['kind'], start: number, end: number): Segment => ({ kind, start, end, last: false, sure: false });

test('what the viewer marked stands before what was found', () => {
  const parts = withMarks([found('recap', 0, 30), found('intro', 60, 120), found('preview', 95, 110)], { intro: [80, 100], credits: [1300, 1500], recap: null }, 1400);
  assert.deepEqual(parts.map(({ kind, start, end, last }) => [kind, start, end, last]), [['intro', 80, 100, false], ['credits', 1300, 1400, true]]);
  assert.deepEqual(withMarks([found('intro', 60, 120)], {}, 1400), [found('intro', 60, 120)]);
});

test('an edge is set where the video is; one that ends up on the wrong side is dropped', () => {
  assert.deepEqual(setEdge({}, 'start', 60, 'intro', 1400), { start: 60 });
  assert.deepEqual(setEdge({ start: 60 }, 'end', 120, 'intro', 1400), { start: 60, end: 120 });
  assert.deepEqual(setEdge({ start: 60, end: 120 }, 'start', 200, 'intro', 1400), { start: 200 });
  assert.deepEqual(setEdge({ start: 60, end: 120 }, 'end', 40, 'intro', 1400), { end: 40 });
  assert.deepEqual(setEdge({}, 'start', 1300, 'credits', 1400), { start: 1300, end: 1400 }, 'credits run to the end');
  assert.deepEqual(setEdge({ start: 100, end: 200 }, 'start', 1300, 'credits', 1400), { start: 1300, end: 1400 });
});

test('only marks of the right shape are read back', () => {
  assert.deepEqual(readMarks({ intro: [5, 50], recap: null, credits: [50, 5], preview: ['1', 2], other: [1, 9] }), { intro: [5, 50], recap: null });
  assert.deepEqual([readMarks(null), readMarks('x')], [{}, {}]);
});

test('marks belong to one episode at one length, found again with or without its number', () => {
  const kept: Record<string, unknown> = {};
  const store = new SegmentMarkStore({ getObject: (key) => (kept[key] ?? null) as never, setObject: (key, value) => { kept[key] = value; } });
  const episode = { imdbId: 'tt1', title: 'Test Show', isEpisode: true, season: 1, episode: 2, durationSeconds: 1400 };
  store.set(episode, { intro: [60, 120] });
  assert.deepEqual(store.get({ ...episode, imdbId: undefined, durationSeconds: 1402 }), { intro: [60, 120] });
  assert.deepEqual([store.get({ ...episode, episode: 3 }), store.get({ ...episode, durationSeconds: 1500 })], [{}, {}]);
  assert.ok(!JSON.stringify(kept).includes('Test Show') && !JSON.stringify(kept).includes('tt1'));
  store.set(episode, {});
  assert.deepEqual(kept.segment_marks, {});
});
