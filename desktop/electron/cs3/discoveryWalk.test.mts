import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';

import { planSourceDiscovery, walkDiscovery } from './discoveryWalk.ts';

const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];

/** A walk whose providers answer when the test says so. */
function walk(options: Partial<Parameters<typeof walkDiscovery>[0]> = {}) {
  const open = new Map<string, () => void>();
  const asked: string[] = [];
  let at = 0;
  const outcome = walkDiscovery({
    names, first: 3, lanes: 3, budgetMs: 45_000, enough: () => false, now: () => at,
    ask: (name) => new Promise<void>((done) => { asked.push(name); open.set(name, done); }),
    ...options,
  });
  const answer = async (...who: string[]) => { for (const name of who) open.get(name)!(); await turn(); };
  return { asked, answer, outcome, wait: (ms: number) => { at += ms; } };
}

test('a place that comes free goes to the next provider, whoever is still silent', async () => {
  const { asked, answer, outcome } = walk();
  assert.deepEqual(asked, ['a', 'b', 'c']);
  await answer('b');
  await answer('d');
  await answer('e', 'c');
  assert.deepEqual(asked, ['a', 'b', 'c', 'd', 'e', 'f', 'g'], '"a" has not answered yet');
  await answer('f', 'g');
  await answer('h', 'i');
  await answer('j', 'a');
  assert.deepEqual(await outcome, { stoppedBy: 'finished', asked: names, remaining: [] });
});

test('the first ones are all asked, whatever was found; after that a find ends the walk', async () => {
  const { answer, outcome } = walk({ first: 4, enough: () => true, budgetMs: 0 });
  await answer('a', 'b', 'c');
  await answer('d');
  assert.deepEqual(await outcome, { stoppedBy: 'verified', asked: ['a', 'b', 'c', 'd'], remaining: names.slice(4) });
});

test('the walk ends at its time or its number, and says who was never asked', async () => {
  const late = walk();
  late.wait(45_000);
  await late.answer('a', 'b', 'c');
  assert.equal((await late.outcome).stoppedBy, 'budget');

  const full = walk({ maximum: 5 });
  await full.answer('a', 'b', 'c');
  await full.answer('d', 'e');
  assert.deepEqual(await full.outcome, { stoppedBy: 'budget', asked: names.slice(0, 5), remaining: names.slice(5) });
});

test('a cancelled walk asks nothing further', async () => {
  const controller = new AbortController();
  const { asked, answer, outcome } = walk({ signal: controller.signal });
  controller.abort();
  await answer('a', 'b', 'c');
  assert.equal((await outcome).stoppedBy, 'cancelled');
  assert.equal(asked.length, 3);
});

test('three that showed the title and three others are asked first, then the rest of both', () => {
  const routes = new Map(['A', 'B', 'C', 'D', 'E'].map((name) => [name, `cs3ext://${name}/a`]));
  const plan = planSourceDiscovery({
    ranked: ['X1', 'E', 'X2', 'D', 'X3', 'X4', 'C', 'B', 'A'], played: [], routes,
    answers: new Map([['A', attempt('no-sources')]]), selected: 'A', concurrency: 8,
  });
  assert.deepEqual(plan.names, ['B', 'C', 'D', 'X1', 'X2', 'X3', 'E', 'X4']);
  assert.equal(plan.first, 6);
});

test('nobody to ask is a walk that has finished', async () => {
  assert.deepEqual(await walk({ names: [] }).outcome, { stoppedBy: 'finished', asked: [], remaining: [] });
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
  assert.equal(plan.names[0], 'ABC');
  // Everyone is still asked exactly once.
  assert.deepEqual([...plan.names].sort(), ['ABC', 'DEF', 'GHI', 'XYZ']);
});

test('once the selected provider has nothing, the widening asks the rest and not it again', () => {
  const routes = new Map([['ABC', 'cs3ext://ABC/a']]);
  const answers = new Map([['ABC', attempt('no-sources')]]);
  const plan = planSourceDiscovery({
    ranked: ['XYZ', 'ABC', 'DEF'], played: ['XYZ'], routes, answers, selected: 'ABC',
    continuation: 'all', concurrency: 4,
  });
  assert.deepEqual([...plan.names], ['XYZ', 'DEF']);
});

test('with no selected provider the plan is unchanged', () => {
  const routes = new Map([['B', 'cs3ext://B/a']]);
  const input = { ranked: ['A', 'B', 'C'], played: ['C'], routes, answers: new Map(), concurrency: 4 };
  assert.deepEqual(planSourceDiscovery(input).names, planSourceDiscovery({ ...input, selected: undefined }).names);
  assert.equal(planSourceDiscovery(input).names[0], 'B');
});

test('a selected provider outside the eligible list is not added', () => {
  const plan = planSourceDiscovery({
    ranked: ['A', 'B'], played: [], routes: new Map(), answers: new Map(), selected: 'Disabled', concurrency: 4,
  });
  assert.deepEqual([...plan.names].sort(), ['A', 'B']);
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
  assert.deepEqual([...plan.names].slice(0, 3), ['HDMovies4', 'UHDMovies', 'Castle']);
  assert.deepEqual([...plan.names].sort(), ['Castle', 'HDMovies4', 'More', 'Other', 'UHDMovies']);
});
