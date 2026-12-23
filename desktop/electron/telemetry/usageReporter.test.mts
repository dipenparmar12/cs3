import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keptFor, linkType, UsageReporter } from './usageReporter.ts';

function fixture() {
  const sources: any[] = [];
  const results: any[] = [];
  const clock = { now: 1_000_000 };
  const reporter = new UsageReporter({
    telemetry: { source: (attempt) => { sources.push(attempt); }, result: (name, params) => { results.push({ name, ...params }); } },
    name: ({ repositoryId, extensionInternalName, provider, version }) =>
      ({ repository: repositoryId ?? '-', extension: extensionInternalName ?? '-', provider: provider ?? '-', version }),
    excuses: (_, kind) => kind === 'network',
    now: () => clock.now,
  });
  return { reporter, sources, results, clock };
}

test('a provider outcome keeps its category and time', () => {
  const { reporter, sources } = fixture();
  reporter.provider({ provider: 'A', repositoryId: 'r', extensionInternalName: 'E', version: 2 }, 'links', 'failure', { ms: 40, reason: 'blocked' });
  reporter.provider({ provider: 'A' }, 'search', 'empty');
  assert.deepEqual(sources[0], { source: { repository: 'r', extension: 'E', provider: 'A', version: 2 }, stage: 'links', outcome: 'failed', reason: 'blocked', ms: 40 });
  assert.equal(sources[1].outcome, 'nothing');
});

test('a repository is blamed for its own failure and for nothing else', () => {
  const { reporter, sources } = fixture();
  reporter.repository('r', { ms: 5, extensions: 12 });
  reporter.repository('r', { ms: 5, extensions: 0 });
  reporter.repository('r', { ms: 5, extensions: 0, error: 'HTTP 404 Not Found' });
  reporter.repository('r', { ms: 5, extensions: 0, error: 'getaddrinfo ENOTFOUND host' });
  assert.deepEqual(sources.map((entry) => [entry.stage, entry.outcome, entry.reason]),
    [['index', 'worked', undefined], ['index', 'nothing', undefined], ['index', 'failed', 'not-found']]);
});

test('installs and updates count, a full disk does not count against the extension', () => {
  const { reporter, sources } = fixture();
  const target = { internalName: 'E', repositoryUrl: 'r', version: 9, update: false };
  reporter.installed(target, { ok: true, message: 'installed', ms: 10 });
  reporter.installed({ ...target, update: true }, { ok: false, message: 'HTTP 500', ms: 10 });
  reporter.installed(target, { ok: false, message: 'ENOSPC: no space left on device, write', ms: 10 });
  reporter.installed({ internalName: 'E', update: false }, { ok: true, ms: 1 });
  assert.deepEqual(sources.map((entry) => [entry.stage, entry.outcome, entry.source.repository]),
    [['install', 'worked', 'r'], ['update', 'failed', 'r'], ['install', 'worked', 'sideloaded']]);
});

test('a search is counted once, by what its sources gave and not by the catalogues', () => {
  const { reporter, results, clock } = fixture();
  const provider = (state: string, count = 0) => ({ kind: 'provider', state, count });
  reporter.searchEnded({ id: 'never started here', outcomes: [] });
  reporter.searchStarted('1');
  clock.now += 2_300;
  const end = { id: '1', outcomes: [{ kind: 'catalogue', state: 'ok', count: 20 }, provider('ok'), provider('failed'), provider('pending'), provider('unsupported')] };
  reporter.searchEnded(end);
  reporter.searchEnded(end);
  assert.deepEqual(results, [{ name: 'desktop_search_result', outcome: 'nothing', duration_ms: 2300, sources_asked: 2, sources_failed: 1 }]);
  reporter.searchStarted('2');
  reporter.searchEnded({ id: '2', cancelled: true, outcomes: [] });
  reporter.searchStarted('3');
  reporter.searchEnded({ id: '3', cancelled: true, outcomes: [{ kind: 'indexer', state: 'ok', count: 4 }] });
  assert.deepEqual(results.slice(1).map((entry) => entry.outcome), ['stopped', 'found']);
});

test('a playback says how it went and never what it was', () => {
  const { reporter, results, clock } = fixture();
  reporter.playbackEnded({ failed: false, sourcesTried: 0 });
  assert.equal(results.length, 0, 'a list that was only looked at is not a playback');
  const link = { directUrl: 'https://private.example/The.Film.2020.mkv', isM3u8: true };
  reporter.playbackEnded({ openedAt: clock.now - 90_000, playedAt: clock.now - 70_000, failed: false, sourcesTried: 3, link });
  reporter.playbackEnded({ openedAt: clock.now - 90_000, failed: true, sourcesTried: 9 });
  reporter.playbackEnded({ openedAt: clock.now - 9_000, failed: false, sourcesTried: 0, link: { infoHash: 'a' } });
  assert.deepEqual(results, [
    { name: 'desktop_playback_result', outcome: 'played', link_type: 'hls', sources_tried: 3, startup_ms: 20_000, kept: '1_to_5_min' },
    { name: 'desktop_playback_result', outcome: 'failed', link_type: 'other', sources_tried: 9 },
    { name: 'desktop_playback_result', outcome: 'left', link_type: 'torrent', sources_tried: 0 },
  ]);
  assert.doesNotMatch(JSON.stringify(results), /private|Film/);
  assert.deepEqual([linkType({ isDash: true }), linkType({ directUrl: 'x' }), linkType({ magnet: '' })], ['dash', 'file', 'other']);
  assert.deepEqual([keptFor(0), keptFor(60_000), keptFor(300_001)], ['under_1_min', '1_to_5_min', 'over_5_min']);
});
