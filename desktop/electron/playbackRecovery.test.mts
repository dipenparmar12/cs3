/**
 * Source recovery, played through a whole session.
 *
 *   node --experimental-strip-types electron/playbackRecovery.test.mts
 *
 * The scenarios from the source-recovery spec
 * (`docs/roadmap/2026-12-18-source-recovery-handoff.md`), each run against a
 * real `PlaybackSessionManager` and a stub `ContentService` that answers like
 * the real one: a full answer carries live `sources` and the stale rows apart
 * in `stale`; a refresh of one provider (`onlyOrigin`) answers that provider
 * alone.
 *
 * What these pin down:
 *   - a stale row is listed, never started as it is;
 *   - choosing one asks only its provider and starts the same release under
 *     the fresh link;
 *   - a provider that answered replaces its stale rows, and nothing else;
 *   - a final failure comes only after the stale providers were asked.
 */
import assert from 'node:assert/strict';
import { PlaybackSessionManager, type PlaybackSnapshot } from './playbackSession.ts';
import type { ContentService, SourceQuery, SourceResponse } from './contentService.ts';
import type { TorrentResult } from '../src/types/torrent';

const tests: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

/** A provider link. Its hash changes with the link, as `directLinkHash` does. */
const link = (provider: string, title: string, version: string, extra: Partial<TorrentResult> = {}): TorrentResult =>
  ({
    title,
    infoHash: `direct-${provider}-${title}-${version}`,
    directUrl: `https://${provider.toLowerCase()}.example/${encodeURIComponent(title)}?v=${version}`,
    magnet: '',
    seeders: 0,
    indexerId: 'extension',
    indexerName: provider,
    providerName: provider,
    parsed: { resolution: '1080p' },
    score: 50,
    scoreReasons: [],
    ...extra,
  }) as unknown as TorrentResult;

const torrent = (n: number, extra: Partial<TorrentResult> = {}): TorrentResult =>
  ({
    title: `Torrent ${n}`,
    infoHash: `${String(n).padStart(2, '0')}`.repeat(20),
    magnet: `magnet:?xt=urn:btih:${`${String(n).padStart(2, '0')}`.repeat(20)}`,
    seeders: 50,
    indexerId: 'torrentio',
    indexerName: 'Torrentio',
    score: 40,
    scoreReasons: [],
    ...extra,
  }) as unknown as TorrentResult;

interface Scenario {
  /** The full answer: live rows and stale rows. */
  live: TorrentResult[];
  stale: TorrentResult[];
  /** What a refresh of each provider answers. */
  refresh?: Record<string, TorrentResult[]>;
  /** Hashes that start; everything else fails like a dead link. */
  playable: Set<string>;
  /** A start that takes a while, so it fails after the search has finished. */
  slowStart?: boolean;
}

function stubContent(scenario: Scenario) {
  const started: string[][] = [];
  const refreshed: string[] = [];
  const content = {
    peekCachedSources: () => [],
    getSources: async (request: SourceQuery, onProgress?: (p: unknown) => void): Promise<SourceResponse> => {
      if (request.onlyOrigin) {
        refreshed.push(request.onlyOrigin);
        const sources = scenario.refresh?.[request.onlyOrigin] ?? [];
        onProgress?.({ results: sources, settled: 1, totalRelevant: 1, done: true });
        return { sources, filtered: [], indexerOutcomes: [], query: { title: '' }, scopeUsed: 'origin', canWiden: false };
      }
      onProgress?.({ results: scenario.live, settled: 1, totalRelevant: 1, done: true });
      return {
        sources: scenario.live,
        stale: scenario.stale,
        filtered: [],
        indexerOutcomes: [],
        query: { title: '' },
        scopeUsed: 'origin',
        canWiden: false,
      };
    },
    startBestStream: async (candidates: TorrentResult[], _s?: number, _e?: number, opts: { maxAttempts?: number } = {}) => {
      const tried = candidates.slice(0, opts.maxAttempts ?? 4);
      if (scenario.slowStart) await new Promise((resolve) => setTimeout(resolve, 5));
      started.push(tried.map((c) => c.infoHash));
      const winner = tried.find((c) => scenario.playable.has(c.infoHash));
      if (!winner) {
        throw Object.assign(new Error(`Tried ${tried.length} and none started.`), {
          attempts: tried.map((c) => ({ title: c.title, indexerName: c.indexerName, infoHash: c.infoHash, error: 'HTTP 403' })),
        });
      }
      return { handle: { infoHash: winner.infoHash, url: 'http://127.0.0.1/x', files: [] }, source: winner, attempts: [] };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write: () => {}, recordSuccess: () => {}, recordFailure: () => {}, invalidate: () => {} }),
    clearCachedOrigin: () => {},
    confirmPlayback: () => {},
  } as unknown as ContentService;
  return { content, started, refreshed };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
async function until(check: () => boolean, label: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await settle();
  }
  assert.fail(`timed out waiting for: ${label}`);
}

function manager(content: ContentService) {
  let last: PlaybackSnapshot | undefined;
  const phases: string[] = [];
  const m = new PlaybackSessionManager(content);
  m.setNotifier((snapshot: PlaybackSnapshot) => {
    last = snapshot;
    if (phases.at(-1) !== snapshot.phase) phases.push(snapshot.phase);
  });
  return { m, latest: () => last ?? ({} as PlaybackSnapshot), phases };
}

const request = { mediaUrl: 'cs3ext://Hdhub/movie/abc', season: undefined, episode: undefined } as unknown as SourceQuery;

test('stale rows are listed beside the live ones and never auto-started', async () => {
  const live = link('Vega', 'Film 720p', 'a');
  const dead = { ...link('Hdhub', 'Film 1080p', 'old'), lifecycle: 'expired' as const };
  const { content, started } = stubContent({ live: [live], stale: [dead], playable: new Set([live.infoHash]) });
  const { m, latest } = manager(content);
  m.start(request, 'Film', undefined, { persistent: true });
  await until(() => latest().phase === 'playing', 'playing');
  assert.equal(latest().activeInfoHash, live.infoHash);
  assert.deepEqual(latest().staleSources.map((s) => s.infoHash), [dead.infoHash]);
  assert.ok(started.flat().every((hash) => hash !== dead.infoHash), 'the stale link was never handed to a start');
});

test('choosing a stale row refreshes only its provider and starts the same release under the fresh link', async () => {
  const live = link('Vega', 'Film 720p', 'a');
  const dead = { ...link('Hdhub', 'Film 1080p', 'old'), lifecycle: 'expired' as const };
  const fresh = link('Hdhub', 'Film 1080p', 'new');
  const other = link('Hdhub', 'Film 480p', 'new', { parsed: { resolution: '480p' } } as unknown as Partial<TorrentResult>);
  const { content, started, refreshed } = stubContent({
    live: [live],
    stale: [dead],
    refresh: { Hdhub: [other, fresh] },
    playable: new Set([live.infoHash, fresh.infoHash]),
  });
  const { m, latest } = manager(content);
  const { sessionId } = m.startDiscovery(request, 'Film');
  await until(() => latest().searchDone, 'search done');

  const snapshot = await m.selectSource(sessionId, dead.infoHash);
  assert.deepEqual(refreshed, ['Hdhub'], 'one provider asked, nothing else');
  assert.equal(snapshot?.activeInfoHash, fresh.infoHash, 'the same release, freshly linked');
  assert.deepEqual(started.at(-1), [fresh.infoHash], 'only that one, as the viewer’s choice');
  assert.equal(snapshot?.staleSources.length, 0, 'the provider answered, so its stale row is gone');
  assert.ok(snapshot?.sources.some((s) => s.infoHash === live.infoHash), 'the other provider is untouched');
});

test('a stale row its provider no longer offers says so and starts nothing else', async () => {
  const live = link('Vega', 'Film 720p', 'a');
  const dead = { ...link('Hdhub', 'Film 1080p', 'old'), lifecycle: 'failed' as const };
  const { content, started } = stubContent({
    live: [live],
    stale: [dead],
    refresh: { Hdhub: [link('Hdhub', 'Other Film', 'new')] },
    playable: new Set([live.infoHash]),
  });
  const { m, latest } = manager(content);
  const { sessionId } = m.startDiscovery(request, 'Film');
  await until(() => latest().searchDone, 'search done');

  const snapshot = await m.selectSource(sessionId, dead.infoHash);
  assert.equal(started.length, 0, 'a different release is not quietly played');
  assert.match(snapshot?.error ?? '', /Hdhub no longer offers that release/);
});

test('an old torrent row starts as itself when its indexer has nothing newer: a magnet does not expire', async () => {
  const old = { ...torrent(7), lifecycle: 'expired' as const };
  const { content, started } = stubContent({ live: [], stale: [old], playable: new Set([old.infoHash]) });
  const { m, latest } = manager(content);
  const { sessionId } = m.startDiscovery(request, 'Film');
  await until(() => latest().searchDone, 'search done');

  const snapshot = await m.selectSource(sessionId, old.infoHash);
  assert.equal(snapshot?.activeInfoHash, old.infoHash);
  assert.equal(started.at(-1)?.[0], old.infoHash);
  assert.equal(snapshot?.sources.find((s) => s.infoHash === old.infoHash)?.lifecycle, undefined, 'started without its stale tag');
});

for (const slowStart of [false, true]) {
  test(`when every live row fails, the stale providers are asked before the session gives up (${slowStart ? 'start fails after the search' : 'start fails during the search'})`, async () => {
    const live = link('Vega', 'Film 720p', 'a');
    const dead = { ...link('Hdhub', 'Film 1080p', 'old'), lifecycle: 'expired' as const };
    const fresh = link('Hdhub', 'Film 1080p', 'new');
    const { content, refreshed } = stubContent({
      live: [live],
      stale: [dead],
      refresh: { Hdhub: [fresh] },
      playable: new Set([fresh.infoHash]),
      slowStart,
    });
    const { m, latest, phases } = manager(content);
    m.start(request, 'Film', undefined, { persistent: true });
    await until(() => latest().phase === 'playing' || latest().phase === 'error', 'an outcome');
    assert.equal(latest().phase, 'playing', latest().error ?? '');
    assert.equal(latest().activeInfoHash, fresh.infoHash);
    assert.ok(refreshed.includes('Hdhub'));
    assert.ok(!phases.includes('error'), `no failure was shown on the way: ${phases.join(' → ')}`);
  });
}

test('nothing live at all: the stale providers are asked, then the failure names what is left', async () => {
  const dead = { ...link('Hdhub', 'Film 1080p', 'old'), lifecycle: 'expired' as const };
  const { content, refreshed } = stubContent({ live: [], stale: [dead], refresh: { Hdhub: [] }, playable: new Set() });
  const { m, latest } = manager(content);
  m.start(request, 'Film', undefined, { persistent: true });
  await until(() => latest().phase === 'error', 'error');
  assert.deepEqual(refreshed, ['Hdhub'], 'the recovery step ran before the failure');
  assert.match(latest().error ?? '', /1 older source is listed/);
  assert.equal(latest().staleSources.length, 1, 'an empty refresh erases nothing');
});

test('a release found live again is no longer listed as stale', async () => {
  const fresh = link('Hdhub', 'Film 1080p', 'new');
  const dead = { ...link('Hdhub', 'Film 1080p', 'old'), lifecycle: 'expired' as const };
  const { content } = stubContent({ live: [fresh], stale: [dead], playable: new Set() });
  const { m, latest } = manager(content);
  m.startDiscovery(request, 'Film');
  await until(() => latest().searchDone, 'search done');
  assert.equal(latest().staleSources.length, 0);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(error);
  }
}
console.log(`\n${tests.length - failed} passed${failed ? `, ${failed} failed` : ''}`);
if (failed) process.exit(1);
