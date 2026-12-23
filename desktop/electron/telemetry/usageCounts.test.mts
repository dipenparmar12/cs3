import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maxSourceRows, UsageCounts } from './usageCounts.ts';

const source = (provider: string, version = 3) => ({ repository: 'owner/repo', extension: 'Ext', provider, version });

test('nothing counted gives nothing to send', () => {
  const counts = new UsageCounts();
  assert.equal(counts.empty, true);
  assert.deepEqual(counts.take(), []);
});

test('attempts add up per source, stage and version, with the most frequent reason', () => {
  const counts = new UsageCounts();
  const add = (outcome: 'worked' | 'nothing' | 'failed', reason?: string, version?: number) =>
    counts.addSource({ source: source('A', version), stage: 'search', outcome, reason, ms: 100.4 });
  add('worked'); add('nothing'); add('failed', 'timeout'); add('failed', 'blocked'); add('failed', 'blocked');
  add('failed', 'something nobody has listed', 4);
  const [first, second] = counts.take();
  assert.deepEqual(first, { name: 'desktop_source_health', params: {
    stage: 'search', repository: 'owner/repo', extension: 'Ext', provider: 'A', extension_version: 3,
    attempts: 5, worked: 1, nothing_found: 1, failed: 3, failure_reason: 'blocked', response_total_ms: 500,
  } });
  assert.equal(second.params.extension_version, 4);
  assert.equal(second.params.failure_reason, 'other');
  assert.equal(counts.empty, true);
});

test('what tells most goes first and what does not fit waits', () => {
  const counts = new UsageCounts();
  for (let i = 0; i < 5; i++) counts.addSource({ source: source(`S${i}`), stage: 'search', outcome: 'nothing' });
  counts.addSource({ source: source('S9'), stage: 'search', outcome: 'failed', reason: 'timeout' });
  counts.addSource({ source: source('P'), stage: 'playback', outcome: 'worked' });
  counts.addFeature('save_title');
  counts.addFeature('save_title');
  const first = counts.take(2);
  assert.deepEqual(first.map(({ params }) => params.feature ?? params.provider), ['save_title', 'P', 'S9']);
  assert.equal(first[0].params.uses, 2);
  assert.equal(counts.take().length, 5);
});

test('a source with no name carries no version, and the table has a size', () => {
  const counts = new UsageCounts();
  counts.addSource({ source: { repository: 'unlisted', extension: 'unlisted', provider: 'unlisted', version: 12 }, stage: 'links', outcome: 'worked' });
  assert.equal('extension_version' in counts.take()[0].params, false);
  counts.addSource({ source: source('kept'), stage: 'search', outcome: 'failed' });
  counts.addSource({ source: source('kept'), stage: 'search', outcome: 'failed' });
  for (let i = 0; i <= maxSourceRows; i++) counts.addSource({ source: source(`n${i}`), stage: 'search', outcome: 'worked' });
  const all = counts.take(maxSourceRows * 2);
  assert.equal(all.length, maxSourceRows);
  assert.ok(all.some(({ params }) => params.provider === 'kept'));
});
