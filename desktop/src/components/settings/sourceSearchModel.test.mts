import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_MIX, mixOf } from '../../types/api.ts';
import { mixShares, numberChoices, settingsFor, strategyOf, type SearchStrategy, type StrategySettings } from './sourceSearchModel.ts';

const fresh: StrategySettings = { order: 'balanced', limit: 30, scored: false };

test('every choice is still that choice when Settings is opened again', () => {
  for (const strategy of ['balanced', 'reliable', 'shuffle', 'everything', 'configured'] as SearchStrategy[]) {
    assert.equal(strategyOf(settingsFor(strategy, fresh)), strategy);
  }
});

test('a chosen number survives a change of strategy, and leaving Everything has one again', () => {
  assert.equal(settingsFor('shuffle', { ...fresh, limit: 50 }).limit, 50);
  assert.equal(settingsFor('balanced', settingsFor('everything', fresh)).limit, 30);
});

test('what was saved before this screen is shown as it works', () => {
  assert.equal(strategyOf({ order: 'configured', limit: 80, scored: false }), 'configured');
  assert.equal(strategyOf({ order: 'configured', limit: 80, scored: true }), 'reliable');
  assert.equal(strategyOf({ order: 'balanced', limit: 'all', scored: true }), 'everything');
});

test('a mix is read back whole or not at all', () => {
  assert.deepEqual(mixOf(JSON.stringify({ ...DEFAULT_MIX, random: 0 })), { ...DEFAULT_MIX, random: 0 });
  for (const broken of ['', 'x', 'null', '{}', '{"reliable":4}', JSON.stringify({ ...DEFAULT_MIX, fits: -1 }), JSON.stringify({ reliable: 0, random: 0, fits: 0, recent: 0, fresh: 0 })]) {
    assert.deepEqual(mixOf(broken), DEFAULT_MIX, broken);
  }
  assert.deepEqual(mixShares(DEFAULT_MIX), { reliable: 27, random: 27, fits: 20, recent: 13, fresh: 13 });
});

test('a saved number that is not a usual one is offered too', () => {
  assert.deepEqual(numberChoices([15, 30, 50], 80), [15, 30, 50, 80]);
  assert.deepEqual(numberChoices([15, 30, 50], 30), [15, 30, 50]);
});
