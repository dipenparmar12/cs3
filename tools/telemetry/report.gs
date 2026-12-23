/**
 * @OnlyCurrentDoc
 *
 * CloudStream Desktop usage report. Fills this Google Sheet from Google Analytics.
 *
 * Set-up, once (docs/release/distribution.md, "Reading the figures"):
 *   1. In the sheet: Extensions > Apps Script. Paste this file over Code.gs.
 *   2. Services + > Google Analytics Admin API > Add. Again for Google Analytics Data API.
 *   3. Choose setUp above the code and press Run.
 *
 * It reads totals only. It never sees a viewer's title, search or address,
 * because the app does not send them.
 */

/** The web stream the relay writes to. */
const measurementId = 'G-DKBYRHZX4E';
const days = 28;
/** Below either, a source gets no verdict: one bad connection is not a broken extension. */
const minTries = 20;
const minInstalls = 3;

/** Event fields Google Analytics shows only once they are registered. Nothing sent before that day can be split by them. */
const dimensions = {
  app_version: 'App version', release_channel: 'Stable, beta or development', platform: 'Operating system',
  screen_name: 'Screen in the app', operation_type: 'Long-running action', feature: 'Feature used',
  stage: 'What a source was asked to do', repository: 'Extension repository, public ones only',
  extension: 'Extension', provider: 'Provider inside an extension', extension_version: 'Version of the extension',
  failure_reason: 'Main reason for failing', outcome: 'How a search or playback ended',
  link_type: 'Kind of video link', kept: 'How long the player stayed open',
};
const metrics = {
  uses: 'Times a feature was used', attempts: 'Times a source was asked', worked: 'Times a source worked',
  nothing_found: 'Times a source had nothing', failed: 'Times a source failed',
  response_total_ms: 'Time a source took, added up', duration_ms: 'Time a search or action took',
  startup_ms: 'Time from Play to picture', sources_asked: 'Sources asked in a search',
  sources_failed: 'Sources that failed in a search', sources_tried: 'Sources tried in a playback',
};
/** Every feature the app counts, so that one nobody uses shows as 0. A test keeps it equal to the app's list. */
const features = [
  'save_title', 'save_from_player', 'save_search', 'choose_search_sources', 'switch_source_profile',
  'switch_source', 'play_now', 'add_online_subtitle', 'floating_player', 'external_player', 'watch_trailer',
  'thumbs', 'set_library_status', 'download_series', 'open_torrent_file', 'open_magnet', 'add_live_channel',
  'choose_home_catalogue', 'manage_extensions', 'add_repository', 'switch_extension', 'switch_provider',
  'switch_repository', 'pin_or_block_provider', 'export_backup', 'restore_backup',
];
const stages = {
  search: 'Search', detail: 'Title page', links: 'Links', playback: 'Playback', download: 'Download',
  index: 'List loads', install: 'Install', update: 'Update',
};
/** A search with no result is an answer. A title page with no link, or an empty list, leaves the viewer with nothing. */
const nothingIsFailure = ['links', 'index'];
/** The two waits a viewer notices. */
const timed = ['search', 'links'];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('CloudStream').addItem('Refresh now', 'refresh').addToUi();
}

/** Run once by hand: registers the fields, refreshes every morning from now on, and fills the sheet. */
function setUp() {
  const property = findProperty();
  PropertiesService.getScriptProperties().setProperty('GA4_PROPERTY', property);
  const problems = [
    ...register(AnalyticsAdmin.Properties.CustomDimensions, 'customDimensions', property, dimensions,
      () => ({ scope: 'EVENT' })),
    ...register(AnalyticsAdmin.Properties.CustomMetrics, 'customMetrics', property, metrics,
      (name) => ({ scope: 'EVENT', measurementUnit: name.endsWith('_ms') ? 'MILLISECONDS' : 'STANDARD' })),
  ];
  for (const trigger of ScriptApp.getProjectTriggers()) {
    if (trigger.getHandlerFunction() === 'refresh') ScriptApp.deleteTrigger(trigger);
  }
  ScriptApp.newTrigger('refresh').timeBased().everyDays(1).atHour(6).create();
  refresh();
  if (problems.length) throw new Error(`The sheet is set up, but some fields are not registered. ${problems.join(' ')}`);
  console.log('Done. The sheet refreshes every morning. Figures for extensions and features start with the first app build that sends them.');
}

/** The property that owns the relay's stream, so nobody has to copy its number. */
function findProperty() {
  let pageToken;
  do {
    const page = AnalyticsAdmin.AccountSummaries.list(pageToken ? { pageSize: 200, pageToken } : { pageSize: 200 });
    for (const account of page.accountSummaries || []) {
      for (const { property } of account.propertySummaries || []) {
        const streams = AnalyticsAdmin.Properties.DataStreams.list(property).dataStreams || [];
        if (streams.some((stream) => stream.webStreamData && stream.webStreamData.measurementId === measurementId)) return property;
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  throw new Error(`This Google account cannot see the Analytics stream ${measurementId}. Run setUp from the account that owns it.`);
}

/** Registers what is missing and leaves the rest alone. Returns one sentence for each that Google refused. */
function register(collection, key, property, fields, extra) {
  const known = new Set((collection.list(property, { pageSize: 200 })[key] || []).map((entry) => entry.parameterName));
  const problems = [];
  for (const [name, description] of Object.entries(fields)) {
    if (known.has(name)) continue;
    try {
      collection.create({ parameterName: name, displayName: `CS3 ${name.replace(/_/g, ' ')}`, description, ...extra(name) }, property);
    } catch (error) {
      problems.push(`${name}: ${error.message}`);
    }
  }
  return problems;
}

function refresh() {
  const property = PropertiesService.getScriptProperties().getProperty('GA4_PROPERTY');
  if (!property) throw new Error('Run setUp once first.');
  const report = new Report(property);
  const book = SpreadsheetApp.getActiveSpreadsheet();
  const names = ['Summary', ...tabs.map(([name]) => name)];
  if (!book.getSheetByName('Summary') && book.getSheets()[0].getLastRow() === 0) book.getSheets()[0].setName('Summary');
  for (const name of names) if (!book.getSheetByName(name)) book.insertSheet(name, book.getNumSheets());

  const written = {};
  for (const [name, build] of tabs) {
    try {
      const { columns, rows } = build(report);
      written[name] = { columns, rows };
      write(book.getSheetByName(name), columns, rows);
    } catch (error) {
      report.notes.add(`${name} could not be read: ${error.message}`);
      write(book.getSheetByName(name), [['Could not be read']], [[error.message]]);
    }
  }
  write(book.getSheetByName('Summary'), [['Question'], ['Answer'], ['Detail']], summary(report, written));
}

class Report {
  constructor(property) {
    this.property = property;
    this.notes = new Set();
  }

  /**
   * Totals for `events`, split by `by`. Names in the app's own lists are
   * written plainly; Google's are the ones it has built in.
   * Each row is an object: { repository: 'a/b', attempts: 12, totalUsers: 3 }.
   */
  ask(events, by, numbers, since = days) {
    const field = (name) => (name in dimensions || name in metrics ? `customEvent:${name}` : name);
    const answer = AnalyticsData.Properties.runReport({
      dateRanges: [{ startDate: since > 1 ? `${since - 1}daysAgo` : 'today', endDate: 'today' }],
      dimensions: by.map((name) => ({ name: field(name) })),
      metrics: numbers.map((name) => ({ name: field(name) })),
      dimensionFilter: { andGroup: { expressions: [
        { filter: { fieldName: 'eventName', inListFilter: { values: events } } },
        { notExpression: { filter: { fieldName: field('release_channel'), stringFilter: { value: 'development' } } } },
      ] } },
      limit: '100000',
    }, this.property);
    const about = answer.metadata || {};
    if (about.dataLossFromOtherRow) this.notes.add('Google folded rare values into "(other)", so the smallest sources are missing. BigQuery export is the way around it.');
    if (about.subjectToThresholding) this.notes.add('Google hid rows with very few viewers.');
    if (about.samplingMetadatas) this.notes.add('Google estimated some figures from a sample.');
    if (answer.rowCount > 100000) this.notes.add('A table has more than 100,000 rows; the rest is left out.');
    return (answer.rows || []).map((row) => ({
      ...Object.fromEntries(by.map((name, at) => [name, row.dimensionValues[at].value])),
      ...Object.fromEntries(numbers.map((name, at) => [name, Number(row.metricValues[at].value)])),
    }));
  }
}

/** Each tab: its name, and what fills it. Written in this order, after the summary. */
const tabs = [
  ['Extensions', (report) => sourceTable(report, ['repository', 'extension'])],
  ['Repositories', (report) => sourceTable(report, ['repository'])],
  ['Providers', (report) => sourceTable(report, ['repository', 'extension', 'provider'])],
  ['Extension versions', (report) => sourceTable(report, ['repository', 'extension', 'extension_version', 'app_version'])],
  ['Failures', failureTable],
  ['Features', featureTable],
  ['Screens', screenTable],
  ['Actions', actionTable],
  ['Searches', (report) => endingTable(report, 'desktop_search_result', ['app_version', 'platform'], searchFigures)],
  ['Playback', (report) => endingTable(report, 'desktop_playback_result', ['link_type', 'app_version', 'platform'], playbackFigures)],
  ['App versions', versionTable],
  ['Daily', dailyTable],
];

const titles = {
  repository: 'Repository', extension: 'Extension', provider: 'Provider', extension_version: 'Extension version',
  app_version: 'App version', platform: 'System', release_channel: 'Channel', link_type: 'Link',
};

/** The 95% Wilson interval: where the real success rate probably is, given how few tries there were. */
function wilson(worked, tries) {
  if (!tries) return [0, 1];
  const z = 1.96;
  const rate = worked / tries;
  const spread = z * Math.sqrt(rate * (1 - rate) / tries + z * z / (4 * tries * tries));
  const middle = rate + z * z / (2 * tries);
  return [(middle - spread) / (1 + z * z / tries), (middle + spread) / (1 + z * z / tries)];
}

function verdictOf(worked, tries, installs) {
  if (tries < minTries || installs < minInstalls) return 'Not enough data';
  const [low, high] = wilson(worked, tries);
  return high <= 0.5 ? 'Failing' : low >= 0.8 ? 'Reliable' : 'Mixed';
}

const worstFirst = ['Failing', 'Mixed', 'Reliable', 'Not enough data', 'Many sources'];

/**
 * One row per source. Its verdict is that of its worst stage: a source that
 * answers every search and never gives a link that plays does not work.
 */
function sourceTable(report, by) {
  const event = ['desktop_source_health'];
  const key = (row) => JSON.stringify(by.map((name) => row[name]));
  // A repository's own list belongs to no extension.
  const shown = Object.keys(stages).filter((stage) => stage !== 'index' || !by.includes('extension'));
  const sources = new Map(report.ask(event, by, ['totalUsers', 'attempts'])
    .filter((row) => row.extension !== 'none')
    .map((row) => [key(row), { ...row, stages: {}, reasons: {} }]));
  for (const row of report.ask(event, [...by, 'stage'], ['totalUsers', 'attempts', 'worked', 'nothing_found', 'failed', 'response_total_ms'])) {
    const source = sources.get(key(row));
    if (!source) continue;
    const tries = row.worked + row.failed + (nothingIsFailure.includes(row.stage) ? row.nothing_found : 0);
    source.stages[row.stage] = {
      rate: tries ? row.worked / tries : '', verdict: verdictOf(row.worked, tries, row.totalUsers),
      seconds: row.attempts ? row.response_total_ms / row.attempts / 1000 : '',
    };
  }
  for (const row of report.ask(event, [...by, 'failure_reason'], ['failed'])) {
    const source = sources.get(key(row));
    if (source && row.failure_reason !== 'none') source.reasons[row.failure_reason] = row.failed;
  }
  const rows = [...sources.values()].map((source) => {
    const [worst] = Object.entries(source.stages).sort(([, a], [, b]) => worstFirst.indexOf(a.verdict) - worstFirst.indexOf(b.verdict));
    // "unlisted" is every private repository together, so a verdict on it would be about nothing.
    const verdict = source.repository === 'unlisted' ? 'Many sources' : worst ? worst[1].verdict : 'Not enough data';
    const [reason] = Object.entries(source.reasons).sort((a, b) => b[1] - a[1]);
    return [
      ...by.map((name) => source[name]), verdict,
      verdict === 'Failing' || verdict === 'Mixed' ? stages[worst[0]] || worst[0] : '',
      reason && reason[1] ? reason[0] : '', source.totalUsers, source.attempts,
      ...shown.map((stage) => (source.stages[stage] ? source.stages[stage].rate : '')),
      ...timed.map((stage) => (source.stages[stage] ? source.stages[stage].seconds : '')),
    ];
  });
  const at = by.length;
  rows.sort((a, b) => worstFirst.indexOf(a[at]) - worstFirst.indexOf(b[at]) || b[at + 3] - a[at + 3] || b[at + 4] - a[at + 4]);
  return {
    columns: [...by.map((name) => [titles[name]]), ['Verdict'], ['Weakest at'], ['Main reason'], ['Installs', '0'], ['Tries', '0'],
      ...shown.map((stage) => [`${stages[stage]} works`, '0%']), ...timed.map((stage) => [`${stages[stage]}, seconds`, '0.0'])],
    rows,
  };
}

function failureTable(report) {
  const rows = report.ask(['desktop_source_health'], ['repository', 'extension', 'stage', 'failure_reason'], ['failed', 'totalUsers'])
    .filter((row) => row.failed > 0).sort((a, b) => b.failed - a.failed)
    .map((row) => [row.repository, row.extension, stages[row.stage] || row.stage, row.failure_reason, row.failed, row.totalUsers]);
  return { columns: [['Repository'], ['Extension'], ['Where'], ['Main reason'], ['Failures', '0'], ['Installs', '0']], rows };
}

/** The value kept under `key`, put there first when it is new. */
function entry(kept, key, fresh) {
  if (!(key in kept)) kept[key] = fresh;
  return kept[key];
}

function installs(report, since) {
  const [all] = report.ask(['desktop_launch'], [], ['totalUsers'], since);
  return all ? all.totalUsers : 0;
}

function featureTable(report) {
  const used = new Map(report.ask(['desktop_feature_used'], ['feature'], ['uses', 'totalUsers']).map((row) => [row.feature, row]));
  const everyone = installs(report);
  const rows = [...new Set([...features, ...used.keys()])].map((name) => {
    const { uses = 0, totalUsers = 0 } = used.get(name) || {};
    return [name, uses, totalUsers, everyone ? Math.min(1, totalUsers / everyone) : ''];
  }).sort((a, b) => b[2] - a[2] || b[1] - a[1]);
  return { columns: [['Feature'], ['Times used', '0'], ['Installs', '0'], ['Share of installs', '0%']], rows };
}

function screenTable(report) {
  const screens = {};
  for (const row of report.ask(['desktop_screen_view', 'desktop_screen_engagement'], ['screen_name', 'eventName'],
    ['eventCount', 'totalUsers', 'userEngagementDuration'])) {
    const screen = entry(screens, row.screen_name, { views: 0, installs: 0, hours: 0 });
    screen.installs = Math.max(screen.installs, row.totalUsers);
    if (row.eventName === 'desktop_screen_view') screen.views = row.eventCount;
    else screen.hours = row.userEngagementDuration / 3600;
  }
  const rows = Object.entries(screens).map(([name, { views, installs: seen, hours }]) => [name, views, seen, hours])
    .sort((a, b) => b[3] - a[3]);
  return { columns: [['Screen'], ['Times opened', '0'], ['Installs', '0'], ['Hours in use', '0.0']], rows };
}

function actionTable(report) {
  const ends = ['started', 'completed', 'failed', 'cancelled'];
  const actions = {};
  for (const row of report.ask(ends.map((end) => `desktop_operation_${end}`), ['operation_type', 'eventName'], ['eventCount', 'totalUsers'])) {
    const action = entry(actions, row.operation_type, { installs: 0 });
    action[row.eventName.replace('desktop_operation_', '')] = row.eventCount;
    action.installs = Math.max(action.installs, row.totalUsers);
  }
  const rows = Object.entries(actions).map(([name, action]) => [name, ...ends.map((end) => action[end] || 0), action.installs])
    .sort((a, b) => b[1] - a[1]);
  return { columns: [['Action'], ...ends.map((end) => [end[0].toUpperCase() + end.slice(1), '0']), ['Installs', '0']], rows };
}

const searchFigures = {
  split: ['outcome'],
  numbers: ['eventCount', 'duration_ms', 'sources_asked', 'sources_failed'],
  columns: [['Searches', '0'], ['Found something', '0%'], ['Found nothing', '0%'], ['Stopped by the viewer', '0%'],
    ['Average seconds', '0.0'], ['Sources asked', '0.0'], ['Sources that failed', '0%']],
  row: (rows) => {
    const count = countOf(rows);
    const asked = sum(rows, 'sources_asked');
    return [count(), count({ outcome: 'found' }) / count(), count({ outcome: 'nothing' }) / count(), count({ outcome: 'stopped' }) / count(),
      sum(rows, 'duration_ms') / count() / 1000, asked / count(), asked ? sum(rows, 'sources_failed') / asked : ''];
  },
};

const playbackFigures = {
  split: ['outcome', 'kept'],
  numbers: ['eventCount', 'startup_ms', 'sources_tried'],
  columns: [['Times', '0'], ['Played', '0%'], ['Failed', '0%'], ['Left before the picture', '0%'], ['Seconds to picture', '0.0'],
    ['Sources tried', '0.0'], ['Closed within a minute', '0%'], ['Open over 5 minutes', '0%']],
  row: (rows) => {
    const count = countOf(rows);
    const played = count({ outcome: 'played' });
    return [count(), played / count(), count({ outcome: 'failed' }) / count(), count({ outcome: 'left' }) / count(),
      played ? sum(rows, 'startup_ms') / played / 1000 : '', sum(rows, 'sources_tried') / count(),
      played ? count({ kept: 'under_1_min' }) / played : '', played ? count({ kept: 'over_5_min' }) / played : ''];
  },
};

const sum = (rows, name) => rows.reduce((total, row) => total + row[name], 0);
/** Counts the events whose fields have these values; all of them when none are given. */
const countOf = (rows) => (where = {}) =>
  sum(rows.filter((row) => Object.entries(where).every(([name, value]) => row[name] === value)), 'eventCount');

/** How searches or playbacks ended: all together, then split by one thing at a time. */
function endingTable(report, event, splits, { split, numbers, columns, row }) {
  const rows = [];
  const add = (title, value, group) => { if (group.length) rows.push([title, value, ...row(group)]); };
  add('Everything', '', report.ask([event], split, numbers));
  for (const by of splits) {
    const groups = {};
    for (const line of report.ask([event], [by, ...split], numbers)) entry(groups, line[by], []).push(line);
    for (const [value, group] of Object.entries(groups).sort(([, a], [, b]) => sum(b, 'eventCount') - sum(a, 'eventCount'))) {
      add(titles[by], value, group);
    }
  }
  return { columns: [['Split by'], ['Value'], ...columns], rows };
}

function versionTable(report) {
  const rows = report.ask(['desktop_launch'], ['app_version', 'release_channel', 'platform'], ['totalUsers', 'eventCount'])
    .sort((a, b) => b.totalUsers - a.totalUsers)
    .map((row) => [row.app_version, row.release_channel, row.platform, row.totalUsers, row.eventCount]);
  return { columns: [['App version'], ['Channel'], ['System'], ['Installs', '0'], ['Starts', '0']], rows };
}

function dailyTable(report) {
  const starts = report.ask(['desktop_launch', 'desktop_first_launch'], ['date', 'eventName'], ['eventCount', 'totalUsers']);
  const use = report.ask(['desktop_screen_engagement'], ['date'], ['userEngagementDuration']);
  const byDay = {};
  for (const row of starts) {
    const day = entry(byDay, row.date, { installs: 0, starts: 0, first: 0, hours: 0 });
    if (row.eventName === 'desktop_launch') Object.assign(day, { installs: row.totalUsers, starts: row.eventCount });
    else day.first = row.eventCount;
  }
  for (const row of use) entry(byDay, row.date, { installs: 0, starts: 0, first: 0, hours: 0 }).hours = row.userEngagementDuration / 3600;
  const rows = Object.entries(byDay).sort(([a], [b]) => b.localeCompare(a))
    .map(([date, day]) => [date.replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3'), day.installs, day.first, day.starts, day.hours]);
  return { columns: [['Day'], ['Installs that started it', '0'], ['New installs', '0'], ['Starts', '0'], ['Hours in use', '0.0']], rows };
}

/** The first tab: the questions the figures are for, each answered in one line. */
function summary(report, written) {
  const percent = (value) => (value === '' || value === undefined ? 'no data yet' : `${Math.round(value * 100)}%`);
  const rowsOf = (name) => (written[name] ? written[name].rows : []);
  const lines = [['Written', new Date(), `Last ${days} days, today included. Development builds are left out.`]];

  const daily = rowsOf('Daily');
  const latest = daily.find((row) => row[3] > 0);
  const quiet = latest ? Math.floor((Date.now() - Date.parse(latest[0])) / 86400000) : undefined;
  lines.push(['Is data arriving?', latest ? (quiet > 3 ? `Not since ${latest[0]}` : `Yes, last on ${latest[0]}`) : 'Nothing yet',
    latest && quiet <= 3 ? '' : 'Run tools/telemetry/check-relay.mjs, then look at Reports > Realtime in Google Analytics.']);
  try {
    lines.push(['How many installs use it?', `${installs(report)} in ${days} days`, `${installs(report, 7)} in 7 days, ${installs(report, 1)} today`]);
  } catch (error) {
    lines.push(['How many installs use it?', 'Could not be read', error.message]);
  }
  lines.push(['How many are new?', daily.reduce((total, row) => total + row[2], 0), `in ${days} days`]);

  const [searches] = rowsOf('Searches');
  lines.push(['Do searches find something?', percent(searches && searches[3]), searches ? `${searches[2]} searches, ${searches[6].toFixed(1)} seconds on average` : '']);
  const [plays] = rowsOf('Playback');
  lines.push(['Does Play play?', percent(plays && plays[3]), plays
    ? `${plays[2]} times. ${percent(plays[4])} failed, ${percent(plays[5])} left before the picture` : '']);

  for (const name of ['Extensions', 'Repositories']) {
    const { columns = [], rows = [] } = written[name] || {};
    const at = columns.findIndex(([title]) => title === 'Verdict');
    for (const verdict of ['Failing', 'Reliable']) {
      const named = rows.filter((row) => row[at] === verdict);
      lines.push([`${name}: ${verdict.toLowerCase()}`, named.length,
        named.slice(0, 15).map((row) => row[at - 1]).join(', ') + (named.length > 15 ? ', and more on its tab' : '')]);
    }
  }
  const used = rowsOf('Features');
  lines.push(['Most used features', '', used.filter((row) => row[1] > 0).slice(0, 8).map((row) => `${row[0]} (${row[2]})`).join(', ')]);
  lines.push(['Features nobody used', used.filter((row) => row[1] === 0).length, used.filter((row) => row[1] === 0).map((row) => row[0]).join(', ')]);
  lines.push(['How to read a verdict', '', `Reliable: works at least 80% of the time, with 95% confidence. Failing: at most 50%. No verdict below ${minTries} tries or ${minInstalls} installs.`]);
  for (const note of report.notes) lines.push(['Note', '', note]);
  return lines;
}

/** Replaces the whole tab. Text that starts like a formula is written as text: anyone can send an event to a public stream. */
function write(sheet, columns, rows) {
  const safe = (value) => (typeof value === 'string' && /^[=+@-]/.test(value) ? `'${value}` : value);
  sheet.clear();
  sheet.getRange(1, 1, rows.length + 1, columns.length).setValues([columns.map(([title]) => title), ...rows.map((row) => row.map(safe))]);
  sheet.getRange(1, 1, 1, columns.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
  columns.forEach(([, format], at) => {
    if (format && rows.length) sheet.getRange(2, at + 1, rows.length, 1).setNumberFormat(format);
  });
}
