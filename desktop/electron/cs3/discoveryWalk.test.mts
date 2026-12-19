import { test } from 'node:test';
import assert from 'node:assert/strict';

import { planDiscoveryWalk, planExhaustiveWalk, planSourceDiscovery, walkDiscovery } from './discoveryWalk.ts';

const ranked = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

test('the plan asks every provider exactly once, preferred ones first', () => {
  const batches = planDiscoveryWalk({ ranked, preferred: ['g', 'x'], firstBatch: 3, batchSize: 4 });
  assert.deepEqual(batches, [['g', 'a', 'b'], ['c', 'd', 'e', 'f'], ['h', 'i', 'j']]);
  assert.deepEqual(batches.flat().sort(), [...ranked].sort(), 'ranking orders, never drops');
});

test('more preferred providers than fit the first batch lead the next one', () => {
  const batches = planDiscoveryWalk({ ranked, preferred: ['j', 'i', 'h'], firstBatch: 2, batchSize: 3 });
  assert.deepEqual(batches[0], ['j', 'i']);
  assert.deepEqual(batches[1], ['h', 'a', 'b']);
  assert.equal(batches.flat().length, ranked.length);
});

test('nothing to ask is no batches', () => {
  assert.deepEqual(planDiscoveryWalk({ ranked: [], preferred: ['a'], firstBatch: 3, batchSize: 4 }), []);
});

function clock() {
  let t = 0;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

test('the walk stops before the next batch once a verified source is in', async () => {
  let verified = false;
  const outcome = await walkDiscovery({
    batches: [['a'], ['b'], ['c']],
    runBatch: async (names) => {
      if (names.includes('a')) verified = true;
    },
    verifiedFound: () => verified,
    budgetMs: 60_000,
    now: () => 0,
  });
  assert.equal(outcome.stoppedBy, 'verified');
  assert.deepEqual(outcome.asked, ['a']);
  assert.deepEqual(outcome.remaining, ['b', 'c']);
});

test('the walk stops at its budget, and says what was never asked', async () => {
  const time = clock();
  const outcome = await walkDiscovery({
    batches: [['a'], ['b'], ['c']],
    runBatch: async () => void time.advance(30_000),
    verifiedFound: () => false,
    budgetMs: 45_000,
    now: time.now,
  });
  assert.equal(outcome.stoppedBy, 'budget');
  assert.deepEqual(outcome.asked, ['a', 'b']);
  assert.deepEqual(outcome.remaining, ['c']);
});

test('the first batch always runs, even on a spent budget or an early verified source', async () => {
  const outcome = await walkDiscovery({
    batches: [['a'], ['b']],
    runBatch: async () => {},
    verifiedFound: () => true,
    budgetMs: 0,
    now: () => 0,
  });
  assert.deepEqual(outcome.asked, ['a']);
});

test('nothing verified and time to spare walks to the end', async () => {
  const outcome = await walkDiscovery({
    batches: [['a', 'b'], ['c']],
    runBatch: async () => {},
    verifiedFound: () => false,
    budgetMs: 60_000,
    now: () => 0,
  });
  assert.equal(outcome.stoppedBy, 'finished');
  assert.deepEqual(outcome.asked, ['a', 'b', 'c']);
});

test('a cancelled walk asks nothing further', async () => {
  const controller = new AbortController();
  const outcome = await walkDiscovery({
    batches: [['a'], ['b']],
    runBatch: async () => controller.abort(),
    verifiedFound: () => false,
    budgetMs: 60_000,
    now: () => 0,
    signal: controller.signal,
  });
  assert.equal(outcome.stoppedBy, 'cancelled');
  assert.deepEqual(outcome.remaining, ['b']);
});

test('an exhaustive search asks the providers that played this work first, on their own', () => {
  assert.deepEqual(planExhaustiveWalk(['A', 'B', 'C', 'D'], ['C']), [['C'], ['A', 'B', 'D']]);
  // A page label that is no provider (a catalogue row's "Catalogue") changes nothing.
  assert.deepEqual(planExhaustiveWalk(['A', 'B'], ['Catalogue']), [['A', 'B']]);
  assert.deepEqual(planExhaustiveWalk(['A', 'B'], []), [['A', 'B']]);
  assert.deepEqual(planExhaustiveWalk(['A'], ['A']), [['A']]);
  // Everyone is asked exactly once.
  assert.deepEqual(planExhaustiveWalk(['A', 'B', 'A'], ['B', 'B']).flat().sort(), ['A', 'B']);
});

// Issue #80: the provider the viewer opened the title from is asked first.
const attempt = (outcome: 'sources' | 'no-sources' | 'error') =>
  ({ provider: 'x', work: 'w', identity: 'i', revision: '1', matched: true, outcome, at: 0 }) as never;

test('the provider the viewer opened the title from leads, ahead of played and cached providers', () => {
  const routes = new Map([['XYZ', 'cs3ext://XYZ/a'], ['ABC', 'cs3ext://ABC/a']]);
  const answers = new Map([['XYZ', attempt('sources')]]);
  const plan = planSourceDiscovery({
    ranked: ['XYZ', 'DEF', 'ABC', 'GHI'], played: ['XYZ'], routes, answers, selected: 'ABC', concurrency: 4,
  });
  assert.equal(plan.batches[0][0], 'ABC');
  // Everyone is still asked exactly once.
  assert.deepEqual(plan.batches.flat().sort(), ['ABC', 'DEF', 'GHI', 'XYZ']);
});

test('once the selected provider has nothing, the widening asks the rest and not it again', () => {
  const routes = new Map([['ABC', 'cs3ext://ABC/a']]);
  const answers = new Map([['ABC', attempt('no-sources')]]);
  const plan = planSourceDiscovery({
    ranked: ['XYZ', 'ABC', 'DEF'], played: ['XYZ'], routes, answers, selected: 'ABC',
    continuation: 'all', concurrency: 4,
  });
  assert.deepEqual(plan.batches.flat(), ['XYZ', 'DEF']);
});

test('with no selected provider the plan is unchanged', () => {
  const routes = new Map([['B', 'cs3ext://B/a']]);
  const input = { ranked: ['A', 'B', 'C'], played: ['C'], routes, answers: new Map(), concurrency: 4 };
  assert.deepEqual(planSourceDiscovery(input).batches, planSourceDiscovery({ ...input, selected: undefined }).batches);
  assert.equal(planSourceDiscovery(input).batches[0][0], 'B');
});

test('a selected provider outside the eligible list is not added', () => {
  const plan = planSourceDiscovery({
    ranked: ['A', 'B'], played: [], routes: new Map(), answers: new Map(), selected: 'Disabled', concurrency: 4,
  });
  assert.deepEqual(plan.batches.flat().sort(), ['A', 'B']);
});

// dpn, Dec 18: after the opened provider, the other providers the search
// screen showed the title from are asked in the screen's order, whatever the
// (shuffled) ranking says.
test('known pages are asked in the order they were found, not the ranking order', () => {
  const routes = new Map([['HDMovies4', 'cs3ext://HDMovies4/a'], ['UHDMovies', 'cs3ext://UHDMovies/a'], ['Castle', 'cs3ext://Castle/a']]);
  const plan = planSourceDiscovery({
    ranked: ['Castle', 'Other', 'UHDMovies', 'HDMovies4', 'More'], played: [], routes, answers: new Map(),
    selected: 'HDMovies4', concurrency: 8,
  });
  assert.deepEqual(plan.batches.flat().slice(0, 3), ['HDMovies4', 'UHDMovies', 'Castle']);
  assert.deepEqual(plan.batches.flat().sort(), ['Castle', 'HDMovies4', 'More', 'Other', 'UHDMovies']);
});
