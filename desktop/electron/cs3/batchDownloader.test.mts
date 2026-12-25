import { test } from 'node:test';
import assert from 'node:assert/strict';

import { BatchDownloader, BATCH_STORE_KEY, type BatchSourceQuery } from './batchDownloader.ts';
import type { BatchProgress } from './batchPlan.ts';
import type { DownloadTask, DownloadRequestResult } from '../../src/types/download.ts';
import type { TorrentResult } from '../../src/types/torrent.ts';
import { runAsProfile, currentProfileId } from '../profiles/profileContext.ts';

/**
 * The batch orchestration, against a fake source lookup, download queue and
 * store. Real timers with no spacing: every wait here is a microtask or a
 * zero-length timeout, so the suite runs in milliseconds.
 */

const src = (name: string, resolution = 1080): TorrentResult =>
  ({
    title: name,
    infoHash: name,
    directUrl: `https://cdn/${name}.mp4`,
    indexerName: 'Prov',
    providerName: 'Prov',
    parsed: { resolution, languages: [], audioCodecs: [] },
  }) as unknown as TorrentResult;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}
const deferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
async function until(check: () => boolean, label = 'condition'): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await tick();
  }
  assert.fail(`timed out waiting for ${label}`);
}

function harness(options: { concurrency?: number; tasks?: Partial<DownloadTask>[] } = {}) {
  const lookups: Array<{ query: BatchSourceQuery; answer: Deferred<{ sources: TorrentResult[]; emptyReason?: string }>; signal?: AbortSignal; profile: string }> = [];
  const requested: DownloadTask[] = [];
  const tasks: Partial<DownloadTask>[] = [...(options.tasks ?? [])];
  const saved: unknown[] = [];
  let stored: unknown = null;
  const progress: BatchProgress[] = [];

  const content = {
    getSources(query: BatchSourceQuery, _?: undefined, opts?: { signal?: AbortSignal }) {
      const answer = deferred<{ sources: TorrentResult[]; emptyReason?: string }>();
      lookups.push({ query, answer, signal: opts?.signal, profile: currentProfileId() });
      return answer.promise;
    },
  };
  const downloads = {
    getTasks: () => tasks as DownloadTask[],
    async request(task: DownloadTask): Promise<DownloadRequestResult> {
      requested.push(task);
      tasks.push({ ...task, state: 'Queued' as DownloadTask['state'] });
      return { ok: true, action: 'started', taskId: task.id, message: 'Download started' };
    },
  };
  const store = {
    getObject<T>(key: string, fallback: T | null = null): T | null {
      return key === BATCH_STORE_KEY && stored ? (JSON.parse(JSON.stringify(stored)) as T) : fallback;
    },
    setObject<T>(key: string, value: T) {
      if (key !== BATCH_STORE_KEY) return;
      stored = JSON.parse(JSON.stringify(value));
      saved.push(stored);
    },
  };
  const batcher = new BatchDownloader(content, downloads, store, {
    concurrency: options.concurrency ?? 2,
    spacingMs: 0,
    saveDelayMs: 0,
  });
  batcher.setNotifier((p) => progress.push(p));
  return { batcher, lookups, requested, tasks, saved, store, progress, stored: () => stored };
}

const season = (count: number, extra: object = {}) => ({
  parentUrl: 'show://1',
  title: 'Show',
  providerName: 'Prov',
  episodes: Array.from({ length: count }, (_, i) => ({ url: `ep://1/${i + 1}`, season: 1, episode: i + 1 })),
  ...extra,
});

test('start answers at once and looks up a few episodes at a time', async () => {
  const h = harness({ concurrency: 2 });
  const first = h.batcher.start(season(5));
  assert.equal(first.total, 5);
  assert.equal(first.finished, false);
  await until(() => h.lookups.length === 2, 'two lookups');
  await tick();
  assert.equal(h.lookups.length, 2, 'never more than the limit at once');

  h.lookups[0].answer.resolve({ sources: [src('e1')] });
  await until(() => h.lookups.length === 3, 'third lookup after first answers');
  assert.equal(h.requested.length, 1, 'the first episode is queued before the rest are found');
  for (let i = 1; i < 5; i++) {
    await until(() => h.lookups.length > i, `lookup ${i}`);
    h.lookups[i].answer.resolve({ sources: [src(`e${i + 1}`)] });
  }
  await until(() => h.batcher.getBatches()[0].finished, 'batch finished');
  const done = h.batcher.getBatches()[0];
  assert.equal(done.queued, 5);
  assert.equal(done.status, 'finished');
  // Each episode resolved its own sources, asked by its own address.
  assert.deepEqual(h.lookups.map((l) => [l.query.mediaUrl, l.query.episode]), [1, 2, 3, 4, 5].map((n) => [`ep://1/${n}`, n]));
  assert.deepEqual(h.requested.map((t) => t.episodeNumber), [1, 2, 3, 4, 5]);
  assert.equal(new Set(h.requested.map((t) => t.id)).size, 5, 'five distinct downloads');
});

test('a strict quality policy marks an episode unavailable instead of breaking it', async () => {
  const h = harness({ concurrency: 1 });
  h.batcher.start(season(1, { maxResolution: 1080, qualityPolicy: 'exact' }));
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [src('a', 720), src('b', 2160)] });
  await until(() => h.batcher.getBatches()[0].finished);
  const s = h.batcher.getBatches()[0];
  assert.equal(h.requested.length, 0);
  assert.equal(s.failed, 1);
  assert.match(s.failures[0].reason, /No 1080p source/);
});

test('episodes already downloaded or queued are skipped without a lookup', async () => {
  const h = harness({
    concurrency: 1,
    tasks: [
      { parentId: 'show://1', seasonNumber: 1, episodeNumber: 1, state: 'Completed' as DownloadTask['state'] },
      { parentId: 'show://1', seasonNumber: 1, episodeNumber: 2, state: 'Failed' as DownloadTask['state'] },
    ],
  });
  h.batcher.start(season(2));
  await until(() => h.lookups.length === 1);
  assert.equal(h.lookups[0].query.episode, 2, 'a failed download is looked up again');
  h.lookups[0].answer.resolve({ sources: [src('e2')] });
  await until(() => h.batcher.getBatches()[0].finished);
  const s = h.batcher.getBatches()[0];
  assert.equal(s.skipped, 1);
  assert.equal(s.queued, 1);
});

test('cancel aborts lookups in flight and queues nothing more', async () => {
  const h = harness({ concurrency: 2 });
  const { batchId } = h.batcher.start(season(4));
  await until(() => h.lookups.length === 2);
  assert.equal(h.batcher.cancel(batchId), true);
  assert.equal(h.lookups[0].signal?.aborted, true);
  h.lookups[0].answer.resolve({ sources: [src('late')] });
  await tick();
  await tick();
  assert.equal(h.requested.length, 0, 'a late answer after cancel queues nothing');
  assert.equal(h.lookups.length, 2, 'no new lookups');
  const s = h.batcher.getBatches()[0];
  assert.equal(s.cancelled, true);
  assert.equal(s.cancelledCount, 4);
  assert.equal(h.batcher.cancel(batchId), false, 'cancelling twice does nothing');
});

test('pause stops new lookups; resume continues from where it was', async () => {
  const h = harness({ concurrency: 1 });
  const { batchId } = h.batcher.start(season(3));
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [src('e1')] });
  await until(() => h.lookups.length === 2);
  assert.equal(h.batcher.pause(batchId), true);
  h.lookups[1].answer.resolve({ sources: [src('e2-late')] });
  await tick();
  await tick();
  assert.equal(h.requested.length, 1, 'the answer that arrived after pause was dropped');
  assert.equal(h.batcher.getBatches()[0].status, 'paused');
  assert.equal(h.batcher.getBatches()[0].pending, 2);

  assert.equal(h.batcher.resume(batchId), true);
  await until(() => h.lookups.length === 3);
  assert.equal(h.lookups[2].query.episode, 2, 'episode 2 is looked up again');
  h.lookups[2].answer.resolve({ sources: [src('e2')] });
  await until(() => h.lookups.length === 4);
  h.lookups[3].answer.resolve({ sources: [src('e3')] });
  await until(() => h.batcher.getBatches()[0].finished);
  assert.deepEqual(h.requested.map((t) => t.episodeNumber), [1, 2, 3]);
});

test('retry looks up only the episodes that got no download', async () => {
  const h = harness({ concurrency: 1 });
  const { batchId } = h.batcher.start(season(2));
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [], emptyReason: 'The provider listed nothing.' });
  await until(() => h.lookups.length === 2);
  h.lookups[1].answer.reject(new Error('timed out'));
  await until(() => h.batcher.getBatches()[0].finished);
  let s = h.batcher.getBatches()[0];
  assert.equal(s.failed, 2);
  assert.deepEqual(s.failures.map((f) => f.reason), ['The provider listed nothing.', 'timed out']);

  assert.equal(h.batcher.retry(batchId, ['1:2']), 1);
  await until(() => h.lookups.length === 3);
  assert.equal(h.lookups[2].query.episode, 2);
  h.lookups[2].answer.resolve({ sources: [src('e2')] });
  await until(() => h.batcher.getBatches()[0].finished);
  s = h.batcher.getBatches()[0];
  assert.equal(s.queued, 1);
  assert.equal(s.failed, 1);
});

test('a batch survives a restart and carries on with what was left', async () => {
  const h = harness({ concurrency: 1 });
  h.batcher.start(season(3));
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [src('e1')] });
  await until(() => h.lookups.length === 2);
  // Quit while episode 2 is being looked up.
  h.batcher.dispose();
  const kept = h.stored() as Array<{ items: Array<{ state: string }> }>;
  assert.deepEqual(kept[0].items.map((i) => i.state), ['queued', 'resolving', 'pending']);

  const lookups: BatchSourceQuery[] = [];
  const next = new BatchDownloader(
    {
      async getSources(query: BatchSourceQuery) {
        lookups.push(query);
        return { sources: [src(`r${query.episode}`)] };
      },
    },
    {
      getTasks: () => h.tasks as DownloadTask[],
      async request(task: DownloadTask) {
        h.requested.push(task);
        return { ok: true, action: 'started', taskId: task.id, message: '' };
      },
    },
    h.store,
    { spacingMs: 0, saveDelayMs: 0 }
  );
  next.load();
  await until(() => next.getBatches()[0]?.finished === true, 'resumed batch finished');
  assert.deepEqual(lookups.map((q) => q.episode), [2, 3], 'only what was left, not episode 1 again');
  assert.equal(next.getBatches()[0].queued, 3);
  next.dispose();
});

test('resumed work runs as the profile that started the batch', async () => {
  const h = harness({ concurrency: 1 });
  runAsProfile('kid', () => h.batcher.start(season(1)));
  await until(() => h.lookups.length === 1);
  assert.equal(h.lookups[0].profile, 'kid');
  h.lookups[0].answer.resolve({ sources: [src('e1')] });
  await until(() => h.batcher.getBatches()[0].finished);
  h.batcher.dispose();
});

test('dismiss forgets only finished batches', async () => {
  const h = harness({ concurrency: 1 });
  const { batchId } = h.batcher.start(season(1));
  assert.equal(h.batcher.dismiss(batchId), false, 'a running batch stays');
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [src('e1')] });
  await until(() => h.batcher.getBatches()[0].finished);
  assert.equal(h.batcher.dismiss(batchId), true);
  assert.deepEqual(h.batcher.getBatches(), []);
  h.batcher.flush();
  assert.deepEqual(h.stored(), []);
});

test('a download the queue refuses is reported, not counted as queued', async () => {
  const h = harness({ concurrency: 1 });
  const refusing = new BatchDownloader(
    { getSources: async () => ({ sources: [src('e1')] }) },
    {
      getTasks: () => [],
      request: async () => ({ ok: false, action: 'started', message: 'Disk full', error: 'No space left' }),
    },
    null,
    { spacingMs: 0 }
  );
  refusing.start(season(1));
  await until(() => refusing.getBatches()[0].finished);
  const s = refusing.getBatches()[0];
  assert.equal(s.queued, 0);
  assert.equal(s.failures[0].reason, 'No space left');
  refusing.dispose();
  h.batcher.dispose();
});

test("an episode's own language outranks the run's, and a fallback is noted on the run", async () => {
  const named = (name: string, languages: string[]) =>
    ({ ...src(name), parsed: { resolution: 1080, languages, audioCodecs: [] } }) as unknown as TorrentResult;
  const h = harness({ concurrency: 1 });
  const run = season(2, { language: 'hi', languagePolicy: 'prefer' });
  run.episodes[1] = { ...run.episodes[1], language: 'en' } as (typeof run.episodes)[number];
  h.batcher.start(run);
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [named('e1-english', ['en'])] });
  await until(() => h.lookups.length === 2);
  h.lookups[1].answer.resolve({ sources: [named('e2-hindi', ['hi']), named('e2-english', ['en'])] });
  await until(() => h.batcher.getBatches()[0].finished);
  assert.deepEqual(h.requested.map((t) => JSON.stringify(t).includes('e2-english') || JSON.stringify(t).includes('e1-english')), [true, true], 'episode 2 asked for English and got it over the Hindi copy');
  const done = h.batcher.getBatches()[0];
  assert.equal(done.notes.length, 1, 'only episode 1 had no Hindi copy');
  assert.match(done.notes[0].note, /No Hindi source/);
});

test('a search that paused without the language asked for goes on, and no further than it has to', async () => {
  const named = (name: string, languages: string[]) => ({ ...src(name), parsed: { resolution: 1080, languages, audioCodecs: [] } }) as unknown as TorrentResult;
  const h = harness({ concurrency: 1 });
  h.batcher.start(season(1, { language: 'hi', languagePolicy: 'only' }));
  const paused = { stoppedBy: 'enough' };
  await until(() => h.lookups.length === 1);
  h.lookups[0].answer.resolve({ sources: [named('english', ['en'])], walk: paused } as never);
  await until(() => h.lookups.length === 2);
  assert.equal(h.lookups[1].query.continuation, 'more');
  h.lookups[1].answer.resolve({ sources: [named('hindi', ['hi'])], walk: paused } as never);
  await until(() => h.batcher.getBatches()[0].finished);
  assert.equal(h.lookups.length, 2);
  assert.match(JSON.stringify(h.requested[0]), /hindi/);
});
