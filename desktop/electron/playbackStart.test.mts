/**
 * The film starts on the first good link, not after the last one.
 *
 *   node --experimental-strip-types --test electron/playbackStart.test.mts
 *
 * Measured on one film: its site gave a 1080p link after a second and finished
 * after 47, and the picture came 57 s after Play.
 */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { ContentService } from './contentService.ts';
import { PlaybackSessionManager } from './playbackSession.ts';
import type { SearchProgress } from './torrent/indexerRegistry.ts';
import type { TorrentResult } from '../src/types/torrent';

const link = (resolution: number, n = 1): TorrentResult =>
  ({
    title: `Film ${resolution}p ${n}`, infoHash: `direct:${resolution}-${n}`, directUrl: `https://host.example/${resolution}-${n}`,
    indexerId: 'extension', indexerName: 'Host', providerName: 'Studio', parsed: { resolution }, score: resolution,
  }) as unknown as TorrentResult;

/** A session whose one site gives links when the test says so, and never finishes by itself. */
function opened(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const started: string[] = [];
  const saved: string[] = [];
  let progress: (p: Partial<SearchProgress>) => void = () => {};
  let signal: AbortSignal | undefined;
  const content = {
    getPreferences: () => ({ preferredResolution: 1080 }),
    getSources: (_request: unknown, onProgress: typeof progress, options: { signal: AbortSignal }) => {
      progress = onProgress;
      signal = options.signal;
      return new Promise(() => {});
    },
    startBestStream: async ([first]: TorrentResult[]) => {
      started.push(first.infoHash);
      return { handle: { infoHash: first.infoHash, url: 'http://127.0.0.1/x', files: [] }, source: first, attempts: [] };
    },
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({
      write: (_url: string, rows: TorrentResult[]) => saved.push(...rows.map((row) => `saved ${row.infoHash}`)),
      recordSuccess: (_url: string, hash: string) => saved.push(`played ${hash}`),
    }),
    confirmPlayback: () => {},
  } as unknown as ContentService;
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.start({ mediaUrl: 'cs3ext://Studio/film' } as never, 'Film');
  return {
    manager, sessionId, started, saved,
    give: (results: TorrentResult[], more: Partial<SearchProgress> = {}) => progress({ results, settled: 0, totalRelevant: 1, done: false, ...more }),
    searching: () => signal?.aborted === false,
  };
}
const settled = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

test('a link of the preferred quality starts at once, while the site is still being asked', (t) => {
  const film = opened(t);
  film.give([link(1080)]);
  assert.deepEqual(film.started, ['direct:1080-1']);
  assert.ok(film.searching(), 'the rest of the list still comes');
});

test('a lesser link waits for a better one, and only so long', (t) => {
  const better = opened(t);
  better.give([link(480)]);
  assert.deepEqual(better.started, []);
  t.mock.timers.tick(1_000);
  better.give([link(480), link(1080)]);
  assert.deepEqual(better.started, ['direct:1080-1'], 'the better one starts the moment it is there');
  t.mock.timers.tick(5_000);
  assert.equal(better.started.length, 1, 'and nothing starts a second time');
});

test('with nothing better the lesser link starts after two seconds, whatever else trickles in', (t) => {
  const film = opened(t);
  film.give([link(480)]);
  t.mock.timers.tick(1_500);
  film.give([link(480), link(720)]);
  assert.deepEqual(film.started, []);
  t.mock.timers.tick(500);
  assert.deepEqual(film.started, ['direct:720-1'], 'the best of what is there by then');
});

test('links the open page had already found have had that time', (t) => {
  const film = opened(t);
  t.mock.timers.tick(10_000);
  film.give([link(480), link(720)], { firstAt: 0 });
  assert.deepEqual(film.started, ['direct:720-1'], 'the best of them starts at once');
  t.mock.timers.reset();

  const justNow = opened(t);
  t.mock.timers.tick(10_000);
  justNow.give([link(480)], { firstAt: 9_500 });
  t.mock.timers.tick(1_400);
  assert.deepEqual(justNow.started, []);
  t.mock.timers.tick(100);
  assert.deepEqual(justNow.started, ['direct:480-1'], 'two seconds after the site gave it, not after Play');
});

test('"Stop search" during that wait keeps what was found, and a closed player starts nothing', async (t) => {
  const stopped = opened(t);
  stopped.give([link(480)]);
  stopped.manager.cancelDiscovery(stopped.sessionId);
  t.mock.timers.tick(2_000);
  assert.deepEqual(stopped.started, ['direct:480-1']);
  t.mock.timers.reset();

  const closed = opened(t);
  closed.give([link(480)]);
  await closed.manager.stop(closed.sessionId);
  t.mock.timers.tick(2_000);
  assert.deepEqual(closed.started, []);
});

test('once it plays, other providers are no longer asked, but the one site finishes its list', async (t) => {
  const one = opened(t);
  one.give([link(1080)]);
  await settled();
  one.manager.recordPlayed(one.sessionId, 'direct:1080-1');
  assert.ok(one.searching());
  // The mark is made on a saved row, and a search saves its rows only when it ends.
  assert.deepEqual(one.saved, ['saved direct:1080-1', 'played direct:1080-1']);
  t.mock.timers.reset();

  const many = opened(t);
  many.give([link(1080)], { totalRelevant: 40 });
  await settled();
  many.manager.recordPlayed(many.sessionId, 'direct:1080-1');
  assert.equal(many.searching(), false);
});
