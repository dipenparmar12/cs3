import type { ExtractorLink, SubtitleFile } from './api';
import type { PlaybackPreferences, StoredSource } from './library';
import type { Segment, SkipMode } from '../utils/mediaSegments';

export const PlaybackBackend = {
  Web: 'WebBackend (HTML5/MSE)',
  Native: 'NativeBackend (MPV/VLC)',
} as const;
export type PlaybackBackend = (typeof PlaybackBackend)[keyof typeof PlaybackBackend];

export const AspectRatioMode = {
  Fit: 'Fit',
  Crop: 'Crop',
  Stretch: 'Stretch',
  SixteenNine: '16:9',
  FourThree: '4:3',
} as const;
export type AspectRatioMode = (typeof AspectRatioMode)[keyof typeof AspectRatioMode];

export const PLAYER_CONTROL_LAYOUT_KEY = 'player_control_layout';
/** Windows: mpv opens in a window of its own. This computer's, not a profile's: it is about its screens. */
export const PLAYER_OWN_WINDOW_KEY = 'player_native_own_window';
export type PlayerControlLayout = 'overlay' | 'dedicated';

export interface PlaybackState {
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number; // 0 to 1
  isMuted: boolean;
  playbackSpeed: number; // 0.25 to 3.0
  aspectRatio: AspectRatioMode;
  isFullscreen: boolean;
  isPiP: boolean;
  activeSource?: ExtractorLink;
  activeSubtitle?: SubtitleFile;
  subtitleOffset: number; // in seconds (+/-)
  backend: PlaybackBackend;
}

/**
 * How much of an external player we can actually drive.
 *
 * `full` means commands reach it and its position comes back — our controls are
 * a real remote. `none` means the file is playing and we have no channel to it:
 * the app tracks that a handoff happened and stops there.
 *
 * Declared rather than assumed because the alternative is a seek bar that does
 * nothing. A viewer who drags it, sees no response, and concludes the app is
 * broken is worse off than one who was told plainly that this player cannot be
 * controlled from here.
 */
export type ExternalControlCapability = 'full' | 'none';

export interface ExternalPlaybackSnapshot {
  playerId: string;
  /**
   * May *downgrade* at runtime from `full` to `none` — VLC without its HTTP
   * module launches and plays perfectly while never answering a request, and
   * that is only discoverable by asking.
   */
  capability: ExternalControlCapability;
  state: 'idle' | 'loading' | 'playing' | 'paused' | 'ended' | 'closed' | 'error';
  positionSeconds: number;
  durationSeconds: number;
  paused: boolean;
  /** 0–100, normalised from whatever scale the player reports natively. */
  volume: number;
  muted: boolean;
  error: string | null;
}

export type WheelAction = 'volume' | 'seek';

export interface StoredPlayerPreferences {
  volume: number;
  muted: boolean;
  speed: number;
  audioLanguage?: string;
  subtitleLanguage?: string;
  subtitleScale: number;
  subtitleColor: string;
  subtitleBackground: 'none' | 'shadow' | 'outline' | 'box';
  subtitleWeight: 'normal' | 'bold';
  subtitlePosition: number;
  /** Where across the frame cues sit, 0 (left) to 1 (right); 0.5 is centred. */
  subtitlePositionX?: number;
  floatingMode: 'mini' | 'pip' | 'background';
  backgroundPlayback: 'continue' | 'audio-only' | 'pause';
  /** The small in-app player floats above other apps while the viewer is in one. */
  floatWhenAway?: boolean;
  /** The audio bar was left open upwards: its streams and programme show. */
  audioExpanded?: boolean;
  wheelAction?: WheelAction;
  /** Whether a video starts at the last volume or muted. */
  startVolume?: 'last' | 'muted';
  /** What to do with an intro, recap or credits the file names. */
  skipSegments?: 'button' | 'auto' | 'off';
  lookUpSegments?: boolean;
}

/**
 * What a Play or Resume press knows about a title before anything is fetched.
 *
 * Every card, row and list outside the detail page funnels through one
 * handler (`handleResume` in `App.tsx`) with one of these, so "Play" means the
 * same thing — the remembered episode, source and position — wherever it is
 * pressed.
 */
export interface ResumeTarget {
  title: string;
  year?: number;
  /** The page address — never an episode's links handle. */
  mediaUrl: string;
  posterUrl?: string;
  originalTitle?: string;
  /** The library key, when the caller holds one; otherwise title + year. */
  key?: string;
  /** Set when the caller already knows the episode (Continue watching, History). */
  season?: number;
  episode?: number;
  episodeTitle?: string;
  isLive?: boolean;
  /** Replay the page the remembered source came from rather than `mediaUrl`. */
  preferRecordedOrigin?: boolean;
  /** A saved playback: start here, from this source, with these tracks. */
  resumeAt?: number;
  preferSource?: StoredSource;
  preferences?: PlaybackPreferences;
  provenance?: {
    provider?: string;
    repositoryName?: string;
    extensionName?: string;
    indexerName?: string;
  };
}

export interface FloatingPlayerSubtitle {
  name: string;
  url: string;
}

export interface FloatingPlayerPayload {
  /** Prepared loopback playback URL (without `?t=` — `currentTime` drives start offset). */
  playbackUrl: string;
  /** Transport strategy so the floating window attaches `<video>`, `hls.js`, or `shaka` properly. */
  strategy: 'DIRECT' | 'HLS_NATIVE' | 'DASH_NATIVE' | 'FULL_TRANSCODE' | 'COPY_VIDEO';
  /** ClearKey DRM keys if any (only when applicable). */
  clearKeys?: Record<string, string>;
  /** Conversion streams restart from `?t=floor(currentTime)` via `MediaTranscoder`. */
  isConverted: boolean;
  title: string;
  episodeTitle?: string;
  provider?: string;
  currentTime: number;
  duration: number;
  paused: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  aspect: string;
  wheelAction: WheelAction;
  subtitles: FloatingPlayerSubtitle[];
  activeSubtitleUrl: string | null;
  subtitleScale: number;
  subtitleColor: string;
  subtitleBackground: 'none' | 'shadow' | 'outline' | 'box';
  subtitleWeight: 'normal' | 'bold';
  subtitlePosition: number;
  hasNextEpisode: boolean;
  hasPrevEpisode: boolean;
  /** The parts the main window knows, for the Skip button. */
  segments: Segment[];
  skipMode: SkipMode;
  /** Opened because the viewer switched to another app: shown without taking focus from it. */
  inBackground?: boolean;
}

export interface FloatingPlayerStateSnapshot {
  currentTime: number;
  duration: number;
  paused: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  ended: boolean;
  activeSubtitleUrl: string | null;
}

export type FloatingPlayerAction = 'expand' | 'close' | 'next' | 'prev' | 'protect';

export interface FloatingPlayerClosedEvent {
  restoreMain: boolean;
  state: FloatingPlayerStateSnapshot | null;
}

