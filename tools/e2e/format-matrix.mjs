/**
 * Opens one sample of each format in the real app and checks that it plays.
 *
 * Unit tests said every option was "included" while mpv refused to start on one
 * of them (2026-12-24). This asks the only question that catches that: open the
 * file the way a viewer does, and does the playhead move, with a picture where
 * there should be one?
 *
 *   cd desktop && node_modules/.bin/vite build
 *   node ../tools/e2e/format-matrix.mjs                     # everything
 *   node ../tools/e2e/format-matrix.mjs --only hevc,ac3     # rows whose name contains one of these
 *   node ../tools/e2e/format-matrix.mjs --dir "D:\Films"    # your own files instead
 *   node ../tools/e2e/format-matrix.mjs --4k                # 4K rows only, 12 s each, dropped frames counted
 *   node ../tools/e2e/format-matrix.mjs --part 1/2          # half of it, to run two side by side
 *   node ../tools/e2e/format-matrix.mjs --protected         # Widevine and PlayReady, from public test streams (Windows)
 *   ... --no-mpv                                            # the fallback alone: conversion inside the app
 *   ... --keep                                              # leave the app's logs behind and say where
 *
 * Samples are made with ffmpeg and kept in the temp folder, so the first run is
 * the slow one. The app runs on a profile of its own; yours is not touched.
 * Exit 1 when something that should play did not.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const DESKTOP = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'desktop');
const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i < 0 ? undefined : args[i + 1]; };
const only = flag('--only')?.toLowerCase().split(',');
const ownDir = flag('--dir');
const protectedOnly = args.includes('--protected');
const fourK = args.includes('--4k');
const WATCH_MS = Number(flag('--seconds') ?? (fourK ? 12 : 1.5)) * 1000;
const GIVE_UP_MS = 25_000;
const SAMPLES = path.join(os.tmpdir(), 'cs3-format-samples');
const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-format-profile-'));
const exe = process.platform === 'win32' ? '.exe' : '';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const bundled = path.join(DESKTOP, 'media-runtime', `ffmpeg${exe}`);
const FFMPEG = fs.existsSync(bundled) ? bundled : 'ffmpeg';

// ---------------------------------------------------------------- samples

const PICTURE = ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=8'];
const SOUND = ['-f', 'lavfi', '-i', 'sine=440:d=8'];
const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '25'];
const X265 = ['-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=none'];
const AAC = ['-c:a', 'aac'];
const PQ = ['-color_primaries', 'bt2020', '-color_trc', 'smpte2084', '-colorspace', 'bt2020nc'];
const KEY = '00112233445566778899aabbccddeeff';
const KID = '0123456789abcdef0123456789abcdef';
const SRT = '1\n00:00:00,000 --> 00:00:08,000\nHello\n';

const film = (name, ext, ...codec) => ({ name, file: `${name}.${ext}`, make: [...PICTURE, ...SOUND, ...codec, '-shortest'] });
const song = (name, ext, ...codec) => ({ name, file: `${name}.${ext}`, make: [...SOUND, ...codec], listen: true });
const stream = (name, file, ...codec) => ({ ...film(name, 'x', ...codec), file, folder: name, stream: true });

const ROWS = [
  // Containers
  film('mp4 h264 aac', 'mp4', ...H264, ...AAC),
  film('mkv h264 aac', 'mkv', ...H264, ...AAC),
  film('mov h264 aac', 'mov', ...H264, ...AAC),
  film('avi mpeg4 mp3', 'avi', '-c:v', 'mpeg4', '-c:a', 'libmp3lame'),
  film('avi xvid ac3', 'avi', '-c:v', 'libxvid', '-c:a', 'ac3'),
  film('ts h264 aac', 'ts', ...H264, ...AAC),
  film('m2ts h264 ac3', 'm2ts', ...H264, '-c:a', 'ac3'),
  film('flv h264 aac', 'flv', ...H264, ...AAC),
  film('flv sorenson mp3', 'flv', '-c:v', 'flv', '-c:a', 'libmp3lame', '-ar', '44100'),
  film('wmv wmv2 wma', 'wmv', '-c:v', 'wmv2', '-c:a', 'wmav2'),
  film('asf wmv1 wma1', 'asf', '-c:v', 'wmv1', '-c:a', 'wmav1'),
  film('mpg mpeg2 mp2', 'mpg', '-c:v', 'mpeg2video', '-c:a', 'mp2'),
  film('mpg mpeg1 mp2', 'mpg', '-c:v', 'mpeg1video', '-c:a', 'mp2'),
  film('vob mpeg2 ac3', 'vob', '-c:v', 'mpeg2video', '-c:a', 'ac3'),
  film('ogv theora vorbis', 'ogv', '-c:v', 'libtheora', '-c:a', 'libvorbis'),
  film('3gp h263 amr', '3gp', '-vf', 'scale=352:288', '-c:v', 'h263', '-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1', '-b:a', '12.2k'),
  film('rm rv20 ac3', 'rm', '-c:v', 'rv20', '-c:a', 'ac3'),
  film('mxf mpeg2 pcm', 'mxf', '-c:v', 'mpeg2video', '-c:a', 'pcm_s16le', '-ar', '48000'),
  film('nut ffv1 flac', 'nut', '-c:v', 'ffv1', '-c:a', 'flac'),
  { name: 'y4m raw', file: 'y4m raw.y4m', make: [...PICTURE, '-pix_fmt', 'yuv420p'] },
  { name: 'file name with # and ?', file: process.platform === 'win32' ? 'Film #1.mkv' : 'Film #1?.mkv', make: [...PICTURE, ...SOUND, ...H264, ...AAC, '-shortest'] },
  // Video codecs
  film('hevc 8-bit', 'mkv', ...X265, '-pix_fmt', 'yuv420p', ...AAC),
  film('hevc 10-bit ac3 5.1', 'mkv', ...X265, '-pix_fmt', 'yuv420p10le', '-c:a', 'ac3', '-ac', '6'),
  film('hevc hdr10 mp4', 'mp4', ...X265, '-pix_fmt', 'yuv420p10le', ...PQ, '-tag:v', 'hvc1', ...AAC),
  film('hevc hlg', 'mkv', ...X265, '-pix_fmt', 'yuv420p10le', '-color_primaries', 'bt2020', '-color_trc', 'arib-std-b67', '-colorspace', 'bt2020nc', ...AAC),
  film('hevc 4-4-4', 'mkv', ...X265, '-pix_fmt', 'yuv444p10le', ...AAC),
  film('h264 10-bit', 'mkv', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p10le', ...AAC),
  film('h264 interlaced', 'ts', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-flags', '+ilme+ildct', '-x264-params', 'tff=1', ...AAC),
  film('av1 opus webm', 'webm', '-c:v', 'libsvtav1', '-preset', '12', '-c:a', 'libopus'),
  film('av1 10-bit mkv', 'mkv', '-c:v', 'libsvtav1', '-preset', '12', '-pix_fmt', 'yuv420p10le', ...AAC),
  film('vp9 opus webm', 'webm', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus'),
  film('vp9 10-bit webm', 'webm', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-pix_fmt', 'yuv420p10le', '-c:a', 'libopus'),
  film('vp8 aac mkv', 'mkv', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', ...AAC),
  film('vp8 vorbis webm', 'webm', '-c:v', 'libvpx', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libvorbis'),
  film('vvc h266', 'mp4', '-c:v', 'libvvenc', '-preset', 'faster', '-pix_fmt', 'yuv420p10le', '-t', '4', ...AAC),
  film('prores mov', 'mov', '-c:v', 'prores_ks', '-c:a', 'pcm_s16le'),
  film('dnxhr mov', 'mov', '-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p', '-c:a', 'pcm_s16le'),
  film('cineform', 'mov', '-c:v', 'cfhd', ...AAC),
  film('mjpeg avi', 'avi', '-c:v', 'mjpeg', '-c:a', 'pcm_s16le'),
  film('mjpeg avi mp3', 'avi', '-c:v', 'mjpeg', '-c:a', 'libmp3lame'),
  film('huffyuv avi', 'avi', '-c:v', 'huffyuv', '-c:a', 'pcm_s16le'),
  film('utvideo mkv', 'mkv', '-c:v', 'utvideo', '-c:a', 'flac'),
  film('magicyuv mkv', 'mkv', '-c:v', 'magicyuv', '-c:a', 'flac'),
  film('msmpeg4v3 avi', 'avi', '-c:v', 'msmpeg4', '-c:a', 'libmp3lame'),
  // Audio codecs inside a film
  film('eac3 5.1', 'mkv', ...H264, '-c:a', 'eac3', '-ac', '6'),
  film('dts 5.1', 'mkv', ...H264, '-c:a', 'dca', '-strict', '-2', '-ac', '6', '-ar', '48000'),
  film('truehd 5.1', 'mkv', ...H264, '-c:a', 'truehd', '-strict', '-2', '-ac', '6', '-ar', '48000'),
  film('opus 5.1', 'mkv', ...H264, '-c:a', 'libopus', '-ac', '6'),
  film('flac in mkv', 'mkv', ...H264, '-c:a', 'flac'),
  film('pcm 24-bit in mkv', 'mkv', ...H264, '-c:a', 'pcm_s24le'),
  // Sound on its own
  song('mp3', 'mp3', '-c:a', 'libmp3lame'),
  song('mp2', 'mp2', '-c:a', 'mp2'),
  song('m4a aac', 'm4a', ...AAC),
  song('m4a alac', 'm4a', '-c:a', 'alac'),
  song('aac adts', 'aac', ...AAC),
  song('flac', 'flac', '-c:a', 'flac'),
  song('opus', 'opus', '-c:a', 'libopus'),
  song('ogg vorbis', 'ogg', '-c:a', 'libvorbis'),
  song('oga flac', 'oga', '-c:a', 'flac'),
  song('wav 16-bit', 'wav', '-c:a', 'pcm_s16le'),
  song('wav 24-bit 96k', 'wav', '-c:a', 'pcm_s24le', '-ar', '96000'),
  song('aiff', 'aiff', '-c:a', 'pcm_s16be'),
  song('au', 'au', '-c:a', 'pcm_mulaw'),
  song('caf', 'caf', '-c:a', 'pcm_s16le'),
  song('ac3', 'ac3', '-c:a', 'ac3'),
  song('eac3', 'eac3', '-c:a', 'eac3'),
  song('dts', 'dts', '-c:a', 'dca', '-strict', '-2', '-ar', '48000'),
  song('truehd', 'thd', '-c:a', 'truehd', '-strict', '-2', '-ar', '48000', '-f', 'truehd'),
  song('mlp', 'mlp', '-c:a', 'mlp', '-strict', '-2', '-ar', '48000'),
  song('wma', 'wma', '-c:a', 'wmav2'),
  song('wavpack', 'wv', '-c:a', 'wavpack'),
  song('tta', 'tta', '-c:a', 'tta'),
  song('amr', 'amr', '-c:a', 'libopencore_amrnb', '-ar', '8000', '-ac', '1', '-b:a', '12.2k'),
  song('mka opus', 'mka', '-c:a', 'libopus'),
  // Subtitles
  { ...film('subtitle srt inside', 'mkv', ...H264, ...AAC), subs: 1, subInput: 'hello.srt', extra: ['-map', '0:v', '-map', '1:a', '-map', '2:s', '-c:s', 'srt'] },
  { ...film('subtitle ass inside', 'mkv', ...X265, ...AAC), subs: 1, subInput: 'hello.srt', extra: ['-map', '0:v', '-map', '1:a', '-map', '2:s', '-c:s', 'ass'] },
  ...[['blu-ray', 'mkv', 'copy'], ['dvd', 'mkv', 'dvdsub'], ['dvb', 'ts', 'dvbsub']].map(([kind, ext, codec]) => ({
    ...film(`subtitle ${kind} picture inside`, ext, ...H264, ...AAC), subs: 1, needs: 'mpv', subInput: 'hello.sup',
    extra: ['-map', '0:v', '-map', '1:a', '-map', '2:s', '-c:s', codec],
  })),
  { ...film('subtitle blu-ray picture beside', 'mkv', ...X265, ...AAC), subs: 1, beside: { sup: 'picture' } },
  { ...film('subtitle srt beside', 'mkv', ...X265, ...AAC), subs: 1, beside: { srt: SRT } },
  { ...film('subtitle ttml beside', 'mkv', ...X265, ...AAC), subs: 1, beside: { ttml: '<tt xmlns="http://www.w3.org/ns/ttml"><body><div><p begin="0s" end="8s">Hello</p></div></body></tt>' } },
  // Streams over the network
  stream('hls ts', 'index.m3u8', ...H264, ...AAC, '-hls_time', '2', '-hls_list_size', '0'),
  stream('hls fmp4', 'index.m3u8', ...H264, ...AAC, '-hls_time', '2', '-hls_list_size', '0', '-hls_segment_type', 'fmp4'),
  stream('hls hevc fmp4', 'index.m3u8', ...X265, '-pix_fmt', 'yuv420p10le', '-tag:v', 'hvc1', ...AAC, '-g', '25', '-hls_time', '2', '-hls_list_size', '0', '-hls_segment_type', 'fmp4'),
  stream('hls ac3', 'index.m3u8', ...H264, '-c:a', 'ac3', '-ac', '6', '-hls_time', '2', '-hls_list_size', '0'),
  stream('hls encrypted aes-128', 'index.m3u8', ...H264, ...AAC, '-hls_time', '2', '-hls_list_size', '0', '-hls_enc', '1', '-hls_enc_key', '0123456789abcdef', '-hls_enc_key_url', 'index.key'),
  stream('dash h264', 'index.mpd', ...H264, ...AAC, '-seg_duration', '2'),
  stream('dash hevc', 'index.mpd', ...X265, '-tag:v', 'hvc1', '-g', '25', ...AAC, '-seg_duration', '2'),
  stream('dash vp9 opus', 'index.mpd', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '25', '-c:a', 'libopus', '-seg_duration', '2'),
  // FFmpeg marks its encrypted fragments in a way Chromium does not read. Where the window has the codec
  // (H.264 everywhere, HEVC on Windows) its own player is tried first and refuses; the film is then converted.
  ...[['h264', H264], ['hevc', [...X265, '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-g', '25']]].map(([codec, video]) => ({
    ...stream(`clearkey ${codec}`, 'film.mp4', ...video, ...AAC, '-encryption_scheme', 'cenc-aes-ctr', '-encryption_key', KEY, '-encryption_kid', KID, '-movflags', 'frag_keyframe+empty_moov+default_base_moof'),
    needs: 'converted', listed: ['#KODIPROP:inputstream.adaptive.license_type=clearkey', `#KODIPROP:inputstream.adaptive.license_key=${KID}:${KEY}`] })),
  stream('http mkv eac3', 'film.mkv', ...H264, '-c:a', 'eac3', '-ac', '6'),
  // Playlists that name a local file
  ...['m3u', 'pls', 'xspf', 'asx', 'cue'].map((ext) => ({ name: `playlist ${ext}`, file: `playlist ${ext}.${ext}`, playlistOf: ext === 'cue' ? 'flac' : 'mp4 h264 aac', listen: ext === 'cue' })),
];

const UHD = ['-f', 'lavfi', '-i', 'testsrc2=s=3840x2160:r=24:d=30', '-f', 'lavfi', '-i', 'sine=440:d=30'];
const uhd = (name, ext, ...codec) => ({ name, file: `${name}.${ext}`, make: [...UHD, ...codec, '-shortest'] });
const ROWS_4K = [
  uhd('4k h264', 'mp4', ...H264, '-b:v', '30M', ...AAC),
  uhd('4k hevc 10-bit', 'mkv', ...X265, '-b:v', '20M', '-pix_fmt', 'yuv420p10le', '-c:a', 'eac3', '-ac', '6'),
  uhd('4k hevc hdr10', 'mkv', ...X265, '-b:v', '20M', '-pix_fmt', 'yuv420p10le', ...PQ, ...AAC),
  uhd('4k av1', 'mkv', '-c:v', 'libsvtav1', '-preset', '13', '-b:v', '15M', '-pix_fmt', 'yuv420p10le', ...AAC),
  uhd('4k vp9', 'webm', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-b:v', '15M', '-c:a', 'libopus'),
];

const playlistText = {
  m3u: (f) => `#EXTM3U\n#EXTINF:8,Entry\n${f}\n`,
  pls: (f) => `[playlist]\nFile1=${f}\nTitle1=Entry\nNumberOfEntries=1\n`,
  xspf: (f) => `<?xml version="1.0"?><playlist version="1" xmlns="http://xspf.org/ns/0/"><trackList><track><location>${f}</location></track></trackList></playlist>`,
  asx: (f) => `<asx version="3.0"><entry><title>Entry</title><ref href="${f}"/></entry></asx>`,
  cue: (f) => `FILE "${f}" WAVE\n  TRACK 01 AUDIO\n    TITLE "One"\n    INDEX 01 00:00:00\n`,
};

function ffmpeg(argv, cwd) {
  const done = spawnSync(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-y', ...argv], { encoding: 'utf8', cwd });
  return done.status === 0 ? null : (done.stderr || String(done.error)).trim().split('\n').pop();
}

/** A Blu-ray subtitle (PGS) of one white bar, 0 to 8 s. ffmpeg reads these and cannot write one. */
function pictureSubtitle() {
  const u16 = (n) => [n >> 8, n & 255];
  const segment = (seconds, type, body) => {
    const head = Buffer.alloc(13);
    head.write('PG');
    head.writeUInt32BE(seconds * 90_000, 2);
    head[10] = type;
    head.writeUInt16BE(body.length, 11);
    return Buffer.concat([head, Buffer.from(body)]);
  };
  const [w, h, x, y] = [200, 20, 220, 300];
  const screen = (number, objects) => [...u16(640), ...u16(360), 0x10, ...u16(number), 0x80, 0, 0, ...objects];
  const window = [1, 0, ...u16(x), ...u16(y), ...u16(w), ...u16(h)];
  const lines = Array.from({ length: h }, () => [0, 0xc0 | (w >> 8), w & 255, 1, 0, 0]).flat();
  return Buffer.concat([
    segment(0, 0x16, screen(0, [1, ...u16(0), 0, 0, ...u16(x), ...u16(y)])),
    segment(0, 0x17, window),
    segment(0, 0x14, [0, 0, 1, 235, 128, 128, 255]),
    segment(0, 0x15, [...u16(0), 0, 0xc0, 0, ...u16(lines.length + 4), ...u16(w), ...u16(h), ...lines]),
    segment(0, 0x80, []),
    segment(8, 0x16, screen(1, [0])),
    segment(8, 0x17, window),
    segment(8, 0x80, []),
  ]);
}

/** Makes the sample unless it is there. Returns why it could not, or null. */
function makeSample(row) {
  const dir = path.join(SAMPLES, row.folder ?? '');
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, row.file);
  if (row.playlistOf) {
    const of = ROWS.find((other) => other.name === row.playlistOf);
    const missing = makeSample(of);
    if (missing) return missing;
    // Its own copy, so that opening it is not opening the file that is already playing.
    const entry = `entry of ${row.name}${path.extname(of.file)}`;
    fs.copyFileSync(path.join(dir, of.file), path.join(dir, entry));
    fs.writeFileSync(target, playlistText[path.extname(row.file).slice(1)](entry));
    return null;
  }
  for (const [ext, text] of Object.entries(row.beside ?? {})) fs.writeFileSync(path.join(dir, `${row.name}.en.${ext}`), ext === 'sup' ? pictureSubtitle() : text);
  if (fs.existsSync(target) && fs.statSync(target).size > 0) return null;
  const part = `part-${process.pid}${path.extname(row.file)}`;
  let error;
  if (row.stream) error = ffmpeg([...row.make, row.file], dir);
  else if (row.subInput) {
    fs.writeFileSync(path.join(dir, 'hello.srt'), SRT);
    fs.writeFileSync(path.join(dir, 'hello.sup'), pictureSubtitle());
    const inputs = PICTURE.length + SOUND.length;
    error = ffmpeg([...row.make.slice(0, inputs), '-i', row.subInput, ...row.make.slice(inputs), ...row.extra, part], dir);
  } else error = ffmpeg([...row.make, part], dir);
  if (!error && !row.stream) fs.renameSync(path.join(dir, part), target);
  else if (error) fs.rmSync(path.join(dir, part), { force: true });
  return error;
}

/** A server for the network rows, on this machine's own address: the app treats loopback as itself. */
function serveSamples() {
  const address = Object.values(os.networkInterfaces()).flat().find((i) => i.family === 'IPv4' && !i.internal)?.address;
  if (!address) return null;
  const server = http.createServer((req, res) => {
    const file = path.join(SAMPLES, path.normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!file.startsWith(SAMPLES) || !fs.existsSync(file)) return void res.writeHead(404).end();
    const size = fs.statSync(file).size;
    const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start >= size) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
    res.writeHead(range ? 206 : 200, {
      'content-length': end - start + 1, 'accept-ranges': 'bytes',
      ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}),
    });
    if (req.method === 'HEAD') return void res.end();
    fs.createReadStream(file, { start, end }).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, address, () => resolve({ server, base: `http://${address}:${server.address().port}` })));
}

// ---------------------------------------------------------------- the app

const electron = createRequire(path.join(DESKTOP, 'package.json'))('electron');
const appArgs = ['.', ...(process.platform === 'linux' ? ['--no-sandbox'] : []), `--user-data-dir=${PROFILE}`];
const env = { ...process.env };
delete env.NODE_OPTIONS;

async function startApp() {
  const port = 9400 + (process.pid % 500);
  const child = spawn(electron, [...appArgs, `--remote-debugging-port=${port}`, '--remote-allow-origins=*'], { cwd: DESKTOP, env, stdio: 'ignore' });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    await sleep(500);
    const pages = await fetch(`http://127.0.0.1:${port}/json`).then((r) => r.json(), () => []);
    const page = pages.find((p) => /dist\/index\.html/.test(p.url));
    if (!page) continue;
    const socket = new WebSocket(page.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    const waiting = new Map();
    let id = 0;
    socket.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m.result?.result?.value); waiting.delete(m.id); };
    const evaluate = (expression) => new Promise((resolve) => {
      waiting.set(++id, resolve);
      socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
      setTimeout(() => resolve(undefined), 8000).unref();
    });
    for (let i = 0; i < 60 && !(await evaluate(`Boolean(window.cloudstream && document.querySelector('nav, aside'))`)); i++) await sleep(250);
    return { child, evaluate };
  }
  throw new Error('The app did not open. Was `node_modules/.bin/vite build` run in desktop/?');
}

/** A second launch hands its file to the first, exactly as a double click does. */
const openInApp = (file) => new Promise((resolve) => spawn(electron, [...appArgs, file], { cwd: DESKTOP, env, stdio: 'ignore' }).on('exit', resolve));

const STATE = `(async () => {
  const player = document.querySelector('.player');
  const video = player?.querySelector('video');
  const { snapshot: m } = (await window.cloudstream.getMpvSnapshot()) ?? {};
  const q = video?.getVideoPlaybackQuality?.();
  return {
    open: Boolean(player), title: player?.innerText.slice(0, 400) ?? '',
    error: document.querySelector('.playback-error__headline')?.textContent ?? '',
    video: video && { at: video.currentTime, src: video.currentSrc, w: video.videoWidth, frames: q?.totalVideoFrames ?? 0, dropped: q?.droppedVideoFrames ?? 0 },
    mpv: m && { state: m.state, at: m.positionSeconds, codec: m.videoCodec, audio: m.audioCodec, hw: m.hardwareDecoder, dropped: m.droppedFrames, subs: m.subtitleTracks?.length ?? 0, session: m.sessionId },
  };
})()`;

async function play(app, row, file) {
  const before = await app.evaluate(STATE);
  const started = Date.now();
  await openInApp(file);
  let first = null;
  let late = null;
  let last;
  while (Date.now() - started < GIVE_UP_MS + WATCH_MS) {
    await sleep(200);
    const now = await app.evaluate(STATE);
    if (!now?.open) continue;
    last = now;
    const inMpv = now.mpv?.session !== before?.mpv?.session && now.mpv?.state === 'playing';
    const inPage = Boolean(now.video?.src) && now.video.src !== before?.video?.src;
    const at = inMpv ? now.mpv.at : inPage ? now.video.at : 0;
    if (at <= 0) { if (now.error) break; continue; }
    first ??= { at, when: Date.now(), dropped: inMpv ? now.mpv.dropped : now.video.dropped };
    const drops = inMpv ? now.mpv.dropped : now.video.dropped;
    if (at - first.at > (WATCH_MS / 1000) * 0.67) late ??= { at, drops };
    // A short sample may end before the watch does; reaching its end is playing it.
    const watched = (at - first.at) * 1000;
    if (watched < WATCH_MS) continue;
    const engine = inMpv ? (/^p\d/.test(now.mpv.session) ? 'protected' : 'mpv') : /\/media\/[0-9a-f]+/.test(now.video.src) ? 'converted' : 'in-app';
    const problem = !row.listen && !(inMpv ? now.mpv.codec : now.video.w > 0) ? 'sound but no picture'
      : row.needs && engine !== row.needs && !withoutMpv ? `played by the wrong engine`
      : row.subs && inMpv && now.mpv.subs < row.subs ? 'subtitle missing' : null;
    return {
      ok: !problem, problem, engine,
      startMs: first.when - started,
      pace: watched / (Date.now() - first.when),
      dropped: (inMpv ? now.mpv.dropped : now.video.dropped) - first.dropped,
      lateDrops: late && fourK ? Math.max(0, drops - late.drops) / Math.max(0.1, at - late.at) : null,
      decoder: inMpv ? now.mpv.hw || 'processor' : '',
    };
  }
  return { ok: false, problem: last?.error || (first ? 'stopped moving' : `never started${last?.mpv?.state ? ` (mpv ${last.mpv.state})` : ''}`), engine: '' };
}

// ---------------------------------------------------------------- run

let rows;
if (ownDir) {
  rows = fs.readdirSync(ownDir).filter((f) => /\.\w{2,5}$/.test(f)).map((f) => ({ name: f, own: path.join(ownDir, f), listen: true }));
} else if (protectedOnly) {
  const text = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'protected-streams.m3u'), 'utf8');
  rows = text.split(/(?=^#EXTINF)/m).slice(1).map((entry) => ({ name: /,(.*)/.exec(entry)[1], needs: 'protected', entry }));
} else rows = fourK ? ROWS_4K : ROWS;
const [part, parts] = (flag('--part') ?? '1/1').split('/').map(Number);
if (only) rows = rows.filter((row) => only.some((word) => row.name.toLowerCase().includes(word)));
rows = rows.filter((_, i) => i % parts === part - 1);

const origin = rows.some((r) => r.stream) ? await serveSamples() : null;
const results = [];
for (const row of rows) row.missing = row.own || row.entry ? null : makeSample(row);

const app = await startApp();
const withoutMpv = args.includes('--no-mpv');
if (withoutMpv) await app.evaluate(`window.cloudstream.setNativeEnginePolicy('off')`);
try {
  for (const row of rows) {
    if (row.missing) { results.push([row, null]); console.log(`no sample  ${row.name}: ${row.missing}`); continue; }
    let file = row.own ?? path.join(SAMPLES, row.folder ?? '', row.file ?? '');
    if (row.entry) {
      file = path.join(PROFILE, `${row.name}.m3u`);
      fs.writeFileSync(file, `#EXTM3U\n${row.entry}`);
    }
    if (row.stream) {
      if (!origin) { results.push([row, null]); continue; }
      file = path.join(SAMPLES, `open ${row.name}.m3u`);
      fs.writeFileSync(file, `#EXTM3U\n${(row.listed ?? []).map((line) => `${line}\n`).join('')}#EXTINF:-1,${row.name}\n${origin.base}/${encodeURIComponent(row.folder)}/${row.file}\n`);
    }
    const r = await play(app, row, file);
    // The first film plays behind the first-run window, which must not stop it; the rest are seen.
    await app.evaluate(`[...document.querySelectorAll('[aria-modal] button, dialog[open] button')].find((b) => b.textContent.trim() === 'Not now')?.click()`);
    results.push([row, r]);
    const how = r.ok || r.engine ? `${r.engine}${r.decoder ? `, ${r.decoder}` : ''}, ${(r.startMs / 1000).toFixed(1)}s to start, ${Math.round(r.pace * 100)}% speed, ${r.dropped} dropped${r.lateDrops === null ? '' : `, ${r.lateDrops.toFixed(1)} a second by the end`}` : '';
    console.log(`${r.ok ? 'plays     ' : 'FAILS     '} ${row.name}  ${[r.problem, how].filter(Boolean).join('; ')}`);
  }
} finally {
  await Promise.race([app.evaluate('window.close()'), sleep(1000)]);
  await Promise.race([new Promise((resolve) => app.child.once('exit', resolve)), sleep(8000)]);
  if (app.child.exitCode === null) app.child.kill();
  origin?.server.close();
  if (args.includes('--keep')) console.log(`\nprofile and logs kept in ${PROFILE}`);
  else fs.rmSync(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
}
const tried = results.filter(([, r]) => r);
const failed = tried.filter(([, r]) => !r.ok);
console.log(`\n${tried.length - failed.length} of ${tried.length} play${results.length > tried.length ? `, ${results.length - tried.length} without a sample` : ''}`);
process.exit(failed.length ? 1 : 0);
