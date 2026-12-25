/**
 * What the app and the protected player's page say to each other, one JSON
 * object per message, both ways through `cs3-protected-player.exe`.
 *
 * The page (`player.ts`) runs in WebView2, where the Widevine and PlayReady
 * modules are; the app (`electron/media/protectedEngine.ts`) drives it as it
 * drives mpv. Neither side ever holds a content key: the page passes the
 * module's sealed request to the licence address and the sealed answer back.
 */
import type { MpvTrack } from '../types/mpv.ts';

/** The systems this player can open. */
export type ProtectedSystem = 'widevine' | 'playready';

export interface ProtectedLoad {
  cmd: 'load';
  url: string;
  transport: 'dash' | 'hls' | 'progressive';
  system: ProtectedSystem;
  /** The app's own loopback address that passes a licence request on. */
  licenseProxy: string;
  /** Whether the source named its licence server. If not, the manifest may. */
  hasLicenseServer: boolean;
  serverCertificate?: string;
  startSeconds?: number;
  paused?: boolean;
  volume: number;
  muted: boolean;
  speed: number;
  audioLanguage?: string;
  videoEnabled: boolean;
}

export type ProtectedCommand =
  | ProtectedLoad
  | { cmd: 'pause'; value: boolean }
  | { cmd: 'seek'; seconds: number; exact: boolean }
  | { cmd: 'volume'; value: number }
  | { cmd: 'mute'; value: boolean }
  | { cmd: 'speed'; value: number }
  | { cmd: 'videoEnabled'; value: boolean }
  | { cmd: 'videoTrack'; id: number | 'auto' | 'no' }
  | { cmd: 'audioTrack'; id: number | null }
  | { cmd: 'subtitleTrack'; id: number | null }
  | { cmd: 'addSubtitle'; vtt: string; title: string; language: string; select: boolean }
  | { cmd: 'subtitleDelay'; seconds: number }
  | { cmd: 'subtitleStyle'; properties: Record<string, unknown> }
  | { cmd: 'scaling'; fit: 'contain' | 'cover' | 'fill'; ratio: number | null };

/** Everything the app cannot know without asking the page. */
export interface ProtectedPageState {
  state: 'loading' | 'playing' | 'paused' | 'buffering' | 'ended';
  positionSeconds: number;
  durationSeconds: number;
  bufferedRanges: Array<{ start: number; end: number }>;
  volume: number;
  muted: boolean;
  speed: number;
  width: number;
  height: number;
  videoCodec: string;
  audioCodec: string;
  frameRate: number;
  droppedFrames: number;
  live: boolean;
  videoTracks: MpvTrack[];
  selectedVideoId: number | null;
  audioTracks: MpvTrack[];
  selectedAudioId: number | null;
  subtitleTracks: MpvTrack[];
  selectedSubtitleId: number | null;
}

/** Why a protected stream did not play, in terms the app has words for. */
export type ProtectedFailure =
  /** Neither the source nor the manifest says where licences come from. */
  | 'no-license-server'
  /** The licence server answered no. */
  | 'license-refused'
  /** The licence server could not be reached. */
  | 'license-unreachable'
  | 'license-expired'
  /** This computer or screen is not allowed what the licence asks for. */
  | 'output-restricted'
  /** Windows here has no module for this system, or not for this format. */
  | 'system-unavailable'
  /** The manifest or its segments could not be fetched. */
  | 'network'
  | 'playback';

export type ProtectedEvent =
  | { type: 'ready' }
  | { type: 'state'; state: ProtectedPageState }
  | { type: 'error'; failure: ProtectedFailure; detail: string; httpStatus?: number }
  /** Only part of the ladder may play here: the highest height left, and the highest there was. */
  | { type: 'limited'; height: number; of: number };

/** Lines `cs3-protected-player.exe` says for itself. */
export interface HostLine {
  host: 'runtime' | 'runtime-missing' | 'started' | 'error' | 'process-failed' | 'permission';
  detail: string;
}

const SYSTEM_NAME: Record<ProtectedSystem, string> = { widevine: 'Widevine', playready: 'PlayReady' };

/** One sentence per failure: what happened, and what to do when there is something to do. */
export function protectedFailureMessage(failure: ProtectedFailure, system: ProtectedSystem, httpStatus?: number): string {
  const name = SYSTEM_NAME[system];
  switch (failure) {
    case 'no-license-server':
      return `This stream is protected by ${name}, and its source gave no licence address, so it cannot be opened. Try another source.`;
    case 'license-refused':
      return `The stream’s ${name} licence server refused this request${httpStatus ? ` (HTTP ${httpStatus})` : ''}. The link may have expired or need an account. Try another source.`;
    case 'license-unreachable':
      return `The stream’s ${name} licence server did not answer. Check your connection, then try again.`;
    case 'license-expired':
      return `The ${name} licence for this stream has run out. Open the title again to get a new one.`;
    case 'output-restricted':
      return `This stream’s ${name} licence does not allow playback on this computer or screen. Try another source.`;
    case 'system-unavailable':
      return system === 'playready'
        ? 'Windows on this computer did not offer PlayReady for this stream, which needs a graphics chip with a current driver. Try another source.'
        : 'Windows on this computer cannot open this Widevine stream. Try another source.';
    case 'network':
      return `This stream could not be fetched${httpStatus ? ` (HTTP ${httpStatus})` : ''}.`;
    case 'playback':
      return `This ${name} stream stopped with an error.`;
  }
}

export const RUNTIME_MISSING =
  'Protected streams play through Microsoft Edge WebView2, which is missing on this computer. ' +
  'Install “WebView2 Runtime” from Microsoft, then try again.';

/**
 * Shaka's error code, as one of ours.
 *
 * Categories 6xxx are DRM and 1xxx network (shaka.util.Error). Codes not named
 * here are playback errors: the number travels in `detail`.
 */
export function failureFromShaka(code: number, httpStatus?: number, hadLicenseServer = false): ProtectedFailure {
  switch (code) {
    case 6000: // NO_RECOGNIZED_KEY_SYSTEMS
    case 6001: // REQUESTED_KEY_SYSTEM_CONFIG_UNAVAILABLE
    case 6002: // FAILED_TO_CREATE_CDM
    case 6003: // FAILED_TO_ATTACH_TO_VIDEO
    case 6004: // INVALID_SERVER_CERTIFICATE
    case 6005: // FAILED_TO_CREATE_SESSION
    case 6010: // ENCRYPTED_CONTENT_WITHOUT_DRM_INFO
      return 'system-unavailable';
    case 6012: // NO_LICENSE_SERVER_GIVEN
      // The source did give one. Shaka means the other systems in the manifest,
      // which it falls back to when Windows does not offer this one.
      return hadLicenseServer ? 'system-unavailable' : 'no-license-server';
    case 6007: // LICENSE_REQUEST_FAILED
      return httpStatus && httpStatus >= 400 && httpStatus !== 502 && httpStatus !== 504 ? 'license-refused' : 'license-unreachable';
    case 6006: // FAILED_TO_GENERATE_LICENSE_REQUEST
    case 6008: // LICENSE_RESPONSE_REJECTED
      return 'license-refused';
    case 6014: // EXPIRED
      return 'license-expired';
    case 4012: // RESTRICTIONS_CANNOT_BE_MET
      return 'output-restricted';
    default:
      return code >= 1000 && code < 2000 ? 'network' : 'playback';
  }
}
