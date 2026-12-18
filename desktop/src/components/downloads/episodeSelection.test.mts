import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  batchEpisodes,
  episodeKey,
  episodeStatuses,
  filterEpisodes,
  invertSelection,
  missingEpisodes,
  rangeKeys,
  setForSelected,
  groupBySeason,
  initialSelection,
  seasonState,
  toggleSeason,
} from './episodeSelection.ts';
import type { Episode } from '../../types/api.ts';

const ep = (season: number, episode: number, name = `Episode ${episode}`): Episode =>
  ({ url: `s${season}e${episode}`, season, episode, name }) as Episode;
const series = [ep(2, 2), ep(1, 3, 'The Long Night'), ep(1, 1), ep(2, 1), ep(1, 2)];

test('episodes are grouped by season, in order', () => {
  const groups = groupBySeason(series);
  assert.deepEqual(groups.map((g) => [g.season, g.episodes.map((e) => e.episode)]), [[1, [1, 2, 3]], [2, [1, 2]]]);
});

test('a filter finds an episode by number, season, both, or name', () => {
  const groups = groupBySeason(series);
  const shown = (q: string) => filterEpisodes(groups, q).flatMap((g) => g.episodes.map((e) => episodeKey(e)));
  assert.deepEqual(shown('2'), ['1:2', '2:2']);
  assert.deepEqual(shown('s2'), ['2:1', '2:2']);
  assert.deepEqual(shown('s1e3'), ['1:3']);
  assert.deepEqual(shown('2x01'), ['2:1']);
  assert.deepEqual(shown('long night'), ['1:3']);
  assert.equal(filterEpisodes(groups, '').length, 2);
});

test("a season's select-all is all, some or none, and toggles the whole season", () => {
  const [season1] = groupBySeason(series);
  let selected = new Set<string>(['1:1']);
  assert.equal(seasonState(season1, selected), 'some');
  selected = toggleSeason(season1, selected);
  assert.equal(seasonState(season1, selected), 'all');
  selected = toggleSeason(season1, selected);
  assert.equal(seasonState(season1, selected), 'none');
});

test('the batch is in order and carries a per-episode quality only where one was set', () => {
  const out = batchEpisodes(series, new Set(['2:1', '1:2']), new Map([['2:1', 720]]));
  assert.deepEqual(out.map((e) => [e.season, e.episode, e.maxResolution]), [[1, 2, undefined], [2, 1, 720]]);
});

test('invert flips only the episodes shown', () => {
  const groups = groupBySeason(series);
  const s1 = filterEpisodes(groups, 's1');
  const next = invertSelection(s1, new Set(['1:1', '2:1']));
  assert.deepEqual([...next].sort(), ['1:2', '1:3', '2:1']);
  assert.deepEqual([...invertSelection([], new Set(['1:1']))], ['1:1']);
});

test('a range names episodes in the season on screen, across seasons, or whole seasons', () => {
  const groups = groupBySeason(series);
  assert.deepEqual(rangeKeys(groups, '2-3', 1), ['1:2', '1:3']);
  assert.deepEqual(rangeKeys(groups, '3 - 2', 1), ['1:2', '1:3'], 'either way round');
  assert.deepEqual(rangeKeys(groups, '1-9', 2), ['2:1', '2:2']);
  assert.deepEqual(rangeKeys(groups, 's1e3-s2e1', 1), ['1:3', '2:1']);
  assert.deepEqual(rangeKeys(groups, '1x02-2x02', 1), ['1:2', '1:3', '2:1', '2:2']);
  assert.deepEqual(rangeKeys(groups, 's2e1-2', 1), ['2:1', '2:2']);
  assert.deepEqual(rangeKeys(groups, 's2-s2', 1), ['2:1', '2:2']);
  assert.deepEqual(rangeKeys(groups, '40-50', 1), [], 'a range past the list is empty, not invented');
  assert.equal(rangeKeys(groups, 'long night', 1), null);
  assert.equal(rangeKeys(groups, '', 1), null);
});

test('a long single season is reachable by range', () => {
  const long = Array.from({ length: 1000 }, (_, i) => ep(1, i + 1));
  const keys = rangeKeys(groupBySeason(long), '25-100', 1) ?? [];
  assert.equal(keys.length, 76);
  assert.equal(keys[0], '1:25');
  assert.equal(keys.at(-1), '1:100');
});

test('episode statuses come from the series tasks, best state winning', () => {
  const t = (season: number, episode: number, state: string, parentId = 'show') => ({
    parentId,
    seasonNumber: season,
    episodeNumber: episode,
    state,
  });
  const statuses = episodeStatuses(
    [
      t(1, 1, 'Failed'),
      t(1, 1, 'Completed'),
      t(1, 2, 'Downloading'),
      t(1, 3, 'File missing'),
      t(2, 1, 'Completed', 'other'),
      { parentId: 'show', state: 'Completed' },
    ],
    'show'
  );
  assert.deepEqual([...statuses.entries()].sort(), [
    ['1:1', 'downloaded'],
    ['1:2', 'downloading'],
    ['1:3', 'missing'],
  ]);
  assert.equal(episodeStatuses([], 'show').size, 0);
});

test('missing episodes are those with no file and nothing on its way', () => {
  const statuses = new Map([
    ['1:1', 'downloaded'],
    ['1:2', 'queued'],
    ['1:3', 'failed'],
    ['2:1', 'missing'],
  ] as const);
  assert.deepEqual(
    missingEpisodes(series, new Map(statuses)).map((e) => episodeKey(e)),
    ['2:2', '1:3', '2:1']
  );
  assert.equal(missingEpisodes([], new Map()).length, 0);
});

test('the batch carries a per-episode language only where one was set', () => {
  const out = batchEpisodes(series, new Set(['1:1', '1:2']), new Map(), new Map([['1:2', 'hi']]));
  assert.deepEqual(out.map((e) => [e.episode, e.language]), [[1, undefined], [2, 'hi']]);
  assert.equal('language' in out[0], false, 'no key at all means "use the run default"');
});

test('setting a value for the ticked episodes leaves the rest alone, and clearing removes it', () => {
  const before = new Map([['1:1', 720], ['2:1', 480]]);
  const set = setForSelected(before, new Set(['1:1', '1:2']), 1080);
  assert.deepEqual([...set].sort(), [['1:1', 1080], ['1:2', 1080], ['2:1', 480]]);
  assert.equal(before.get('1:1'), 720, 'the input map is not changed');
  const cleared = setForSelected(set, new Set(['1:1']), undefined);
  assert.deepEqual([...cleared].sort(), [['1:2', 1080], ['2:1', 480]]);
  assert.deepEqual([...setForSelected(before, new Set(), 1080)].sort(), [...before].sort(), 'nothing ticked changes nothing');
});

test('a filter also finds an episode by words of its description', () => {
  const withDesc = [
    { ...ep(1, 1), description: 'They drive out to the lake house.' },
    { ...ep(1, 2), description: 'A quiet night in.' },
  ] as Episode[];
  const found = filterEpisodes(groupBySeason(withDesc), 'lake house');
  assert.deepEqual(found.flatMap((g) => g.episodes.map((e) => e.episode)), [1]);
});

test('the panel opens on the season on screen, or on one episode from its own button', () => {
  // Campus Drivers: six episodes in season 1, one in season 2.
  const campus = [1, 2, 3, 4, 5, 6].map((n) => ep(1, n)).concat(ep(2, 1));
  assert.deepEqual([...initialSelection(campus, { season: 1 })].sort(), ['1:1', '1:2', '1:3', '1:4', '1:5', '1:6']);
  assert.deepEqual([...initialSelection(campus, { season: 2 })], ['2:1']);
  assert.deepEqual([...initialSelection(campus, { season: 1, episodeKey: '1:4' })], ['1:4']);
});

test('the panel never opens with nothing ticked', () => {
  const campus = [ep(1, 1), ep(1, 2), ep(2, 1)];
  // A season tab that lists nothing ticks every episode instead.
  assert.equal(initialSelection(campus, { season: 9 }).size, 3);
  // An episode key the list no longer has falls back to the season.
  assert.deepEqual([...initialSelection(campus, { season: 2, episodeKey: '3:7' })], ['2:1']);
  // An empty title is the only empty answer.
  assert.equal(initialSelection([], { season: 1 }).size, 0);
});
