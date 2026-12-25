import { test } from 'node:test';
import assert from 'node:assert/strict';

import { CHANGED_QUERY, matchesSettingQuery, matchRanges, textOf } from './settingsSearch.ts';

/** Shaped like a React element, which is all `textOf` relies on. */
const el = (children: unknown) => ({ type: 'span', props: { children } });

test('nothing typed matches everything', () => {
  assert.equal(matchesSettingQuery('', 'Download folder'), true);
  assert.equal(matchesSettingQuery('   ', 'Download folder'), true);
});

test('a label matches case-insensitively', () => {
  assert.equal(matchesSettingQuery('download', 'Download folder'), true);
  assert.equal(matchesSettingQuery('subtitle', 'Download folder'), false);
});

test('a word found only in the explanation still finds the row', () => {
  const hint = el(['Asks ', el('itorrents.org'), ' for a magnet file list']);
  assert.equal(matchesSettingQuery('magnet', 'Fetch torrent details', hint), true);
});

test('every word has to appear somewhere, in any order', () => {
  assert.equal(matchesSettingQuery('folder download', 'Download folder'), true);
  assert.equal(matchesSettingQuery('download subtitles', 'Download folder'), false);
});

test('accents do not stop a match', () => {
  assert.equal(matchesSettingQuery('prefere', 'Préférences'), true);
});

test('textOf ignores what renders nothing', () => {
  assert.equal(textOf([null, undefined, false, 'a', 3, el(['b'])]).replace(/\s+/g, ' ').trim(), 'a 3 b');
});

// --- the viewer's own words ---------------------------------------------------

test('a plural or -ing form finds the singular label', () => {
  assert.equal(matchesSettingQuery('subtitles', 'Subtitle size'), true);
  assert.equal(matchesSettingQuery('downloading', 'Download folder'), true);
});

test('an everyday word finds the setting by its synonym', () => {
  assert.equal(matchesSettingQuery('captions', 'Subtitles'), true);
  assert.equal(matchesSettingQuery('cc', 'Subtitle size'), true);
  assert.equal(matchesSettingQuery('kids', 'Show adult content'), true);
  assert.equal(matchesSettingQuery('space', 'Storage'), true);
  assert.equal(matchesSettingQuery('color', 'Colour'), true);
  assert.equal(matchesSettingQuery('vpn', 'Check the connection'), true);
});

test('"blocked" is about blocked sites, not every connection', () => {
  assert.equal(matchesSettingQuery('blocked sites', 'Sites that will not load', 'your provider may be blocking'), true);
  assert.equal(matchesSettingQuery('blocked', 'Use a VPN'), true);
  assert.equal(matchesSettingQuery('blocked', 'A multi-connection downloader'), false);
  assert.equal(matchesSettingQuery('internet', 'A multi-connection downloader'), true);
});

test('a synonym only matches at the start of a word', () => {
  // "tip" is a support synonym; "multiple" must not be found by "donate".
  assert.equal(matchesSettingQuery('donate', 'Multiple sources'), false);
  // "top" is a minimise synonym; it must not match inside "stop".
  assert.equal(matchesSettingQuery('pip', 'Stop when done'), false);
});

test('synonyms do not relax "every word must match"', () => {
  assert.equal(matchesSettingQuery('captions colour', 'Subtitle colour'), true);
  assert.equal(matchesSettingQuery('captions folder', 'Subtitle colour'), false);
});

test("an apostrophe in the query is ignored", () => {
  assert.equal(matchesSettingQuery("won't", 'Wont load'), true);
});

test('an unrelated word still finds nothing', () => {
  assert.equal(matchesSettingQuery('kids', 'Download folder'), false);
});

test('matchRanges marks the typed word in a label', () => {
  assert.deepEqual(matchRanges('Download folder', 'folder'), [[9, 15]]);
  assert.deepEqual(matchRanges('Download folder', 'FOLD down'), [[0, 4], [9, 13]]);
});

test('matchRanges marks a synonym only at the start of a word', () => {
  assert.deepEqual(matchRanges('Captions', 'cc'), [[0, 7]]);
  // "cc" is not found inside "accent", as a synonym or otherwise.
  assert.deepEqual(matchRanges('Accent colour', 'cc'), [[1, 3]]);
});

test('matchRanges merges overlaps and uses the plain stem', () => {
  assert.deepEqual(matchRanges('Subtitle size', 'subtitles'), [[0, 8]]);
  assert.deepEqual(matchRanges('Download folder', 'down download'), [[0, 8]]);
});

test('matchRanges is empty with nothing typed, nothing found, or a label folding changes', () => {
  assert.deepEqual(matchRanges('Download folder', ''), []);
  assert.deepEqual(matchRanges('Download folder', 'magnet'), []);
  // Precomposed accents fold one-for-one, so positions still line up...
  assert.deepEqual(matchRanges('Préférences', 'pref'), [[0, 4]]);
  // ...but a decomposed label shortens when folded, and is left unmarked.
  assert.deepEqual(matchRanges('Pre\u0301fe\u0301rences', 'pref'), []);
});

test('"Only what I changed" is answered by the mark on a changed row, never by words', () => {
  assert.equal(matchesSettingQuery(CHANGED_QUERY, 'Theme', CHANGED_QUERY), true);
  assert.equal(matchesSettingQuery(CHANGED_QUERY, 'Only what I changed is shown', 'changed settings'), false);
  assert.deepEqual(matchRanges('What changed', CHANGED_QUERY), []);
});
