import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Telemetry, telemetryOperation } from './telemetry.ts';
import { Diagnostics, appStack, repeatsPerRun, sentryDist, stackOrigin } from './diagnostics.ts';
import { rendererFailure } from '../../src/utils/rendererFailure.ts';
import type { DesktopEvent } from '../../src/types/telemetry.ts';

function fixture() {
  const data = new Map<string, string>();
  const bodies: string[] = [];
  let hidden = false;
  let status = 204;
  const service = new Telemetry({
    version: '1.0.0', channel: 'stable', platform: 'win32', diagnosticsConfigured: true,
    analyticsUrl: 'https://example.invalid/events', isPrivate: () => hidden,
    store: { getString: key => data.get(key) ?? '', setString: (key, value) => data.set(key, value) },
    request: async (_, options) => {
      bodies.push(String(options?.body));
      return new Response(null, { status });
    },
  });
  return { service, bodies, hide(value: boolean) { hidden = value; service.privacyChanged(); },
    respond(code: number) { status = code; } };
}

test('consent is on by default and an unavailable service stays off', () => {
  const defaults = fixture();
  assert.deepEqual(defaults.service.settings().consent, { errors: true, usage: true, performance: true });
  const unconfigured = new Telemetry({
    version: '1.0.0', channel: 'stable', platform: 'win32', diagnosticsConfigured: false,
    isPrivate: () => false,
    store: { getString: () => '', setString: () => undefined },
  });
  assert.deepEqual(unconfigured.settings().consent, { errors: false, usage: false, performance: false });
});

test('consent is independent and private transitions discard unsent activity', async () => {
  const { service, bodies, hide } = fixture();
  for (const key of ['errors', 'usage', 'performance'] as const) service.updateConsent(key, false);
  service.updateConsent('errors', true);
  assert.equal(service.permits('performance'), false);
  service.screenViewed('settings', true);
  await service.flush();
  assert.equal(bodies.length, 0);
  service.updateConsent('usage', true);
  service.screenViewed('home', true);
  hide(true);
  assert.equal(service.permits('errors'), false);
  service.screenViewed('library', true);
  hide(false);
  await service.flush();
  assert.equal(bodies.length, 0);
  service.screenViewed('downloads', true);
  service.updateConsent('usage', false);
  await service.flush();
  assert.equal(bodies.length, 0);
});

test('only active intervals and registry fields reach the relay, reset rotates identity', async () => {
  const { service, bodies } = fixture();
  const now = Date.now();
  service.updateConsent('usage', true);
  service.screenViewed('https://private.invalid/?token=123', true);
  service.screenViewed('settings', true, now);
  service.activity(true, now + 1000);
  service.activity(false, now + 2000);
  service.activity(true, now + 20_000);
  await service.flush();
  const input = JSON.parse(bodies[0]);
  assert.doesNotMatch(bodies[0], /private|token/);
  assert.deepEqual(
    input.events
      .filter((event: DesktopEvent) => event.name === 'desktop_screen_engagement')
      .map((event: DesktopEvent) => event.params.engagement_time_msec),
    [1000],
  );
  assert.ok(input.events.every((event: DesktopEvent) => (event.params.engagement_time_msec ?? 0) >= 1));
  service.resetIdentity();
  service.screenViewed('home', true);
  await service.flush();
  assert.notEqual(JSON.parse(bodies[1]).client_id, input.client_id);
});

test('quota failures back off, retries preserve timestamps and shutdown discards pending work', async () => {
  const { service, bodies, respond } = fixture();
  service.updateConsent('usage', true);
  respond(429);
  for (let i = 0; i < 200; i++) service.operation('desktop_operation_started', 'search_request');
  await service.flush();
  assert.equal(JSON.parse(bodies[0]).events.length, 20);
  await service.flush();
  assert.equal(bodies.length, 1);
  respond(204);
  await service.flush(Date.now() + 60_000);
  assert.equal(bodies[1], bodies[0]);
  service.close();
  await service.flush();
  assert.equal(bodies.length, 2);
});

test('stacks drop messages, URLs and local roots while preserving spaced install paths and async frames', () => {
  assert.equal(telemetryOperation('arbitrary'), undefined);
  assert.deepEqual(appStack(undefined), []);
  assert.deepEqual(appStack('Error: secret\n    at file:///Users/name/dist-electron/main.js:10:12\n    at https://example.com/secret:1:2'),
    [{ filename: 'app:///dist-electron/main.js', lineno: 10, colno: 12, in_app: true }]);

  const prodStack = [
    'TypeError: sensitive message with C:\\Users\\Alice Smith\\secret',
    '    at async runHandler (file:///C:/Program Files/CloudStream 3 Desktop/resources/app.asar/dist-electron/main.js:42:10)',
    '    at new Loader (C:\\Users\\Alice Smith\\AppData\\Local\\Programs\\CloudStream 3 Desktop\\resources\\app.asar\\dist-electron\\preload.cjs:5:9)',
    '    at bound render (/Applications/CloudStream 3 Desktop.app/Contents/Resources/app.asar/dist/assets/index.es-Ab12.js:12:34)',
    '    at file:///Applications/CloudStream%203%20Desktop.app/Contents/Resources/app.asar/dist/assets/chunk-9.js:7:8',
    '    at https://evil.example/dist-electron/main.js:1:2',
    '    at file:///tmp/dist/assets/..%2Fevil.js:1:2',
  ].join('\n');
  assert.deepEqual(appStack(prodStack), [
    { filename: 'app:///dist/assets/chunk-9.js', lineno: 7, colno: 8, in_app: true },
    { filename: 'app:///dist/assets/index.es-Ab12.js', lineno: 12, colno: 34, in_app: true },
    { filename: 'app:///dist-electron/preload.cjs', lineno: 5, colno: 9, in_app: true },
    { filename: 'app:///dist-electron/main.js', lineno: 42, colno: 10, in_app: true },
  ]);
});

test('diagnostics reports sanitized metadata, logs dependency failures, sends transactions, and flushes cleanly', async () => {
  const { service, hide } = fixture();
  service.updateConsent('errors', false);
  service.updateConsent('performance', false);
  const captured: Record<string, unknown>[] = [];
  let flushedWith: number | undefined;
  let loadCalls = 0;

  const noDsn = new Diagnostics(service, {
    dsn: '', release: 'cs3-desktop@1.0.0', environment: 'production', build: 'abc1234',
    sampleRate: 1, errorSampleRate: 1,
    loadSdk: async () => { loadCalls++; return undefined; },
  });
  service.updateConsent('errors', true);
  assert.equal(await noDsn.report('ipc_rejected', 'ipc'), undefined);
  assert.equal(loadCalls, 0);
  assert.equal(await noDsn.flush(500), true);

  const diag = new Diagnostics(service, {
    dsn: 'https://abc123@o1.ingest.sentry.io/1', release: 'cs3-desktop@1.0.0',
    environment: 'production', build: 'abc1234', sampleRate: 1, errorSampleRate: 1,
    loadSdk: async () => ({
      init: () => undefined,
      createTransport: () => ({ send: async () => ({}), flush: async () => true }),
      captureEvent: (event: Record<string, unknown>) => { captured.push(event); return 'evt-1'; },
      flush: async (ms?: number) => { flushedWith = ms; return true; },
    } as unknown as typeof import('@sentry/electron/main')),
  });

  const id = await diag.report(
    'ipc_rejected', 'ipc',
    'RangeError: secret\n    at async fn (C:\\Program Files\\CloudStream 3 Desktop\\resources\\app.asar\\dist-electron\\main.js:9:4)',
    'error',
    { channel: 'extensions:install', errorName: 'RangeError', errorCode: 'ENOSPC' },
  );
  assert.equal(id, 'evt-1');
  const errEvent = captured[0] as {
    exception: { values: { type: string; value: string; stacktrace?: { frames: unknown[] } }[] };
    tags: Record<string, string>;
  };
  assert.equal(errEvent.exception.values[0].type, 'RangeError');
  assert.equal(errEvent.exception.values[0].value, 'CS3 ipc_rejected (extensions:install)');
  assert.equal(errEvent.tags.ipc_channel, 'extensions:install');
  assert.equal(errEvent.tags.error_code, 'ENOSPC');
  assert.equal(errEvent.exception.values[0].stacktrace?.frames.length, 1);

  // Unsafe tokens (messages/URLs) are dropped, never forwarded.
  await diag.report('ipc_rejected', 'ipc', undefined, 'error', {
    channel: 'https://private.invalid/secret',
    errorName: 'Error: leaked message',
    errorCode: 'not a code',
  });
  const sanitized = captured[1] as {
    exception: { values: { type: string; value: string }[] };
    tags: Record<string, string>;
  };
  assert.equal(sanitized.exception.values[0].type, 'CS3Error');
  assert.equal(sanitized.exception.values[0].value, 'CS3 ipc_rejected');
  assert.equal(sanitized.tags.ipc_channel, undefined);
  assert.equal(sanitized.tags.error_code, undefined);

  // Dependency install exceptions map to runtime_provision_failed.
  diag.log({ t: Date.now(), seq: 1, session: 'test', level: 'error', scope: 'runtime', event: 'dependency_install_exception' });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal((captured[2] as { tags: Record<string, string> }).tags.operation, 'runtime_provision_failed');

  // Performance transactions require performance consent.
  diag.timing('startup.interactive', 420);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(captured.length, 3);
  service.updateConsent('performance', true);
  diag.timing('startup.interactive', 420);
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(captured.length, 4);
  assert.equal(captured[3].type, 'transaction');
  assert.equal(captured[3].transaction, 'startup.interactive');

  // Private mode blocks reporting.
  hide(true);
  assert.equal(await diag.report('startup_failed', 'renderer'), undefined);
  assert.equal(captured.length, 4);

  // Flush forwards timeout to Sentry SDK.
  assert.equal(await diag.flush(750), true);
  assert.equal(flushedWith, 750);
});

test('diagnostics names source maps per platform build and caps a recurring failure per run', async () => {
  const { service } = fixture();
  const captured: unknown[] = [];
  let initOptions: Record<string, unknown> | undefined;
  const diag = new Diagnostics(service, {
    dsn: 'https://abc123@o1.ingest.sentry.io/1', release: 'cs3-desktop@1.0.0',
    environment: 'production', build: 'abc1234', sampleRate: 1, errorSampleRate: 1,
    loadSdk: async () => ({
      init: (options: Record<string, unknown>) => { initOptions = options; },
      createTransport: () => ({ send: async () => ({}), flush: async () => true }),
      captureEvent: (event: unknown) => { captured.push(event); return `evt-${captured.length}`; },
      flush: async () => true,
    } as unknown as typeof import('@sentry/electron/main')),
  });

  // Each platform build uploads its own maps under this dist (release.yml).
  assert.equal(sentryDist('abc1234', 'win32', 'x64'), 'abc1234.win32-x64');
  await diag.report('ipc_rejected', 'ipc');
  assert.equal(initOptions?.dist, sentryDist('abc1234'));
  assert.equal(initOptions?.dist, `abc1234.${process.platform}-${process.arch}`);

  // The per-minute window resets, but one failure is sent at most repeatsPerRun times per run.
  const realNow = Date.now;
  let clock = realNow() + 60_000;
  Date.now = () => clock;
  try {
    for (let minute = 0; minute < 10; minute++) {
      await diag.report('ipc_rejected', 'ipc');
      clock += 61_000;
    }
    assert.equal(captured.length, repeatsPerRun);
    // A different failure is still reported.
    assert.ok(await diag.report('renderer_crash', 'renderer', undefined, 'fatal'));
    assert.equal(captured.length, repeatsPerRun + 1);
  } finally {
    Date.now = realNow;
  }
});

test('renderer failures with no app frame keep a site, a class name and an origin, never a message', async () => {
  const { service } = fixture();
  const captured: Record<string, any>[] = [];
  const diag = new Diagnostics(service, {
    dsn: 'https://abc123@o1.ingest.sentry.io/1', release: 'cs3-desktop@1.0.0',
    environment: 'beta', build: 'abc1234', sampleRate: 1, errorSampleRate: 1,
    loadSdk: async () => ({
      init: () => undefined,
      createTransport: () => ({ send: async () => ({}), flush: async () => true }),
      captureEvent: (event: Record<string, any>) => { captured.push(event); return `evt-${captured.length}`; },
      flush: async () => true,
    } as unknown as typeof import('@sentry/electron/main')),
  });

  // An Error raised by Chromium with no app frame, thrown where the error event points into a bundle.
  const asset = 'file:///C:/Users/Jo Doe/AppData/Local/Programs/cs3/resources/app.asar/dist/assets/index-Ab_1.js';
  const native = Object.assign(new Error('private detail'), { name: 'TypeError', stack: 'TypeError: private detail\n    at Array.forEach (<anonymous>)' });
  const located = rendererFailure(native, { filename: asset, lineno: 12, colno: 34 });
  assert.equal(located.errorName, 'TypeError');
  assert.deepEqual(appStack(located.stack), [{ filename: 'app:///dist/assets/index-Ab_1.js', lineno: 12, colno: 34, in_app: true }]);

  // Without a location the class and origin still tell failures apart.
  const bare = rendererFailure(native);
  assert.equal(stackOrigin(bare.stack), 'native');
  assert.equal(stackOrigin('Error: x'), 'none');
  assert.equal(stackOrigin('Error: x\n    at node:electron/js2c/renderer_init:2:1'), 'node');
  assert.equal(stackOrigin(located.stack), 'app');
  assert.equal(rendererFailure('a string').errorName, 'ThrownString');
  assert.equal(rendererFailure(Object.assign(new Error('x'), { name: 'Jo Doe' })).errorName, 'Error');

  await diag.report('renderer_exception', 'renderer', bare.stack, 'error', { errorName: bare.errorName });
  const range = rendererFailure(Object.assign(new RangeError('y'), { stack: 'RangeError: y' }));
  await diag.report('renderer_exception', 'renderer', range.stack, 'error', { errorName: range.errorName });
  await diag.report('renderer_exception', 'renderer', located.stack, 'error', { errorName: located.errorName });
  assert.equal(captured.length, 3);
  const [first, second, third] = captured;
  assert.equal(first.exception.values[0].type, 'TypeError');
  assert.equal(first.tags.stack_origin, 'native');
  assert.equal(second.exception.values[0].type, 'RangeError');
  assert.equal(second.tags.stack_origin, 'none');
  assert.notDeepEqual(first.fingerprint, second.fingerprint);
  assert.deepEqual(third.exception.values[0].stacktrace.frames.at(-1).filename, 'app:///dist/assets/index-Ab_1.js');
  assert.ok(!JSON.stringify(captured).includes('private detail'));
  assert.ok(!JSON.stringify(captured).includes('Jo Doe'));
});
