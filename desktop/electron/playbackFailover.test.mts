/**
 * A start that fails walks on; a source the viewer named does not.
 *
 *   bun run test playback-failover
 *   node --experimental-strip-types electron/playbackFailover.test.mts
 *
 * The reported failure: a title found **70 sources**, the app tried one
 * 120-seeder torrent, and stopped — `Tried 1 source and none started. … No
 * peers answered for this torrent — the swarm looks dead.` — with a
 * 3,564-seeder release four rows down that was never asked.
 *
 * `startBestStream` does have a four-candidate walk, but the two paths that
 * reach `beginStream` with `failover: false` hand it a *single* candidate, and
 * its `catch` recovered only when that candidate carried a `directUrl` — the
 * branch written for expired provider links. A torrent with a dead swarm fell
 * through it to `phase = 'error'`. The asymmetry was never a decision about
 * torrents; it is what that branch happened to be written against.
 *
 * The opposite rule is tested beside it, because it *is* a decision and not an
 * oversight: `selectSource` tries exactly what the viewer picked and stops.
 * Someone who chose a particular release — for its language, its size, its
 * audio — has not asked for a different one, and quietly playing another
 * answers a question they did not ask. A fix for the first rule that also broke
 * the second would pass every case here except the last one.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PlaybackSessionManager } from './playbackSession.ts';
import type { ContentService, SourceQuery } from './contentService.ts';
import type { TorrentResult } from '../src/types/torrent';

const tests: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

const source = (n: number): TorrentResult =>
  ({
    title: `Release ${n}`,
    infoHash: `hash${n}`,
    magnet: `magnet:?xt=urn:btih:hash${n}`,
    seeders: 100 - n,
    indexerName: 'Torrentio',
  }) as TorrentResult;

/**
 * A `ContentService` that records which sources each pass was offered.
 *
 * Only the members `beginStream` actually reaches are implemented; the cast is
 * deliberate rather than a shortcut, so the test states its own surface instead
 * of pretending to build the whole service.
 */
function stubContent(playable: Set<string>) {
  const offered: string[][] = [];

  const content = {
    peekCachedSources: () => [],
    startBestStream: async (
      candidates: TorrentResult[],
      _season?: number,
      _episode?: number,
      opts: { maxAttempts?: number } = {}
    ) => {
      const tried = candidates.slice(0, opts.maxAttempts ?? 4);
      offered.push(tried.map((c) => c.infoHash!));
      const winner = tried.find((c) => playable.has(c.infoHash!));
      if (!winner) {
        /**
         * The attempts ride on the error, exactly as `startBestStream` does it.
         *
         * That is the contract the walk depends on: it rules out what was
         * *attempted*, and a stub that threw a bare error would let the caller
         * fall back to retiring one source a pass — passing this file while the
         * real thing crawled.
         */
        throw Object.assign(
          new Error(
            `Tried ${tried.length} source${tried.length === 1 ? '' : 's'} and none started. ` +
              'No peers answered for this torrent — the swarm looks dead.'
          ),
          {
            attempts: tried.map((c) => ({
              title: c.title,
              indexerName: c.indexerName,
              infoHash: c.infoHash,
              error: 'No peers answered for this torrent — the swarm looks dead.',
            })),
          }
        );
      }
      return {
        handle: { infoHash: winner.infoHash!, url: 'http://127.0.0.1/x', files: [] },
        source: winner,
        attempts: [],
      };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({
      write: () => {},
      recordSuccess: () => {},
      recordFailure: () => {},
      invalidate: () => {},
    }),
  } as unknown as ContentService;

  return { content, offered };
}

/** Opens a session and plants a source list on it. */
function sessionWith(manager: PlaybackSessionManager, sources: TorrentResult[]): string {
  const snapshot = manager.start(
    { mediaUrl: 'cs3meta://cinemeta/series/tt9288030?s=4&e=2', season: 4, episode: 2 } as never,
    'Reacher'
  );
  const sessions = (
    manager as unknown as {
      sessions: Map<string, { sources: TorrentResult[]; activeInfoHash?: string }>;
    }
  ).sessions;
  const session = sessions.get(snapshot.sessionId)!;
  session.sources = sources;
  // The skip path retires whatever is playing, so give it one to retire.
  session.activeInfoHash = sources[0]?.infoHash;
  return snapshot.sessionId;
}

// --- the bug ---------------------------------------------------------------

test('a failed start walks on instead of ending the session', async () => {
  const sources = Array.from({ length: 10 }, (_, i) => source(i));
  // Only the ninth works — far past the single candidate a skip step offers.
  const { content, offered } = stubContent(new Set(['hash8']));
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, sources);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');

  assert.ok(offered.length > 1, `expected more than one pass, got ${offered.length}`);
  assert.ok(
    offered.flat().includes('hash8'),
    `the working source was never offered; passes were ${JSON.stringify(offered)}`
  );
  assert.equal(after?.phase, 'playing');
});

test('the walk stays bounded rather than trying all seventy', async () => {
  const sources = Array.from({ length: 70 }, (_, i) => source(i));
  const { content, offered } = stubContent(new Set()); // nothing works
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, sources);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');

  assert.equal(after?.phase, 'error');
  const tried = new Set(offered.flat()).size;
  assert.ok(tried > 1, 'more than one source should have been tried');
  assert.ok(tried <= 12, `the walk must stay bounded; it tried ${tried} of 70`);
});

test('running out says how far it got, not just that one source failed', async () => {
  const sources = Array.from({ length: 70 }, (_, i) => source(i));
  const { content } = stubContent(new Set());
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, sources);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');

  assert.equal(after?.phase, 'error');
  assert.match(
    after!.error!,
    /of 70 sources were tried/,
    `the message should carry the session's own count, got: ${after!.error}`
  );
});

// --- the decision that must survive the fix ---------------------------------

test('a source the viewer picked is the only one tried', async () => {
  const sources = Array.from({ length: 10 }, (_, i) => source(i));
  // The picked one is dead and a later one would work; the walk must not run.
  const { content, offered } = stubContent(new Set(['hash5']));
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, sources);

  const after = await manager.selectSource(id, 'hash0');

  assert.equal(after?.phase, 'error', 'an explicit pick that fails is an error, not a substitute');
  assert.deepEqual(
    offered,
    [['hash0']],
    `only the picked source may be attempted; passes were ${JSON.stringify(offered)}`
  );
});

test('"Play best" starts the first source but walks on when it fails', async () => {
  const sources = Array.from({ length: 6 }, (_, i) => source(i));
  // Only the fourth works (the set holds the sources that start).
  const { content } = stubContent(new Set(['hash3']));
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, sources);

  const after = await manager.selectSource(id, 'hash0', { failover: true });

  assert.equal(after?.phase, 'playing');
  assert.equal(after?.activeInfoHash, 'hash3', 'the walk moved past the dead sources by itself');
});

// --- standard mode: keep trying, then look everywhere -----------------------

/**
 * The stub again, able to answer a widened search.
 *
 * The origin search never settles: the test plants the list it would have
 * produced, and a settled answer would race in and replace it. The widened
 * search answers with `wider` and records that it was asked.
 */
function wideningContent(playable: Set<string>, wider: TorrentResult[]) {
  const { content, offered } = stubContent(playable);
  const scopes: string[] = [];
  Object.assign(content, {
    getSources: (
      request: { scope?: string },
      onProgress?: (progress: { results: TorrentResult[]; settled: number; totalRelevant: number }) => void
    ) => {
      if (request.scope !== 'all') return new Promise(() => {});
      scopes.push('all');
      onProgress?.({ results: wider, settled: 1, totalRelevant: 1 });
      return Promise.resolve({ sources: wider, canWiden: false });
    },
  });
  return { content, offered, scopes };
}

function persistentSessionWith(manager: PlaybackSessionManager, sources: TorrentResult[]): string {
  const snapshot = manager.start(
    { mediaUrl: 'cs3ext://HDO/abc', season: 1, episode: 1 } as never,
    'The Little Prince',
    undefined,
    { persistent: true }
  );
  const session = (
    manager as unknown as {
      sessions: Map<string, { sources: TorrentResult[]; activeInfoHash?: string; canWiden: boolean }>;
    }
  ).sessions.get(snapshot.sessionId)!;
  session.sources = sources;
  session.activeInfoHash = sources[0]?.infoHash;
  // What a finished search at the originating provider reports.
  session.canWiden = true;
  return snapshot.sessionId;
}

test('standard mode walks the whole list rather than stopping after two passes', async () => {
  const sources = Array.from({ length: 70 }, (_, i) => source(i));
  const { content } = wideningContent(new Set(['hash60']), []);
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, sources);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');

  assert.equal(after?.phase, 'playing', 'the sixty-first source works and must be reached');
  assert.equal(after?.activeInfoHash, 'hash60');
});

/**
 * Playback Source Resolution, Phase 1. The wider search matches by title
 * alone, and a provider's first hits for a title it does not carry can be a
 * sequel or whatever is trending. Started automatically, the wrong film played
 * and was counted a success. What it finds is offered; the viewer starts it.
 */
test('when every source here fails, standard mode looks everywhere and auto-starts the first working source found', async () => {
  const here = Array.from({ length: 5 }, (_, i) => source(i));
  // The wider search repeats the dead ones and finds three more; one plays.
  const wider = [...here, source(20), source(21), source(22)];
  const { content, offered, scopes } = wideningContent(new Set(['hash21']), wider);
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, here);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');

  assert.deepEqual(scopes, ['all'], 'the wider search is asked for, once');
  assert.equal(after?.phase, 'playing', 'wider results start automatically without waiting for a manual click');
  assert.equal(after?.widened, true);
  assert.equal(after?.retryingElsewhere, false);
  assert.equal(after?.activeInfoHash, 'hash21');
  assert.ok(
    offered.at(-1)!.every((hash) => !here.some((s) => s.infoHash === hash)),
    'wider auto-start does not retry sources that already failed here'
  );
});

test('looking everywhere happens once, and running out after it is still reported', async () => {
  const here = Array.from({ length: 3 }, (_, i) => source(i));
  const { content, scopes } = wideningContent(new Set(), [...here, source(9)]);
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, here);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');
  assert.deepEqual(scopes, ['all']);
  assert.equal(after?.phase, 'error');
});

test('a session started without persistence stops where the title came from', async () => {
  const here = Array.from({ length: 3 }, (_, i) => source(i));
  const { content, scopes } = wideningContent(new Set(['hash9']), [...here, source(9)]);
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, here);

  const after = await manager.skipCurrentSource(id, 'the swarm looks dead');

  assert.equal(after?.phase, 'error');
  assert.deepEqual(scopes, [], 'nothing wider is asked without persistence');
});

test('the one link the opened provider had dies: the other providers are asked, not an error shown', async () => {
  // dpn, Dec 19: The Odyssey from Vidlink, one source, "That source is gone",
  // 1 of 766 providers checked and nothing else tried.
  const only = [source(0)];
  const { content, scopes } = wideningContent(new Set(['hash7']), [source(0), source(7)]);
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, only);

  const after = await manager.skipCurrentSource(id, "This source's server can't be found any more");

  assert.deepEqual(scopes, ['all']);
  assert.equal(after?.phase, 'playing');
  assert.equal(after?.activeInfoHash, 'hash7');
});

test('every Play from the app recovers by itself, developer mode included', () => {
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  const start = app.slice(app.indexOf('window.cloudstream.startPlayback('), app.indexOf('window.cloudstream.startPlayback(') + 1200);
  assert.match(start, /persistent: true,/);
  assert.doesNotMatch(start, /persistent: !isDeveloper/);
});

test('a source the viewer picked stays the only one tried, even in standard mode', async () => {
  const here = Array.from({ length: 3 }, (_, i) => source(i));
  const { content, offered, scopes } = wideningContent(new Set(['hash9']), [...here, source(9)]);
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, here);

  const after = await manager.selectSource(id, 'hash1');

  assert.equal(after?.phase, 'error');
  assert.deepEqual(offered, [['hash1']]);
  assert.deepEqual(scopes, []);
});

// --- runner ----------------------------------------------------------------

test('only an explicit all requests the remaining catalogue, and continuation is not sticky', async () => {
  const { content } = stubContent(new Set());
  const asked: SourceQuery[] = [];
  Object.assign(content, {
    getSources: (request: SourceQuery) => {
      asked.push(request);
      return Promise.resolve({
        sources: [source(asked.length)],
        canWiden: true,
        walk: { checked: 20, total: 1000, remaining: 980, asked: 10, stoppedBy: 'budget' },
      });
    },
  });
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.startDiscovery({ mediaUrl: 'cs3ext://HDO/abc' }, 'Dune');
  await Promise.resolve();
  for (const widen of [true, true, 10, 20, 50, 'retry', 'all'] as const) {
    const snapshot = await manager.refresh(sessionId, { widen });
    assert.equal(snapshot?.walk?.remaining, 980);
    assert.equal(snapshot?.sources.length, asked.length, 'all earlier rows are retained');
    assert.equal(asked.at(-1)?.scope, 'all');
    assert.equal(asked.at(-1)?.continuation, widen === true ? 'auto' : widen);
    assert.ok(!asked.at(-1)?.exhaustive);
  }
  await manager.refresh(sessionId);
  assert.equal(asked.at(-1)?.continuation, undefined);
  assert.equal(asked.at(-1)?.scope, 'all');
  await assert.rejects(manager.refresh(sessionId, { widen: 10000 as never }), /invalid/i);
});

test('a handle is not playback evidence; only the current source can be confirmed and only once', async () => {
  const { content } = stubContent(new Set(['hash1', 'hash2']));
  const successes: string[] = [];
  const confirmed: string[] = [];
  Object.assign(content, {
    getCache: () => ({
      recordSuccess: (_: string, hash: string) => successes.push(hash),
      recordFailure: () => {},
    }),
    confirmPlayback: (row: TorrentResult) => confirmed.push(row.infoHash),
  });
  const manager = new PlaybackSessionManager(content);
  const id = sessionWith(manager, [source(0), source(1), source(2)]);
  const started = await manager.skipCurrentSource(id, 'decode failed');
  assert.equal(started?.sourceStates?.hash1, undefined);
  assert.deepEqual(successes, []);
  await manager.skipCurrentSource(id, 'not playable');
  manager.recordPlayed(id, 'hash1');
  manager.recordPlayed(id, 'hash2');
  manager.recordPlayed(id, 'hash2');
  assert.deepEqual(successes, ['hash2']);
  assert.deepEqual(confirmed, ['hash2']);
  assert.equal(manager.get(id)?.sourceStates?.hash2.state, 'played');
});

test('failed widened searches auto-advance across checked providers, excluding dead sources and stopping at a cap', async () => {
  const { content } = stubContent(new Set(['hash0', 'hash1', 'hash2', 'hash3', 'hash4', 'hash5']));
  const calls: SourceQuery[] = [];
  Object.assign(content, {
    getSources: async (query: SourceQuery) => {
      calls.push(query);
      return { sources: [source(calls.length - 1)], canWiden: true, widenedAutomatically: true };
    },
  });
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.start({ mediaUrl: 'cs3ext://A/work', scope: 'all' }, 'Work', undefined, { persistent: true });
  await new Promise((r) => setTimeout(r, 10));
  // The first search plus four automatic widenings, then it stops and says so.
  for (let n = 0; n <= 4; n++) {
    assert.equal(manager.get(sessionId)?.activeInfoHash, 'hash' + n);
    const next = await manager.skipCurrentSource(sessionId, 'HTTP 410');
    assert.equal(next?.phase, n < 4 ? 'playing' : 'error');
    assert.equal(next?.canWiden, true, 'manual discovery stays available');
  }
  assert.equal(calls.length, 5);
  assert.equal(calls[2].continuation, 'auto');
  assert.deepEqual(calls[2].excludeHashes, ['hash0', 'hash1']);
  const more = await manager.refresh(sessionId, { widen: 10 });
  assert.equal(more?.phase, 'searching', 'new results replace the error');
  assert.equal((await manager.playNow(sessionId))?.activeInfoHash, 'hash5');
});

test('a picked direct stream never falls back to a different release, even on a late decoder failure', async () => {
  const { content, offered } = stubContent(new Set(['hash1']));
  let searches = 0;
  Object.assign(content, {
    getSources: async () => {
      searches++;
      return { sources: [{ ...source(0), directUrl: 'https://test.invalid' }, source(1)], canWiden: true };
    },
  });
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.startDiscovery({ mediaUrl: 'cs3ext://A/work' }, 'Work');
  await Promise.resolve();
  assert.equal((await manager.selectSource(sessionId, 'hash0'))?.phase, 'error');
  await manager.selectSource(sessionId, 'hash1');
  const late = await manager.skipCurrentSource(sessionId, 'expired', undefined, 'hash0');
  assert.equal(late?.phase, 'playing');
  const after = await manager.skipCurrentSource(sessionId, 'decode failed', undefined, 'hash1');
  assert.equal(after?.phase, 'error');
  assert.deepEqual(offered, [['hash0'], ['hash1']]);
  assert.equal(searches, 1);
});

test('stopping a continuation keeps early answers and blocks late ones', async () => {
  const { content } = stubContent(new Set());
  let resolve: () => void = () => {};
  let signal: AbortSignal | undefined;
  Object.assign(content, {
    getSources: (query: SourceQuery, progress: (p: unknown) => void, options: { signal: AbortSignal }) => {
      if (!query.continuation) return Promise.resolve({ sources: [], canWiden: true });
      signal = options.signal;
      progress({ results: [source(1)], settled: 1, totalRelevant: 10 });
      return new Promise((done) => {
        resolve = () => done({ sources: [source(2)], canWiden: false });
      });
    },
  });
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.startDiscovery({ mediaUrl: 'cs3ext://A/work' }, 'Work');
  await Promise.resolve();
  const searching = manager.refresh(sessionId, { widen: 10 });
  manager.cancelDiscovery(sessionId);
  assert.equal(signal?.aborted, true);
  resolve();
  const after = await searching;
  assert.equal(after?.searchCancelled, true);
  assert.equal(after?.canWiden, true);
  assert.deepEqual(after?.sources.map((row) => row.infoHash), ['hash1']);
});

test('settling on a stream pauses automatic work, preserves early rows and leaves explicit more running', async () => {
  const { content } = stubContent(new Set(['hash1', 'hash2']));
  const signals: AbortSignal[] = [];
  let finish: () => void = () => {};
  Object.assign(content, {
    confirmPlayback: () => {},
    getSources: (_query: SourceQuery, progress: (p: unknown) => void, options: { signal: AbortSignal }) => {
      signals.push(options.signal);
      progress({ results: [source(1), source(2)], settled: 2, totalRelevant: 50 });
      return new Promise((done) => {
        const settle = () => done({ sources: [source(3)], canWiden: true });
        options.signal.addEventListener('abort', settle);
        finish = settle;
      });
    },
  });
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.start({ mediaUrl: 'cs3ext://A/work' }, 'Work', undefined, { persistent: true });
  await manager.playNow(sessionId);
  assert.equal(signals[0].aborted, false, 'stream setup alone is not proof of playback');
  manager.recordPlayed(sessionId, 'hash1');
  await Promise.resolve();
  assert.equal(signals[0].aborted, true);
  const paused = manager.get(sessionId);
  assert.equal(paused?.searchDone, true);
  assert.equal(paused?.searchCancelled, false, 'the user did not cancel');
  assert.equal(paused?.canWiden, true);
  assert.deepEqual(paused?.sources.map((row) => row.infoHash), ['hash1', 'hash2']);
  const more = manager.refresh(sessionId, { widen: 50 });
  await manager.selectSource(sessionId, 'hash2');
  manager.recordPlayed(sessionId, 'hash2');
  assert.equal(signals[1].aborted, false);
  finish();
  assert.equal((await more)?.sources.length, 3);
});

test('a saved playback reuses the chosen release, and an expired release only retries its own origin', async () => {
  const { content, offered } = stubContent(new Set(['hash0', 'hash1']));
  const requests: SourceQuery[] = [];
  Object.assign(content, {
    getSources: async (request: SourceQuery) => {
      requests.push(request);
      return { sources: [source(0)], canWiden: true };
    },
  });
  const manager = new PlaybackSessionManager(content);
  const request = { mediaUrl: 'cs3ext://A/work' };
  const resume = {
    explicit: true, sameRelease: true, origin: 'Studio',
    match: (sources: TorrentResult[]) => sources.find((row) => row.infoHash === 'hash1') ?? null,
  };
  const first = manager.start(request, 'Work', undefined, { resume: { ...resume, start: source(1) } });
  await Promise.resolve();
  assert.equal(manager.get(first.sessionId)?.activeInfoHash, 'hash1');
  assert.equal(requests.length, 0);
  const expired = manager.start(request, 'Work', undefined, { resume });
  await Promise.resolve();
  assert.equal(requests[0].onlyOrigin, 'Studio');
  assert.deepEqual(offered, [['hash1']], 'no silent substitution if this saved release is unavailable');
  assert.equal(manager.get(expired.sessionId)?.phase, 'error');
  await manager.refresh(expired.sessionId, { widen: 10 });
  assert.equal(requests[1].onlyOrigin, undefined, 'the targeted refresh does not narrow a later explicit request');
});

test('skipping a direct source does not re-try the skipped source during recovery and walks to the next playable one', async () => {
  const direct = (n: number): TorrentResult =>
    ({
      title: `Stream ${n}`,
      infoHash: `dhash${n}`,
      directUrl: `https://cdn.example/${n}.mp4`,
      seeders: 100 - n,
      indexerName: 'Direct',
    }) as TorrentResult;

  const list = [direct(0), direct(1), direct(2), direct(3)];
  const { content, offered } = stubContent(new Set(['dhash3']));
  Object.assign(content, {
    getSources: () => Promise.resolve({ sources: list, canWiden: false }),
  });

  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, list);

  const after = await manager.skipCurrentSource(id, 'HTTP 404');

  assert.equal(after?.phase, 'playing');
  assert.equal(after?.activeInfoHash, 'dhash3');
  assert.ok(
    !offered.flat().includes('dhash0'),
    `skipped source dhash0 must never be retried; passes were ${JSON.stringify(offered)}`
  );
});

test('skipCurrentSource walks one by one in SourcePanel grouped order instead of bouncing between providers', async () => {
  const mk = (id: string, providerName: string, score: number): TorrentResult =>
    ({
      title: `${providerName} ${id}`,
      infoHash: id,
      directUrl: `https://cdn.example/${id}.mp4`,
      seeders: 0,
      score,
      providerName,
      indexerName: providerName,
    }) as TorrentResult;

  // Score-interleaved across providers, as discovery returns them.
  // SourcePanel displays: ProviderA [a1, a2], ProviderB [b1, b2].
  const list = [
    mk('a1', 'ProviderA', 100),
    mk('b1', 'ProviderB', 95),
    mk('a2', 'ProviderA', 90),
    mk('b2', 'ProviderB', 80),
  ];
  // Every direct source "starts" immediately; the renderer skips each failed one in turn.
  const { content, offered } = stubContent(new Set(['a1', 'a2', 'b1', 'b2']));
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, list);

  const after1 = await manager.skipCurrentSource(id, 'HTTP 404');
  assert.equal(after1?.activeInfoHash, 'a2', 'next after a1 must be a2 (next item in ProviderA), not b1');

  const after2 = await manager.skipCurrentSource(id, 'HTTP 404');
  assert.equal(after2?.activeInfoHash, 'b1', 'after ProviderA is exhausted, move to b1');

  const after3 = await manager.skipCurrentSource(id, 'HTTP 404');
  assert.equal(after3?.activeInfoHash, 'b2', 'next after b1 must be b2');

  assert.deepEqual(offered, [['a2'], ['b1'], ['b2']]);
});

test('skipCurrentSource continues from the next item after a mid-list source and wraps around to try all', async () => {
  const mk = (id: string, providerName: string, score: number): TorrentResult =>
    ({
      title: `${providerName} ${id}`,
      infoHash: id,
      directUrl: `https://cdn.example/${id}.mp4`,
      seeders: 0,
      score,
      providerName,
      indexerName: providerName,
    }) as TorrentResult;

  // Visual order: a1, a2, b1, b2
  const list = [
    mk('a1', 'ProviderA', 100),
    mk('b1', 'ProviderB', 95),
    mk('a2', 'ProviderA', 90),
    mk('b2', 'ProviderB', 80),
  ];
  const { content, offered } = stubContent(new Set(['a1', 'a2', 'b1', 'b2']));
  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, list);

  // Start partway down the list on b1.
  await manager.selectSource(id, 'b1');

  const after1 = await manager.skipCurrentSource(id, 'decode error');
  assert.equal(after1?.activeInfoHash, 'b2', 'next after b1 must be b2, not a jump back to a1');

  const after2 = await manager.skipCurrentSource(id, 'decode error');
  assert.equal(after2?.activeInfoHash, 'a1', 'after the end of the list, wrap around to a1');

  const after3 = await manager.skipCurrentSource(id, 'decode error');
  assert.equal(after3?.activeInfoHash, 'a2', 'continue one by one to a2');

  const after4 = await manager.skipCurrentSource(id, 'decode error');
  assert.equal(after4?.phase, 'error', 'only stop once every source has been tried');

  assert.deepEqual(offered, [['b1'], ['b2'], ['a1'], ['a2']]);
});

test('skipCurrentSource does not jump to a resume match when skipping an ordinary source', async () => {
  const mk = (id: string, providerName: string, score: number): TorrentResult =>
    ({
      title: `${providerName} ${id}`,
      infoHash: id,
      directUrl: `https://cdn.example/${id}.mp4`,
      seeders: 0,
      score,
      providerName,
      indexerName: providerName,
    }) as TorrentResult;

  // Visual order: a1, a2, b1, b2
  const list = [
    mk('a1', 'ProviderA', 100),
    mk('a2', 'ProviderA', 90),
    mk('b1', 'ProviderB', 85),
    mk('b2', 'ProviderB', 80),
  ];
  const { content, offered } = stubContent(new Set(['a1', 'a2', 'b1', 'b2']));
  const manager = new PlaybackSessionManager(content);
  const snapshot = manager.start(
    { mediaUrl: 'cs3ext://HDO/abc', season: 1, episode: 1 } as never,
    'The Little Prince',
    undefined,
    {
      persistent: true,
      // Simulates a title played previously where resume.match points at b2.
      resume: { match: (candidates) => candidates.find((c) => c.infoHash === 'b2') ?? null },
    }
  );
  const session = (
    manager as unknown as {
      sessions: Map<string, { sources: TorrentResult[]; activeInfoHash?: string }>;
    }
  ).sessions.get(snapshot.sessionId)!;
  session.sources = list;
  session.activeInfoHash = 'a1';

  const after1 = await manager.skipCurrentSource(snapshot.sessionId, 'HTTP 404');
  assert.equal(after1?.activeInfoHash, 'a2', 'must move to a2, not jump out of order to b2');

  const after2 = await manager.skipCurrentSource(snapshot.sessionId, 'HTTP 404');
  assert.equal(after2?.activeInfoHash, 'b1', 'must move to b1, not jump out of order to b2');

  assert.deepEqual(offered, [['a2'], ['b1']]);
});

test('refresh with origin invalidates and replaces only that provider while preserving others', async () => {
  const mk = (id: string, providerName: string, score: number): TorrentResult =>
    ({
      title: `${providerName} ${id}`,
      infoHash: id,
      directUrl: `https://cdn.example/${id}.mp4`,
      seeders: 0,
      score,
      providerName,
      indexerName: providerName,
    }) as TorrentResult;

  const initial = [
    mk('a-old', 'ProviderA', 100),
    mk('b-keep', 'ProviderB', 90),
  ];
  const freshA = [mk('a-new', 'ProviderA', 100)];
  const asked: Array<{ onlyOrigin?: string; bypassCache?: boolean }> = [];
  const { content } = stubContent(new Set(['a-new', 'b-keep']));
  Object.assign(content, {
    getSources: (
      request: { onlyOrigin?: string },
      _onProgress?: unknown,
      options?: { bypassCache?: boolean }
    ) => {
      asked.push({ onlyOrigin: request.onlyOrigin, bypassCache: options?.bypassCache });
      return Promise.resolve({ sources: freshA, canWiden: false });
    },
  });

  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, initial);
  // Mark a-old as failed before refreshing ProviderA.
  await manager.skipCurrentSource(id, 'HTTP 404');

  const after = await manager.refresh(id, { origin: 'ProviderA' });
  assert.deepEqual(asked.at(-1), { onlyOrigin: 'ProviderA', bypassCache: true });
  const hashes = after?.sources.map((s) => s.infoHash) ?? [];
  assert.ok(hashes.includes('a-new'), 'fresh ProviderA source must be present');
  assert.ok(!hashes.includes('a-old'), 'stale ProviderA source must be removed');
  assert.ok(hashes.includes('b-keep'), 'other provider sources must remain untouched');
  assert.equal(after?.sourceStates?.['a-old'], undefined, 'old failed state for refreshed provider is cleared');
  assert.equal(after?.refreshingOrigin, undefined, 'refreshingOrigin clears once done');
});

test('refresh with origin and removeOnly removes only that provider without re-fetching', async () => {
  const mk = (id: string, providerName: string, score: number): TorrentResult =>
    ({
      title: `${providerName} ${id}`,
      infoHash: id,
      directUrl: `https://cdn.example/${id}.mp4`,
      seeders: 0,
      score,
      providerName,
      indexerName: providerName,
    }) as TorrentResult;

  const initial = [
    mk('a-1', 'ProviderA', 100),
    mk('b-1', 'ProviderB', 90),
  ];
  let fetched = 0;
  const cleared: string[] = [];
  const { content } = stubContent(new Set(['a-1', 'b-1']));
  Object.assign(content, {
    getSources: () => {
      fetched++;
      return Promise.resolve({ sources: [], canWiden: false });
    },
    clearCachedOrigin: (_req: unknown, origin: string) => {
      cleared.push(origin);
    },
  });

  const manager = new PlaybackSessionManager(content);
  const id = persistentSessionWith(manager, initial);
  fetched = 0;

  const after = await manager.refresh(id, { origin: 'ProviderA', removeOnly: true });
  assert.equal(fetched, 0, 'removeOnly must not trigger a network re-fetch');
  assert.deepEqual(cleared, ['ProviderA'], 'cache entries for ProviderA must be invalidated');
  assert.deepEqual(
    after?.sources.map((s) => s.infoHash),
    ['b-1'],
    'only ProviderB should remain'
  );
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.error(`  FAIL ${name}`);
    console.error(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(`\n${tests.length - failed} passed${failed ? `, ${failed} failed` : ''}`);
if (failed) process.exit(1);

