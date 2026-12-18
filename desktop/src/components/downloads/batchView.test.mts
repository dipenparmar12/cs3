import { test } from 'node:test';
import assert from 'node:assert/strict';

import { batchLine, batchTrayState, mergeBatch, trayBatches, visibleBatches } from './batchView.ts';
import type { BatchProgress } from '../../../electron/cs3/batchPlan.ts';

function progress(over: Partial<BatchProgress> = {}): BatchProgress {
  return {
    batchId: 'b1',
    title: 'Show',
    parentUrl: 'https://p/show',
    status: 'running',
    createdAt: 1,
    maxResolution: 1080,
    qualityPolicy: 'preferred',
    total: 10,
    resolved: 4,
    pending: 5,
    queued: 3,
    skipped: 1,
    failed: 0,
    cancelledCount: 0,
    resolving: ['S01E05'],
    currentEpisode: 'S01E05',
    finished: false,
    cancelled: false,
    failures: [],
    notes: [],
    ...over,
  };
}

test('mergeBatch replaces a known run in place and puts a new one first', () => {
  const a = progress({ batchId: 'a' });
  const b = progress({ batchId: 'b' });
  const merged = mergeBatch([a, b], progress({ batchId: 'b', resolved: 9 }));
  assert.deepEqual(merged.map((x) => [x.batchId, x.resolved]), [['a', 4], ['b', 9]]);
  assert.deepEqual(mergeBatch([a], b).map((x) => x.batchId), ['b', 'a']);
});

test('visibleBatches puts runs still going first and drops an empty cancelled run', () => {
  const done = progress({ batchId: 'done', finished: true, status: 'finished', createdAt: 9 });
  const going = progress({ batchId: 'going', createdAt: 2 });
  const paused = progress({ batchId: 'paused', status: 'paused', createdAt: 5 });
  const empty = progress({ batchId: 'empty', finished: true, cancelled: true, status: 'cancelled', queued: 0 });
  assert.deepEqual(visibleBatches([done, going, empty, paused]).map((b) => b.batchId), ['paused', 'going', 'done']);
});

test('batchLine says where a run stands and how strict its quality is', () => {
  assert.equal(
    batchLine(progress()),
    'Finding sources, 4 of 10 episodes · now S01E05 · 3 queued · 1 already there · 1080p'
  );
  assert.equal(
    batchLine(progress({ status: 'finished', finished: true, resolving: [], failed: 2, qualityPolicy: 'exact', maxResolution: 2160 })),
    'Done, 10 episodes · 3 queued · 1 already there · 2 not found · exactly 4K'
  );
  assert.equal(batchLine(progress({ status: 'paused', maxResolution: undefined, queued: 0, skipped: 0 })), 'Paused at 4 of 10 episodes · best quality');
});

test('batchLine names the run language and counts episodes that fell back to another one', () => {
  const plain = batchLine(progress());
  assert.doesNotMatch(plain, /English|Hindi|another language/);
  const prefer = batchLine(progress({ language: 'hi', languagePolicy: 'prefer', notes: [{ episode: 'S01E02', key: '1:2', note: 'No Hindi source; took another language.' }] }));
  assert.match(prefer, /1 in another language/);
  assert.match(prefer, /· Hindi$/);
  assert.match(batchLine(progress({ language: 'en', languagePolicy: 'only' })), /· only English$/);
});

test('trayBatches keeps runs still going and runs finished since the window mounted', () => {
  const going = progress({ batchId: 'going' });
  const paused = progress({ batchId: 'paused', status: 'paused' });
  const old = progress({ batchId: 'old', finished: true, status: 'finished', finishedAt: 50 });
  const fresh = progress({ batchId: 'fresh', finished: true, status: 'finished', finishedAt: 150 });
  assert.deepEqual(trayBatches([old, going, fresh, paused], 100).map((b) => b.batchId).sort(), ['fresh', 'going', 'paused']);
  // Nothing to show: an empty list, and only old finished runs.
  assert.deepEqual(trayBatches([], 100), []);
  assert.deepEqual(trayBatches([old], 100), []);
});

test('batchTrayState: one running run names the title and the progress', () => {
  const state = batchTrayState([progress({ title: 'Campus Drivers', resolved: 12, total: 100, createdAt: 7 })]);
  assert.equal(state.summary, 'Campus Drivers · finding sources 12 of 100');
  assert.equal(state.tone, 'busy');
  assert.equal(state.count, 88);
  assert.equal(state.newest, 7);
});

test('batchTrayState: paused runs do not spin, several runs add up', () => {
  const paused = batchTrayState([progress({ title: 'A', status: 'paused', resolved: 3, total: 10 })]);
  assert.equal(paused.summary, 'A · paused at 3 of 10');
  assert.equal(paused.tone, 'paused');
  const two = batchTrayState([
    progress({ batchId: 'a', resolved: 4, total: 10 }),
    progress({ batchId: 'b', status: 'paused', resolved: 1, total: 5, failed: 2 }),
  ]);
  assert.equal(two.summary, '2 bulk downloads · 5 of 15 episodes · 2 not found');
  assert.equal(two.tone, 'busy');
  assert.equal(two.count, 10);
});

test('batchTrayState: finished runs say what was queued, failures turn it red', () => {
  const ok = batchTrayState([progress({ title: 'A', finished: true, status: 'finished', queued: 9, resolved: 10, total: 10 })]);
  assert.equal(ok.summary, 'A · 9 episodes queued');
  assert.equal(ok.tone, 'done');
  assert.equal(ok.count, 1);
  const bad = batchTrayState([progress({ title: 'A', finished: true, status: 'finished', queued: 1, failed: 3 })]);
  assert.equal(bad.summary, 'A · 1 episode queued · 3 not found');
  assert.equal(bad.tone, 'failed');
});
