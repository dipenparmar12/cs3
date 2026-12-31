/**
 * Result grouping and collapsed non-matching handling.
 *
 *   node --experimental-strip-types src/utils/resultGroups.test.mts
 */
import assert from 'node:assert/strict';
import { groupResults, isBareGroup, onlyCatalogueRow } from './resultGroups.ts';
import type { SearchResponse } from '../types/api.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

const item = (name: string, apiName = 'ProviderA', extra: Partial<SearchResponse> = {}): SearchResponse => ({
  name,
  url: `https://example.test/${encodeURIComponent(name)}`,
  apiName,
  ...extra,
});

test('a single matching group renders as a bare grid', () => {
  const groups = groupResults([item('The Matrix'), item('The Matrix Reloaded')], 'The Matrix');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'matches');
  assert.equal(isBareGroup(groups), true);
});

test('a single non-matching group never bypasses the collapsed disclosure', () => {
  // Filtering to a source that returned only unrelated catalogue rows leaves
  // only the `other` group; it must remain collapsed instead of cluttering the grid.
  const groups = groupResults([item('Unrelated Show'), item('Front Page Drama')], 'The Matrix');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'other');
  assert.equal(groups[0].defaultOpen, false);
  assert.equal(isBareGroup(groups), false);
});

test('mixed matched and non-matched results from one source stay separated', () => {
  const groups = groupResults([item('The Matrix'), item('Random Front Page')], 'The Matrix');
  assert.deepEqual(
    groups.map((g) => g.id),
    ['matches', 'other']
  );
  assert.equal(isBareGroup(groups), false);
});

test('empty groups are not bare', () => {
  assert.equal(isBareGroup([]), false);
});

test('non-Latin queries cannot be satisfied by unrelated English results', () => {
  const groups = groupResults([item('Sports'), item('अवतार')], 'अवतार');
  assert.equal(groups[0].id, 'matches');
  assert.deepEqual(groups[0].items.map((row) => row.name), ['अवतार']);
  assert.equal(groups[1].id, 'other');
});

test('queries with a trailing year match items with that year or without a year', () => {
  const groups = groupResults(
    [
      item('Reva', 'Cinemeta', { year: 2018 }),
      item('Reva', 'ProviderB'),
      item('Population 436', 'ProviderC', { year: 2006 }),
      item('Morbid', 'ProviderD'),
    ],
    'Reva 2018'
  );
  assert.deepEqual(groups.map((g) => g.id), ['matches', 'other']);
  assert.deepEqual(groups[0].items.map((row) => `${row.name}:${row.apiName}`), ['Reva:Cinemeta', 'Reva:ProviderB']);
  assert.deepEqual(groups[1].items.map((row) => row.name), ['Population 436', 'Morbid']);
});

test('queries with a trailing year still reject items from a different year', () => {
  const groups = groupResults(
    [
      item('Dune', 'Cinemeta', { year: 2021 }),
      item('Dune', 'Cinemeta', { year: 1984 }),
    ],
    'Dune 2021'
  );
  assert.deepEqual(groups.map((g) => g.id), ['matches', 'other']);
  assert.deepEqual(groups[0].items.map((row) => row.year), [2021]);
  assert.deepEqual(groups[1].items.map((row) => row.year), [1984]);
});

test('words are joined whole: a name hidden across two words is not a match', () => {
  const found = (name: string, query: string) => groupResults([item(name, 'ProviderA', { year: 2011 })], query)[0]?.id === 'matches';
  assert.equal(found('Un Año Sin Televisión', 'Sintel'), false);
  assert.equal(found('Spider-Man 2', 'Spiderman'), true);
  assert.equal(found('Spiderman 2', 'Spider-Man'), true);
  assert.equal(found('Wall E', 'Walle'), true);
  assert.equal(found('Marvel Spider-Man Miles Morales', 'spiderman morales'), true);
});

test('compound and accented spellings match their spaced or diacritic titles', () => {
  const spider = groupResults(
    [
      item('Spider-Man: No Way Home', 'Cinemeta', { year: 2021 }),
      item('Spider-Man', 'ProviderA', { year: 2002 }),
      item('Unrelated Film', 'ProviderB'),
    ],
    'Spiderman'
  );
  assert.deepEqual(spider[0].id, 'matches');
  assert.deepEqual(spider[0].items.map((row) => row.name), ['Spider-Man: No Way Home', 'Spider-Man']);

  const spiderYear = groupResults(
    [item('Spider-Man', 'ProviderA', { year: 2002 }), item('Spider-Man', 'ProviderB')],
    'Spiderman 2002'
  );
  assert.equal(spiderYear.length, 1);
  assert.equal(spiderYear[0].id, 'matches');

  const pokemon = groupResults([item('Pokémon: The First Movie')], 'Pokemon');
  assert.equal(pokemon.length, 1);
  assert.equal(pokemon[0].id, 'matches');
});

test('a shared title splits into the pick, the maybes and the namesakes, namesakes folded', () => {
  const groups = groupResults(
    [
      item('Dashavatar', 'Catalogue', { year: 2008, isExactMatch: true }),
      item('Dashavatar', 'MovieBox', { isPossibleMatch: true }),
      item('Dashavatar', 'Cinezo', { year: 2025, isOtherWork: true }),
      item('Front Page Drama', 'MovieBox'),
    ],
    'Dashavatar'
  );
  assert.deepEqual(groups.map((g) => [g.id, g.defaultOpen]), [
    ['chosen', true],
    ['possible', true],
    ['otherWorks', false],
    ['other', false],
  ]);
  assert.equal(onlyCatalogueRow(groups[0]), true);
  // A namesake alone still sits behind its disclosure.
  const alone = groupResults([item('Dashavatar', 'Cinezo', { year: 2025, isOtherWork: true })], 'Dashavatar');
  assert.equal(isBareGroup(alone), false);
});

test('the title typed comes before titles that contain it, whoever answered first', () => {
  const names = (query: string, ...rows: SearchResponse[]) => groupResults(rows, query)[0].items.map((row) => `${row.name}/${row.apiName}`);
  assert.deepEqual(
    names('dune', item('Dune Drifter', 'A'), item("Jodorowsky's Dune", 'B'), item('Dune', 'C'), item('Dune (2021)', 'D')),
    ['Dune/C', 'Dune (2021)/D', 'Dune Drifter/A', "Jodorowsky's Dune/B"]
  );
  assert.deepEqual(names('odyssey', item('A Space Odyssey', 'A'), item('The Odyssey', 'B')), ['The Odyssey/B', 'A Space Odyssey/A']);
  assert.deepEqual(names('rick and morty', item('Rick Morty Shorts', 'A'), item('Rick and Morty: The Anime', 'B')),
    ['Rick and Morty: The Anime/B', 'Rick Morty Shorts/A']);
});

test('a year in the query picks between namesakes, and a title that is a year is a title', () => {
  const first = (query: string, ...rows: SearchResponse[]) => groupResults(rows, query)[0].items[0].apiName;
  assert.equal(first('Dune 2021', item('Dune Part One 2021', 'A'), item('Dune', 'B', { year: 2021 })), 'B');
  assert.equal(first('Dune 2021', item('Dune: Extended 2021', 'A'), item('Dune', 'B', { year: 1984 })), 'A');
  assert.equal(first('Blade Runner 2049', item('Blade Runner 2049 Making Of', 'A'), item('Blade Runner 2049', 'B', { year: 2017 })), 'B');
});

test('equally close rows keep their order, and other groups are left alone', () => {
  const rows = ['A', 'B', 'C'].map((from) => item('Dune', from));
  assert.deepEqual(groupResults(rows, 'dune')[0].items, rows);
  const noise = [item('Zebra'), item('Apple')];
  assert.deepEqual(groupResults(noise, 'dune')[0].items, noise);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
