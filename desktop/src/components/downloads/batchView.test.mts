import { test } from 'node:test';
import assert from 'node:assert/strict';

import { batchLine, mergeBatch, visibleBatches } from './batchView.ts';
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
