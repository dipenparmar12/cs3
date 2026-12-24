import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DrmRuntime } from './drmRuntime.ts';

test('stock Electron without ECS components resolves cleanly as unsupported', async () => {
  const runtime = new DrmRuntime(() => null);
  assert.equal(await runtime.ensureReady(), false);
  assert.deepEqual(runtime.status(), {
    ecsSupported: false,
    ready: false,
    version: null,
    error: null,
  });
});

test('ECS components.whenReady initializes once, records CDM version, and retries after transient offline failure', async () => {
  let attempts = 0;
  let installedVersion = '0.0.0.0';
  const runtime = new DrmRuntime(() => ({
    whenReady: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('net::ERR_INTERNET_DISCONNECTED');
      installedVersion = '4.10.2830.0';
    },
    status: () => ({
      oimompecagnajdejgnnjijobebaeigek: { version: installedVersion, status: 'updated' },
    }),
  }));

  // First call fails while offline and records the error without wedging future attempts.
  assert.equal(await runtime.ensureReady(), false);
  assert.match(runtime.status().error ?? '', /ERR_INTERNET_DISCONNECTED/);
  assert.equal(runtime.status().ready, false);

  // Second call succeeds once online and caches readiness.
  assert.equal(await runtime.ensureReady(), true);
  assert.equal(await runtime.ensureReady(), true);
  assert.equal(attempts, 2);
  assert.deepEqual(runtime.status(), {
    ecsSupported: true,
    ready: true,
    version: '4.10.2830.0',
    error: null,
  });
});
