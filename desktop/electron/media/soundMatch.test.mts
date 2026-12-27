import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DownloadState, type DownloadTask } from '../../src/types/download.ts';
import { DownloadIntros, neighboursOf } from './downloadIntros.ts';
import { fingerprint, longestShared, RATE } from './soundMatch.ts';

/** Repeatable, so that a failure can be looked into. */
function random(seed: number): () => number {
  let state = seed;
  return () => ((state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
}

/** Something like music: three notes at a time, new ones every quarter of a second. */
function music(seconds: number, seed: number): Float64Array {
  const next = random(seed);
  const sound = new Float64Array(Math.round(seconds * RATE));
  const step = Math.round(RATE / 4);
  for (let at = 0; at < sound.length; at += step) {
    const notes = Array.from({ length: 3 }, () => 300 * 6 ** next());
    const loud = 0.2 + next() * 0.3;
    for (let i = at; i < Math.min(at + step, sound.length); i++) {
      for (const note of notes) sound[i]! += (loud * Math.sin((2 * Math.PI * note * i) / RATE)) / 3;
    }
  }
  return sound;
}

/** One after another; `gain` and `noise` are what another encoding does to them. */
function mix(parts: Float64Array[], gain = 1, noise = 0): Int16Array {
  const next = random(99);
  const all = new Int16Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) for (const value of part) all[at++] = Math.max(-1, Math.min(1, value * gain + (next() - 0.5) * noise)) * 30000;
  return all;
}
const near = (value: number, wanted: number, by = 1.5) => assert.ok(Math.abs(value - wanted) <= by, `${value} is not near ${wanted}`);

const theme = music(40, 7);

test('one song at different places in two episodes is found, to a second', async () => {
  const a = await fingerprint(mix([music(75, 1), theme, music(60, 2)]));
  const b = await fingerprint(mix([music(20.37, 3), theme, music(90, 4)], 0.4, 0.05));
  const shared = await longestShared(a, b, 15);
  assert.ok(shared);
  near(shared.a, 75);
  near(shared.b, 20.37);
  near(shared.seconds, 40, 2);
});

test('a song at the very start keeps its first seconds', async () => {
  const shared = await longestShared(await fingerprint(mix([theme, music(30, 2)])), await fingerprint(mix([theme, music(30, 5)])), 15);
  near(shared!.a, 0, 0.5);
  near(shared!.seconds, 40, 2);
});

test('nothing shared, a short sting, silence and a hum are no intro', async () => {
  const print = (parts: Float64Array[]) => fingerprint(mix(parts));
  assert.equal(await longestShared(await print([music(120, 1)]), await print([music(120, 2)]), 15), null);
  const sting = music(8, 11);
  assert.equal(await longestShared(await print([music(40, 1), sting, music(40, 2)]), await print([music(20, 3), sting, music(60, 4)]), 15), null);
  const silence = new Float64Array(30 * RATE);
  const hum = Float64Array.from({ length: 30 * RATE }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 400 * i) / RATE));
  for (const flat of [silence, hum]) {
    assert.equal(await longestShared(await print([music(30, 1), flat, music(30, 2)]), await print([music(30, 3), flat, music(30, 4)]), 15), null);
  }
});

const episode = (n: number, more: Partial<DownloadTask> = {}) =>
  ({ id: `e${n}`, title: `Show - ${n}`, parentTitle: 'Show', seasonNumber: 1, episodeNumber: n, state: DownloadState.Completed, targetFilePath: process.execPath, ...more }) as DownloadTask;

test('compared are the nearest finished episodes of the same season', () => {
  const all = [episode(1), episode(2, { state: DownloadState.Paused }), episode(4), episode(5), episode(3, { seasonNumber: 2 }), episode(2, { id: 'o', parentTitle: 'Other' })];
  assert.deepEqual(neighboursOf(episode(3), all).map((t) => t.id), ['e4', 'e1']);
  assert.deepEqual(neighboursOf({ ...episode(3), episodeNumber: undefined }, all), []);
});

test('an episode gets its intro and its credits, in its own times', async () => {
  const credits = music(45, 8);
  const reads: string[] = [];
  const files: Record<string, Float64Array[]> = {
    e1: [music(50, 1), theme, music(130, 2), credits],
    e2: [music(10, 3), theme, music(170, 4), credits],
  };
  // The path tells the two apart; the file only has to exist.
  const tasks = [episode(1, { targetFilePath: 'package.json' }), episode(2, { targetFilePath: 'tsconfig.json' })];
  const intros = new DownloadIntros(() => tasks, () => async (file, from, seconds) => {
    reads.push(file);
    const whole = mix(files[file === 'package.json' ? 'e1' : 'e2']!);
    return whole.subarray(Math.round(from * RATE), Math.round((from + seconds) * RATE));
  });
  const found = await intros.find('e1', 265);
  assert.deepEqual(found.map((part) => [part.kind, part.last, part.sure]), [['intro', false, true], ['credits', true, true]]);
  near(found[0]!.start, 50);
  near(found[0]!.end, 90, 2);
  near(found[1]!.start, 220);
  assert.equal(reads.length, 4);
  await intros.find('e2', 265);
  assert.equal(reads.length, 4, 'the second episode is compared from what was heard');
  assert.deepEqual(await intros.find('nobody', 265), []);
});
