import assert from 'node:assert/strict';
import { test } from 'node:test';
import { livePage, mergeLivePages } from './liveChannels.ts';
import type { LiveChannel } from '../../src/types/live.ts';

const channel = (name: string, country: string, language: string, ...categories: string[]): LiveChannel => ({
  name, country, language, categories, url: `cs3native://list/${name}`, apiName: 'List', type: 'Live',
});
const rows = [
  channel('Télé Sport', 'FR', 'French', 'sports'),
  channel('Arte', 'FR', 'German', 'culture'),
  channel('Arte France', 'FR', 'French', 'culture', 'news'),
  channel('BBC News', 'GB', 'English', 'news'),
];
const names = (page: { channels: LiveChannel[] }) => page.channels.map((c) => c.name);

test('a country, a language and a category narrow the list together', () => {
  const page = livePage(rows, { kind: 'tv', country: 'FR', language: 'French', limit: 10 });
  assert.deepEqual(names(page), ['Arte France', 'Télé Sport']);
  assert.equal(page.total, 2);
  // Choices beside it: every language of France, only the categories in French.
  assert.deepEqual(page.languages.map((o) => [o.value, o.count]), [['French', 2], ['German', 1]]);
  assert.deepEqual(page.categories.map((o) => o.value).sort(), ['culture', 'news', 'sports']);
});

test('a name is found in any country, without its accents, best start first', () => {
  assert.deepEqual(names(livePage(rows, { kind: 'tv', country: 'GB', text: 'tele', limit: 10 })), ['Télé Sport']);
  assert.deepEqual(names(livePage(rows, { kind: 'tv', country: 'GB', text: 'e', limit: 10 })).length, 4);
  assert.deepEqual(names(livePage(rows, { kind: 'tv', text: 'news', limit: 10 })), ['BBC News']);
});

test('a country with no channels opens the whole list, not an empty one', () => {
  const page = livePage(rows, { kind: 'tv', country: 'AQ', limit: 2 });
  assert.equal(page.country, '');
  assert.equal(page.total, 4);
  assert.equal(page.channels.length, 2);
});

test('two lists read as one', () => {
  const query = { kind: 'tv' as const, limit: 3 };
  const page = mergeLivePages([livePage(rows.slice(0, 2), query), livePage(rows.slice(2), query)], query);
  assert.equal(page.total, 4);
  assert.deepEqual(names(page), ['Arte', 'Arte France', 'BBC News']);
  assert.deepEqual(page.countries, [{ value: 'FR', count: 3 }, { value: 'GB', count: 1 }]);
});
