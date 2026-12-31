/**
 *   node --experimental-strip-types src/components/player/pendingStart.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PendingStart } from './pendingStart.ts';

test('the press the viewer waits for goes ahead', () => {
  const pending = new PendingStart();
  const start = pending.begin();
  assert.equal(pending.wants(start), true);
  assert.equal(pending.replaced(start), false);
});

test('a player closed while it was getting ready stays closed', () => {
  const pending = new PendingStart();
  const start = pending.begin();
  pending.clear();
  assert.equal(pending.wants(start), false);
  // Nobody else has the screen, so this one still clears it.
  assert.equal(pending.replaced(start), false);
});

test('of two presses the later one plays, and keeps its own screen', () => {
  const pending = new PendingStart();
  const first = pending.begin();
  const second = pending.begin();
  assert.equal(pending.wants(first), false);
  assert.equal(pending.replaced(first), true);
  assert.equal(pending.wants(second), true);
});
