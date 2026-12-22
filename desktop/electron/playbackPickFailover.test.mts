/**
 * One refused link must not end a session that still has sources to try.
 *
 *   node --experimental-strip-types electron/playbackPickFailover.test.mts
 *
 * The report (Home Alone): the release that played last time, a 4K HDHUB
 * link, was started alone because the catalogue search had widened by itself.
 * The player refused it with HTTP 403, and the session stopped with
 * "None of the 143 sources started" while 10 of 588 providers had answered and
 * every other listed link played when opened by hand. The widened resume start
 * was being treated as the viewer's own pick, which tries nothing else.
 *
 * The rules these tests hold:
 * - a start the app chose walks on to the next source after a refusal;
 * - a start the viewer chose stays theirs: its provider is asked once for the
 *   same release under a fresh link, and nothing else is started for them;
 * - when that stops, the error says how many sources were not tried, and
 *   "Play now" from the error walks the rest.
 */
import assert from 'node:assert/strict';
import { PlaybackSessionManager, type ResumePreference } from './playbackSession.ts';
import type { ContentService } from './contentService.ts';
import type { TorrentResult } from '../src/types/torrent';

const tests: Array<[string, () => Promise<void> | void]> = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push([name, fn]);
const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

let serial = 0;
/** An extension link: a fresh resolve of the same release gets a new URL, so a new hash. */
const hub = (title: string, link = ++serial): TorrentResult =>
  ({
    title,
    infoHash: `direct:${link}`,
    directUrl: `https://hub.example/${link}`,
    seeders: 0,
    indexerName: 'Hub-Cloud',
    providerName: '4K HDHUB',
  }) as TorrentResult;
const torrent = (title: string, hash: string): TorrentResult =>
  ({ title, infoHash: hash, magnetUri: `magnet:?xt=urn:btih:${hash}`, seeders: 40, indexerName: 'Torrentio' }) as unknown as TorrentResult;

const played = hub('Home Alone 1990 2160p UHD BluRay');
const others = [
  torrent('Home Alone 1990 1080p BluRay x264', 'a'.repeat(40)),
  torrent('Home Alone 1990 720p BluRay', 'b'.repeat(40)),
  hub('Home Alone 1990 1080p WEB-DL'),
];
const sameRelease = (list: TorrentResult[]) =>
  list.find((s) => s.providerName === played.providerName && s.title === played.title && s.infoHash !== played.infoHash) ??
  list.find((s) => s.infoHash === played.infoHash) ??
  null;

/**
 * Discovery answers with the first batch and keeps walking (578 providers to
 * go); a refresh of one provider answers with `refreshAnswer`.
 */
function content(options: { widened?: boolean; refreshAnswer?: () => TorrentResult[] } = {}) {
  const offered: string[][] = [];
  const refreshed: string[] = [];
  const firstBatch = [played, ...others];
  const service = {
    getSources: (
      request: { onlyOrigin?: string },
      onProgress?: (p: { results: TorrentResult[]; settled: number; totalRelevant: number; widened?: boolean }) => void
    ) => {
      if (request.onlyOrigin) {
        refreshed.push(request.onlyOrigin);
        return Promise.resolve({ sources: options.refreshAnswer?.() ?? [], canWiden: false });
      }
      setTimeout(() => onProgress?.({ results: firstBatch, settled: 10, totalRelevant: 588, widened: options.widened }));
      return new Promise(() => {});
    },
    startBestStream: async (candidates: TorrentResult[], _s?: number, _e?: number, opts: { maxAttempts?: number } = {}) => {
      const tried = candidates.slice(0, opts.maxAttempts ?? 4);
      offered.push(tried.map((c) => c.infoHash!));
      return { handle: { infoHash: tried[0].infoHash!, url: 'http://127.0.0.1/x', files: [] }, source: tried[0], attempts: [] };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write: () => {}, recordSuccess: () => {}, recordFailure: () => {}, invalidate: () => {} }),
  } as unknown as ContentService;
  return { service, offered, refreshed };
}

function play(manager: PlaybackSessionManager, resume?: ResumePreference) {
  return manager.start({ mediaUrl: 'cs3meta://cinemeta/movie/tt0099785' } as never, 'Home Alone', undefined, { resume })
    .sessionId;
}

test('Home Alone: a refused link on a widened resume walks on to the next source', async () => {
  const { service, offered } = content({ widened: true });
  const manager = new PlaybackSessionManager(service);
  const id = play(manager, { match: sameRelease, sameRelease: true });
  await tick();
  assert.deepEqual(offered, [[played.infoHash]], 'the release that played last time starts first, alone');

  const after = await manager.skipCurrentSource(id, 'HTTP 403', undefined, played.infoHash);
  assert.notEqual(after?.phase, 'error', `stopped after one source: ${after?.error}`);
  assert.equal(offered.length, 2, 'a second source was started');
  assert.notEqual(offered[1][0], played.infoHash, 'and it is not the refused one');
});

test("the viewer's saved choice refused: its provider is asked once and the same release starts fresh", async () => {
  const fresh = hub(played.title);
  const { service, offered, refreshed } = content({ refreshAnswer: () => [fresh] });
  const manager = new PlaybackSessionManager(service);
  const id = play(manager, { start: played, explicit: true, match: sameRelease, sameRelease: true });
  await tick();
  assert.deepEqual(offered, [[played.infoHash]]);

  const after = await manager.skipCurrentSource(id, 'HTTP 403', undefined, played.infoHash);
  assert.deepEqual(refreshed, ['4K HDHUB'], 'only the chosen release’s provider is asked');
  assert.deepEqual(offered.at(-1), [fresh.infoHash], 'the same release, under its fresh link');
  assert.notEqual(after?.phase, 'error');

  // The fresh link is refused too: no second refresh, and an honest stop.
  const stopped = await manager.skipCurrentSource(id, 'HTTP 403', undefined, fresh.infoHash);
  assert.deepEqual(refreshed, ['4K HDHUB'], 'asked once per release, so a provider of dead links cannot loop');
  assert.equal(stopped?.phase, 'error');
  // A saved choice starts without a search, so nothing else is listed to count.
  assert.equal(stopped?.error, 'HTTP 403');
});

test('a viewer pick whose provider no longer offers the release stops without starting another release', async () => {
  const { service, offered } = content({ refreshAnswer: () => [hub('Home Alone 2 Lost in New York 2160p')] });
  const manager = new PlaybackSessionManager(service);
  const id = play(manager);
  await tick();
  await manager.selectSource(id, others[2].infoHash!);
  const before = offered.length;
  const stopped = await manager.skipCurrentSource(id, 'HTTP 403', undefined, others[2].infoHash);
  assert.equal(offered.length, before, 'nothing else was started for them');
  assert.equal(stopped?.phase, 'error');
  assert.match(stopped?.error ?? '', /not been tried/);
});

test('a pick that was something else is not asked for again at once', async () => {
  const { service, refreshed } = content({ refreshAnswer: () => [hub(others[2].title)] });
  const manager = new PlaybackSessionManager(service);
  const id = play(manager);
  await tick();
  await manager.selectSource(id, others[2].infoHash!);
  await manager.skipCurrentSource(id, 'The site sent a 10 min notice', 'confirmed-mismatch', others[2].infoHash);
  assert.deepEqual(refreshed, []);
  assert.equal(manager.get(id)?.phase, 'error');
  assert.match(manager.get(id)?.error ?? '', /notice/);
});

test('"Play now" from that error walks the sources not yet tried', async () => {
  const { service, offered } = content({ refreshAnswer: () => [] });
  const manager = new PlaybackSessionManager(service);
  const id = play(manager);
  await tick();
  await manager.selectSource(id, others[2].infoHash!);
  await manager.skipCurrentSource(id, 'HTTP 403', undefined, others[2].infoHash);
  assert.equal(manager.get(id)?.phase, 'error');

  const resumed = await manager.playNow(id);
  assert.notEqual(resumed?.phase, 'error');
  assert.ok(!offered.at(-1)?.includes(others[2].infoHash!), 'the refused source is not tried again');
});

test("a viewer pick that fails to start at all also gets its provider's fresh link once", async () => {
  const fresh = hub(others[2].title);
  const offered: string[][] = [];
  const refreshed: string[] = [];
  const service = {
    getSources: (request: { onlyOrigin?: string }) => {
      if (request.onlyOrigin) {
        refreshed.push(request.onlyOrigin);
        return Promise.resolve({ sources: [fresh], canWiden: false });
      }
      return Promise.resolve({ sources: [played, ...others], canWiden: false });
    },
    startBestStream: async (candidates: TorrentResult[]) => {
      offered.push(candidates.map((c) => c.infoHash!));
      if (candidates[0].infoHash === others[2].infoHash) {
        throw Object.assign(new Error('HTTP 403'), { attempts: [{ infoHash: others[2].infoHash, title: others[2].title }] });
      }
      return { handle: { infoHash: candidates[0].infoHash!, url: 'http://127.0.0.1/x', files: [] }, source: candidates[0], attempts: [] };
    },
    getPreferences: () => ({ preferredResolution: 0 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write: () => {}, recordSuccess: () => {}, recordFailure: () => {}, invalidate: () => {} }),
  } as unknown as ContentService;
  const manager = new PlaybackSessionManager(service);
  const id = play(manager);
  await tick();
  await manager.selectSource(id, others[2].infoHash!);
  await tick();
  assert.deepEqual(refreshed, ['4K HDHUB']);
  assert.deepEqual(offered.at(-1), [fresh.infoHash], 'the same release, under its fresh link');
  assert.notEqual(manager.get(id)?.phase, 'error');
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
