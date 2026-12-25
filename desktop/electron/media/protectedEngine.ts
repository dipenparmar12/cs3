/**
 * Plays Widevine and PlayReady streams, on Windows, through the engine Windows
 * already has: Microsoft Edge WebView2.
 *
 * Electron carries neither module. WebView2 carries both, licensed and updated
 * by Microsoft, so the app ships no DRM code, holds no key and signs nothing:
 * `cs3-protected-player.exe` (native/protected-player/) opens our own page
 * (src/protected/) in it, inside the same child window mpv draws in, and the
 * stream's licence server deals with Microsoft's module directly.
 *
 * The surface is deliberately mpv's. The player's controls, mini player, menus
 * and progress all read an `MpvSnapshot` and call `mpv:*`; `main.ts` sends those
 * calls to whichever of the two is running, so protected playback has the
 * player people know and no second one to maintain.
 */
import { spawn as spawnProcess } from 'node:child_process';
import crypto from 'node:crypto';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Readable, Writable } from 'node:stream';
import type { DrmConfiguration, MediaTransport } from '../../src/types/media.ts';
import type { MpvCommandResult, MpvOpenRequest, MpvSnapshot } from '../../src/types/mpv.ts';
import { AspectRatioMode } from '../../src/types/player.ts';
import {
  protectedFailureMessage,
  RUNTIME_MISSING,
  type HostLine,
  type ProtectedCommand,
  type ProtectedEvent,
  type ProtectedPageState,
  type ProtectedSystem,
} from '../../src/protected/protocol.ts';
import { toWebVtt } from '../subtitles/convert.ts';
import { decodeCertificateBytes } from '../../src/utils/clearKey.ts';
import { describeError } from '../../src/utils/errors.ts';
import { scopedLogger } from '../logging/logger.ts';
import { clampVolume } from './mpvEngine.ts';
import { COALESCE_MS, isSignificantChange } from './mpvEmitPolicy.ts';

const log = scopedLogger('player', { engine: 'webview2' });

/** The page answers within a second or two; a first run of WebView2 sets up its folder. */
const READY_TIMEOUT_MS = 20_000;
/** A licence request is one small exchange. Longer than this is an outage. */
const LICENSE_TIMEOUT_MS = 15_000;
const LICENSE_BODY_LIMIT = 256 * 1024;

export interface HostProcess {
  stdin: Writable;
  stdout: Readable;
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (error: Error) => void): unknown;
  kill(): unknown;
}

export interface ProtectedEngineDeps {
  /** Where `cs3-protected-player.exe` is, or null when this build has none. */
  resolveHost: () => string | null;
  /** The page's own address: the dev server's in development, else null to serve `pageDir`. */
  pageUrl: () => string | null;
  /** The built renderer (`dist/`), which holds `protected-player.html`. */
  pageDir: string;
  /** WebView2 keeps its module and cache here. */
  dataDir: () => string;
  /** The app's HTTP, with the viewer's proxy and DNS settings. */
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  onUpdate: (snapshot: MpvSnapshot) => void;
  /** The licence allows less than the source has. Said once per stream. */
  onLimited?: (height: number, of: number) => void;
  getSubtitleStyle?: () => Record<string, unknown> | null;
  userAgent: string;
  platform?: NodeJS.Platform;
  spawn?: (file: string, args: string[]) => HostProcess;
}

export type ProtectedAvailability =
  | { ok: true; runtimeVersion: string }
  | { ok: false; reason: 'platform' | 'not-built' | 'runtime-missing' };

export interface ProtectedOpen extends MpvOpenRequest {
  drm: DrmConfiguration;
  transport: MediaTransport;
}

interface LicenseRoute {
  url: string | null;
  headers: Record<string, string>;
}

const IDLE_STATE: ProtectedPageState = {
  state: 'loading', positionSeconds: 0, durationSeconds: 0, bufferedRanges: [],
  volume: 100, muted: false, speed: 1, width: 0, height: 0, videoCodec: '', audioCodec: '',
  frameRate: 0, droppedFrames: 0, live: false, videoTracks: [], selectedVideoId: null,
  audioTracks: [], selectedAudioId: null, subtitleTracks: [], selectedSubtitleId: null,
};

const PAGE_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
};

export function isProtectedSystem(type: string | undefined): type is ProtectedSystem {
  return type === 'widevine' || type === 'playready';
}

export class ProtectedEngine {
  private readonly deps: ProtectedEngineDeps;
  private process: HostProcess | null = null;
  private windowHandle?: string;
  private buffer = '';
  private ready: { resolve: () => void; reject: (error: Error) => void } | null = null;

  private server: http.Server | null = null;
  private port = 0;
  /** Names the page and licence addresses, so no other program can use them. */
  private readonly secret = crypto.randomBytes(16).toString('hex');
  private license: LicenseRoute | null = null;

  private sessionId = '';
  private nextSession = 1;
  private url = '';
  private title = '';
  private system: ProtectedSystem = 'widevine';
  private page: ProtectedPageState = IDLE_STATE;
  private error: string | null = null;
  private idle = true;
  private startedAt = 0;
  private lastDelivered: MpvSnapshot | null = null;
  private lastState: MpvSnapshot['state'] | null = null;
  private timer: NodeJS.Timeout | null = null;
  private subtitleStyle: Record<string, unknown> | null = null;

  private playReadyPlayed = false;
  private known: ProtectedAvailability | null = null;
  /** Open and stop arrive in one tick on a source switch; they run in turn. */
  private lifecycle: Promise<unknown> = Promise.resolve();

  constructor(deps: ProtectedEngineDeps) {
    this.deps = deps;
  }

  // --- availability -------------------------------------------------------------

  /**
   * Whether protected streams can play on this computer.
   *
   * Asks the program itself, once: only a yes is remembered, so installing
   * WebView2 is noticed without a restart.
   */
  public async availability(): Promise<ProtectedAvailability> {
    if (this.known) return this.known;
    if ((this.deps.platform ?? process.platform) !== 'win32') return { ok: false, reason: 'platform' };
    const host = this.deps.resolveHost();
    if (!host) return { ok: false, reason: 'not-built' };
    const line = await new Promise<HostLine | null>((resolve) => {
      let text = '';
      try {
        const child = this.spawn(host, ['--check', '1']);
        const timer = setTimeout(() => { child.kill(); resolve(null); }, 5_000);
        child.stdout.on('data', (chunk) => { text += String(chunk); });
        child.on('error', () => { clearTimeout(timer); resolve(null); });
        child.stdout.on('close', () => {
          clearTimeout(timer);
          try { resolve(JSON.parse(text.trim()) as HostLine); } catch { resolve(null); }
        });
      } catch {
        resolve(null);
      }
    });
    if (line?.host !== 'runtime') return { ok: false, reason: 'runtime-missing' };
    this.known = { ok: true, runtimeVersion: line.detail };
    return this.known;
  }

  /** What is known to work here: Widevine with WebView2 itself, PlayReady once a stream has played. */
  public systems(): { widevine?: true; playready?: true } {
    return { ...(this.known?.ok ? { widevine: true as const } : {}), ...(this.playReadyPlayed ? { playready: true as const } : {}) };
  }

  public isRunning(): boolean {
    return this.process !== null;
  }

  private spawn(file: string, args: string[]): HostProcess {
    if (this.deps.spawn) return this.deps.spawn(file, args);
    return spawnProcess(file, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: false }) as unknown as HostProcess;
  }

  // --- opening and closing ----------------------------------------------------------

  private serialize<T>(work: () => Promise<T>): Promise<T> {
    const next = this.lifecycle.then(work, work);
    this.lifecycle = next.catch(() => undefined);
    return next;
  }

  public open(request: ProtectedOpen, windowHandle?: string): Promise<MpvCommandResult> {
    return this.serialize(() => this.openNow(request, windowHandle));
  }

  private async openNow(request: ProtectedOpen, windowHandle?: string): Promise<MpvCommandResult> {
    if (!isProtectedSystem(request.drm.type)) return { ok: false, error: 'This stream is not a Widevine or PlayReady one.' };
    // One page per stream: a module's session never outlives the film it was for.
    await this.stopNow();
    this.idle = false;
    this.sessionId = `p${this.nextSession++}`;
    this.url = request.url;
    this.title = request.title ?? '';
    this.system = request.drm.type;
    this.error = null;
    this.startedAt = Date.now();
    this.page = {
      ...IDLE_STATE,
      volume: clampVolume(request.volume ?? 100),
      muted: Boolean(request.muted),
      speed: request.speed ?? 1,
    };

    const available = await this.availability();
    if (!available.ok) return this.refuse(unavailableMessage(available.reason, this.system));

    try {
      await this.listen();
      this.license = { url: httpAddress(request.drm.licenseUrl), headers: request.drm.licenseHeaders ?? {} };
      await this.launch(windowHandle);
    } catch (error) {
      await this.stopNow();
      this.idle = false;
      return this.refuse(this.error ?? `The protected player could not start: ${describeError(error)}`);
    }

    const certificate = decodeCertificateBytes(request.drm.serverCertificate);
    this.send({
      cmd: 'load',
      url: request.url,
      transport: request.transport === 'dash' || request.transport === 'hls' ? request.transport : 'progressive',
      system: this.system,
      licenseProxy: `http://127.0.0.1:${this.port}/${this.secret}/license`,
      hasLicenseServer: Boolean(this.license.url),
      ...(certificate ? { serverCertificate: Buffer.from(certificate).toString('base64') } : {}),
      startSeconds: request.startSeconds,
      paused: request.paused || request.startProtected,
      volume: this.page.volume,
      muted: this.page.muted,
      speed: this.page.speed,
      audioLanguage: request.audioLanguage,
      videoEnabled: !request.startProtected,
    });
    const style = this.subtitleStyle ?? this.deps.getSubtitleStyle?.();
    if (style) this.send({ cmd: 'subtitleStyle', properties: style });
    this.emit();
    return { ok: true, sessionId: this.sessionId, embedded: Boolean(windowHandle) };
  }

  private refuse(message: string): MpvCommandResult {
    this.fail(message);
    return { ok: false, error: message };
  }

  private async launch(windowHandle?: string): Promise<void> {
    const host = this.deps.resolveHost();
    if (!host) throw new Error('cs3-protected-player.exe is missing');
    const page = this.deps.pageUrl() ?? `http://127.0.0.1:${this.port}/${this.secret}/page/protected-player.html`;
    const child = this.spawn(host, [
      '--url', page,
      '--data', this.deps.dataDir(),
      ...(windowHandle ? ['--parent', windowHandle] : []),
    ]);
    this.process = child;
    this.windowHandle = windowHandle;
    this.buffer = '';
    child.stdout.on('data', (chunk) => this.read(child, String(chunk)));
    child.stdin.on('error', () => undefined);
    child.on('error', (error) => this.gone(child, describeError(error)));
    child.on('exit', (code) => this.gone(child, `exit code ${code}`));

    let timer: NodeJS.Timeout | undefined;
    try {
      await new Promise<void>((resolve, reject) => {
        this.ready = { resolve, reject };
        timer = setTimeout(() => reject(new Error('Microsoft Edge WebView2 did not answer in time')), READY_TIMEOUT_MS);
      });
    } finally {
      clearTimeout(timer);
      this.ready = null;
    }
  }

  private gone(child: HostProcess, why: string): void {
    if (this.process !== child) return;
    this.process = null;
    this.license = null;
    if (this.ready) {
      this.ready.reject(new Error(why));
      return;
    }
    if (!this.idle && !this.error) this.fail(`The protected player closed unexpectedly (${why}).`);
  }

  public stop(): Promise<MpvCommandResult> {
    return this.serialize(async () => {
      if (!this.process) return { ok: true };
      await this.stopNow();
      this.emit();
      return { ok: true };
    });
  }

  public shutdown(): Promise<void> {
    return this.serialize(async () => {
      await this.stopNow();
      this.server?.close();
      this.server?.closeAllConnections();
      this.server = null;
    });
  }

  /** Does not return until the process is gone, so the next open cannot meet this one's exit. */
  private async stopNow(): Promise<void> {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.lastDelivered = null;
    this.idle = true;
    this.license = null;
    const child = this.process;
    if (!child) return;
    this.process = null;
    const exited = new Promise<void>((resolve) => { child.on('exit', () => resolve()); });
    try {
      child.stdin.write('{"host":"quit"}\n');
      child.stdin.end();
    } catch { /* already gone */ }
    let timer: NodeJS.Timeout | undefined;
    const late = await Promise.race([
      exited.then(() => false),
      new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(true), 1500); }),
    ]);
    clearTimeout(timer);
    if (late) child.kill();
  }

  // --- what the program and the page say -----------------------------------------------

  private read(child: HostProcess, chunk: string): void {
    if (this.process !== child) return;
    this.buffer += chunk;
    let end: number;
    while ((end = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, end).trim();
      this.buffer = this.buffer.slice(end + 1);
      if (!line) continue;
      try {
        const message = JSON.parse(line) as HostLine | ProtectedEvent;
        if ('host' in message) this.onHost(message);
        else this.onPage(message);
      } catch (error) {
        log.write('warn', 'unreadable_line', { error: describeError(error) });
      }
    }
  }

  private onHost(line: HostLine): void {
    if (line.host === 'started' || line.host === 'permission') {
      log.write('info', `host_${line.host}`, { detail: line.detail });
      return;
    }
    log.write('warn', `host_${line.host}`, { detail: line.detail });
    if (line.host === 'runtime-missing') {
      this.known = null;
      this.error = RUNTIME_MISSING;
    }
    if (this.ready) this.ready.reject(new Error(line.detail || line.host));
    else if (line.host === 'process-failed' && /^(BrowserProcessExited|RenderProcess)/.test(line.detail)) {
      this.fail('The protected player stopped working. Try again.');
    }
  }

  private onPage(event: ProtectedEvent): void {
    switch (event.type) {
      case 'ready':
        this.ready?.resolve();
        return;
      case 'state':
        this.page = event.state;
        if (this.system === 'playready' && event.state.state === 'playing' && event.state.positionSeconds > 0) this.playReadyPlayed = true;
        this.emit();
        return;
      case 'limited':
        log.write('info', 'resolution_limited', { height: event.height, of: event.of, system: this.system });
        this.deps.onLimited?.(event.height, event.of);
        return;
      case 'error':
        log.write('warn', 'stream_failed', { failure: event.failure, detail: event.detail, system: this.system });
        this.fail(protectedFailureMessage(event.failure, this.system, event.httpStatus));
    }
  }

  // --- snapshots ---------------------------------------------------------------------

  public snapshot(): MpvSnapshot {
    const page = this.page;
    return {
      sessionId: this.sessionId,
      state: this.idle ? 'idle' : this.error ? 'error' : page.state,
      url: this.url,
      title: this.title,
      positionSeconds: page.positionSeconds,
      durationSeconds: page.durationSeconds,
      bufferedSeconds: page.bufferedRanges.find((range) => range.start <= page.positionSeconds && range.end >= page.positionSeconds)?.end
        ?? page.positionSeconds,
      bufferedRanges: page.bufferedRanges,
      paused: page.state === 'paused',
      volume: page.volume,
      muted: page.muted,
      speed: page.speed,
      fullscreen: false,
      width: page.width,
      height: page.height,
      videoCodec: page.videoCodec,
      audioCodec: page.audioCodec,
      hardwareDecoder: '',
      frameRate: page.frameRate,
      droppedFrames: page.droppedFrames,
      videoTracks: page.videoTracks,
      selectedVideoId: page.selectedVideoId,
      audioTracks: page.audioTracks,
      selectedAudioId: page.selectedAudioId,
      subtitleTracks: page.subtitleTracks,
      selectedSubtitleId: page.selectedSubtitleId,
      error: this.error,
      startupLatencyMs: this.startedAt ? Date.now() - this.startedAt : 0,
    };
  }

  /** Decisions at once, moving numbers at most five times a second, as mpv's are. */
  private emit(): void {
    const snapshot = this.snapshot();
    if (snapshot.state !== this.lastState) {
      this.lastState = snapshot.state;
      log.write(snapshot.state === 'error' ? 'warn' : 'info', 'state_changed', {
        playbackState: snapshot.state, system: this.system, height: snapshot.height, error: snapshot.error ?? undefined,
      });
    }
    if (isSignificantChange(this.lastDelivered, snapshot)) return this.deliver(snapshot);
    this.timer ??= setTimeout(() => {
      this.timer = null;
      this.deliver(this.snapshot());
    }, COALESCE_MS);
    this.timer.unref?.();
  }

  private deliver(snapshot: MpvSnapshot): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.lastDelivered = snapshot;
    this.deps.onUpdate(snapshot);
  }

  private fail(message: string): void {
    this.error = message;
    this.emit();
  }

  // --- controls ----------------------------------------------------------------------

  private send(command: ProtectedCommand): MpvCommandResult {
    if (!this.process) return { ok: false, error: 'The protected player is not running.' };
    this.process.stdin.write(`${JSON.stringify(command)}\n`);
    return { ok: true };
  }

  public setPaused = async (value: boolean) => this.send({ cmd: 'pause', value });
  public seek = async (seconds: number, mode: 'fast' | 'exact' = 'exact') =>
    this.send({ cmd: 'seek', seconds, exact: mode === 'exact' });
  public setVolume = async (volume: number) => this.send({ cmd: 'volume', value: clampVolume(volume) });
  public setMuted = async (value: boolean) => this.send({ cmd: 'mute', value });
  public setSpeed = async (speed: number) => this.send({ cmd: 'speed', value: Math.max(0.25, Math.min(4, speed)) });
  public setVideoEnabled = async (value: boolean) => this.send({ cmd: 'videoEnabled', value });
  public setVideoTrack = async (id: number | 'auto' | 'no') => this.send({ cmd: 'videoTrack', id });
  public setAudioTrack = async (id: number | null) => this.send({ cmd: 'audioTrack', id });
  public setSubtitleTrack = async (id: number | null) => this.send({ cmd: 'subtitleTrack', id });
  public setSubtitleDelay = async (seconds: number) => this.send({ cmd: 'subtitleDelay', seconds });
  /** The app's own window goes full screen; this surface follows its size. */
  public setFullscreen = async (_on: boolean): Promise<MpvCommandResult> => ({ ok: true });

  public async setVideoScaling(mode: AspectRatioMode): Promise<MpvCommandResult> {
    return this.send({
      cmd: 'scaling',
      fit: mode === AspectRatioMode.Crop ? 'cover' : mode === AspectRatioMode.Stretch ? 'fill' : 'contain',
      ratio: mode === AspectRatioMode.SixteenNine ? 16 / 9 : mode === AspectRatioMode.FourThree ? 4 / 3 : null,
    });
  }

  public async setSubtitleStyle(properties: Record<string, unknown>): Promise<MpvCommandResult> {
    this.subtitleStyle = { ...(this.subtitleStyle ?? this.deps.getSubtitleStyle?.() ?? {}), ...properties };
    return this.process ? this.send({ cmd: 'subtitleStyle', properties: this.subtitleStyle }) : { ok: true };
  }

  /** `source` is an address or a local file; the page is sent the text, as WebVTT. */
  public async addSubtitle(source: string, title = 'Subtitles', language = '', select = true): Promise<MpvCommandResult> {
    try {
      const text = /^https?:/i.test(source)
        ? await (await this.deps.fetch(source, { signal: AbortSignal.timeout(LICENSE_TIMEOUT_MS) })).text()
        : await fs.promises.readFile(source, 'utf8');
      const vtt = toWebVtt(text);
      if (!vtt.includes('-->')) return { ok: false, error: 'This subtitle holds no text that can be shown over a protected stream.' };
      return this.send({ cmd: 'addSubtitle', vtt, title, language, select });
    } catch (error) {
      return { ok: false, error: `The subtitle could not be read: ${describeError(error)}` };
    }
  }

  // --- the loopback address: the page and the licence ------------------------------------

  private listen(): Promise<void> {
    if (this.server) return Promise.resolve();
    const server = http.createServer((request, response) => {
      void this.serve(request, response).catch(() => {
        if (!response.headersSent) response.writeHead(502);
        response.end();
      });
    });
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        this.port = (server.address() as AddressInfo).port;
        this.server = server;
        resolve();
      });
    });
  }

  private async serve(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    const host = request.headers.host ?? '';
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://127.0.0.1');
    const [, secret, kind, ...rest] = pathname.split('/');
    // As the media proxy does: loopback by name only, against DNS rebinding.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) || secret !== this.secret) {
      response.writeHead(404).end();
      return;
    }
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', '*');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    if (kind === 'page' && request.method === 'GET') return this.servePage(rest.join('/'), response);
    if (kind === 'license' && request.method === 'POST') return this.serveLicense(request, searchParams.get('to'), response);
    response.writeHead(404).end();
  }

  private async servePage(name: string, response: http.ServerResponse): Promise<void> {
    const file = path.resolve(this.deps.pageDir, decodeURIComponent(name));
    const type = PAGE_TYPES[path.extname(file)];
    if (!type || !file.startsWith(path.resolve(this.deps.pageDir) + path.sep)) {
      response.writeHead(404).end();
      return;
    }
    const body = await fs.promises.readFile(file);
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' }).end(body);
  }

  /**
   * Passes the module's sealed request to the licence server and the sealed
   * answer back, unread. It is here because a page may not set the headers some
   * servers ask for, and because those servers do not expect a page at all.
   *
   * Only the headers the source declared for its licence are added, as on
   * Android; the stream's own cookies and referrer are not.
   */
  private async serveLicense(request: http.IncomingMessage, fromManifest: string | null, response: http.ServerResponse): Promise<void> {
    const route = this.license;
    // The source's own address wins; the manifest's is used only without one.
    const target = route?.url ?? httpAddress(fromManifest ?? undefined);
    if (!route || !target) {
      response.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of request) {
      size += (chunk as Buffer).length;
      if (size > LICENSE_BODY_LIMIT) {
        response.writeHead(413).end();
        return;
      }
      chunks.push(chunk as Buffer);
    }
    const headers: Record<string, string> = { 'User-Agent': this.deps.userAgent };
    // PlayReady's request names its own SOAP action.
    for (const name of ['content-type', 'soapaction']) {
      const value = request.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    for (const [name, value] of Object.entries(route.headers)) {
      const same = Object.keys(headers).find((known) => known.toLowerCase() === name.toLowerCase());
      if (same) delete headers[same];
      headers[name] = value;
    }
    const startedAt = Date.now();
    let answer: Response;
    try {
      answer = await this.deps.fetch(target, {
        method: 'POST', headers, body: Buffer.concat(chunks), signal: AbortSignal.timeout(LICENSE_TIMEOUT_MS),
      });
    } catch (error) {
      log.write('warn', 'license_unreachable', { url: target, error: describeError(error), system: this.system });
      response.writeHead(504).end();
      return;
    }
    const body = Buffer.from(await answer.arrayBuffer());
    log.write(answer.ok ? 'info' : 'warn', 'license_answered', {
      url: target, httpStatus: answer.status, durationMs: Date.now() - startedAt, system: this.system,
    });
    response.writeHead(answer.status, { 'Content-Type': answer.headers.get('content-type') ?? 'application/octet-stream' }).end(body);
  }
}

function httpAddress(value: string | undefined): string | null {
  try {
    const url = new URL(value ?? '');
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

/** Why protected streams cannot play here, before one is even tried. */
export function unavailableMessage(reason: 'platform' | 'not-built' | 'runtime-missing', system: ProtectedSystem): string {
  if (reason === 'runtime-missing') return RUNTIME_MISSING;
  const name = system === 'widevine' ? 'Widevine' : 'PlayReady';
  if (reason === 'platform') return `This stream is protected by ${name}, which the app can open on Windows only. Try another source.`;
  return `This stream is protected by ${name}, and this copy of the app was built without the player for it.`;
}
