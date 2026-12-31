import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { LiveChannel, LiveSourceOption } from '../../types/live.ts';
import { DEFAULT_LOOK, isNarrowed, NO_FILTERS, NOTHING_KEPT, queryOf, readKept, readLook, sameChannel, sourcesOf, together } from './liveFilters.ts';

test('what was chosen is read again, the first version’s one country included', () => {
  for (const nothing of ['', '{"countries":[]}', '{"countries":"IN"}']) assert.deepEqual(readKept(nothing, '-'), NOTHING_KEPT, nothing);
  assert.deepEqual(readKept('', ''), NOTHING_KEPT);
  assert.deepEqual(readKept('', 'GB'), { countries: ['GB'], languages: [] });
  assert.deepEqual(readKept('{"countries":["IN","PK"],"languages":["Urdu",1]}', 'GB'), { countries: ['IN', 'PK'], languages: ['Urdu'] });
});

test('a look that is not known falls back one part at a time', () => {
  for (const nothing of ['', '{', 'null', '7']) assert.deepEqual(readLook(nothing), DEFAULT_LOOK, nothing);
  assert.deepEqual(readLook('{"layout":"list","order":"plays","groups":"countries"}'), { layout: 'list', order: 'region', groups: 'countries' });
});

test('a search by name leaves the kept countries out, and can have its own', () => {
  const kept = { countries: ['IN'], languages: ['Hindi'] };
  assert.deepEqual(queryOf('  ', kept, NO_FILTERS, 'region').countries, ['IN']);
  const searching = queryOf(' geo ', kept, NO_FILTERS, 'region');
  assert.deepEqual([searching.text, searching.countries, searching.languages], ['geo', [], ['Hindi']]);
  assert.deepEqual(queryOf('geo', kept, { ...NO_FILTERS, searchCountries: ['PK'] }, 'region').countries, ['PK']);
});

test('any choice narrows the list, none does not', () => {
  assert.equal(isNarrowed(NOTHING_KEPT, NO_FILTERS), false);
  assert.equal(isNarrowed({ countries: ['IN'], languages: [] }, NO_FILTERS), true);
  assert.equal(isNarrowed(NOTHING_KEPT, { ...NO_FILTERS, sources: ['x'] }), true);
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
