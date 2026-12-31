import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ContentService, SourceQuery } from '../contentService.ts';
import { SourcePrefetcher, type PrefetchState } from './sourcePrefetcher.ts';

const request = { mediaUrl: 'cs3ext://Studio/film', season: 1, episode: 2 };
const enabled = { getBool: () => true } as never;

test('prefetch publishes only scope-checked counts and never sends raw rows', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states: PrefetchState[] = [];
  let runs = 0;
  const prefetch = new SourcePrefetcher({
    hasFreshSources: () => true,
    peekCachedSources: () => [{ infoHash: 'expired' }, { infoHash: 'disabled' }],
    getSources: async (query: SourceQuery, progress: (p: unknown) => void, options: { browsing: boolean }) => {
      ++runs;
      assert.deepEqual(query, request);
      assert.equal(options.browsing, true);
      const sources = [{ infoHash: 'eligible' }];
      progress({ results: sources, settled: 1, totalRelevant: 1 });
      return { sources, fromCache: true };
    },
  } as unknown as ContentService, enabled);
  prefetch.setNotifier((state) => states.push(state));
  prefetch.schedule(request);
  prefetch.schedule(request);
  assert.equal(states.at(-1)?.status, 'waiting');
  assert.equal(runs, 0);
  t.mock.timers.tick(1500);
  await Promise.resolve();
  assert.equal(runs, 1);
  assert.equal(states.at(-1)?.status, 'ready');
  assert.equal(states.at(-1)?.count, 1);
  assert.equal(states.at(-1)?.fromCache, true);
  assert.ok(states.every((state) => !('sources' in state)));
});

test('the open page is waited for; the next episode is not, yet', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const asked: unknown[] = [];
  const prefetch = new SourcePrefetcher({
    getSources: async (_query: SourceQuery, _progress: unknown, options: { urgent?: boolean; autoWiden?: boolean }) => {
      asked.push([options.urgent, options.autoWiden]);
      return { sources: [] };
    },
  } as unknown as ContentService, enabled);
  prefetch.schedule(request);
  t.mock.timers.tick(1500);
  prefetch.schedule({ ...request, episode: 3, background: true });
  t.mock.timers.tick(1500);
  assert.deepEqual(asked, [[true, true], [false, false]]);
});

test('a cancelled run cannot clear a newer prefetch for the same episode', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const states: PrefetchState[] = [];
  const settle: Array<() => void> = [];
  const signals: AbortSignal[] = [];
  const prefetch = new SourcePrefetcher({
    hasFreshSources: () => false,
    getSources: (_query: SourceQuery, _progress: unknown, options: { signal: AbortSignal }) => {
      signals.push(options.signal);
      return new Promise((resolve) => settle.push(() => resolve({ sources: [] })));
    },
  } as unknown as ContentService, enabled);
  prefetch.setNotifier((state) => states.push(state));
  prefetch.schedule(request);
  prefetch.cancel();
  t.mock.timers.tick(1500);
  assert.equal(settle.length, 0);
  prefetch.schedule(request);
  t.mock.timers.tick(1500);
  prefetch.cancel();
  prefetch.schedule(request);
  t.mock.timers.tick(1500);
  settle[0]();
  await Promise.resolve();
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  assert.equal(states.at(-1)?.status, 'searching');
  settle[1]();
  await Promise.resolve();
  assert.equal(states.at(-1)?.status, 'empty');
});
