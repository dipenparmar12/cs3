import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  answeredProviders,
  describePick,
  getSessionPick,
  pickChoices,
  ranOnPick,
  setSessionPick,
  subscribeSessionPick,
  withSessionPick,
  type OutcomeLike,
} from './sessionSources.ts';

const outcome = (name: string, count: number, state: OutcomeLike['state'] = 'ok', kind: OutcomeLike['kind'] = 'provider'): OutcomeLike =>
  ({ id: name, name, kind, state, count });

test('withSessionPick leaves a search alone when nothing is picked', () => {
  assert.equal(withSessionPick(undefined, null), undefined);
  const options = { refresh: true };
  assert.equal(withSessionPick(options, null), options);
  // An empty pick must never become `providers: []`, which searches nothing.
  assert.equal(withSessionPick(options, []), options);
});

test('withSessionPick adds the pick to an ordinary search', () => {
  assert.deepEqual(withSessionPick(undefined, ['A', 'B']), { providers: ['A', 'B'] });
  const exact = { title: 'Dune', year: 2021 } as never;
  assert.deepEqual(withSessionPick({ exact }, ['A']), { exact, providers: ['A'] });
});

test('withSessionPick keeps a caller’s own providers and continuations', () => {
  const page = { providers: ['Netflix'] };
  assert.equal(withSessionPick(page, ['A']), page);
  // An OTT page with nothing behind it is a search of nothing, not of the pick.
  const none = { providers: [] };
  assert.equal(withSessionPick(none, ['A']), none);
  const extend = { extend: { id: 's1', count: 'all' as const } };
  assert.equal(withSessionPick(extend, ['A']), extend);
});

test('ranOnPick matches the pick whether or not a picked provider went missing', () => {
  const scope = { active: true, providers: ['A'], missingProviders: ['B'], indexers: [] };
  assert.equal(ranOnPick(scope, ['B', 'A']), true);
  assert.equal(ranOnPick(scope, ['A']), false);
  assert.equal(ranOnPick({ ...scope, active: false }, ['A', 'B']), false);
  assert.equal(ranOnPick({ ...scope, indexers: ['rarbg'] }, ['A', 'B']), false);
  assert.equal(ranOnPick(scope, null), false);
  assert.equal(ranOnPick(scope, []), false);
});

test('pickChoices puts what answered first, most results first', () => {
  const choices = pickChoices(
    [outcome('Low', 2), outcome('High', 9), outcome('Empty', 0), outcome('Broken', 0, 'failed'), outcome('Waiting', 0, 'pending')],
    ['Zeta', 'Alpha', 'High', 'Low'],
    new Set(['Zeta'])
  );
  assert.deepEqual(
    choices.map((choice) => choice.name),
    // Answered by count; then picked; then the rest alphabetically.
    ['High', 'Low', 'Zeta', 'Alpha', 'Broken', 'Empty']
  );
  assert.equal(choices[0].count, 9);
  assert.equal(choices.find((choice) => choice.name === 'Broken')?.state, 'failed');
  // Not asked: no count, so the menu does not claim "0 results".
  assert.equal(choices.find((choice) => choice.name === 'Alpha')?.count, undefined);
  assert.equal(choices.find((choice) => choice.name === 'Zeta')?.picked, true);
});

test('pickChoices offers providers only, once each, and copes with nothing', () => {
  assert.deepEqual(pickChoices([], [], new Set()), []);
  const choices = pickChoices(
    [outcome('Cinemeta', 40, 'ok', 'catalogue'), outcome('A', 1)],
    ['A', 'A', '', 'B'],
    new Set()
  );
  assert.deepEqual(choices.map((choice) => choice.name), ['A', 'B']);
});

test('answeredProviders lists providers with rows, most first', () => {
  assert.deepEqual(
    answeredProviders([outcome('A', 1), outcome('B', 5), outcome('C', 0), outcome('D', 3, 'failed'), outcome('Cat', 9, 'ok', 'catalogue')]),
    ['B', 'A']
  );
  assert.deepEqual(answeredProviders([]), []);
});

test('describePick names two and counts the rest', () => {
  assert.equal(describePick([]), 'No sources');
  assert.equal(describePick(['A']), 'A');
  assert.equal(describePick(['A', 'B']), 'A · B');
  assert.equal(describePick(['A', 'B', 'C', 'D']), 'A · B +2');
});

test('the store starts empty, dedupes, notifies, and treats empty as cleared', () => {
  assert.equal(getSessionPick(), null);
  let calls = 0;
  const stop = subscribeSessionPick(() => (calls += 1));
  setSessionPick(['A', 'A', 'B']);
  assert.deepEqual(getSessionPick(), ['A', 'B']);
  setSessionPick([]);
  assert.equal(getSessionPick(), null);
  setSessionPick(['C']);
  setSessionPick(null);
  assert.equal(getSessionPick(), null);
  stop();
  setSessionPick(['D']);
  assert.equal(calls, 4);
  setSessionPick(null);
});
