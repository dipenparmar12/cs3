import { test } from 'node:test';
import assert from 'node:assert/strict';
import { batchPosition, describeLastCheck, describeUpdateButton, type UpdateFacts } from './updateButtonModel.ts';

const NOON = new Date(2026, 11, 23, 12, 0).getTime();
const facts = (patch: Partial<UpdateFacts> = {}): UpdateFacts => ({
  checkedAt: NOON, checking: false, checkError: null, reach: undefined, ready: 0, batch: undefined, failed: 0, justUpdated: 0, ...patch,
});
const run = (total: number, done = 0, failed = 0, cancelled = 0) => ({ total, done, failed, cancelled });

test('each state has its own words and the press that fits them', () => {
  const table: Array<[string, Partial<UpdateFacts>, string, string, string]> = [
    ['never checked', { checkedAt: 0 }, 'unchecked', 'Check for updates', 'check'],
    ['checking', { checking: true }, 'checking', 'Checking…', 'nothing'],
    ['nothing waits', {}, 'current', 'Up to date', 'check'],
    ['one waits', { ready: 1 }, 'ready', 'Update 1', 'update'],
    ['many wait', { ready: 1250 }, 'ready', 'Update 1,250', 'update'],
    ['running', { batch: run(12, 2) }, 'updating', 'Updating 3 of 12', 'open'],
    ['one running', { batch: run(1) }, 'updating', 'Updating…', 'open'],
    ['just done', { batch: run(12, 12), justUpdated: 12 }, 'updated', 'Updated 12', 'open'],
    ['some failed', { batch: run(12, 10, 2), failed: 2 }, 'failed', '2 failed', 'open'],
    ['new ones after a failure', { ready: 10, failed: 2 }, 'ready', 'Update 10 · 2 failed', 'update'],
    ['no connection', { checkError: 'You are offline.' }, 'check-failed', 'Couldn’t check', 'check'],
  ];
  for (const [name, patch, state, label, press] of table) {
    const view = describeUpdateButton(facts(patch));
    assert.deepEqual([view.state, view.label, view.press], [state, label, press], name);
    assert.ok(view.title.length > 0, `${name} has a tooltip`);
  }
});

test('what is going on now is said before what is left over', () => {
  // Old failures, a failed check and updates still waiting: the run in progress wins.
  const busy = { batch: run(5, 1), failed: 3, checkError: 'offline', ready: 9, checking: true };
  assert.equal(describeUpdateButton(facts(busy)).state, 'updating');
  assert.equal(describeUpdateButton(facts({ ...busy, batch: run(5, 5) })).state, 'checking');
  // A failure is never hidden behind "Updated 10".
  assert.equal(describeUpdateButton(facts({ failed: 2, justUpdated: 10 })).state, 'failed');
  // Updates already known can still be installed when the check fails.
  assert.equal(describeUpdateButton(facts({ ready: 4, checkError: 'offline' })).press, 'update');
});

test('the count and the line follow the run, and stopping shortens it', () => {
  assert.deepEqual(batchPosition(run(4)), { at: 1, total: 4, percent: 0 });
  assert.deepEqual(batchPosition(run(4, 1, 1)), { at: 3, total: 4, percent: 50 });
  // The last one stays "4 of 4", never "5 of 4".
  assert.deepEqual(batchPosition(run(4, 4)), { at: 4, total: 4, percent: 100 });
  // Ten stopped while two were running: 2 of 2 are left, not 2 of 12.
  assert.deepEqual(batchPosition(run(12, 1, 0, 10)), { at: 2, total: 2, percent: 50 });
  // Everything stopped before it began.
  assert.deepEqual(batchPosition(run(3, 0, 0, 3)), { at: 0, total: 0, percent: 0 });
  assert.match(describeUpdateButton(facts({ batch: run(12, 3, 2) })).title, /^7 extensions to go\. 2 failed so far\./);
});

test('the last check is told with its day', () => {
  assert.equal(describeLastCheck(undefined), 'Not checked yet');
  assert.match(describeLastCheck(NOON, NOON + 60_000), /^Checked today at /);
  assert.match(describeLastCheck(NOON, NOON + 24 * 3600_000), /^Checked yesterday at /);
  assert.match(describeLastCheck(NOON, NOON + 5 * 24 * 3600_000), /^Checked .*23/);
});

test('a check that got no answer never reads as "up to date"', () => {
  const none = describeUpdateButton(facts({ reach: { repositories: 71, unread: 71 } }));
  assert.deepEqual([none.state, none.press], ['check-failed', 'check']);
  assert.match(none.title, /No repository answered/);

  const some = describeUpdateButton(facts({ reach: { repositories: 71, unread: 3 } }));
  assert.deepEqual([some.state, some.incomplete], ['current', true]);
  assert.match(some.title, /but 3 repositories did not answer/);

  assert.equal(describeUpdateButton(facts({ reach: { repositories: 71, unread: 0 } })).incomplete, undefined);
  // Nothing installed yet, so nothing was asked.
  assert.equal(describeUpdateButton(facts({ reach: { repositories: 0, unread: 0 } })).state, 'current');
});
