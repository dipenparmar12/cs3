import assert from 'node:assert/strict';
import {
  choiceCounts, compareValues, distinctValues, joinChoices, filterRows, invertSelection, nextSort, readSort,
  readVisibleColumns, selectionWithin, sortRows, type ModelColumn,
  inferFilter, matchesText, parseNumberQuery, resolveFilters,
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
// every column with values gets a filter when its definition does not name one
const auto: ModelColumn<Row>[] = [
  { id: 'name', value: (r) => r.name },
  { id: 'lang', value: (r) => r.lang },
  { id: 'n', value: (r) => r.n },
  { id: 'act', value: () => null },
  { id: 'off', value: (r) => r.name, filter: false },
];
const many = Array.from({ length: 20 }, (_, i) => ({ name: `Repo ${i}`, lang: i % 2 ? 'English' : 'Hindi', n: i }));
assert.equal(inferFilter(auto[0], many), 'text'); // names: many distinct values, free text
assert.equal(inferFilter(auto[1], many), 'select'); // a few repeated labels: a multi-select
assert.equal(inferFilter(auto[2], many), 'text'); // numbers: free text with comparisons
assert.equal(inferFilter(auto[3], many), undefined); // a column of buttons: no filter
assert.equal(inferFilter(auto[4], many), undefined); // opted out
assert.equal(inferFilter({ id: 'v', value: (r: Row) => `v1.${r.n}` }, rows), 'text'); // versions
assert.equal(inferFilter({ id: 'u', value: () => 'https://x.io/repo.json' }, rows), 'text'); // addresses
assert.equal(inferFilter({ id: 't', value: () => 'x', values: () => ['a'] }, rows), 'select'); // multi-valued
assert.equal(inferFilter(cols[1], []), 'select'); // a stated kind stands, even with no rows yet
// the inferred kind drives matching: a select matches whole choices, a text box substrings
const resolved = resolveFilters(auto, many);
assert.deepEqual(filterRows(many, resolved, '', { lang: 'Hindi' }).length, 10);
assert.deepEqual(filterRows(many, resolved, '', { name: 'repo 1' }).map((r) => r.name).slice(0, 2), ['Repo 1', 'Repo 10']);
// filters on several columns combine
assert.deepEqual(filterRows(many, resolved, '', { lang: 'English', n: '>15' }).map((r) => r.n), [17, 19]);
assert.equal(filterRows(many, resolved, '', { off: 'zzz' }).length, 20); // an opted-out column never filters

// number comparisons in a text filter
assert.deepEqual(parseNumberQuery('>2'), { op: '>', n: 2 });
assert.deepEqual(parseNumberQuery(' <= 10 '), { op: '<=', n: 10 });
assert.deepEqual(parseNumberQuery('5-1'), { op: 'range', min: 1, max: 5 });
assert.deepEqual(parseNumberQuery('1..5'), { op: 'range', min: 1, max: 5 });
assert.equal(parseNumberQuery('abc'), null);
assert.equal(matchesText(3, '>2'), true);
assert.equal(matchesText(2, '>2'), false);
assert.equal(matchesText(4, '1-5'), true);
assert.equal(matchesText(12, '1'), true); // plain digits stay a substring: "1" finds 12
assert.equal(matchesText(null, '>2'), false);
assert.equal(matchesText('Café', 'cafe'), true);
assert.equal(matchesText('a-b', 'a-b'), true); // a dash in text is not a range
console.log('tableModel: ok');
