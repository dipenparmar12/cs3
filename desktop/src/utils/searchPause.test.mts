/**
 *   node --experimental-strip-types --test src/utils/searchPause.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { searchPause, searchProgress } from './searchPause.ts';

const links = (count: number) => Array.from({ length: count }, () => ({ directUrl: 'https://a.example' }));
const walk = { stoppedBy: 'enough' as const, asked: 36, checked: 36, total: 412, remaining: 376 };

test('a pause says how many links, and how many providers of how many', () => {
  assert.deepEqual(searchPause(walk, links(112)), { title: 'Paused at 112 links', detail: '36 of 412 providers asked' });
  assert.equal(searchPause(walk, [...links(1), ...Array(1204).fill({})])?.detail, '36 of 412 providers asked · 1,204 torrents too');
  assert.equal(searchPause({ ...walk, stoppedBy: 'playing' }, links(3))?.title, 'Paused while this plays');
  assert.equal(searchPause({ ...walk, stoppedBy: 'cancelled' }, [])?.title, 'Search stopped');
});

test('a search that ended is not a pause: nobody is left, or nothing is known', () => {
  assert.equal(searchPause(undefined, links(5)), null);
  assert.equal(searchPause({ ...walk, remaining: 0 }, links(5)), null);
  assert.equal(searchPause({ ...walk, stoppedBy: 'verified' }, links(5)), null);
  assert.equal(searchPause({ stoppedBy: 'enough', asked: 1, remaining: 4 }, links(5)), null);
});

test('progress is against the links it is after', () => {
  const at = (goal?: object, searched = 34, total = 412) => searchProgress({ searched, total, found: 80, goal: goal as never });
  assert.deepEqual(at({ found: 62, target: 100 }), { label: 'Searching · 34 providers asked', count: '62 of 100 links', percent: 62 });
  assert.equal(at({ found: 12, target: 100, more: true }).count, '12 of 100 new links');
  assert.deepEqual(at({ found: 130, target: 100 }).count, '130 links', 'still going: none in the right quality yet');
  assert.equal(at({ found: 112, target: 100, finishing: 3 }).label, 'Enough links. Waiting for 3 more providers');
  assert.equal(at({ found: 112, target: 100, finishing: 1 }).label, 'Enough links. Waiting for one more provider');
  assert.equal(at({ found: 112, target: 100, finishing: 11 }).label, 'Enough links. Waiting for 11 more providers');
  assert.equal(at({ found: 5, target: 100 }, 200, 400).percent, 50, 'few links: how far through the providers');
});

test('without a number to pause at it counts providers, as before', () => {
  assert.deepEqual(searchProgress({ searched: 3, total: 12, found: 7 }), { label: 'Searching 3/12', count: '7 found', percent: 25 });
  assert.equal(searchProgress({ searched: 0, total: 0, found: 0 }).percent, 0);
});
