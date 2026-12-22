import assert from 'node:assert/strict';
import {
  COLLAPSED_WIDTH, DEFAULT_COLUMN_WIDTH, MAX_COLUMN_WIDTH, MIN_COLUMN_WIDTH,
  clampWidth, columnWidth, dropTarget, keyedWidth, moveBeside, readCollapsed, readOrder, readWidths,
  reconcileOrder, sameOrder, stepColumn, type HeadingBox,
} from './columnLayout.ts';

const ids = ['name', 'lang', 'kind', 'size', 'actions'];

// Vacuous: nothing saved, garbage saved, an empty table.
assert.deepEqual(readOrder(null, ids), ids);
assert.deepEqual(readOrder('not json', ids), ids);
assert.deepEqual(readOrder('{"a":1}', ids), ids);
assert.deepEqual(readOrder('[]', []), []);
assert.deepEqual(readOrder('[]', ids), ids);

// A saved order is kept; unknown and repeated ids are dropped.
assert.deepEqual(readOrder('["size","gone","name","size","lang","kind","actions"]', ids), ['size', 'name', 'lang', 'kind', 'actions']);
// A column added since the save sits after the column it follows in the definition.
assert.deepEqual(readOrder('["size","name","lang","actions"]', ids), ['size', 'name', 'lang', 'kind', 'actions']);
// A new leading column goes first.
assert.deepEqual(reconcileOrder(['lang', 'name'], ['first', 'name', 'lang']), ['first', 'lang', 'name']);
assert.ok(sameOrder(['a', 'b'], ['a', 'b']));
assert.ok(!sameOrder(['a', 'b'], ['b', 'a']));
assert.ok(!sameOrder(['a'], ['a', 'b']));

// Moving beside another column.
assert.deepEqual(moveBeside(ids, 'size', 'name', 'before'), ['size', 'name', 'lang', 'kind', 'actions']);
assert.deepEqual(moveBeside(ids, 'name', 'actions', 'after'), ['lang', 'kind', 'size', 'actions', 'name']);
assert.deepEqual(moveBeside(ids, 'name', 'lang', 'after'), ['lang', 'name', 'kind', 'size', 'actions']);
assert.deepEqual(moveBeside(ids, 'name', 'name', 'after'), ids);
assert.deepEqual(moveBeside(ids, 'nope', 'name', 'after'), ids);

// Stepping among shown columns skips hidden ones and leaves them in place.
const shown = ['name', 'kind', 'size', 'actions']; // lang hidden
assert.deepEqual(stepColumn(ids, shown, 'kind', -1), ['kind', 'name', 'lang', 'size', 'actions']);
assert.deepEqual(stepColumn(ids, shown, 'name', 1), ['lang', 'kind', 'name', 'size', 'actions']);
assert.deepEqual(stepColumn(ids, shown, 'name', -1), ids, 'first stays first');
assert.deepEqual(stepColumn(ids, shown, 'actions', 1), ids, 'last stays last');
assert.deepEqual(stepColumn(ids, shown, 'size', 'start'), ['size', 'name', 'lang', 'kind', 'actions']);
assert.deepEqual(stepColumn(ids, shown, 'name', 'end'), ['lang', 'kind', 'size', 'actions', 'name']);
assert.deepEqual(stepColumn(ids, shown, 'lang', 1), ids, 'a hidden column is not stepped');

// Drop target: before the first heading whose middle is right of the pointer.
const boxes: HeadingBox[] = [
  { id: 'name', left: 0, right: 200 },
  { id: 'lang', left: 200, right: 300 },
  { id: 'kind', left: 300, right: 400 },
];
const three = ['name', 'lang', 'kind'];
assert.deepEqual(dropTarget(three, boxes, 'kind', 10), { order: ['kind', 'name', 'lang'], edge: 0 });
assert.deepEqual(dropTarget(three, boxes, 'name', 390), { order: ['lang', 'kind', 'name'], edge: 400 });
assert.deepEqual(dropTarget(three, boxes, 'name', 260), { order: ['lang', 'name', 'kind'], edge: 300 });
// Dropping where it already is: no change, no line.
assert.deepEqual(dropTarget(three, boxes, 'lang', 230), { order: null, edge: 300 });
assert.equal(dropTarget(['name'], [boxes[0]], 'name', 50), null, 'one column cannot move');

// Widths.
assert.equal(clampWidth(10), MIN_COLUMN_WIDTH);
assert.equal(clampWidth(99999), MAX_COLUMN_WIDTH);
assert.equal(clampWidth(120.6), 121);
assert.equal(clampWidth(Number.NaN), DEFAULT_COLUMN_WIDTH);
assert.deepEqual(readWidths(null, ids), {});
assert.deepEqual(readWidths('[1,2]', ids), {});
assert.deepEqual(readWidths('{"name":240,"gone":100,"lang":"x","kind":5}', ids), { name: 240, kind: MIN_COLUMN_WIDTH });
assert.deepEqual(readCollapsed('["kind","gone"]', ids), ['kind']);
assert.deepEqual(readCollapsed('"kind"', ids), []);
assert.equal(columnWidth('kind', { kind: 300 }, ['kind']), COLLAPSED_WIDTH, 'folded wins over its width');
assert.equal(columnWidth('kind', { kind: 300 }, []), 300, 'and the width comes back on unfold');
assert.equal(columnWidth('size', {}, []), DEFAULT_COLUMN_WIDTH);

// Keys on a resize handle.
assert.equal(keyedWidth(160, 'ArrowRight', false), 176);
assert.equal(keyedWidth(160, 'ArrowLeft', true), 96);
assert.equal(keyedWidth(60, 'ArrowLeft', false), MIN_COLUMN_WIDTH);
assert.equal(keyedWidth(160, 'Home', false), MIN_COLUMN_WIDTH);
assert.equal(keyedWidth(160, 'a', false), null);

console.log('columnLayout: all assertions passed');
