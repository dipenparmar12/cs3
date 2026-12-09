import assert from 'node:assert/strict';
import { BookmarkStore, mergePlaybacks, playbackSourceKey } from './bookmarkStore.ts';
import type { SavedPlayback } from '../../src/types/library.ts';

const play = (title: string, extra: Partial<SavedPlayback> = {}, url = 'a'): SavedPlayback => ({
  savedAt: 1,
  source: { id: title, title, providerName: 'P', directUrl: url } as SavedPlayback['source'],
  ...extra,
});

// Vacuous: nothing saved before.
assert.deepEqual(mergePlaybacks({}, play('A')), { playback: play('A'), previousPlaybacks: undefined });

// No new playback keeps what was there.
assert.deepEqual(mergePlaybacks({ playback: play('A') }, undefined).playback, play('A'));

// A different source keeps the earlier one in 'add' mode.
const both = mergePlaybacks({ playback: play('A') }, play('B'), 'add');
assert.equal(both.playback?.source?.title, 'B');
assert.deepEqual(both.previousPlaybacks?.map((p) => p.source?.title), ['A']);

// 'replace' mode overwrites the latest saved source without keeping the replaced one,
// while preserving any older previousPlaybacks.
const replaced = mergePlaybacks(both, play('C'), 'replace');
assert.equal(replaced.playback?.source?.title, 'C');
assert.deepEqual(replaced.previousPlaybacks?.map((p) => p.source?.title), ['A']);

// The same source with a refreshed link replaces in place: no duplicate.
const refreshed = mergePlaybacks(both, play('B', {}, 'fresh'));
assert.equal(refreshed.playback?.source?.directUrl, 'fresh');
assert.deepEqual(refreshed.previousPlaybacks?.map((p) => p.source?.title), ['A']);

// Going back to A promotes it rather than listing it twice.
const back = mergePlaybacks(refreshed, play('A'));
assert.equal(back.playback?.source?.title, 'A');
assert.deepEqual(back.previousPlaybacks?.map((p) => p.source?.title), ['B']);

// Same release on another episode is a separate entry.
const ep2 = mergePlaybacks({ playback: play('A', { season: 1, episode: 1 }) }, play('A', { season: 1, episode: 2 }));
assert.equal(ep2.previousPlaybacks?.length, 1);

// BookmarkStore.removePlayback removes only the chosen saved source and promotes the next one.
const bag = new Map<string, unknown>();
const store = new BookmarkStore({
  getObject: <T,>(k: string, fb: T) => (bag.has(k) ? (bag.get(k) as T) : fb),
  setObject: (k: string, v: unknown) => { bag.set(k, v); },
} as unknown as ConstructorParameters<typeof BookmarkStore>[0]);

store.save({ mediaUrl: 'cs3://movie/1', title: 'Movie', origin: {}, playback: play('English') });
store.save({ mediaUrl: 'cs3://movie/1', title: 'Movie', origin: {}, playback: play('Hindi') }, { mode: 'add' });
store.save({ mediaUrl: 'cs3://movie/1', title: 'Movie', origin: {}, playback: play('Multi') }, { mode: 'add' });

const beforeRemove = store.get('cs3://movie/1')!;
assert.equal(beforeRemove.playback?.source?.title, 'Multi');
assert.deepEqual(beforeRemove.previousPlaybacks?.map((p) => p.source?.title), ['Hindi', 'English']);

// Removing the primary source promotes 'Hindi' and keeps 'English'.
const afterPrimary = store.removePlayback('cs3://movie/1', playbackSourceKey(play('Multi'))!)!;
assert.equal(afterPrimary.playback?.source?.title, 'Hindi');
assert.deepEqual(afterPrimary.previousPlaybacks?.map((p) => p.source?.title), ['English']);

// Removing a secondary source keeps the primary source intact.
const afterSecondary = store.removePlayback('cs3://movie/1', playbackSourceKey(play('English'))!)!;
assert.equal(afterSecondary.playback?.source?.title, 'Hindi');
assert.equal(afterSecondary.previousPlaybacks, undefined);

console.log('bookmarkPlaybacks: ok');
