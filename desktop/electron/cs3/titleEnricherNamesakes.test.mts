import assert from 'node:assert/strict';
import { test } from 'node:test';
import { namesakeYears } from './titleEnricher.ts';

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
