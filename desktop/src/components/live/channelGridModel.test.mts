import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { calculateVirtualWindow } from '../../views/searchVirtualGrid.ts';
import { columnsIn, LINE, moveTo, rowHeight } from './channelGridModel.ts';

test('columns fill the width, and never none', () => {
  assert.deepEqual([columnsIn(0), columnsIn(150), columnsIn(313), columnsIn(314), columnsIn(1200)], [1, 1, 1, 2, 7]);
});

test('fourteen thousand channels cost the page what a screenful does', () => {
  const width = 1500;
  const columns = columnsIn(width);
  for (const scrollTop of [0, 50_000, 10_000_000]) {
    const { startIndex, endIndex, paddingTop, paddingBottom, totalRows } = calculateVirtualWindow({
      itemCount: 14_000, columns, rowHeight: rowHeight(width, columns), viewportHeight: 1_000, scrollTop, gridTop: 300,
    });
    assert.ok(endIndex - startIndex <= 110, `${endIndex - startIndex} cards`);
    const drawn = Math.ceil((endIndex - startIndex) / columns);
    assert.ok(Math.abs(paddingTop + paddingBottom + drawn * rowHeight(width, columns) - totalRows * rowHeight(width, columns)) < 1);
  }
});

test('arrow keys stay in the grid', () => {
  const grid = { count: 23, columns: 5, rowsInView: 3 };
  const go = (key: string, at: number, whole = false) => moveTo(key, whole, at, grid);
  assert.deepEqual([go('ArrowRight', 22), go('ArrowLeft', 0), go('ArrowUp', 3), go('ArrowDown', 3)], [22, 0, 3, 8]);
  assert.equal(go('ArrowDown', 19), 22, 'the last row is short');
  assert.equal(go('ArrowDown', 21), 21);
  assert.deepEqual([go('PageDown', 1), go('PageUp', 11), go('PageUp', 6), go('PageDown', 18)], [11, 1, 1, 22]);
  assert.deepEqual([go('Home', 8), go('End', 8), go('Home', 8, true), go('End', 8, true), go('End', 21)], [5, 9, 0, 22, 22]);
  assert.equal(go('a', 8), null);
  assert.equal(moveTo('ArrowDown', false, 0, { count: 0, columns: 5, rowsInView: 3 }), null);
});

test('a line of the list is as high as the sheet draws it, or scrolling drifts', () => {
  const css = readFileSync(new URL('../../views/live.css', import.meta.url), 'utf8');
  assert.equal(Number(/\.channel-card--line \{ height: (\d+)px/.exec(css)?.[1]), LINE);
  assert.match(css, /\.channel-grid--lines \{ gap: 0; \}/);
});
