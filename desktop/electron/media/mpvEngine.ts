import { spawn, execFile, type ChildProcess } from 'child_process';
import net from 'net';
import os from 'os';
import path from 'path';
import fs from 'fs';
import {
  DEFAULT_PICTURE_AND_SOUND,
  type MpvChapter,
  type MpvCommandResult,
  type MpvEngineStatus,
  type MpvOpenRequest,
  type MpvSnapshot,
  type MpvTrack,
  type PictureAndSoundSettings,
} from '../../src/types/mpv.ts';
import { AspectRatioMode } from '../../src/types/player.ts';
import { optionName, refusedOption } from './mpvOptions.ts';
import { scopedLogger } from '../logging/logger.ts';
import { describeError } from '../../src/utils/errors.ts';
import { COALESCE_MS, isSignificantChange } from './mpvEmitPolicy.ts';
import { DropWatch } from './smoothPlayback.ts';
import {
  LIGHT_DRAWING,
  normalizePictureAndSound,
  pictureAndSoundArgs,
  pictureAndSoundProperties,
} from './mpvMediaProfile.ts';
import { appStorage } from '../storage/appStorage.ts';
import { MPV_DEFAULT_AUDIO, audioAtLaunch, rememberObserved, rememberRequested, type MpvAudio } from './mpvAudioState.ts';

/** `sun_path` is 104 bytes on macOS and 108 on Linux; leave room for the terminator. */
const MAX_SOCKET_PATH_BYTES = 100;

const log = scopedLogger('mpv');

/**
 * The native media engine: mpv, owned and driven by this app.
 *
 * The premise, measured rather than assumed. Chromium decodes H.264, VP8, VP9
 * and AV1 and nothing else; everything past that — HEVC, 10-bit, HDR, VC-1,
 * MPEG-2, AC-3, DTS, TrueHD — reaches the viewer today only by being re-encoded
 * through ffmpeg, and that conversion is where the product loses. A 4K HEVC
 * 10-bit release becomes 1080p 8-bit H.264 with its HDR metadata discarded and
 * its 5.1 flattened to stereo, at 100% of a CPU core, and on a machine with no
 * GPU encoder it does not even keep up with realtime. mpv carries its own
 * FFmpeg and hands the compressed bitstream straight to D3D11VA, NVDEC, Vulkan
 * or VideoToolbox: the same file plays untouched, at full resolution, at a
 * couple of percent of one core.
 *
 * So this is not a fallback for our bugs. It is the path for the category of
 * stream the browser will never decode, and `decisionEngine` routes to it from
 * measured metadata exactly as it routes to the transcoder.
 *
 * **The URL handed to mpv is the proxied one**, for the same reason
 * `externalPlayer` hands over the proxied URL: provider links routinely 403
 * without the `Referer` the extension supplied, and the loopback proxy has
 * applied it already. `http-header-fields` is still passed when headers arrive
 * with the request, because a caller may hold a link the proxy never saw.
 *
 * The main process can supply a Windows child HWND. Both presentations use the same decoder and IPC transport.
 */

/** How long to keep trying to reach the IPC endpoint mpv creates on startup. */
const IPC_CONNECT_TIMEOUT_MS = 10_000;
const IPC_CONNECT_INTERVAL_MS = 60;
/** A command that has not answered by now is not going to; mpv is wedged. */
const COMMAND_TIMEOUT_MS = 8_000;

/**
 * Properties observed for the lifetime of a session.
 *
 * Observation rather than polling: mpv pushes a `property-change` event when a
 * value moves, so the renderer's timeline is driven by the decoder's own clock
 * instead of a `setInterval` guessing at it. The list is deliberately short —
 * every entry costs a message per change, and `time-pos` alone fires at least
 * once a second for the whole film.
 */
const OBSERVED = [
  'time-pos',
  'duration',
  'pause',
  'volume',
  'mute',
  'speed',
  'eof-reached',
  'idle-active',
  'paused-for-cache',
  'demuxer-cache-time',
  'demuxer-cache-state',
  'cache-speed',
  'track-list',
  'aid',
  'sid',
  'sub-visibility',
  'video-params',
  'video-codec',
  'audio-codec-name',
  'hwdec-current',
  'estimated-vf-fps',
  'container-fps',
  'frame-drop-count',
  'media-title',
  'chapter-list',
  'metadata/by-key/icy-title',
  'fullscreen',
] as const;

/**
 * What the keys do in mpv's own window.
 *
 * Bound one at a time over IPC rather than by turning on
 * `--input-default-bindings`, and the difference is not tidiness.
 *
 * mpv's default set includes `q`, `Q` and `Ctrl+q`, all of which **quit the
 * process**. That is not "the viewer closed the video" to this app: the child
 * exits, and an exit while playing is the credits as far as `child.on('exit')`
 * is concerned — so `NativeEngineStage` would receive `ended`, call `onEnded()`
 * and start the next episode. Someone pressing `q` to stop watching would be
 * given episode 4. The defaults also include `s`, which writes a screenshot
 * next to the working directory, and a dozen bindings for features this window
 * does not own.
 *
 * So the set is enumerated. Every entry matches what the same key already does
 * in `VideoPlayer` — `SKIP_SECONDS` is 10 there and 10 here — because the two
 * windows belong to one player and a key that seeks 10 seconds in one and 60 in
 * the other is worse than a key that does nothing.
 *
 * Volume and mute are here rather than only on the OSC slider because the
 * request was for volume control and a slider is the fiddliest way to offer it.
 * Everything mpv changes this way is already in {@link OBSERVED}, so our own
 * control bar follows along without a second sync path.
 */
/**
 * The volume ceiling, shared by the launch argument, the setter and mpv itself.
 *
 * 100 rather than mpv's default 130 because the number has to mean the same
 * thing in both windows and in the `<video>` element the renderer keeps mounted
 * beside this engine — see `--volume-max` in {@link MpvEngine.buildArgs}.
 */
export const MAX_VOLUME = 100;

/** Volume as mpv and the app both agree to express it: an integer 0–100. */
export function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 0;
  return Math.round(Math.max(0, Math.min(MAX_VOLUME, volume)));
}

export const NATIVE_KEY_BINDINGS: ReadonlyArray<readonly [key: string, command: string]> = [
  ['SPACE', 'cycle pause'],
  ['k', 'cycle pause'],
  ['MBTN_LEFT_DBL', 'cycle fullscreen'],
  ['RIGHT', 'seek 10'],
  ['LEFT', 'seek -10'],
  ['Shift+RIGHT', 'seek 3'],
  ['Shift+LEFT', 'seek -3'],
  ['l', 'seek 30'],
  ['j', 'seek -30'],
  ['UP', 'add volume 5'],
  ['DOWN', 'add volume -5'],
  ['WHEEL_UP', 'add volume 5'],
  ['WHEEL_DOWN', 'add volume -5'],
  ['m', 'cycle mute'],
  ['f', 'cycle fullscreen'],
  ['c', 'cycle sub-visibility'],
  ['v', 'cycle sub'],
  ['[', 'multiply speed 1/1.1'],
  [']', 'multiply speed 1.1'],
  ['0', 'seek 0 absolute-percent'],
  ['1', 'seek 10 absolute-percent'],
  ['2', 'seek 20 absolute-percent'],
  ['3', 'seek 30 absolute-percent'],
  ['4', 'seek 40 absolute-percent'],
  ['5', 'seek 50 absolute-percent'],
  ['6', 'seek 60 absolute-percent'],
  ['7', 'seek 70 absolute-percent'],
  ['8', 'seek 80 absolute-percent'],
  ['9', 'seek 90 absolute-percent'],
  ['HOME', 'seek 0 absolute'],
  /**
   * Leaves fullscreen and never quits. `ESC` is the reflex for "get me out of
   * this", and in mpv's default set that is exactly what it does — quitting is
   * `q`, which is not bound at all.
   */
  ['ESC', 'set fullscreen no'],
  /**
   * Subtitle search, from the window the viewer is actually looking at.
   *
   * mpv plays in its own window, and the panel that finds subtitles online
   * lives in the app's — so a viewer watching in mpv had no way to reach it
   * short of finding the app window behind the film. `script-message` reaches
   * every IPC client, this app included, which brings its window forward with
   * the panel open. Fullscreen is left first, or the panel opens behind it.
   */
  ['s', 'set fullscreen no; script-message cs3-subtitles'],
  ['S', 'set fullscreen no; script-message cs3-subtitles'],
  // The sources panel, the same way.
  ['o', 'set fullscreen no; script-message cs3-sources'],
  ['O', 'set fullscreen no; script-message cs3-sources'],
  /**
   * Privacy, from the window the viewer is actually looking at.
   *
   * Pausing and dropping the video track are done here, by mpv itself, so the
   * picture is gone in the same input event rather than after a round trip to
   * the app; the script-message then tells the app to blur everything else.
   * Fullscreen is left alone — it is one disruption too many for a panic key.
   * Backquote is the app-wide key (`utils/emergencyBlur.ts`).
   */
  ['`', 'set pause yes; set vid no; script-message cs3-protect'],
] as const;

/** What a `script-message` from mpv's window can ask the app for. */
export type NativeAppAction = 'subtitles' | 'sources' | 'protect';

export const NATIVE_APP_ACTIONS: Record<string, NativeAppAction> = {
  'cs3-subtitles': 'subtitles',
  'cs3-sources': 'sources',
  'cs3-protect': 'protect',
};

/**
 * Video outputs tried in order, and why there is more than one.
 *
 * `gpu-next` is mpv's current output and the one that does HDR properly, but it
 * is also the one that fails on old drivers and inside remote sessions. A
 * player that refuses to start on a machine with a weak GPU is a worse product
 * than one that starts on the older output, so a failed launch walks down the
 * list rather than reporting "no native engine" to someone who has one.
 */
const VIDEO_OUTPUTS = ['gpu-next', 'gpu', 'direct3d'] as const;

/** How often dropped frames are looked at. */
const DROP_CHECK_MS = 500;

/** The parts of the viewer's subtitle style mpv takes at launch, and the type each must have. */
const SUBTITLE_LAUNCH_OPTIONS = [
  ['sub-font-size', 'number'],
  ['sub-color', 'string'],
  ['sub-border-size', 'number'],
  ['sub-shadow-offset', 'number'],
  ['sub-back-color', 'string'],
  ['sub-pos', 'number'],
  ['sub-bold', 'boolean'],
  ['sub-ass-override', 'string'],
] as const;

interface Pending {
  resolve: (value: MpvCommandResult) => void;
  timer: NodeJS.Timeout;
}

export interface MpvEngineDeps {
  /** Where to find mpv. Resolved lazily so provisioning can happen after boot. */
  resolveBinary: (name: string) => string | null;
  /** Current or default subtitle style properties to apply to the engine. */
  getSubtitleStyle?: () => Record<string, unknown>;
  /** Current or default Picture & Sound profile (HDR, hwdec, passthrough, deinterlace). */
  getPictureAndSound?: () => PictureAndSoundSettings;
  /** Whether light drawing is what made films smooth on this computer, remembered between runs. */
  lightDrawing?: { get(): boolean; set(needed: boolean): void };
  /** Snapshots are pushed here; `main.ts` forwards them to the renderer. */
  onUpdate: (snapshot: MpvSnapshot) => void;
  /**
   * Something the viewer asked for from inside mpv's own window that only the
   * app can do — see {@link NATIVE_APP_ACTIONS}.
   */
  onAction?: (action: NativeAppAction) => void;
  diagnostics?: {
    record(entry: {
      level: 'error' | 'warn' | 'info';
      stage: 'playback';
      url?: string;
      source?: string;
      message: string;
      detail?: string;
    }): void;
  };
}

export class MpvEngine {
  private deps: MpvEngineDeps;

  private process: ChildProcess | null = null;
  private windowHandle?: string;
  private socket: net.Socket | null = null;
  private buffer = '';
  private nextRequestId = 1;
  private pending = new Map<number, Pending>();

  private sessionId = '';
  private nextSession = 1;
  private currentUrl = '';
  private currentTitle = '';
  /** Which entry of {@link VIDEO_OUTPUTS} the running process was started with. */
  private videoOutput: string = VIDEO_OUTPUTS[0];

  /** Last known value of every observed property, keyed by mpv's own name. */
  private properties = new Map<string, unknown>();
  /**
   * Volume, mute and speed, kept outside {@link properties} because that map is
   * cleared on every `loadfile` and every exit, and mpv does not report an
   * unchanged level again. Reading them from the map made the snapshot say 0
   * after a clear, which the player saved as the viewer's volume (#52).
   */
  private audio: MpvAudio = { ...MPV_DEFAULT_AUDIO };
  private currentSubtitleProperties: Record<string, unknown> | null = null;
  private currentPictureAndSound: PictureAndSoundSettings | null = null;
  private state: MpvSnapshot['state'] = 'idle';
  private lastLoggedState: MpvSnapshot['state'] | null = null;
  private lastError: string | null = null;
  private startedAt = 0;
  /**
   * Tracks handed over before mpv has the file open, sent once it has.
   *
   * mpv answers `success` to a `sub-add` or `audio-add` that arrives while the
   * file is still opening and then drops the track with the old file's, so a
   * chosen subtitle was missing from about half the films (measured 2026-12-25,
   * mpv 0.41, local file).
   */
  private fileLoaded = false;
  private waitingTracks: Array<{ command: unknown[]; resolve: (result: MpvCommandResult) => void }> = [];

  /** Frames dropped while playing, and what was done about them. */
  private readonly drops = new DropWatch();
  private dropTimer: NodeJS.Timeout | null = null;
  private lightened = false;
  private fallingBehind = false;

  /** While the outputs and options are being tried, one that fails is not news. */
  private launching = false;
  /**
   * Options this mpv refused to parse, left out of later starts.
   *
   * mpv exits on the first argument it does not know, and which it knows moves
   * between releases: Windows downloads the newest, Linux has the
   * distribution's. An option that only improves the picture must not decide
   * whether there is one. Forgotten when another mpv is installed.
   */
  private refusedOptions = new Set<string>();

  /**
   * The last snapshot actually handed to {@link MpvEngineDeps.onUpdate}, and the
   * timer holding one back. See {@link isSignificantChange} for what may wait.
   *
   * Measured, because the rate is the whole reason this exists: observing
   * `time-pos` delivers a `property-change` **once per presented frame**, not
   * once a second — 25/s for a 25fps file, 60/s for a 60fps one — and every one
   * of them ran `snapshot()` and two `webContents.send` calls, each of which
   * sets renderer state and re-renders the largest component in the app.
   */
  private lastDelivered: MpvSnapshot | null = null;
  private coalesceTimer: NodeJS.Timeout | null = null;

  private cachedVersion: string | null = null;
  private cachedPath: string | null = null;
  private hardwareDecoders: string[] | null = null;

  /**
   * Serialises the operations that create or destroy the process.
   *
   * `open` and `shutdown` are both several awaits long and they arrive from the
   * renderer as two independent IPC calls that are issued in the same tick:
   * `NativeEngineStage`'s effect cleanup stops the old stream and its body
   * immediately opens the new one. Interleaved, the shutdown's `teardown()` — and
   * the `kill()` behind it — lands on the process the open has just started, and
   * the second film never plays. That is not a rare race; it is the ordinary
   * source switch.
   *
   * Everything else (`seek`, `setVolume`, track selection) goes straight to
   * {@link command} and is deliberately not queued: those are cheap, idempotent
   * and must not sit behind a process launch.
   */
  private lifecycle: Promise<unknown> = Promise.resolve();

  constructor(deps: MpvEngineDeps) {
    this.deps = deps;
  }

  // --- availability --------------------------------------------------------

  /**
   * Where mpv is, if it is anywhere.
   *
   * Asked again on every call rather than cached as a negative: the point of
   * provisioning mpv on demand is that a machine without it at launch has it ten
   * seconds later, and a remembered "not installed" would make the feature
   * appear only after a restart.
   */
  public resolvePath(): string | null {
    const found = this.deps.resolveBinary('mpv');
    if (found !== this.cachedPath) {
      this.cachedPath = found;
      this.cachedVersion = null;
      this.hardwareDecoders = null;
      this.refusedOptions.clear();
    }
    return found;
  }

  public isAvailable(): boolean {
    return this.resolvePath() !== null;
  }

  public isRunning(): boolean {
    return this.process !== null;
  }

  public async status(): Promise<MpvEngineStatus> {
    const binary = this.resolvePath();
    if (!binary) {
      return {
        available: false,
        running: false,
        path: null,
        version: null,
        hardwareDecoders: [],
        videoOutput: null,
        sessionId: '',
      };
    }

    if (this.cachedVersion === null) this.cachedVersion = await this.readVersion(binary);

    return {
      available: true,
      running: this.process !== null,
      path: binary,
      version: this.cachedVersion,
      hardwareDecoders: await this.readHardwareDecoders(binary),
      videoOutput: this.process ? this.videoOutput : null,
      sessionId: this.sessionId,
    };
  }

  private readVersion(binary: string): Promise<string | null> {
    return new Promise((resolve) => {
      execFile(binary, ['--version'], { timeout: 8000, windowsHide: true }, (error, stdout) => {
        if (error && !stdout) return resolve(null);
        resolve((stdout || '').split('\n')[0]?.trim() || null);
      });
    });
  }

  /**
   * Which hardware decoders this build can offer.
   *
   * Reported rather than acted on, unlike the *encoder* probe in
   * `mediaTranscoder` which has to test-encode because the listing lies. mpv
   * picks its own decoder at runtime with `auto-safe` and falls back to software
   * by itself, so there is nothing here to get wrong by trusting the list. It
   * exists so a diagnostic can say `d3d11va` rather than "hardware decoding"
   * when someone asks why a file stutters.
   */
  private readHardwareDecoders(binary: string): Promise<string[]> {
    if (this.hardwareDecoders) return Promise.resolve(this.hardwareDecoders);
    return new Promise((resolve) => {
      execFile(binary, ['--hwdec=help'], { timeout: 8000, windowsHide: true }, (_error, stdout) => {
        const names = new Set<string>();
        for (const line of (stdout || '').split('\n')) {
          const match = /^\s{2}([a-z0-9-]+)/.exec(line);
          if (match && match[1] !== 'no' && match[1] !== 'auto') names.add(match[1]);
        }
        this.hardwareDecoders = [...names];
        resolve(this.hardwareDecoders);
      });
    });
  }

  // --- session lifecycle ---------------------------------------------------

  /** Runs `operation` after every lifecycle operation queued before it. */
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.lifecycle.then(operation, operation);
    // A rejection must not poison the queue for the operations behind it.
    this.lifecycle = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  /**
   * Starts playback of one stream, replacing whatever was playing.
   *
   * Reuses the running process when there is one: mpv with `--idle=yes` stays
   * alive between files, so `loadfile` starts the next episode in a few hundred
   * milliseconds where a cold start costs a window creation and a GPU context.
   * Binge-watching is the common case and it is the one that would otherwise
   * have felt slowest.
   *
   * That reuse only holds while nobody has asked for a stop in between — and a
   * source switch does exactly that, because an idle mpv window must not be
   * left on screen. {@link serialize} is what makes the two orderings safe.
   */
  public open(request: MpvOpenRequest, windowHandle?: string): Promise<MpvCommandResult> {
    return this.serialize(() => this.openNow(request, windowHandle));
  }

  private async openNow(request: MpvOpenRequest, windowHandle?: string): Promise<MpvCommandResult> {
    const binary = this.resolvePath();
    if (!binary) {
      return { ok: false, error: 'The native playback engine (mpv) is not installed.' };
    }
    if (!request.url) return { ok: false, error: 'No stream URL was given to the native engine.' };

    // An mpv that closed its control channel cannot be told what to play: it is on
    // its way out, or stuck. Asked anyway it answers "not running", and a film mpv
    // plays well went to a full re-encode instead.
    if (this.process && (this.windowHandle !== windowHandle || !this.socket || this.socket.destroyed)) {
      await this.shutdownNow();
    }
    this.windowHandle = windowHandle;
    this.currentUrl = request.url;
    this.currentTitle = request.title ?? '';
    this.lastError = null;
    this.state = 'loading';

    if (!this.process) {
      // Only the volume is a launch argument; mute and speed go per file below.
      this.audio = audioAtLaunch({
        volume: typeof request.volume === 'number' ? clampVolume(request.volume) : undefined,
      });
      const started = await this.launch(binary, request);
      if (!started.ok) {
        /**
         * The caller gets the error back, but anything reading `mpv:snapshot`
         * would otherwise sit on `loading` forever — a spinner over a process
         * that was never going to start. Same rule as the sidecar's
         * `T4_BLOCKED`: a component that cannot start has to say so.
         */
        this.fail(started.error ?? 'The native engine could not be started.');
        return started;
      }
    }

    this.sessionId = String(this.nextSession++);
    this.properties.clear();
    this.startedAt = Date.now();
    // The per-file options `loadfileOptions` is about to send. A reused process
    // keeps its volume: `loadfile` does not change it.
    this.audio = rememberRequested(this.audio, {
      muted: typeof request.muted === 'boolean' ? request.muted : undefined,
      speed:
        typeof request.speed === 'number' && Number.isFinite(request.speed)
          ? Math.max(0.25, Math.min(4, request.speed))
          : undefined,
    });

    this.dropWaitingTracks();
    this.fileLoaded = false;
    this.fallingBehind = false;
    const result = await this.command([
      'loadfile',
      request.url,
      'replace',
      0,
      this.loadfileOptions(request),
    ]);
    if (!result.ok) {
      this.fail(result.error ?? 'The native engine refused the stream.');
      return result;
    }

    for (const [index, track] of (request.externalAudioTracks ?? []).entries()) {
      if (!track.url) continue;
      const mode = index === 0 ? 'select' : 'auto';
      void this.attachTrack(['audio-add', track.url, mode, track.title ?? `Audio ${index + 1}`, track.language ?? '']);
    }

    this.emit();
    return { ok: true, sessionId: this.sessionId, embedded: Boolean(this.windowHandle) };
  }

  /**
   * Per-file options, applied through `loadfile`'s option map rather than as
   * process arguments.
   *
   * That distinction is what lets one long-lived mpv process serve a whole
   * series: the `Referer` for episode 2 is a different string from episode 1's,
   * and a process argument would have frozen the first one for the life of the
   * instance.
   */
  private loadfileOptions(request: MpvOpenRequest): Record<string, string> {
    const options: Record<string, string> = {};

    const headers = request.headers ?? {};
    const userAgent = headers['User-Agent'] ?? headers['user-agent'];
    if (userAgent) options['user-agent'] = userAgent;

    const fields = Object.entries(headers)
      .filter(([name]) => name.toLowerCase() !== 'user-agent')
      .map(([name, value]) => `${name}: ${value}`);
    if (fields.length > 0) options['http-header-fields'] = fields.join(',');

    if (request.title) options['force-media-title'] = request.title;
    // Per file, not per process, so a reused mpv protects the next episode too: the
    // file loads paused and with no video track, and no frame is drawn before a reveal.
    if (request.startProtected) {
      options.pause = 'yes';
      options.vid = 'no';
    }
    if (request.paused) options.pause = 'yes';
    if (typeof request.muted === 'boolean') options.mute = request.muted ? 'yes' : 'no';
    if (typeof request.speed === 'number' && Number.isFinite(request.speed)) options.speed = String(Math.max(0.25, Math.min(4, request.speed)));
    if (request.subtitleTrackId === null) {
      options.sid = 'no';
      options['sub-visibility'] = 'no';
    } else {
      options['sub-visibility'] = 'yes';
      if (Number.isSafeInteger(request.subtitleTrackId)) options.sid = String(request.subtitleTrackId);
    }
    if (request.startSeconds && request.startSeconds > 0) {
      options.start = String(request.startSeconds);
    }
    /**
     * A separately-sourced subtitle file is attached at load, not after.
     *
     * Adding it afterwards works but races the first frames, and a viewer who
     * chose subtitles before pressing play should not watch the opening thirty
     * seconds without them.
     */
    if (request.subtitleUrl) options['sub-file'] = request.subtitleUrl;
    if (typeof request.audioTrackId === 'number' && request.audioTrackId > 0) {
      options.aid = String(request.audioTrackId);
    } else if (request.audioLanguage && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/i.test(request.audioLanguage)) {
      // Without it mpv plays the file's default track whatever the viewer chose.
      options.alang = request.audioLanguage;
    }

    return options;
  }

  private async launch(binary: string, request: MpvOpenRequest): Promise<MpvCommandResult> {
    let lastError = 'The native engine could not be started.';

    this.launching = true;
    try {
      for (const output of VIDEO_OUTPUTS) {
        let attempt = await this.launchWith(binary, request, output);
        while (!attempt.ok && this.leaveOutRefusedOption(attempt.error)) {
          this.discardFailedStart();
          attempt = await this.launchWith(binary, request, output);
        }
        if (attempt.ok) {
          this.videoOutput = output;
          // What an earlier attempt said on its way out is not about this one.
          this.lastError = null;
          this.dropTimer = setInterval(() => this.checkSmoothness(), DROP_CHECK_MS);
          this.dropTimer.unref();
          return attempt;
        }
        lastError = attempt.error ?? lastError;
        this.discardFailedStart();
      }
    } finally {
      this.launching = false;
    }

    this.deps.diagnostics?.record({
      level: 'error',
      stage: 'playback',
      url: request.url,
      source: 'mpv',
      message: 'The native playback engine could not be started.',
      detail: lastError,
    });
    return { ok: false, error: lastError };
  }

  /**
   * Kills before tearing down, or the failed attempt leaks.
   *
   * `teardown` only drops our references. A process that started but never
   * opened its control channel is still running — with a window, holding a
   * GPU context — and walking the video-output list would leave one behind
   * per attempt, invisible until someone looks at the task list.
   */
  private discardFailedStart(): void {
    try {
      this.process?.kill();
    } catch {
      /* already gone */
    }
    this.teardown();
    this.lastError = null;
  }

  /** Whether mpv exited over an option the film can do without; if so it is left out from now on. */
  private leaveOutRefusedOption(error: string | undefined): boolean {
    const name = refusedOption(error);
    if (!name || this.refusedOptions.has(name)) return false;
    const optional = [...this.optionalArgs(), ...this.subtitleArgs()].some((arg) => optionName(arg) === name);
    if (!optional) return false;
    this.refusedOptions.add(name);
    log.warn('option_left_out', { option: name, version: this.cachedVersion ?? undefined });
    return true;
  }

  /** Picture and sound options: each improves playback, none is needed for it. */
  private optionalArgs(videoOutput = this.videoOutput): string[] {
    return pictureAndSoundArgs(this.effectivePictureAndSound(), process.platform, videoOutput, this.drawsLight());
  }

  private async launchWith(
    binary: string,
    request: MpvOpenRequest,
    videoOutput: string
  ): Promise<MpvCommandResult> {
    const ipcPath = this.ipcPath();

    let child: ChildProcess;
    try {
      child = spawn(binary, this.processArgs(ipcPath, videoOutput, request), {
        stdio: ['ignore', 'ignore', 'pipe'],
        windowsHide: true,
      });
    } catch (error) {
      return { ok: false, error: describeError(error) };
    }

    this.process = child;

    /**
     * mpv's stderr is a diagnosis, not noise.
     *
     * A stream that fails here fails with a line naming the reason — an HTTP
     * status, a missing demuxer, a refused hardware context — and dropping it
     * would leave exactly the bare "it did not play" this engine exists to
     * replace with a fact.
     */
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => this.readStderr(chunk));

    // `close`, not `exit`: the reason is still in the pipe when `exit` fires.
    const closed = new Promise<void>((resolve) => child.once('close', () => resolve()));

    child.on('exit', (code) => {
      if (this.process !== child) return;
      if (this.launching) {
        this.teardown();
        return;
      }
      const wasPlaying = this.state === 'playing' || this.state === 'paused';
      this.teardown();
      if (wasPlaying && code === 0) {
        this.state = 'ended';
        this.emit();
      } else if (code !== 0) {
        this.fail(this.lastError ?? `The native engine exited with code ${code}.`);
      }
    });

    child.on('error', (error) => {
      if (!this.launching) return this.fail(error.message);
      this.lastError = error.message;
      if (this.process === child) this.teardown();
    });

    if (!(await this.connect(ipcPath))) {
      if (!this.process) await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 500))]);
      return {
        ok: false,
        error: this.lastError ?? 'The native engine did not open its control channel.',
      };
    }

    await this.observeProperties();
    await this.applyKeyBindings();
    await this.applyStoredSubtitleStyle();
    return { ok: true };
  }

  private processArgs(ipcPath: string, videoOutput: string, request: MpvOpenRequest): string[] {
    const args = [
      /**
       * Idle rather than exit-on-EOF. The process outlives one file so the next
       * episode starts instantly, and end-of-file becomes an event we report
       * rather than a window vanishing out from under the viewer.
       */
      '--idle=yes',
      `--input-ipc-server=${ipcPath}`,
      /**
       * Not `--no-terminal`, which is the obvious choice and the wrong one.
       *
       * It disables *all* use of stdin/stdout/stderr — measured: an unreachable
       * URL produces literally no output — so `readStderr` becomes dead code and
       * every failure arrives as a bare state change with no reason attached.
       * Terminal *input* is what we actually want gone, since the engine takes
       * its orders over IPC; the error stream is the diagnosis.
       */
      '--input-terminal=no',
      '--msg-level=all=error',
      /**
       * The user's own `mpv.conf` is deliberately not read.
       *
       * Someone who uses mpv has configured it for mpv — key bindings, an OSC,
       * a profile forcing software decoding, `--save-position-on-quit`. Any of
       * those silently changes what this engine does, and the resulting bug
       * would be invisible on every machine except theirs.
       */
      '--no-config',
      /**
       * mpv draws its own controls, because mpv owns its own window.
       *
       * This was `--osc=no`, on the reasoning that our control bar is the
       * controller and a second one would be redundant. That holds for an
       * *embedded* surface and does not hold here: mpv renders into a separate
       * OS window (the roadmap's Option A — see "What is not built" below), so
       * the viewer looking at the picture is looking at a window with no
       * controls in it at all, and our bar is behind it in a different window.
       * Redundancy is the wrong thing to optimise when the alternative is a
       * video you cannot pause without finding another window first.
       *
       * Nothing about this reaches the decode or network path — the OSC is a
       * built-in Lua overlay and `--osd-level` is text on top of the picture.
       * `--load-scripts=no` still applies to the user's own script directory;
       * the OSC is internal and is not loaded from there.
       */
      this.windowHandle ? '--osc=no' : '--osc=yes',
      /**
       * 1, not 2 or 3: the OSD appears on interaction and then goes away. The
       * higher levels pin the timer over the picture permanently.
       */
      '--osd-level=1',
      /**
       * No default bindings, and this stays `no` deliberately — see
       * {@link NATIVE_KEY_BINDINGS}. Keyboard input has to reach the window
       * before any binding can fire, which is what changed here.
       */
      '--input-default-bindings=no',
      this.windowHandle ? '--input-vo-keyboard=no' : '--input-vo-keyboard=yes',
      /**
       * mpv's youtube-dl hook is off: link resolution is this app's job and the
       * extensions have already done it. Left on, every failed load spends
       * several seconds shelling out to a downloader that cannot help — measured
       * on a dead provider link, where the hook added ~8s to a failure that mpv
       * itself had already diagnosed as HTTP 522.
       */
      '--ytdl=no',
      '--load-scripts=no',
      `--vo=${videoOutput}`,
      ...this.optionalArgs(videoOutput),
      /**
       * A network stream is not a local file: with no demuxer cache mpv re-reads
       * over HTTP on every seek and stutters on any jitter.
       */
      '--cache=yes',
      '--demuxer-max-bytes=256MiB',
      '--demuxer-max-back-bytes=128MiB',
      '--demuxer-readahead-secs=30',
      /**
       * Seekability is read from the stream, never forced.
       *
       * `--force-seekable=yes` was here from this engine's first commit as a
       * blanket default, and on a source whose origin ignores `Range` it is
       * fatal rather than optimistic: mpv accepts the seek, cannot ask for the
       * offset, and satisfies it by reading and discarding from byte zero. On a
       * 3.2 GB link that never arrives, so the tracks parse, the window opens
       * with a timeline on it, and the position never moves — reported as
       * "I can see the timeline but it is frozen", and indistinguishable from a
       * dead source. Every resume from Continue Watching hit it, because a
       * resume *is* a seek before the first frame.
       *
       * Measured against both origin shapes: a host that honours `Range` seeks
       * correctly without this flag (`MediaProxy` now states `Accept-Ranges`
       * explicitly, so nothing has to be inferred), and a host that ignores it
       * starts at zero and plays instead of grinding. Forcing it only ever
       * converts a correct "cannot seek" into a hang.
       */
      /** Nothing is written next to the source; these are other people's URLs. */
      '--sub-auto=no',
      '--audio-file-auto=no',
      '--save-position-on-quit=no',
      '--keep-open=yes',
      `--title=${request.title || 'CloudStream'}`,
    ];

    args.push(...this.subtitleArgs());

    if (process.platform === 'win32') args.push('--gpu-context=d3d11');

    /**
     * Embedding, for when the native surface can live inside our window.
     *
     * Passed through untouched. mpv fills the given HWND/NSView/X11 window
     * entirely, so the caller owns the geometry — which is why this is a
     * parameter rather than something decided here.
     */
    if (this.windowHandle) args.push(`--wid=${this.windowHandle}`);
    else args.push('--force-window=immediate');

    if (request.fullscreen && !this.windowHandle) args.push('--fullscreen=yes');
    if (typeof request.volume === 'number') {
      args.push(`--volume=${clampVolume(request.volume)}`);
    }

    /**
     * mpv's volume ceiling is pinned to the app's.
     *
     * mpv defaults `volume-max` to 130, and both its own OSC slider and the
     * `add volume 5` bindings installed below will happily walk past 100. Our
     * control bar, the `<video>` element it shares state with, and every
     * preference we persist are all 0–100 — so anything above that came back as
     * a snapshot the renderer had no representation for, and assigning it to
     * `HTMLMediaElement.volume` throws `IndexSizeError` and takes the player
     * down. That was the reported "turn it up past a point and it crashes".
     *
     * The renderer clamps defensively too, but a ceiling only one of two
     * windows enforces is a disagreement waiting to be noticed: the OSC would
     * show 120% while our bar showed 100%, and the next thing either of them
     * sent would yank the other. Same argument as `NATIVE_KEY_BINDINGS` below —
     * one player, two windows, one set of numbers.
     */
    args.push(`--volume-max=${MAX_VOLUME}`);

    return args.filter((arg) => !this.refusedOptions.has(optionName(arg)));
  }

  private subtitleArgs(): string[] {
    const style = this.currentSubtitleProperties ?? this.deps.getSubtitleStyle?.() ?? {};
    return SUBTITLE_LAUNCH_OPTIONS.flatMap(([name, type]) => {
      const value = style[name];
      if (typeof value !== type) return [];
      return [`--${name}=${typeof value === 'boolean' ? (value ? 'yes' : 'no') : String(value)}`];
    });
  }

  private ipcPath(): string {
    const unique = `cs3-mpv-${process.pid}-${Date.now().toString(36)}`;
    if (process.platform === 'win32') return `\\\\.\\pipe\\${unique}`;
    // In this launch's temp directory, so a crash leaves nothing in the system
    // one — unless that path is too long for a Unix socket (104 bytes on
    // macOS, whose app-data path is long), where the system temp is the only
    // place that fits.
    try {
      const owned = path.join(appStorage().sessionTempDir(), `${unique}.sock`);
      if (Buffer.byteLength(owned) <= MAX_SOCKET_PATH_BYTES) return owned;
    } catch {
      // Unwritable app data: fall through to the system temp directory.
    }
    return path.join(os.tmpdir(), `${unique}.sock`);
  }

  /**
   * Waits for mpv's control channel to exist, then attaches to it.
   *
   * The retry loop is not defensive padding: mpv creates the pipe after it has
   * parsed its arguments and opened its video output, which on a cold GPU
   * context is comfortably longer than the spawn call takes to return. A single
   * connect attempt fails on every machine, every time.
   */
  private async connect(ipcPath: string): Promise<boolean> {
    const deadline = Date.now() + IPC_CONNECT_TIMEOUT_MS;

    while (Date.now() < deadline) {
      if (!this.process) return false;
      const socket = await this.tryConnect(ipcPath);
      if (socket) {
        this.socket = socket;
        socket.setEncoding('utf8');
        socket.on('data', (chunk: string) => this.readIpc(chunk));
        socket.on('error', () => undefined);
        socket.on('close', () => {
          if (this.socket !== socket) return;
          this.socket = null;
          this.settlePending('The native engine closed its control channel.');
        });
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, IPC_CONNECT_INTERVAL_MS));
    }
    return false;
  }

  private tryConnect(ipcPath: string): Promise<net.Socket | null> {
    return new Promise((resolve) => {
      if (process.platform !== 'win32' && !fs.existsSync(ipcPath)) return resolve(null);
      const socket = net.connect(ipcPath);
      const done = (value: net.Socket | null) => {
        socket.removeAllListeners('connect');
        socket.removeAllListeners('error');
        if (!value) socket.destroy();
        resolve(value);
      };
      socket.once('connect', () => done(socket));
      socket.once('error', () => done(null));
    });
  }

  /**
   * Registers {@link NATIVE_KEY_BINDINGS} on the running process.
   *
   * Per process, not per file: bindings survive `loadfile`, so this belongs
   * beside `observeProperties` in the launch path rather than in `open`.
   */
  private async applyKeyBindings(): Promise<void> {
    await Promise.all(
      NATIVE_KEY_BINDINGS.map(([key, command]) => this.command(['keybind', key, command]))
    );
  }

  private async observeProperties(): Promise<void> {
    await Promise.all(
      OBSERVED.map((name, index) => this.command(['observe_property', index + 1, name]))
    );
  }

  private drawsLight(): boolean {
    const { drawing } = this.effectivePictureAndSound();
    return drawing === 'light' || (drawing === 'auto' && (this.lightened || Boolean(this.deps.lightDrawing?.get())));
  }

  /**
   * Draws with less work once this computer falls behind, and remembers it when
   * that is what helped. Not remembered when it did not: a film too heavy to
   * decode, or a busy minute, says nothing about the graphics chip.
   */
  private checkSmoothness(): void {
    const verdict = this.drops.sample({
      now: Date.now(),
      playing: this.state === 'playing',
      dropped: this.numberProperty('frame-drop-count'),
      fps: this.numberProperty('container-fps') * (this.audio.speed || 1),
    });
    if (!verdict) return;
    const automatic = this.effectivePictureAndSound().drawing === 'auto';
    if (verdict === 'falling-behind' && (this.drawsLight() || !automatic)) {
      if (this.fallingBehind) return;
      this.fallingBehind = true;
      this.emit();
    } else if (verdict === 'falling-behind') {
      this.lightened = true;
      this.drops.restart(Date.now());
      log.info('drawing_lightened', { droppedFrames: this.numberProperty('frame-drop-count'), url: this.currentUrl });
      void this.applyDrawing(true);
    } else if (automatic && this.lightened && !this.deps.lightDrawing?.get()) {
      this.deps.lightDrawing?.set(true);
    }
  }

  private async applyDrawing(light: boolean): Promise<void> {
    for (const [name, value] of LIGHT_DRAWING) {
      // This mpv's own default rather than one written here: they change between releases.
      const usual = light ? null : await this.command(['get_property', `option-info/${name}/default-value`]);
      if (usual && !usual.ok) continue;
      await this.command(['set_property', name, usual ? usual.data : value]);
    }
  }

  /** Attaches a track now, or as soon as the file is open. */
  private attachTrack(command: unknown[]): Promise<MpvCommandResult> {
    if (this.fileLoaded) return this.command(command);
    return new Promise((resolve) => this.waitingTracks.push({ command, resolve }));
  }

  private dropWaitingTracks(): void {
    for (const { resolve } of this.waitingTracks.splice(0)) {
      resolve({ ok: false, error: 'The file closed before the track was added.' });
    }
  }

  /**
   * {@link attachTrack} after the lifecycle operations queued before it, without
   * holding the queue while the file opens: a stop must never wait for a slow
   * link.
   */
  private async attachInTurn(command: unknown[]): Promise<MpvCommandResult> {
    const { sent } = await this.serialize(async () => ({
      sent: this.process
        ? this.attachTrack(command)
        : Promise.resolve<MpvCommandResult>({ ok: false, error: 'The native engine is not running.' }),
    }));
    return sent;
  }

  // --- IPC -----------------------------------------------------------------

  /**
   * Sends one command and waits for the reply carrying its id.
   *
   * mpv answers out of order — a `loadfile` for a slow URL is still open while a
   * `set_property` for the volume comes back — so replies are correlated by
   * `request_id` rather than by arrival. Anything else silently attributes one
   * command's failure to another command.
   */
  private command(command: unknown[]): Promise<MpvCommandResult> {
    const socket = this.socket;
    if (!socket || socket.destroyed) {
      return Promise.resolve({ ok: false, error: 'The native engine is not running.' });
    }

    const requestId = this.nextRequestId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        resolve({ ok: false, error: 'The native engine did not answer.' });
      }, COMMAND_TIMEOUT_MS);

      this.pending.set(requestId, { resolve, timer });

      try {
        socket.write(`${JSON.stringify({ command, request_id: requestId })}\n`);
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(requestId);
        resolve({ ok: false, error: describeError(error) });
      }
    });
  }

  /** Nothing will answer these any more, so nobody waits out the timeout for them. */
  private settlePending(error: string): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.resolve({ ok: false, error });
    }
    this.pending.clear();
  }

  private readIpc(chunk: string): void {
    this.buffer += chunk;
    let index = this.buffer.indexOf('\n');
    while (index >= 0) {
      const line = this.buffer.slice(0, index).trim();
      this.buffer = this.buffer.slice(index + 1);
      if (line) this.handleFrame(line);
      index = this.buffer.indexOf('\n');
    }
    /**
     * A partial line that never completes would grow without bound. mpv does not
     * write anything enormous, but an unbounded buffer fed by a child process is
     * the kind of thing that only fails nine hours into a session.
     */
    if (this.buffer.length > 1_000_000) this.buffer = '';
  }

  private handleFrame(line: string): void {
    let frame: Record<string, unknown>;
    try {
      frame = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }

    if (typeof frame.request_id === 'number') {
      const pending = this.pending.get(frame.request_id);
      if (pending) {
        this.pending.delete(frame.request_id);
        clearTimeout(pending.timer);
        const error = typeof frame.error === 'string' ? frame.error : 'success';
        pending.resolve(
          error === 'success'
            ? { ok: true, data: frame.data, sessionId: this.sessionId }
            : { ok: false, error }
        );
      }
      return;
    }

    if (typeof frame.event === 'string') this.handleEvent(frame);
  }

  private handleEvent(frame: Record<string, unknown>): void {
    switch (frame.event) {
      case 'property-change': {
        if (typeof frame.name === 'string') {
          this.properties.set(frame.name, frame.data);
          this.audio = rememberObserved(this.audio, frame.name, frame.data);
        }
        this.deriveState();
        this.emit();
        break;
      }
      case 'client-message': {
        const args = Array.isArray(frame.args) ? frame.args : [];
        const action = NATIVE_APP_ACTIONS[String(args[0] ?? '')];
        if (action) {
          this.deps.onAction?.(action);
          if (action === 'subtitles') {
            void this.command(['show-text', 'Subtitle search is open in CloudStream', 3000]);
          }
        }
        break;
      }
      case 'start-file': {
        this.state = 'loading';
        this.emit();
        break;
      }
      case 'file-loaded': {
        this.fileLoaded = true;
        for (const { command, resolve } of this.waitingTracks.splice(0)) void this.command(command).then(resolve);
        this.deriveState();
        void this.applyStoredSubtitleStyle();
        this.emit();
        break;
      }
      case 'playback-restart': {
        this.drops.restart(Date.now());
        // Fires after every seek as well as initial load: do not re-send the 8
        // subtitle style commands per seek, preserve paused state via deriveState(),
        // and deliver immediately so the UI sees the landed position without waiting
        // for the 200ms playhead coalesce window.
        this.deriveState();
        this.deliver(this.snapshot());
        break;
      }
      case 'end-file': {
        /**
         * `end-file` carries the reason, and the two that matter look nothing
         * alike to a viewer: `eof` is the credits, `error` is a dead link. Both
         * used to arrive as "playback stopped".
         */
        const reason = typeof frame.reason === 'string' ? frame.reason : 'eof';
        if (reason === 'error') {
          const detail =
            typeof frame.file_error === 'string'
              ? frame.file_error
              : this.lastError ?? 'the stream could not be read';
          this.dropWaitingTracks();
          this.fail(`The native engine could not play this source: ${detail}.`);
        } else if (reason === 'eof') {
          this.state = 'ended';
          this.emit();
        } else if (reason === 'quit') {
          /**
           * The viewer closed mpv's window, or pressed a key bound to quit.
           *
           * Reported as idle rather than left alone, because the process exit
           * that follows reads `state` to decide what happened: `playing` there
           * becomes `ended`, which `NativeEngineStage` turns into `onEnded()`
           * and the next-episode advance. Closing the window would start the
           * next episode in a new one. Same rule as `shutdownNow`, reached from
           * mpv's side instead of ours.
           */
          this.state = 'idle';
          this.emit();
        }
        break;
      }
      default:
        break;
    }
  }

  private readStderr(chunk: string): void {
    for (const raw of chunk.split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      /**
       * Only failures are kept. mpv is chatty at its default level, and
       * recording every line would bury the one saying why nothing played under
       * a hundred saying what did.
       */
      if (/error|fatal|Failed to |Could not open|HTTP error/i.test(line)) {
        this.lastError = line;
        this.deps.diagnostics?.record({
          level: 'error',
          stage: 'playback',
          url: this.currentUrl,
          source: 'mpv',
          message: line,
        });
      }
    }
  }

  // --- state ---------------------------------------------------------------

  private deriveState(): void {
    if (this.state === 'error') return;

    if (this.properties.get('eof-reached') === true) {
      this.state = 'ended';
      return;
    }
    /**
     * Buffering is `paused-for-cache`, not `core-idle`.
     *
     * `core-idle` is also true while the viewer has it paused, so reading that
     * as buffering would put a spinner over every deliberate pause.
     */
    if (this.properties.get('paused-for-cache') === true) {
      this.state = 'buffering';
      return;
    }
    if (this.properties.get('idle-active') === true) {
      this.state = this.state === 'playing' || this.state === 'paused' ? 'ended' : 'idle';
      return;
    }
    /**
     * A file that has not produced a timestamp yet is still loading. Without
     * this the first `pause` observation — which arrives before any frame — would
     * report "playing" over a black window.
     */
    if (this.state === 'loading' && typeof this.properties.get('time-pos') !== 'number') return;

    this.state = this.properties.get('pause') === true ? 'paused' : 'playing';
  }

  /** `seekable-ranges` of the demuxer cache, or nothing when mpv has not said. */
  private cachedRanges(): Array<{ start: number; end: number }> {
    const state = this.properties.get('demuxer-cache-state') as
      | { 'seekable-ranges'?: Array<{ start?: unknown; end?: unknown }> }
      | undefined;
    const ranges = state?.['seekable-ranges'];
    if (!Array.isArray(ranges)) return [];
    return ranges
      .map((range) => ({ start: Number(range?.start), end: Number(range?.end) }))
      .filter((range) => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start);
  }

  private cachedByteCount(): number {
    const state = this.properties.get('demuxer-cache-state') as
      | { 'total-bytes'?: unknown; 'fw-bytes'?: unknown }
      | undefined;
    const total = Number(state?.['total-bytes']);
    if (Number.isFinite(total) && total > 0) return total;
    const forward = Number(state?.['fw-bytes']);
    return Number.isFinite(forward) && forward > 0 ? forward : 0;
  }

  private numberProperty(name: string): number {
    const value = this.properties.get(name);
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  }

  private tracks(): { audio: MpvTrack[]; subtitles: MpvTrack[]; video: MpvTrack[] } {
    const raw = this.properties.get('track-list');
    const audio: MpvTrack[] = [];
    const subtitles: MpvTrack[] = [];
    const video: MpvTrack[] = [];
    if (!Array.isArray(raw)) return { audio, subtitles, video };

    const subVisible = this.properties.get('sub-visibility') !== false;
    for (const entry of raw as Array<Record<string, unknown>>) {
      const type = String(entry.type ?? '');
      const track: MpvTrack = {
        id: typeof entry.id === 'number' ? entry.id : 0,
        type,
        title: typeof entry.title === 'string' ? entry.title : undefined,
        language: typeof entry.lang === 'string' ? entry.lang : undefined,
        codec: typeof entry.codec === 'string' ? entry.codec : undefined,
        channels:
          typeof entry['demux-channel-count'] === 'number'
            ? (entry['demux-channel-count'] as number)
            : undefined,
        isDefault: entry.default === true,
        isForced: entry.forced === true,
        selected: type === 'sub' ? entry.selected === true && subVisible : entry.selected === true,
        /**
         * Tracks the container carries, versus ones we attached. A viewer who
         * loaded a subtitle file needs to see it listed as theirs rather than as
         * something the release shipped with.
         */
        external: entry.external === true,
      };
      if (track.type === 'audio') audio.push(track);
      else if (track.type === 'sub') subtitles.push(track);
      else if (track.type === 'video') video.push(track);
    }
    return { audio, subtitles, video };
  }

  private chapters(): MpvChapter[] | undefined {
    const raw = this.properties.get('chapter-list');
    if (!Array.isArray(raw) || raw.length === 0) return undefined;
    const list: MpvChapter[] = [];
    for (const [index, entry] of (raw as Array<Record<string, unknown>>).entries()) {
      const time = Number(entry?.time);
      if (!Number.isFinite(time) || time < 0) continue;
      const title =
        typeof entry?.title === 'string' && entry.title.trim()
          ? entry.title.trim()
          : `Chapter ${index + 1}`;
      list.push({ index, title, timeSeconds: time });
    }
    return list.length > 0 ? list : undefined;
  }

  private icyStreamTitle(): string | undefined {
    const raw = this.properties.get('metadata/by-key/icy-title');
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }

  private effectivePictureAndSound(): PictureAndSoundSettings {
    return normalizePictureAndSound(
      this.currentPictureAndSound ?? this.deps.getPictureAndSound?.() ?? DEFAULT_PICTURE_AND_SOUND
    );
  }

  public snapshot(): MpvSnapshot {
    const { audio, subtitles, video } = this.tracks();
    const params = this.properties.get('video-params') as Record<string, unknown> | undefined;

    const position = this.numberProperty('time-pos');
    const cacheTime = this.numberProperty('demuxer-cache-time');

    return {
      sessionId: this.sessionId,
      state: this.state,
      url: this.currentUrl,
      title: (this.properties.get('media-title') as string | undefined) || this.currentTitle || '',
      positionSeconds: position,
      durationSeconds: this.numberProperty('duration'),
      /** Absolute, like `<video>`'s buffered ranges — not a delta from `time-pos`. */
      bufferedSeconds: cacheTime > 0 ? cacheTime : position,
      bufferedRanges: this.cachedRanges(),
      cachedBytes: this.cachedByteCount(),
      cacheSpeedBytes: this.numberProperty('cache-speed'),
      paused: this.properties.get('pause') === true,
      // Last known, not last observed this session: see `audio`.
      volume: this.audio.volume,
      muted: this.audio.muted,
      speed: this.audio.speed,
      fullscreen: this.properties.get('fullscreen') === true,

      width: typeof params?.w === 'number' ? (params.w as number) : 0,
      height: typeof params?.h === 'number' ? (params.h as number) : 0,
      /**
       * `hw-pixelformat` first, and that ordering is load-bearing.
       *
       * Once a hardware decoder is running, `video-params/pixelformat` reports
       * the *surface* type — `d3d11`, `cuda`, `vaapi` — and the real format
       * moves to `hw-pixelformat`. Reading only the first one makes every
       * hardware-decoded file look like it has no bit depth, which is exactly
       * the fact this field exists to carry: a `yuv420p10` here is why the
       * stream was routed to this engine in the first place.
       */
      pixelFormat:
        typeof params?.['hw-pixelformat'] === 'string'
          ? (params['hw-pixelformat'] as string)
          : typeof params?.pixelformat === 'string'
            ? (params.pixelformat as string)
            : undefined,
      colorTransfer: typeof params?.gamma === 'string' ? (params.gamma as string) : undefined,
      videoCodec: (this.properties.get('video-codec') as string | undefined) ?? '',
      audioCodec: (this.properties.get('audio-codec-name') as string | undefined) ?? '',
      /**
       * What mpv *actually* used, which is the number worth reporting.
       * `auto-safe` falls back to software silently, and "hardware decoding is
       * on" in a settings screen is not the same claim as `d3d11va` in a
       * diagnostic taken while a file stutters.
       */
      hardwareDecoder: (this.properties.get('hwdec-current') as string | undefined) ?? 'no',
      frameRate: this.numberProperty('estimated-vf-fps'),
      droppedFrames: this.numberProperty('frame-drop-count'),
      ...(this.fallingBehind ? { fallingBehind: true } : {}),

      videoTracks: video,
      selectedVideoId:
        typeof this.properties.get('vid') === 'number'
          ? (this.properties.get('vid') as number)
          : null,
      audioTracks: audio,
      subtitleTracks: subtitles,
      selectedAudioId:
        typeof this.properties.get('aid') === 'number'
          ? (this.properties.get('aid') as number)
          : null,
      selectedSubtitleId:
        this.properties.get('sub-visibility') !== false &&
        typeof this.properties.get('sid') === 'number'
          ? (this.properties.get('sid') as number)
          : null,

      ...(this.chapters() ? { chapters: this.chapters() } : {}),
      ...(this.icyStreamTitle() ? { streamTitle: this.icyStreamTitle() } : {}),

      error: this.state === 'error' ? this.lastError : null,
      startupLatencyMs: this.startedAt ? Date.now() - this.startedAt : 0,
    };
  }

  private emit(): void {
    const snapshot = this.snapshot();

    /**
     * State transitions are logged here and nowhere else.
     *
     * `deriveState` assigns `this.state` from six different branches, and
     * instrumenting each would be six chances to add a seventh without one.
     * Every one of them ends up here, so a transition is recorded exactly once
     * and the sequence in the log is the sequence that actually happened —
     * which is the whole point of recording a state machine.
     *
     * Only *changes* are recorded. `time-pos` alone fires once per presented
     * frame for the length of a film — 25/s on a 25fps file, measured — and
     * logging an unchanged `playing` each time would bury the transitions that
     * matter under tens of thousands that do not.
     */
    if (snapshot.state !== this.lastLoggedState) {
      const previous = this.lastLoggedState;
      this.lastLoggedState = snapshot.state;
      log.write(snapshot.state === 'error' ? 'warn' : 'info', 'state_changed', {
        playbackState: snapshot.state,
        from: previous,
        url: this.currentUrl,
        mediaTitle: this.currentTitle,
        positionSeconds: Math.round(snapshot.positionSeconds),
        durationSeconds: Math.round(snapshot.durationSeconds),
        videoCodec: snapshot.videoCodec,
        audioCodec: snapshot.audioCodec,
        // The decoder actually chosen, not the setting: `auto-safe` falls back
        // to software silently, and that is the first thing worth knowing when
        // someone reports a 4K file stuttering.
        hardwareDecoder: snapshot.hardwareDecoder,
        error: snapshot.error ?? undefined,
      });
    }

    /**
     * A decision goes now; a moving number may wait one tick.
     *
     * Delivering every frame's `time-pos` cost a full render of `VideoPlayer`
     * and `NativeEngineStage` at the video's frame rate, for the length of a
     * film, and only ever while the native engine held the stream — which is
     * exactly the condition under which the window was reported to stop
     * answering. `isSignificantChange` decides; the default for a field nobody
     * has classified is "deliver", so the next field to drive a decision cannot
     * be delayed by omission.
     */
    if (isSignificantChange(this.lastDelivered, snapshot)) {
      this.deliver(snapshot);
      return;
    }

    // Nothing to decide on. The next tick will carry this and whatever else has
    // moved by then — a snapshot is whole state, so the later one says
    // everything this one would have.
    if (this.coalesceTimer) return;
    this.coalesceTimer = setTimeout(() => {
      this.coalesceTimer = null;
      // Re-read rather than closing over `snapshot`: by now the playhead has
      // moved again, and the point is to send the current position, not the one
      // that happened to start the timer.
      this.deliver(this.snapshot());
    }, COALESCE_MS);
    // A pending playhead update must never be the reason the process stays up.
    this.coalesceTimer.unref?.();
  }

  /** Hands a snapshot to the renderer and records it as the baseline. */
  private deliver(snapshot: MpvSnapshot): void {
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    this.lastDelivered = snapshot;
    try {
      this.deps.onUpdate(snapshot);
    } catch {
      /* a renderer that has gone away must not stop the engine */
    }
  }

  private fail(message: string): void {
    log.error('engine_failed', {
      error: message,
      url: this.currentUrl,
      mediaTitle: this.currentTitle,
      playbackState: this.state,
    });
    this.lastError = message;
    this.state = 'error';
    this.emit();
  }

  // --- controls ------------------------------------------------------------

  public setPaused(paused: boolean): Promise<MpvCommandResult> {
    return this.command(['set_property', 'pause', paused]);
  }

  private seekInFlight = false;
  private queuedSeek: {
    seconds: number;
    mode: 'fast' | 'exact';
    resolve: (result: MpvCommandResult) => void;
  } | null = null;

  public seek(seconds: number, mode: 'fast' | 'exact' = 'exact'): Promise<MpvCommandResult> {
    const target = Math.max(0, seconds);
    if (this.seekInFlight) {
      if (this.queuedSeek) {
        this.queuedSeek.resolve({ ok: true, sessionId: this.sessionId });
      }
      return new Promise<MpvCommandResult>((resolve) => {
        this.queuedSeek = { seconds: target, mode, resolve };
      });
    }
    return this.dispatchSeek(target, mode);
  }

  private async dispatchSeek(
    target: number,
    mode: 'fast' | 'exact'
  ): Promise<MpvCommandResult> {
    this.seekInFlight = true;
    const flags = mode === 'fast' ? 'absolute+keyframes' : 'absolute';
    try {
      return await this.command(['seek', target, flags]);
    } finally {
      this.seekInFlight = false;
      const next = this.queuedSeek;
      if (next) {
        this.queuedSeek = null;
        void this.dispatchSeek(next.seconds, next.mode).then(next.resolve);
      }
    }
  }

  public setVolume(volume: number): Promise<MpvCommandResult> {
    const level = clampVolume(volume);
    if (this.process) this.audio = rememberRequested(this.audio, { volume: level });
    return this.command(['set_property', 'volume', level]);
  }

  public setMuted(muted: boolean): Promise<MpvCommandResult> {
    if (this.process) this.audio = rememberRequested(this.audio, { muted });
    return this.command(['set_property', 'mute', muted]);
  }

  public setSpeed(speed: number): Promise<MpvCommandResult> {
    const rate = Math.max(0.25, Math.min(4, speed));
    if (this.process) this.audio = rememberRequested(this.audio, { speed: rate });
    return this.command(['set_property', 'speed', rate]);
  }

  /**
   * Drops or restores the video track, for audio-only background playback.
   *
   * Real on this engine in a way it cannot be for the `<video>` element: mpv
   * closes its window and stops decoding, which on the 4K HEVC files that get
   * routed here is the difference between a background film costing a GPU
   * pipeline and costing nothing. `'auto'` rather than `'1'` on the way back,
   * so the track mpv would have chosen for itself is the one that returns —
   * pinning it to the first video stream would lose the selection on a file
   * with more than one.
   */
  public setVideoEnabled(enabled: boolean): Promise<MpvCommandResult> {
    return this.command(['set_property', 'vid', enabled ? 'auto' : 'no']);
  }

  public setVideoTrack(id: number | 'auto' | 'no'): Promise<MpvCommandResult> {
    return this.command(['set_property', 'vid', id === 'auto' ? 'auto' : id === 'no' ? 'no' : Number(id)]);
  }

  public async setVideoScaling(mode: AspectRatioMode): Promise<MpvCommandResult> {
    const ratio = mode === AspectRatioMode.SixteenNine ? 16 / 9 : mode === AspectRatioMode.FourThree ? 4 / 3 : 'no';
    const results = await Promise.all([
      this.command(['set_property', 'keepaspect', mode !== AspectRatioMode.Stretch]),
      this.command(['set_property', 'panscan', mode === AspectRatioMode.Crop ? 1 : 0]),
      this.command(['set_property', 'video-aspect-override', ratio]),
    ]);
    return results.find(result => !result.ok) ?? { ok: true };
  }

  public setFullscreen(fullscreen: boolean): Promise<MpvCommandResult> {
    return this.command(['set_property', 'fullscreen', fullscreen]);
  }

  /** `null` selects no track, which is how subtitles are turned off. */
  public setAudioTrack(id: number | null): Promise<MpvCommandResult> {
    return this.command(['set_property', 'aid', id === null ? 'no' : id]);
  }

  /**
   * `null` hides subtitles via `sub-visibility` rather than `sid=no`.
   *
   * Deselecting an embedded track with `sid=no` makes mpv discard its packets,
   * so turning the same track back on forces a demuxer seek that wipes the
   * video/audio cache and rebuffers over HTTP. Keeping `sid` bound and toggling
   * `sub-visibility` leaves the media buffer untouched.
   */
  public async setSubtitleTrack(id: number | null): Promise<MpvCommandResult> {
    if (id === null) {
      return this.command(['set_property', 'sub-visibility', false]);
    }
    const currentSid = this.properties.get('sid');
    const hidden = this.properties.get('sub-visibility') === false;
    if (currentSid === id) {
      return hidden ? this.command(['set_property', 'sub-visibility', true]) : { ok: true };
    }
    if (hidden) {
      await this.command(['set_property', 'sub-visibility', true]);
    }
    return this.command(['set_property', 'sid', id]);
  }

  public setChapter(index: number): Promise<MpvCommandResult> {
    if (!Number.isSafeInteger(index) || index < 0) {
      return Promise.resolve({ ok: false, error: 'Invalid chapter index.' });
    }
    return this.command(['set_property', 'chapter', index]);
  }

  /** Attaches a separate external audio stream (`ExtractorLink.audioTracks`) to the running session. */
  public addAudioTrack(
    url: string,
    title?: string,
    language?: string,
    select = true
  ): Promise<MpvCommandResult> {
    return this.attachInTurn(['audio-add', url, select ? 'select' : 'auto', title ?? 'Audio', language ?? '']);
  }

  /** Updates HDR, hardware decoding, deinterlacing, channels, passthrough and ReplayGain live. */
  public async setPictureAndSound(settings: PictureAndSoundSettings): Promise<MpvCommandResult> {
    const normalized = normalizePictureAndSound(settings);
    const before = this.drawsLight();
    if (normalized.drawing !== this.effectivePictureAndSound().drawing) {
      // Choosing again is asking again: what was learned before no longer decides.
      this.lightened = false;
      this.deps.lightDrawing?.set(false);
    }
    this.currentPictureAndSound = normalized;
    if (!this.socket || this.socket.destroyed) {
      return { ok: true };
    }
    for (const [name, value] of pictureAndSoundProperties(normalized, process.platform, this.videoOutput)) {
      await this.command(['set_property', name, value]);
    }
    if (this.drawsLight() !== before) await this.applyDrawing(this.drawsLight());
    return { ok: true };
  }

  /**
   * Attaches a subtitle file mid-playback and selects it.
   *
   * `select` rather than `cached` for the flags argument: the latter adds it to
   * the list without selecting it, which reads as a subtitle track that does
   * nothing when clicked.
   */
  /** Behind any stop or open already asked for: it was chosen for that film, not the one before. */
  public async addSubtitle(url: string, title?: string, language?: string, select = true): Promise<MpvCommandResult> {
    const added = await this.attachInTurn(['sub-add', url, select ? 'select' : 'auto', title ?? 'Subtitles', language ?? '']);
    if (added.ok) {
      if (select && this.properties.get('sub-visibility') === false) {
        await this.command(['set_property', 'sub-visibility', true]);
      }
      void this.applyStoredSubtitleStyle();
    }
    return added;
  }

  public setSubtitleDelay(seconds: number): Promise<MpvCommandResult> {
    return this.command(['set_property', 'sub-delay', seconds]);
  }

  /**
   * Applies the viewer's subtitle appearance to this engine.
   *
   * The same stored record drives the browser path's `::cue` rules, because a
   * viewer who sets 1.4x and then opens a 4K HEVC file — which routes here —
   * must not watch the subtitles change size on them. `src/utils/subtitleStyle`
   * owns the translation both ways; this method only carries the result.
   *
   * Properties are set one at a time and failures are tolerated: `sub-bold` and
   * `sub-back-color` have moved between mpv releases, and a portable build that
   * does not know one of them must not lose the rest of the styling with it.
   */
  public async setSubtitleStyle(
    properties: Record<string, unknown>
  ): Promise<MpvCommandResult> {
    this.currentSubtitleProperties = {
      ...(this.currentSubtitleProperties ?? {}),
      ...properties,
    };
    if (!this.socket || this.socket.destroyed) {
      return { ok: true };
    }
    let applied = 0;
    for (const [name, value] of Object.entries(properties)) {
      const result = await this.command(['set_property', name, value]);
      if (result.ok) applied += 1;
    }
    return applied > 0
      ? { ok: true }
      : { ok: false, error: 'mpv accepted none of the subtitle style properties.' };
  }

  private async applyStoredSubtitleStyle(): Promise<void> {
    const props = this.currentSubtitleProperties ?? this.deps.getSubtitleStyle?.() ?? null;
    if (!props) return;
    await this.setSubtitleStyle(props);
  }

  /**
   * Stops playback and cleans up the process and window.
   *
   * Closing the player or switching media must close the mpv window immediately
   * rather than leaving an idle or frozen external window floating on screen.
   */
  public stop(): Promise<MpvCommandResult> {
    return this.serialize(async () => {
      if (!this.process) return { ok: true };
      await this.shutdownNow();
      this.state = 'idle';
      this.emit();
      return { ok: true };
    });
  }

  /** Ends the process. Wired into `before-quit`; otherwise mpv outlives the app. */
  public shutdown(): Promise<void> {
    return this.serialize(() => this.shutdownNow());
  }

  /**
   * Quits the process and does not return until it is gone.
   *
   * Waiting is what makes this safe to run immediately before an `open`. The
   * version this replaced scheduled `kill()` on a detached 1.5s timer, so a
   * source switch left a kill in flight aimed at a child that had already been
   * replaced by the new one — the second stream died about a second and a half
   * after it started. Waiting on `exit` normally costs ~100ms; the timeout is
   * the ceiling for an mpv that has stopped answering, not the usual price.
   */
  private async shutdownNow(): Promise<void> {
    if (!this.process) return;
    const child = this.process;

    /**
     * An explicit stop is not the end of a film.
     *
     * `child.on('exit')` reports `ended` when the process dies while it was
     * playing, and `NativeEngineStage` turns an `ended` snapshot into
     * `onEnded()` — which is the next-episode advance. Switching source or
     * closing the player would therefore silently skip an episode. Clearing the
     * state before the quit makes this exit an ordinary one.
     */
    this.state = 'idle';

    const exited = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) return resolve();
      child.once('exit', () => resolve());
    });

    try {
      await this.command(['quit']);
    } catch {
      /* the process is going away regardless */
    }
    this.teardown();

    let timer: NodeJS.Timeout | undefined;
    await Promise.race([
      exited,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, 1500);
      }),
    ]);
    if (timer) clearTimeout(timer);

    if (child.exitCode === null && child.signalCode === null) {
      try {
        child.kill();
      } catch {
        /* already gone */
      }
    }
  }

  private teardown(): void {
    this.seekInFlight = false;
    if (this.queuedSeek) {
      this.queuedSeek.resolve({ ok: false, error: 'The native engine stopped.' });
      this.queuedSeek = null;
    }
    if (this.coalesceTimer) {
      clearTimeout(this.coalesceTimer);
      this.coalesceTimer = null;
    }
    /**
     * The baseline goes with the process. A new session's first snapshot must
     * read as significant — otherwise the opening state of the next file is
     * compared against the last file's and could be held back as "unchanged".
     */
    this.lastDelivered = null;

    this.settlePending('The native engine stopped.');
    this.dropWaitingTracks();
    this.fileLoaded = false;
    if (this.dropTimer) clearInterval(this.dropTimer);
    this.dropTimer = null;

    try {
      this.socket?.destroy();
    } catch {
      /* best effort */
    }
    this.socket = null;
    this.process = null;
    this.buffer = '';
    this.properties.clear();
  }
}
