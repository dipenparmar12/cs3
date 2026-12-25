/**
 * The protected player's page: a `<video>` and Shaka in WebView2, told what to do
 * by the app and saying back what it sees (`protocol.ts`).
 *
 * It draws the picture and the subtitles and nothing else. The controls, menus
 * and messages are the app's own, over it, as they are over mpv.
 */
import shaka from 'shaka-player';
import { failureFromShaka, type ProtectedCommand, type ProtectedEvent, type ProtectedLoad } from './protocol';
import { cueCss, drmSettings, hasCurrentPlayReady, qualityTracks, type VariantLike } from './pageModel';
import type { MpvTrack } from '../types/mpv';

interface WebViewBridge {
  postMessage(message: ProtectedEvent): void;
  addEventListener(type: 'message', listener: (event: { data: ProtectedCommand }) => void): void;
}
const bridge = (window as unknown as { chrome?: { webview?: WebViewBridge } }).chrome?.webview;

const video = document.querySelector('video')!;
const cueStyle = document.head.appendChild(document.createElement('style'));
const say = (event: ProtectedEvent) => bridge?.postMessage(event);

/** Stated, because the app's loopback addresses have no file extension to read it from. */
const MIME = { dash: 'application/dash+xml', hls: 'application/x-mpegurl', progressive: 'video/mp4' } as const;

let player: shaka.Player | null = null;
let loaded = false;
let failed = false;
/** What the viewer last asked for, so a stall never reads as a pause. */
let wantsPaused = false;
let subtitleDelay = 0;
let codecs = { video: '', audio: '' };
let hasLicenseServer = false;
/** Heights the manifest offered, before the licence had its say. */
let tallest = 0;
let limitedAt = 0;

/** Subtitle files handed over by the app. Their ids start far above Shaka's. */
const attached: Array<{ id: number; track: TextTrack; title: string; language: string; cues: Array<{ cue: VTTCue; start: number; end: number }> }> = [];
let nextAttached = 1_000_000;
let selectedAttached: number | null = null;

function fail(error: unknown): void {
  // Shaka goes on to report what follows from the first error; only that one is the reason.
  if (failed) return;
  const detail = (error as { detail?: unknown })?.detail ?? error;
  const { code = 0, severity, data = [] } = detail as { code?: number; severity?: number; data?: unknown[] };
  if (loaded && severity === shaka.util.Error.Severity.RECOVERABLE) return;
  failed = true;
  const inner = data.find((item): item is { code?: number; data?: unknown[] } => item instanceof shaka.util.Error);
  const status = [...data, ...(inner?.data ?? [])].find((item): item is number => typeof item === 'number' && item >= 400 && item < 600);
  say({
    type: 'error',
    failure: failureFromShaka(code, status, hasLicenseServer),
    // Codes only: the rest of Shaka's data holds addresses, which may be signed.
    detail: `shaka ${code}${inner?.code ? `/${inner.code}` : ''}${code ? '' : ` ${String((error as Error)?.message ?? error)}`}`,
    ...(status ? { httpStatus: status } : {}),
  });
}

async function load(request: ProtectedLoad): Promise<void> {
  video.volume = Math.max(0, Math.min(1, request.volume / 100));
  video.muted = request.muted;
  video.defaultPlaybackRate = video.playbackRate = request.speed;
  wantsPaused = Boolean(request.paused);
  hasLicenseServer = request.hasLicenseServer;
  setVideoEnabled(request.videoEnabled);

  shaka.polyfill.installAll();
  player = new shaka.Player();
  await player.attach(video);
  player.addEventListener('error', fail);
  for (const event of ['trackschanged', 'variantchanged', 'adaptation', 'textchanged']) player.addEventListener(event, changed);

  const licence = request.licenseProxy;
  player.configure({
    preferredDecodingAttributes: ['smooth', 'powerEfficient'],
    // A subtitle file that is gone never stops the film.
    streaming: { ignoreTextStreamFailures: true },
    ...(request.audioLanguage ? { preferredAudio: [{ language: request.audioLanguage }] } : {}),
    drm: drmSettings(request, {
      serverCertificate: request.serverCertificate
        ? Uint8Array.from(atob(request.serverCertificate), (c) => c.charCodeAt(0))
        : undefined,
      currentPlayReady: request.system !== 'playready' || await hasCurrentPlayReady(navigator),
    }),
  });
  player.getNetworkingEngine()?.registerRequestFilter((type, message) => {
    if (type !== shaka.net.NetworkingEngine.RequestType.LICENSE) return;
    // An address from the manifest goes through the app too, which adds the
    // headers a page may not set.
    message.uris = message.uris.map((uri) => (uri.startsWith(licence) ? uri : `${licence}?to=${encodeURIComponent(uri)}`));
  });

  await player.load(request.url, request.startSeconds && request.startSeconds > 0 ? request.startSeconds : null, MIME[request.transport]);
  loaded = true;
  readCodecs();
  checkLimit();
  if (!wantsPaused) await video.play().catch(() => undefined);
  changed();
}

function readCodecs(): void {
  const active = player?.getVariantTracks().find((track) => track.active);
  if (active) codecs = { video: active.videoCodec ?? '', audio: active.audioCodec ?? '' };
}

/** A licence may cover only the lower resolutions; Shaka then leaves the rest out without a word. */
function checkLimit(): void {
  const heights = (player?.getVariantTracks() ?? []).map((track) => track.height ?? 0);
  const manifest = player?.getManifest();
  for (const variant of manifest?.variants ?? []) tallest = Math.max(tallest, variant.video?.height ?? 0);
  const height = Math.max(0, ...heights);
  if (height > 0 && height < tallest && limitedAt !== height) {
    limitedAt = height;
    say({ type: 'limited', height, of: tallest });
  }
}

function setVideoEnabled(enabled: boolean): void {
  video.style.visibility = enabled ? 'visible' : 'hidden';
}

// --- tracks -------------------------------------------------------------------

function audioTracks(): MpvTrack[] {
  return (player?.getAudioTracks() ?? []).map((track, index) => ({
    id: index + 1,
    type: 'audio',
    title: track.label ?? track.roles.find((role) => role !== 'main'),
    language: track.language || undefined,
    codec: track.codecs ?? undefined,
    channels: track.channelsCount ?? undefined,
    isDefault: track.primary,
    isForced: false,
    selected: track.active,
    external: false,
  }));
}

function subtitleTracks(): MpvTrack[] {
  const inStream = (player?.getTextTracks() ?? []).map((track) => ({
    id: track.id,
    type: 'sub',
    title: track.label ?? undefined,
    language: track.language,
    isDefault: Boolean(track.primary),
    isForced: Boolean(track.forced),
    selected: selectedAttached === null && track.active,
    external: false,
  }));
  return [
    ...inStream,
    ...attached.map((entry) => ({
      id: entry.id,
      type: 'sub',
      title: entry.title,
      language: entry.language || undefined,
      isDefault: false,
      isForced: false,
      selected: selectedAttached === entry.id,
      external: true,
    })),
  ];
}

function selectSubtitle(id: number | null): void {
  const mine = attached.find((entry) => entry.id === id);
  selectedAttached = mine ? mine.id : null;
  for (const entry of attached) entry.track.mode = entry === mine ? 'showing' : 'hidden';
  const theirs = mine ? undefined : player?.getTextTracks().find((track) => track.id === id);
  player?.selectTextTrack(theirs ?? null);
  changed();
}

function parseVtt(vtt: string): Promise<VTTCue[]> {
  return new Promise((resolve) => {
    // The browser's own parser, so what plays here reads as it does in the app's player.
    const element = document.createElement('track');
    const url = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
    const done = (cues: VTTCue[]) => {
      URL.revokeObjectURL(url);
      element.remove();
      resolve(cues);
    };
    element.onload = () => done([...(element.track.cues ?? [])] as VTTCue[]);
    element.onerror = () => done([]);
    video.append(element);
    element.track.mode = 'hidden';
    element.src = url;
  });
}

async function addSubtitle(vtt: string, title: string, language: string, select: boolean): Promise<void> {
  const cues = await parseVtt(vtt);
  const id = nextAttached++;
  const track = video.addTextTrack('subtitles', title, language);
  track.mode = 'hidden';
  const entry = { id, track, title, language, cues: cues.map((cue) => ({ cue, start: cue.startTime, end: cue.endTime })) };
  for (const { cue } of entry.cues) track.addCue(cue);
  attached.push(entry);
  delaySubtitles(entry);
  if (select) selectSubtitle(id);
  else changed();
}

function delaySubtitles(entry: (typeof attached)[number]): void {
  for (const { cue, start, end } of entry.cues) {
    cue.startTime = Math.max(0, start + subtitleDelay);
    cue.endTime = Math.max(0, end + subtitleDelay);
  }
}

// --- state --------------------------------------------------------------------

function state(): void {
  if (failed) return;
  const quality = video.getVideoPlaybackQuality();
  const active = player?.getVariantTracks().find((track) => track.active);
  const live = Boolean(player?.isLive());
  const audio = audioTracks();
  const subtitles = subtitleTracks();
  const variants = (player?.getVariantTracks() ?? []) as VariantLike[];
  const videos = qualityTracks(variants);
  const adaptive = player?.getConfiguration().abr.enabled !== false;
  say({
    type: 'state',
    state: {
      state: !loaded ? 'loading'
        : video.ended ? 'ended'
          : wantsPaused ? 'paused'
            : video.readyState < 3 || video.seeking || video.paused ? 'buffering' : 'playing',
      positionSeconds: video.currentTime,
      durationSeconds: Number.isFinite(video.duration) && !live ? video.duration : 0,
      bufferedRanges: Array.from({ length: video.buffered.length }, (_, index) => ({
        start: video.buffered.start(index),
        end: video.buffered.end(index),
      })),
      volume: Math.round(video.volume * 100),
      muted: video.muted,
      speed: video.playbackRate,
      width: video.videoWidth,
      height: video.videoHeight,
      videoCodec: codecs.video,
      audioCodec: codecs.audio,
      frameRate: active?.frameRate ?? 0,
      droppedFrames: quality.droppedVideoFrames,
      live,
      videoTracks: videos,
      selectedVideoId: adaptive ? null : videos.find((track) => track.selected)?.id ?? null,
      audioTracks: audio,
      selectedAudioId: audio.find((track) => track.selected)?.id ?? null,
      subtitleTracks: subtitles,
      selectedSubtitleId: subtitles.find((track) => track.selected)?.id ?? null,
    },
  });
}

function changed(): void {
  if (loaded) {
    readCodecs();
    checkLimit();
  }
  state();
}

function selectQuality(id: number | 'auto' | 'no'): void {
  if (!player) return;
  if (id === 'no') return setVideoEnabled(false);
  if (id === 'auto') {
    player.configure({ abr: { enabled: true } });
    return changed();
  }
  const variants = player.getVariantTracks();
  const now = variants.find((track) => track.active);
  // The same sound track where this height has it, then the same language.
  const closeness = (track: (typeof variants)[number]) =>
    (track.audioId === now?.audioId ? 2 : 0) + (track.language === now?.language ? 1 : 0);
  const target = variants.filter((track) => track.height === id)
    .sort((a, b) => closeness(b) - closeness(a) || (b.bandwidth ?? 0) - (a.bandwidth ?? 0))[0];
  if (!target) return;
  player.configure({ abr: { enabled: false } });
  player.selectVariantTrack(target, true);
  changed();
}

function selectAudio(id: number | null): void {
  if (!player || id === null) return;
  const choice = player.getAudioTracks()[id - 1];
  if (choice) player.selectAudioTrack(choice);
  changed();
}

function run(command: ProtectedCommand): void | Promise<void> {
  switch (command.cmd) {
    case 'load': return load(command);
    case 'pause':
      wantsPaused = command.value;
      if (command.value) video.pause();
      else void video.play().catch(() => undefined);
      return state();
    case 'seek':
      video.currentTime = Math.max(0, command.seconds);
      return state();
    case 'volume': video.volume = Math.max(0, Math.min(1, command.value / 100)); return state();
    case 'mute': video.muted = command.value; return state();
    case 'speed': video.playbackRate = command.value; return state();
    case 'videoEnabled': return setVideoEnabled(command.value);
    case 'videoTrack': return selectQuality(command.id);
    case 'audioTrack': return selectAudio(command.id);
    case 'subtitleTrack': return selectSubtitle(command.id);
    case 'addSubtitle': return addSubtitle(command.vtt, command.title, command.language, command.select);
    case 'subtitleDelay':
      subtitleDelay = command.seconds;
      return attached.forEach(delaySubtitles);
    case 'subtitleStyle': cueStyle.textContent = cueCss(command.properties); return;
    case 'scaling':
      video.style.objectFit = command.ratio ? 'fill' : command.fit;
      video.style.setProperty('--ratio', String(command.ratio ?? 1));
      video.classList.toggle('forced-ratio', command.ratio !== null);
  }
}

for (const event of ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'ended', 'durationchange', 'resize', 'volumechange', 'ratechange', 'timeupdate', 'progress']) {
  video.addEventListener(event, state);
}
video.addEventListener('error', () => fail(video.error ?? new Error('The picture could not be decoded.')));
bridge?.addEventListener('message', ({ data }) => {
  void Promise.resolve().then(() => run(data)).catch(fail);
});
say({ type: 'ready' });
