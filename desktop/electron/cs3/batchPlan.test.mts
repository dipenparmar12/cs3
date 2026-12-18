import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  cancelBatch,
  createBatch,
  existingReason,
  nextItems,
  pauseBatch,
  pickSource,
  pruneBatches,
  recoverBatch,
  resumeBatch,
  retryBatch,
  settleBatch,
  summarise,
  type DownloadBatch,
} from './batchPlan.ts';
import type { TorrentResult } from '../../src/types/torrent.ts';

const src = (name: string, resolution = 0): TorrentResult =>
  ({ title: name, infoHash: name, directUrl: `https://x/${name}`, parsed: { resolution } }) as unknown as TorrentResult;

const request = (episodes: Array<[number, number]>, extra: object = {}) => ({
  parentUrl: 'show://1',
  title: 'Show',
  episodes: episodes.map(([season, episode]) => ({ url: `ep://${season}/${episode}`, season, episode })),
  ...extra,
});

const make = (episodes: Array<[number, number]>, extra: object = {}): DownloadBatch =>
  createBatch(request(episodes, extra), { id: 'b1', now: 1000, profileId: 'p' });

test('a batch keeps each episode once, in the order asked', () => {
  const batch = make([[1, 1], [1, 2], [1, 1]]);
  assert.deepEqual(batch.items.map((i) => i.key), ['1:1', '1:2']);
  assert.equal(batch.status, 'running');
  assert.equal(batch.qualityPolicy, 'preferred');
  assert.equal(batch.skipExisting, true);
});

test('an empty request is finished at once, not running forever', () => {
  const batch = make([]);
  assert.equal(batch.status, 'finished');
  assert.equal(summarise(batch).finished, true);
});

test('an unknown quality policy falls back to preferred', () => {
  assert.equal(make([[1, 1]], { qualityPolicy: 'bogus' }).qualityPolicy, 'preferred');
  assert.equal(make([[1, 1]], { qualityPolicy: 'exact' }).qualityPolicy, 'exact');
});

test('preferred: the target, then nearest below, then unstated, then nearest above', () => {
  const s4k = src('4k', 2160);
  const s1080 = src('1080', 1080);
  const s720a = src('720a', 720);
  const s720b = src('720b', 720);
  const s480 = src('480', 480);
  const unknown = src('unknown', 0);
  assert.equal(pickSource([s4k, s480, s1080], 1080).source, s1080);
  // Nearest below wins over a better-ranked lower one; rank breaks the tie.
  assert.equal(pickSource([s480, s720a, s720b, s4k], 1080).source, s720a);
  assert.equal(pickSource([s4k, unknown], 1080).source, unknown);
  assert.equal(pickSource([s4k], 1080).source, s4k, 'an episode with any source is never skipped');
});

test('no target takes the ranked best whatever the policy', () => {
  const a = src('a', 480);
  assert.equal(pickSource([a, src('b', 2160)], 0, 'exact').source, a);
  assert.equal(pickSource([a], undefined, 'minimum').source, a);
});

test('strict policies never break the limit and never take unstated quality', () => {
  const list = [src('4k', 2160), src('unknown', 0), src('480', 480)];
  assert.equal(pickSource(list, 1080, 'maximum').source?.title, '480');
  assert.equal(pickSource(list, 1080, 'minimum').source?.title, '4k');
  const exact = pickSource(list, 1080, 'exact');
  assert.equal(exact.source, null);
  assert.match(exact.reason ?? '', /No 1080p source \(found 4K, 480p; 1 with no stated quality\)/);
  assert.equal(pickSource([src('4k', 2160), src('u', 0)], 720, 'maximum').source, null);
  assert.equal(pickSource([src('480', 480), src('u', 0)], 720, 'minimum').source, null);
});

test('no sources gives a reason, not a crash', () => {
  assert.equal(pickSource([], 1080).source, null);
  assert.equal(pickSource(undefined, 1080, 'exact').reason, 'No source was found for this episode.');
});

test('existing downloads are matched by series and episode, not address', () => {
  const batch = make([[1, 1]]);
  const item = batch.items[0];
  const task = (state: string, extra: object = {}) => ({ parentId: 'show://1', seasonNumber: 1, episodeNumber: 1, state, ...extra });
  assert.equal(existingReason(batch, item, []), null);
  assert.equal(existingReason(batch, item, [task('Completed')]), 'Already downloaded.');
  assert.equal(existingReason(batch, item, [task('Downloading')]), 'Already in Downloads.');
  assert.equal(existingReason(batch, item, [task('Paused')]), 'Already in Downloads, paused.');
  // A completed variant beats an active one, whatever the order.
  assert.equal(existingReason(batch, item, [task('Queued'), task('Completed')]), 'Already downloaded.');
  // Failed or missing files are looked up again: the viewer asked for them.
  assert.equal(existingReason(batch, item, [task('Failed'), task('File missing')]), null);
  assert.equal(existingReason(batch, item, [task('Completed', { parentId: 'other://2' })]), null);
  assert.equal(existingReason(batch, item, [task('Completed', { episodeNumber: 2 })]), null);
  assert.equal(
    existingReason(batch, item, [task('Completed', { parentId: undefined, parentMediaUrl: 'show://1' })]),
    'Already downloaded.'
  );
});

test('an unnumbered episode is matched by its own address', () => {
  const batch = createBatch(
    { parentUrl: 'show://1', title: 'Show', episodes: [{ url: 'ep://special' }] },
    { id: 'b', now: 1 }
  );
  assert.equal(batch.items[0].key, 'url:ep://special');
  assert.equal(existingReason(batch, batch.items[0], [{ mediaUrl: 'ep://special', state: 'Completed' }]), 'Already downloaded.');
  assert.equal(existingReason(batch, batch.items[0], [{ mediaUrl: 'ep://other', state: 'Completed' }]), null);
});

test('next items come from the oldest running batch, in order, up to the limit', () => {
  const older = make([[1, 1], [1, 2]]);
  const newer = createBatch(request([[2, 1]]), { id: 'b2', now: 2000 });
  const paused = createBatch(request([[3, 1]]), { id: 'b3', now: 500 });
  pauseBatch(paused, 600);
  older.items[0].state = 'resolving';
  const picked = nextItems([newer, older, paused], 2).map(({ batch, item }) => `${batch.id}:${item.key}`);
  assert.deepEqual(picked, ['b1:1:2', 'b2:2:1']);
  assert.deepEqual(nextItems([older], 0), []);
});

test('a batch finishes once every episode has an outcome', () => {
  const batch = make([[1, 1], [1, 2]]);
  batch.items[0].state = 'queued';
  assert.equal(settleBatch(batch, 2000), false);
  batch.items[1].state = 'unavailable';
  assert.equal(settleBatch(batch, 2000), true);
  assert.equal(batch.status, 'finished');
  assert.equal(batch.finishedAt, 2000);
});

test('cancel stops lookups but leaves queued episodes alone', () => {
  const batch = make([[1, 1], [1, 2], [1, 3]]);
  batch.items[0].state = 'queued';
  batch.items[1].state = 'resolving';
  cancelBatch(batch, 3000);
  assert.deepEqual(batch.items.map((i) => i.state), ['queued', 'cancelled', 'cancelled']);
  assert.equal(summarise(batch).cancelled, true);
});

test('pause returns an in-flight lookup to pending; resume runs again', () => {
  const batch = make([[1, 1]]);
  batch.items[0].state = 'resolving';
  assert.equal(pauseBatch(batch, 10), true);
  assert.equal(batch.items[0].state, 'pending');
  assert.equal(pauseBatch(batch, 11), false, 'already paused');
  assert.equal(resumeBatch(batch, 12), true);
  assert.equal(batch.status, 'running');
});

test('resuming a batch with nothing left finishes it', () => {
  const batch = make([[1, 1]]);
  pauseBatch(batch, 10);
  batch.items[0].state = 'queued';
  resumeBatch(batch, 12);
  assert.equal(batch.status, 'finished');
});

test('retry looks up again only episodes with no download', () => {
  const batch = make([[1, 1], [1, 2], [1, 3], [1, 4]]);
  batch.items[0].state = 'queued';
  batch.items[1].state = 'unavailable';
  batch.items[1].reason = 'No 1080p source.';
  batch.items[2].state = 'failed';
  batch.items[3].state = 'skipped';
  batch.status = 'finished';
  batch.finishedAt = 5;
  assert.equal(retryBatch(batch, 9, new Set(['1:3'])), 1);
  assert.deepEqual(batch.items.map((i) => i.state), ['queued', 'unavailable', 'pending', 'skipped']);
  assert.equal(batch.status, 'running');
  assert.equal(batch.finishedAt, undefined);
  assert.equal(retryBatch(batch, 10), 1);
  assert.equal(batch.items[1].reason, undefined);
  assert.equal(retryBatch(batch, 11), 0, 'nothing left to retry');
});

test('after a restart, an interrupted lookup is pending again', () => {
  const batch = make([[1, 1], [1, 2]]);
  batch.items[0].state = 'resolving';
  batch.items[1].state = 'queued';
  const back = recoverBatch(JSON.parse(JSON.stringify(batch)));
  assert.deepEqual(back.items.map((i) => i.state), ['pending', 'queued']);
});

test('the summary counts every state and lists problems', () => {
  const batch = make([[1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6]]);
  const states = ['queued', 'skipped', 'unavailable', 'failed', 'resolving', 'pending'] as const;
  states.forEach((state, i) => {
    batch.items[i].state = state;
  });
  batch.items[2].reason = 'No 1080p source.';
  const s = summarise(batch);
  assert.equal(s.total, 6);
  assert.equal(s.resolved, 4);
  assert.equal(s.queued, 1);
  assert.equal(s.skipped, 1);
  assert.equal(s.failed, 2);
  assert.equal(s.pending, 1);
  assert.deepEqual(s.resolving, ['S01E05']);
  assert.equal(s.currentEpisode, 'S01E05');
  assert.deepEqual(s.failures.map((f) => [f.key, f.reason]), [['1:3', 'No 1080p source.'], ['1:4', 'No source.']]);
});

test('pruning keeps running batches and the newest finished ones', () => {
  const day = 24 * 60 * 60 * 1000;
  const mk = (id: string, status: DownloadBatch['status'], finishedAt?: number) =>
    ({ ...make([[1, 1]]), id, status, finishedAt, updatedAt: finishedAt ?? 0 }) as DownloadBatch;
  const now = 100 * day;
  const batches = [
    mk('run', 'running'),
    mk('paused', 'paused'),
    mk('new', 'finished', now - day),
    mk('mid', 'cancelled', now - 2 * day),
    mk('old', 'finished', now - 30 * day),
  ];
  assert.deepEqual(pruneBatches(batches, now).map((b) => b.id), ['run', 'paused', 'new', 'mid']);
  assert.deepEqual(pruneBatches(batches, now, 1).map((b) => b.id), ['run', 'paused', 'new']);
  assert.deepEqual(pruneBatches([], now), []);
});

const named = (title: string, resolution: number, languages: string[] = []): TorrentResult =>
  ({ title, infoHash: title, directUrl: `https://x/${encodeURIComponent(title)}`, parsed: { resolution, languages } }) as unknown as TorrentResult;

test('a language is chosen before quality, then quality inside it', () => {
  const en1080 = named('Show S01E01 1080p WEB', 1080);
  const hi720 = named('Show S01E01 720p Hindi', 720);
  const hi480 = named('Show S01E01 480p Hindi', 480);
  const choice = pickSource([en1080, hi480, hi720], 1080, 'preferred', 'hi');
  assert.equal(choice.source, hi720, 'the nearest Hindi quality, not the English 1080p');
  assert.equal(choice.note, undefined);
});

test('prefer: no source in the language takes another one and says so', () => {
  const en = named('Show S01E01 1080p WEB', 1080);
  const choice = pickSource([en], 1080, 'preferred', 'hi', 'prefer');
  assert.equal(choice.source, en);
  assert.match(choice.note ?? '', /No Hindi source/);
});

test('only: no source in the language leaves the episode unavailable, with the reason', () => {
  const en = named('Show S01E01 1080p WEB', 1080);
  const choice = pickSource([en], 1080, 'preferred', 'hi', 'only');
  assert.equal(choice.source, null);
  assert.match(choice.reason ?? '', /No Hindi source among 1/);
});

test('only: a strict quality inside the language names the language in its reason', () => {
  const hi720 = named('Show S01E01 720p Hindi', 720);
  const en1080 = named('Show S01E01 1080p', 1080);
  const choice = pickSource([hi720, en1080], 1080, 'exact', 'hi', 'only');
  assert.equal(choice.source, null);
  assert.match(choice.reason ?? '', /^No Hindi 1080p source/);
  // `prefer` lets the other language meet the strict quality instead.
  const prefer = pickSource([hi720, en1080], 1080, 'exact', 'hi', 'prefer');
  assert.equal(prefer.source, en1080);
  assert.match(prefer.note ?? '', /at this quality/);
});

test('any language leaves the quality rules as they were', () => {
  const a = named('a', 1080);
  const b = named('b 720p Hindi', 720);
  assert.equal(pickSource([b, a], 1080, 'preferred', 'all').source, a);
  assert.equal(pickSource([b, a], 1080).source, a);
});

test('a batch keeps its language and each episode its own, and drops unknown values', () => {
  const batch = createBatch(
    {
      parentUrl: 'show://1',
      title: 'Show',
      language: 'hi',
      languagePolicy: 'only',
      episodes: [
        { url: 'ep://1/1', season: 1, episode: 1, language: 'en' },
        { url: 'ep://1/2', season: 1, episode: 2, language: 'klingon' as never },
        { url: 'ep://1/3', season: 1, episode: 3, language: 'all' },
      ],
    },
    { id: 'b', now: 1 }
  );
  assert.equal(batch.language, 'hi');
  assert.equal(batch.languagePolicy, 'only');
  assert.deepEqual(batch.items.map((i) => i.language), ['en', undefined, 'all']);
  const progress = summarise(batch);
  assert.equal(progress.language, 'hi');
  assert.equal(progress.languagePolicy, 'only');
  // A run asking for any language stores none, so older batches read the same.
  assert.equal(make([[1, 1]], { language: 'all' }).language, undefined);
});

test('queued episodes with a note are listed for the viewer', () => {
  const batch = make([[1, 1], [1, 2]]);
  batch.items[0].state = 'queued';
  batch.items[0].note = 'No Hindi source; took another language.';
  batch.items[1].state = 'queued';
  const progress = summarise(batch);
  assert.deepEqual(progress.notes, [{ episode: 'S01E01', note: 'No Hindi source; took another language.', key: '1:1' }]);
});
