import { test } from 'node:test';
import assert from 'node:assert/strict';

import { HistoryStore } from './historyStore.ts';

const RADIO = 'cs3native://radio-browser/';

function fakeDatastore() {
  const data = new Map<string, string>();
  return {
    getObject: (key: string, fallback: unknown) => (data.has(key) ? JSON.parse(data.get(key)!) : fallback),
    setObject: (key: string, value: unknown) => void data.set(key, JSON.stringify(value)),
  };
}

function setup() {
  const datastore = fakeDatastore();
  const store = new HistoryStore(datastore as never);
  let at = 0;
  const play = (url: string, type = 'Live') =>
    store.record({ title: url, mediaUrl: url, type, action: 'playback_started', status: 'Played', timestamp: ++at });
  return { datastore, store, play };
}
const urls = (store: HistoryStore, limit = 20) => store.recentChannels(limit).map((event) => event.mediaUrl);

test('nothing played: an empty row, and nothing to remove from it', () => {
  const { store } = setup();
  assert.deepEqual(urls(store), []);
  assert.equal(store.dismissRecentChannel('a'), false);
  assert.equal(store.clearRecentChannels(['tv', 'radio']), 0);
});

test('each channel once, newest first, and no films', () => {
  const { store, play } = setup();
  for (const url of ['a', 'b', 'a']) play(url);
  play('film', 'movie');
  assert.deepEqual(urls(store), ['a', 'b']);
});

test('one channel played all day does not push the others off the row', () => {
  const { store, play } = setup();
  play('other');
  for (let i = 0; i < 300; i++) play('news');
  assert.deepEqual(urls(store), ['news', 'other']);
});

test('television and radio have their own places', () => {
  const { store, play } = setup();
  play(`${RADIO}1`);
  for (const url of ['a', 'b', 'c']) play(url);
  assert.deepEqual(urls(store, 2), ['c', 'b', `${RADIO}1`]);
});

test('a removed channel is gone with every time it was played, also after a restart, and History keeps them', () => {
  const { datastore, store, play } = setup();
  for (const url of ['a', 'b', 'a', 'a']) play(url);
  assert.equal(store.dismissRecentChannel('a'), true);
  assert.deepEqual(urls(store), ['b']);
  const restarted = new HistoryStore(datastore as never);
  assert.deepEqual(urls(restarted), ['b']);
  assert.equal(restarted.list({ type: 'live' }).total, 4);
});

test('the channel after the last one shown takes the free place', () => {
  const { store, play } = setup();
  for (const url of ['a', 'b', 'c']) play(url);
  assert.deepEqual(urls(store, 2), ['c', 'b']);
  store.dismissRecentChannel('c');
  assert.deepEqual(urls(store, 2), ['b', 'a']);
});

test('played again, a removed channel is back', () => {
  const { store, play } = setup();
  for (const url of ['a', 'b']) play(url);
  store.dismissRecentChannel('a');
  play('a');
  assert.deepEqual(urls(store), ['a', 'b']);
});

test('clearing takes all of the kinds on screen, also what did not fit, and leaves the other', () => {
  const { store, play } = setup();
  play(`${RADIO}1`);
  for (let i = 0; i < 30; i++) play(`tv${i}`);
  play('film', 'movie');
  assert.equal(store.clearRecentChannels(['tv']), 30);
  assert.deepEqual(urls(store), [`${RADIO}1`]);
  store.clearRecentChannels(['tv', 'radio']);
  assert.deepEqual(urls(store), []);
  assert.equal(store.getStats().total, 32);
});
