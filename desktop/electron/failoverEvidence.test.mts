/**
 * What one failed source says about the ones not tried yet.
 *
 *   node --experimental-strip-types --test electron/failoverEvidence.test.mts
 *
 * Reported 2026-12-25: a film opened 18 links of one anime site, each marked
 * "Not the title", before any other source was tried. All 18 were one wrong page.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { PlaybackSessionManager } from './playbackSession.ts';
import type { ContentService, SourceResponse } from './contentService.ts';
import type { SearchProgress } from './torrent/indexerRegistry.ts';
import type { TorrentResult } from '../src/types/torrent';

const link = (provider: string, n: number, more: Partial<TorrentResult> = {}): TorrentResult => ({
  infoHash: `${provider}-${n}`, title: `${provider} ${n}`, providerName: provider, indexerId: 'extension', indexerName: 'Host',
  directUrl: `https://${provider.toLowerCase()}${n}.example/film.mkv`, magnet: '', score: 1000 - n, scoreReasons: [],
  seeders: 1, parsed: { resolution: 1080 }, ...more,
}) as TorrentResult;

/** The app's session over a source search the test answers by hand. */
function open(mediaUrl = 'cs3meta://cinemeta/movie/tt0000001') {
  const started: string[] = [];
  const searches: Array<{ say: (rows: TorrentResult[], more?: Partial<SearchProgress>) => void; end: (rows: TorrentResult[], canWiden?: boolean) => void }> = [];
  const content = {
    getPreferences: () => ({ preferredResolution: 1080 }),
    getEngine: () => ({ stopStream: async () => {} }),
    getCache: () => ({ write() {}, recordFailure() {}, recordSuccess() {} }),
    confirmPlayback() {},
    startBestStream: async ([first]: TorrentResult[]) => {
      started.push(first.infoHash);
      return { handle: { infoHash: first.infoHash }, source: first, attempts: [] };
    },
    getSources: (_request: unknown, onProgress: (progress: SearchProgress) => void) => new Promise<SourceResponse>((resolve) => {
      searches.push({
        say: (results, more) => onProgress({ results, settled: 1, totalRelevant: 9, lastIndexerName: '', done: false, ...more }),
        end: (sources, canWiden = false) => resolve({
          sources, filtered: [], indexerOutcomes: [], query: { title: 'Film' }, scopeUsed: 'all', canWiden,
        }),
      });
    }),
  } as unknown as ContentService;
  const manager = new PlaybackSessionManager(content);
  const { sessionId } = manager.start({ mediaUrl }, 'Film', undefined, { persistent: true });
  const skip = (reason: string, verdict?: Parameters<typeof manager.skipCurrentSource>[2]) =>
    manager.skipCurrentSource(sessionId, reason, verdict, started.at(-1));
  return { manager, id: sessionId, started, searches, skip };
}

const settle = () => pause(5);

test('one wrong title: the other providers go before that provider\'s next link', async () => {
  const { searches, started, skip } = open();
  searches[0].end([link('Wrong', 1), link('Wrong', 2), link('Wrong', 3), link('Right', 9)]);
  await settle();
  assert.deepEqual(started, ['Wrong-1']);
  await skip('24 minutes, not 107', 'confirmed-mismatch');
  assert.deepEqual(started, ['Wrong-1', 'Right-9']);
});

test('an ordinary failure still goes to the next link in the list', async () => {
  const { searches, started, skip } = open();
  searches[0].end([link('One', 1), link('One', 2), link('Two', 9)]);
  await settle();
  await skip('This file could not be converted for playback.');
  assert.deepEqual(started, ['One-1', 'One-2']);
});

test('two wrong titles and nobody else: further places are searched before the third', async () => {
  const { searches, started, skip } = open('cs3ext://Wrong/page');
  const wrong = Array.from({ length: 18 }, (_, i) => link('Wrong', i + 1));
  searches[0].end(wrong, true);
  await settle();
  await skip('24 minutes', 'confirmed-mismatch');
  assert.equal(started.length, 2, 'the provider may have an advert on one host only: a second link is tried');
  void skip('24 minutes', 'confirmed-mismatch');
  await settle();
  assert.equal(searches.length, 2, 'the search is widened');
  searches[1].say(wrong);
  await settle();
  assert.equal(started.length, 2, 'the wrong ones do not start while others are still answering');
  searches[1].say([...wrong, link('Right', 1)]);
  await settle();
  assert.equal(started.at(-1), 'Right-1');
});

test('the wrong ones are still tried when nothing else turns up', async () => {
  const { searches, started, skip } = open('cs3ext://Wrong/page');
  const wrong = [link('Wrong', 1), link('Wrong', 2), link('Wrong', 3)];
  searches[0].end(wrong, true);
  await settle();
  await skip('24 minutes', 'confirmed-mismatch');
  const last = skip('24 minutes', 'confirmed-mismatch');
  await settle();
  searches[1].end(wrong);
  await last;
  assert.deepEqual(started, ['Wrong-1', 'Wrong-2', 'Wrong-3']);
});

test('a host that does not answer goes last; one missing file says nothing', async () => {
  const at = (n: number, host: string) => link('Site', n, { directUrl: `https://${host}/${n}.mkv` });
  const rows = [at(1, 'dead.example'), at(2, 'dead.example'), at(3, 'live.example')];
  const silent = open();
  silent.searches[0].end(rows);
  await settle();
  await silent.skip('The source could not be reached: ETIMEDOUT');
  assert.deepEqual(silent.started, ['Site-1', 'Site-3']);

  const missing = open();
  missing.searches[0].end(rows);
  await settle();
  await missing.skip('This link no longer exists (HTTP 404).');
  assert.deepEqual(missing.started, ['Site-1', 'Site-2']);
});

test('a refusal counts from the second one', async () => {
  const at = (n: number, host: string) => link('Site', n, { directUrl: `https://${host}/${n}.mkv` });
  const { searches, started, skip } = open();
  searches[0].end([at(1, 'full.example'), at(2, 'full.example'), at(3, 'full.example'), at(4, 'live.example')]);
  await settle();
  await skip('The source refused this request (HTTP 403).');
  await skip('The source refused this request (HTTP 403).');
  assert.deepEqual(started, ['Site-1', 'Site-2', 'Site-4']);
});

test('a page that may be another work waits for a sure one', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const turn = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  const unsure = link('Unsure', 1, { uncertainMatch: true, score: 2000 });
  const first = open();
  first.searches[0].say([unsure], { firstAt: Date.now() });
  t.mock.timers.tick(3_000);
  await turn();
  assert.deepEqual(first.started, [], 'not at once, and not after the usual 2 s');
  first.searches[0].say([unsure, link('Sure', 1)], { firstAt: Date.now() - 3_000 });
  await turn();
  assert.deepEqual(first.started, ['Sure-1']);

  const alone = open();
  alone.searches[0].say([unsure], { firstAt: Date.now() });
  t.mock.timers.tick(8_000);
  await turn();
  assert.deepEqual(alone.started, ['Unsure-1'], 'a romaji title is often the only answer there is');
});
