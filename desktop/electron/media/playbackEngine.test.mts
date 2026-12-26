/**
 * `prepare` answers the question it was asked: the same stream, asked for in
 * another language, is a different verdict.
 *
 *   bun run test playbackEngine
 *
 * The capability cache was keyed on the URL alone. For an HLS stream carrying
 * four languages in its segments (Castle TV), the English verdict is
 * `HLS_NATIVE` — hls.js, which plays only the first — and picking Hindi in the
 * player was answered from that cache in 2 ms with the same English stream.
 * Measured in the running app on 2026-10-15; this pins it.
 */
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs from 'node:fs';
import { PlaybackEngine } from './playbackEngine.ts';
import { MediaProxy } from '../mediaProxy.ts';
import { MediaTranscoder } from '../mediaTranscoder.ts';
import { runAsProfile } from '../profiles/profileContext.ts';
import { PrivacyMode, resetPrivacyModeForTests } from '../cs3/privacyMode.ts';
import { InspectionStore, inspectionKey } from './inspectionStore.ts';
import type { DatastoreManager } from '../datastore.ts';
import type { BinaryDownloader } from '../binaryDownloader.ts';
import type { HostEncodeCapability, MediaMetadata } from '../../src/types/media.ts';

const PLAYLIST = [
  '#EXTM3U',
  '#EXT-X-VERSION:3',
  '#EXT-X-TARGETDURATION:12',
  '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXTINF:4.680000,',
  'https://cdn.example/castle/0.jpg',
  '#EXTINF:4.280000,',
  'https://cdn.example/castle/1.jpg',
  '#EXT-X-ENDLIST',
].join('\n');
const SEGMENT = new Uint8Array(
  fs.readFileSync(new URL('./fixtures/castle-tv-4audio-head.m2ts', import.meta.url))
);
const GPU: HostEncodeCapability = { hardware: true, accelerator: 'qsv', logicalCores: 8 };

const opened: Array<{ shutdown(): void }> = [];
// Their loopback servers would keep the process alive past the last test.
after(() => opened.forEach((server) => server.shutdown()));

type FetchBytes = (url: string, bytes: number) => Promise<Uint8Array | null>;

function engine(options: { fetchBytes?: FetchBytes; inspections?: unknown; diagnostics?: Array<{ message: string }>; protectedPlayer?: (system: string) => Promise<{ ok: true } | { ok: false; error: string }>; fetchText?: (url: string, bytes: number, signal?: AbortSignal) => Promise<string> } = {}) {
  const proxy = new MediaProxy(async () =>
    new Response(PLAYLIST, { headers: { 'content-type': 'application/vnd.apple.mpegurl' } })
  );
  const transcoder = new MediaTranscoder({ resolveBinary: () => 'ffmpeg' } as unknown as BinaryDownloader);
  transcoder.hostCapability = async () => GPU;
  opened.push(proxy, transcoder);
  const playback = new PlaybackEngine({
    proxy,
    transcoder,
    nativeEngine: () => ({ available: false, policy: 'off' }),
    fetchText: options.fetchText ?? (async () => PLAYLIST),
    fetchBytes: options.fetchBytes ?? (async () => SEGMENT),
    describeUnreadable: async () => ({ reason: 'unreadable', dead: false }),
    diagnostics: { record(entry) { options.diagnostics?.push(entry); } },
    ...(options.protectedPlayer ? { protectedPlayer: options.protectedPlayer } : {}),
    ...(options.inspections ? { inspections: options.inspections as never } : {}),
  });
  playback.setCapabilities({ video: { h264: true, vp9: true, av1: true, hevc: false, hevc10: false } });
  return playback;
}

const URL_ = 'https://cdn.example/castle/index_366.m3u8';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(send => { resolve = send; });
  return { promise, resolve };
}

test('withdrawing one viewer leaves the shared inspection running for another', { timeout: 3000 }, async () => {
  const ready = deferred<AbortSignal>();
  const finish = deferred<string>();
  let count = 0;
  const playback = engine({ fetchText: async (_, _bytes, signal) => {
    count++;
    ready.resolve(signal!);
    return finish.promise;
  } });
  const request = { url: URL_, isM3u8: true };
  const leaving = new AbortController();
  const first = playback.prepare(request, leaving.signal);
  const second = playback.prepare(request);
  const owner = await ready.promise;
  leaving.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(owner.aborted, false);
  finish.resolve(PLAYLIST);
  assert.equal((await second).capability.requiredStrategy, 'HLS_NATIVE');
  assert.equal(count, 1);
  assert.equal(playback.getDiagnostics().length, 1);
});

test('the last cancellation stops the transfer and a new consumer never joins a draining probe', { timeout: 3000 }, async () => {
  const ready = deferred<AbortSignal>();
  const finish = deferred<string>();
  let count = 0;
  const playback = engine({ fetchText: async (_, _bytes, signal) => {
    if (++count === 1) {
      ready.resolve(signal!);
      return finish.promise;
    }
    return PLAYLIST;
  } });
  const request = { url: URL_, isM3u8: true };
  await assert.rejects(playback.prepare(request, AbortSignal.abort()), { name: 'AbortError' });
  assert.equal(count, 0);
  const a = new AbortController(), b = new AbortController();
  const one = playback.prepare(request, a.signal);
  const two = playback.prepare(request, b.signal);
  const owner = await ready.promise;
  a.abort();
  assert.equal(owner.aborted, false);
  b.abort();
  assert.equal(owner.aborted, true);
  const next = playback.prepare(request);
  finish.resolve('not a playlist');
  await Promise.all([assert.rejects(one, { name: 'AbortError' }), assert.rejects(two, { name: 'AbortError' })]);
  assert.ok((await next).ok);
  assert.equal(count, 2);
  assert.equal(playback.getDiagnostics().length, 1);
});

test('a notice in place of the picture is measured, and forgotten as soon as it is gone', async () => {
  const pieces = (seconds: number) =>
    ['#EXTM3U', ...Array.from({ length: seconds / 4 }, (_, i) => `#EXTINF:4.0,\nhttps://cdn.example/${'signed'.repeat(12)}/${i}.ts`), '#EXT-X-ENDLIST'].join('\n');
  const master = ['#EXTM3U', '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",URI="https://cdn.example/sound.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=2000000,CODECS="avc1.64001f,mp4a.40.2",AUDIO="a"', 'https://cdn.example/picture.m3u8'].join('\n');
  let picture = pieces(600);
  const kept: MediaMetadata[] = [];
  const playback = engine({
    fetchText: async (url, bytes) => (url.includes('sound') ? pieces(7200) : url.includes('picture') ? picture : master).slice(0, bytes),
    inspections: { read: () => null, write: (_: string, metadata: MediaMetadata) => kept.push(metadata), invalidate() {} },
  });
  const lengths = async () => {
    const { metadata } = (await playback.prepare({ url: 'https://cdn.example/master.m3u8', isM3u8: true })).capability;
    return [metadata?.durationSeconds, metadata?.soundSeconds];
  };
  assert.deepEqual(await lengths(), [600, 7200]);
  assert.equal(kept.length, 0, 'a notice is not kept');
  picture = pieces(1200);
  assert.deepEqual(await lengths(), [1200, 7200]);
  picture = pieces(7200);
  assert.deepEqual(await lengths(), [undefined, undefined], 'a whole film is longer than what is read, and needs no second request');
  assert.equal(kept.length, 1);
});

test('a refresh wins the cache race without cancelling a still-subscribed older inspection', async () => {
  const first = deferred<string>();
  const ready = deferred<boolean>();
  let calls = 0;
  const playback = engine({ fetchText: async () => {
    if (++calls === 1) { ready.resolve(true); return first.promise; }
    return PLAYLIST;
  } });
  const request = { url: URL_, isM3u8: true };
  const older = playback.inspect(request);
  await ready.promise;
  const fresh = await playback.inspect({ ...request, refresh: true });
  first.resolve(PLAYLIST);
  assert.notEqual(await older, fresh);
  assert.equal(await playback.inspect(request), fresh);
  assert.equal(calls, 2);
});

test('cancelling a thousand-item batch stops its queue and active inspections', { timeout: 3000 }, async () => {
  const controller = new AbortController();
  let active = 0;
  let stopped = 0;
  const playback = engine({ fetchText: (_url, _bytes, signal) => new Promise(resolve => {
    signal!.addEventListener('abort', () => { stopped++; resolve(PLAYLIST); }, { once: true });
    if (++active === 8) queueMicrotask(() => controller.abort());
  }) });
  const requests = Array.from({ length: 1000 }, (_, i) => ({ url: URL_ + '?' + i, isM3u8: true }));
  await assert.rejects(playback.inspectMultiple(requests, 1000, controller.signal), { name: 'AbortError' });
  assert.equal(active, 8);
  assert.equal(stopped, 8);
});

test('Shaka receives the manifest route, never the output of a conversion session', async () => {
  const playback = engine({ fetchText: async () =>
    '<MPD><Period><AdaptationSet mimeType="video/mp4"><Representation codecs="avc1.4d401e"/></AdaptationSet></Period></MPD>' });
  const result = await playback.prepare({ url: 'https://cdn.example/item', isDash: true });
  assert.equal(result.capability.requiredStrategy, 'DASH_NATIVE');
  assert.equal(result.playbackUrl, result.capability.resolvedUrl);
  assert.equal(result.sessionId, '');
});

test('a protected declaration supersedes a cached clear verdict and forbids blind retries', async () => {
  const playback = engine();
  const clear = await playback.prepare({ url: URL_, isM3u8: true });
  assert.equal(clear.capability.requiredStrategy, 'HLS_NATIVE');
  const protectedSource = { url: URL_, isDash: true, drm: { scheme: 'widevine' as const } };
  const drm = await playback.prepare(protectedSource);
  assert.equal(drm.capability.requiresEmeDecryption, true);
  assert.equal(drm.capability.requiredStrategy, 'DASH_NATIVE');
  assert.equal(drm.playbackUrl, drm.capability.resolvedUrl);
  const retry = await playback.prepare({ ...protectedSource, force: true });
  assert.equal(retry.ok, false);
  assert.equal(retry.playbackUrl, '');
  assert.match(retry.error ?? '', /Widevine/);
  assert.equal(retry.capability.requiredStrategy, 'DASH_NATIVE');
});

test('Widevine and PlayReady go to the protected player; ClearKey and clear streams never do', async () => {
  const asked: string[] = [];
  const playback = engine({ protectedPlayer: async (system) => { asked.push(system); return { ok: true }; } });
  for (const scheme of ['widevine', 'playready'] as const) {
    const source = { url: `${URL_}?${scheme}`, isDash: true, drm: { scheme, licenseUrl: 'https://licence.example/' } };
    const prepared = await playback.prepare(source);
    assert.equal(prepared.ok, true);
    assert.equal(prepared.capability.requiredStrategy, 'PROTECTED');
    assert.equal(prepared.playbackUrl, prepared.capability.resolvedUrl);
    assert.equal(prepared.sessionId, '');
    assert.equal((await playback.prepare({ ...source, force: true })).ok, false, 'conversion is never offered');
  }
  asked.length = 0;
  await playback.prepare({ url: `${URL_}?clear`, isM3u8: true });
  await playback.prepare({ url: `${URL_}?key`, isDash: true, drm: { scheme: 'clearkey' as const, kid: '0'.repeat(32), key: '1'.repeat(32) } });
  assert.deepEqual(asked, []);
});

test('a computer that cannot play a protected stream says why, before anything loads', async () => {
  const playback = engine({ protectedPlayer: async () => ({ ok: false, error: 'Install Microsoft Edge WebView2.' }) });
  const refused = await playback.prepare({ url: URL_, isDash: true, drm: { scheme: 'widevine' as const } });
  assert.equal(refused.ok, false);
  assert.equal(refused.error, 'Install Microsoft Edge WebView2.');
  assert.equal(refused.playbackUrl, '');
});

test('simultaneous consumers share inspection, while profile, headers and refresh isolate results', async () => {
  let reads = 0;
  const playback = engine({
    fetchText: async () => { reads++; return PLAYLIST; },
    inspections: memoryInspections(),
  });
  const request = { url: URL_, isM3u8: true };
  await Promise.all([playback.inspect(request), playback.inspect(request)]);
  assert.equal(reads, 1);
  await playback.inspect({ ...request, headers: { Authorization: 'different' } });
  await runAsProfile('second', () => playback.inspect(request));
  await playback.inspect({ ...request, refresh: true });
  assert.equal(reads, 4);
});

test('parallel inspections on first use all receive listening proxy routes', async () => {
  const playback = engine();
  const results = await playback.inspectMultiple([URL_, URL_ + '?other'].map(url => ({ url, isM3u8: true })));
  for (const result of results) assert.notEqual(new URL(result.resolvedUrl).port, '0');
});

test('inspection records omit signed URLs and header values, even when private mode ends during preparation', async () => {
  const privacy = new PrivacyMode({ getBool: () => false, setBool() {} });
  let disk: unknown = [];
  const inspections = new InspectionStore({
    getObject: () => disk,
    setObject: (_key: string, value: unknown) => { disk = value; },
  } as unknown as DatastoreManager);
  privacy.onClearSession(() => inspections.clearVolatile());
  const playback = engine({ inspections });
  const request = { url: URL_ + '?secret=token', headers: { Authorization: 'sensitive' }, isM3u8: true };
  try {
    await playback.inspect(request);
    assert.equal(inspections.stats().entries, 1);
    assert.doesNotMatch(JSON.stringify(disk), /secret|token|sensitive|cdn\.example/);
    privacy.setActive(true);
    const inFlight = playback.inspect({ ...request, url: URL_ + '?private' });
    privacy.setActive(false);
    await inFlight;
    assert.equal(inspections.stats().entries, 1);
  } finally {
    resetPrivacyModeForTests();
  }
});

test('detected protected HLS never inspects a child segment', async () => {
  let segments = 0;
  const playback = engine({
    fetchText: async () => PLAYLIST.replace('#EXTM3U', '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,URI="key"'),
    fetchBytes: async () => { segments++; return SEGMENT; },
  });
  const result = await playback.prepare({ url: URL_, isM3u8: true });
  assert.equal(result.capability.requiresEmeDecryption, true);
  assert.equal(segments, 0);
});

test('the same stream asked for in another language is not answered from the cache', async () => {
  const playback = engine();
  const english = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'eng' });
  assert.equal(english.capability.requiredStrategy, 'HLS_NATIVE');

  const hindi = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  assert.equal(hindi.capability.requiredStrategy, 'REMUX_CONTAINER');
  assert.equal(hindi.capability.transformationPlan.selectedAudioIndex, 1);
  assert.ok(hindi.sessionId, 'the Hindi track needs a conversion session');

  // And back: a cached Hindi verdict must not answer English either.
  const again = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'eng' });
  assert.equal(again.capability.requiredStrategy, 'HLS_NATIVE');
});

test('a track picked by index is not answered from the default-track verdict', async () => {
  // The player's menu re-prepares with the index it was given. Keyed without
  // it, the second pick would be answered with the first verdict (hls.js, the
  // first language) exactly as the language once was.
  const playback = engine();
  const first = await playback.prepare({ url: URL_, isM3u8: true });
  assert.equal(first.capability.requiredStrategy, 'HLS_NATIVE');

  const tamil = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioIndex: 2 });
  assert.equal(tamil.capability.requiredStrategy, 'REMUX_CONTAINER');
  assert.equal(tamil.capability.transformationPlan.selectedAudioIndex, 2);
});

test('an encrypted film whose key is known is converted when the built-in player refuses it', async () => {
  const film = {
    url: 'https://cdn.example/film.mp4',
    drm: { scheme: 'clearkey' as const, clearKeys: { ABEiM0RVZneImaq7zN3u_w: 'AAECAwQFBgcICQoLDA0ODw' } },
  };
  const retry = await engine().prepare({ ...film, force: true });
  assert.equal(retry.ok, true);
  assert.equal(retry.capability.requiredStrategy, 'FULL_TRANSCODE');
  assert.deepEqual(retry.capability.transformationPlan.decryptionKeys, {
    '00112233445566778899aabbccddeeff': '000102030405060708090a0b0c0d0e0f',
  });
  // Without a key there is nothing FFmpeg could make of it.
  const locked = await engine().prepare({ ...film, drm: { scheme: 'clearkey' as const }, force: true });
  assert.equal(locked.ok, false);
});

test('a converted HLS title has the length its playlist states', async () => {
  const hindi = await engine().prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  assert.equal(hindi.capability.metadata?.durationSeconds, 4.68 + 4.28);
});

test('the forced conversion keeps the chosen track', async () => {
  const forced = await engine().prepare({
    url: URL_,
    isM3u8: true,
    preferredAudioLanguage: 'tam',
    force: true,
    refresh: true,
  });
  assert.equal(forced.capability.requiredStrategy, 'FULL_TRANSCODE');
  assert.equal(forced.capability.transformationPlan.selectedAudioIndex, 2);
});

test('a re-encode after a refused plan says so, and does not repeat what the refused plan claimed', async () => {
  const diagnostics: Array<{ message: string }> = [];
  const playback = engine({ diagnostics });
  const request = { url: URL_, isM3u8: true, preferredAudioLanguage: 'tam' };
  const first = await playback.prepare(request);
  assert.equal(first.capability.requiredStrategy, 'REMUX_CONTAINER');
  const forced = await playback.prepare({ ...request, force: true });
  assert.equal(forced.capability.requiredStrategy, 'FULL_TRANSCODE');
  assert.match(forced.capability.explanation, /^Fully re-encoded in place of REMUX_CONTAINER, which was: /);
  assert.match(diagnostics.at(-1)!.message, /^FULL_TRANSCODE: Fully re-encoded in place of REMUX_CONTAINER/);
  // The verdict on file is the inspection's own, not this retry's.
  assert.equal((await playback.prepare(request)).capability.explanation, first.capability.explanation);
});

/**
 * Castle TV, 2026-10-20: a segment read that failed once decided "one language"
 * for the stream. The manifest's guess (one audio track, no video) was stored as
 * a measurement, and every later switch to Hindi was answered `HLS_NATIVE` from
 * it — audio never changed, and the menu never offered the other languages.
 */
function memoryInspections() {
  const stored = new Map<string, unknown>();
  return {
    stored,
    read: (key: string) => (stored.get(key) as never) ?? null,
    invalidate: (key: string) => stored.delete(key),
    write: (key: string, metadata: unknown, transport: unknown, drm: unknown) => {
      stored.set(key, { metadata, transport, drm });
    },
  };
}

test('a segment read that fails once is retried, and the languages are found', async () => {
  let calls = 0;
  const playback = engine({
    fetchBytes: async () => (++calls === 1 ? null : SEGMENT),
  });
  const hindi = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  assert.equal(hindi.capability.requiredStrategy, 'REMUX_CONTAINER');
  assert.equal(hindi.capability.transformationPlan.selectedAudioIndex, 1);
  assert.equal(hindi.capability.languagesUnverified, undefined);
});

test('an unreadable segment is flagged and is neither cached nor persisted', async () => {
  const inspections = memoryInspections();
  const playback = engine({ fetchBytes: async () => null, inspections });
  const first = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  assert.equal(first.capability.languagesUnverified, true, 'the answer is a guess and says so');
  assert.equal(inspections.stored.size, 0, 'a guess is not stored as a measurement');
});

test('after an unreadable segment, the next ask measures again and finds every language', async () => {
  const inspections = memoryInspections();
  let readable = false;
  const playback = engine({
    fetchBytes: async () => (readable ? SEGMENT : null),
    inspections,
  });
  const guess = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  assert.equal(guess.capability.requiredStrategy, 'HLS_NATIVE');

  readable = true;
  const measured = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  assert.equal(measured.capability.requiredStrategy, 'REMUX_CONTAINER');
  assert.equal(measured.capability.metadata?.audio.length, 4);
  assert.equal(measured.capability.transformationPlan.selectedAudioIndex, 1);
  assert.equal(inspections.stored.size, 1, 'a real measurement is stored');
});

test('a session is recorded once, when the next one replaces it or it is closed', async () => {
  // PRD-40.1 §4.3: exactly one record per session at its terminal state.
  const playback = engine();
  await playback.prepare({ url: URL_, isM3u8: true });
  assert.equal(playback.getTelemetry().length, 0, 'a session still playing has no terminal state');

  const hindi = await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  const [first] = playback.getTelemetry();
  assert.equal(playback.getTelemetry().length, 1);
  assert.equal(first.terminalState, 'engine-switch');
  assert.equal(first.selectedEngine, 'hlsjs');
  assert.equal(first.inspectionStrategy, 'manifest-hls');

  playback.close(hindi.sessionId);
  playback.close(hindi.sessionId);
  const records = playback.getTelemetry();
  assert.equal(records.length, 2, 'closing twice records once');
  assert.equal(records[1].terminalState, 'user-abort');
  assert.equal(records[1].selectedStrategy, 'REMUX_CONTAINER');
  assert.equal(records[1].sessionId, hindi.sessionId);
});

/*
 * mpv could not start (a missing library), so every film with surround sound
 * stopped at 0:00: asked again without it, the engine still answered "mpv".
 */
test('a film mpv could not open is prepared for the built-in player, without a full re-encode', async () => {
  const url = 'https://cdn.example/film.mkv';
  const kept = new Map<string, unknown>();
  const inspections = new InspectionStore({
    getObject: (key: string, fallback: unknown) => kept.get(key) ?? fallback,
    setObject: (key: string, value: unknown) => kept.set(key, value),
  } as unknown as DatastoreManager);
  inspections.write(inspectionKey(url, {}, false, false, true)!, {
    formatName: 'matroska,webm', video: { index: 0, codec: 'h264', width: 1280, height: 536,
      bitDepth: 8, pixelFormat: 'yuv420p', frameRate: 24, isHdr: false, isInterlaced: false },
    audio: [{ index: 1, codec: 'aac', channels: 6, language: 'hin', isDefault: true }], subtitles: [],
  } as unknown as MediaMetadata, 'progressive', { type: 'none' });
  const proxy = new MediaProxy(async () => { throw Error('No extra request expected'); });
  const transcoder = new MediaTranscoder({ resolveBinary: () => process.execPath } as unknown as BinaryDownloader);
  transcoder.hostCapability = async () => GPU;
  transcoder.createSession = async () => 'http://127.0.0.1/media/film';
  opened.push(proxy, transcoder);
  const playback = new PlaybackEngine({
    proxy, transcoder, inspections, compatibility: true, nativeEngine: () => ({ available: true, policy: 'auto' }),
    diagnostics: { record() {} }, fetchText: async () => null, describeUnreadable: async () => ({ reason: 'unreadable', dead: false }),
  });
  playback.setCapabilities({ video: { h264: true, vp9: true, av1: true, hevc: false, hevc10: false } });
  assert.equal((await playback.prepare({ url })).capability.requiredStrategy, 'NATIVE_MPV');
  const inApp = await playback.prepare({ url, avoidNativeEngine: true });
  assert.equal(inApp.capability.requiredStrategy, 'AUDIO_TRANSCODE');
  assert.ok(inApp.sessionId, 'it is converted, not handed back to mpv');
});

test('a broadcast address goes to mpv as it is, unmeasured, and says so when mpv is missing', async () => {
  const url = 'rtsp://camera.example/1';
  let available = true;
  const proxy = new MediaProxy(async () => { throw Error('No request expected'); });
  const transcoder = new MediaTranscoder({ resolveBinary: () => process.execPath } as unknown as BinaryDownloader);
  opened.push(proxy, transcoder);
  const playback = new PlaybackEngine({
    proxy, transcoder, nativeEngine: () => ({ available, policy: 'auto' }),
    diagnostics: { record() {} }, fetchText: async () => null, describeUnreadable: async () => ({ reason: 'unreadable', dead: false }),
  });
  const ready = await playback.prepare({ url });
  assert.deepEqual([ready.ok, ready.playbackUrl, ready.capability.requiredStrategy], [true, url, 'NATIVE_MPV']);
  available = false;
  const missing = await playback.prepare({ url });
  assert.equal(missing.ok, false);
  assert.match(missing.error ?? '', /needs mpv/);
});

const REPORT = { firstFrameMs: 400, playbackSeconds: 90, seekCount: 2, stallCount: 1, stallTotalMs: 1200 };

test('only verified conversions influence matching automatic retries across launches', async () => {
  const disk = new Map<string, unknown>();
  const data = {
    getObject: (key: string, fallback: unknown) => disk.get(key) ?? fallback,
    setObject: (key: string, value: unknown) => disk.set(key, structuredClone(value)),
  } as unknown as DatastoreManager;
  const url = 'https://cdn.example/movie?sig=secret';
  const headers = { Authorization: 'viewer-token' };
  const request = { url, headers, provider: 'Fixture', force: true };
  let policy: 'auto' | 'aggressive' = 'auto';
  let revision = 'v1', version = 'app1', canConvert = true;
  let sessions = 0;
  const create = (auth = headers) => {
    const inspections = new InspectionStore(data);
    inspections.write(inspectionKey(url, auth, false, false, true)!, {
      formatName: 'mov,mp4', video: { index: 0, codec: 'h264', width: 640, height: 360,
        bitDepth: 8, pixelFormat: 'yuv420p', frameRate: 24, isHdr: false, isInterlaced: false },
      audio: [], subtitles: [],
    }, 'progressive', { type: 'none' });
    const proxy = new MediaProxy(async () => { throw Error('No extra request expected'); });
    const transcoder = new MediaTranscoder({ resolveBinary: () => process.execPath } as unknown as BinaryDownloader);
    transcoder.hostCapability = async () => GPU;
    transcoder.createSession = async () => canConvert ? 'http://127.0.0.1/media/test-' + ++sessions : null;
    opened.push(proxy, transcoder);
    const playback = new PlaybackEngine({
      proxy, transcoder, inspections, compatibility: true, appVersion: version,
      providerRevision: () => revision, nativeEngine: () => ({ available: true, policy }),
      diagnostics: { record() {} }, fetchText: async () => null,
      describeUnreadable: async () => ({ reason: 'unreadable', dead: false }),
    });
    playback.setCapabilities({ video: { h264: true, vp9: true, av1: true, hevc: false, hevc10: false } });
    return playback;
  };
  const first = create();
  assert.equal((await first.prepare(request)).capability.requiredStrategy, 'NATIVE_MPV');
  const retry = await first.prepare({ ...request, avoidNativeEngine: true });
  assert.ok(retry.observeRecovery);
  assert.equal(disk.has('media_recovery_v1'), false);
  first.reportPlayback(retry.telemetryId!, { ...REPORT, ended: false, advancedSeconds: 10, presentedFrames: 200 });
  assert.doesNotMatch(JSON.stringify(disk.get('media_recovery_v1')), /Fixture|secret|viewer-token|cdn\.example/);
  const again = create();
  assert.equal((await again.prepare({ ...request, force: false })).capability.requiredStrategy, 'DIRECT');
  const learned = await again.prepare(request);
  assert.equal(learned.capability.requiredStrategy, 'FULL_TRANSCODE');
  assert.equal(learned.capability.verifiedRetry, true);
  canConvert = false;
  assert.equal((await again.prepare(request)).capability.requiredStrategy, 'NATIVE_MPV');
  canConvert = true;
  policy = 'aggressive';
  assert.equal((await again.prepare(request)).capability.requiredStrategy, 'NATIVE_MPV');
  policy = 'auto';
  revision = 'v2';
  assert.equal((await again.prepare(request)).capability.requiredStrategy, 'NATIVE_MPV');
  revision = 'v1';
  version = 'app2';
  assert.equal((await create().prepare(request)).capability.requiredStrategy, 'NATIVE_MPV');
  version = 'app1';
  const other = { Authorization: 'another' };
  assert.equal((await create(other).prepare({ ...request, headers: other })).capability.requiredStrategy, 'NATIVE_MPV');
  again.reportPlayback(learned.telemetryId!, { ...REPORT, ended: false, mediaError: true });
  assert.equal((await again.prepare(request)).capability.requiredStrategy, 'NATIVE_MPV');
});

test('a runtime report ends an open session, and an ended film is completed', async () => {
  const playback = engine();
  const first = await playback.prepare({ url: URL_, isM3u8: true });
  assert.ok(first.telemetryId, 'a playable answer names its telemetry record');
  playback.reportPlayback(first.telemetryId!, { ...REPORT, ended: true });
  const [record] = playback.getTelemetry();
  assert.equal(record.terminalState, 'completed');
  assert.equal(record.playbackSeconds, 90);
  assert.equal(record.stallTotalMs, 1200);
  assert.ok(record.timeToFirstFrameMs >= 400, 'first frame counts the prepare as well');
});

test('a report arriving after the next source was prepared amends the closed record', async () => {
  // The player prepares the next source before its old stream's cleanup runs.
  const playback = engine();
  const first = await playback.prepare({ url: URL_, isM3u8: true });
  await playback.prepare({ url: URL_, isM3u8: true, preferredAudioLanguage: 'hin' });
  playback.reportPlayback(first.telemetryId!, { ...REPORT, ended: false });
  const records = playback.getTelemetry();
  assert.equal(records.length, 1, 'amended, not recorded twice');
  assert.equal(records[0].terminalState, 'engine-switch');
  assert.equal(records[0].seekCount, 2);
});

test('sound only is never handed to mpv, which would open a window for it', async () => {
  const url = 'https://cdn.example/song.mka';
  const kept = new Map<string, unknown>();
  const inspections = new InspectionStore({
    getObject: (key: string, fallback: unknown) => kept.get(key) ?? fallback,
    setObject: (key: string, value: unknown) => kept.set(key, value),
  } as unknown as DatastoreManager);
  inspections.write(inspectionKey(url, {}, false, false, true)!, {
    formatName: 'matroska,webm', subtitles: [],
    audio: [{ index: 0, codec: 'dts', channels: 6, language: 'eng', isDefault: true }],
  } as unknown as MediaMetadata, 'progressive', { type: 'none' });
  const proxy = new MediaProxy(async () => { throw Error('No extra request expected'); });
  const transcoder = new MediaTranscoder({ resolveBinary: () => process.execPath } as unknown as BinaryDownloader);
  transcoder.hostCapability = async () => GPU;
  transcoder.createSession = async () => 'http://127.0.0.1/media/song';
  opened.push(proxy, transcoder);
  const playback = new PlaybackEngine({
    proxy, transcoder, inspections, compatibility: true, nativeEngine: () => ({ available: true, policy: 'aggressive' }),
    diagnostics: { record() {} }, fetchText: async () => null, describeUnreadable: async () => ({ reason: 'unreadable', dead: false }),
  });
  playback.setCapabilities({ video: { h264: true, vp9: true, av1: true, hevc: false, hevc10: false } });
  assert.notEqual((await playback.prepare({ url })).capability.requiredStrategy, 'NATIVE_MPV');
});
