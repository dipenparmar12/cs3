import { test } from 'node:test';
import assert from 'node:assert/strict';

import { countLinks, enoughLinks, type FoundLink } from './enoughLinks.ts';

const links = (count: number, more: Partial<FoundLink> = {}, name = 'l'): FoundLink[] =>
  Array.from({ length: count }, (_, i) => ({ hash: `${name}${i}`, torrent: false, fits: true, sharp: true, ...more }));
const enough = (found: FoundLink[], target = 100, ruledOut: Array<Set<string>> = []) => enoughLinks(countLinks(found, ruledOut), target);

test('a hundred good links are enough, ninety-nine are not', () => {
  assert.equal(enough(links(99)), false);
  assert.equal(enough(links(100)), true);
});

test('torrents never count, however many', () => {
  assert.equal(enough([...links(5000, { torrent: true }, 't'), ...links(99)]), false);
});

test('links in a lower quality go on to 150', () => {
  assert.equal(enough([...links(4), ...links(145, { sharp: false }, 'low')]), false);
  assert.equal(enough([...links(4), ...links(146, { sharp: false }, 'low')]), true);
  assert.equal(enough([...links(5), ...links(95, { sharp: false }, 'low')]), true, 'five are a choice');
});

test('links in another language, or of another title, go on to 300 and no further', () => {
  const other = { fits: false, sharp: false };
  assert.equal(enough(links(299, other)), false);
  assert.equal(enough(links(300, other)), true);
});

test('links listed before, and ones that failed meanwhile, do not count', () => {
  const found = links(110);
  assert.equal(enough(found, 100, [new Set(['l0', 'l1'])]), true);
  assert.equal(enough(found, 100, [new Set(found.slice(0, 6).map((l) => l.hash)), new Set(found.slice(5, 11).map((l) => l.hash))]), false);
});

test('nothing found is never enough, and 0 means never', () => {
  assert.equal(enough([]), false);
  assert.equal(enough(links(10_000), 0), false);
});
