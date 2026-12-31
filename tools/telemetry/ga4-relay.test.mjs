import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { eventFields, maxAnalyticsBatch, relayVersion, telemetryScreens } from '../../desktop/src/types/telemetry.ts';
import { UsageCounts } from '../../desktop/electron/telemetry/usageCounts.ts';
import { appsScript } from './apps-script.mjs';
import { relayNote, relayProblem } from './check-relay.mjs';
import { validateBatch } from './ga4-relay.mjs';

test('strip unregistered fields and reject invalid event names and screens', () => {
  const input = { client_id: randomUUID(), events: [{ name: 'desktop_screen_view', params: {
    app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 1,
    timestamp_micros: Date.now() * 1000, screen_name: 'home', query: 'private',
  } }] };
  const batch = validateBatch(input);
  assert.ok(batch);
  assert.doesNotMatch(JSON.stringify(batch), /private/);
  assert.equal(batch.consent.ad_user_data, 'DENIED');
  assert.equal(batch.events[0].params.engagement_time_msec, 1);

  const explicitEngagement = validateBatch({
    client_id: randomUUID(),
    events: [
      {
        name: 'desktop_launch',
        params: {
          app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 2,
          timestamp_micros: Date.now() * 1000, engagement_time_msec: 1,
        },
      },
      {
        name: 'desktop_screen_engagement',
        params: {
          app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 2,
          timestamp_micros: Date.now() * 1000, screen_name: 'home', engagement_time_msec: 4200,
        },
      },
    ],
  });
  assert.ok(explicitEngagement);
  assert.equal(explicitEngagement.events[0].params.engagement_time_msec, 1);
  assert.equal(explicitEngagement.events[1].params.engagement_time_msec, 4200);

  assert.equal(validateBatch({
    client_id: randomUUID(),
    events: [{
      name: 'desktop_launch',
      params: {
        app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 2,
        timestamp_micros: Date.now() * 1000, engagement_time_msec: 0,
      },
    }],
  }), undefined);

  input.events[0].params.screen_name = 'sensitive';
  assert.equal(validateBatch(input), undefined);
  input.events[0].name = 'arbitrary';
  assert.equal(validateBatch(input), undefined);
  assert.equal(validateBatch({ ...input, events: [] }), undefined);
});

const common = () => ({
  app_version: '1.1.0-beta.20261224.1', release_channel: 'beta', platform: 'win32', session_id: 5,
  timestamp_micros: Date.now() * 1000, engagement_time_msec: 1,
});
const event = (name, params = {}) => ({ name, params: { ...common(), ...params } });
const batchOf = (...events) => ({ client_id: randomUUID(), events });
const health = {
  stage: 'links', repository: 'owner/repo', extension: 'Movies', provider: 'Movies HD', extension_version: 4,
  attempts: 9, worked: 6, nothing_found: 1, failed: 2, failure_reason: 'blocked', response_total_ms: 8_000,
};

/** The script as Google would run it, with Google's services replaced by objects that record. */
function google(properties = { GA4_API_SECRET: 'not-a-secret' }, status = 204) {
  const calls = { sent: [], reads: 0, writes: 0 };
  const cache = new Map();
  const context = vm.createContext({
    ContentService: { createTextOutput: (value) => value },
    PropertiesService: { getScriptProperties: () => ({
      getProperties: () => { calls.reads++; return { ...properties }; },
      getProperty: (key) => { calls.reads++; return properties[key] ?? null; },
      setProperty: (key, value) => { calls.writes++; properties[key] = value; },
    }) },
    Utilities: { base64EncodeWebSafe: String, DigestAlgorithm: { SHA_256: 1 },
      computeDigest: (_, text) => createHash('sha256').update(text).digest('hex') },
    CacheService: { getScriptCache: () => ({ get: (key) => cache.get(key) ?? null, put: (key, value) => cache.set(key, value) }) },
    LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => undefined }) },
    UrlFetchApp: { fetch: (url, options) => {
      calls.sent.push({ url, body: JSON.parse(options.payload) });
      return { getResponseCode: () => status };
    } },
  });
  vm.runInContext(appsScript(), context);
  const post = (body) => {
    const contents = typeof body === 'string' ? body : JSON.stringify(body);
    context.request = { postData: { length: contents.length, contents } };
    return vm.runInContext('doPost(request)', context);
  };
  return { calls, properties, post, about: () => JSON.parse(vm.runInContext('doGet()', context)) };
}

test('an event the relay does not know is left out and the others count', () => {
  const batch = validateBatch(batchOf(
    event('desktop_screen_view', { screen_name: 'home' }),
    event('desktop_screen_view', { screen_name: 'a screen from next year' }),
    event('desktop_event_from_next_year'),
    event('desktop_feature_used', { feature: 'save_title', uses: 3 }),
  ));
  assert.deepEqual(batch.events.map(({ name }) => name), ['desktop_screen_view', 'desktop_feature_used']);
});

test('source counts pass with names and numbers only', () => {
  const clean = (params) => validateBatch(batchOf(event('desktop_source_health', params)))?.events[0].params;
  const { timestamp_micros: _, ...rest } = common();
  assert.deepEqual(clean({ ...health, title: 'The Film', url: 'https://private.example' }), { ...rest, ...health });
  for (const wrong of [
    { provider: 'https://x.example/?user=1' }, { extension: '' }, { repository: 'a'.repeat(81) }, { repository: undefined },
    { stage: 'thinking' }, { failure_reason: 'HTTP 403 for /secret' }, { worked: -1 }, { attempts: 1.5 }, { failed: '2' },
  ]) assert.equal(clean({ ...health, ...wrong }), undefined, JSON.stringify(wrong));
  const hidden = clean({ ...health, repository: 'unlisted' });
  assert.deepEqual([hidden.extension, hidden.provider, hidden.extension_version], ['unlisted', 'unlisted', undefined]);
});

test('results pass with a closed list of words', () => {
  const clean = (name, params) => validateBatch(batchOf(event(name, params)))?.events[0].params;
  assert.equal(clean('desktop_search_result', { outcome: 'found', duration_ms: 900, sources_asked: 12, sources_failed: 2 }).outcome, 'found');
  assert.equal(clean('desktop_search_result', { outcome: 'played', duration_ms: 900, sources_asked: 12, sources_failed: 2 }), undefined);
  assert.equal(clean('desktop_playback_result', { outcome: 'left', link_type: 'hls', sources_tried: 0 }).startup_ms, undefined);
  assert.equal(clean('desktop_playback_result', { outcome: 'played', link_type: 'hls', sources_tried: 1, startup_ms: 3_000, kept: 'over_5_min' }).kept, 'over_5_min');
  assert.equal(clean('desktop_playback_result', { outcome: 'played', link_type: 'hls', sources_tried: 1, kept: '47 min' }), undefined);
});

test('what an older app sends is still accepted, and two-day-old events are', () => {
  const hoursAgo = (hours) => (Date.now() - hours * 3_600_000) * 1000;
  assert.ok(validateBatch(batchOf(event('desktop_operation_completed', { operation_type: 'update_check', duration_ms: 12 }))));
  assert.ok(validateBatch(batchOf(event('desktop_launch', { timestamp_micros: hoursAgo(48) }))));
  assert.equal(validateBatch(batchOf(event('desktop_launch', { timestamp_micros: hoursAgo(73) }))), undefined);
});

test('every event stays inside Google’s limits', () => {
  for (const [name, { counts, optional = [] }] of Object.entries(eventFields)) {
    assert.ok(name.length <= 40);
    for (const field of [...counts, ...optional]) assert.ok(field.length <= 40);
  }
  const counts = new UsageCounts();
  counts.addSource({ source: { repository: 'r'.repeat(80), extension: 'e'.repeat(80), provider: 'p'.repeat(80), version: 1 }, stage: 'search', outcome: 'worked' });
  const [{ name, params }] = counts.take();
  const full = batchOf(...Array.from({ length: maxAnalyticsBatch }, () => event(name, { ...params, distribution_channel: 'github_release' })));
  const batch = validateBatch(full);
  assert.equal(batch.events.length, 25);
  assert.ok(Object.keys(batch.events[0].params).length <= 25);
  assert.ok(Object.values(batch.events[0].params).every((value) => String(value).length <= 100));
  assert.ok(JSON.stringify(full).length < 65_536, 'fits the relay');
  assert.ok(JSON.stringify(batch).length < 130_000, 'fits Google');
  assert.equal(validateBatch(batchOf(...full.events, full.events[0])), undefined);
});

test('the generated script forwards a batch once, with one property read and one write', () => {
  const { calls, post, properties } = google();
  const batch = batchOf(event('desktop_launch'), event('desktop_source_health', health));
  assert.equal(post(batch), 'ok');
  assert.equal(post(batch), 'ok');
  assert.equal(calls.sent.length, 1);
  assert.deepEqual([calls.reads, calls.writes], [1, 1]);
  assert.equal(calls.sent[0].body.events[1].params.extension, 'Movies');
  assert.equal(JSON.parse(properties.budget).batches, 1);
});

test('the generated script knows every screen and refuses what is not usage', () => {
  const { calls, post } = google();
  assert.equal(post(batchOf(...telemetryScreens.map((screen_name) => event('desktop_screen_view', { screen_name })))), 'ok');
  assert.equal(calls.sent[0].body.events.length, telemetryScreens.length);
  assert.equal(post('{"events":[]}'), 'invalid');
  assert.equal(post('not json'), 'retry');
  assert.equal(post(batchOf(event('desktop_launch', { app_version: 'x' }))), 'invalid');
  assert.equal(calls.sent.length, 1);
});

test('the generated script says later when Google fails, the day is full or it is not set up', () => {
  assert.equal(google(undefined, 500).post(batchOf(event('desktop_launch'))), 'retry');
  assert.equal(google({}).post(batchOf(event('desktop_launch'))), 'unavailable');
  const today = Math.floor(Date.now() / 86_400_000);
  const full = google({ GA4_API_SECRET: 'x', budget: JSON.stringify({ day: today, batches: 19_000 }) });
  assert.equal(full.post(batchOf(event('desktop_launch'))), 'retry');
  assert.equal(full.calls.sent.length, 0);
  // A new day, and the first version's budget, which counted events, both start from nothing.
  for (const budget of [{ day: today - 1, batches: 19_000 }, { day: today, count: 15_000 }]) {
    assert.equal(google({ GA4_API_SECRET: 'x', budget: JSON.stringify(budget) }).post(batchOf(event('desktop_launch'))), 'ok');
  }
});

test('the check says what is wrong with a relay and what to do', async () => {
  const address = 'https://script.google.com/macros/s/x/exec';
  const relay = (script) => async (_, init) => new Response(init?.method === 'POST' ? script.post(init.body) : JSON.stringify(script.about()));
  const current = google();
  assert.deepEqual(current.about(), { relay: 'cs3-analytics', version: relayVersion, configured: true });
  assert.equal(await relayProblem(address, relay(current)), null);
  assert.equal(current.calls.sent.length, 0, 'checking records nothing');
  assert.match(await relayProblem(address, relay(google({}))), /GA4_API_SECRET/);
  assert.match(await relayProblem(address, relay(current), relayVersion + 1), /this build needs/);
  assert.match(await relayProblem(address, async () => new Response('<html>Script function not found: doGet</html>')), /first version/);
  assert.match(await relayProblem(address, async () => new Response('<html>Sign in</html>')), /not the relay/);
  assert.match(await relayProblem(address, async () => { throw new TypeError('fetch failed'); }), /did not answer/);
  assert.match(await relayProblem(''), /No relay address/);
  assert.match(await relayProblem(`${address}?x=1`), /plain https/);
});

test('a release run warns about the relay and goes on, whatever is wrong with it', () => {
  const script = fileURLToPath(new URL('./check-relay.mjs', import.meta.url));
  const folder = mkdtempSync(join(tmpdir(), 'cs3-relay-'));
  const summary = join(folder, 'summary.md');
  const run = (...args) => {
    writeFileSync(summary, '');
    const { CS3_ANALYTICS_URL: _, ...env } = process.env;
    const ended = spawnSync(process.execPath, ['--experimental-strip-types', script, ...args],
      { env: { ...env, GITHUB_ACTIONS: 'true', GITHUB_STEP_SUMMARY: summary }, encoding: 'utf8' });
    return { status: ended.status, said: ended.stdout, note: readFileSync(summary, 'utf8') };
  };
  try {
    // None of these reaches the network.
    for (const address of [[], ['not an address'], ['http://relay.example/exec']]) {
      const { status, said, note } = run(...address, '--warn');
      assert.equal(status, 0, address[0]);
      assert.match(said, /^::warning title=Usage analytics::\S/);
      assert.match(note, /to set up[\s\S]*The build goes on[\s\S]*distribution\.md/);
    }
    // By hand it still answers with an exit code, and leaves no note.
    const byHand = run();
    assert.deepEqual([byHand.status, byHand.note], [1, '']);
    assert.match(relayNote(null), /ready/);
    // The release has to ask for the warning, and no job may wait for this one.
    const workflow = readFileSync(fileURLToPath(new URL('../../.github/workflows/release.yml', import.meta.url)), 'utf8');
    assert.match(workflow, /check-relay\.mjs --warn$/m);
    assert.doesNotMatch(workflow, /needs:.*analytics-relay/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
