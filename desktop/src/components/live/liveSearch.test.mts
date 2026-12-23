/** node --experimental-strip-types src/components/live/liveSearch.test.mts */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLiveSearch, kindsOf, scopeOf, setLiveSearch, subscribeLiveSearch, toggleKind } from './liveSearch.ts';

test('chips and scope say the same: none or both chips is both', () => {
  assert.deepEqual(toggleKind([], 'radio'), ['radio']);
  assert.deepEqual(toggleKind(['radio'], 'tv'), ['tv', 'radio'], 'in their own order');
  assert.deepEqual(toggleKind(['tv', 'radio'], 'tv'), ['radio']);
  assert.equal(scopeOf(['radio']), 'radio');
  assert.equal(scopeOf(['tv', 'radio']), 'both');
  assert.deepEqual(kindsOf(scopeOf(['tv'])), ['tv']);
});

test('the choice is saved and the text is not; a choice made before the saved one is read stands', async () => {
  const saved: string[][] = [];
  Object.assign(globalThis, {
    window: { cloudstream: { getSetting: async () => 'tv', setSetting: async (key: string, value: string) => void saved.push([key, value]) } },
  });
  let told = 0;
  const leave = subscribeLiveSearch(() => told++);
  setLiveSearch({ text: 'geo', scope: 'radio' });
  setLiveSearch({ text: 'geo' });
  await new Promise((done) => setTimeout(done));
  assert.deepEqual(getLiveSearch(), { text: 'geo', scope: 'radio' });
  assert.equal(told, 1, 'nothing new is not news');
  assert.deepEqual(saved, [['live_scope', 'radio']]);
  leave();
});
