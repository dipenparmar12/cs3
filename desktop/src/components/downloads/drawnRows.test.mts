import assert from 'node:assert/strict';
import { test } from 'node:test';
import { drawnRows } from './drawnRows.ts';

const group = (key: string, count: number) => ({ key, tasks: Array.from({ length: count }) });
const open = () => false;

test('a season of a thousand draws a screenful, then more, then all', () => {
  const groups = [group('film', 1), group('show', 1000), group('other', 1)];
  assert.deepEqual([...drawnRows(groups, open, 60).rows], [['film', 1], ['show', 59]]);
  assert.equal(drawnRows(groups, open, 60).all, false);
  assert.deepEqual([...drawnRows(groups, open, 1002).rows], [['film', 1], ['show', 1000], ['other', 1]]);
  assert.equal(drawnRows(groups, open, 1002).all, true);
});

test('a closed season costs its header, whatever is in it', () => {
  const { rows, all } = drawnRows([group('a', 1000), group('b', 3)], (key) => key === 'a', 10);
  assert.deepEqual([[...rows], all], [[['a', 0], ['b', 3]], true]);
});

test('ending exactly at the limit is the end; one group more is not', () => {
  assert.equal(drawnRows([group('a', 5)], open, 5).all, true);
  assert.equal(drawnRows([group('a', 5), group('b', 1)], open, 5).all, false);
  assert.equal(drawnRows([], open, 5).all, true);
});
