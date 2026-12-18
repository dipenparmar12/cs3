import assert from 'node:assert/strict';
import {
  choiceCounts, compareValues, distinctValues, joinChoices, filterRows, invertSelection, nextSort, readSort,
  readVisibleColumns, selectionWithin, sortRows, type ModelColumn,
} from './tableModel.ts';

type Row = { name: string; lang: string | null; n: number | null };
const cols: ModelColumn<Row>[] = [
  { id: 'name', value: (r) => r.name },
  { id: 'lang', value: (r) => r.lang, filter: 'select' },
  { id: 'n', value: (r) => r.n, first: 'desc', filter: 'text' },
];
const rows: Row[] = [
  { name: 'AnimeX', lang: 'English', n: 3 },
  { name: 'Café', lang: 'French', n: null },
  { name: 'Item 10', lang: 'English', n: 1 },
  { name: 'Item 2', lang: null, n: 7 },
];

// missing values come last both ways
assert.equal(compareValues(null, 1, 'asc'), 1);
assert.equal(compareValues(null, 1, 'desc'), 1);
assert.deepEqual(sortRows(rows, cols, { by: 'n', order: 'desc' }).map((r) => r.n), [7, 3, 1, null]);
assert.deepEqual(sortRows(rows, cols, { by: 'n', order: 'asc' }).map((r) => r.n), [1, 3, 7, null]);
// natural number order in text
assert.deepEqual(sortRows(rows, cols, { by: 'name', order: 'asc' }).map((r) => r.name), ['AnimeX', 'Café', 'Item 2', 'Item 10']);
// no sort keeps order, and does not mutate
assert.deepEqual(sortRows(rows, cols, null), rows);
assert.notEqual(sortRows(rows, cols, null), rows);

// heading cycle
const fb = null;
assert.deepEqual(nextSort(null, 'n', 'desc', fb), { by: 'n', order: 'desc' });
assert.deepEqual(nextSort({ by: 'n', order: 'desc' }, 'n', 'desc', fb), { by: 'n', order: 'asc' });
assert.equal(nextSort({ by: 'n', order: 'asc' }, 'n', 'desc', fb), null);

// global search: every word, any column, accent-insensitive
assert.deepEqual(filterRows(rows, cols, 'anime english', {}).map((r) => r.name), ['AnimeX']);
assert.deepEqual(filterRows(rows, cols, 'cafe', {}).map((r) => r.name), ['Café']);
assert.equal(filterRows(rows, cols, '', {}).length, 4); // empty query is everything
// column filters: select exact, text substring
assert.deepEqual(filterRows(rows, cols, '', { lang: 'English' }).map((r) => r.name), ['AnimeX', 'Item 10']);
assert.deepEqual(filterRows(rows, cols, '', { n: '7' }).map((r) => r.name), ['Item 2']);
assert.equal(filterRows(rows, cols, '', { lang: 'Engl' }).length, 0); // select is exact, not prefix
assert.deepEqual(
  filterRows(rows, cols, '', { lang: joinChoices(['English', 'French']) }).map((r) => r.name).sort(),
  filterRows(rows, cols, '', {}).filter((r) => r.lang).map((r) => r.name).sort()
); // several choices match any of them
assert.equal(filterRows([], cols, 'x', {}).length, 0);

assert.deepEqual(distinctValues(rows, cols[1]), ['English', 'French']);

// a multi-valued cell offers and matches each of its own values, never the joined text
type Ext = { name: string; types: string[] };
const typeCol: ModelColumn<Ext> = {
  id: 'types',
  value: (r) => r.types.join(', '),
  values: (r) => r.types,
  filter: 'select',
};
const exts: Ext[] = [
  { name: 'A', types: ['Anime', 'Movies'] },
  { name: 'B', types: ['Movies'] },
  { name: 'C', types: [] },
  { name: 'D', types: ['Anime', 'Anime'] },
];
assert.deepEqual(distinctValues(exts, typeCol), ['Anime', 'Movies']);
assert.deepEqual(filterRows(exts, [typeCol], '', { types: 'Anime' }).map((r) => r.name), ['A', 'D']);
assert.deepEqual(filterRows(exts, [typeCol], '', { types: 'Movies' }).map((r) => r.name), ['A', 'B']);
assert.equal(filterRows(exts, [typeCol], '', { types: 'Anime, Movies' }).length, 0); // the joined text is not a choice
assert.deepEqual(
  filterRows(exts, [typeCol], '', { types: joinChoices(['Movies', 'Anime']) }).map((r) => r.name),
  ['A', 'B', 'D']
);
// counts: a row counts once per value, however often it repeats it; empty cells count nowhere
assert.deepEqual(choiceCounts(exts, typeCol), [
  { value: 'Anime', count: 2 },
  { value: 'Movies', count: 2 },
]);
assert.deepEqual(choiceCounts([], typeCol), []);
assert.deepEqual(choiceCounts(rows, cols[1]), [
  { value: 'English', count: 2 },
  { value: 'French', count: 1 },
]);

// selection never reaches past what is shown
const sel = new Set(['a', 'b', 'z']);
assert.deepEqual(selectionWithin(sel, ['a', 'b', 'c']), ['a', 'b']);
assert.deepEqual([...invertSelection(sel, ['a', 'b', 'c'])], ['c']);
assert.deepEqual([...invertSelection(new Set(), [])], []);

// saved preferences must still name real columns
assert.deepEqual(readVisibleColumns('["name","gone"]', ['name', 'lang'], ['name'], ['name', 'lang']), ['name']);
assert.deepEqual(readVisibleColumns('junk', ['name', 'lang'], ['name'], ['name', 'lang']), ['name', 'lang']);
assert.deepEqual(readVisibleColumns('[]', ['name', 'lang'], [], ['lang']), ['lang']);
assert.deepEqual(readSort('{"by":"gone","order":"asc"}', ['name'], { by: 'name', order: 'desc' }), { by: 'name', order: 'desc' });
assert.deepEqual(readSort('{"by":"name","order":"asc"}', ['name'], null), { by: 'name', order: 'asc' });
console.log('tableModel: ok');
