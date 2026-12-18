import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applySearchOrder, shuffleProviders } from './searchOrder.ts';

test('applySearchOrder uses the ranking when it answers with the same set', () => {
  const targets = ['Slow', 'Fast', 'Middling'];
  const ranked = applySearchOrder(targets, () => ['Fast', 'Middling', 'Slow']);
  assert.deepEqual(ranked, ['Fast', 'Middling', 'Slow']);
});

test('applySearchOrder leaves one provider and an absent ranking alone', () => {
  assert.deepEqual(applySearchOrder(['Only'], () => []), ['Only']);
  assert.deepEqual(applySearchOrder(['A', 'B'], null), ['A', 'B']);
  assert.deepEqual(applySearchOrder(['A', 'B'], undefined), ['A', 'B']);
});

/**
 * The guard, from all four directions. A reordering that quietly changes the
 * set makes a search ask fewer sources than the user selected and report the
 * difference as "no results" — the worst failure this app has, reached through
 * an optimisation nobody would suspect.
 */
test('applySearchOrder refuses an ordering that is not the same set', () => {
  const targets = ['A', 'B', 'C'];

  assert.deepEqual(applySearchOrder(targets, () => ['A', 'B']), targets, 'dropped a provider');
  assert.deepEqual(
    applySearchOrder(targets, () => ['A', 'B', 'C', 'D']),
    targets,
    'added a provider'
  );
  assert.deepEqual(
    applySearchOrder(targets, () => ['A', 'A', 'B']),
    targets,
    'duplicated one, hiding a drop behind the right length'
  );
  assert.deepEqual(
    applySearchOrder(targets, () => ['A', 'B', 'Z']),
    targets,
    'swapped one for a name that was never asked'
  );
});

test('applySearchOrder survives a ranking that throws', () => {
  const targets = ['A', 'B'];
  assert.deepEqual(
    applySearchOrder(targets, () => {
      throw new Error('scores unavailable');
    }),
    targets
  );
});

test('applySearchOrder does not hand the ranking its caller array to mutate', () => {
  const targets = ['A', 'B', 'C'];
  applySearchOrder(targets, (names) => {
    names.length = 0;
    return ['C', 'B', 'A'];
  });
  assert.deepEqual(targets, ['A', 'B', 'C']);
});

/** A seeded generator, so a failing order can be reproduced. */
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

test('shuffleProviders keeps pins first and blocks last, and returns the same set', () => {
  const names = ['a', 'pin1', 'b', 'c', 'block', 'd', 'pin2', 'e'];
  const pref = (name: string) => (name.startsWith('pin') ? 'preferred' : name === 'block' ? 'blocked' : undefined);
  const order = shuffleProviders(names, pref, seeded(7));
  assert.deepEqual(order.slice(0, 2), ['pin1', 'pin2']);
  assert.equal(order.at(-1), 'block');
  assert.deepEqual([...order].sort(), [...names].sort());
  assert.deepEqual(applySearchOrder(names, (list) => shuffleProviders(list, pref, seeded(7))), order);
});

test('shuffleProviders does not put the same providers first on every search', () => {
  const names = Array.from({ length: 200 }, (_, i) => `p${i}`);
  const firstLanes = new Set<string>();
  const random = seeded(42);
  for (let run = 0; run < 20; run++) {
    for (const name of shuffleProviders(names, () => undefined, random).slice(0, 8)) firstLanes.add(name);
  }
  // The configured order would give exactly 8 names here, every time.
  assert.ok(firstLanes.size > 80, `only ${firstLanes.size} providers ever reached the first 8 lanes`);
});

test('shuffleProviders handles the empty list and survives a generator that returns 1', () => {
  assert.deepEqual(shuffleProviders([], () => undefined), []);
  assert.deepEqual(shuffleProviders(['a', 'b', 'c'], () => undefined, () => 1).sort(), ['a', 'b', 'c']);
});
