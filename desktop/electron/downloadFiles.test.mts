/**
 * Where downloads land, and what restarting, replacing and removing do to the
 * files (issue #110). The real service and downloader, against a real server.
 *
 *   node --experimental-strip-types --test electron/downloadFiles.test.mts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { freshUserData } from './testing/mainProcess.mts';
import type { Aria2Engine } from './aria2Engine';
import type { DownloadTask } from '../src/types/download';

const { DownloadService } = await import('./downloadService.ts');
const { DatastoreManager } = await import('./datastore.ts');
const { configureAppStorage } = await import('./storage/appStorage.ts').then((m) => m as unknown as { configureAppStorage?: (paths: unknown) => void });
const { MediaDownloadResolver } = await import('./mediaDownloadResolver.ts');
const { DownloadState } = await import('../src/types/download.ts');
void configureAppStorage;

/** `/v1/…` is one version of every file, `/v2/…` another. `slow` holds the second half back. */
const body = { v1: Buffer.alloc(200_000, 'a'), v2: Buffer.alloc(260_000, 'b') };
const gate = { slow: false, broken: false };
const server = http.createServer((req, res) => {
  const data = req.url!.startsWith('/v2') ? body.v2 : body.v1;
  if (gate.broken) return void res.writeHead(404).end();
  const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0);
  res.writeHead(from ? 206 : 200, { 'content-length': data.length - from });
  const half = Math.floor(data.length / 2);
  if (!gate.slow || from >= half) return void res.end(data.subarray(from));
  res.write(data.subarray(from, half));
  const wait = setInterval(() => { if (!gate.slow) { clearInterval(wait); res.end(data.subarray(half)); } }, 10);
  res.on('close', () => clearInterval(wait));
});
await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
after(() => server.close());

function app(t: TestContext) {
  gate.slow = gate.broken = false;
  const folder = path.join(freshUserData(), 'Downloads');
  t.mock.method(MediaDownloadResolver.prototype, 'getDefaultDirectory', () => folder);
  const engine = { isRunning: () => false, stop: async () => {} } as unknown as Aria2Engine;
  const service = new DownloadService(new DatastoreManager(), engine);
  t.after(() => service.stop());
  const task = (more: Partial<DownloadTask> = {}): DownloadTask => ({
    id: '', parentId: 'tt1', title: 'Film', year: 2014, targetFilePath: '', headers: {}, bytesDownloaded: 0, totalBytes: 0,
    downloadSpeed: 0, etaSeconds: 0, state: DownloadState.Queued, providerName: 'A', createdTime: 0, resolution: 1080,
    link: { source: 'A', name: 'Film', url: `${base}/v1/film.mkv`, referer: '', quality: 1080 }, ...more,
  } as DownloadTask);
  const episode = (n: number, more: Partial<DownloadTask> = {}) =>
    task({ title: `Show - Part ${n}`, parentTitle: 'Show', episodeTitle: `Part ${n}`, seasonNumber: 1, episodeNumber: n, ...more });
  const get = (id: string) => service.getTasks().find((entry) => entry.id === id);
  const until = async (id: string, state: string, ms = 4000) => {
    for (const end = Date.now() + ms; get(id)?.state !== state;) {
      if (Date.now() > end) assert.fail(`${get(id)?.state} (${get(id)?.errorMessage}), not ${state}`);
      await pause(10);
    }
    return get(id)!;
  };
  const done = async (wanted: DownloadTask) => until((await service.request(wanted)).taskId!, DownloadState.Completed);
  const half = async (id: string) => {
    for (let i = 0; i < 300; i++) {
      const file = `${get(id)!.targetFilePath}.part`;
      if (fs.existsSync(file) && fs.statSync(file).size >= 90_000) return;
      await pause(10);
    }
    assert.fail('nothing arrived');
  };
  /** Everything under the download folder, as `Folder/File`. */
  const files = () => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true, withFileTypes: true }) : [])
    .filter((entry) => entry.isFile()).map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
  const media = () => files().filter((name) => !name.includes('.info.'));
  const starts = (file: string) => fs.readFileSync(file, 'latin1')[0];
  return { service, folder, task, episode, get, until, done, half, files, media, starts };
}

test('a season is one folder, and each file has its own info files', async (t) => {
  const { done, episode, files } = app(t);
  await done(episode(1));
  await done(episode(2, { resolution: 720 }));
  assert.deepEqual(files(), ['S01E01 - Part 1 - 1080p - A', 'S01E02 - Part 2 - 720p - A']
    .flatMap((name) => ['.info.json', '.info.txt', '.mkv'].map((ext) => `Show/Show - ${name}${ext}`)));
});

test('two copies that would have one name do not share a file, nor an info file', async (t) => {
  const { service, task, until, media } = app(t);
  const link = (name: string, url: string) => ({ source: 'A', name, url: base + url, referer: '', quality: 1080 });
  const first = await service.request(task({ link: link('Film.Extended', '/v1/film.mkv') }));
  const second = await service.request(task({ link: link('Film.Theatrical', '/v2/film.mp4') }));
  await until(first.taskId!, DownloadState.Completed);
  await until(second.taskId!, DownloadState.Completed);
  assert.deepEqual(media(), ['Film (2014)/Film (2014) - 1080p - A (2).mp4', 'Film (2014)/Film (2014) - 1080p - A.mkv']);
});

test('a finished film removed from the list is not written over', async (t) => {
  const { service, task, done, media, starts } = app(t);
  const kept = await done(task());
  await service.remove(kept.id);
  const again = await done(task({ link: { ...task().link, url: `${base}/v2/film.mkv` } }));
  assert.equal(media().length, 2);
  assert.equal(starts(kept.targetFilePath) + starts(again.targetFilePath), 'ab');
  assert.equal(service.preview(task({ providerName: 'B' })).targetPath.endsWith('Film (2014) - 1080p - B.mkv'), true);
});

test('two series of one name get a folder each, also after the first left the list', async (t) => {
  const { service, episode, done, media } = app(t);
  const old = await done(episode(1, { year: 1978, mediaUrl: 'old' }));
  await done(episode(1, { year: 2004, mediaUrl: 'new' }));
  await service.remove(old.id);
  await done(episode(2, { year: 2004, mediaUrl: 'new2' }));
  await done(episode(2, { year: 1978, mediaUrl: 'old2' }));
  assert.deepEqual([...new Set(media().map((name) => name.split('/')[0]))].sort(), ['Show', 'Show (2004)']);
  assert.equal(media().filter((name) => name.startsWith('Show (2004)/')).length, 2);
});

test('Replace: the old file stays until the new one is whole, then gives it its name', async (t) => {
  const { service, task, done, get, until, half, files, starts } = app(t);
  const film = await done(task());
  const place = film.targetFilePath;
  film.link.url = `${base}/v2/film.mkv`;
  gate.slow = true;
  assert.equal((await service.restart(film.id)).ok, true);
  await half(film.id);
  assert.equal(starts(place), 'a', 'still the old one');
  assert.equal(service.holdsPath(place), true, 'and nothing may clean it up');
  gate.slow = false;
  await until(film.id, DownloadState.Completed);
  assert.equal(get(film.id)!.targetFilePath, place);
  assert.equal(starts(place), 'b');
  assert.equal(get(film.id)!.replaces, undefined);
  assert.equal(files().length, 3, files().join());
});

test('Replace that fails or is given up leaves the file there was', async (t) => {
  const { service, task, done, get, until, half, media, starts } = app(t);
  const film = await done(task());
  const place = film.targetFilePath;
  gate.broken = true;
  await service.restart(film.id);
  await until(film.id, DownloadState.Failed);
  assert.equal(starts(place), 'a');
  gate.broken = false;
  gate.slow = true;
  await service.restart(film.id);
  await half(film.id);
  await service.remove(film.id);
  assert.deepEqual([get(film.id)?.state, get(film.id)?.targetFilePath, get(film.id)?.totalBytes], [DownloadState.Completed, place, 200_000]);
  assert.deepEqual(media(), ['Film (2014)/Film (2014) - 1080p - A.mkv']);
});

test('Keep both: a second entry and a second file; each is itself afterwards', async (t) => {
  const { service, task, done, get, until, media } = app(t);
  const film = await done(task());
  const { taskId } = await service.restart(film.id, true);
  assert.notEqual(taskId, film.id);
  const copy = await until(taskId!, DownloadState.Completed);
  assert.equal(media().length, 2);
  fs.rmSync(copy.targetFilePath);
  await service.checkFiles();
  assert.equal(copy.state, DownloadState.Missing);
  await service.resume(copy.id);
  await until(copy.id, DownloadState.Completed);
  assert.equal(media().length, 2, 'the missing copy came back in its place, not the other one');
  assert.equal(get(film.id)!.state, DownloadState.Completed);
});

test('Restart of an unfinished one starts from nothing', async (t) => {
  const { service, task, get, until, half, files, starts } = app(t);
  gate.slow = true;
  const { taskId } = await service.request(task());
  await half(taskId!);
  await service.pause(taskId!);
  get(taskId!)!.link.url = `${base}/v2/film.mkv`;
  gate.slow = false;
  await service.restart(taskId!);
  const film = await until(taskId!, DownloadState.Completed);
  const data = fs.readFileSync(film.targetFilePath);
  assert.equal(data.length, body.v2.length);
  assert.equal(data.includes('a'), false, 'nothing of the first attempt is in it');
  assert.equal(starts(film.targetFilePath), 'b');
  assert.equal(files().some((name) => name.endsWith('.part')), false);
});

test('Restart while it is running, twice in a row, ends in one whole file', async (t) => {
  const { service, task, until, half, media } = app(t);
  gate.slow = true;
  const { taskId } = await service.request(task());
  await half(taskId!);
  const both = [service.restart(taskId!), service.restart(taskId!)];
  gate.slow = false;
  await Promise.all(both);
  const film = await until(taskId!, DownloadState.Completed);
  await pause(100);
  assert.deepEqual(fs.readFileSync(film.targetFilePath), body.v1);
  assert.equal(media().length, 1);
});

test('Remove keeps the file; Remove and delete takes it, its info files and the empty folder', async (t) => {
  const { service, task, episode, done, folder, files } = app(t);
  const film = await done(task());
  await service.remove(film.id);
  assert.equal(files().length, 3);
  const one = await done(episode(1));
  const two = await done(episode(2));
  await service.remove(one.id, true);
  assert.equal(files().filter((name) => name.startsWith('Show/')).length, 3, 'the other episode is not touched');
  await service.remove(two.id, true);
  assert.equal(fs.existsSync(path.join(folder, 'Show')), false);
  assert.equal(fs.existsSync(folder), true);
});

test('a download from before the new layout stays where it is, and comes back there', async (t) => {
  const { service, task, done, folder, until } = app(t);
  const old = path.join(folder, 'Movies', 'Film', '1080p A', 'Film.mkv');
  const film = await done(task({ id: 'old', targetFilePath: old }));
  assert.equal(film.targetFilePath, old);
  fs.rmSync(old);
  await service.checkFiles();
  await service.resume(film.id);
  assert.equal((await until(film.id, DownloadState.Completed)).targetFilePath, old);
  await service.restart(film.id);
  assert.equal((await until(film.id, DownloadState.Completed)).targetFilePath, old);
  await service.remove(film.id, true);
  assert.deepEqual(fs.readdirSync(folder), []);
});

test('what is not in the list cannot be restarted', async (t) => {
  const { service } = app(t);
  assert.equal((await service.restart('nothing')).ok, false);
});

test('a long season is not sent to the window once for each episode, and its last state arrives', async (t) => {
  const { service, episode } = app(t);
  gate.slow = true;
  const sent: number[] = [];
  service.setProgressCallback((tasks) => sent.push(tasks.length));
  await Promise.all(Array.from({ length: 120 }, (_, i) => service.request(episode(i + 1))));
  assert.equal(sent[0], 1, 'the first is shown at once');
  await pause(400);
  assert.equal(sent.at(-1), 120);
  assert.ok(sent.length < 20, `${sent.length} times`);
});

test('Tidy: files from before the new layout move with what is beside them, and Undo puts them back', async (t) => {
  const { service, task, episode, done, folder, files } = app(t);
  const old = (...parts: string[]) => path.join(folder, 'Shows', ...parts);
  const one = await done(episode(1, { id: 'one', targetFilePath: old('Show - Part 1', '1080p A', 'Show.mkv') }));
  const two = await done(episode(2, { id: 'two', targetFilePath: old('Show - Part 2', '1080p A', 'Show.mkv') }));
  // Two in one folder, the name of the second beginning with the first's.
  const film = await done(task({ id: 'film', targetFilePath: path.join(folder, 'Movies', 'Film.mkv') }));
  await done(task({ id: 'cut', parentId: 'tt2', title: 'Film Cut', targetFilePath: path.join(folder, 'Movies', 'Film.Cut.mkv') }));
  fs.writeFileSync(old('Show - Part 1', '1080p A', 'Show.my own.srt'), 'mine');
  const before = files();

  const plan = service.tidyPlan();
  assert.deepEqual(plan.moves.map((m) => m.to.replaceAll('\\', '/')), [
    'Show/Show - S01E01 - Part 1 - 1080p - A.mkv', 'Show/Show - S01E02 - Part 2 - 1080p - A.mkv', 'Film (2014)/Film (2014) - 1080p - A.mkv', 'Film Cut (2014)/Film Cut (2014) - 1080p - A.mkv',
  ]);
  assert.deepEqual(files(), before, 'a plan moves nothing');

  assert.deepEqual(await service.tidy(), { moved: 4, stayed: [] });
  assert.ok(files().includes('Show/Show - S01E01 - Part 1 - 1080p - A.my own.srt'));
  assert.ok(files().includes('Film Cut (2014)/Film Cut (2014) - 1080p - A.info.json'));
  assert.ok(!files().some((file) => /^(Shows|Movies)\//.test(file)), files().join('\n'));
  assert.equal(files().length, before.length);
  const info = JSON.parse(fs.readFileSync(one.targetFilePath.replace('.mkv', '.info.json'), 'utf8'));
  assert.equal(info.download.targetFilePath, one.targetFilePath);
  assert.ok(fs.existsSync(two.targetFilePath) && fs.existsSync(film.targetFilePath));
  assert.deepEqual(service.tidyPlan().moves, [], 'a second time there is nothing to do');

  assert.deepEqual(await service.untidy(), { moved: 4, stayed: [] });
  assert.deepEqual(files(), before);
  assert.equal(one.targetFilePath, old('Show - Part 1', '1080p A', 'Show.mkv'));
});

test('Tidy leaves torrents, files elsewhere, and a file that cannot move, whole', async (t) => {
  const { service, task, done, folder, files } = app(t);
  const elsewhere = path.join(path.dirname(folder), 'Other', 'Film.mkv');
  await done(task({ id: 'far', targetFilePath: elsewhere }));
  const torrent = await done(task({ id: 'torrent', parentId: 'tt2', title: 'Second', targetFilePath: path.join(folder, 'Second.2014', 'second.mkv') }));
  torrent.link.url = 'magnet:?xt=urn:btih:0';
  const open = await done(task({ id: 'open', parentId: 'tt3', title: 'Third', targetFilePath: path.join(folder, 'Movies', 'third.mkv') }));
  const before = files();
  t.mock.method(fs.promises, 'rename', async () => { throw Object.assign(new Error('busy'), { code: 'EBUSY' }); });
  const plan = service.tidyPlan();
  assert.deepEqual([plan.moves.map((m) => m.id), plan.torrents, plan.elsewhere], [['open'], 1, 1]);
  assert.deepEqual(await service.tidy(), { moved: 0, stayed: ['third.mkv'] });
  assert.deepEqual(files(), before);
  assert.equal(open.targetFilePath, path.join(folder, 'Movies', 'third.mkv'));
  assert.ok(fs.existsSync(elsewhere));
});
