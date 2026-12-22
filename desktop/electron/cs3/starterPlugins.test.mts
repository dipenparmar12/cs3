import { test } from 'node:test';
import assert from 'node:assert/strict';

import { pickStarterPlugins, preferredLanguages, repositorySpeaks } from './starterPlugins.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';

/**
 * What a new install starts with. The failure this guards is quiet: a first
 * search drawing on scrapers in languages the viewer does not watch, which
 * reads as the app finding the wrong films.
 */

const plugin = (internalName: string, over: Partial<SitePlugin> = {}): SitePlugin =>
  ({
    internalName,
    name: internalName,
    url: `https://example.test/${internalName}.cs3`,
    status: 1,
    version: 1,
    language: 'en',
    ...over,
  }) as SitePlugin;

test('the viewer’s language and English, and nothing else', () => {
  const picked = pickStarterPlugins(
    [
      plugin('Hindi', { language: 'hi' }),
      plugin('English'),
      plugin('Turkish', { language: 'tr' }),
      plugin('Multi', { language: 'multi' }),
      plugin('Undeclared', { language: undefined }),
    ],
    { languages: preferredLanguages('en-IN'), allowAdult: false, limit: 10 }
  );
  assert.deepEqual(
    picked.map((p) => p.internalName),
    ['English', 'Multi', 'Undeclared']
  );
});

test('a German viewer gets German first, then English', () => {
  assert.deepEqual(preferredLanguages('de-DE'), ['de', 'en']);
  const picked = pickStarterPlugins(
    [plugin('English'), plugin('German', { language: 'de' })],
    { languages: preferredLanguages('de-DE'), allowAdult: false, limit: 10 }
  );
  assert.deepEqual(picked.map((p) => p.internalName), ['German', 'English']);
});

test('working before beta before slow, and never what its maintainer marked down', () => {
  const picked = pickStarterPlugins(
    [
      plugin('Slow', { status: 2 }),
      plugin('Down', { status: 0 }),
      plugin('Beta', { status: 3 }),
      plugin('Working', { status: 1 }),
    ],
    { languages: ['en'], allowAdult: false, limit: 10 }
  );
  assert.deepEqual(picked.map((p) => p.internalName), ['Working', 'Beta', 'Slow']);
});

test('adult-only providers are not installed unless adult content is on, while mixed providers stay', () => {
  const nsfw = plugin('Adult', { tvTypes: ['NSFW'] as never });
  const mixed = plugin('Mixed', { tvTypes: ['Movie', 'TvSeries', 'NSFW'] as never });
  const off = pickStarterPlugins([nsfw, mixed, plugin('Film')], { languages: ['en'], allowAdult: false, limit: 10 });
  assert.deepEqual(off.map((p) => p.internalName), ['Mixed', 'Film']);
  const on = pickStarterPlugins([nsfw, mixed, plugin('Film')], { languages: ['en'], allowAdult: true, limit: 10 });
  assert.equal(on.length, 3);
});

test('the limit keeps the best, and the index order breaks ties', () => {
  const picked = pickStarterPlugins(
    [plugin('A', { status: 3 }), plugin('B'), plugin('C'), plugin('D')],
    { languages: ['en'], allowAdult: false, limit: 2 }
  );
  assert.deepEqual(picked.map((p) => p.internalName), ['B', 'C']);
});

test('a bundled repository in another language is left to the catalogue', () => {
  const english = preferredLanguages('en-IN');
  assert.equal(repositorySpeaks('German (DE)', english), false);
  assert.equal(repositorySpeaks('English', english), true);
  assert.equal(repositorySpeaks('Hindi / English', english), true);
  assert.equal(repositorySpeaks('Multilingual', english), true);
  assert.equal(repositorySpeaks('English / Global', english), true);
  assert.equal(repositorySpeaks('German (DE)', preferredLanguages('de-AT')), true);
  assert.equal(repositorySpeaks(undefined, english), true, 'an undeclared language is not a reason to skip');
});

test('strict language keeps only plugins naming a wanted language', () => {
  const picked = pickStarterPlugins(
    [plugin('En', { language: 'en' }), plugin('De', { language: 'de' }), plugin('Multi', { language: 'multi' }), plugin('None', { language: '' })],
    { languages: ['en'], strictLanguage: true, allowAdult: false, limit: 10 }
  );
  assert.deepEqual(picked.map((p) => p.internalName), ['En']);
});

test('spellings of one language count as that language', () => {
  const picked = pickStarterPlugins(
    [
      plugin('Brazil', { language: 'pt-br' }),
      plugin('Mexico', { language: 'mx' }),
      plugin('Hindi', { language: 'Hindi' }),
      plugin('Turkish', { language: 'tr' }),
    ],
    { languages: ['pt', 'es', 'hi'], strictLanguage: true, allowAdult: false, limit: 10 }
  );
  assert.deepEqual(
    picked.map((p) => p.internalName),
    ['Brazil', 'Mexico', 'Hindi']
  );
});

test('a per-language cap leaves room for every language the viewer watches', () => {
  const many = (prefix: string, language: string, count: number) =>
    Array.from({ length: count }, (_, i) => plugin(`${prefix}${i}`, { language }));
  const picked = pickStarterPlugins([...many('En', 'en', 30), ...many('Ta', 'ta', 5), ...many('Te', 'te', 2)], {
    languages: ['hi', 'ta', 'te', 'en'],
    allowAdult: false,
    limit: 20,
    perLanguage: 8,
  });
  const count = (prefix: string) => picked.filter((p) => p.internalName.startsWith(prefix)).length;
  assert.equal(count('Ta'), 5);
  assert.equal(count('Te'), 2);
  assert.equal(count('En'), 8, 'English capped, not crowding out Tamil and Telugu');
});

test('video-platform extensions are left out unless the viewer allowed them', () => {
  const list = [plugin('YoutubeProvider'), plugin('DailymotionProvider'), plugin('MovieBox')];
  const base = { languages: ['en'], allowAdult: false, limit: 10 };
  assert.deepEqual(
    pickStarterPlugins(list, base).map((p) => p.internalName),
    ['MovieBox']
  );
  assert.deepEqual(
    pickStarterPlugins(list, { ...base, defaultOffAllowed: new Set(['ext:YoutubeProvider']) }).map(
      (p) => p.internalName
    ),
    ['YoutubeProvider', 'MovieBox']
  );
});
