/**
 * The background pass over extensions that have not loaded yet.
 *
 *   node --experimental-strip-types electron/cs3/coldLoads.test.mts
 */
import assert from 'node:assert/strict';

import { currentProfileId, DEFAULT_PROFILE_ID, runAsProfile, setActiveProfileId } from '../profiles/profileContext.ts';
import { ColdLoads } from './coldLoads.ts';

const tests: Array<[string, () => Promise<void>]> = [];
const test = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);

/** A runtime that answers on the next tick and writes down what it was asked. */
function harness(names: string[], off: string[] = []) {
  const state = {
    asked: [] as string[],
    off: new Set(off),
    runtime: true,
    unanswered: new Set<string>(),
    progress: [] as Array<{ loaded: number; total: number; running: boolean }>,
    onLoad: (_name: string): void => undefined,
  };
  const cold = new ColdLoads({
    isOn: (name) => !state.off.has(name),
    startRuntime: async () => state.runtime,
    load: async (name) => {
      state.asked.push(name);
      await new Promise((resolve) => setImmediate(resolve));
      state.onLoad(name);
      return !state.unanswered.has(name);
    },
    progress: (entry) => state.progress.push(entry),
  });
  cold.reset(names);
  return { cold, state };
}

const FIVE = ['a', 'b', 'c', 'd', 'e'];

test('three callers during one pass load each extension once', async () => {
  const { cold, state } = harness(FIVE);
  const first = cold.start();
  const second = cold.start();
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.all([first, second, cold.start()]);
  assert.deepEqual(state.asked, FIVE);
  assert.equal(cold.running, false);
});

test('what is switched off is not loaded, and is loaded once switched on', async () => {
  const { cold, state } = harness(FIVE, ['b', 'd']);
  await cold.start();
  assert.deepEqual(state.asked, ['a', 'c', 'e']);
  assert.equal(cold.has('b'), true);

  state.off.delete('d');
  cold.loadFirst(['d']);
  await cold.start();
  assert.deepEqual(state.asked, ['a', 'c', 'e', 'd']);
  assert.equal(cold.has('b'), true);
});

test('one switched on mid-pass goes ahead of the rest', async () => {
  const { cold, state } = harness(FIVE, ['e']);
  state.onLoad = (name) => {
    if (name !== 'a') return;
    state.off.delete('e');
    cold.loadFirst(['e']);
  };
  await cold.start();
  assert.deepEqual(state.asked, ['a', 'e', 'b', 'c', 'd']);
});

test('a pass follows a change of profile', async () => {
  const { cold, state } = harness([]);
  const adults = new ColdLoads({
    isOn: (name) => name !== 'adult' || currentProfileId() === 'grown-up',
    startRuntime: async () => true,
    load: async (name) => {
      state.asked.push(name);
      if (name === 'a') setActiveProfileId('grown-up');
      return true;
    },
    progress: () => undefined,
  });
  adults.reset(['a', 'adult', 'b']);
  await runAsProfile(DEFAULT_PROFILE_ID, () => adults.start());
  setActiveProfileId(DEFAULT_PROFILE_ID);
  assert.deepEqual(state.asked, ['a', 'adult', 'b']);
  assert.equal(cold.running, false);
});

test('without a runtime everything keeps waiting, and the next start loads it', async () => {
  const { cold, state } = harness(FIVE);
  state.runtime = false;
  await cold.start();
  assert.deepEqual(state.asked, []);
  assert.equal(cold.running, false);

  state.runtime = true;
  await cold.start();
  assert.deepEqual(state.asked, FIVE);
});

test('a runtime that stops answering is not asked for the whole list', async () => {
  const { cold, state } = harness(FIVE);
  state.unanswered = new Set(['b', 'c', 'd']);
  await cold.start();
  assert.deepEqual(state.asked, ['a', 'b', 'c', 'd']);
  assert.equal(cold.has('e'), true);
});

test('progress counts up to its total and ends once', async () => {
  const { cold, state } = harness(FIVE, ['b']);
  await cold.start();
  assert.deepEqual(state.progress[0], { loaded: 0, total: 4, running: true, current: 'a' });
  assert.deepEqual(state.progress.at(-1), { loaded: 4, total: 4, running: false });
  assert.equal(state.progress.filter((entry) => !entry.running).length, 1);
});

test('beforeLoad yields between archives when foreground work is active', async () => {
  const asked: string[] = [];
  let release!: () => void;
  let paused = false;
  const cold = new ColdLoads({
    isOn: () => true,
    startRuntime: async () => true,
    beforeLoad: async () => {
      if (asked.length === 1 && !paused) {
        paused = true;
        await new Promise<void>((resolve) => { release = resolve; });
      }
    },
    load: async (name) => {
      asked.push(name);
      return true;
    },
    progress: () => undefined,
  });
  cold.reset(['a', 'b', 'c']);
  const run = cold.start();
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, ['a'], 'paused before loading b while foreground holds the turn');
  release();
  await run;
  assert.deepEqual(asked, ['a', 'b', 'c']);
});

test('nothing to load starts nothing', async () => {
  const { cold, state } = harness(['a'], ['a']);
  await cold.start();
  assert.equal(cold.running, false);
  assert.equal(state.progress.length, 0);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.error(`  FAIL ${name}`);
    console.error(error);
  }
}
console.log(`${tests.length - failed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
