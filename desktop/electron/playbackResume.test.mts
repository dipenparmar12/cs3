/**
 * A resume starts the release that played last time as soon as it is found.
 *
 *   node --experimental-strip-types electron/playbackResume.test.mts
 *
 * The report: Play on Continue watching, Library or History searched afresh.
 * The logs showed why. A saved link past its own deadline is not tried, so the
 * session waited for discovery to finish — an exhaustive walk of 158 to 176
 * providers, 33 to 60 s — and a catalogue title's search widens by itself, and
 * a widened search started nothing, not even the release that had played. The
 * provider that served it answers in the first batch; its fresh link of the
 * same release now starts then.
 */
import assert from 'node:assert/strict';
import { PlaybackSessionManager, type ResumePreference } from './playbackSession.ts';
import type { ContentService } from './contentService.ts';
import type { TorrentResult } from '../src/types/torrent';

const tests: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);

const link = (title: string, provider: string): TorrentResult =>
  ({
    title,
    infoHash: `direct:${provider}:${title}`,
    directUrl: `https://${provider.toLowerCase()}.example/${encodeURIComponent(title)}`,
    seeders: 1,
    indexerName: provider,
  }) as TorrentResult;

const saved = link('Mahabharat Katha S01E01 720p', 'Catalogue');
const others = [link('Mahabharat S01E01', 'Elsewhere'), link('Mahabharat Katha 1080p', 'Other')];

/** The same release, as `pickReplacement` would find it: provider and title. */
const sameRelease = (list: TorrentResult[]) =>
  list.find((s) => s.indexerName === saved.indexerName && s.title === saved.title) ?? null;

/**
 * Discovery that reports the first batch (the remembered provider and two
 * others) and then keeps walking: `settle` ends it, as the last of 170
 * providers would.
 */
function walkingContent(options: { widened?: boolean } = {}) {
  const offered: string[][] = [];
  let settle: () => void = () => {};
  const firstBatch = [...others, saved];
  const content = {
    getSources: (
      _request: unknown,
      onProgress?: (p: { results: TorrentResult[]; settled: number; totalRelevant: number; widened?: boolean }) => void
    ) => {
      setTimeout(() => onProgress?.({ results: firstBatch, settled: 4, totalRelevant: 170, widened: options.widened }));
      return new Promise((resolve) => {
        settle = () => resolve({ sources: firstBatch, canWiden: false, widenedAutomatically: options.widened });
      });
    },
    startBestStream: async (candidates: TorrentResult[], _s?: number, _e?: number, opts: { maxAttempts?: number } = {}) => {
      const tried = candidates.slice(0, opts.maxAttempts ?? 4);
      offered.push(tried.map((c) => c.infoHash!));
      const winner = tried[0];
      return { handle: { infoHash: winner.infoHash!, url: 'http://127.0.0.1/x', files: [] }, source: winner, attempts: [] };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write: () => {}, recordSuccess: () => {}, recordFailure: () => {}, invalidate: () => {} }),
  } as unknown as ContentService;
  return { content, offered, settle: () => settle() };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

function resume(manager: PlaybackSessionManager, preference?: ResumePreference) {
  return manager.start(
    { mediaUrl: 'cs3meta://cinemeta/series/tt11349824?s=1&e=1', season: 1, episode: 1 } as never,
    'Mahabharat Katha',
    undefined,
    { resume: preference }
  ).sessionId;
}

test('the saved release starts when its provider answers, not when the walk ends', async () => {
  const { content, offered } = walkingContent();
  const manager = new PlaybackSessionManager(content);
  resume(manager, { match: sameRelease, sameRelease: true });
  await tick();
  assert.equal(offered.length, 1, 'started from the first batch, with 166 providers still to answer');
  assert.equal(offered[0][0], saved.infoHash, 'the release that played last time goes first');
});

test('a search that widened by itself still starts the saved release, and only that', async () => {
  const { content, offered, settle } = walkingContent({ widened: true });
  const manager = new PlaybackSessionManager(content);
  resume(manager, { match: sameRelease, sameRelease: true });
  await tick();
  settle();
  await tick();
  assert.deepEqual(offered, [[saved.infoHash]], 'title matches from the wider search are offered, never started');
});

test("a neighbouring episode's choice starts immediately on first batch and puts its match first", async () => {
  const { content, offered, settle } = walkingContent();
  const manager = new PlaybackSessionManager(content);
  resume(manager, { match: sameRelease });
  await tick();
  assert.equal(offered.length, 1, 'starts from the first discovered batch without waiting for every provider');
  assert.equal(offered[0]?.[0], saved.infoHash, 'the preferred release goes first');
  settle();
  await tick();
  assert.equal(offered.length, 1, 'settling does not restart an already-started stream');
});

test('a saved link that turns out dead waits for the search, then starts the same release fresh', async () => {
  // The provider answers only when told to, after the saved link has failed.
  const offered: string[][] = [];
  let answer: (results: TorrentResult[]) => void = () => {};
  const content = {
    getSources: (_request: unknown, onProgress?: (p: { results: TorrentResult[]; settled: number; totalRelevant: number }) => void) => {
      answer = (results) => onProgress?.({ results, settled: 1, totalRelevant: 170 });
      return new Promise(() => {});
    },
    startBestStream: async (candidates: TorrentResult[]) => {
      offered.push(candidates.map((c) => c.infoHash!));
      return { handle: { infoHash: candidates[0].infoHash!, url: 'http://127.0.0.1/x', files: [] }, source: candidates[0], attempts: [] };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write: () => {}, recordSuccess: () => {}, recordFailure: () => {}, invalidate: () => {} }),
  } as unknown as ContentService;
  const dead = { ...saved, infoHash: 'direct:saved-yesterday' } as TorrentResult;
  const manager = new PlaybackSessionManager(content);
  const id = resume(manager, { start: dead, match: sameRelease, sameRelease: true });
  await tick();
  assert.deepEqual(offered, [[dead.infoHash]], 'the saved link is tried first');

  const after = await manager.skipCurrentSource(id, 'HTTP 404');
  assert.equal(after?.phase, 'searching', 'not "None of the 1 source(s) could be played"');

  answer([...others, saved]);
  await tick();
  assert.equal(offered.at(-1)?.[0], saved.infoHash, 'the fresh link of the same release starts');
});

test('when the list already holds the same release, a dead saved link moves to it, not to the first row', async () => {
  // A cache hit answers at once; the fresh link of the release is not first.
  const offered: string[][] = [];
  const content = {
    getSources: async () => ({ sources: [...others, saved], canWiden: false }),
    startBestStream: async (candidates: TorrentResult[]) => {
      offered.push(candidates.map((c) => c.infoHash!));
      return { handle: { infoHash: candidates[0].infoHash!, url: 'http://127.0.0.1/x', files: [] }, source: candidates[0], attempts: [] };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write: () => {}, recordSuccess: () => {}, recordFailure: () => {}, invalidate: () => {} }),
  } as unknown as ContentService;
  const dead = { ...saved, infoHash: 'direct:saved-yesterday' } as TorrentResult;
  const manager = new PlaybackSessionManager(content);
  const id = resume(manager, { start: dead, match: sameRelease, sameRelease: true });
  await tick();
  await manager.skipCurrentSource(id, 'HTTP 404');
  assert.deepEqual(offered.at(-1), [saved.infoHash]);
});

test('without a resume, playback starts automatically as soon as the first batch arrives while discovery continues', async () => {
  const { content, offered, settle } = walkingContent();
  const manager = new PlaybackSessionManager(content);
  const id = resume(manager, undefined);
  await tick();
  assert.equal(offered.length, 1, 'auto-starts on first progress batch without waiting for the walk to finish');
  assert.equal(manager.get(id)?.searchDone, false, 'background discovery keeps running while playing');
  settle();
  await tick();
  assert.equal(offered.length, 1, 'settling does not restart an already-started stream');
  assert.equal(manager.get(id)?.searchDone, true);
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
