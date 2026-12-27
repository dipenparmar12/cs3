/**
 *   node --experimental-strip-types src/utils/mediaSegments.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chapterAt, playedInto, segmentAt, segmentKind, segmentsFrom, skipRun, withLookedUp } from './mediaSegments.ts';

const chapters = (...list: Array<[number, string]>) => list.map(([timeSeconds, title], index) => ({ index, title, timeSeconds }));
const episode = chapters([0, 'Recap'], [60, 'Intro'], [150, 'Part A'], [700, 'Part B'], [1300, 'Ending'], [1390, 'Preview']);

test('an episode: recap, intro, ending and preview, each until the next chapter', () => {
  assert.deepEqual(segmentsFrom(episode, 1420, true).map((s) => [s.kind, s.start, s.end, s.last]), [
    ['recap', 0, 60, false], ['intro', 60, 150, false], ['credits', 1300, 1390, false], ['preview', 1390, 1420, true],
  ]);
});

test("a film's Opening, Intro and Ending are scenes; its credits are credits", () => {
  const film = chapters([0, 'Opening'], [120, 'Intro'], [200, 'The Heist'], [6000, 'Ending'], [6300, 'End Credits']);
  assert.deepEqual(segmentsFrom(film, 6800, false).map((s) => s.kind), ['credits']);
});

test('only whole names count', () => {
  for (const [name, kind] of [
    ['OP', 'intro'], ['OP 2', 'intro'], ['Chapter 03: Opening Credits', 'intro'], ['2. Intro', 'intro'], ['Générique de début', 'intro'], ['オープニング', 'intro'],
    ['Previously on Lost', 'recap'], ['ED', 'credits'], ['End_Credits', 'credits'], ['Créditos', 'credits'], ['Next Episode Preview', 'preview'], ['次回予告', 'preview'],
    ['Opening Night', null], ['The Ending of Things', null], ['Introduction', null], ['Prologue', null], ['Credit Card', null], ['Chapter 4', null], ['Ed Sheeran', null], ['', null],
  ] as const) assert.equal(segmentKind(name, true), kind, name);
});

test('a part of an unlikely length is not trusted', () => {
  assert.deepEqual(segmentsFrom(chapters([0, 'Intro'], [1200, 'Rest']), 2400, true), []);
  assert.deepEqual(segmentsFrom(chapters([0, 'Intro'], [3, 'Rest']), 2400, true), []);
  assert.deepEqual(segmentsFrom(chapters([0, 'Intro']), 100, true), [], 'one chapter for the whole file says nothing');
  assert.deepEqual(segmentsFrom(episode, 0, true), [], 'the length is not known yet');
});

test('a scene after the credits is where the skip lands', () => {
  const [credits] = segmentsFrom(chapters([0, 'Film'], [6000, 'Credits'], [6400, 'Post-credits scene']), 6500, false);
  assert.deepEqual([credits.end, credits.last], [6400, false]);
});

test('the button belongs to the part being played, and not to its last moment', () => {
  const segments = segmentsFrom(episode, 1420, true);
  assert.equal(segmentAt(segments, 0)?.kind, 'recap');
  assert.equal(segmentAt(segments, 60)?.kind, 'intro');
  assert.equal(segmentAt(segments, 149), null);
  assert.equal(segmentAt(segments, 400), null);
});

test('skipping by itself: only when it was played into, never after a seek or a resume', () => {
  const intro = segmentsFrom(episode, 1420, true)[1];
  assert.equal(playedInto(intro, 59.8, 60.1), true);
  assert.equal(playedInto(intro, 60.1, 60.4), false, 'moved to just inside it');
  assert.equal(playedInto(segmentsFrom(episode, 1420, true)[0], 0, 0.3), true, 'from the first second');
  assert.equal(playedInto(intro, 0, 61), false, 'a resume or a seek forward');
  assert.equal(playedInto(intro, 500, 62), false, 'back to watch it');
  assert.equal(playedInto(intro, 100, 100.3), false, 'already in the middle of it');
  assert.equal(playedInto(intro, 59, 59.5), false);
});

test('a recap and the intro right after it are one skip; the last part never is', () => {
  const segments = segmentsFrom(episode, 1420, true);
  assert.deepEqual(skipRun(segments, segments[0]).map((s) => s.kind), ['recap', 'intro']);
  assert.deepEqual(skipRun(segments, segments[2]).map((s) => s.kind), ['credits']);
});

test('the file is believed before a database, which only fills in what is missing', () => {
  const own = segmentsFrom(chapters([0, 'Intro'], [90, 'Episode']), 1420, true);
  const part = (kind: 'intro' | 'recap' | 'credits', start: number, end: number) => ({ kind, start, end, last: false, sure: false });
  assert.deepEqual(withLookedUp(own, [part('credits', 1300, 1390), part('intro', 200, 290), part('recap', 30, 60)]).map((s) => [s.kind, s.start]), [['intro', 0], ['credits', 1300]]);
});

test('the chapter under the pointer', () => {
  assert.equal(chapterAt(episode, 149)?.title, 'Intro');
  assert.equal(chapterAt(episode, 150)?.title, 'Part A');
  assert.equal(chapterAt(chapters([10, 'Late']), 5), null);
});
