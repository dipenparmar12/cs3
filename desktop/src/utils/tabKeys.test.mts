import { test } from 'node:test';
import assert from 'node:assert/strict';

import { tabAfterKey } from './tabKeys.ts';

const TABS = ['all', 'general', 'about'];

test('left and right move one tab, and wrap at the ends', () => {
  assert.equal(tabAfterKey(TABS, 'all', 'ArrowRight'), 'general');
  assert.equal(tabAfterKey(TABS, 'general', 'ArrowLeft'), 'all');
  assert.equal(tabAfterKey(TABS, 'about', 'ArrowRight'), 'all');
  assert.equal(tabAfterKey(TABS, 'all', 'ArrowLeft'), 'about');
});

test('Home and End jump to the first and last tab', () => {
  assert.equal(tabAfterKey(TABS, 'general', 'Home'), 'all');
  assert.equal(tabAfterKey(TABS, 'general', 'End'), 'about');
});

test('any other key is left alone', () => {
  for (const key of ['Tab', 'Enter', ' ', 'ArrowUp', 'ArrowDown', 'a']) {
    assert.equal(tabAfterKey(TABS, 'general', key), null);
  }
});
