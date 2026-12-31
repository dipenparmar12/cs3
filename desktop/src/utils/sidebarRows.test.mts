/**
 *   node --experimental-strip-types src/utils/sidebarRows.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { moveBeside, stepColumn } from './columnLayout.ts';
import { DEFAULT_SIDEBAR_ROWS, dropSide, isDefaultSidebarRows, readSidebarRows, SIDEBAR_ROWS } from './sidebarRows.ts';

test('nothing saved, or something unreadable, is the usual order', () => {
  for (const raw of ['', null, undefined, '{', '[]', '7', '{"order":"home"}', '{"order":[]}']) {
    assert.deepEqual(readSidebarRows(raw), DEFAULT_SIDEBAR_ROWS, String(raw));
  }
  assert.ok(isDefaultSidebarRows(readSidebarRows('')));
});

test('a saved order is kept, once each, without rows that no longer exist', () => {
  const { order } = readSidebarRows(JSON.stringify({ order: ['downloads', 'home', 'downloads', 'music', 'search', 'live', 'library', 'history', 'extensions', 'settings'] }));
  assert.deepEqual(order, ['downloads', 'home', 'search', 'live', 'library', 'history', 'extensions', 'settings']);
});

test('a row this order has never heard of goes beside the one it usually follows', () => {
  const { order } = readSidebarRows(JSON.stringify({ order: ['settings', 'downloads', 'history', 'library', 'search', 'home', 'extensions'] }));
  assert.deepEqual(order, ['settings', 'downloads', 'history', 'library', 'search', 'live', 'home', 'extensions']);
});

test('Home and Settings cannot be hidden, whatever the file says', () => {
  const rows = readSidebarRows(JSON.stringify({ hidden: ['home', 'history', 'settings', 'nope', 'history'] }));
  assert.deepEqual(rows.hidden, ['history']);
  assert.ok(!isDefaultSidebarRows(rows));
});

test('dragging down lands after the row, dragging up before it', () => {
  const order = [...SIDEBAR_ROWS];
  const drag = (row: string, target: string) => moveBeside(order, row, target, dropSide(order, row, target));
  assert.deepEqual(drag('home', 'library').slice(0, 4), ['search', 'live', 'library', 'home']);
  assert.deepEqual(drag('downloads', 'search').slice(0, 3), ['home', 'downloads', 'search']);
});

test('moving one step passes the hidden rows', () => {
  const shown = SIDEBAR_ROWS.filter((row) => row !== 'live');
  assert.deepEqual(stepColumn(SIDEBAR_ROWS, shown, 'library', -1).slice(0, 4), ['home', 'library', 'search', 'live']);
});
