/**
 * The native playback engine's contract, imported by both `electron/` and `src/`.
 *
 * These types exist because the `<video>` element is not the only player in the
 * app any more. A stream routed to mpv produces no `timeupdate`, no `buffered`
 * ranges and no `audioTracks` list, so the player UI has to render from a
 * snapshot pushed over IPC instead — the same inversion `playback:*` already
 * uses, and for the same reason: the thing that knows the state is not the thing
 * drawing the controls.
 */
import type { DrmConfiguration, MediaTransport } from './media.ts';

export interface MpvChapter {
  index: number;
  title: string;
  timeSeconds: number;
}

export interface MpvExternalAudioTrack {
  url: string;
  title?: string;
  language?: string;
}

export type MpvHdrMode = 'auto' | 'tonemap' | 'passthrough';
export type MpvHwdecMode = 'auto-safe' | 'auto-copy-safe' | 'no';
export type MpvAudioChannels = 'auto-safe' | 'stereo';
export type MpvAudioPassthrough = 'off' | 'standard' | 'hd';
export type MpvDeinterlaceMode = 'auto' | 'yes' | 'no';
export type MpvReplayGainMode = 'no' | 'track' | 'album';

/** How much work goes into drawing each frame. `auto` starts careful and goes light once frames are dropped. */
export type MpvDrawingMode = 'auto' | 'light' | 'best';

export interface PictureAndSoundSettings {
  drawing: MpvDrawingMode;
  hdrMode: MpvHdrMode;
  hwdec: MpvHwdecMode;
  audioChannels: MpvAudioChannels;
  audioPassthrough: MpvAudioPassthrough;
  deinterlace: MpvDeinterlaceMode;
  replayGain: MpvReplayGainMode;
}

export const DEFAULT_PICTURE_AND_SOUND: Readonly<PictureAndSoundSettings> = {
  drawing: 'auto',
  hdrMode: 'auto',
  hwdec: 'auto-safe',
  audioChannels: 'auto-safe',
  audioPassthrough: 'off',
  deinterlace: 'auto',
  replayGain: 'no',
};

/** One audio or subtitle track as mpv reports it. */
export interface MpvTrack {
  /**
   * mpv's own track id, which is **1-based and per type** — not the ffprobe
   * stream index the transformation plan uses. Passing an ffprobe ordinal here
   * selects the wrong dub on any file with more than one audio track, so the two
   * numbering schemes are deliberately never mixed.
   */
  id: number;
  /** `audio` or `sub`. Video tracks are filtered out before this is built. */
  type: string;
  title?: string;
  language?: string;
  codec?: string;
  channels?: number;
  isDefault: boolean;
  isForced: boolean;
  selected: boolean;
  /** True for a subtitle file we attached, false for one the container carried. */
  external: boolean;
}

/**
 * Everything the player UI needs to draw itself, pushed on every change.
 *
 * A snapshot rather than a diff: the renderer can be opened, closed and reopened
 * mid-playback (the mini player, a navigation away and back), and a UI rebuilt
 * from accumulated deltas would have to replay a history it never saw.
 */
export interface MpvSnapshot {
  sessionId: string;
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';
  url: string;
  title: string;

  positionSeconds: number;
  durationSeconds: number;
  /** Absolute position the demuxer cache reaches, not a delta from the playhead. */
  bufferedSeconds: number;
  /**
   * Every cached span of the timeline, absolute seconds — mpv's
   * `demuxer-cache-state/seekable-ranges`. After a seek the cache can hold the
   * old span and the new one at once; one end figure cannot say that, which is
   * how the buffer bar came to show the old span after a seek back.
   */
  bufferedRanges: Array<{ start: number; end: number }>;
  /** Bytes currently held in mpv's demuxer cache (`fw-bytes` / `total-bytes`). */
  cachedBytes?: number;
  /** Current network receive rate reported by mpv (`cache-speed`, bytes/sec). */
  cacheSpeedBytes?: number;

  paused: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  fullscreen: boolean;

  width: number;
  height: number;
  pixelFormat?: string;
  /** `pq` or `hlg` for HDR content. mpv reports this as the `gamma` param. */
  colorTransfer?: string;
  videoCodec: string;
  audioCodec: string;
  /**
   * The decoder mpv actually selected — `d3d11va`, `nvdec`, `vulkan`, or `no`.
   *
   * Distinct from "hardware decoding is enabled", which is a setting. This is a
   * measurement, and it is the first thing worth knowing when someone reports
   * that a 4K file stutters.
   */
  hardwareDecoder: string;
  frameRate: number;
  droppedFrames: number;
  /** Frames are still being dropped with the lightest drawing: the film is too much for this computer. */
  fallingBehind?: boolean;

  videoTracks: MpvTrack[];
  selectedVideoId: number | null;
  audioTracks: MpvTrack[];
  subtitleTracks: MpvTrack[];
  selectedAudioId: number | null;
  selectedSubtitleId: number | null;

  /** Container chapters (MKV, MP4/M4B, Opus) ordered by timestamp. */
  chapters?: MpvChapter[];
  /** Live radio ICY stream title (`Artist - Song`) when broadcast by Icecast/SHOUTcast. */
  streamTitle?: string;

  error: string | null;
  startupLatencyMs: number;
}

export interface MpvOpenRequest {
  /** The proxied loopback URL, so the provider's `Referer` is already applied. */
  url: string;
  title?: string;
  /**
   * Headers for a link the proxy never saw. Normally empty: `ContentService`
   * wraps every provider link before it reaches here.
   */
  headers?: Record<string, string>;
  /** Resume point, applied at load so the first frame is already in the right place. */
  startSeconds?: number;
  volume?: number;
  muted?: boolean;
  speed?: number;
  paused?: boolean;
  subtitleTrackId?: number | null;
  fullscreen?: boolean;
  /**
   * Privacy has this stream protected: launched paused and without a video
   * track, so no frame is ever drawn before the viewer reveals it.
   */
  startProtected?: boolean;
  /** mpv track id, not an ffprobe ordinal. See {@link MpvTrack.id}. */
  audioTrackId?: number;
  /**
   * The language the viewer wants to hear (`hin`, `en`), applied as mpv's
   * `alang` so the right track plays from the first frame. Ignored when
   * `audioTrackId` names one; a file without it keeps its own default.
   */
  audioLanguage?: string;
  /** Separate audio files (`ExtractorLink.audioTracks`), already proxied. */
  externalAudioTracks?: MpvExternalAudioTrack[];
  subtitleUrl?: string;
  embed?: boolean;
  /** Set for a `PROTECTED` stream: opened by the protected player instead of mpv. */
  protection?: { drm: DrmConfiguration; transport: MediaTransport };
}

export const MPV_OVERLAY_FRAME = 'cs3-mpv-overlay';

export interface MpvViewport {
  x: number;
  y: number;
  width: number;
  height: number;
  cutouts?: Array<Pick<MpvViewport, 'x' | 'y' | 'width' | 'height'>>;
}

export interface MpvCommandResult {
  ok: boolean;
  error?: string;
  data?: unknown;
  sessionId?: string;
  embedded?: boolean;
}

export interface MpvEngineStatus {
  /** False when mpv is not installed. The UI offers to fetch it. */
  available: boolean;
  running: boolean;
  path: string | null;
  version: string | null;
  /** `d3d11va`, `nvdec`, `vulkan`, `dxva2`… — reported, not chosen from. */
  hardwareDecoders: string[];
  /** Which video output the running process settled on. Null when not running. */
  videoOutput: string | null;
  sessionId: string;
}
