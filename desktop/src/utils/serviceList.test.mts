/**
 *   node --experimental-strip-types src/utils/serviceList.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { filterServices, isNarrowed, matchesService, NO_FILTERS, sectionsOf, serviceFacet, sidebarServices, typeLabel, type Service } from './serviceList.ts';

const service = (name: string, more: Partial<Service> = {}): Service => ({ id: name, name, accent: '#fff', availability: 'ready', ...more });
const LIST = [
  service('Netflix', { pinned: true }),
  service('Prime Video', { availability: 'missing' }),
  service('Disney+', { recent: 1 }),
  service('Zee5', { extension: 'Indian', types: ['Movie', 'TvSeries'], lang: 'hi', recent: 0 }),
  service('9anime', { extension: 'Animes', types: ['Anime', 'OVA'], lang: 'ja' }),
  service('Late Night', { extension: 'Late', types: ['NSFW'], lang: 'en', adult: true, recent: 2 }),
  service('Old One', { extension: 'Indian', types: ['Movie'], lang: 'hi', hidden: true, recent: 3 }),
];
const names = (list: readonly Service[]) => list.map((s) => s.name);
const pick = (more: Partial<typeof NO_FILTERS>) => names(filterServices(LIST, { ...NO_FILTERS, ...more }));

test('found by a part of the name, the extension, the type or the language', () => {
  const find = (query: string) => names(LIST.filter((s) => matchesService(s, query)));
  assert.deepEqual(find('net'), ['Netflix']);
  assert.deepEqual(find('primev'), ['Prime Video']);
  assert.deepEqual(find('video prime'), ['Prime Video']);
  assert.deepEqual(find('disney plus'), ['Disney+']);
  assert.deepEqual(find('disney+'), ['Disney+']);
  assert.deepEqual(find('hindi movies'), ['Zee5', 'Old One']);
  assert.deepEqual(find('animes'), ['9anime']);
  assert.deepEqual(find('nothing'), []);
  assert.equal(find('  ').length, LIST.length);
});

test('hidden ones only when asked for; any choice within a filter, all filters together', () => {
  assert.ok(!pick({}).includes('Old One'));
  assert.deepEqual(pick({ langs: ['hi'], showHidden: true }), ['Zee5', 'Old One']);
  assert.deepEqual(pick({ types: ['Movies', 'Anime'] }), ['Zee5', '9anime']);
  assert.deepEqual(pick({ types: ['Movies'], langs: ['ja'] }), []);
  assert.deepEqual(pick({ adult: 'only' }), ['Late Night']);
  assert.ok(!pick({ adult: 'hide' }).includes('Late Night'));
  assert.ok(!isNarrowed({ ...NO_FILTERS, showHidden: true }) && isNarrowed({ ...NO_FILTERS, query: 'a' }));
});

test('groups: letters, every type a service has, and those that do not say last', () => {
  const heads = (...args: Parameters<typeof sectionsOf>) => sectionsOf(...args).map((s) => `${s.heading}: ${names(s.services).join(', ')}`);
  assert.deepEqual(heads(LIST.slice(0, 5), 'name', 'name'), ['#: 9anime', 'D: Disney+', 'N: Netflix', 'P: Prime Video', 'Z: Zee5']);
  assert.deepEqual(heads(LIST.slice(3, 5), 'type', 'name'), ['Anime: 9anime', 'Movies: Zee5', 'OVA: 9anime', 'TV series: Zee5']);
  assert.deepEqual(heads(LIST.slice(2, 5), 'language', 'name'), ['Hindi: Zee5', 'Japanese: 9anime', 'Not stated: Disney+']);
  assert.deepEqual(heads(LIST, 'name', 'recent'), [': Zee5, Disney+, Late Night, Old One, 9anime, Netflix, Prime Video']);
  assert.deepEqual(sectionsOf([], 'name', 'recent'), []);
});

test('two types with one name are one choice', () => {
  const list = [service('A', { types: ['Others', 'CustomMedia'] }), service('B', { types: ['Movie'] }), service('C', { types: ['Movie'] })];
  assert.deepEqual(serviceFacet(list, (s) => (s.types ?? []).map(typeLabel)), [{ value: 'Movies', count: 2 }, { value: 'Other', count: 1 }]);
});

test('the sidebar lists all non-hidden services by default, pinned first, and keeps 18+ out unless pinned or open', () => {
  assert.deepEqual(names(sidebarServices(LIST, null)), ['Netflix', 'Prime Video', 'Disney+', 'Zee5', '9anime']);
  assert.deepEqual(
    names(sidebarServices(LIST, 'Late Night')),
    ['Netflix', 'Prime Video', 'Disney+', 'Zee5', '9anime', 'Late Night'],
    'the open 18+ service is shown while active'
  );
  assert.deepEqual(
    names(sidebarServices(LIST, 'Old One')),
    ['Netflix', 'Prime Video', 'Disney+', 'Zee5', '9anime', 'Old One'],
    'a hidden service is shown only when open'
  );
  const fresh = LIST.map((s) => ({ ...s, pinned: false, recent: undefined }));
  assert.deepEqual(
    names(sidebarServices(fresh, null)),
    ['Netflix', 'Prime Video', 'Disney+', 'Zee5', '9anime'],
    'without pins or recent history, all enabled non-hidden services appear by default'
  );
});
