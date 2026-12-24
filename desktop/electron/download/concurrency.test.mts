import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampConcurrency,
  DOWNLOAD_CONCURRENCY_OPTIONS,
  DEFAULT_DOWNLOAD_CONCURRENCY,
  MAX_DOWNLOAD_CONCURRENCY,
  MIN_DOWNLOAD_CONCURRENCY,
} from './concurrency.ts';

test('an unset or unreadable value is the old fixed three', () => {
  assert.equal(DEFAULT_DOWNLOAD_CONCURRENCY, 3);
  for (const junk of [undefined, null, NaN, 'abc', {}, Infinity]) {
    assert.equal(clampConcurrency(junk), 3, String(junk));
  }
});

test('one is allowed: downloads go strictly one by one', () => {
  assert.equal(clampConcurrency(1), MIN_DOWNLOAD_CONCURRENCY);
  assert.equal(clampConcurrency(0), 1);
  assert.equal(clampConcurrency(-4), 1);
});

test('more than six is held at six', () => {
  assert.equal(clampConcurrency(6), MAX_DOWNLOAD_CONCURRENCY);
  assert.equal(clampConcurrency(50), 6);
});

test('a string from a select and a fraction are read as whole numbers', () => {
  assert.equal(clampConcurrency('4'), 4);
  assert.equal(clampConcurrency(2.4), 2);
});

test('the offered choices are exactly the values the queue accepts', () => {
  const values = DOWNLOAD_CONCURRENCY_OPTIONS.map((o) => Number(o.value));
  assert.deepEqual(values, [1, 2, 3, 4, 5, 6]);
  for (const v of values) assert.equal(clampConcurrency(v), v);
  assert.equal(DOWNLOAD_CONCURRENCY_OPTIONS[0].label, '1 (one by one)');
});
