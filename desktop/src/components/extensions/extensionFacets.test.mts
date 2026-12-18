import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  browseFilterCount,
  categoryColumn,
  contentChoices,
  contentColumn,
  languageChoices,
  languageCodeForLabel,
  languageColumn,
  languageLabel,
  repositoryColumn,
  tagLabel,
} from './extensionFacets.ts';
import { choiceCounts, filterRows, joinChoices } from '../../utils/tableModel.ts';

test('a language reads the same however a repository spells it', () => {
  // The Installed tables used to offer the raw `en`, Browse "English".
  assert.deepEqual(languageChoices('en'), ['English']);
  assert.deepEqual(languageChoices('ENGLISH'), ['English']);
  assert.deepEqual(languageChoices('en-US'), ['English']);
  assert.deepEqual(languageChoices('Turkish (TR) / Multilingual'), ['Turkish', 'Multilingual']);
  assert.deepEqual(languageChoices('en, English'), ['English']);
  assert.deepEqual(languageChoices(''), []);
  assert.deepEqual(languageChoices(undefined), []);
  assert.equal(languageLabel('xx'), 'XX');
});

test('content types read as their labels, adult only when allowed', () => {
  assert.deepEqual(contentChoices(['TvSeries', 'Movie']), ['TV Series', 'Movies']);
  assert.deepEqual(contentChoices(['NSFW', 'Movie']), ['18+ Adult', 'Movies']);
  assert.deepEqual(contentChoices(['NSFW', 'Movie'], false), ['Movies']);
  assert.deepEqual(contentChoices(['Anime', 'ANIME']), ['Anime']);
  assert.deepEqual(contentChoices(undefined), []);
  assert.equal(tagLabel('SomethingNew'), 'SomethingNew');
});

interface Row {
  name: string;
  repo: string;
  language?: string;
  types?: string[];
  category?: string;
}

const rows: Row[] = [
  { name: 'A', repo: 'Mega', language: 'en', types: ['Movie', 'TvSeries'], category: 'General' },
  { name: 'B', repo: 'Mega', language: 'English / Hindi', types: ['Anime'], category: 'Anime' },
  { name: 'C', repo: 'Indie', language: 'hi', types: ['Movie'] },
  { name: 'D', repo: 'Indie', types: [] },
];

const language = languageColumn<Row>((r) => r.language);
const content = contentColumn<Row>((r) => r.types);
const category = categoryColumn<Row>((r) => r.category);
const repository = repositoryColumn<Row>((r) => r.repo);
const columns = [language, content, category, repository];
const names = (picked: Row[]) => picked.map((r) => r.name);

test('every shared column is a menu, never a free-text box', () => {
  for (const column of columns) assert.equal(column.filter, 'select', column.id);
  assert.deepEqual(
    columns.map((c) => c.id),
    ['language', 'content', 'category', 'repo']
  );
});

test('a row is found by any one of its languages or content types', () => {
  assert.deepEqual(names(filterRows(rows, columns, '', { language: 'Hindi' })), ['B', 'C']);
  assert.deepEqual(names(filterRows(rows, columns, '', { language: 'English' })), ['A', 'B']);
  assert.deepEqual(names(filterRows(rows, columns, '', { content: 'Movies' })), ['A', 'C']);
  assert.deepEqual(
    names(filterRows(rows, columns, '', { content: joinChoices(['Anime', 'TV Series']) })),
    ['A', 'B']
  );
  // Different filters narrow together.
  assert.deepEqual(names(filterRows(rows, columns, '', { language: 'Hindi', content: 'Movies' })), ['C']);
  assert.deepEqual(names(filterRows(rows, columns, '', { repo: 'Indie' })), ['C', 'D']);
});

test('the cell reads as one line and the search still reaches it', () => {
  assert.equal(language.value(rows[1]), 'English, Hindi');
  assert.equal(content.value(rows[0]), 'Movies, TV Series');
  assert.deepEqual(names(filterRows(rows, columns, 'tv series', {})), ['A']);
});

test('each menu lists what is there, most common first, with counts', () => {
  assert.deepEqual(choiceCounts(rows, language), [
    { value: 'English', count: 2 },
    { value: 'Hindi', count: 2 },
  ]);
  assert.deepEqual(choiceCounts(rows, content), [
    { value: 'Movies', count: 2 },
    { value: 'Anime', count: 1 },
    { value: 'TV Series', count: 1 },
  ]);
  assert.deepEqual(choiceCounts(rows, category), [
    { value: 'Anime', count: 1 },
    { value: 'General', count: 1 },
  ]);
});

test('a hidden-by-default column keeps that choice', () => {
  assert.equal(languageColumn<Row>((r) => r.language, { defaultVisible: false }).defaultVisible, false);
  assert.equal(contentColumn<Row>((r) => r.types, { defaultVisible: false }).defaultVisible, false);
  assert.equal(languageColumn<Row>((r) => r.language).defaultVisible, undefined);
});

test("the Filters button counts each chosen value, and a state other than any", () => {
  const none = { status: 'all', languages: new Set<string>(), categories: new Set<string>(), tags: new Set<string>() };
  assert.equal(browseFilterCount(none), 0);
  assert.equal(
    browseFilterCount({ status: 'installed', languages: new Set(['en', 'hi']), categories: new Set(['Anime']), tags: new Set(['MOVIE']) }),
    5
  );
});

test('a language label maps back to its code, so a cell can show the right flag', () => {
  assert.equal(languageCodeForLabel('English'), 'en');
  assert.equal(languageCodeForLabel(' hindi '), 'hi');
  assert.equal(languageCodeForLabel(languageLabel('ja')), 'ja');
});
