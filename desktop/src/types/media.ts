/**
 * The Universal Media Compatibility contract (PRD-37, PRD-38).
 *
 * Imported by both `electron/` and `src/`, like the other files here. The
 * renderer needs these types because the probe gate lives in the player: the
 * `<video>` element must not be handed a URL until the main process has said
 * what is inside it, and "what is inside it" is this shape.
 *
 * The distinction these types exist to make is the one the old code never made:
 * **downloadable is not directly playable**. A 25 GB HEVC 10-bit MKV fetches at
 * 50 MB/s and will not decode a single frame, and every symptom of that —
 * silent audio, a 3-second stall, "could not decode this file" — was previously
 * diagnosed by guessing at the URL string.
 */
import type { ProviderDrm } from './api';

/** How a stream is delivered, which decides who demuxes it. */
export type MediaTransport =
  /** A single addressable file: MP4, MKV, TS, whatever the CDN serves. */
  | 'progressive'
  /** An `.m3u8` playlist. hls.js owns these; it demuxes and decrypts itself. */
  | 'hls'
  /** An `.mpd` manifest. Remuxed by ffmpeg — see `decisionEngine`. */
  | 'dash';

export interface VideoStreamMetadata {
  index: number;
  /** ffprobe's name: `hevc`, `h264`, `vp9`, `av1`, `mpeg2video`… */
  codec: string;
  codecLongName?: string;
  /** `Main 10`, `High`, `Main`. Distinct from bit depth, and both matter. */
  profile?: string;
  level?: number;
  /** 8, 10 or 12 — derived from `pixelFormat`, which is where ffprobe puts it. */
  bitDepth: number;
  pixelFormat?: string;
  width: number;
  height: number;
  frameRate: number;
  bitrate?: number;
  colorSpace?: string;
  colorTransfer?: string;
  /** PQ or HLG transfer. Tone-mapping is out of scope; this is for reporting. */
  isHdr: boolean;
  /**
   * The stream carries a Dolby Vision RPU.
   *
   * Read from ffprobe's side data or the `dvh1`/`dvhe` codec tag, never from
   * the codec name — ffprobe reports DV as plain `hevc`, so a DV release and
   * an ordinary HEVC one are identical by name. It is its own field rather
   * than a flavour of {@link isHdr} because the two need opposite handling:
   * HDR10 decodes correctly and merely needs tone-mapping on a re-encode,
   * while DV profile 5 decoded by anything that ignores the RPU comes out
   * green and magenta with nothing reporting a fault.
   */
  dolbyVision?: boolean;
  /** 5, 7, 8… when the DV configuration record was readable. Reporting only. */
  dolbyVisionProfile?: number;
  isInterlaced: boolean;
}

export interface AudioStreamMetadata {
  /**
   * Ordinal **within the audio streams**, because that is what `-map 0:a:N`
   * takes. Not `stream.index`, which counts video and subtitles too — mapping
   * with that number silently selects the wrong track on any file whose video
   * stream is not last.
   */
  index: number;
  codec: string;
  codecLongName?: string;
  profile?: string;
  channels: number;
  channelLayout?: string;
  sampleRate?: number;
  bitrate?: number;
  language?: string;
  title?: string;
  isDefault: boolean;
  isForced: boolean;
  /** False when Chromium has no decoder — AC-3, E-AC-3, DTS, TrueHD. */
  playable: boolean;
}

export interface SubtitleStreamMetadata {
  index: number;
  codec: string;
  language?: string;
  title?: string;
  isDefault: boolean;
  isForced: boolean;
  /**
   * PGS/DVB/VOBSUB. There is no text to extract from these — they are pictures
   * — so they are listed and left alone rather than converted into an empty
   * WebVTT file that looks like a broken subtitle track.
   */
  isBitmap: boolean;
}

/** A chapter the file itself names. */
export interface MediaChapter {
  index: number;
  title: string;
  timeSeconds: number;
}

export interface MediaMetadata {
  /** Measured progressive audio. A manifest with unknown video tracks is excluded. */
  audioOnly?: boolean;
  /** e.g. `matroska,webm`, `mov,mp4,m4a,3gp,3g2,mj2`, `hls`, `dash`. */
  formatName: string;
  formatLongName?: string;
  durationSeconds?: number;
  /** A playlist whose sound is a stream of its own: how long that is. */
  soundSeconds?: number;
  bitrate?: number;
  sizeBytes?: number;
  video: VideoStreamMetadata | null;
  audio: AudioStreamMetadata[];
  subtitles: SubtitleStreamMetadata[];
  chapters?: MediaChapter[];
  /**
   * HLS whose audio languages are elementary streams inside each segment, not
   * `#EXT-X-MEDIA` renditions (`media/tsProgram.ts`). hls.js plays only the
   * first of them, so any other track needs a remux — never a re-encode.
   */
  audioMuxedInSegments?: boolean;
}

export type PlaybackStrategyType =
  /** Native playback, untouched. Zero CPU. */
  | 'DIRECT'
  /** Codecs are fine, the wrapper is not. Both streams copied. ~27x realtime. */
  | 'REMUX_CONTAINER'
  /** Video copied, audio re-encoded to stereo AAC. ~60x realtime. */
  | 'AUDIO_TRANSCODE'
  /** Video re-encoded, audio copied. The expensive one. */
  | 'VIDEO_TRANSCODE'
  /** Both re-encoded. */
  | 'FULL_TRANSCODE'
  /** hls.js takes it: it demuxes TS and decrypts AES-128 itself. */
  | 'HLS_NATIVE'
  /** A DASH manifest, remuxed by ffmpeg into fragmented MP4. */
  | 'DASH_REMUX'
  /**
   * A DASH manifest played by Shaka Player, which drives MSE itself.
   *
   * The right answer whenever the payload is something Chromium can decode,
   * and it replaces {@link 'DASH_REMUX'} for that case rather than joining it.
   * Remuxing works but collapses the adaptive ladder to a single rendition and
   * spends an ffmpeg process on a job the browser can do for nothing — and it
   * cannot touch an encrypted manifest at all, because FFmpeg's DASH demuxer
   * rejects decryption keys outright.
   *
   * Shaka also owns the EME handshake, so this is the only strategy that can
   * play DASH under ClearKey, Widevine or PlayReady.
   */
  | 'DASH_NATIVE'
  /**
   * Handed to the bundled mpv engine, which decodes it natively on the GPU.
   *
   * The escape hatch from the whole transcoding ladder. Chromium's decoder set
   * is a subset of what people stream, and closing the gap with ffmpeg costs a
   * re-encode: 4K HEVC 10-bit becomes 1080p 8-bit H.264 at 100% of a CPU, HDR
   * metadata is thrown away, and 5.1 AC-3 is flattened to stereo. mpv carries
   * its own FFmpeg and talks to D3D11VA/NVDEC/Vulkan directly, so the same file
   * plays untouched at 1–2% CPU with its HDR and its channel layout intact.
   *
   * Chosen by {@link decideStrategy} only when the native engine is actually
   * present and the routing policy allows it — never as a guess, and never when
   * the in-app path would have played the stream perfectly well.
   */
  | 'NATIVE_MPV'
  /**
   * Encrypted: handed to the renderer's EME pipeline untouched.
   *
   * FFmpeg holds no decryption keys, so probing or remuxing a Widevine or
   * ClearKey stream produces garbage rather than a diagnosis. This strategy is
   * how the engine says "not mine" instead of failing three times on the way.
   */
  | 'EME_NATIVE'
  /**
   * Widevine or PlayReady, on Windows: opened by the protected player
   * (`electron/media/protectedEngine.ts`), which draws in the same surface as
   * mpv and answers the same `mpv:*` calls.
   */
  | 'PROTECTED';

/** Streams drawn by a program of their own, under the app's controls, not by `<video>`. */
export function hasOwnSurface(strategy: PlaybackStrategyType | undefined): boolean {
  return strategy === 'NATIVE_MPV' || strategy === 'PROTECTED';
}

export interface TransformationPlan {
  /** Generate an audio-only output with time-based fragments. */
  audioOnly?: boolean;
  videoAction: 'copy' | 'transcode' | 'downscale' | 'none';
  targetVideoCodec?: 'h264';
  targetPixelFormat?: 'yuv420p';
  /**
   * Set only when `videoAction` is `downscale`. The software-encoder guard:
   * libx264 encodes 4K at 0.5x realtime, which stalls after the first buffer.
   */
  targetHeight?: number;
  hardwareAccelerator?: 'nvenc' | 'qsv' | 'amf' | 'mf' | 'videotoolbox' | 'cpu';

  audioAction: 'copy' | 'transcode' | 'none';
  targetAudioCodec?: 'aac';
  /**
   * The codec being copied, when `audioAction` is `copy` and the planner knew
   * it. AAC copied out of MPEG-TS is ADTS, which the MP4 muxer refuses
   * ("Malformed AAC bitstream") without `aac_adtstoasc` — and that filter
   * errors on any other codec, so it is applied only when this says `aac`.
   */
  copiedAudioCodec?: string;
  /** Ordinal among audio streams; `-1` when the file has no audio. */
  selectedAudioIndex: number;

  containerAction: 'passthrough' | 'mp4_fragmented';

  subtitleAction: 'extract_webvtt' | 'ignore';

  /**
   * Tone-map to SDR before encoding. Set only when the source is HDR and the
   * video is being re-encoded — see `mediaTranscoder` for why omitting it
   * produces a grey picture rather than an error.
   */
  tonemapHdr?: boolean;

  /**
   * ClearKey key ids → keys, in hex, for FFmpeg's `-decryption_keys`.
   *
   * Set only where FFmpeg can actually apply them: a progressive CENC file. The
   * DASH demuxer rejects the option outright (`Option decryption_key not
   * found`), which is fatal to the whole command line rather than ignored — the
   * same trap `-extension_picky` set, from a different direction.
   */
  decryptionKeys?: Record<string, string>;
}

export type DrmType =
  | 'none'
  | 'aes-128'
  | 'sample-aes'
  | 'clearkey'
  | 'widevine'
  | 'playready'
  | 'fairplay'
  | 'marlin'
  /**
   * Encrypted by a system this build has no name for.
   *
   * Distinct from `none` and it matters: what everything downstream does with a
   * DRM verdict is decide whether FFmpeg may touch the stream, and an
   * unrecognised system is exactly as unreadable to FFmpeg as a recognised one.
   * Folding it into `none` sends it back to the probe, which spends its timeout
   * on encrypted noise and reports a corrupt file.
   */
  | 'unknown';

export interface DrmConfiguration {
  type: DrmType;
  /** ClearKey: KID → key, both base64url as EME wants them. */
  clearKeys?: Record<string, string>;
  licenseUrl?: string;
  licenseHeaders?: Record<string, string>;
  /** Base64 or hex service certificate for Widevine EME license privacy/speed. */
  serverCertificate?: string;
}

export type PlaybackErrorStage = 'probe' | 'proxy' | 'ffmpeg' | 'transcode' | 'playback' | 'network' | 'renderer';

export type PlaybackErrorCode =
  | 'PROBE_TIMEOUT'
  | 'PROBE_FAILED'
  | 'PROBE_UNREADABLE'
  | 'DRM_UNSUPPORTED'
  | 'DRM_CDM_REQUIRED'
  | 'PROXY_PATH_DENIED'
  | 'PROXY_UPSTREAM_ERROR'
  | 'PROXY_RATE_LIMITED'
  | 'TRANSCODE_FAILED'
  | 'COMPONENTS_MISSING'
  | 'STREAM_STALL'
  | 'UNKNOWN_ERROR';

export interface PlaybackErrorData {
  stage: PlaybackErrorStage;
  code: PlaybackErrorCode;
  message: string;
  retryable: boolean;
  detail?: string;
  statusCode?: number;
}

export interface BufferHealthMetrics {
  bufferedSeconds: number;
  stallsCount: number;
  lastStallAt?: number;
  underrunDetected: boolean;
  currentBitrate?: number;
}

export interface SourceCapabilityModel {
  /** A previously verified conversion was selected on a renderer retry. */
  verifiedRetry?: boolean;
  /** A transport recovery, independent of the eventual playback verdict. */
  recovery?: 'download-range' | 'download-transport';
  /** The loopback URL everything downstream was measured against. */
  resolvedUrl: string;
  transport: MediaTransport;

  supportsRangeRequests: boolean;

  inspectionStatus: 'inspected' | 'failed' | 'skipped';
  /** Present when `inspectionStatus === 'inspected'`. */
  metadata: MediaMetadata | null;
  /** Why inspection produced nothing, when it produced nothing. */
  failure: ProbeFailure | null;

  directPlayable: boolean;
  requiredStrategy: PlaybackStrategyType;
  transformationPlan: TransformationPlan;

  drm: DrmConfiguration;
  /** When true FFmpeg is bypassed entirely: it holds no decryption keys. */
  requiresEmeDecryption: boolean;

  /** Plain-language account of the decision, for the player and the clipboard. */
  explanation: string;
  probeLatencyMs: number;
  /**
   * An HLS playlist with no declared audio renditions whose first segment could
   * not be read: the track list is the manifest's single-track guess, so a
   * stream carrying several languages looks like one. Never cached.
   */
  languagesUnverified?: boolean;
}

/** Why a probe produced nothing. */
export interface ProbeFailure {
  status?: number;
  reason: string;
  /** True when the source is gone rather than merely undecodable. */
  dead: boolean;
  /**
   * What answered instead of media, when it was recognised
   * (`electron/media/nonMediaResponse.ts`): a sign-in page, an "update the
   * app" notice, another web page, or a rate limit.
   */
  kind?: 'login' | 'update-required' | 'html' | 'rate-limited' | 'image' | 'invalid-manifest' | 'unsupported-manifest';
}

/** What the renderer measured about its own decoders and EME key systems. Believed over any table. */
export interface RendererCapabilities {
  /** ffprobe codec name → whether `canPlayType` returned anything but "". */
  video: Record<string, boolean>;
  /** ffprobe codec name → whether 4K of it is decoded by the graphics chip here, for codecs the renderer plays at all. */
  uhdInHardware?: Record<string, boolean>;
  /** DRM scheme → whether `requestMediaKeySystemAccess` succeeded on this machine. */
  eme?: Partial<Record<DrmType, boolean>>;
}

/** Facts about this machine that change the plan rather than the diagnosis. */
export interface HostEncodeCapability {
  /** False when only libx264 is available, which is what triggers the guard. */
  hardware: boolean;
  accelerator: 'nvenc' | 'qsv' | 'amf' | 'mf' | 'videotoolbox' | 'cpu';
  logicalCores: number;
}

/**
 * Whether a native media engine is available to take a stream off ffmpeg's hands.
 *
 * Passed into the decision the same way {@link HostEncodeCapability} is: a fact
 * about this machine that changes the plan rather than the diagnosis. When the
 * engine is absent every decision is exactly what it was before mpv existed,
 * which is what keeps the transcoding ladder the honest fallback rather than
 * dead code.
 */
export interface NativeEngineCapability {
  /** False when mpv is not installed. Every routing rule below is then inert. */
  available: boolean;
  /**
   * How eagerly to hand streams over.
   *
   * - `off` — never. The in-app `<video>` element and the transcoder do everything.
   * - `auto` — only where the in-app path is expensive or lossy: any re-encode of
   *   the video, and lossless/immersive audio that a stereo AAC downmix destroys.
   * - `aggressive` — anything that is not already playing natively in Chromium.
   *
   * `auto` is the default because routing is not free: the native engine renders
   * in its own surface, so sending it a stream the built-in player handles well
   * trades a working in-app experience for CPU that was never being spent.
   */
  policy: 'off' | 'auto' | 'aggressive';
}

export interface EmbeddedSubtitleTrack {
  index: number;
  label: string;
  language?: string;
  /** Loopback WebVTT URL. Extraction runs on first fetch, not on inspection. */
  url: string;
}

export interface PlaybackStreamRequest {
  /** The provider's URL, before proxying. */
  url: string;
  /** Headers the provider supplied — usually a `Referer` a browser cannot send. */
  headers?: Record<string, string>;
  isM3u8?: boolean;
  /** The provider said this is a DASH manifest. Believed over the URL. */
  isDash?: boolean;
  /**
   * DRM exactly as the provider declared it, which outranks anything a probe
   * could conclude — and arrives before the probe, so the probe can be skipped.
   *
   * This is the field whose absence made encrypted streams look like corrupt
   * ones: FFmpeg holds no keys, so inspecting a Widevine stream spends the
   * timeout on noise and reports an unreadable file. The provider knew all
   * along.
   */
  drm?: ProviderDrm;
  /** Skips the cached capability record. Used by the failover ladder. */
  refresh?: boolean;
  /**
   * Ignore the inspection and re-encode unconditionally.
   *
   * The last rung of the ladder: the inspection said this would play and it did
   * not, so its verdict has been disproved and re-encoding is the only thing
   * left that is guaranteed to produce something decodable.
   */
  force?: boolean;
  /** Attributed in telemetry; the provider is what a failure belongs to. */
  provider?: string;
  preferredAudioLanguage?: string;
  /**
   * The track picked from the player's menu, as an index into the inspection's
   * audio list. Outranks `preferredAudioLanguage`: two tracks can share a
   * language, or carry none.
   */
  preferredAudioIndex?: number;
  /**
   * Never route to mpv: the viewer pressed "Play in this window", mpv could not
   * open the stream, or it is a trailer. The built-in player gets it instead.
   */
  avoidNativeEngine?: boolean;
  /** True when the provider supplied separate external audio files (`ExtractorLink.audioTracks`). */
  hasExternalAudio?: boolean;
}

export interface PlaybackStreamResponse {
  observeRecovery?: boolean;
  ok: boolean;
  error?: string;
  /** True when ffmpeg/ffprobe are missing, which the UI offers to fix. */
  needsComponents?: boolean;
  /** What the `<video>` element (or hls.js) should be given. */
  playbackUrl: string;
  /** Token for `closePlaybackStream` / `switchAudioTrack`; empty for DIRECT. */
  sessionId: string;
  /** This session's PRD-40.1 telemetry record; hand it to `reportPlayback`. */
  telemetryId?: string;
  capability: SourceCapabilityModel;
  subtitles: EmbeddedSubtitleTrack[];
}

/** What the element measured for one prepared stream (`player/playbackStats.ts`). */
export interface PlaybackRuntimeReport {
  /** Positive media-time deltas outside seeks, separate from wall time. */
  advancedSeconds?: number;
  presentedFrames?: number;
  mediaError?: boolean;
  /** From the stream being handed over to the first presented frame; 0 if none. */
  firstFrameMs: number;
  playbackSeconds: number;
  seekCount: number;
  stallCount: number;
  stallTotalMs: number;
  ended: boolean;
  /**
   * What the viewer did with a possible-mismatch warning on this stream
   * (Content Validation PRD §11); absent when none was shown.
   */
  mismatchWarning?: MismatchWarningAnswer;
}

export type MismatchWarningAnswer = 'kept-watching' | 'chose-another' | 'unanswered';

export interface PlaybackDiagnosticEvent {
  verifiedRetry?: boolean;
  recovery?: SourceCapabilityModel['recovery'];
  timestamp: string;
  sessionId: string;
  sourceUrl: string;
  provider?: string;

  container: string;
  videoCodec: string;
  videoProfile?: string;
  videoBitDepth: number;
  resolution: string;
  audioCodec: string;
  audioChannels: number;

  directPlayable: boolean;
  selectedStrategy: PlaybackStrategyType;
  hardwareAccelerator: string;

  probeLatencyMs: number;
  startupLatencyMs?: number;

  errorStage?: 'probe' | 'proxy' | 'ffmpeg' | 'renderer';
  errorMessage?: string;
  ffmpegExitCode?: number;
}

// --- Media format support (issue #64) ---------------------------------------

/** The seven ways a stream can fail to play even when another part of it is fine. */
export type FormatCategory =
  | 'container'
  | 'video-codec'
  | 'audio-codec'
  | 'subtitle'
  | 'protocol'
  | 'video-technology'
  | 'protection';

/**
 * Where one format stands on this machine.
 *
 * - `ready`: the tools here can read it and CS3 routes it today.
 * - `unverified`: the tools here can read it, but nothing has played it
 *   through CS3's own pipeline yet.
 * - `conditional`: readable, but the result depends on hardware, the display,
 *   the audio receiver or the engine that ends up playing it.
 * - `missing`: CS3 would route it, but no media tool here has the decoder,
 *   demuxer, protocol or filter it needs.
 * - `not-integrated`: CS3 has no pipeline for it, whatever the tools can do.
 * - `unknown`: the media tools it depends on were not found or did not answer.
 */
export type FormatStatus = 'ready' | 'unverified' | 'conditional' | 'missing' | 'not-integrated' | 'unknown';

export type FormatPriority = 'P0' | 'P1' | 'P2' | 'P3';

/** Which tool answered for a part of the inventory. */
export type MediaToolName = 'ffmpeg' | 'mpv';

export interface FormatSupportEntry {
  id: string;
  category: FormatCategory;
  label: string;
  status: FormatStatus;
  /** Engines that would play it, in the order CS3 prefers them. */
  engines: string[];
  /** What else the outcome depends on, in plain words. */
  dependsOn?: string;
  /** The backlog priority from issue #64, where it names one. */
  priority?: FormatPriority;
  note?: string;
  /** The tool names that satisfied the requirement, e.g. `ffmpeg:hevc`. */
  foundIn: string[];
  /** What was looked for and not found, e.g. `decoder vvc`. Empty unless `missing`. */
  lacking: string[];
  /** mpv's hardware decoders listed for this codec. Listed is not tested. */
  hardwareDecoders?: string[];
  /** Whether the renderer's `canPlayType` accepted it, where it was asked. */
  browser?: boolean;
}

export interface MediaToolInventorySummary {
  tool: MediaToolName;
  path: string | null;
  version: string | null;
  /** False when the tool was absent or one of its answers timed out. */
  complete: boolean;
  counts: { decoders: number; demuxers: number; protocols: number; filters: number; hwaccels: number };
  hwaccels: string[];
}

export interface FormatSupportReport {
  generatedAt: string;
  /** True when the inventory came from the cache rather than asking the tools now. */
  cached: boolean;
  tools: MediaToolInventorySummary[];
  /** Whether the renderer's decoder record had been registered. */
  browserMeasured: boolean;
  entries: FormatSupportEntry[];
}
