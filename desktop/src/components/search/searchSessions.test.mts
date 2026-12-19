import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SearchSnapshot } from '../../../electron/searchSession.ts';
import {
  CORRECTION_MS,
  findSameSearch,
  keptNotice,
  keepSearch,
  nextSlot,
  previewResults,
  routeSnapshot,
  sessionLine,
  sessionTone,
  shouldKeep,
  trayState,
  type KeptSearch,
} from './searchSessions.ts';

const EMPTY_UI = { sourceFilter: 'all', typeTab: 'all', openGroups: {}, hiddenProviders: [], showDead: false };

function snap(id: string, query: string, over: Partial<SearchSnapshot> = {}): SearchSnapshot {
  return {
    id, query, results: [], settled: 0, total: 0, outcomes: [],
    scope: { active: false, providers: [], indexers: [], missingProviders: [], missingIndexers: [] },
    done: false, cancelled: false, ...over,
  } as SearchSnapshot;
}

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `R${i}`, url: `u${i}`, apiName: 'P' }));

function kept(key: string, over: Partial<KeptSearch> = {}, snapshot: Partial<SearchSnapshot> = {}): KeptSearch {
  return {
    key, snapshot: snap(key, key, snapshot), query: key, ui: EMPTY_UI, error: null,
    startedAt: 0, place: 'docked', view: 'collapsed', ...over,
  };
}

test('only a search worth coming back to is kept', () => {
  const now = 100_000;
  assert.equal(shouldKeep(null, 'Dune', now), false, 'nothing on screen');
  assert.equal(shouldKeep({ snapshot: null, startedAt: 0 }, 'Dune', now), false);
  assert.equal(shouldKeep({ snapshot: snap('saved:1', 'Dark', { done: true, results: rows(3) as never }), startedAt: 0 }, 'Dune', now), false, 'a saved copy');
  assert.equal(shouldKeep({ snapshot: snap('s1', 'Dune', { results: rows(3) as never }), startedAt: 0 }, ' dune ', now), false, 'the same question again');
  assert.equal(shouldKeep({ snapshot: snap('s1', 'Dark', { done: true }), startedAt: 0 }, 'Dune', now), false, 'finished with nothing');
  assert.equal(shouldKeep({ snapshot: snap('s1', 'dun'), startedAt: now - 1_000 }, 'dune', now), false, 'a quick correction');
  assert.equal(shouldKeep({ snapshot: snap('s1', 'Dark'), startedAt: now - CORRECTION_MS }, 'Dune', now), true, 'still searching after a while');
  assert.equal(shouldKeep({ snapshot: snap('s1', 'Dark', { results: rows(1) as never }), startedAt: now }, 'Dune', now), true, 'already found something');
  assert.equal(shouldKeep({ snapshot: snap('s1', 'Dark', { done: true, cancelled: true, results: rows(2) as never }), startedAt: 0 }, 'Dune', now), true, 'stopped with results');
});

test('keeping one too many lets go of finished docked searches first, running ones last', () => {
  const base = [
    kept('a', {}, { done: false }),
    kept('b', { place: 'floating', slot: 0 }, { done: true }),
    kept('c', {}, { done: true }),
  ];
  const first = keepSearch(base, kept('d'), 3);
  assert.deepEqual(first.list.map((k) => k.key), ['a', 'b', 'd']);
  assert.deepEqual(first.dropped.map((k) => k.key), ['c']);
  const second = keepSearch(first.list, kept('e'), 3);
  assert.deepEqual(second.dropped.map((k) => k.key), ['b'], 'then a finished floating one');
  const third = keepSearch(second.list, kept('f'), 3);
  assert.deepEqual(third.dropped.map((k) => k.key), ['a'], 'then the oldest running one');
  assert.deepEqual(third.list.map((k) => k.key), ['d', 'e', 'f']);
  // Vacuous: nothing to let go of below the limit, and a re-kept key moves to the end.
  const again = keepSearch([kept('x'), kept('y')], kept('x'), 3);
  assert.deepEqual(again.list.map((k) => k.key), ['y', 'x']);
  assert.deepEqual(again.dropped, []);
});

test('a snapshot reaches only the search it belongs to', () => {
  const list = [kept('a'), kept('b')];
  assert.equal(routeSnapshot(list, snap('zz', 'x')), list, 'unknown id: unchanged');
  assert.equal(routeSnapshot([], snap('a', 'x')).length, 0, 'nothing kept: nothing changes');
  const next = routeSnapshot(list, snap('b', 'b', { settled: 4 }));
  assert.notEqual(next, list);
  assert.equal(next[1].snapshot.settled, 4);
  assert.equal(next[0], list[0]);
});

test('asking a kept question again finds it, unless the sources or the picked work differ', () => {
  const list = [kept('a', { options: { providers: ['B', 'A'] } }, { query: 'Dune' })];
  assert.equal(findSameSearch(list, 'dune', { providers: ['A', 'B'] })?.key, 'a');
  assert.equal(findSameSearch(list, 'dune'), undefined, 'other sources');
  assert.equal(findSameSearch(list, 'dune', { providers: ['A', 'B'], refresh: true }), undefined, 'asked to refresh');
  assert.equal(findSameSearch(list, 'dune', { providers: ['A', 'B'], exact: { title: 'Dune', year: 2021 } }), undefined, 'a picked work');
  const stopped = [kept('b', {}, { query: 'Dark', done: true, cancelled: true })];
  assert.equal(findSameSearch(stopped, 'Dark'), undefined, 'a stopped search is asked again');
  assert.equal(findSameSearch([], 'Dark'), undefined);
});

test('floating windows take the lowest free spot, up to the limit', () => {
  assert.equal(nextSlot([]), 0);
  assert.equal(nextSlot([kept('a', { place: 'floating', slot: 0 }), kept('b', { place: 'floating', slot: 2 })]), 1);
  assert.equal(nextSlot([0, 1, 2].map((slot) => kept(`k${slot}`, { place: 'floating', slot }))), undefined);
  assert.equal(nextSlot([kept('a', { slot: 0 })]), 0, 'a docked search holds no spot');
});

test('rows and the window title say what was found and where each search is', () => {
  assert.equal(sessionLine(snap('a', 'x')), '0 results · starting');
  assert.equal(sessionLine(snap('a', 'x', { results: rows(36) as never, settled: 24, total: 50 })), '36 results · 24 of 50 sources checked');
  assert.equal(sessionLine(snap('a', 'x', { done: true, results: rows(1) as never })), '1 result · finished');
  assert.equal(sessionLine(snap('a', 'x', { done: true })), 'Nothing found');
  assert.equal(sessionLine(snap('a', 'x', { done: true, cancelled: true })), '0 results · stopped');
  assert.equal(sessionLine(snap('a', 'x', { done: true, cancelled: true, stoppedForRoom: true })), '0 results · paused so newer searches could run');

  assert.equal(sessionTone(snap('a', 'x')), 'busy');
  assert.equal(sessionTone(snap('a', 'x', { done: true, cancelled: true })), 'paused');
  assert.equal(sessionTone(snap('a', 'x', { done: true, outcomes: [{ id: 'P', name: 'P', kind: 'provider', state: 'failed', count: 0 }] })), 'failed');
  assert.equal(sessionTone(snap('a', 'x', { done: true })), 'done');

  assert.deepEqual(trayState([snap('a', 'Dune', { results: rows(3) as never })]), { summary: '“Dune” · 3 results so far', tone: 'busy', count: 3 });
  assert.deepEqual(
    trayState([snap('a', 'Dune', { results: rows(3) as never }), snap('b', 'Dark', { done: true, results: rows(2) as never })]),
    { summary: '2 searches · 1 running · 5 results', tone: 'busy', count: 5 },
  );
  assert.equal(trayState([snap('a', 'x', { done: true, cancelled: true }), snap('b', 'y', { done: true })]).tone, 'paused');
});

test('a preview leaves out hidden providers and puts artwork first', () => {
  const items = [
    { name: 'a', apiName: 'Hidden', posterUrl: 'p' },
    { name: 'b', apiName: 'P' },
    { name: 'c', apiName: 'P', posterUrl: 'p' },
    { name: 'd' },
  ];
  assert.deepEqual(previewResults(items, ['Hidden'], 2).map((i) => i.name), ['c', 'b']);
  assert.deepEqual(previewResults([], [], 5), []);
});

test('the notice says which search moved to the Searches window, and whether it is still going', () => {
  assert.equal(keptNotice(snap('a', 'Dune'), 'Dune 2021'), 'Still searching “Dune 2021” in the Searches window');
  assert.equal(keptNotice(snap('a', 'Dune', { done: true }), '  '), '“Dune” is kept in the Searches window');
});
