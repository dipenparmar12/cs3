import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Telemetry, telemetryOperation } from './telemetry.ts';
import { appStack } from './diagnostics.ts';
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

test('consent is independent and private transitions discard unsent activity', async () => {
  const { service, bodies, hide } = fixture();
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
  assert.deepEqual(input.events.map((event: DesktopEvent) => event.params.engagement_time_msec).filter(Boolean), [1000]);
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

test('stacks drop messages, URLs and local roots', () => {
  assert.equal(telemetryOperation('arbitrary'), undefined);
  assert.deepEqual(appStack(undefined), []);
  assert.deepEqual(appStack('Error: secret\n    at file:///Users/name/dist-electron/main.js:10:12\n    at https://example.com/secret:1:2'),
    [{ filename: 'app:///dist-electron/main.js', lineno: 10, colno: 12, in_app: true }]);
});
