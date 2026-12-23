import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { sourceStages, telemetryCounts, telemetryFeatures } from '../../desktop/src/types/telemetry.ts';
import { appsScript } from './apps-script.mjs';
import { validateBatch } from './ga4-relay.mjs';

const code = readFileSync(new URL('./report.gs', import.meta.url), 'utf8');
/** What Google Analytics offers without registration, of what the report uses. */
const builtIn = {
  dimensions: { eventName: (event) => event.name, date: (event) => new Date(event.timestamp_micros / 1000).toISOString().slice(0, 10).replaceAll('-', '') },
  metrics: {
    eventCount: (events) => events.length,
    totalUsers: (events) => new Set(events.map((event) => event.user)).size,
    userEngagementDuration: (events) => events.reduce((total, event) => total + event.params.engagement_time_msec, 0) / 1000,
  },
};

/**
 * Google Analytics, Sheets and Apps Script as far as the report uses them. The
 * events go through the relay's validator first, so the report is read against
 * what really arrives. A field that is not registered is refused, as Google does.
 */
function google(events, { otherRow = false, refuse } = {}) {
  const fields = { customDimensions: [], customMetrics: [] };
  const collection = (key) => ({
    list: () => ({ [key]: fields[key] }),
    create: (entry, parent) => {
      assert.equal(parent, 'properties/42');
      assert.match(entry.displayName, /^[A-Za-z][A-Za-z0-9_ ]{0,81}$/);
      assert.ok(entry.description.length <= 150);
      if (entry.parameterName === refuse) throw new Error('Refused');
      fields[key].push(entry);
    },
  });
  const registered = (key, name) => fields[key].some((entry) => `customEvent:${entry.parameterName}` === name);
  const matches = (event, filter) => {
    if (filter.andGroup) return filter.andGroup.expressions.every((entry) => matches(event, entry));
    if (filter.notExpression) return !matches(event, filter.notExpression);
    const { fieldName, inListFilter, stringFilter } = filter.filter;
    const value = read(event, fieldName);
    return inListFilter ? inListFilter.values.includes(value) : value === stringFilter.value;
  };
  const read = (event, name) => {
    if (builtIn.dimensions[name]) return builtIn.dimensions[name](event);
    if (!registered('customDimensions', name)) throw new Error(`Field ${name} is not a valid dimension.`);
    return String(event.params[name.slice(12)] ?? '(not set)');
  };
  const measure = (group, name) => {
    if (builtIn.metrics[name]) return builtIn.metrics[name](group);
    if (!registered('customMetrics', name)) throw new Error(`Field ${name} is not a valid metric.`);
    return group.reduce((total, event) => total + (event.params[name.slice(12)] ?? 0), 0);
  };
  const runReport = (request, property) => {
    assert.equal(property, 'properties/42');
    assert.ok(request.dimensions.length <= 9 && request.metrics.length <= 10, 'Google allows 9 dimensions and 10 metrics');
    const groups = new Map();
    for (const { name } of request.dimensions) if (!builtIn.dimensions[name]) read({ params: {} }, name);
    for (const event of events.filter((entry) => matches(entry, request.dimensionFilter))) {
      const values = request.dimensions.map(({ name }) => read(event, name));
      const key = JSON.stringify(values);
      if (!groups.has(key)) groups.set(key, { values, events: [] });
      groups.get(key).events.push(event);
    }
    const rows = [...groups.values()].map((group) => ({
      dimensionValues: group.values.map((value) => ({ value })),
      metricValues: request.metrics.map(({ name }) => ({ value: String(measure(group.events, name)) })),
    }));
    return { ...(rows.length ? { rows } : {}), rowCount: rows.length, metadata: otherRow ? { dataLossFromOtherRow: true } : {} };
  };

  const sheets = [];
  const sheet = (name) => {
    const self = {
      name, table: [], getLastRow: () => self.table.length, setName: (value) => { self.name = value; },
      clear: () => { self.table = []; }, setFrozenRows() {},
      getRange: (row, column, height, width) => ({
        setValues: (values) => {
          assert.equal(values.length, height);
          for (const line of values) {
            assert.equal(line.length, width, `${self.name}: ${JSON.stringify(line)}`);
            for (const cell of line) assert.ok(cell !== undefined && !Number.isNaN(cell), `${self.name}: ${JSON.stringify(line)}`);
          }
          self.table = JSON.parse(JSON.stringify(values));
        },
        setFontWeight() {}, setNumberFormat() {},
      }),
    };
    return self;
  };
  sheets.push(sheet('Sheet1'));
  const book = {
    getSheets: () => sheets, getNumSheets: () => sheets.length,
    getSheetByName: (name) => sheets.find((entry) => entry.name === name) ?? null,
    insertSheet: (name) => { sheets.push(sheet(name)); },
  };
  const triggers = [];
  const store = {};
  const chain = { timeBased: () => chain, everyDays: () => chain, atHour: () => chain,
    create: () => { triggers.push({ getHandlerFunction: () => 'refresh' }); } };
  const context = vm.createContext({
    console: { log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (key) => store[key] ?? null, setProperty: (key, value) => { store[key] = value; } }) },
    ScriptApp: { getProjectTriggers: () => [...triggers], deleteTrigger: (trigger) => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger: () => chain },
    SpreadsheetApp: { getActiveSpreadsheet: () => book },
    AnalyticsData: { Properties: { runReport } },
    AnalyticsAdmin: {
      AccountSummaries: { list: ({ pageToken }) => (pageToken
        ? { accountSummaries: [{ propertySummaries: [{ property: 'properties/42' }] }] }
        : { accountSummaries: [{}, { propertySummaries: [{ property: 'properties/7' }] }], nextPageToken: 'next' }) },
      Properties: {
        CustomDimensions: collection('customDimensions'), CustomMetrics: collection('customMetrics'),
        DataStreams: { list: (property) => ({ dataStreams: property === 'properties/42'
          ? [{ webStreamData: { measurementId: 'G-DKBYRHZX4E' } }] : [{ androidAppStreamData: {} }] }) },
      },
    },
  });
  vm.runInContext(code, context);
  return {
    run: (name) => vm.runInContext(`${name}()`, context),
    read: (expression) => vm.runInContext(expression, context),
    fields, triggers,
    /** A tab as objects keyed by its headings. */
    tab: (name) => {
      const [headings = [], ...lines] = book.getSheetByName(name).table;
      return lines.map((line) => Object.fromEntries(line.map((value, at) => [headings[at], value])));
    },
    answer: (question) => {
      const line = book.getSheetByName('Summary').table.find(([first]) => first === question);
      return line?.slice(1);
    },
    names: () => sheets.map((entry) => entry.name),
  };
}

/** What `users` installs sent, as the relay passes it on. */
function sent(users, list) {
  return Array.from({ length: users }, () => {
    const batch = validateBatch({ client_id: randomUUID(), events: list.map(({ name, ...params }) => ({ name, params: {
      app_version: '1.1.0', release_channel: 'stable', platform: 'win32', session_id: 1, timestamp_micros: Date.now() * 1000, ...params,
    } })) });
    assert.equal(batch?.events.length, list.length, 'the relay left an event out');
    return batch.events.map((event) => ({ ...event, user: batch.client_id }));
  }).flat();
}

const source = (extension, stage, worked, nothing_found, failed, more = {}) => ({
  name: 'desktop_source_health', stage, repository: 'good/repo', extension, provider: extension, extension_version: 3,
  attempts: worked + nothing_found + failed, worked, nothing_found, failed,
  failure_reason: failed ? 'timeout' : 'none', response_total_ms: 2000 * (worked + nothing_found + failed), ...more,
});

test('the report asks for every figure the app sends, and lists every feature', () => {
  const { read } = google([]);
  assert.deepEqual(Object.keys(read('metrics')).sort(), Object.keys(telemetryCounts).sort());
  assert.deepEqual([...read('features')].sort(), [...telemetryFeatures].sort());
  assert.deepEqual(Object.keys(read('stages')).sort(), [...sourceStages].sort());
});

test('neither script uses syntax newer than Apps Script is known to run', () => {
  for (const script of [code, appsScript()]) assert.doesNotMatch(script, /\|\|=|\?\?=|&&=|\.replaceAll\(|\.at\(|\d_\d|static \{|^import |^export /m);
});

test('set-up finds the property, registers once and keeps one morning refresh', () => {
  const analytics = google(sent(1, [{ name: 'desktop_launch' }]));
  analytics.run('setUp');
  const count = analytics.fields.customDimensions.length + analytics.fields.customMetrics.length;
  assert.equal(analytics.fields.customDimensions.length, 15);
  assert.equal(analytics.fields.customMetrics.length, 11);
  analytics.run('setUp');
  assert.equal(analytics.fields.customDimensions.length + analytics.fields.customMetrics.length, count);
  assert.equal(analytics.triggers.length, 1);
  assert.equal(analytics.names()[0], 'Summary');
  assert.ok(!analytics.names().includes('Sheet1'));
});

test('a source is judged by its worst stage, and only with enough tries and installs', () => {
  const analytics = google([
    ...sent(5, [source('Steady', 'search', 10, 90, 0), source('Steady', 'links', 20, 0, 0)]),
    // Answers every search, never gives a link.
    ...sent(5, [source('Hollow', 'search', 50, 0, 0), source('Hollow', 'links', 0, 10, 0)]),
    ...sent(5, [source('Broken', 'search', 0, 0, 20)]),
    // One person's bad connection.
    ...sent(1, [source('Lonely', 'search', 0, 0, 500)]),
    ...sent(9, [source('Empty', 'search', 0, 40, 0)]),
    ...sent(5, [source('unlisted', 'search', 0, 0, 50, { repository: 'unlisted' })]),
  ]);
  analytics.run('setUp');
  const row = Object.fromEntries(analytics.tab('Extensions').map((entry) => [entry.Extension, entry]));
  assert.equal(row.Steady.Verdict, 'Reliable');
  assert.equal(row.Steady['Search works'], 1);
  assert.equal(row.Steady['Search, seconds'], 2);
  assert.equal(row.Steady.Installs, 5);
  assert.equal(row.Steady.Tries, 600);
  assert.deepEqual([row.Hollow.Verdict, row.Hollow['Weakest at']], ['Failing', 'Links']);
  assert.deepEqual([row.Broken.Verdict, row.Broken['Main reason']], ['Failing', 'timeout']);
  assert.equal(row.Lonely.Verdict, 'Not enough data');
  assert.equal(row.Empty.Verdict, 'Not enough data');
  assert.equal(row.unlisted.Verdict, 'Many sources');
  assert.deepEqual(analytics.answer('Extensions: failing'), [2, 'Hollow, Broken']);
  assert.deepEqual(analytics.answer('Extensions: reliable'), [1, 'Steady']);
});

test('a repository whose list does not load is failing, and is not shown as an extension', () => {
  const analytics = google(sent(8, [source('none', 'index', 0, 1, 4)]));
  analytics.run('setUp');
  assert.deepEqual(analytics.tab('Repositories').map((row) => [row.Repository, row.Verdict, row['Weakest at']]), [['good/repo', 'Failing', 'List loads']]);
  assert.deepEqual(analytics.tab('Extensions'), []);
});

test('searches, playback, screens, features and days', () => {
  const analytics = google(sent(4, [
    { name: 'desktop_first_launch' }, { name: 'desktop_launch' },
    { name: 'desktop_screen_view', screen_name: 'home' },
    { name: 'desktop_screen_engagement', screen_name: 'home', engagement_time_msec: 450_000 },
    { name: 'desktop_operation_started', operation_type: 'update_check' },
    { name: 'desktop_operation_completed', operation_type: 'update_check', duration_ms: 100 },
    { name: 'desktop_feature_used', feature: 'thumbs', uses: 3 },
    { name: 'desktop_search_result', outcome: 'found', duration_ms: 1000, sources_asked: 10, sources_failed: 1 },
    { name: 'desktop_search_result', outcome: 'nothing', duration_ms: 3000, sources_asked: 10, sources_failed: 3 },
    { name: 'desktop_playback_result', outcome: 'played', link_type: 'hls', kept: 'over_5_min', startup_ms: 2500, sources_tried: 1 },
    { name: 'desktop_playback_result', outcome: 'played', link_type: 'hls', kept: 'under_1_min', startup_ms: 3500, sources_tried: 2 },
    { name: 'desktop_playback_result', outcome: 'failed', link_type: 'torrent', sources_tried: 6 },
    { name: 'desktop_playback_result', outcome: 'left', link_type: 'other', sources_tried: 3 },
  ]));
  analytics.run('setUp');
  const [searches] = analytics.tab('Searches');
  assert.deepEqual([searches.Searches, searches['Found something'], searches['Average seconds'], searches['Sources that failed']], [8, 0.5, 2, 0.2]);
  const [plays, hls] = analytics.tab('Playback');
  assert.deepEqual([plays.Times, plays.Played, plays.Failed, plays['Left before the picture'], plays['Seconds to picture'],
    plays['Sources tried'], plays['Closed within a minute']], [16, 0.5, 0.25, 0.25, 3, 3, 0.5]);
  assert.deepEqual([hls['Split by'], hls.Value, hls.Played], ['Link', 'hls', 1]);
  assert.deepEqual(analytics.tab('Screens'), [{ Screen: 'home', 'Times opened': 4, Installs: 4, 'Hours in use': 0.5 }]);
  assert.deepEqual(analytics.tab('Actions'), [{ Action: 'update_check', Started: 4, Completed: 4, Failed: 0, Cancelled: 0, Installs: 4 }]);
  const features = analytics.tab('Features');
  assert.deepEqual(features[0], { Feature: 'thumbs', 'Times used': 12, Installs: 4, 'Share of installs': 1 });
  assert.equal(features.length, telemetryFeatures.length);
  assert.equal(analytics.tab('Daily')[0]['New installs'], 4);
  assert.equal(analytics.tab('Daily')[0]['Hours in use'], 0.5);
  assert.match(analytics.answer('Is data arriving?')[0], /^Yes, last on \d{4}-\d\d-\d\d$/);
  assert.equal(analytics.answer('Does Play play?')[0], '50%');
  assert.equal(analytics.answer('Features nobody used')[0], telemetryFeatures.length - 1);
});

test('with nothing sent, every tab is written and the summary says what to look at', () => {
  const analytics = google([]);
  analytics.run('setUp');
  assert.deepEqual(analytics.answer('Is data arriving?')[0], 'Nothing yet');
  assert.equal(analytics.answer('Do searches find something?')[0], 'no data yet');
});

test('development builds are left out, and lost rows are said', () => {
  const analytics = google(sent(3, [{ name: 'desktop_launch', release_channel: 'development' }]), { otherRow: true });
  analytics.run('setUp');
  assert.deepEqual(analytics.tab('App versions'), []);
  assert.match(analytics.answer('Note')[1], /\(other\)/);
});

test('one field that Google refuses leaves the other tabs readable', () => {
  const analytics = google(sent(2, [{ name: 'desktop_launch' }, { name: 'desktop_screen_view', screen_name: 'home' }]), { refuse: 'screen_name' });
  assert.throws(() => analytics.run('setUp'), /screen_name: Refused/);
  assert.equal(analytics.tab('App versions').length, 1);
  assert.match(analytics.tab('Screens')[0]['Could not be read'], /screen_name/);
  assert.match(analytics.answer('Note')[1], /Screens could not be read/);
});

test('text that looks like a formula is written as text', () => {
  // The stream's id is public, so an event need not come from the app.
  const event = { name: 'desktop_launch', user: 'x', timestamp_micros: Date.now() * 1000,
    params: { app_version: '=IMPORTXML("x")', release_channel: 'stable', platform: 'win32' } };
  const analytics = google([event]);
  analytics.run('setUp');
  assert.equal(analytics.tab('App versions')[0]['App version'], '\'=IMPORTXML("x")');
});
