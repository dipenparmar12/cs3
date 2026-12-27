/**
 * Who waits for a call decides what becomes of it: a viewer's goes first, and
 * one nobody waits for any more is stopped, with the browser page it opened.
 *
 *   node --experimental-strip-types --test electron/cs3/sidecarSupervisor.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeRuntime } from '../testing/mainProcess.mts';
import type { CallScope } from './sidecarSupervisor.ts';

const { SidecarSupervisor } = await import('./sidecarSupervisor.ts');

test('a call nobody waits for is answered at once, and the runtime told to stop it', async () => {
  const supervisor = new SidecarSupervisor();
  const runtime = new FakeRuntime(supervisor);
  const viewer = new AbortController();
  const call = supervisor.call('providerLoadLinks', { provider: 'Site' }, 60_000, { signal: viewer.signal });
  const [{ id }] = runtime.asked;

  viewer.abort();
  assert.equal((await call).errorKind, 'CANCELLED');
  assert.deepEqual(runtime.stopped, [id]);
  runtime.say({ id, ok: false, errorKind: 'CANCELLED' });

  // One that nobody waits for to begin with is never sent.
  const late = await supervisor.call('providerSearch', {}, 60_000, { signal: viewer.signal });
  assert.equal(late.errorKind, 'CANCELLED');
  assert.equal(runtime.asked.length, 1);
});

test('a call that was answered is not stopped when its viewer leaves later', async () => {
  const supervisor = new SidecarSupervisor();
  const runtime = new FakeRuntime(supervisor, () => ({ json: '{}' }));
  const viewer = new AbortController();
  assert.equal((await supervisor.call('providerLoad', {}, 60_000, { signal: viewer.signal })).ok, true);
  viewer.abort();
  assert.deepEqual(runtime.stopped, []);
});

test('what the runtime asks for on the way inherits who waits', async () => {
  const supervisor = new SidecarSupervisor();
  const runtime = new FakeRuntime(supervisor);
  const pages: CallScope[] = [];
  supervisor.setHostCallHandler(async (_method, _params, call) => {
    pages.push(call);
    return { ok: true };
  });
  const viewer = new AbortController();
  const call = supervisor.call('providerLoadLinks', {}, 60_000, { urgent: true, signal: viewer.signal, provider: 'Site' });
  const [{ id, params }] = runtime.asked;
  assert.equal(params.urgent, true);

  runtime.say({ hostCall: 'webview.resolve', hostId: 'h1', params: { forCall: id } });
  // From a runtime that does not say whose it is.
  runtime.say({ hostCall: 'webview.resolve', hostId: 'h2', params: {} });
  assert.deepEqual(pages.map((page) => [page.urgent, page.signal?.aborted, page.provider]), [[true, false, 'Site'], [undefined, undefined, undefined]]);

  viewer.abort();
  await call;
  assert.equal(pages[0].signal?.aborted, true);
});
