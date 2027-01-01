import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { runAsProfile } from '../profiles/profileContext.ts';
import { ProviderSearchQueue } from './providerSearchQueue.ts';

const context = { adult: false, revision: () => 'v1' };
const answer = (provider: string) => ({ provider, results: [], latencyMs: 0 });

test('one shared budget across callers, including when concurrency is lowered', async () => {
  let limit = 4;
  const queue = new ProviderSearchQueue(() => limit);
  let running = 0;
  let peak = 0;
  let calls = 0;
  const run = async (name: string) => {
    calls++;
    peak = Math.max(peak, ++running);
    await tick();
    running--;
    return answer(name);
  };
  await queue.each('ABC', [], context, run, () => {});
  assert.equal(calls, 0);
  const names = ['A', 'B', 'C', 'D', 'E', 'F'];
  const searches = ['ABC', 'XYZ', '123'].map((q) => queue.each(q, names, context, run, () => {}));
  assert.equal(running, 4);
  limit = 1;
  await Promise.all(searches);
  assert.equal(peak, 4);
  assert.equal(calls, names.length * 3);
  peak = 0;
  await queue.each('ABC', names, context, run, () => {});
  assert.equal(peak, 1);
});

test('joins an identical in-flight search, and one caller can cancel without harming another', async () => {
  const queue = new ProviderSearchQueue(() => 1);
  const cancelled = new AbortController();
  const pending = new AbortController();
  let called = 0;
  let answered = 0;
  const run = async (name: string, signal: AbortSignal) => {
    called++;
    await tick();
    assert.equal(signal.aborted, false);
    return answer(name);
  };
  const first = queue.each('ABC', ['A'], context, run, () => assert.fail(), cancelled.signal);
  const second = queue.each('ABC', ['A'], context, run, () => { answered++; });
  const waiting = queue.each('ABC', ['B'], context, run, () => assert.fail(), pending.signal);
  cancelled.abort();
  pending.abort();
  await Promise.all([first, second, waiting]);
  assert.equal(called, 1);
  assert.equal(answered, 1);
});

test('provider revisions, adult settings and profiles never join', async () => {
  const queue = new ProviderSearchQueue(() => 4);
  let calls = 0;
  const run = async (name: string) => {
    calls++;
    await tick();
    return answer(name);
  };
  const start = (key = context) => queue.each('ABC', ['A'], key, run, () => {});
  await Promise.all([
    start(), start({ ...context, revision: () => 'v2' }), start({ ...context, adult: true }),
    runAsProfile('second', () => start()),
  ]);
  assert.equal(calls, 4);
});

test('waits for link extraction before ending the batch but releases the RPC slot immediately', async () => {
  const queue = new ProviderSearchQueue(() => 1);
  const order: string[] = [];
  const run = async (name: string) => {
    order.push(name);
    return answer(name);
  };
  const first = queue.each('ABC', ['A', 'B'], context, run, async ({ provider }) => {
    await tick();
    order.push(`links:${provider}`);
  });
  await queue.each('XYZ', ['C'], context, run, () => {});
  await first;
  assert.deepEqual(order, ['A', 'C', 'links:A', 'B', 'links:B']);
});

test('the open title is searched for at once, whatever else is being searched for', async () => {
  const queue = new ProviderSearchQueue(() => 2);
  const started: string[] = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  const run = (query: string) => async (name: string) => {
    started.push(`${query}:${name}`);
    if (query === 'other') await held;
    return answer(name);
  };
  const others = queue.each('other', ['A', 'B', 'C'], context, run('other'), () => {});
  await tick();
  await queue.each('mine', ['A', 'B', 'C'], { ...context, urgent: true }, run('mine'), () => {});
  assert.deepEqual(started, ['other:A', 'other:B', 'mine:A', 'mine:B', 'mine:C']);
  release();
  await others;
});

test('an extension updated while it is being searched still gives its answer; one switched off does not', async () => {
  const queue = new ProviderSearchQueue(() => 1);
  let revision = 'v1';
  let on = true;
  const answered: string[] = [];
  const search = (during: () => void) => queue.each('ABC', ['A', 'B'], { adult: false, revision: () => revision, enabled: () => on }, async (name) => {
    await tick();
    during();
    return answer(name);
  }, ({ provider }) => void answered.push(provider));
  await search(() => { revision += '+'; });
  assert.deepEqual(answered, ['A', 'B']);
  await search(() => { on = false; });
  assert.deepEqual(answered, ['A', 'B']);
});
