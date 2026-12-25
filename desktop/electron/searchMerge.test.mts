import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classifyExact, matchesExact, restrictToExact, withAmbiguity } from './searchMerge.ts';
import type { ExactMedia, SearchResponse } from '../src/types/api.ts';

/**
 * Two films share a title: Dashavatar (2008, animated) and Dashavatar (2025).
 * The viewer picked the 2008 one from the dropdown, which also listed 2025.
 */
const pick2008: ExactMedia = { title: 'Dashavatar', year: 2008, type: 'AnimeMovie', url: 'tt-2008' };
const row = (name: string, apiName: string, extra: Partial<SearchResponse> = {}): SearchResponse => ({
  name, apiName, url: `${apiName}/${name}`, ...extra,
});

test('a year-less provider row is only a maybe when the picked title is shared', () => {
  const ambiguous = { ...pick2008, ambiguous: true };
  assert.equal(classifyExact(row('Dashavatar', 'MovieBox'), ambiguous), 'possible');
  assert.equal(matchesExact(row('Dashavatar', 'MovieBox'), ambiguous), false);
  // With no namesake in sight a missing year still cannot contradict the pick.
  assert.equal(classifyExact(row('Dashavatar', 'MovieBox'), pick2008), 'confirmed');
});

test('the year in a row, or in its name, settles it either way', () => {
  const ambiguous = { ...pick2008, ambiguous: true };
  assert.equal(classifyExact(row('Dashavatar', 'MovieBox', { year: 2025 }), ambiguous), 'other-work');
  assert.equal(classifyExact(row('Dashavatar', 'MovieBox', { year: 2009 }), ambiguous), 'confirmed');
  assert.equal(classifyExact(row('Dashavatar (2008)', 'IndStream'), ambiguous), 'confirmed');
  assert.equal(classifyExact(row('Dashavatar.2025.1080p.WEB-DL', 'IndStream'), ambiguous), 'other-work');
  assert.equal(classifyExact(row('Dasavatharam', 'IndStream', { year: 2008 }), ambiguous), 'unrelated');
});

test('an IMDb id decides outright, and a different id with the same name is a namesake', () => {
  const byId = { ...pick2008, imdbId: 'tt1000001' };
  assert.equal(classifyExact(row('Dashavatar', 'Cinezo', { imdbId: 'tt1000001', year: 2025 }), byId), 'confirmed');
  assert.equal(classifyExact(row('Dashavatar', 'Cinezo', { imdbId: 'tt9999999' }), byId), 'other-work');
  assert.equal(classifyExact(row('Something else', 'Cinezo', { imdbId: 'tt9999999' }), byId), 'unrelated');
});

test('a title that carries a number of its own is not read as a year', () => {
  const pick = { title: 'Blade Runner 2049', year: 2017, url: 'br' };
  assert.equal(classifyExact(row('Blade Runner 2049', 'MovieBox'), pick), 'confirmed');
  assert.equal(classifyExact(row('Blade Runner 2049', 'MovieBox'), { title: 'Blade Runner', year: 1982 }), 'unrelated');
});

test('the catalogue rows of the search itself reveal a shared title', () => {
  const rows = [row('Dashavatar', 'Catalogue', { year: 2025, imdbId: 'tt2025' })];
  assert.equal(withAmbiguity(pick2008, rows).ambiguous, true);
  assert.equal(withAmbiguity(pick2008, [row('Dashavatar', 'Catalogue', { year: 2008 })]).ambiguous, undefined);
  assert.equal(withAmbiguity({ title: 'Dashavatar', url: 'x' }, rows).ambiguous, undefined);
});

test('the reported collision: the 2008 pick is never shown as the 2025 film', () => {
  const results = [
    row('Dashavatar', 'Catalogue', { year: 2025, imdbId: 'tt2025' }),
    row('Dashavatar', 'MovieBox'),
    row('Dashavatar', 'NetNaija-box'),
    row('Dashavatar', 'Cinezo', { year: 2025 }),
    row('Unrelated film', 'IndStream'),
  ];
  const out = restrictToExact(results, pick2008);
  const exact = out.filter((r) => r.isExactMatch);
  // Nothing confirmed 2008, so the pick itself stands in as the one "Your selection" row.
  assert.deepEqual(exact.map((r) => [r.apiName, r.year]), [['Catalogue', 2008]]);
  assert.deepEqual(out.filter((r) => r.isPossibleMatch).map((r) => r.apiName), ['MovieBox', 'NetNaija-box']);
  assert.deepEqual(out.filter((r) => r.isOtherWork).map((r) => r.apiName), ['Catalogue', 'Cinezo']);
  assert.equal(out.some((r) => r.year === 2025 && (r.isExactMatch || r.isPossibleMatch)), false);
  assert.equal(out.length, results.length + 1);
});

test('a confirmed provider row is the selection and no stand-in is added', () => {
  const out = restrictToExact([row('Dashavatar (2008)', 'IndStream'), row('Dashavatar', 'MovieBox')], {
    ...pick2008, ambiguous: true,
  });
  assert.deepEqual(out.map((r) => [r.apiName, Boolean(r.isExactMatch), Boolean(r.isPossibleMatch)]), [
    ['IndStream', true, false],
    ['MovieBox', false, true],
  ]);
});
