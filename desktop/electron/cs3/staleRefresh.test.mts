/**
 *   node --experimental-strip-types electron/cs3/staleRefresh.test.mts
 */
import assert from 'node:assert/strict';
import { orderStaleProviders, refreshUntilFirst } from './staleRefresh.ts';

const tests: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('the provider that played last is asked first, the rest keep their order', () => {
  assert.deepEqual(orderStaleProviders(['A', 'B', 'C', 'D'], 'C'), ['C', 'A', 'B', 'D']);
  assert.deepEqual(orderStaleProviders(['A', 'B'], undefined), ['A', 'B']);
  assert.deepEqual(orderStaleProviders(['A', 'B'], 'Z'), ['A', 'B']);
});

test('the provider the title was opened from is refreshed before the one that played last', () => {
  assert.deepEqual(orderStaleProviders(['A', 'B', 'C', 'D'], 'C', 'D'), ['D', 'C', 'A', 'B']);
  assert.deepEqual(orderStaleProviders(['A', 'B', 'C'], undefined, 'B'), ['B', 'A', 'C']);
  assert.deepEqual(orderStaleProviders(['A', 'B'], 'B', 'B'), ['B', 'A']);
});

test('answers true as soon as one provider produces a link, without waiting for the rest', async () => {
  const finished: string[] = [];
  const ask = async (p: string) => {
    await sleep(p === 'fast' ? 5 : 200);
    finished.push(p);
    return p === 'fast';
  };
  const started = Date.now();
  assert.equal(await refreshUntilFirst(['slow1', 'fast', 'slow2'], ask, 3), true);
  assert.ok(Date.now() - started < 150, 'did not wait for the slow providers');
  assert.deepEqual(finished, ['fast']);
});

test('never asks more than the concurrency limit at once', async () => {
  let live = 0;
  let peak = 0;
  const ask = async () => {
    live++;
    peak = Math.max(peak, live);
    await sleep(10);
    live--;
    return false;
  };
  assert.equal(await refreshUntilFirst(['a', 'b', 'c', 'd', 'e', 'f', 'g'], ask, 3), false);
  assert.equal(peak, 3);
});

test('a provider that throws is reported and the others still get their turn', async () => {
  const errors: string[] = [];
  const ask = async (p: string) => {
    if (p === 'broken') throw new Error('boom');
    return p === 'good';
  };
  assert.equal(await refreshUntilFirst(['broken', 'good'], ask, 1, (p) => errors.push(p)), true);
  assert.deepEqual(errors, ['broken']);
});

test('nothing to ask is an immediate no, and all-no is a no', async () => {
  assert.equal(await refreshUntilFirst([], async () => true, 3), false);
  assert.equal(await refreshUntilFirst(['a', 'b'], async () => false, 3), false);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}\n       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
