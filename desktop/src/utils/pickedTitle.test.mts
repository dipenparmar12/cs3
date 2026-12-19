/**
 *   node --experimental-strip-types src/utils/pickedTitle.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { exactFromSuggestion, hasNamesake, pickedQueryText } from './pickedTitle.ts';
import type { SearchSuggestion } from '../types/api.ts';

const s = (title: string, year: number | undefined, extra: Partial<SearchSuggestion> = {}): SearchSuggestion => ({
  title, year, url: `${title}/${year}`, genres: [], sources: ['Cinemeta'], ...extra,
});

test('the box keeps the picked year, once', () => {
  assert.equal(pickedQueryText('Dashavatar', 2008), 'Dashavatar 2008');
  assert.equal(pickedQueryText('Dashavatar', undefined), 'Dashavatar');
  assert.equal(pickedQueryText('Blade Runner 2049', 2017), 'Blade Runner 2049 2017');
  assert.equal(pickedQueryText('Dune (2021)', 2021), 'Dune (2021)');
});

test('the dropdown that listed 1977, 2008 and 2025 makes the 2008 pick ambiguous', () => {
  const list = [
    s('Dashavatar', 2008), s('Dashavatar', 2025), s('Dashavatar', 1977),
    s('Dasavatharam', 2008), s('Dashavatar - A Documentary', 2023),
  ];
  const exact = exactFromSuggestion(list[0], list);
  assert.equal(exact.ambiguous, true);
  assert.equal(exact.year, 2008);
  assert.equal(exact.url, 'Dashavatar/2008');
});

test('a unique title, or the same work listed twice, is not ambiguous', () => {
  const single = [s('Dasavatharam', 2008), s('Dashavatar', 2025)];
  assert.equal(exactFromSuggestion(single[0], single).ambiguous, undefined);
  assert.equal(hasNamesake(s('Dune', 2021), [s('Dune', 2021), s('Dune', 2022)]), false);
  // An alternate title counts as the name, and different IMDb ids are different works.
  assert.equal(hasNamesake(s('Shogun', 2024, { imdbId: 'tt2' }), [s('Shōgun', 2024, { imdbId: 'tt1' })]), true);
  assert.equal(hasNamesake(s('Attack on Titan', 2013), [s('Shingeki no Kyojin', 2025, { alternateTitles: ['Attack on Titan'] })]), true);
});
