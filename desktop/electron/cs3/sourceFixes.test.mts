/**
 *   node --experimental-strip-types --test electron/cs3/sourceFixes.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SourceFixes, type SourceFixState } from './sourceFixes.ts';
import type { RecoveryPlan } from './providerRecovery.ts';

/** `D:Ext` is a download from extension Ext, `S:Ext` a switch. */
function setUp(concurrency = 2) {
  const started: string[] = [];
  const ends = new Map<string, (error?: string) => void>();
  const pushed: SourceFixState[] = [];
  const fixes = new SourceFixes({
    plan: (names) =>
      names.map((provider): RecoveryPlan => ({
        provider,
        steps: [{ kind: provider.startsWith('D') ? 'install-extension' : 'enable-extension', target: provider, label: provider, ...(provider.startsWith('D') ? { costly: true } : {}) }],
        extension: { internalName: provider.split(':')[1], name: provider },
      })),
    recover: (provider) => {
      started.push(provider);
      return new Promise((resolve) => ends.set(provider, (error) => resolve({ ok: !error, provider, done: [], ...(error ? { error } : {}) })));
    },
    concurrency: () => concurrency,
    notify: (state) => pushed.push(state),
  });
  const end = async (provider: string, error?: string) => {
    ends.get(provider)!(error);
    await new Promise((resolve) => setImmediate(resolve));
  };
  return { fixes, started, end, pushed };
}

test('it returns at once, switches first, and never works on one extension twice at a time', async () => {
  const { fixes, started, end } = setUp();
  const state = fixes.start(['D:A', 'D:A:second', 'D:B', 'S:C']);
  assert.deepEqual([state.running, state.asked.length], [true, 4]);
  assert.deepEqual(started, ['S:C', 'D:A']);
  await end('S:C');
  assert.deepEqual(started.slice(2), ['D:B'], 'the second source of A waits for A');
  await end('D:A');
  assert.equal(started[3], 'D:A:second');
  await end('D:B', 'HTTP 404');
  await end('D:A:second');
  const done = fixes.snapshot();
  assert.deepEqual([done.running, done.now, done.fixed.length, done.failed], [false, [], 3, [{ provider: 'D:B', error: 'HTTP 404' }]]);
});

test('more can be added while it runs, and what failed tried again without counting twice', async () => {
  const { fixes, end, pushed } = setUp(1);
  fixes.start(['S:A']);
  assert.equal(fixes.start(['S:A', 'S:B']).asked.length, 2, 'A is in it already');
  await end('S:A', 'no');
  assert.equal(fixes.start(['S:A']).asked.length, 2);
  await end('S:B');
  await end('S:A');
  assert.deepEqual([fixes.snapshot().fixed, fixes.snapshot().failed], [['S:B', 'S:A'], []]);
  assert.equal(pushed.at(-1)!.running, false);
  assert.equal(fixes.start(['S:Z']).asked.length, 1, 'a new run starts from nothing');
});

test('Stop leaves the rest as they were; what has started finishes', async () => {
  const { fixes, started, end } = setUp(1);
  fixes.start(['S:A', 'S:B', 'S:C']);
  const state = fixes.stop();
  assert.deepEqual([state.running, state.stopped], [true, ['S:B', 'S:C']]);
  await end('S:A');
  assert.deepEqual([fixes.snapshot().running, started], [false, ['S:A']]);
  assert.equal(fixes.dismiss().asked.length, 0);
});

test('nothing to do starts nothing', () => {
  const { fixes, pushed } = setUp();
  assert.equal(fixes.start([]).running, false);
  assert.equal(pushed.length, 0);
});
