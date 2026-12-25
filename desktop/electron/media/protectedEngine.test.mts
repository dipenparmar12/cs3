import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import type { MpvSnapshot } from '../../src/types/mpv.ts';
import type { ProtectedEvent, ProtectedLoad, ProtectedPageState } from '../../src/protected/protocol.ts';
import { ProtectedEngine, unavailableMessage, type HostProcess, type ProtectedEngineDeps, type ProtectedOpen } from './protectedEngine.ts';

/** Stands in for cs3-protected-player.exe and the page in it. */
class FakeHost extends EventEmitter implements HostProcess {
  stdin = new PassThrough();
  stdout = new PassThrough();
  received: Array<Record<string, unknown>> = [];
  killed = false;
  args: string[];
  constructor(args: string[]) {
    super();
    this.args = args;
    let text = '';
    this.stdin.on('data', (chunk) => {
      text += String(chunk);
      const lines = text.split('\n');
      text = lines.pop()!;
      for (const line of lines) {
        const message = JSON.parse(line);
        this.received.push(message);
        if (message.host === 'quit') this.exit(0);
      }
    });
  }
  say(message: ProtectedEvent | { host: string; detail: string }) { this.stdout.write(`${JSON.stringify(message)}\n`); }
  exit(code: number) { this.stdout.end(); setImmediate(() => this.emit('exit', code)); }
  kill() { this.killed = true; this.exit(1); }
  get load() { return this.received.find((message) => message.cmd === 'load') as unknown as ProtectedLoad; }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

const PLAYING: ProtectedPageState = {
  state: 'playing', positionSeconds: 12, durationSeconds: 600, bufferedRanges: [{ start: 0, end: 40 }],
  volume: 80, muted: false, speed: 1, width: 1280, height: 720, videoCodec: 'avc1', audioCodec: 'mp4a',
  frameRate: 24, droppedFrames: 0, live: false, videoTracks: [], selectedVideoId: null,
  audioTracks: [], selectedAudioId: null, subtitleTracks: [], selectedSubtitleId: null,
};

function setup(over: Partial<ProtectedEngineDeps> = {}, runtime = true) {
  const hosts: FakeHost[] = [];
  const updates: MpvSnapshot[] = [];
  const asked: Array<{ url: string; init: RequestInit }> = [];
  const engine = new ProtectedEngine({
    platform: 'win32',
    resolveHost: () => 'cs3-protected-player.exe',
    pageUrl: () => null,
    pageDir: os.tmpdir(),
    dataDir: () => '/data',
    userAgent: 'UA',
    fetch: async (url, init) => { asked.push({ url, init }); return new Response('sealed answer'); },
    onUpdate: (snapshot) => updates.push(snapshot),
    spawn: (_file, args) => {
      const host = new FakeHost(args);
      if (args[0] === '--check') {
        setImmediate(() => { host.say(runtime ? { host: 'runtime', detail: '159.0' } : { host: 'runtime-missing', detail: '' }); host.exit(0); });
      } else {
        hosts.push(host);
        setImmediate(() => host.say({ type: 'ready' }));
      }
      return host;
    },
    ...over,
  });
  return { engine, hosts, updates, asked };
}

const request = (over: Partial<ProtectedOpen> = {}): ProtectedOpen => ({
  url: 'http://127.0.0.1:1/stream/a', transport: 'dash',
  drm: { type: 'widevine', licenseUrl: 'https://licence.example/wv', licenseHeaders: { 'X-AxDRM-Message': 'token' } },
  ...over,
});

function post(url: string, body: string, headers: Record<string, string> = {}): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const call = http.request(url, { method: 'POST', headers }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; }).on('end', () => resolve({ status: response.statusCode!, text }));
    });
    call.on('error', reject).end(body);
  });
}

test('opens the page in the given window and hands it the stream, never the licence address or its headers', async () => {
  const { engine, hosts } = setup();
  const result = await engine.open(request({ startSeconds: 90, volume: 40, muted: true, audioLanguage: 'hin' }), '4242');
  await settle();
  assert.deepEqual({ ok: result.ok, embedded: result.embedded }, { ok: true, embedded: true });
  assert.deepEqual(hosts[0].args.slice(2), ['--data', '/data', '--parent', '4242']);
  const { load } = hosts[0];
  assert.equal(load.system, 'widevine');
  assert.equal(load.startSeconds, 90);
  assert.equal(load.volume, 40);
  assert.equal(load.muted, true);
  assert.equal(load.audioLanguage, 'hin');
  assert.equal(load.hasLicenseServer, true);
  assert.doesNotMatch(JSON.stringify(load), /licence\.example|token/);
  await engine.shutdown();
});

test('the licence request goes out with the declared headers, and the answer comes back unread', async () => {
  const { engine, hosts, asked } = setup();
  await engine.open(request({ drm: { type: 'playready', licenseUrl: 'https://licence.example/pr', licenseHeaders: { 'Content-Type': 'text/custom' } } }));
  await settle();
  const answer = await post(hosts[0].load.licenseProxy, 'sealed request', { 'Content-Type': 'text/xml', SOAPAction: '"Acquire"', Cookie: 'x=1' });
  assert.deepEqual(answer, { status: 200, text: 'sealed answer' });
  assert.equal(asked[0].url, 'https://licence.example/pr');
  assert.equal(String(asked[0].init.body), 'sealed request');
  assert.deepEqual(asked[0].init.headers, { 'User-Agent': 'UA', soapaction: '"Acquire"', 'Content-Type': 'text/custom' });
  await engine.shutdown();
});

test('an address in the manifest is used only when the source gave none', async () => {
  const { engine, hosts, asked } = setup();
  await engine.open(request());
  await settle();
  const elsewhere = '?to=' + encodeURIComponent('https://manifest.example/lic');
  await post(hosts[0].load.licenseProxy + elsewhere, 'x');
  assert.equal(asked[0].url, 'https://licence.example/wv');

  await engine.open(request({ drm: { type: 'widevine' } }));
  await settle();
  assert.equal(hosts[1].load.hasLicenseServer, false);
  await post(hosts[1].load.licenseProxy + elsewhere, 'x');
  assert.equal(asked[1].url, 'https://manifest.example/lic');
  assert.equal((await post(hosts[1].load.licenseProxy + '?to=file:///etc/passwd', 'x')).status, 404);
  await engine.shutdown();
});

test('the loopback address answers nobody without the secret, and serves no file outside the page folder', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-page-'));
  fs.mkdirSync(path.join(dir, 'dist'));
  fs.writeFileSync(path.join(dir, 'secret.html'), 'no');
  fs.writeFileSync(path.join(dir, 'dist', 'protected-player.html'), 'page');
  const { engine, hosts, asked } = setup({ pageDir: path.join(dir, 'dist') });
  await engine.open(request());
  await settle();
  const page = hosts[0].args[1];
  assert.equal(await (await fetch(page)).text(), 'page');
  assert.equal((await fetch(page.replace('protected-player.html', '..%2Fsecret.html'))).status, 404);
  assert.equal((await post(hosts[0].load.licenseProxy.replace(/\/[0-9a-f]{32}\//, `/${'0'.repeat(32)}/`), 'x')).status, 404);
  assert.equal((await post(hosts[0].load.licenseProxy, 'x', { Host: 'evil.example' })).status, 404);
  assert.equal(asked.length, 0);
  await engine.shutdown();
  fs.rmSync(dir, { recursive: true });
});

test('a refused licence reaches the player as a sentence, with the state it happened in', async () => {
  const { engine, hosts, updates } = setup();
  await engine.open(request());
  hosts[0].say({ type: 'error', failure: 'license-refused', httpStatus: 403, detail: 'shaka 6007' });
  await settle();
  const last = updates.at(-1)!;
  assert.equal(last.state, 'error');
  assert.match(last.error!, /Widevine licence server refused this request \(HTTP 403\)/);
  await engine.shutdown();
});

test('what the page sees becomes the snapshot the controls read', async () => {
  const { engine, hosts, updates } = setup();
  await engine.open(request());
  hosts[0].say({ type: 'state', state: PLAYING });
  await settle();
  const last = updates.at(-1)!;
  assert.equal(last.state, 'playing');
  assert.equal(last.positionSeconds, 12);
  assert.equal(last.bufferedSeconds, 40);
  assert.equal(last.url, 'http://127.0.0.1:1/stream/a');
  assert.deepEqual(engine.systems(), { widevine: true });
  await engine.shutdown();
});

test('stopping while it is still starting leaves nothing running', async () => {
  const { engine, hosts, updates } = setup();
  const opening = engine.open(request());
  const stopping = engine.stop();
  await Promise.all([opening, stopping]);
  assert.equal(engine.isRunning(), false);
  assert.equal(hosts[0].killed, false, 'it was asked to quit, and did');
  assert.notEqual(updates.at(-1)!.state, 'ended', 'an ended film would start the next episode');
  await engine.shutdown();
});

test('a player that dies on its own is an error, not an end', async () => {
  const { engine, hosts, updates } = setup();
  await engine.open(request());
  hosts[0].say({ type: 'state', state: PLAYING });
  hosts[0].exit(5);
  await settle();
  await settle();
  assert.equal(updates.at(-1)!.state, 'error');
  assert.equal(engine.isRunning(), false);
  await engine.shutdown();
});

test('says why it cannot play here, and notices WebView2 once it is installed', async () => {
  const linux = setup({ platform: 'linux' });
  assert.deepEqual(await linux.engine.availability(), { ok: false, reason: 'platform' });
  assert.match(unavailableMessage('platform', 'playready'), /PlayReady, which the app can open on Windows only/);

  assert.deepEqual(await setup({ resolveHost: () => null }).engine.availability(), { ok: false, reason: 'not-built' });

  let installed = false;
  const { engine } = setup({
    spawn: (_file, args) => {
      const host = new FakeHost(args);
      setImmediate(() => { host.say(installed ? { host: 'runtime', detail: '1' } : { host: 'runtime-missing', detail: '' }); host.exit(0); });
      return host;
    },
  });
  const refused = await engine.open(request());
  assert.match(refused.error!, /WebView2, which is missing/);
  installed = true;
  assert.equal((await engine.availability()).ok, true);
});

test('a subtitle goes to the page as text it can show', async () => {
  const file = path.join(os.tmpdir(), `cs3-${process.pid}.srt`);
  fs.writeFileSync(file, '1\n00:00:01,000 --> 00:00:02,500\nHello\n');
  const { engine, hosts } = setup();
  await engine.open(request());
  assert.deepEqual(await engine.addSubtitle(file, 'English', 'en', true), { ok: true });
  await settle();
  const sent = hosts[0].received.find((message) => message.cmd === 'addSubtitle')!;
  assert.match(String(sent.vtt), /^WEBVTT[\s\S]*00:00:01\.000 --> 00:00:02\.500/);
  assert.equal((await engine.addSubtitle('/nowhere.srt')).ok, false);
  await engine.shutdown();
  fs.rmSync(file);
});
