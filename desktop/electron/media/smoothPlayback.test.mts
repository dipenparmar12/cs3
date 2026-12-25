import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DropWatch } from './smoothPlayback.ts';

/** Feeds a sample every half second; returns when each verdict first came, in ms. */
function watch(seconds: number, dropsPerSecond: (t: number) => number, playing: (t: number) => boolean = () => true) {
  const drops = new DropWatch();
  drops.restart(0);
  const first: Record<string, number> = {};
  let dropped = 0;
  for (let now = 0; now <= seconds * 1000; now += 500) {
    dropped += dropsPerSecond(now) / 2;
    const verdict = drops.sample({ now, playing: playing(now), dropped, fps: 24 });
    if (verdict) first[verdict] ??= now;
  }
  return first;
}

test('a film that keeps dropping frames is noticed within six seconds', () => {
  const seen = watch(10, () => 12);
  assert.ok(seen['falling-behind'] > 0 && seen['falling-behind'] <= 6000, JSON.stringify(seen));
});

test('a smooth film, and one with a few drops, is left alone', () => {
  assert.equal(watch(60, () => 0)['falling-behind'], undefined);
  assert.equal(watch(60, () => 1)['falling-behind'], undefined);
});

test('one bad moment is not a slow computer', () => {
  assert.equal(watch(30, (t) => (t >= 10_000 && t < 12_000 ? 20 : 0))['falling-behind'], undefined);
});

test('drops while opening do not count, and nothing is judged while paused', () => {
  assert.equal(watch(20, (t) => (t < 1500 ? 24 : 0))['falling-behind'], undefined);
  assert.deepEqual(watch(20, () => 12, () => false), {});
});

test('without a frame rate there is no verdict, and a count that starts again is not negative drops', () => {
  const drops = new DropWatch();
  for (let now = 0; now < 20_000; now += 500) assert.equal(drops.sample({ now, playing: true, dropped: now, fps: 0 }), null);
  drops.restart(0);
  for (const [now, dropped] of [[2000, 500], [3000, 0], [5000, 0], [7000, 0]]) {
    assert.notEqual(drops.sample({ now, playing: true, dropped, fps: 24 }), 'falling-behind');
  }
});
