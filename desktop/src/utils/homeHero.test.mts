import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  HERO_POOL,
  heroCandidates,
  pickRandom,
  readHeroHidden,
  stepIndex,
  writeHeroHidden,
} from './homeHero.ts';
import type { SearchResponse } from '../types/api.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    values,
  };
}

const item = (url: string, posterUrl?: string): SearchResponse =>
  ({ name: url, url, apiName: 'Catalogue', type: 'Movie', posterUrl }) as SearchResponse;

test('the banner looks past the first title', () => {
  // The regression: the banner was items[0] and nothing else, so one film held
  // it for as long as it stayed first in the catalogue.
  const row = Array.from({ length: 20 }, (_, i) => item(`tt${i}`, `p${i}.jpg`));
  const pool = heroCandidates(row);
  assert.equal(pool.length, HERO_POOL);
  assert.ok(pool.length > 1);
  assert.deepEqual(
    pool.map((entry) => entry.url),
    row.slice(0, HERO_POOL).map((entry) => entry.url)
  );
});

test('titles with artwork come first, without reordering them', () => {
  const pool = heroCandidates([item('a'), item('b', 'b.jpg'), item('c'), item('d', 'd.jpg')]);
  assert.deepEqual(pool.map((entry) => entry.url), ['b', 'd']);
});

test('a catalogue with no artwork still gets a banner', () => {
  const pool = heroCandidates([item('a'), item('b')]);
  assert.deepEqual(pool.map((entry) => entry.url), ['a', 'b']);
});

test('a title listed twice is shown once', () => {
  const pool = heroCandidates([item('a', 'a.jpg'), item('a', 'a.jpg'), item('b', 'b.jpg')]);
  assert.deepEqual(pool.map((entry) => entry.url), ['a', 'b']);
});

test('an empty row gives an empty banner', () => {
  assert.deepEqual(heroCandidates([]), []);
  assert.deepEqual(heroCandidates([item('a', 'a.jpg')], 0), []);
});

test('stepping wraps both ways', () => {
  assert.equal(stepIndex(0, -1, 5), 4);
  assert.equal(stepIndex(4, 1, 5), 0);
  assert.equal(stepIndex(2, 1, 5), 3);
  assert.equal(stepIndex(3, 0, 0), 0);
});

test('the random pick avoids the title already on screen', () => {
  const items = [item('a'), item('b'), item('c')];
  for (const r of [0, 0.34, 0.67, 0.99]) {
    const picked = pickRandom(items, () => r, 'b');
    assert.ok(picked);
    assert.notEqual(picked.url, 'b');
  }
});

test('the random pick uses the whole range and never runs off the end', () => {
  const items = [item('a'), item('b'), item('c')];
  assert.equal(pickRandom(items, () => 0)?.url, 'a');
  assert.equal(pickRandom(items, () => 0.5)?.url, 'b');
  // Math.random never returns 1, but a pinned source might.
  assert.equal(pickRandom(items, () => 1)?.url, 'c');
});

test('a title repeated across rows is not more likely', () => {
  const picked = pickRandom([item('a'), item('a'), item('a'), item('b')], () => 0.6);
  assert.equal(picked?.url, 'b');
});

test('the random pick has nothing to offer from nothing, and keeps a lone title', () => {
  assert.equal(pickRandom([], () => 0.5), null);
  assert.equal(pickRandom([item('a')], () => 0.5, 'a')?.url, 'a');
});

test('closing the banner is remembered, and shown is the default', () => {
  const storage = memoryStorage();
  assert.equal(readHeroHidden(storage), false);
  writeHeroHidden(storage, true);
  assert.equal(readHeroHidden(storage), true);
  writeHeroHidden(storage, false);
  assert.equal(readHeroHidden(storage), false);
  assert.equal(readHeroHidden(null), false);
});

test('a storage that refuses does not break the banner', () => {
  const refusing = {
    getItem: () => {
      throw new Error('denied');
    },
    setItem: () => {
      throw new Error('denied');
    },
  };
  assert.equal(readHeroHidden(refusing), false);
  assert.doesNotThrow(() => writeHeroHidden(refusing, true));
});
