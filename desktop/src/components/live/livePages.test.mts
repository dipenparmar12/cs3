import assert from 'node:assert/strict';
import { test } from 'node:test';
import { channelAt, firstResults, missingPages, neighbours, PAGE, placesIn, withPage } from './livePages.ts';
import type { LiveChannel, LivePage } from '../../types/live.ts';

const page = (offset: number, total: number, extra: Partial<LivePage> = {}): LivePage => ({
  channels: Array.from({ length: Math.max(0, Math.min(PAGE, total - offset)) }, (_, i) => ({ name: `${offset + i}` }) as LiveChannel),
  offset, total, revision: 'a', countries: [], region: [],
  options: { countries: [], languages: [], categories: [], sources: [] },
  ...extra,
});

test('an empty list has no places and asks for nothing', () => {
  const results = firstResults(page(0, 0));
  assert.deepEqual([placesIn(results), missingPages(results, 0, 50), channelAt(results, 0)], [0, [], undefined]);
});

test('any place can be shown without the ones before it', () => {
  let results = firstResults(page(0, 14_000));
  assert.equal(placesIn(results), 14_000);
  assert.deepEqual(missingPages(results, 0, 60), []);
  assert.deepEqual(missingPages(results, 13_950, 14_010), [139]);
  results = withPage(results, page(13_900, 14_000));
  assert.deepEqual(missingPages(results, 13_950, 14_010), []);
  assert.equal(channelAt(results, 13_999)?.name, '13999');
  assert.deepEqual(missingPages(results, 80, 320), [1, 2, 3]);
});

test('a directory that only says there is more grows a page at a time', () => {
  let results = firstResults(page(0, 300, { more: true }));
  assert.ok(placesIn(results) > 300);
  assert.deepEqual(missingPages(results, 290, 320), [2, 3]);
  results = withPage(results, page(300, 600, { more: true }));
  results = withPage(results, page(200, 300, { more: true }));
  assert.equal(results.total, 600, 'an answer about less takes nothing back');
  results = withPage(results, page(600, 640, { more: false }));
  assert.equal(placesIn(results), 640);
});

test('a page of another state of the list starts it anew', () => {
  const results = withPage(firstResults(page(0, 500)), page(300, 520, { revision: 'b' }));
  assert.deepEqual([results.revision, results.total, [...results.pages.keys()]], ['b', 520, [3]]);
  assert.deepEqual(missingPages(results, 290, 320), [2], 'and what is in view is asked for again');
});

test('next and previous go through what is loaded around the channel', () => {
  const results = withPage(firstResults(page(0, 14_000)), page(100, 14_000));
  assert.deepEqual(neighbours(results, 150, 3).map((c) => c.name), ['147', '148', '149', '150', '151', '152', '153']);
  assert.equal(neighbours(results, 0).length, 200, 'as far as it is loaded');
  assert.deepEqual(neighbours(results, 5_000), []);
});
