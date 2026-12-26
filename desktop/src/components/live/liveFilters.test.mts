import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveChannel, LiveSourceOption } from '../../types/live.ts';
import { isNarrowed, NO_FILTERS, queryOf, readKept, sameChannel, sourcesOf, together } from './liveFilters.ts';

test('nothing chosen follows the region; the first version’s country is the viewer’s own pick', () => {
  assert.deepEqual(readKept('', '-'), { countries: undefined, languages: [] });
  assert.deepEqual(readKept('', 'GB'), { countries: ['GB'], languages: [] });
  assert.deepEqual(readKept('', ''), { countries: [], languages: [] }, 'every country was chosen');
  assert.deepEqual(readKept('{"countries":["IN","PK"],"languages":["Urdu"]}', 'GB'), { countries: ['IN', 'PK'], languages: ['Urdu'] });
  assert.deepEqual(readKept('{"languages":["Urdu"]}', 'GB').countries, undefined, 'gone back to the region since');
  assert.deepEqual(readKept('{"countries":"IN","languages":[1,"Urdu"]}', '-'), { countries: undefined, languages: ['Urdu'] });
});

test('a search by name leaves the kept countries out, and can have its own', () => {
  const kept = { countries: ['IN'], languages: ['Hindi'] };
  assert.deepEqual(queryOf('  ', kept, NO_FILTERS).countries, ['IN']);
  const searching = queryOf(' geo ', kept, NO_FILTERS);
  assert.deepEqual([searching.text, searching.countries, searching.languages], ['geo', undefined, ['Hindi']]);
  assert.deepEqual(queryOf('geo', kept, { ...NO_FILTERS, searchCountries: ['PK'] }).countries, ['PK']);
});

test('following the region is not a filter, every country is', () => {
  assert.equal(isNarrowed({ languages: [] }, NO_FILTERS), false);
  assert.equal(isNarrowed({ countries: [], languages: [] }, NO_FILTERS), true);
  assert.equal(isNarrowed({ languages: [] }, { ...NO_FILTERS, sources: ['x'] }), true);
});

test('choices of TV and radio are one list, and a choice in force stays in it', () => {
  assert.deepEqual(together([[{ value: 'news', count: 3 }], [{ value: 'pop', count: 4 }, { value: 'news', count: 2 }]], ['jazz']), [
    { value: 'news', count: 5 }, { value: 'pop', count: 4 }, { value: 'jazz', count: 0 },
  ]);
  assert.deepEqual(together([], []), []);
});

test('sources: the viewer’s own, extensions, open lists', () => {
  const source = (name: string, origin: LiveSourceOption['origin']) => ({ value: name, name, origin, count: 1 });
  const options = { countries: [], languages: [], categories: [], sources: [source('Open', 'open'), source('Sony', 'extension'), source('JioTV', 'extension'), source('Home', 'yours')] };
  assert.deepEqual(sourcesOf([{ options }, undefined]).map((s) => s.name), ['Home', 'JioTV', 'Sony', 'Open']);
});

test('a favourite is known again when its address has changed', () => {
  const channel = (url: string, name: string, from?: string) => ({ url, name, from }) as LiveChannel;
  assert.ok(sameChannel(channel('a?token=1', 'Colors', 'JioTV'), channel('a?token=2', 'Colors', 'JioTV')));
  assert.ok(!sameChannel(channel('a', 'One', 'Sony'), channel('b', 'One', 'JioTV')));
  assert.ok(!sameChannel(channel('a', 'One'), channel('b', 'One')), 'namesakes of the open list');
});
