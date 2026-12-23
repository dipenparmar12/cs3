import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { featureChannels, sendInterval, Telemetry, telemetryFeature, telemetryOperation } from './telemetry.ts';
import { Diagnostics, appStack, repeatsPerRun, sentryDist, stackOrigin } from './diagnostics.ts';
import { rendererFailure } from '../../src/utils/rendererFailure.ts';
import { telemetryFeatures, type DesktopEvent } from '../../src/types/telemetry.ts';

function fixture(data = new Map<string, string>()) {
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
  return { service, bodies, data, events: () => bodies.flatMap((body) => JSON.parse(body).events as DesktopEvent[]), hide(value: boolean) { hidden = value; service.privacyChanged(); },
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

test('a viewer is told once what is shared, and being told changes no switch', () => {
  const data = new Map<string, string>();
  const start = (diagnosticsConfigured = true) => new Telemetry({
    version: '1.1.0', channel: 'stable', platform: 'win32', diagnosticsConfigured,
    analyticsUrl: 'https://relay.example/events', isPrivate: () => false,
    store: { getString: (key) => data.get(key) ?? '', setString: (key, value) => { data.set(key, value); } },
  });
  // 1.0.3 saved nothing unless a switch was touched, so an update from it looks like this.
  const updated = start(false);
  assert.equal(updated.settings().told, false);
  updated.acknowledge();
  assert.equal(updated.settings().told, true);
  const next = start().settings();
  assert.equal(next.told, true);
  assert.deepEqual(next.consent, { errors: true, usage: true, performance: true });

  data.clear();
  start().updateConsent('usage', false);
  assert.deepEqual(start().settings().told, true);
  assert.equal(start().settings().consent.usage, false);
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
  for (let i = 0; i < 40; i++) service.operation('desktop_operation_started', 'search_request');
  await service.flush();
  assert.equal(JSON.parse(bodies[0]).events.length, 25);
  await service.flush();
  assert.equal(bodies.length, 1);
  respond(204);
  await service.flush(Date.now() + 60_000);
  assert.equal(bodies[1], bodies[0]);
  assert.equal(bodies.length, 3, 'the rest goes out in the same send');
  service.operation('desktop_operation_started', 'search_request');
  service.close();
  await service.flush();
  assert.equal(bodies.length, 3);
});

test('after the first send, usage goes out every five minutes as one stretch of active time per screen', async () => {
  const { service, bodies, events } = fixture();
  const start = Date.now();
  service.screenViewed('home', true, start);
  service.activity(true, start + 15_000);
  await service.flush(start + 15_000);
  assert.equal(bodies.length, 1);
  for (let at = 30_000; at <= sendInterval; at += 15_000) {
    service.activity(true, start + at);
    await service.flush(start + at);
  }
  assert.equal(bodies.length, 1, 'nothing more before the interval is over');
  service.activity(true, start + sendInterval + 15_000);
  await service.flush(start + sendInterval + 15_000);
  assert.equal(bodies.length, 2);
  const engaged = events().filter((event) => event.name === 'desktop_screen_engagement');
  assert.deepEqual(engaged.map((event) => event.params.engagement_time_msec), [15_000, sendInterval]);
});

test('switching windows is not another screen view, coming back after half an hour is', async () => {
  const { service, events } = fixture();
  const start = Date.now();
  service.screenViewed('home', true, start);
  for (const at of [5_000, 60_000, 120_000]) {
    service.activity(false, start + at);
    service.activity(true, start + at + 1_000);
  }
  service.activity(false, start + 130_000);
  service.activity(true, start + 40 * 60_000);
  await service.flush(start + 40 * 60_000);
  const views = events().filter((event) => event.name === 'desktop_screen_view');
  assert.equal(views.length, 2);
  assert.notEqual(views[0].params.session_id, views[1].params.session_id);
});

test('counts wait for the second send, then leave as rows', async () => {
  const { service, events } = fixture();
  const start = Date.now();
  const source = { repository: 'owner/repo', extension: 'E', provider: 'P', version: 1 };
  service.screenViewed('search', true, start);
  service.source({ source, stage: 'search', outcome: 'failed', reason: 'timeout', ms: 5 });
  service.feature('save_title');
  await service.flush(start + 15_000);
  assert.equal(events().some((event) => event.name === 'desktop_source_health'), false);
  service.source({ source, stage: 'search', outcome: 'worked', ms: 5 });
  await service.flush(start + 15_000 + sendInterval);
  const health = events().filter((event) => event.name === 'desktop_source_health');
  assert.equal(health.length, 1);
  assert.deepEqual([health[0].params.attempts, health[0].params.worked, health[0].params.failed], [2, 1, 1]);
  assert.equal(events().find((event) => event.name === 'desktop_feature_used')?.params.uses, 1);
});

test('what could not leave before closing is sent once by the next launch, unless sharing was turned off', async () => {
  const first = fixture();
  first.service.screenViewed('home', true);
  first.service.source({ source: { repository: 'r/r', extension: 'E', provider: 'P' }, stage: 'links', outcome: 'failed' });
  first.service.saveUnsent();
  first.service.close();
  assert.match(first.data.get('telemetry_unsent')!, /desktop_source_health/);

  const second = fixture(new Map(first.data));
  assert.equal(second.data.get('telemetry_unsent'), '', 'read once');
  await second.service.flush();
  assert.deepEqual(second.events().map((event) => event.name),
    ['desktop_first_launch', 'desktop_launch', 'desktop_screen_view', 'desktop_source_health']);
  second.service.saveUnsent();
  assert.equal(second.data.get('telemetry_unsent'), '');

  const late = fixture(new Map(first.data));
  await late.service.flush(Date.now() + 49 * 60 * 60 * 1000);
  assert.equal(late.bodies.length, 0, 'older than two days is dropped');

  const off = fixture(new Map([...first.data, ['telemetry_consent', '{"usage":false}']]));
  await off.service.flush();
  assert.equal(off.bodies.length, 0);
  assert.equal(off.data.get('telemetry_unsent'), '');

  const turnedOff = fixture();
  turnedOff.service.screenViewed('home', true);
  turnedOff.service.saveUnsent();
  turnedOff.service.updateConsent('usage', false);
  assert.equal(turnedOff.data.get('telemetry_unsent'), '');
  assert.equal(JSON.stringify([...fixture(new Map([['telemetry_unsent', 'not json']])).data]).includes('not json'), false);
});

test('a batch on its way when the app closes is kept with its times, so the relay can recognise it', async () => {
  const data = new Map<string, string>();
  let answer: (response: Response) => void = () => undefined;
  const bodies: string[] = [];
  const service = new Telemetry({
    version: '1.0.0', channel: 'stable', platform: 'win32', diagnosticsConfigured: true,
    analyticsUrl: 'https://example.invalid/events', isPrivate: () => false,
    store: { getString: (key) => data.get(key) ?? '', setString: (key, value) => data.set(key, value) },
    request: (_, options) => { bodies.push(String(options?.body)); return new Promise((resolve) => { answer = resolve; }); },
  });
  service.screenViewed('home', true);
  void service.flush();
  service.saveUnsent();
  assert.deepEqual(JSON.parse(data.get('telemetry_unsent')!), JSON.parse(bodies[0]).events);
  answer(new Response(null, { status: 204 }));
  await service.flush();
  service.saveUnsent();
  assert.equal(data.get('telemetry_unsent'), '');
});

test('changing between ordinary viewers keeps the launch, going private drops it', async () => {
  const { service, events, hide } = fixture();
  service.screenViewed('home', true);
  service.privacyChanged();
  await service.flush();
  assert.ok(events().some((event) => event.name === 'desktop_launch'));
  service.feature('save_title');
  hide(true);
  hide(false);
  await service.flush(Date.now() + sendInterval * 2);
  assert.equal(events().some((event) => event.name === 'desktop_feature_used'), false);
});

test('a batch the relay refuses is dropped, an answer that says later is not', async () => {
  const answers = ['invalid', 'retry', 'ok'];
  const bodies: string[] = [];
  const data = new Map<string, string>();
  const service = new Telemetry({
    version: '1.0.0', channel: 'stable', platform: 'win32', diagnosticsConfigured: true,
    analyticsUrl: 'https://script.google.com/macros/s/x/exec', isPrivate: () => false,
    store: { getString: (key) => data.get(key) ?? '', setString: (key, value) => data.set(key, value) },
    request: async (_, options) => {
      if (options?.method !== 'POST') return new Response(answers.shift());
      bodies.push(String(options.body));
      return new Response(null, { status: 302, headers: { location: 'https://script.googleusercontent.com/x' } });
    },
  });
  service.screenViewed('home', true);
  let now = Date.now();
  await service.flush(now);
  await service.flush(now += sendInterval);
  assert.equal(bodies.length, 1, 'refused: not sent again');
  service.operation('desktop_operation_started', 'search_request');
  await service.flush(now += sendInterval);
  await service.flush(now += sendInterval);
  assert.equal(bodies.length, 3);
  assert.equal(bodies[2], bodies[1]);
});

test('every feature has a channel, every channel exists, and only a press counts', () => {
  const main = readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  for (const channel of featureChannels.keys()) {
    assert.match(main, new RegExp(`ipcMain\\.handle\\(\\s*'${channel}'`), channel);
  }
  assert.deepEqual(new Set(featureChannels.values()), new Set(telemetryFeatures));
  assert.equal(telemetryFeature('floating:open', {}), 'floating_player');
  assert.equal(telemetryFeature('floating:open', { inBackground: true }), undefined);
  assert.equal(telemetryFeature('privacy:setActive'), undefined, 'using Incognito is nobody’s business');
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
