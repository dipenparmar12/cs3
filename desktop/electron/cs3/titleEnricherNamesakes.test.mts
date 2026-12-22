import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TitleEnricher, namesakeYears } from './titleEnricher.ts';

test('a live channel is never looked up as a film or series', async () => {
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = async () => { asked++; throw new Error('asked the catalogue'); };
  try {
    assert.equal(await new TitleEnricher().resolve('France 24', { type: 'Live' }), null);
    assert.equal(asked, 0);
  } finally {
    globalThis.fetch = realFetch;
  }
});

const movie = (name: string, releaseInfo: string) => ({ meta: { name, releaseInfo }, type: 'movie' as const });

test('a title the catalogue gives several release years is not guessed without a year', () => {
  const candidates = [movie('Dashavatar', '2025'), movie('Dashavatar', '2008'), movie('Dasavatharam', '2008')];
  assert.equal(namesakeYears(candidates, 'Dashavatar', false), 2);
  // One work listed a year apart by two catalogues is still one work.
  assert.equal(namesakeYears([movie('Dune', '2021'), movie('Dune', '2022')], 'Dune', false), 1);
  // Series of the same name do not count against a film.
  assert.equal(
    namesakeYears([movie('Dashavatar', '2025'), { meta: { name: 'Dashavatar', releaseInfo: '2008' }, type: 'series' }], 'Dashavatar', false),
    1
  );
});
