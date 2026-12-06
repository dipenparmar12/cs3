// Windows, from desktop: bun scripts/compare-torrent-clients.mts <qbittorrent.exe>
// Private, generated payload and a local HTTP web seed. No public torrent is used.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { access, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';
import createTorrent from 'create-torrent';
import { TorrentEngine } from '../electron/torrent/torrentEngine';

const qbittorrent = process.argv[2];
if (!qbittorrent) throw new Error('Pass the path to qbittorrent.exe.');
await access(qbittorrent);
const root = await mkdtemp(join(tmpdir(), 'cs3-torrent-benchmark-'));
const bytes = randomBytes(8 * 1024 * 1024);
const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex');
const expected = hash(bytes);
let torrent: Buffer;
let started = 0;
let firstRequest = 0;
const seed = createServer((req, res) => {
  if (req.url === '/test.torrent') { res.end(torrent); return; }
  if (req.url !== '/sample.mp4') { res.writeHead(404).end(); return; }
  if (!firstRequest) firstRequest = performance.now() - started;
  const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
  const from = range ? Number(range[1]) : 0;
  const to = range?.[2] ? Math.min(Number(range[2]), bytes.length - 1) : bytes.length - 1;
  const data = bytes.subarray(from, to + 1);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', data.length);
  if (range) res.writeHead(206, { 'Content-Range': 'bytes ' + from + '-' + to + '/' + bytes.length });
  setTimeout(() => res.end(req.method === 'HEAD' ? undefined : data), 40);
});
await new Promise<void>(done => seed.listen(0, '127.0.0.1', done));
const address = seed.address();
if (!address || typeof address === 'string') throw new Error('Expected an HTTP listener.');
const url = 'http://127.0.0.1:' + address.port;
let qbt: ReturnType<typeof spawn> | undefined;
const engine = new TorrentEngine({ downloadPath: join(root, 'cs3'), statePath: join(root, 'state'), httpMetadataCache: false });
try {
  torrent = await promisify(createTorrent)(bytes, {
    name: 'sample.mp4', private: true, announceList: [], urlList: [url + '/sample.mp4'], pieceLength: 256 * 1024,
  });
  const torrentPath = join(root, 'test.torrent');
  await writeFile(torrentPath, torrent);
  started = performance.now();
  const stream = await engine.startStream({ torrentId: url + '/test.torrent' });
  const metadataMs = performance.now() - started;
  const response = await fetch(stream.streamUrl, { signal: AbortSignal.timeout(25_000) });
  assert.ok(response.body);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let firstByteMs = 0;
  for (;;) {
    const part = await reader.read();
    if (part.done) break;
    if (!firstByteMs) firstByteMs = performance.now() - started;
    chunks.push(part.value);
  }
  assert.equal(hash(Buffer.concat(chunks)), expected);
  console.log(JSON.stringify({ client: 'CloudStream', metadataMs, firstRequestMs: firstRequest, firstByteMs, completeMs: performance.now() - started }));
  const download = await engine.startStream({ torrentId: stream.infoHash, fileIndex: stream.fileIndex, mode: 'download' });
  await engine.setDownloadPaused(stream.infoHash, download.fileIndex, true);
  assert.equal((await engine.getStats(stream.infoHash, download.fileIndex))?.isPaused, true);
  assert.equal((await engine.getStats(stream.infoHash))?.isPaused, false);
  await engine.setDownloadPaused(stream.infoHash, download.fileIndex, false);
  assert.equal((await engine.getStats(stream.infoHash, download.fileIndex))?.isPaused, false);
  await engine.stopStream(stream.infoHash);
  await engine.stopDownload(stream.infoHash, download.fileIndex, true);

  const save = join(root, 'qbt-media');
  await mkdir(save);
  firstRequest = 0;
  started = performance.now();
  qbt = spawn(resolve(qbittorrent), ['--profile=' + join(root, 'qbt'), '--confirm-legal-notice', '--no-splash',
    '--save-path=' + save, '--sequential', '--first-and-last', '--skip-dialog=true', torrentPath], { windowsHide: true });
  const file = join(save, 'sample.mp4');
  while (performance.now() - started < 25_000) {
    if (await stat(file).then(entry => entry.size === bytes.length, () => false) &&
        await readFile(file).then(data => hash(data) === expected, () => false)) {
      console.log(JSON.stringify({ client: 'qBittorrent', firstRequestMs: firstRequest, completeMs: performance.now() - started }));
      break;
    }
    await wait(50);
  }
  assert.equal(hash(await readFile(file)), expected);
} finally {
  if (qbt && qbt.exitCode === null) {
    const exited = new Promise(done => qbt!.once('exit', done));
    qbt.kill();
    await exited;
  }
  await engine.destroy();
  seed.closeAllConnections();
  seed.close();
  await rm(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
}
