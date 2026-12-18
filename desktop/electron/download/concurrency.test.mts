import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampConcurrency,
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
