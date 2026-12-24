import test from 'node:test';
import assert from 'node:assert/strict';
import { siblingRoutes } from './searchSiblings.ts';
import type { SearchResponse } from '../../src/types/api.ts';

const row = (provider: string, name: string, year?: number, extra: Partial<SearchResponse> = {}): SearchResponse => ({
  name, year, url: `cs3ext://${provider}/${encodeURIComponent(name)}`, apiName: provider, ...extra,
});
const wanted = { title: 'Green Book', year: 2018 };

test('the other rows of the same work, in screen order, without the opened one', () => {
  const rows = [
    row('MoviesBazaar', 'Green Book', 2018),
    row('HDMovies4', 'Green Book', 2018),
    row('UHDMovies', 'Green Book (2018)', 2018),
    row('Castle', 'Green Book', 2018, { alternates: [{ url: 'cs3ext://MaxVOD/gb', apiName: 'MaxVOD' } as never] }),
  ];
  assert.deepEqual(siblingRoutes(rows, rows[1].url, wanted), [rows[0].url, rows[2].url, rows[3].url, 'cs3ext://MaxVOD/gb']);
});

test('a namesake, a row with no year and a catalogue row stay out', () => {
  const rows = [
    row('A', 'Green Book', 1995),
    row('B', 'Green Book'),
    row('C', 'Green Mile', 2018),
    { name: 'Green Book', year: 2018, url: 'tmdb://123', apiName: 'TMDB' },
    row('D', 'Green Book', 2019),
  ];
  assert.deepEqual(siblingRoutes(rows, 'cs3ext://X/gb', wanted), [rows[4].url]);
});

test('an IMDb match joins without a year, and the list is capped', () => {
  const rows = Array.from({ length: 40 }, (_, i) => row(`P${i}`, 'Green Book', undefined, { imdbId: 'tt6966692' }));
  const out = siblingRoutes(rows, 'cs3ext://X/gb', { ...wanted, imdbId: 'tt6966692' }, 5);
  assert.equal(out.length, 5);
  assert.equal(out[0], rows[0].url);
});
