import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPrefix, probeDeadline } from './probeInput.ts';
import { runTool } from './runTool.ts';

test('an ignored Range cannot make a probe wait for a full transfer', async () => {
  let cancelled = false;
  const response = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(Buffer.from('abc'));
      controller.enqueue(Buffer.from('defgh'));
    },
    cancel() { cancelled = true; },
  }));
  assert.equal((await readPrefix(response, 4)).toString(), 'abcd');
  assert.ok(cancelled);
  assert.equal((await readPrefix(new Response(null), 50)).length, 0);
});

test('a probe deadline also observes withdrawal by the owner', () => {
  const controller = new AbortController();
  const signal = probeDeadline(10000, controller.signal);
  controller.abort();
  assert.ok(signal.aborted);
});

test('cancelling an active probe stops its child before the timeout', { timeout: 5000 }, async () => {
  const controller = new AbortController();
  const work = runTool(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], 10000, controller.signal);
  setTimeout(() => controller.abort(), 100);
  const result = await work;
  assert.equal(result.ok, false);
  assert.equal(result.timedOut, false);
  await assert.rejects(runTool(process.execPath, ['-v'], 10000, controller.signal), { name: 'AbortError' });
});
