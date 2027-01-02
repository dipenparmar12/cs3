import React, { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFlash } from '../utils/useFlash';
import { useOnline } from '../utils/useOnline';
import { usePrivacy } from '../utils/usePrivacy';
import { Check, Download, EyeOff, ExternalLink } from 'lucide-react';
import { historyEventForTask } from '../utils/historyEvent';
import Hls, { type LevelDetails } from 'hls.js';
import { addNativeSubtitle, BESIDE_FILE } from './player/addNativeSubtitle';
import { isLiveStream, reconnects, rewindable, secondsBehind, type LiveWindow } from './player/liveState';
import { NativeEngineStage, trackLabel } from './player/NativeEngineStage';
import { useMpvOverlay } from './player/useMpvOverlay';
import { NEXT_AFTER_SECONDS, useSkipSegment } from './player/useSkipSegment';
import { useSourceUse } from './player/useSourceUse';
import { useSegmentMarks } from './player/useSegmentMarks';
import { SkipTimesPanel } from './player/SkipTimesPanel';
import { chapterAt, DEFAULT_SKIP_MODE, SEGMENT_NAMES, segmentAt, type SkipMode } from '../utils/mediaSegments';
import { PlaybackPrivacyOverlay } from './player/PlaybackPrivacyOverlay';
import { mediaSessionRecord } from './player/playbackPrivacy';
import { PlaybackStats } from './player/playbackStats';
import { PlaybackPreparation } from './player/playbackPreparation';
import { SeekController, type SeekMode, type SeekRequest } from './player/seekController';
import { shouldSkipStalledTorrent, startOfFilePercent } from './player/torrentStall';
import { reachedTheEnd } from './player/endOfFilm';
import { opensInOwnWindow } from './player/nativeWindow';
import { usePlaybackPrivacy } from './player/usePlaybackPrivacy';
import {
  Play, Pause, Volume2, VolumeX, Maximize, Minimize,
  ChevronLeft, ChevronRight, ChevronUp, ChevronDown,
  Loader2, Users, Gauge, Subtitles, CaptionsOff, AlertTriangle, RotateCcw, RotateCw,
  SkipBack, SkipForward, List, Undo2, Settings2, MonitorPlay, Radio,
  GripHorizontal, Maximize2, Minimize2, X,
  Search, Info, PictureInPicture2, BookmarkCheck, BookmarkPlus, RefreshCw, Trash2,
} from 'lucide-react';
import { Menu, type MenuItem } from './ui/Menu';
import { providerCoverage, type SourceExpansionProps } from './SourceExpansionMenu';
import { searchProgress } from '../utils/searchPause';
import type { Bookmark } from '../../electron/cs3/bookmarkStore';
import { playbackSourceKey } from '../../electron/cs3/bookmarkStore';
import type { SwarmReport, TorrentStreamStats } from '../types/torrent';
import type { Episode, ProviderDrm } from '../types/api';
import { AspectRatioMode, PLAYER_CONTROL_LAYOUT_KEY, PLAYER_OWN_WINDOW_KEY, type PlayerControlLayout } from '../types/player';
import type {
  ExternalPlaybackSnapshot,
  FloatingPlayerPayload,
  FloatingPlayerStateSnapshot,
} from '../types/player';
import {
  isPointerTap,
  isTextEntryTarget as isPlayerTextEntryTarget,
  minimizeTarget,
  resolveFloatingPresentation,
  shouldFloatWhileAway,
  shouldHandlePlayerKeydown,
  shouldYieldKeyToControl,
} from './player/miniPlayerModel';
import { miniStatus, settling } from './player/miniStatus';
import { useSettledPhase } from './player/useSettledPhase';
import { MiniPlayerStatus } from './player/MiniPlayerStatus';
import type { MpvSnapshot } from '../types/mpv';
import type { MeasuredMedia, TorrentResult } from '../types/torrent';
import type { DownloadTask } from '../types/download';
import { DownloadState } from '../types/download';
import {
  buildDownloadTask,
  downloadVariantKey,
  variantFromSource,
} from '../utils/downloadIdentity';
import { HoverMenu } from './player/HoverMenu';
import { controlLanguageLabel, languageLabels, languageSetLabel } from './player/controlLabels';
import {
  audioSwitchRoute,
  enableLiveTrack,
  liveTrackFor,
  liveTrackId,
  liveTrackLabel,
} from './player/audioTrackSwitch';
import { EpisodePanel } from './player/EpisodePanel';
import { Poster } from './Poster';
import { ChannelPanel } from './player/ChannelPanel';
import type { LiveChannel } from '../types/live';
import { SourcePanel } from './player/SourcePanel';
import { SourceResolveOverlay } from './player/SourceResolveOverlay';
import { SubtitlePanel } from './player/SubtitlePanel';
import { SubtitleOverlay } from './player/SubtitleOverlay';
import { PlayerDownloadPanel } from './player/PlayerDownloadPanel';
import { hasOwnSurface, type MediaChapter, type MismatchWarningAnswer, type PlaybackStreamResponse, type SourceCapabilityModel } from '../types/media';
import { attachClearKey, type ClearKeyAttachment } from '../utils/clearKeySession';
import { attachShaka, type ShakaAttachment } from '../utils/shakaSession';
import type { SeriesContext } from './player/seriesContext';
import type { PlaybackPreferences, StoredSource } from '../types/library';
import { isWorthTryingFirst, matchesRelease } from '../../electron/cs3/playedSource';
import type { ResumeTarget } from '../types/player';
import { savedPlaybackTarget, savedSourceName } from '../utils/savedPlayback';
import { playbacksOf, savesOfTitle } from '../utils/savedTitles';
import { judgeableDuration, looksLikeWrongMedia, wrongMediaBeforePlay, wrongMediaReason } from '../utils/mediaSanity';
import { verdictForProbeFailure, type SourceVerdict } from '../utils/sourceVerdict';
import { validateContent } from '../utils/contentValidation';
import { torrentResultToStoredSource } from '../../electron/cs3/libraryStore';
import { isPlaceholderOrigin } from '../utils/originName';
import { canonicalKey } from '../../electron/cs3/libraryStore';
import { UpNextCard } from './player/UpNextCard';
import { useTimelinePreview } from './player/useTimelinePreview';
import { useMiniFrame } from './player/useMiniFrame';
import { AudioBar } from './player/AudioBar';
import { listensOnly } from './player/audioPresentation';
import { isRadioAddress } from '../types/live';
import {
  useFloatingPlayer,
  type BackgroundPlayback,
  type FloatingMode,
} from './player/useFloatingPlayer';
import { PlayerCopyMenu } from './player/PlayerCopyMenu';
import { PlaybackErrorPanel } from './player/PlaybackErrorPanel';
import {
  EMPTY_BUDGET,
  classifyDashFailure,
  classifyHlsFailure,
  spend,
  type RecoveryBudget,
} from './player/playbackRecovery';
import { formatTimecode, formatTransferRate, resolveSourceSize } from '../utils/format';
import {
  DEFAULT_SUBTITLE_STYLE,
  subtitleCssVariables,
  subtitleMpvProperties,
  subtitleStyleFromPreferences,
  type SubtitleStyle,
} from '../utils/subtitleStyle';
import type { SubtitlePlacement } from '../utils/subtitlePlacement';
import { durationCloseness, subtitleFitsMedia } from '../utils/subtitleDuration';
import { durableAddress } from '../utils/durableAddress';
import { formatBufferingMetrics, formatBufferAhead, formatDeltaSeconds, loadTimeDisplayMode, rightHandSeconds, saveTimeDisplayMode, type TimeDisplayMode } from './player/timeDisplay';
import { adjacentSources, originOf, selectedProviderOf } from '../utils/sourceFilter';
import {
  bufferedEndAt,
  mpvBufferedRanges,
  normaliseRanges,
  rangeSegments,
  readTimeRanges,
  sameRanges,
  type TimeRange,
} from './player/bufferedRanges';
import { OSD_VISIBLE_MS, describeOsd, nextOsd, type OsdAction, type OsdState } from './player/playerOsd';
import {
  evaluateControlsVisibility,
  isRealPointerMove,
  shouldRevealControlsForKey,
  type PointerPosition,
} from './player/controlsVisibility';
import { useControlsHideDelays } from './player/useControlsHideDelays';
import { describeError } from '../utils/errors';
import { useIsDeveloper } from '../utils/ExperienceModeContext';
import { findResolutionVariants, findLanguageVariants } from '../utils/resolutionVariants';
import { describeQuality, formatResolutionLabel, pictureResolution, resolutionOf } from '../utils/sourceQuality';
import { measuredMedia } from './player/measuredMedia';
import { isWindowFullScreen, setWindowFullScreen, toggleWindowFullScreen, useWindowFullScreen } from '../utils/useWindowFullScreen';
import { recordedAudioChoice, wantedAudioLanguage as pickAudioLanguage } from '../utils/audioPreference';
import { Button } from './ui';
import { SourceVote } from './feedback/SourceVote';
import { startingAudio } from './player/startVolume';

interface VideoPlayerProps {
  /** The key for a stream that came from no source: a playlist opened from disk. */
  drm?: ProviderDrm;
  onPlaySaved?: (target: ResumeTarget) => void;
  streamUrl: string;
  mimeType: string;
  title: string;
  originalTitle?: string;
  episodeTitle?: string;
  providerProvenance?: {
    provider?: string;
    repositoryName?: string;
    extensionName?: string;
    indexerName?: string;
  };
  /** Present for torrent-backed streams; drives the buffer/peer readout. */
  infoHash?: string;
  subtitles: Array<{ name: string; url: string; detail?: string }>;
  onBack: () => void;
  /** Supplied when playing a series, enabling the episode panel and next/prev. */
  series?: SeriesContext;
  /** The list this channel was opened from: next, previous and the channel panel. */
  channels?: LiveChannel[];
  onSelectChannel?: (channel: LiveChannel) => void;
  /** Back to the channel before this one; absent when there was none. */
  onLastChannel?: () => void;
  /** Asked to play another episode; the host resolves a source and restarts. */
  onSelectEpisode?: (episode: Episode) => void;
  /**
   * Set while the host is resolving a source for a requested episode. Source
   * resolution can take half a minute once failover is involved, and a player
   * that shows nothing during it reads as broken.
   */
  switchingTo?: Episode | null;
  /** Reported when resolving the requested episode failed, so the viewer is not stranded. */
  switchError?: string | null;
  /**
   * Track choices to apply on this play (a saved playback). Outranks the
   * played-source record's, which is read when this is absent.
   */
  playbackPreferences?: PlaybackPreferences;
  /** Identity for recording watch progress, and where to resume from. */
  progress?: {
    mediaUrl: string;
    year?: number;
    posterUrl?: string;
    season?: number;
    episode?: number;
    /** Seconds to seek to on load, from a previous session. */
    resumeAt?: number;
    /** The page says this is a channel or a broadcast; the stream has the last word. */
    isLive?: boolean;
    /** How long the title should run; a much shorter stream is skipped as wrong media. */
    expectedDurationSeconds?: number;
  };
  /**
   * Live source-resolution state.
   *
   * Present when the host opened the player *before* a stream existed — the
   * instant-play path. The player then owns the wait: it shows discovery
   * progress, offers "play now" on partial results, and keeps the source list
   * available for switching once playback has started.
   */
  /** Identity for online subtitle search; without an IMDb id it is unavailable. */
  subtitleContext?: { imdbId?: string; season?: number; episode?: number };
  /** Downloads whatever is currently playing, without leaving the player. */
  onDownloadCurrent?: () => void;
  /**
   * Opens the full Downloads screen, leaving this player running behind it.
   *
   * The in-player panel is deliberately a summary — enough to see that a
   * download is progressing and to pause it — and everything else (the whole
   * queue, completed items, where files landed) lives on the Downloads screen.
   * Without a way through, the only route there was to close the player.
   */
  onOpenDownloads?: () => void;
  /**
   * Rendered but not shown, because the viewer has stepped out to another
   * screen.
   *
   * Not the same as unmounting. The `<video>` element *is* the playback: take it
   * out of the tree and the stream stops, the position is lost, and returning
   * means starting the whole discovery-and-buffer sequence again. Hiding keeps
   * all of it, at the cost of having to disarm anything global — see the
   * keyboard handler, which would otherwise let a stray space bar on the
   * Downloads screen pause a film the viewer cannot see.
   */
  hidden?: boolean;
  /**
   * Shrunk to a floating window, still playing, while the rest of the app is used.
   *
   * The same element in the same place in the tree as the full-screen player —
   * only its geometry changes. That is not an implementation detail: the
   * `<video>` *is* the playback, so anything that unmounts and remounts it to
   * change size would drop the buffer, lose the position, and re-negotiate the
   * swarm. Minimising has to be free, or nobody will use it twice.
   */
  mini?: boolean;
  /** The title's poster while there is no progress record to carry one. */
  posterUrl?: string;
  /** A station was asked for: it opens in the audio bar, before anything is read. */
  expectsSound?: boolean;
  /** Whether this player is the audio bar, which covers nothing of the app. */
  onListeningChange?: (listening: boolean) => void;
  /** Where the audio bar is drawn: under the screen, inside the content area. */
  barHost?: HTMLElement | null;
  /** Something else has the sound (a trailer): the audio bar pauses and stays paused. */
  silenced?: boolean;
  /** Shrinks the player without ending the session. */
  onMinimize?: () => void;
  /** Returns the mini player to full size. */
  onExpand?: () => void;
  /** Hides the in-app overlay while a Windows-level floating player owns playback. */
  onHideForFloating?: () => void;
  sourceSession?: SourceExpansionProps & {
    id?: string;
    phase: PlaybackPhase;
    sources: TorrentResult[];
    activeInfoHash?: string;
    searched: number;
    totalIndexers: number;
    lastIndexerName?: string;
    searchDone: boolean;
    /** True when the viewer stopped the search rather than it running out. */
    searchCancelled?: boolean;
    error?: string;
    attempts: Array<{ title: string; indexerName: string; error: string }>;
    /** Played / failed per source in this session — the source list's ✓ and ⚠. */
    sourceStates?: Record<string, { state: 'played' | 'failed'; reason?: string; verdict?: SourceVerdict }>;
    onPlayNow: () => void;
    onSelectSource: (source: TorrentResult) => void;
    /**
     * Abandons a source that started but will not play.
     *
     * Only the renderer can detect this: discovery already fails over when a
     * stream will not *start*, but one that starts fine and then cannot be
     * decoded looks like success from the main process.
     */
    onSourceUnplayable?: (reason: string, verdict?: SourceVerdict) => void;
    onRefresh: () => void;
    /** Invalidates and re-fetches sources for a single provider/indexer. */
    onRefreshOrigin?: (origin: string) => void;
    /** Removes a single provider/indexer's results from the list and cache. */
    onRemoveOrigin?: (origin: string) => void;
    /** The provider/indexer currently being refreshed, if any. */
    refreshingOrigin?: string;
    /** The release that played last time is the one being started. */
    restoring?: boolean;
    /** Rows whose links went stale; listed in the panel, never started as they are. */
    staleSources?: TorrentResult[];
    /**
     * True when the app widened by itself, because the providers this title
     * came from had nothing. Shown, not hidden: it is the reason the search is
     * taking three times as long, and an unexplained long wait reads as a hang.
     */
    widened?: boolean;
    /**
     * True while the session, having found nothing that plays where the title
     * came from, is looking everywhere else by itself. Standard mode only.
     */
    retryingElsewhere?: boolean;
    /** Sources this session has ruled out so far. */
    tried?: number;
    /**
     * Starts the whole attempt again: a new search, a new walk, a new widening.
     * Standard mode's "Try again" — `onRefresh` only refreshes the list, which
     * leaves a viewer who cannot pick a source where they were.
     */
    onRestart?: () => void;
    /** Stops waiting for the remaining providers, keeping what has arrived. */
    onCancelSearch?: () => void;
    onDownloadSource?: (source: TorrentResult) => void;
  };
  /**
   * Searches the app for this title, from inside the player.
   *
   * The viewer is already looking at the name of the thing they want more of —
   * another release, a different provider, the next season — and the only route
   * was to close the player, go to Search, and retype it. The title is right
   * there; this makes it a target.
   */
  onSearchTitle?: (query: string) => void;
  /** Opens this title's detail page, however playback was started. */
  onOpenDetail?: () => void;
  /** When provided, overrides the stored setting for showing aspect ratio control (default false) */
  showAspectRatioControl?: boolean;
  /** When provided, overrides the stored setting for showing playback speed control (default false) */
  showPlaybackSpeedControl?: boolean;
  /** When provided, overrides the stored setting for showing subtitles control (default true) */
  showSubtitlesControl?: boolean;
}

export type PlaybackPhase = 'searching' | 'starting' | 'playing' | 'error';

/** How often playback position is written. Frequent enough to be useful, rare
 *  enough not to write on every timeupdate tick (which fires ~4x/second). */
/** A broadcast that sends nothing for this long is opened again. */
const LIVE_STALL_MS = 20_000;
/** A broadcast with no picture after this long is slower than it plays; it would never catch up. */
const LIVE_START_MS = 15_000;
const PROGRESS_SAVE_INTERVAL_MS = 5_000;

/** "42%", "Paused", "Done" — what the download button says about this video. */
function currentDownloadLabel(task: DownloadTask): string {
  if (task.state === DownloadState.Completed) return 'Done';
  if (task.state === DownloadState.Paused) return 'Paused';
  if (task.state === DownloadState.Failed) return 'Failed';
  if (task.state === DownloadState.Downloading && task.totalBytes > 0) {
    return `${Math.min(100, Math.floor((task.bytesDownloaded / task.totalBytes) * 100))}%`;
  }
  return '…';
}
/** How long "Resumed at … · Start over" stays before getting out of the way. */
const RESUME_NOTICE_MS = 9_000;

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const SKIP_SECONDS = 10;
/** Shift+← / Shift+→: for landing on a line of dialogue, not skipping a scene. */
const FINE_SKIP_SECONDS = 3;

/**
 * Volume, as the one number three engines have to agree on.
 *
 * The player holds volume as a fraction of unity because that is what
 * `HTMLMediaElement.volume` takes. mpv and VLC both speak percentages, and both
 * of them — through their own windows, their own keyboard bindings and their
 * own on-screen sliders — can be pushed *above* unity: mpv's `volume-max`
 * defaults to 130, VLC reports up to 512 on its 0–256 scale.
 *
 * That is where the reported crash came from. A boosted level arrived on a
 * snapshot, was divided by 100 into something greater than 1, and was assigned
 * to `video.volume` — whose setter throws `IndexSizeError` for anything outside
 * [0,1]. Thrown from inside an effect, that unmounts the player: "past a
 * certain volume it crashes".
 *
 * Both engines are now capped at 100 at the source, so this is the second line
 * rather than the first. It stays because the element's contract is not
 * something to be defensive about only where we remembered.
 */
function clampVolume(volume: number): number {
  if (!Number.isFinite(volume)) return 1;
  return Math.max(0, Math.min(1, volume));
}

/** A 0–1 volume as the whole percentage mpv and VLC expect. */
function toEnginePercent(volume: number): number {
  return Math.round(clampVolume(volume) * 100);
}

/**
 * How long a locally-made audio change owns the value.
 *
 * Volume is bidirectional: we push it to the engine, the engine observes its own
 * property changing and pushes a snapshot back. That echo is harmless when it
 * agrees, and it is the "flaky slider" when it does not — dragging produces a
 * stream of values while snapshots for the *previous* ones are still arriving,
 * so the slider is repeatedly yanked back to where it was a moment ago. Long
 * enough to cover a round trip and a drag's inter-event gap; short enough that
 * turning the knob in mpv's own window still reaches us promptly.
 */
const AUDIO_ECHO_MS = 700;

/**
 * Points a conversion URL at a timestamp, replacing any it already carries.
 *
 * A live fragmented MP4 has no index, so seeking is a re-request with `?t=`. The
 * URL therefore already has one after any seek or audio-track switch, and naive
 * concatenation produces `…?t=5?t=90`, which parses as `t=5` — so the second seek
 * silently jumps back to where the first one went.
 */
function atTime(url: string, seconds: number): string {
  const [base] = url.split('?');
  const rounded = Math.max(0, Math.round(seconds * 100) / 100);
  return rounded > 0 ? `${base}?t=${rounded}` : base;
}

/**
 * Where a conversion begins: the position carried across a switch, else the
 * resume point — and, as on every other path, never inside the last ten
 * seconds, where resuming would only end the film.
 */
function conversionStart(carried: number | undefined, resumeAt: number | undefined, length: number | undefined): number {
  const at = carried ?? resumeAt ?? 0;
  if (!(at > 0)) return 0;
  return length && at >= length - 10 ? 0 : at;
}

/** Sentinel for HLS automatic level selection, which hls.js represents as -1. */
const AUTO_QUALITY = -1;

/** How long before the end the up-next card appears, and how long it counts down. */
const NO_CHAPTERS: MediaChapter[] = [];
const UP_NEXT_LEAD_SECONDS = 40;

/**
 * How far into an episode the next one's sources start being looked for.
 *
 * A fraction rather than a countdown, because episode lengths across the corpus
 * run from 22 minutes to feature length and a fixed lead that suits one is
 * either far too early or useless for the other.
 */
const NEXT_EPISODE_PRELOAD_RATIO = 0.7;

export interface AudioTrackInfo {
  id: string | number;
  label: string;
  language?: string;
  active: boolean;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  streamUrl, mimeType, title, originalTitle, episodeTitle, providerProvenance,
  infoHash, subtitles, drm, onBack, series, onSelectEpisode, channels, onSelectChannel, onLastChannel, switchingTo, switchError,
  progress, sourceSession, subtitleContext, onDownloadCurrent, onOpenDownloads, playbackPreferences, onPlaySaved,
  hidden = false, mini = false, onMinimize, onExpand, onHideForFloating, showAspectRatioControl,
  showPlaybackSpeedControl, showSubtitlesControl: showSubtitlesControlProp, onSearchTitle, onOpenDetail, posterUrl,
  expectsSound = false, onListeningChange, barHost, silenced = false,
}) => {
  /**
   * Whether the viewer has asked to see how the app is built.
   *
   * Everything this gates below is *true* and was written for whoever is
   * debugging a source — the transcode plan, the swarm's peer count, the codec
   * the demuxer refused. Over a film that is playing, all of it reads as the
   * app narrating its own internals, which is what makes a player feel
   * unfinished rather than powerful. None of it is deleted; it is one toggle
   * away in Settings.
   */
  const isDeveloper = useIsDeveloper();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const playerElement = useCallback(() => overlayRef.current ?? containerRef.current, []);
  const seekBarRef = useRef<HTMLDivElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);
  const shakaRef = useRef<ShakaAttachment | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  /** Every buffered span, absolute seconds — see `player/bufferedRanges.ts`. */
  const [bufferedRanges, setBufferedRangesState] = useState<TimeRange[]>([]);
  const setBufferedRanges = useCallback((next: TimeRange[]) => {
    setBufferedRangesState((current) => (sameRanges(current, next) ? current : next));
  }, []);
  const [timeMode, setTimeMode] = useState<TimeDisplayMode>(loadTimeDisplayMode);
  const toggleTimeMode = useCallback(() => {
    setTimeMode((prev) => {
      const next = prev === 'total' ? 'remaining' : 'total';
      saveTimeDisplayMode(next);
      return next;
    });
  }, []);
  const rightHand = rightHandSeconds(timeMode, currentTime, duration);
  const rightHandLabel = `${rightHand.negative ? '-' : ''}${formatTimecode(rightHand.seconds)}`;
  const shownRanges = normaliseRanges(bufferedRanges, duration);
  const bufferAhead = formatBufferAhead(bufferedEndAt(shownRanges, currentTime) ?? currentTime, currentTime);
  const [volume, setVolume] = useState(1);
  /** Current volume/mute, readable from effects that must not depend on them. */
  const audioSettings = useRef({ volume: 1, muted: false });

  /**
   * When this app last pushed an audio setting to an engine.
   *
   * The echo window described on {@link AUDIO_ECHO_MS}. Two writers own one
   * value — the control bar here and the engine's own window — and without a
   * rule for which wins, the loser's stale snapshot overwrites the winner's
   * fresh input mid-gesture. Whoever moved last wins, which is the only rule a
   * viewer can predict.
   */
  const audioEchoAt = useRef(0);
  const markAudioEcho = useCallback(() => {
    audioEchoAt.current = Date.now();
  }, []);
  /** True while a locally-made change is still settling in the engine. */
  const audioEchoActive = useCallback(() => Date.now() - audioEchoAt.current < AUDIO_ECHO_MS, []);

  /**
   * What the engine is already known to hold, in its own units.
   *
   * The other half of the two-writer problem, and the half the time window
   * cannot solve. Adopting a level the engine reported immediately re-derives a
   * push of that same level *back* to it — harmless when both are settled, and
   * a fight while the viewer is dragging mpv's own slider, because the value we
   * echo is by then several steps behind theirs and drags the knob backwards
   * under their cursor.
   *
   * Recording what came in, and declining to send it out again, is what makes
   * the two windows one control rather than two arguing about a number.
   */
  const engineAudio = useRef<{ volume: number; muted: boolean; speed: number } | null>(null);
  const adoptEngineAudio = useCallback((volume: number, muted: boolean, speed: number) => {
    engineAudio.current = { volume, muted, speed };
  }, []);
  const [isMuted, setIsMuted] = useState(false);
  const [speed, setSpeed] = useState(1);

  /**
   * How this player floats, and whether it keeps running out of sight.
   *
   * Held here rather than read at the point of use because both are needed on
   * every render — the control bar draws a different button per mode — and
   * because they arrive asynchronously: reading them inside the handler would
   * make the first press after launch behave as the default.
   */
  const [floatingMode, setFloatingMode] = useState<FloatingMode>('mini');
  const [backgroundPlayback, setBackgroundPlayback] = useState<BackgroundPlayback>('continue');
  const [floatWhenAway, setFloatWhenAway] = useState(true);
  const [audioExpanded, setAudioExpanded] = useState(false);
  const [wheelAction, setWheelAction] = useState<'volume' | 'seek'>('volume');
  const wheelActionRef = useRef<'volume' | 'seek'>('volume');
  wheelActionRef.current = wheelAction;

  /**
   * Fullscreen is the window's (see `useWindowFullScreen`), never the HTML API
   * on this container — the two stacked, and a player minimised while
   * HTML-fullscreen shrank to a mini window on a black screen.
   *
   * `fullscreenOwnedRef` records whether *this player* turned it on. Going mini,
   * hiding or closing gives back only what the player took: a viewer who was
   * already in F11 mode stays there, one who pressed the player's button gets
   * their windowed app back.
   */
  const [isFullscreen] = useWindowFullScreen();
  const [controlLayout, setControlLayout] = useState<PlayerControlLayout>('overlay');
  const dedicatedControls = controlLayout === 'dedicated';
  const fullscreenOwnedRef = useRef(false);
  const [aspect, setAspect] = useState<AspectRatioMode>(AspectRatioMode.Fit);
  const [showSpeedControl, setShowSpeedControl] = useState(showPlaybackSpeedControl ?? false);
  const [showAspectControl, setShowAspectControl] = useState(showAspectRatioControl ?? false);
  const [soundOnly, setSoundOnly] = useState(false);
  const [showSubtitlesControl, setShowSubtitlesControl] = useState(showSubtitlesControlProp ?? true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [hideDelays] = useControlsHideDelays();
  const [isHoveringControls, setIsHoveringControls] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);
  const [scrubbingTime, setScrubbingTime] = useState<number | null>(null);
  const [activeMenuCount, setActiveMenuCount] = useState(0);
  const onMenuOpenChange = useCallback((open: boolean) => {
    setActiveMenuCount((c) => Math.max(0, c + (open ? 1 : -1)));
  }, []);

  const isScrubbingRef = useRef(false);
  const scrubbingTimeRef = useRef<number | null>(null);
  const scrubMovedRef = useRef(false);
  const scrubStartXRef = useRef(0);
  const commitSeekRef = useRef<(req: SeekRequest) => void>(() => {});
  const seekControllerRef = useRef<SeekController | null>(null);
  if (seekControllerRef.current === null) {
    seekControllerRef.current = new SeekController({
      onDisplayPosition: (target) => setCurrentTime(target),
      onCommit: (req) => commitSeekRef.current(req),
    });
  }
  const currentPositionRef = useRef<number>(0);
  const durationRef = useRef<number>(0);

  /** What the playlist or manifest says; null while it has said nothing. */
  const [streamLive, setStreamLive] = useState<boolean | null>(null);
  const [liveWindow, setLiveWindow] = useState<LiveWindow | null>(null);
  const [pausedSeconds, setPausedSeconds] = useState(0);
  /** Counts the times the same stream was opened again. */
  const [restarts, setRestarts] = useState(0);
  const liveBreaks = useRef<number[]>([]);
  // Read by handlers registered once; written where `live` is worked out below.
  const liveRef = useRef(false);
  const rewindRef = useRef<LiveWindow | null>(null);
  const clickTimerRef = useRef<any>(null);

  const [error, setError] = useState<string | null>(null);
  /** A forced second attempt at this source is running; see `forceTranscodeRef`. */
  const [converting, setConverting] = useState(false);
  const [stats, setStats] = useState<TorrentStreamStats | null>(null);
  const [swarm, setSwarm] = useState<SwarmReport | null>(null);
  const [hasStartedPlayback, setHasStartedPlayback] = useState(false);
  const [skipMode, setSkipMode] = useState<SkipMode>(DEFAULT_SKIP_MODE);
  const [isWaitingForBuffer, setIsWaitingForBuffer] = useState(false);
  const [isMpvBuffering, setIsMpvBuffering] = useState(false);
  const [activeSubtitle, setActiveSubtitle] = useState<string | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [sourcePanelOpen, setSourcePanelOpen] = useState(false);
  /** A possible-mismatch warning for the stream playing now (see the sanity check). */
  const [mismatchWarning, setMismatchWarning] = useState<string | null>(null);
  useEffect(() => setMismatchWarning(null), [streamUrl]);
  /** What the viewer did with that warning, for this stream's telemetry report. */
  const warningAnswerRef = useRef<MismatchWarningAnswer | undefined>(undefined);
  useEffect(() => {
    if (mismatchWarning) warningAnswerRef.current ??= 'unanswered';
  }, [mismatchWarning]);
  const [subtitlePanelOpen, setSubtitlePanelOpen] = useState(false);
  const [downloadPanelOpen, setDownloadPanelOpen] = useState(false);
  const [skipTimesOpen, setSkipTimesOpen] = useState(false);

  const openSidePanel = useCallback(
    (target: 'episodes' | 'sources' | 'subtitles' | 'downloads' | 'skip-times', toggle = false) => {
      setPanelOpen((prev) => (target === 'episodes' ? (toggle ? !prev : true) : false));
      setSourcePanelOpen((prev) => (target === 'sources' ? (toggle ? !prev : true) : false));
      setSubtitlePanelOpen((prev) => (target === 'subtitles' ? (toggle ? !prev : true) : false));
      setDownloadPanelOpen((prev) => (target === 'downloads' ? (toggle ? !prev : true) : false));
      setSkipTimesOpen(target === 'skip-times');
    },
    []
  );

  // Entering mini player closes any open side panel automatically.
  useEffect(() => {
    if (!mini) return;
    setPanelOpen(false);
    setSourcePanelOpen(false);
    setSubtitlePanelOpen(false);
    setDownloadPanelOpen(false);
    setSkipTimesOpen(false);
  }, [mini]);

  // `s` and `o` in mpv's own window ask for the subtitle search and the sources, which live here.
  useEffect(
    () =>
      window.cloudstream?.onMpvAction?.((action) => {
        if (action === 'subtitles') openSidePanel('subtitles');
        if (action === 'sources') openSidePanel('sources');
      }),
    [openSidePanel]
  );
  const [downloadQueue, setDownloadQueue] = useState<DownloadTask[]>([]);

  /** What was read from each source while it played: that is its quality from then on. */
  const [measuredBy, setMeasuredBy] = useState<Record<string, MeasuredMedia>>({});
  const sessionSources = useMemo(
    () => (sourceSession?.sources ?? []).map((source) =>
      measuredBy[source.infoHash] ? { ...source, measured: measuredBy[source.infoHash] } : source),
    [sourceSession?.sources, measuredBy]
  );
  const activeSource = useMemo(() => {
    if (!sourceSession) return null;
    return (
      sessionSources.find((s) => s.infoHash === sourceSession.activeInfoHash) ??
      sessionSources[0] ??
      null
    );
  }, [sourceSession, sessionSources]);

  const failedSourceHashes = useMemo(
    () =>
      new Set(
        Object.entries(sourceSession?.sourceStates ?? {})
          .filter(([, outcome]) => outcome.state === 'failed')
          .map(([hash]) => hash)
      ),
    [sourceSession?.sourceStates]
  );
  const resolutionVariants = useMemo(
    () => findResolutionVariants(activeSource, sessionSources, failedSourceHashes),
    [activeSource, sessionSources, failedSourceHashes]
  );
  const languageVariants = useMemo(
    () => findLanguageVariants(activeSource, sessionSources, failedSourceHashes),
    [activeSource, sessionSources, failedSourceHashes]
  );
  const currentResolution = useMemo(
    () => (activeSource ? resolutionOf(activeSource) : 0),
    [activeSource]
  );

  const effectiveInfoHash = useMemo(() => {
    if (sourceSession) {
      return activeSource?.infoHash ?? sourceSession.activeInfoHash ?? undefined;
    }
    return infoHash;
  }, [sourceSession, activeSource?.infoHash, infoHash]);

  /**
   * A serialised identity for the active source, and the reason it exists.
   *
   * `sourceSession` is rebuilt from a `playback:update` snapshot, and every
   * field under it — including `directHeaders` and `drm` — is a *new object*
   * each time one arrives, because it crossed an IPC boundary. Snapshots are
   * not rare: discovery pushes one per settled source and `recordBufferStall`
   * pushes one on every buffer underrun.
   *
   * So an effect that depends on `activeSource.directHeaders` re-runs while
   * nothing about the source has changed. For the preparation effect below
   * that means tearing the stream down and re-preparing it mid-playback, which
   * turns one stall into the next one. Identity has to come from the *values*.
   */
  const activeSourceKey = useMemo(() => {
    if (!activeSource) return '';
    return JSON.stringify([
      activeSource.infoHash ?? null,
      activeSource.directUrl ?? activeSource.magnet ?? activeSource.torrentUrl ?? null,
      activeSource.isDash ?? null,
      activeSource.drm ?? null,
      activeSource.directHeaders ?? null,
      activeSource.audioTracks ?? null,
    ]);
  }, [activeSource]);

  /**
   * The fields `media:prepare` takes from the source, held stable.
   *
   * Recomputed only when {@link activeSourceKey} changes, so this object can be
   * an effect dependency where `activeSource` itself cannot.
   */
  const sourceConfig = useMemo(
    () => ({
      headers: activeSource?.directHeaders,
      isDash: activeSource?.isDash,
      drm: activeSource?.drm ?? drm,
      hasExternalAudio: Boolean(activeSource?.audioTracks?.length),
    }),
    // Deliberately keyed on the serialised identity rather than the object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [activeSourceKey, drm]
  );

  const [resolvedProvenance, setResolvedProvenance] = useState<{
    provider?: string;
    repositoryName?: string;
    extensionName?: string;
  } | null>(null);

  /*
   * The source's own provider first: discovery may have widened past the page
   * the title was opened from, and the header should name what actually plays.
   * A screen label ("Library") passed as a provider is never shown.
   */
  const effectiveProvider =
    activeSource?.providerName ||
    activeSource?.indexerName ||
    (isPlaceholderOrigin(providerProvenance?.provider) ? undefined : providerProvenance?.provider);

  /*
   * The provider the viewer can rate: an extension's or a built-in source's,
   * named by the source itself. A torrent indexer is not ranked by the thumbs,
   * so it gets none.
   */
  const ratedProvider =
    activeSource?.providerName ||
    (!activeSource && !isPlaceholderOrigin(providerProvenance?.provider) ? providerProvenance?.provider : undefined);
  /** The title, for "one vote per provider and title": IMDb id, else its page. */
  const ratedWork = subtitleContext?.imdbId || progress?.mediaUrl || title;
  const tellWrongMedia = useSourceUse({
    provider: ratedProvider,
    work: ratedWork,
    streamUrl,
    playing: isPlaying && hasStartedPlayback,
    content: series ? 'series' : 'movie',
  });

  useEffect(() => {
    let active = true;
    const cs = window.cloudstream;
    if (!effectiveProvider || !cs?.getProviderProvenance) return;
    void (async () => {
      const res = await cs.getProviderProvenance(effectiveProvider);
      if (active && res?.ok && res.provenance) {
        setResolvedProvenance(res.provenance);
      }
    })();
    return () => {
      active = false;
    };
  }, [effectiveProvider]);

  useEffect(() => {
    let active = true;
    const loadPlayerControlsSettings = async () => {
      if (!window.cloudstream) return;
      try {
        const [
          speedEnabled,
          resizeEnabled,
          customSpeed,
          customAspect,
          savedAspect,
          savedSpeed,
          subsEnabled,
          customSubs,
          savedControlLayout,
          savedBufferedTime,
          savedDownloadBtn,
          savedQuickSourceSwitch,
        ] = await Promise.all([
          window.cloudstream.getSetting('playback_speed_enabled_key', 'false'),
          window.cloudstream.getSetting('player_resize_enabled_key', 'false'),
          window.cloudstream.getSetting('player_show_playback_speed', 'false'),
          window.cloudstream.getSetting('player_show_aspect_ratio', 'false'),
          window.cloudstream.getSetting('default_aspect_ratio', ''),
          window.cloudstream.getSetting('default_playback_speed', ''),
          window.cloudstream.getSetting('player_subtitles_enabled_key', 'true'),
          window.cloudstream.getSetting('player_show_subtitles', 'true'),
          window.cloudstream.getSetting(PLAYER_CONTROL_LAYOUT_KEY, 'overlay'),
          window.cloudstream.getSetting('player_show_buffered_time', 'false'),
          window.cloudstream.getSetting('player_show_download_btn', 'true'),
          window.cloudstream.getSetting('player_show_quick_source_switch', 'true'),
        ]);
        if (active) {
          setControlLayout(savedControlLayout === 'dedicated' ? 'dedicated' : 'overlay');
          setShowBufferedTime(savedBufferedTime === 'true');
          setShowDownloadButton(savedDownloadBtn !== 'false');
          setShowQuickSourceSwitch(savedQuickSourceSwitch !== 'false');
          if (showPlaybackSpeedControl === undefined) {
            setShowSpeedControl(speedEnabled === 'true' || customSpeed === 'true');
          }
          if (showAspectRatioControl === undefined) {
            setShowAspectControl(resizeEnabled === 'true' || customAspect === 'true');
          }
          if (showSubtitlesControlProp === undefined) {
            const isAllowed = (val: unknown) => {
              if (val === undefined || val === null) return true;
              if (typeof val === 'boolean') return val;
              if (typeof val === 'string') {
                const lower = val.trim().toLowerCase();
                return lower !== 'false' && lower !== '0' && lower !== 'off';
              }
              return true;
            };
            setShowSubtitlesControl(isAllowed(subsEnabled) && isAllowed(customSubs));
          }
          if (savedAspect && Object.values(AspectRatioMode).includes(savedAspect as AspectRatioMode)) {
            setAspect(savedAspect as AspectRatioMode);
          }
          if (savedSpeed && !isNaN(Number(savedSpeed)) && Number(savedSpeed) > 0) {
            setSpeed(Number(savedSpeed));
          }
        }
      } catch {
        // Defaults to false
      }
    };
    void loadPlayerControlsSettings();
    return () => {
      active = false;
    };
  }, [showPlaybackSpeedControl, showAspectRatioControl, showSubtitlesControlProp]);

  useEffect(() => {
    let active = true;
    window.cloudstream?.getDownloadQueue?.(true).then((tasks) => {
      if (active && tasks) setDownloadQueue(tasks);
    });

    const unsub = window.cloudstream?.onDownloadProgress?.((tasks) => {
      if (active && tasks) setDownloadQueue(tasks);
    });

    return () => {
      active = false;
      if (unsub) unsub();
    };
  }, []);

  /** The task for the variant on screen, if the queue holds one. */
  const currentVariantKey = useMemo(() => {
    if (!activeSource) return '';
    return downloadVariantKey(
      variantFromSource(activeSource, {
        mediaUrl: progress?.mediaUrl,
        season: subtitleContext?.season,
        episode: subtitleContext?.episode,
      })
    );
    // Keyed on the serialised source identity, not the object — see
    // `activeSourceKey`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSourceKey, progress?.mediaUrl, subtitleContext?.season, subtitleContext?.episode]);

  /**
   * The download for *this* source, not for anything sharing its title.
   *
   * The version this replaced matched on a title prefix, a shared `mediaUrl` or
   * a substring of the task id, so every release of one film resolved to the
   * first entry in the queue. That is what made the Download button report
   * `Already downloading` for a 1080p release while the 2160p one was running,
   * and what made the progress badge show the wrong transfer's percentage.
   */
  const currentDownload = useMemo(() => {
    if (currentVariantKey) {
      const exact = downloadQueue.find((t) => t.variantKey === currentVariantKey);
      if (exact) return exact;
    }
    /**
     * Nothing has been resolved yet — no source list, so no variant. Falling
     * back to the stream's own address is safe in a way the title never was:
     * it identifies one file rather than every release of one film.
     */
    if (!streamUrl) return undefined;
    return downloadQueue.find((t) => t.link?.url === streamUrl);
  }, [downloadQueue, currentVariantKey, streamUrl]);

  /**
   * Lightweight acknowledgement for actions taken during playback.
   *
   * The reported problem: pressing Download started a background transfer with
   * nothing on screen to say so, and people pressed it again — and again —
   * because silence is indistinguishable from a dead button. The fix is not a
   * dialog: a modal over a playing film to confirm a background download is a
   * worse interruption than the silence it replaces. A toast says it happened
   * and gets out of the way.
   */
  const [toasts, setToasts] = useState<Array<{ id: number; text: string; tone: 'info' | 'good' | 'bad' }>>(
    []
  );
  const toastId = useRef(0);

  const notify = useCallback((text: string, tone: 'info' | 'good' | 'bad' = 'info') => {
    const id = ++toastId.current;
    setToasts((current) => [...current.slice(-2), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 4000);
  }, []);

  /**
   * Feedback for what the viewer just did with a key — one indicator, updated
   * in place, never a queue. See `player/playerOsd.ts`.
   */
  const [osd, setOsd] = useState<OsdState | null>(null);
  const osdTimer = useRef<number | null>(null);
  const showOsd = useCallback((action: OsdAction) => {
    if (action.kind === 'seek' && liveRef.current) {
      // "1:15 / 1:40" is nothing a viewer of a broadcast can use.
      if (!rewindRef.current) return;
      action = { kind: 'text', text: `${action.delta < 0 ? 'Back' : 'Forward'} ${Math.abs(action.delta)} s` };
    }
    setOsd((current) => nextOsd(current, action));
    if (osdTimer.current !== null) window.clearTimeout(osdTimer.current);
    osdTimer.current = window.setTimeout(() => {
      osdTimer.current = null;
      setOsd(null);
    }, OSD_VISIBLE_MS);
  }, []);
  useEffect(
    () => () => {
      if (osdTimer.current !== null) window.clearTimeout(osdTimer.current);
    },
    []
  );

  /**
   * Download state changes, announced once each.
   *
   * Driven off the queue rather than off the click, so a transfer that fails
   * twenty minutes later still says so — and so a state reached without the
   * viewer touching anything (a source expiring, a retry succeeding) is reported
   * the same way. The previous state is held in a ref because this must fire on
   * the *transition*, not on every poll that repeats the same value.
   */
  const lastDownloadState = useRef<string | null>(null);
  useEffect(() => {
    const state = currentDownload?.state ?? null;
    const previous = lastDownloadState.current;
    lastDownloadState.current = state;
    if (!state || previous === null || previous === state) return;

    if (state === DownloadState.Completed) notify('Download completed', 'good');
    else if (state === DownloadState.Failed) notify('Download failed', 'bad');
    else if (state === DownloadState.Paused) notify('Download paused');
    else if (state === DownloadState.Downloading && previous === DownloadState.Paused) {
      notify('Download resumed');
    } else if (state === DownloadState.RefreshingSource) {
      notify('Link expired — finding the source again');
    }
  }, [currentDownload?.state, notify]);

  /**
   * The external player currently holding this stream, and how far we can reach it.
   *
   * `null` while playback is ours. Set on a handoff, cleared when the viewer
   * closes that player — a window that is gone while our timeline still runs is
   * the same lie as a seek bar that does nothing, in the other direction.
   */
  const [externalControl, setExternalControl] = useState<{
    playerId: string;
    playerName: string;
    capability: 'full' | 'none';
  } | null>(null);
  const [externalSnapshot, setExternalSnapshot] = useState<ExternalPlaybackSnapshot | null>(null);

  const externalPlayerId = externalControl?.playerId;
  const externalCapability = externalControl?.capability;
  useEffect(() => {
    if (!externalPlayerId) return;
    const dispose = window.cloudstream?.onExternalUpdate((snapshot) => {
      setExternalSnapshot(snapshot);
      // A capability that downgrades mid-session is reported, not hidden: VLC
      // without its HTTP module plays perfectly and answers nothing.
      if (snapshot.capability !== externalCapability) {
        setExternalControl((current) =>
          current ? { ...current, capability: snapshot.capability } : current
        );
      }
      if (snapshot.state === 'closed' || snapshot.state === 'ended') {
        setExternalControl(null);
        setExternalSnapshot(null);
      }
    });
    return dispose;
  }, [externalPlayerId, externalCapability]);

  /**
   * Mirrors the external player's position into the app's own timeline.
   *
   * The requirement is that "50% there" reads as "50% here". Feeding the same
   * state the `<video>` path writes means watch progress, the resume point and
   * the up-next card all keep working without knowing which engine is playing.
   */
  useEffect(() => {
    if (!externalSnapshot || externalControl?.capability !== 'full') return;
    if (externalSnapshot.positionSeconds >= 0) setCurrentTime(externalSnapshot.positionSeconds);
    if (externalSnapshot.durationSeconds > 0) setDuration(externalSnapshot.durationSeconds);
    if (externalSnapshot.positionSeconds > 0 || externalSnapshot.state === 'playing') {
      setHasStartedPlayback(true);
    }
    const playing = !externalSnapshot.paused && (externalSnapshot.state === 'playing' || externalSnapshot.state === 'loading');
    setIsPlaying(playing);
    /**
     * Audio only when the viewer is not currently setting it here.
     *
     * VLC is polled, so a snapshot in flight describes the volume from before
     * the drag that is still happening. Applying it moves the slider backwards
     * under the cursor.
     */
    if (!audioEchoActive()) {
      const reported =
        typeof externalSnapshot.volume === 'number' && Number.isFinite(externalSnapshot.volume)
          ? Math.round(clampVolume(externalSnapshot.volume / 100) * 100)
          : null;
      const reportedMute =
        typeof externalSnapshot.muted === 'boolean'
          ? externalSnapshot.muted
          : audioSettings.current.muted;

      if (reported !== null) setVolume(reported / 100);
      setIsMuted(reportedMute);
      // Remembered so the state change this causes does not turn straight back
      // into a command aimed at the player that just reported it.
      adoptEngineAudio(reported ?? toEnginePercent(volume), reportedMute, speed);
    }
  }, [
    externalSnapshot,
    externalControl?.capability,
    audioEchoActive,
    adoptEngineAudio,
    volume,
    speed,
  ]);

  /**
   * Saves the source that actually delivered this stream.
   *
   * The threshold is the whole point. A source is recorded as working only
   * after playback has genuinely run for a few seconds — not when it was
   * selected, and not when a URL was merely attached. A release that opens and
   * dies on the second GOP looks identical to a good one at attach time, and
   * saving it would send the viewer straight back to a stream that already
   * failed them. Ten seconds is past every failure mode that presents as
   * "it started and then stopped".
   *
   * Recorded once per stream. The effect re-runs on every timeupdate, so the
   * ref is what stops this becoming an IPC call four times a second.
   */
  /**
   * What History keeps about the source that played.
   *
   * It used to keep the provider's *display* name and the film's title as the
   * "source name" — so a row reopened from History could not say which
   * extension or repository served it, nor which of a provider's eight
   * releases was the one watched. The release, its resolution and languages,
   * and the full origin chain are all known here; History is where they are
   * needed later.
   */
  const historySourceInfo = () => ({
    providerName:
      providerProvenance?.provider || activeSource?.indexerName || providerProvenance?.indexerName,
    extension: providerProvenance?.extensionName,
    repository: providerProvenance?.repositoryName,
    indexerName: activeSource?.indexerName ?? providerProvenance?.indexerName,
    sourceName: activeSource?.title || title,
    resolution: currentResolution || undefined,
    quality: activeSource?.parsed?.source && activeSource.parsed.source !== 'Unknown' ? String(activeSource.parsed.source) : undefined,
    languages: activeSource?.parsed?.languages?.length ? activeSource.parsed.languages : undefined,
    sizeBytes: (activeSource && resolveSourceSize(activeSource)) || undefined,
    directUrl: streamUrl.startsWith('http') ? streamUrl : undefined,
  });

  const recordedSourceFor = useRef<string | null>(null);
  /** Where this stream started playing; ten seconds *from here* is "it played". */
  const playedFromRef = useRef<{ url: string; at: number } | null>(null);
  /** The stream History already has. */
  const historyFor = useRef<string | null>(null);
  useEffect(() => {
    if (!streamUrl || recordedSourceFor.current === streamUrl || !hasStartedPlayback) return;
    /*
     * Ten seconds of this stream, not a position of ten seconds: resumed at
     * 2:48, the old test passed on the first frame, and a source that failed a
     * moment later was remembered as the one that played.
     */
    if (playedFromRef.current?.url !== streamUrl) {
      playedFromRef.current = { url: streamUrl, at: currentTime };
      return;
    }
    if (currentTime !== playedFromRef.current.at && historyFor.current !== streamUrl) {
      // Once per stream, on whichever engine is showing it.
      historyFor.current = streamUrl;
      window.cloudstream?.recordHistoryEvent?.({
        title,
        parentTitle: series?.title || title,
        originalTitle,
        year: progress?.year || series?.year,
        type: live ? 'Live' : progress?.season !== undefined || series ? 'series' : 'movie',
        posterUrl: progress?.posterUrl || series?.posterUrl,
        mediaUrl: durableAddress(progress?.mediaUrl, series?.currentEpisodeUrl, series?.pageUrl, streamUrl),
        parentMediaUrl: series?.pageUrl || progress?.mediaUrl || series?.currentEpisodeUrl,
        episodeTitle,
        season: progress?.season,
        episode: progress?.episode,
        action: 'playback_started',
        status: 'Played',
        durationSeconds: (!live && durationRef.current) || undefined,
        source: historySourceInfo(),
      });
    }
    if (currentTime - playedFromRef.current.at < 10) return;
    if (!activeSource || !progress?.mediaUrl) return;

    recordedSourceFor.current = streamUrl;
    void window.cloudstream?.recordPlayedSource({
      sessionId: sourceSession?.id,
      title,
      year: progress.year,
      mediaUrl: progress.mediaUrl,
      episodeTitle,
      season: progress.season,
      episode: progress.episode,
      source: activeSource,
      measured: activeSource.measured,
      positionSeconds: currentTime,
      durationSeconds: duration || undefined,
      // Where it came from, kept with the record: a resume shows the same
      // provider, extension and repository the viewer saw, not "Library".
      provenance: providerProvenance
        ? {
            provider: providerProvenance.provider ?? providerProvenance.indexerName,
            extensionName: providerProvenance.extensionName,
            repositoryName: providerProvenance.repositoryName,
          }
        : undefined,
      originalTitle,
      posterUrl: progress.posterUrl,
      imdbId: subtitleContext?.imdbId,
      preferences: currentTrackChoices.current ?? undefined,
    });
  }, [
    streamUrl,
    sourceSession?.id,
    hasStartedPlayback,
    currentTime,
    activeSource,
    progress,
    title,
    episodeTitle,
    duration,
    providerProvenance,
    originalTitle,
    subtitleContext?.imdbId,
  ]);

  // Adaptive playback health reporting: sends periodic buffer ahead measurements
  // so main can step background priority down once playback is genuinely stable,
  // and escalates priority immediately on mid-playback stalls.
  const bufferAheadSecondsRef = useRef(0);
  bufferAheadSecondsRef.current = Math.max(
    0,
    (bufferedEndAt(shownRanges, currentTime) ?? currentTime) - currentTime
  );
  useEffect(() => {
    const sessionId = sourceSession?.id;
    if (!sessionId || !hasStartedPlayback || !isPlaying) return;
    const report = () => {
      void window.cloudstream?.recordBufferHeartbeat?.(sessionId, bufferAheadSecondsRef.current);
    };
    const timer = window.setInterval(report, 10_000);
    return () => window.clearInterval(timer);
  }, [sourceSession?.id, hasStartedPlayback, isPlaying, streamUrl]);

  const prevStallingRef = useRef(false);
  useEffect(() => {
    const stalling = hasStartedPlayback && (isWaitingForBuffer || isMpvBuffering);
    const sessionId = sourceSession?.id;
    if (stalling && !prevStallingRef.current && sessionId) {
      void window.cloudstream?.recordBufferStall?.(sessionId);
    }
    prevStallingRef.current = stalling;
  }, [sourceSession?.id, hasStartedPlayback, isWaitingForBuffer, isMpvBuffering]);

  /**
   * Keeps this exact playback: the page, the episode, the place, the source
   * and the tracks — the bookmark beside the title. It lands in Library ›
   * Saved pages with a Resume button that plays it back exactly, re-finding
   * the same release when its link has expired.
   *
   * Toggles save / unsave when the playing title & source match the stored
   * bookmark. If a different source or title is playing, clicking saves/updates it.
   */
  const [savedBookmark, setSavedBookmark] = useState<Bookmark | null>(null);

  // Check saved state whenever title, mediaUrl, season or episode changes
  useEffect(() => {
    let cancelled = false;
    const pageUrl = progress?.mediaUrl;
    if (!pageUrl || !window.cloudstream?.getBookmark) {
      setSavedBookmark(null);
      return;
    }
    void window.cloudstream.getBookmark(pageUrl).then((res) => {
      if (cancelled) return;
      setSavedBookmark(res?.bookmark ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [title, progress?.mediaUrl, progress?.season, progress?.episode]);

  const savedPlaybacks = useMemo(
    () =>
      savedBookmark
        ? playbacksOf(savedBookmark)
        : [],
    [savedBookmark],
  );

  /** The same title saved from other pages, whichever provider they belong to. */
  const [otherSaves, setOtherSaves] = useState<Bookmark[]>([]);
  useEffect(() => {
    let cancelled = false;
    setOtherSaves([]);
    const mediaUrl = progress?.mediaUrl;
    if (!mediaUrl) return;
    void window.cloudstream?.listBookmarks?.().then((res) => {
      if (cancelled) return;
      const playing = {
        mediaUrl,
        title,
        originalTitle,
        year: progress?.year,
        type: progress?.season !== undefined ? 'TvSeries' : 'Movie',
        origin: { imdbId: subtitleContext?.imdbId },
      };
      setOtherSaves(savesOfTitle(playing, res?.bookmarks ?? []));
    });
    return () => {
      cancelled = true;
    };
  }, [title, originalTitle, progress?.mediaUrl, progress?.year, progress?.season, subtitleContext?.imdbId]);

  const currentPlaybackKey = useMemo(() => {
    if (!activeSource) return null;
    const stored = torrentResultToStoredSource(activeSource);
    return playbackSourceKey({
      season: progress?.season,
      episode: progress?.episode,
      source: stored,
      savedAt: 0,
    });
  }, [activeSource, progress?.season, progress?.episode]);

  const isCurrentSourceSaved = Boolean(
    currentPlaybackKey && savedPlaybacks.some((entry) => playbackSourceKey(entry) === currentPlaybackKey),
  );

  const saveCurrentPlayback = useCallback(
    async (mode: 'add' | 'replace' = 'add') => {
      const pageUrl = progress?.mediaUrl;
      if (!pageUrl || !window.cloudstream?.saveBookmark) return;
      const response = await window.cloudstream.saveBookmark(
        {
          mediaUrl: pageUrl,
          title,
          originalTitle,
          year: progress?.year,
          type: progress?.season !== undefined ? 'TvSeries' : 'Movie',
          posterUrl: progress?.posterUrl,
          origin: {
            provider: providerProvenance?.provider ?? activeSource?.indexerName,
            extensionName: providerProvenance?.extensionName,
            repositoryName: providerProvenance?.repositoryName,
            imdbId: subtitleContext?.imdbId,
          },
          playback: {
            season: progress?.season,
            episode: progress?.episode,
            episodeTitle,
            positionSeconds: Math.floor(currentTime),
            durationSeconds: duration || undefined,
            source: activeSource ? torrentResultToStoredSource(activeSource) : undefined,
            preferences: currentTrackChoices.current ?? undefined,
            savedAt: Date.now(),
          },
        },
        { mode },
      );
      if (response?.ok) {
        setSavedBookmark(response.bookmark ?? null);
        if (!savedBookmark) {
          notify('Playback saved — Library › Bookmarks', 'good');
        } else if (isCurrentSourceSaved) {
          notify('Updated saved position & tracks', 'good');
        } else if (mode === 'replace') {
          notify('Replaced saved source with this one', 'good');
        } else {
          notify('Saved as another source — earlier saves kept', 'good');
        }
      } else {
        notify(response?.error ?? 'Could not save this playback', 'bad');
      }
    },
    [
      progress,
      title,
      originalTitle,
      providerProvenance,
      activeSource,
      subtitleContext?.imdbId,
      episodeTitle,
      currentTime,
      duration,
      notify,
      savedBookmark,
      isCurrentSourceSaved,
    ],
  );

  const removeCurrentSavedSource = useCallback(async () => {
    const pageUrl = progress?.mediaUrl;
    if (!pageUrl || !window.cloudstream) return;
    if (savedPlaybacks.length <= 1 || !currentPlaybackKey || !window.cloudstream.removeBookmarkPlayback) {
      const res = await window.cloudstream.removeBookmark?.(pageUrl);
      if (res?.ok || res?.removed) {
        setSavedBookmark(null);
        notify('Removed from Bookmarks', 'good');
      } else {
        notify('Could not remove saved playback', 'bad');
      }
      return;
    }
    const res = await window.cloudstream.removeBookmarkPlayback(pageUrl, currentPlaybackKey);
    if (res?.ok) {
      setSavedBookmark(res.bookmark ?? null);
      notify('Removed this saved source — other saved sources kept', 'good');
    } else {
      notify('Could not remove saved source', 'bad');
    }
  }, [progress?.mediaUrl, savedPlaybacks.length, currentPlaybackKey, notify]);

  const removeAllSavedSources = useCallback(async () => {
    const pageUrl = progress?.mediaUrl;
    if (!pageUrl || !window.cloudstream?.removeBookmark) return;
    const res = await window.cloudstream.removeBookmark(pageUrl);
    if (res?.ok || res?.removed) {
      setSavedBookmark(null);
      notify('Removed from Bookmarks', 'good');
    } else {
      notify('Could not remove bookmark', 'bad');
    }
  }, [progress?.mediaUrl, notify]);

  const removeSavedSource = useCallback(
    async (page: Bookmark, playbackKey: string | null) => {
      if (!window.cloudstream) return;
      const onThisPage = page.mediaUrl === progress?.mediaUrl;
      const pageCount = playbacksOf(page).length;
      if (pageCount <= 1 || !playbackKey || !window.cloudstream.removeBookmarkPlayback) {
        const res = await window.cloudstream.removeBookmark?.(page.mediaUrl);
        if (res?.ok || res?.removed) {
          if (onThisPage) setSavedBookmark(null);
          else setOtherSaves((prev) => prev.filter((item) => item.mediaUrl !== page.mediaUrl));
          notify('Removed saved source', 'good');
        } else {
          notify('Could not remove saved source', 'bad');
        }
        return;
      }
      const res = await window.cloudstream.removeBookmarkPlayback(page.mediaUrl, playbackKey);
      if (res?.ok) {
        if (onThisPage) {
          setSavedBookmark(res.bookmark ?? null);
        } else {
          setOtherSaves((prev) =>
            res.bookmark
              ? prev.map((item) => (item.mediaUrl === page.mediaUrl ? res.bookmark! : item))
              : prev.filter((item) => item.mediaUrl !== page.mediaUrl)
          );
        }
        notify('Removed saved source', 'good');
      } else {
        notify('Could not remove saved source', 'bad');
      }
    },
    [progress?.mediaUrl, notify]
  );

  /**
   * A source that plays a clip instead of the title — an advert, an "update
   * your app" notice — is skipped like any source that will not play, with the
   * reason on its row. Judged once per stream, after it has reported a
   * duration, so it never delays a working source (`mediaSanity.ts`).
   */
  const sanityCheckedFor = useRef<string | null>(null);
  /** Read by the prepare effect, which runs per stream and must not re-run per progress tick. */
  const expectedSecondsRef = useRef<number | undefined>(undefined);
  expectedSecondsRef.current = progress?.expectedDurationSeconds;
  /** The stream the element was last given, and the stream whose metadata it has loaded. */
  const attachedForRef = useRef<string | null>(null);
  const [metadataFor, setMetadataFor] = useState<string | null>(null);
  useEffect(() => {
    // After this stream has really started: until then `duration` can still be
    // the previous stream's.
    if (!streamUrl || !hasStartedPlayback || sanityCheckedFor.current === streamUrl || duration <= 0) return;
    const actual = judgeableDuration({
      reportedSeconds: duration,
      converted: Boolean(preparedRef.current?.sessionId),
      sourceSeconds: preparedRef.current?.capability?.metadata?.durationSeconds,
      isLive: live,
    });
    if (actual === undefined) return;
    sanityCheckedFor.current = streamUrl;
    const expected = progress?.expectedDurationSeconds;
    if (!looksLikeWrongMedia({ actualSeconds: actual, expectedSeconds: expected })) {
      /*
       * Not plainly wrong, but possibly (Content Validation PRD §9.1): a
       * 25-minute stream for a 2-hour film may be part one, or a different
       * cut. Said once, with the way out; playback is never stopped for it.
       */
      const verdict = validateContent({
        kind: progress?.season !== undefined ? 'episode' : 'movie',
        expectedSeconds: expected,
        detectedSeconds: actual,
      });
      if (verdict.identity === 'possible-mismatch') {
        const provider = providerProvenance?.provider || activeSource?.indexerName;
        setMismatchWarning(provider ? `${verdict.summary} (${provider})` : verdict.summary);
      }
      return;
    }
    const reason = wrongMediaReason(actual, expected!);
    if (sourceSession?.onSourceUnplayable) {
      notify('That source was not the title — trying the next one', 'info');
      tellWrongMedia();
      sourceSession.onSourceUnplayable(reason, 'confirmed-mismatch');
    } else {
      notify(reason, 'bad');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamUrl, duration, hasStartedPlayback]);

  /**
   * A torrent that never got going is left for the next source, as the
   * wrong-media check above does (`player/torrentStall.ts`). Only before the
   * first frame, only in standard mode (developer mode stops to show what
   * failed), and once per stream.
   */
  const stallSkippedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!stats || !streamUrl || stallSkippedFor.current === streamUrl) return;
    if (isDeveloper || !sourceSession?.onSourceUnplayable || !navigator.onLine) return;
    const reason = shouldSkipStalledTorrent({
      startedPlayback: hasStartedPlayback,
      stalledMs: stats.stalledMs,
      peers: stats.peers,
      isStalled: stats.isStalled,
    });
    if (!reason) return;
    stallSkippedFor.current = streamUrl;
    notify('That torrent is not delivering — trying the next source', 'info');
    sourceSession.onSourceUnplayable(reason, 'temporarily-unavailable');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stats, streamUrl, hasStartedPlayback, isDeveloper]);

  // A new stream is a new question about which source works.
  useEffect(() => {
    recordedSourceFor.current = null;
    playedFromRef.current = null;
    setStreamLive(null);
    setLiveWindow(null);
    setPausedSeconds(0);
    liveBreaks.current = [];
    setHasStartedPlayback(false);
    setIsWaitingForBuffer(false);
    setIsMpvBuffering(false);
    setStats(null);
    setSwarm(null);
    // The last source's buffer says nothing about this one.
    setBufferedRanges([]);
  }, [streamUrl, setBufferedRanges]);

  // Ensure native mpv engine and any lingering external windows are stopped when player unmounts
  useEffect(() => {
    return () => {
      void window.cloudstream?.mpvStop?.();
    };
  }, []);

  const [showNativePlayerBtn, setShowNativePlayerBtn] = useState(false);
  const [showBufferedTime, setShowBufferedTime] = useState(false);
  const [showDownloadButton, setShowDownloadButton] = useState(true);
  const [showQuickSourceSwitch, setShowQuickSourceSwitch] = useState(true);
  const [hlsTransfer, setHlsTransfer] = useState<{ receivedBytes: number; speedBytesPerSec: number }>({
    receivedBytes: 0,
    speedBytesPerSec: 0,
  });
  useEffect(() => {
    setHlsTransfer({ receivedBytes: 0, speedBytesPerSec: 0 });
  }, [streamUrl]);
  const [externalPlayers, setExternalPlayers] = useState<Array<{ id: string; name: string }>>([]);
  const { message: extPlayerStatus, flash: setExtPlayerStatus } = useFlash<string>(5000);

  useEffect(() => {
    let active = true;
    void window.cloudstream?.listExternalPlayers?.().then((res) => {
      if (active && res?.players) {
        setExternalPlayers(res.players);
      }
    });
    void window.cloudstream?.getSetting?.('player_show_native_player_btn', 'false').then((val) => {
      if (active) setShowNativePlayerBtn(val === 'true');
    });
    return () => {
      active = false;
    };
  }, []);

  const handleOpenExternalPlayer = useCallback(
    async (playerId: string) => {
      if (!streamUrl) return;
      const target = externalPlayers.find((p) => p.id === playerId);
      const playerName = target?.name ?? playerId;

      // Pause HTML5 video playback to avoid duplicate audio
      if (videoRef.current && !videoRef.current.paused) {
        videoRef.current.pause();
        setIsPlaying(false);
      }

      setExtPlayerStatus(`Launching in ${playerName}…`);

      /**
       * Handed over through the controlled path, which keeps a channel open
       * where the player has one.
       *
       * The capability that comes back decides what the app may claim. mpv and
       * VLC answer `full`, so our transport controls become a real remote and
       * their position drives our timeline. Everything else answers `none`, and
       * the honest response is to say the stream is playing elsewhere rather
       * than to render controls that cannot reach it.
       */
      /*
       * The proxy's loopback address for the *original* stream, not the
       * provider's raw URL: VLC and mpv cannot send the provider's `Referer`
       * or cookies, and the proxy applies them (PRD §121.8). Not the converted
       * output either — the external player gets every audio and subtitle
       * track the file has. The raw URL only when nothing was prepared.
       */
      const handoffUrl = preparedRef.current?.capability?.resolvedUrl || streamUrl;
      const res = await window.cloudstream?.openControlledExternal?.(playerId, handoffUrl);
      if (res?.ok) {
        setExternalControl({ playerId, playerName, capability: res.capability });
        setExtPlayerStatus(
          res.capability === 'full'
            ? `Playing in ${playerName} — controls here are connected to it`
            : `Playing in ${playerName} — this player cannot be controlled from here`
        );
      } else {
        setExternalControl(null);
        setExtPlayerStatus(res?.error ?? `Could not launch ${playerName}`);
      }
    },
    [streamUrl, externalPlayers, setExtPlayerStatus]
  );

  const handleDownloadCurrentMedia = useCallback(async () => {
    /**
     * A press is a request for this file to make progress, and the main process
     * decides what that means from the task's actual state — resume a paused
     * one, recover a failed one, refuse only a genuinely running one.
     *
     * This block used to answer for it, and answered wrongly in two of the
     * three cases it handled: a paused transfer was reported as already
     * downloading and left paused, and a failed one told the viewer to go and
     * find the download panel. Both are now one press.
     */
    if (onDownloadCurrent) {
      onDownloadCurrent();
      return;
    }

    // The same source the player is rendering, which `activeSource` already
    // resolves; recomputing it here is how the two came to disagree on which
    // row `infoHash` referred to.
    if (activeSource && sourceSession?.onDownloadSource) {
      sourceSession.onDownloadSource(activeSource);
      return;
    }

    const task = buildDownloadTask(activeSource, {
      title,
      episodeTitle,
      mediaUrl: progress?.mediaUrl,
      posterUrl: progress?.posterUrl,
      season: subtitleContext?.season,
      episode: subtitleContext?.episode,
      fallbackUrl: streamUrl,
    });
    if (!task) return;

    const result = await window.cloudstream?.requestDownload?.(task);
    notify(
      result?.message ?? `Download started — ${episodeTitle || title}`,
      // `cancelled` is a success the viewer chose against; colouring it as an
      // achievement would congratulate them for not downloading.
      result &&
        result.action !== 'active' &&
        result.action !== 'queued' &&
        result.action !== 'cancelled'
        ? 'good'
        : 'info'
    );
    try {
      await window.cloudstream?.recordHistoryEvent?.(
        historyEventForTask(task, 'download_started', 'Attempted')
      );
    } catch {}
    const queue = await window.cloudstream?.getDownloadQueue?.();
    if (queue) setDownloadQueue(queue);
  }, [
    onDownloadCurrent,
    sourceSession,
    activeSource,
    streamUrl,
    title,
    episodeTitle,
    notify,
    progress?.mediaUrl,
    progress?.posterUrl,
    subtitleContext,
  ]);

  const activeDownloadsCount = useMemo(() => {
    return downloadQueue.filter(
      (t) =>
        t.state === DownloadState.Downloading ||
        t.state === DownloadState.Queued ||
        t.state === DownloadState.RefreshingSource ||
        t.state === DownloadState.Retrying
    ).length;
  }, [downloadQueue]);
  /** Subtitles fetched from the online search, as blob-backed WebVTT tracks. */
  const [fetchedSubtitles, setFetchedSubtitles] = useState<
    Array<{ name: string; url: string; detail?: string }>
  >([]);
  /** Source the viewer just picked, so the row shows a spinner while it starts. */
  const [pendingSourceHash, setPendingSourceHash] = useState<string | null>(null);

  const [qualities, setQualities] = useState<Array<{ level: number; label: string; detail?: string }>>([]);
  const [quality, setQuality] = useState<number>(AUTO_QUALITY);
  /** The playlist's best step and the element's picture, each with the stream it was read from. */
  const [ladderTop, setLadderTop] = useState<{ of: string; width: number; height: number } | null>(null);
  const [elementPicture, setElementPicture] = useState<{ of: string | null; width: number; height: number } | null>(null);

  const [audioTracks, setAudioTracks] = useState<AudioTrackInfo[]>([]);
  /** The stream the viewer was told is too heavy for this computer; said once. */
  const strainedFor = useRef<string | null>(null);
  const [liveStreamTitle, setLiveStreamTitle] = useState<string | null>(null);
  const [activeAudioTrack, setActiveAudioTrack] = useState<string | number>('default');
  const detectAudioTracksRef = useRef<(() => void) | null>(null);

  /**
   * The prepared stream, and the gate that stops playback racing inspection.
   *
   * Nothing is attached to the `<video>` element until this exists (INV-RACE-1).
   * That ordering is the whole fix for PRD-37 §4.1: the element used to receive
   * the raw URL on mount while a probe ran beside it, Chromium's parser failed
   * on an unsupported bitstream within ~150 ms, and its `error` handler fired
   * with `needsVideoTranscode` still `false` because the probe had not returned
   * — so the fallback stream-copied an undecodable HEVC bitstream into MP4 and
   * failed a second time in exactly the same way.
   *
   * `null` means "still inspecting", which the overlay says out loud rather than
   * showing a frozen black frame.
   */
  const [prepared, setPrepared] = useState<PlaybackStreamResponse | null>(null);
  const [preparation] = useState(() => new PlaybackPreparation());
  const conversionSession = useRef('');
  /**
   * The prepared stream, readable from the `error` listener.
   *
   * That listener is attached once and would otherwise close over whatever the
   * state was at attach time.
   */
  const preparedRef = useRef<PlaybackStreamResponse | null>(null);
  /** What the engine decided, for the track list, the messages and the report. */
  const capability: SourceCapabilityModel | null = prepared?.capability ?? null;
  /** The stream the probe's answer in `prepared` is about. */
  const preparedForRef = useRef('');
  /**
   * This stream is not going to the `<video>` element at all.
   *
   * The engine decided the browser cannot decode it and that re-encoding it
   * would cost more than it is worth — see `shouldRouteToNativeEngine`. mpv has
   * it instead, and everything below that reads from the element has to know
   * that the element is empty rather than broken.
   */
  const isNativeEngine = prepared?.ok === true && hasOwnSurface(capability?.requiredStrategy);
  /**
   * The same surface and controls, drawn by the protected player instead of mpv.
   * What it cannot do: open a second window, or hand the film to another program.
   */
  const isProtectedStream = isNativeEngine && capability?.requiredStrategy === 'PROTECTED';

  const live = isLiveStream(streamLive, Boolean(progress?.isLive), capability?.metadata?.durationSeconds);
  liveRef.current = live;

  // Heard rather than watched: the audio bar. Kept per title while nothing says otherwise.
  const heard = useRef({ of: progress?.mediaUrl, listening: expectsSound });
  if (heard.current.of !== progress?.mediaUrl) heard.current = { of: progress?.mediaUrl, listening: expectsSound };
  const probed = streamUrl && preparedForRef.current === streamUrl ? capability : null;
  heard.current.listening = listensOnly({
    videoWidth: streamUrl && elementPicture?.of === streamUrl ? elementPicture.width : null,
    metadata: probed?.metadata,
    transport: probed?.transport,
    was: heard.current.listening,
  });
  const listening = heard.current.listening;
  useLayoutEffect(() => onListeningChange?.(listening), [listening, onListeningChange]);
  useLayoutEffect(() => () => onListeningChange?.(false), [onListeningChange]);
  const rewind = live ? rewindable(liveWindow) : null;
  rewindRef.current = rewind;
  /** Where the timeline begins: a broadcast's oldest moment moves on. */
  const lineStart = rewind?.start ?? 0;
  const behind = live ? secondsBehind(rewind, currentTime, pausedSeconds) : 0;
  const hasStartedRef = useRef(false);
  hasStartedRef.current = hasStartedPlayback;
  // A recovery that hands the stream to the other engine (the forced retry to
  // mpv) keeps `streamUrl`, so the buffer is dropped on the engine too.
  useEffect(() => {
    setBufferedRanges([]);
  }, [isNativeEngine, setBufferedRanges]);

  /**
   * Synchronizes the native MPV engine's playback state with the player UI.
   *
   * Drives the timeline, play/pause state, volume, track list, and buffer
   * directly from the engine's decoder clock over IPC.
   */
  const lastMpvReadySession = useRef('');
  const [nativeSnapshot, setNativeSnapshot] = useState<MpvSnapshot | null>(null);
  const [nativeEmbedded, setNativeEmbedded] = useState(false);
  const [nativeHandoff, setNativeHandoff] = useState<{ url: string; separate: boolean; position: number; paused: boolean; speed: number; audioId?: number; subtitleId?: number | null }>();
  const handoff = nativeHandoff?.url === prepared?.playbackUrl ? nativeHandoff : undefined;
  // Read once per player, so a change in Settings never restarts the film. Null until
  // it is known: mpv must not open inside and then move out.
  const [ownWindow, setOwnWindow] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    const known = (value: boolean) => { if (active) setOwnWindow(value); };
    void Promise.resolve(window.cloudstream?.getSetting(PLAYER_OWN_WINDOW_KEY, 'false'))
      .then((value) => known(String(value) === 'true'), () => known(false));
    return () => { active = false; };
  }, []);
  const separateNative = opensInOwnWindow({
    windows: navigator.userAgent.includes('Windows'),
    protectedStream: isProtectedStream,
    chosen: handoff?.separate,
    remembered: ownWindow === true,
  });
  const nativeStandalone = isNativeEngine && (separateNative || Boolean(nativeSnapshot?.url === prepared?.playbackUrl && !nativeEmbedded));
  const handleMpvSnapshot = (snapshot: MpvSnapshot) => {
    setNativeSnapshot(snapshot);
    if ((snapshot.state === 'playing' || snapshot.state === 'paused') && lastMpvReadySession.current !== snapshot.sessionId) {
      lastMpvReadySession.current = snapshot.sessionId;
      setMpvOpenCount((n) => n + 1);
    }
    if (snapshot.state === 'playing') {
      setIsPlaying(true);
      setHasStartedPlayback(true);
      setIsMpvBuffering(false);
      // The element's, from before mpv took over: it never plays again to clear it.
      setIsWaitingForBuffer(false);
    } else if (snapshot.state === 'paused') {
      setIsPlaying(false);
      setIsMpvBuffering(false);
    } else if (snapshot.state === 'buffering') {
      setIsMpvBuffering(true);
    } else if (snapshot.state === 'ended') {
      setIsPlaying(false);
      setIsMpvBuffering(false);
    }
    if (snapshot.positionSeconds > 0) {
      setHasStartedPlayback(true);
    }
    setBufferedRanges(mpvBufferedRanges(snapshot));
    /**
     * mpv's own window is a second controller, so its levels are adopted —
     * but not while a change made *here* is still on its way there.
     *
     * Every push to mpv comes back as a `property-change` observation, and
     * during a drag those arrive interleaved with newer local values. Without
     * the window the slider stutters backwards for as long as the viewer
     * holds it, which is the reported flakiness. `clampVolume` is what stops
     * a boosted level (mpv allows up to `volume-max`) reaching the element's
     * setter, which throws outside [0,1].
     */
    if (!audioEchoActive()) {
      const percent =
        typeof snapshot.volume === 'number' && Number.isFinite(snapshot.volume)
          ? Math.round(clampVolume(snapshot.volume / 100) * 100)
          : toEnginePercent(audioSettings.current.volume);
      const muted =
        typeof snapshot.muted === 'boolean' ? snapshot.muted : audioSettings.current.muted;
      const rate = typeof snapshot.speed === 'number' && snapshot.speed > 0 ? snapshot.speed : 1;

      setVolume(percent / 100);
      setIsMuted(muted);
      if (typeof snapshot.speed === 'number' && snapshot.speed > 0) setSpeed(rate);
      // Recorded, so adopting mpv's level does not immediately send that same
      // level back to mpv. See `engineAudio`.
      adoptEngineAudio(percent, muted, rate);
    }
    if (snapshot.audioTracks && snapshot.audioTracks.length > 0) {
      setAudioTracks(
        snapshot.audioTracks.map((t, idx) => ({
          id: t.id,
          label: trackLabel(t, idx),
          language: t.language,
          active: t.selected || t.id === snapshot.selectedAudioId,
        }))
      );
      if (snapshot.selectedAudioId != null) {
        setActiveAudioTrack(snapshot.selectedAudioId);
      }
    }
    if (snapshot.videoTracks && snapshot.videoTracks.length > 0) {
      setQualities(
        snapshot.videoTracks.map((t, idx) => ({
          level: t.id,
          label: t.title || (t.codec ? `${t.codec.toUpperCase()} (${idx + 1})` : `Track ${idx + 1}`),
          detail: t.codec,
        }))
      );
      if (snapshot.selectedVideoId != null) {
        setQuality(snapshot.selectedVideoId);
      }
    }
    setLiveStreamTitle(snapshot.streamTitle ?? null);
    if (snapshot.fallingBehind && (snapshot.height ?? 0) > 1080 && strainedFor.current !== streamUrl) {
      strainedFor.current = streamUrl;
      notify('This computer cannot keep up with a picture this large. A 1080p source will play smoothly.');
    }
  };
  const announceLimit = useEffectEvent((height: number, of: number) => {
    notify(`This stream’s licence allows up to ${height}p on this computer. The source also has ${of}p.`);
  });
  useEffect(() => window.cloudstream?.onProtectedLimited?.(({ height, of }) => announceLimit(height, of)), []);
  const probeFailure = capability?.failure ?? null;
  const probeFailureRef = useRef<typeof probeFailure>(null);
  /**
   * Asks for the next source, at most once per stream.
   *
   * Held in a ref because the `error` listener is attached once per stream and
   * would otherwise close over a stale callback. Latched because a failing
   * element can fire `error` repeatedly, and each one would burn another
   * candidate off a list that is not long.
   */
  const skipRef = useRef<((reason: string, verdict?: SourceVerdict) => void) | null>(null);
  const skippedFor = useRef<string | null>(null);
  /**
   * Forces a remux of the current URL, once, before giving up on it.
   *
   * A link that downloads at full speed is a good link — the reported case was
   * an 860 MB file that fetched perfectly and would not play, because H.264 in
   * Matroska is not something Chromium can demux. Abandoning it for a different
   * source throws away a working URL to go looking for another one that may
   * have exactly the same problem.
   *
   * So the ladder per source is: play it raw, and if that fails push it through
   * ffmpeg unconditionally, and only if *that* fails rule the source out. The
   * forced pass does not consult the probe — this runs precisely when the probe
   * has already been wrong about something.
   */
  const forceTranscodeRef = useRef<((options?: { inApp?: boolean; asMeasured?: boolean }) => void) | null>(null);
  const forcedFor = useRef<string | null>(null);
  /** The URL "Play in this window" already converted, so a second press is a no-op. */
  const inAppFor = useRef<string | null>(null);
  /**
   * The one rung every transport steps onto when it gives up.
   *
   * The `<video>` element reached the ladder above through its `error` event;
   * hls.js and Shaka did not reach it at all — each printed a sentence and
   * stopped, which is why an HLS stream the browser could not demux was
   * reported as unplayable while mpv sat idle and the next candidate went
   * untried. They call this instead, so "the browser could not play it" means
   * the same thing and costs the same next move regardless of which of the
   * three was holding the stream.
   */
  const escalateRef = useRef<((message: string) => void) | null>(null);
  /**
   * What this stream has already spent on transport-level recovery.
   *
   * A ref, not state: hls.js reports errors from inside its own loop and a
   * re-render between the error and the decision would lose the count — and a
   * lost count is an unbounded retry loop against a source that is never going
   * to load.
   */
  const recoveryBudget = useRef<RecoveryBudget>(EMPTY_BUDGET);
  /**
   * Where in the film the current ffmpeg process was started.
   *
   * A live fragmented MP4 has no index, so `currentTime` counts from the seek
   * point rather than from the start of the film. Every position the UI shows or
   * saves is this plus the element's own clock.
   */
  const [playbackOffset, setPlaybackOffset] = useState(0);
  const [audioNeedsComponents, setAudioNeedsComponents] = useState(false);
  const [selectedAudioIndex, setSelectedAudioIndex] = useState(0);

  const [hoverTime, setHoverTime] = useState<number | null>(null);
  const [hoverX, setHoverX] = useState(0);

  // --- episode navigation --------------------------------------------------

  const orderedEpisodes = useMemo(() => {
    if (!series) return [];
    return [...series.episodes].sort(
      (a, b) =>
        (a.season ?? 1) - (b.season ?? 1) || (a.episode ?? 0) - (b.episode ?? 0)
    );
  }, [series]);

  const currentIndex = useMemo(
    () => orderedEpisodes.findIndex((e) => e.url === series?.currentEpisodeUrl),
    [orderedEpisodes, series?.currentEpisodeUrl]
  );

  const previousEpisode = currentIndex > 0 ? orderedEpisodes[currentIndex - 1] : null;

  const channelIndex = channels?.findIndex((channel) => channel.url === progress?.mediaUrl) ?? -1;
  const channelStep =
    channels && channels.length > 1 && channelIndex >= 0 && onSelectChannel
      ? (by: 1 | -1) => onSelectChannel(channels[(channelIndex + by + channels.length) % channels.length]!)
      : null;
  const nextEpisode =
    currentIndex >= 0 && currentIndex < orderedEpisodes.length - 1
      ? orderedEpisodes[currentIndex + 1]
      : null;

  const currentEpisode = currentIndex >= 0 ? orderedEpisodes[currentIndex] : null;

  // --- up next -------------------------------------------------------------

  const [upNextDismissed, setUpNextDismissed] = useState(false);

  // A new episode is a new decision; a dismissal must not carry over to it.
  useEffect(() => {
    setUpNextDismissed(false);
  }, [streamUrl]);

  const secondsLeft = duration > 0 ? Math.ceil(duration - currentTime) : Infinity;
  const showUpNext = Boolean(
    nextEpisode &&
      onSelectEpisode &&
      !upNextDismissed &&
      !error &&
      duration > 0 &&
      secondsLeft <= UP_NEXT_LEAD_SECONDS
  );

  /**
   * Finds the next episode's sources while this one is still playing.
   *
   * Without this, an episode boundary starts from cold: pressing Play on
   * episode 2 begins a fifteen-provider scrape from nothing, which is the exact
   * multi-second stall the prefetcher exists to remove — reappearing at the one
   * moment a viewer working through a season feels it most. Android has done
   * this since forever (`PlayerGeneratorViewModel.preLoadNextLinks`); the
   * machinery was already here and simply had no caller on this path.
   *
   * Seventy percent, not the last thirty seconds. The scrape itself takes tens
   * of seconds against the slower providers, so starting it as the credits roll
   * would finish after the viewer had already pressed Next and waited anyway.
   *
   * Everything that makes this safe lives in `SourcePrefetcher.schedule`: it
   * declines when background loading is switched off, returns immediately when
   * the cache can already answer, dedupes by target, and supersedes rather than
   * stacking. Pressing Play during the run joins it instead of starting a
   * second scrape.
   */
  const preloadedEpisodeFor = useRef<string | null>(null);
  useEffect(() => {
    if (!nextEpisode || !progress?.mediaUrl || duration <= 0) return;
    if (currentTime / duration < NEXT_EPISODE_PRELOAD_RATIO) return;
    if (preloadedEpisodeFor.current === nextEpisode.url) return;

    preloadedEpisodeFor.current = nextEpisode.url;
    void window.cloudstream?.prefetchSources?.({
      mediaUrl: progress.mediaUrl,
      season: nextEpisode.season,
      episode: nextEpisode.episode,
      titleOverride: title,
      background: true,
    });
  }, [nextEpisode, progress?.mediaUrl, currentTime, duration, title]);

  // --- source attachment ---------------------------------------------------

  useEffect(() => {
    const video = videoRef.current;
    // INV-RACE-1: no source is attached until the engine has classified it.
    // There is deliberately no `?? streamUrl` fallback here — that expression is
    // precisely what attached unclassified URLs and created the race.
    if (!video || !streamUrl || !prepared?.ok || !prepared.playbackUrl) return;

    /**
     * Whatever failed before this decision has nothing to say about it.
     *
     * This was below the native-engine return, and that placement is the whole
     * of the reported "it says it cannot stream while mpv is playing the film".
     * The session gives up on source A, sets its message, advances to source B;
     * B is prepared, comes back `NATIVE_MPV`, this effect returns on the line
     * below — and A's message is still on screen, over B playing perfectly in
     * mpv. Clearing before the branch, not after it, is the fix.
     */
    setError(null);
    recoveryBudget.current = EMPTY_BUDGET;

    /**
     * A native-engine stream must not also be assigned here. Chromium would
     * take the URL, fail to decode it, fire `error`, and trip the failover
     * ladder — so the source that is playing perfectly well in mpv would be
     * reported as unplayable and skipped.
     */
    if (hasOwnSurface(prepared.capability.requiredStrategy)) return;

    setQualities([]);
    setQuality(AUTO_QUALITY);
    attachedForRef.current = streamUrl;
    let hls: Hls | null = null;
    let cancelled = false;
    let clearKey: ClearKeyAttachment | null = null;
    let shaka: ShakaAttachment | null = null;

    const playbackUrl = prepared.playbackUrl;
    // Decided by the engine from the manifest body, not by matching `.m3u8` on
    // the URL: providers serve playlists from `.php` and from URLs with no
    // extension at all, and an HLS ladder carrying HEVC is routed to ffmpeg
    // instead because hls.js cannot invent decoders either.
    /**
     * hls.js is needed for the transport, not for the strategy.
     *
     * A ClearKey-encrypted HLS ladder is classified `EME_NATIVE` — the CDM
     * decrypts it — but it is still an `.m3u8`, and assigning one to `video.src`
     * outside Safari plays nothing. The keys are attached to the element either
     * way, and hls.js appends to the same Media Source Extensions the CDM sits
     * behind, so the two compose.
     */
    const isHls =
      prepared.capability.requiredStrategy === 'HLS_NATIVE' ||
      (prepared.capability.requiredStrategy === 'EME_NATIVE' &&
        prepared.capability.transport === 'hls');

    /**
     * ClearKey, attached before anything is assigned.
     *
     * `EME_NATIVE` was a verdict nothing acted on: the engine classified the
     * stream correctly, the element was handed the URL with no key, and it
     * failed — so the classification bought an accurate log line and no
     * playback. The provider sent the key with the link, so answering the
     * licence request needs no server.
     *
     * The ordering is the same rule as INV-RACE-1 and matters for the same
     * reason: `setMediaKeys` is asynchronous, and an element given its source
     * first fires `encrypted` against no keys, which surfaces as a decode error
     * that says nothing about encryption.
     */
    const clearKeys =
      prepared.capability.requiredStrategy === 'EME_NATIVE'
        ? prepared.capability.drm.clearKeys
        : undefined;

    /**
     * DASH is Shaka's, and it is the only thing here that can take it.
     *
     * Chromium cannot demux an `.mpd`, and FFmpeg — which can — refuses
     * decryption keys on its DASH demuxer, so an encrypted manifest had no path
     * at all before this. Shaka drives MSE itself and owns the EME handshake.
     */
    const isDash = prepared.capability.requiredStrategy === 'DASH_NATIVE';
    let disposeShakaTracks: (() => void) | null = null;

    const attach = () => {
      if (isDash) {
        void attachShaka(video, playbackUrl, prepared.capability)
          .then((attachment) => {
            if (cancelled) {
              void attachment.destroy();
              return;
            }
            shaka = attachment;
            shakaRef.current = attachment;
            setStreamLive(attachment.isLive);
            setQualities(attachment.qualities);
            if (attachment.top) setLadderTop({ of: streamUrl, ...attachment.top });
            detectAudioTracksRef.current?.();
            disposeShakaTracks = attachment.onTracksChanged(() => detectAudioTracksRef.current?.());
            void video.play().catch(() => {
              /* Autoplay may be blocked; a click starts it. */
            });
          })
          .catch((err: unknown) => {
            if (cancelled) return;
            /**
             * Shaka is the only thing here that can drive an `.mpd` through MSE,
             * so its refusal exhausts the browser-side options rather than
             * ending the attempt — the remux and native rungs below it are still
             * untried, and mpv reads DASH through its own FFmpeg. This used to
             * stop at the sentence.
             */
            const action = classifyDashFailure(
              `This DASH stream could not be played by the browser: ${describeError(err)}`
            );
            escalateRef.current?.(action.kind === 'escalate' ? action.reason : describeError(err));
          });
        return;
      }

      if (isHls && Hls.isSupported()) {
        hls = new Hls({
          enableWorker: true,
          lowLatencyMode: true,
          enableCEA708Captions: true,
          enableWebVTT: true,
          enableIMSC1: true,
          // A computer that drops a fifth of the frames is given a smaller picture.
          capLevelOnFPSDrop: true,
        });
        hlsRef.current = hls;
        hls.loadSource(playbackUrl);
        hls.attachMedia(video);

        // Renditions are only known once the manifest is parsed, so the quality
        // menu is populated here rather than guessed from the URL.
        hls.on(Hls.Events.MANIFEST_PARSED, (_evt, data) => {
          const top = data.levels.reduce((best, level) => (level.height > best.height ? level : best), data.levels[0]);
          if (top?.height) setLadderTop({ of: streamUrl, width: top.width, height: top.height });
          setQualities(
            data.levels.map((level, index) => ({
              level: index,
              label: level.height ? formatResolutionLabel(pictureResolution(level.width, level.height)) : `Level ${index + 1}`,
              detail: level.bitrate ? `${Math.round(level.bitrate / 1000)} kbps` : undefined,
            }))
          );
          detectAudioTracksRef.current?.();
        });

        const noteLive = ({ live: isLive, fragmentStart, edge }: LevelDetails) => {
          // A playlist closed while it plays is a broadcast ending, not a film.
          setStreamLive((before) => before || isLive);
          if (isLive) setLiveWindow({ start: fragmentStart, edge: hls?.liveSyncPosition ?? edge });
        };
        hls.on(Hls.Events.LEVEL_LOADED, (_evt, data) => noteLive(data.details));
        hls.on(Hls.Events.LEVEL_UPDATED, (_evt, data) => noteLive(data.details));

        hls.on(Hls.Events.FRAG_LOADED, (_evt, data) => {
          const fragStats = data.frag?.stats;
          if (!fragStats) return;
          const loaded = Number(fragStats.loaded) || 0;
          const elapsedMs = Math.max(1, (fragStats.loading?.end ?? 0) - (fragStats.loading?.start ?? 0));
          if (loaded > 0) {
            setHlsTransfer((prev) => ({
              receivedBytes: prev.receivedBytes + loaded,
              speedBytesPerSec: Math.round((loaded * 1000) / elapsedMs),
            }));
          }
        });

        const onHlsAudioChanged = () => detectAudioTracksRef.current?.();
        hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, onHlsAudioChanged);
        hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, onHlsAudioChanged);
        hls.on(Hls.Events.AUDIO_TRACK_LOADED, onHlsAudioChanged);

        /**
         * hls.js's failures, finally wired to the ladder the element has had all
         * along.
         *
         * This handler used to be `if (data.fatal) setError(data.details)` and
         * nothing else — so `Playback error: fragParsingError` was the whole of
         * what a viewer got from a stream whose segments had downloaded intact
         * and which mpv would have opened without comment. `classifyHlsFailure`
         * decides between fetching again, rebuilding the buffer, and handing the
         * source to the next engine; see that module for why each error belongs
         * where it does.
         */
        hls.on(Hls.Events.ERROR, (_evt, data) => {
          const action = classifyHlsFailure({
            fatal: data.fatal === true,
            type: String(data.type),
            details: String(data.details),
            spent: recoveryBudget.current,
            responseCode: data.response?.code,
          });
          recoveryBudget.current = spend(recoveryBudget.current, action);

          switch (action.kind) {
            case 'ignore':
              return;
            case 'reload':
              // The message is shown because a silent multi-second pause reads
              // as a frozen player; `playing` clears it when the fetch lands.
              if (!liveRef.current) setError(action.reason);
              // A broadcast went on without us: -1 is its live edge.
              hls?.startLoad(liveRef.current ? -1 : undefined);
              return;
            case 'recover-media':
              setError(action.reason);
              hls?.recoverMediaError();
              return;
            case 'escalate':
              escalateRef.current?.(action.reason);
              return;
          }
        });
      } else {
        // Either the source itself (DIRECT) or the conversion's loopback URL. The
        // original `streamUrl` is left untouched and is still what everything else
        // — downloads, the external player, the error report — refers to.
        video.src = playbackUrl;
      }

      video.volume = clampVolume(audioSettings.current.volume);
      video.muted = audioSettings.current.muted;

      try {
        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          if (!(window as any).__audioContext) (window as any).__audioContext = new AudioCtx();
          if ((window as any).__audioContext?.state === 'suspended') {
            (window as any).__audioContext.resume();
          }
        }
      } catch {
        // Best effort AudioContext resume
      }

      video
        .play()
        .then(() => {
          video.volume = clampVolume(audioSettings.current.volume);
          video.muted = audioSettings.current.muted;
          setIsPlaying(true);
          setHasStartedPlayback(true);
          setIsWaitingForBuffer(false);
        })
        .catch((err) => {
          setIsPlaying(false);
          // Autoplay may be blocked; user interaction will start it
          // and AbortError is this player loading the next stream, not a failure.
          if (err?.name !== 'NotAllowedError' && err?.name !== 'AbortError') {
            window.cloudstream?.recordHistoryEvent?.({
              title,
              parentTitle: series?.title || title,
              originalTitle,
              year: progress?.year || series?.year,
              type: progress?.season !== undefined || series ? 'series' : 'movie',
              posterUrl: progress?.posterUrl || series?.posterUrl,
              mediaUrl: durableAddress(progress?.mediaUrl, series?.currentEpisodeUrl, series?.pageUrl, streamUrl),
              parentMediaUrl: series?.pageUrl || progress?.mediaUrl || series?.currentEpisodeUrl,
              episodeTitle,
              season: progress?.season,
              episode: progress?.episode,
              action: 'playback_failed',
              status: 'Failed',
              failureReason: err?.message || 'Video element playback rejected',
              source: historySourceInfo(),
            });
          }
        });
    };

    if (!clearKeys) {
      attach();
    } else {
      void attachClearKey(video, clearKeys)
        .then((attachment) => {
          if (cancelled) {
            attachment.release();
            return;
          }
          clearKey = attachment;
          attach();
        })
        .catch((err: unknown) => {
          /**
           * Reported rather than attempted anyway. Assigning the source without
           * keys produces a decode error that names a codec, which is the
           * misdiagnosis this whole path exists to stop.
           */
          if (cancelled) return;
          setError(
            `This stream is ClearKey-encrypted and the browser refused the key: ${
              describeError(err)
            }`
          );
        });
    }

    return () => {
      cancelled = true;
      disposeShakaTracks?.();
      clearKey?.release();
      void shaka?.destroy();
      shakaRef.current = null;
      hls?.destroy();
      hlsRef.current = null;
      video.removeAttribute('src');
      video.load();
    };
    /**
     * Volume is deliberately **not** a dependency.
     *
     * This effect tears the element's `src` down in its cleanup, so listing it
     * meant every movement of the volume slider detached the source, called
     * `load()` and restarted playback from zero — and on a converted stream, killed
     * the ffmpeg process and restarted the encode. Volume is applied by its own
     * effect below, which is where it belongs; the reads above are only the
     * initial value for a freshly attached element, taken from a ref so they
     * cannot go stale.
     */
  }, [streamUrl, prepared]);

  useEffect(() => {
    const hls = hlsRef.current;
    const video = videoRef.current;
    if (hls) {
      if (quality === AUTO_QUALITY) {
        hls.currentLevel = -1;
        hls.nextLevel = -1;
        hls.loadLevel = -1;
      } else {
        hls.currentLevel = quality;
        hls.nextLevel = quality;
        hls.loadLevel = quality;
        if (video && !video.paused && Number.isFinite(video.currentTime)) {
          const current = video.currentTime;
          video.currentTime = current;
        }
      }
    }
    // Shaka calls the same thing a "variant track", and selecting one turns its
    // adaptive switching off — so `AUTO_QUALITY` has to turn it back on rather
    // than simply selecting nothing, or the menu becomes a one-way door.
    shakaRef.current?.selectQuality(quality);
    if (isNativeEngine) {
      void window.cloudstream?.mpvSetVideoTrack?.(quality === AUTO_QUALITY ? 'auto' : quality);
    }
  }, [quality, isNativeEngine]);

  // --- audio tracks (multi-audio & audio volume sync) ---------------------

  const detectAudioTracks = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    const tracks: AudioTrackInfo[] = [];

    // 1. HLS audio tracks
    const hls = hlsRef.current;
    if (hls && Array.isArray(hls.audioTracks) && hls.audioTracks.length > 0) {
      hls.audioTracks.forEach((t, idx) => {
        const lang = t.lang ? t.lang.toUpperCase() : '';
        tracks.push({
          id: idx,
          label: t.name || (lang ? `Audio (${lang})` : `Track ${idx + 1}`),
          language: t.lang,
          active: hls.audioTrack === idx,
        });
      });
      if (tracks.length > 0) {
        setAudioTracks(tracks);
        const current = hls.audioTrack;
        if (current >= 0 && tracks[current]) {
          setActiveAudioTrack(tracks[current].id);
        } else if (tracks[0]) {
          setActiveAudioTrack(tracks[0].id);
        }
        return;
      }
    }

    // 1b. Shaka DASH audio tracks
    const shaka = shakaRef.current;
    if (shaka) {
      const shakaAudio = shaka.getAudioTracks();
      if (shakaAudio.length > 0) {
        setAudioTracks(
          shakaAudio.map((t) => ({
            id: t.id,
            label: t.label,
            language: t.language || undefined,
            active: t.active,
          }))
        );
        const active = shakaAudio.find((t) => t.active) ?? shakaAudio[0];
        if (active) setActiveAudioTrack(active.id);
        return;
      }
    }

    // 2. Native HTML5 audioTracks (Chromium / Electron)
    const nativeList = (video as any).audioTracks;
    if (nativeList && nativeList.length > 0) {
      let activeId: string | number = 0;
      for (let i = 0; i < nativeList.length; i++) {
        const t = nativeList[i];
        const trackId = liveTrackId(t, i);
        const lang = t.language ? t.language.toUpperCase() : '';
        const label = liveTrackLabel(t.label) || (lang ? `Audio (${lang})` : `Audio Track ${i + 1}`);
        const isEnabled = Boolean(t.enabled);
        if (isEnabled) activeId = trackId;
        tracks.push({
          id: trackId,
          label,
          language: t.language,
          active: isEnabled,
        });
      }
      setAudioTracks(tracks);
      setActiveAudioTrack(activeId);
      return;
    }

    setAudioTracks([]);
  }, []);
  detectAudioTracksRef.current = detectAudioTracks;

  const selectAudioTrack = useCallback(
    (trackId: string | number) => {
      if (isNativeEngine) {
        const idNum = typeof trackId === 'number' ? trackId : parseInt(String(trackId), 10);
        void window.cloudstream?.mpvSetAudioTrack(Number.isNaN(idNum) ? null : idNum);
        setActiveAudioTrack(trackId);
        setAudioTracks((prev) =>
          prev.map((t) => ({ ...t, active: String(t.id) === String(trackId) }))
        );
        return;
      }

      const video = videoRef.current;
      if (!video) return;

      // The same precedence as `detectAudioTracks`, so an id means what the
      // list it came from meant: hls.js renditions by position, else the
      // element's own tracks by id alone.
      const hls = hlsRef.current;
      const shaka = shakaRef.current;
      if (hls && Array.isArray(hls.audioTracks) && hls.audioTracks.length > 0) {
        if (!Number.isNaN(Number(trackId))) hls.audioTrack = Number(trackId);
      } else if (shaka && shaka.getAudioTracks().length > 0) {
        shaka.selectAudioTrack(String(trackId));
      } else {
        const nativeList = (video as any).audioTracks;
        if (nativeList && nativeList.length > 0) enableLiveTrack(nativeList, trackId);
      }

      setActiveAudioTrack(trackId);
      setAudioTracks((prev) =>
        prev.map((t) => ({ ...t, active: String(t.id) === String(trackId) }))
      );
    },
    [isNativeEngine]
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const onMediaReady = () => {
      // Re-assert volume & mute on load, or autoplay policy can leave the element
      // muted after a source change. Read from the ref for the same reason the
      // attach effect does: depending on them would rebuild these listeners on
      // every movement of the volume slider.
      video.volume = clampVolume(audioSettings.current.volume);
      video.muted = audioSettings.current.muted;
      detectAudioTracks();
    };

    video.addEventListener('loadedmetadata', onMediaReady);
    video.addEventListener('canplay', onMediaReady);
    video.addEventListener('play', onMediaReady);

    const nativeList = (video as any).audioTracks;
    if (nativeList) {
      try {
        nativeList.addEventListener?.('change', detectAudioTracks);
        nativeList.addEventListener?.('addtrack', detectAudioTracks);
        nativeList.addEventListener?.('removetrack', detectAudioTracks);
      } catch {
        // Ignored if EventTarget methods aren't available on non-standard object
      }
    }

    const hls = hlsRef.current;
    if (hls) {
      hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, detectAudioTracks);
      hls.on(Hls.Events.AUDIO_TRACK_SWITCHED, detectAudioTracks);
    }

    return () => {
      video.removeEventListener('loadedmetadata', onMediaReady);
      video.removeEventListener('canplay', onMediaReady);
      video.removeEventListener('play', onMediaReady);
      if (nativeList) {
        try {
          nativeList.removeEventListener?.('change', detectAudioTracks);
          nativeList.removeEventListener?.('addtrack', detectAudioTracks);
          nativeList.removeEventListener?.('removetrack', detectAudioTracks);
        } catch {}
      }
    };
  }, [streamUrl, detectAudioTracks]);

  // --- torrent stats -------------------------------------------------------

  useEffect(() => {
    if (!effectiveInfoHash || !window.cloudstream) {
      setStats(null);
      setSwarm(null);
      return;
    }

    let active = true;
    setStats(null);
    setSwarm(null);
    const poll = async () => {
      const next = await window.cloudstream?.getStreamStats(effectiveInfoHash);
      if (active && next) setStats(next);
    };

    /**
     * Why the swarm is as fast or slow as it is, polled far more slowly.
     *
     * The peer census walks every connection and its most useful finding —
     * whether anything has ever dialled *us* — cannot change between seconds.
     * Asking every second would spend work to redraw the same sentence.
     */
    const pollSwarm = async () => {
      const report = await window.cloudstream?.getSwarmReport(effectiveInfoHash);
      if (active) setSwarm(report ?? null);
    };

    poll();
    pollSwarm();
    const timer = window.setInterval(poll, 1000);
    const swarmTimer = window.setInterval(pollSwarm, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.clearInterval(swarmTimer);
      setStats(null);
      setSwarm(null);
    };
  }, [effectiveInfoHash]);

  /**
   * The one limitation worth putting in front of someone who is waiting.
   *
   * Only a `limit` is shown, and only one. A buffering overlay that lists every
   * observation about the swarm is a wall of text over a film that has not
   * started, and the notes ("fetching in order so playback can start early")
   * are true but are not what the person staring at a spinner needs.
   */
  const swarmLimit = useMemo(
    () => swarm?.findings.find((finding) => finding.tone === 'limit') ?? null,
    [swarm]
  );

  // --- timeline previews ---------------------------------------------------

  const { previewImage, requestPreview, clearPreview } = useTimelinePreview({
    // mpv routes use a proxy URL so the preview gets the same provider headers.
    streamUrl: isNativeEngine ? prepared.playbackUrl : streamUrl,
    mimeType,
    duration,
    availableFraction: stats ? stats.progress : 1,
    enabled: !live && !error && !hidden && !mini && Boolean(prepared?.ok) &&
      (!isNativeEngine || (nativeEmbedded && !separateNative)),
  });

  // --- video element events ------------------------------------------------

  // Read inside listeners registered once, so they must not close over state.
  const offsetRef = useRef(0);
  const probedDurationRef = useRef<number | undefined>(undefined);
  /** A converted stream is the only one whose clock starts at the seek point. */
  const isConverted = Boolean(prepared?.sessionId);
  useEffect(() => {
    offsetRef.current = isConverted ? playbackOffset : 0;
  }, [isConverted, playbackOffset]);
  useEffect(() => {
    // ffmpeg reports the remaining duration from the seek point, not the whole
    // file; the inspection knows the real length.
    probedDurationRef.current = isConverted
      ? capability?.metadata?.durationSeconds
      : undefined;
  }, [isConverted, capability]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    /*
     * Re-read from the element on every event that can change it — a seek
     * starts and ends, a new source empties it — rather than only on
     * `timeupdate`, which does not fire while paused.
     */
    const syncBuffered = () => setBufferedRanges(readTimeRanges(video.buffered, offsetRef.current));

    const onTime = () => {
      const realPos = offsetRef.current + video.currentTime;
      // A remuxed stream always starts at zero regardless of where the viewer
      // seeked to, so the offset is what makes the scrubber tell the truth.
      // Only update currentPositionRef when accepted so stale pre-seek frames
      // never poison subsequent relative seeks.
      if (seekControllerRef.current!.acceptEnginePosition(realPos)) {
        currentPositionRef.current = realPos;
        setCurrentTime(realPos);
      }
      syncBuffered();
      if (video.currentTime > 0) {
        setHasStartedPlayback(true);
      }
      setIsWaitingForBuffer(false);
    };
    const onMeta = () => {
      // ffmpeg reports the remaining duration from the seek point, not the
      // whole file; the probe knows the real length.
      const probed = probedDurationRef.current;
      const dur = probed && probed > 0 ? probed : video.duration;
      if (!liveRef.current) {
        setDuration(dur);
        durationRef.current = dur;
      }
      setMetadataFor(attachedForRef.current);

      const carried = carriedPositionRef.current;
      if (carried && video.currentSrc !== carried.fromSrc) {
        setCarriedPosition(null);
        // The carried position *is* this stream's resume; the session's older
        // resume point must not land on top of it a render later.
        resumedRef.current = attachedForRef.current;
        if (carried.at < dur - 10 && !liveRef.current) video.currentTime = carried.at;
      }
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => {
      setIsPlaying(false);
      setIsWaitingForBuffer(false);
    };
    /**
     * Names the codec rather than guessing at it.
     *
     * The old message said "HEVC is common", which is a hint and not a
     * diagnosis — it was equally shown for a dead link, a truncated file and an
     * MPEG-2 stream. The probe already knows what the video actually is, so it
     * says so, and it distinguishes the case where a conversion is available
     * from the one where nothing can be done.
     */
    const onError = () => {
      const model = preparedRef.current?.capability;
      const codec = model?.metadata?.video?.codec;
      const depth = model?.metadata?.video?.bitDepth ?? 8;
      const message = codec
        ? `The player could not decode this ${codec.toUpperCase()}${
            depth > 8 ? ` ${depth}-bit` : ''
          } stream.`
        : 'The player could not decode this file.';

      escalateRef.current?.(message);
    };

    /**
     * Playback that has actually started is the end of every failure before it.
     *
     * `play` fires when `play()` is *called*; `playing` fires when frames are
     * genuinely being presented, which is the only event that can honestly
     * retire an error message. Without this the recovery ladder could rescue a
     * stream — reload a segment, rebuild a buffer, hand it to ffmpeg — and leave
     * the error panel it raised on the way sitting over the film it fixed.
     */
    const onPlaying = () => {
      setIsPlaying(true);
      setHasStartedPlayback(true);
      setIsWaitingForBuffer(false);
      setError(null);
    };

    const onWaiting = () => {
      if (!video.paused) {
        setIsWaitingForBuffer(true);
      }
    };

    const onCanPlay = () => {
      setIsWaitingForBuffer(false);
    };

    const onSeeked = () => {
      const realPos = offsetRef.current + video.currentTime;
      currentPositionRef.current = realPos;
      seekControllerRef.current!.onSeekSettled(realPos);
      setIsWaitingForBuffer(false);
    };

    video.addEventListener('timeupdate', onTime);
    video.addEventListener('progress', onTime);
    video.addEventListener('loadedmetadata', onMeta);
    video.addEventListener('play', onPlay);
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('canplay', onCanPlay);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.addEventListener('seeking', syncBuffered);
    video.addEventListener('seeked', syncBuffered);
    video.addEventListener('emptied', syncBuffered);
    video.addEventListener('loadstart', syncBuffered);

    return () => {
      video.removeEventListener('timeupdate', onTime);
      video.removeEventListener('progress', onTime);
      video.removeEventListener('loadedmetadata', onMeta);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('canplay', onCanPlay);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
      video.removeEventListener('seeking', syncBuffered);
      video.removeEventListener('seeked', syncBuffered);
      video.removeEventListener('emptied', syncBuffered);
      video.removeEventListener('loadstart', syncBuffered);
    };
  }, [setBufferedRanges]);

  /**
   * PRD-40.1 runtime telemetry: what the element did with one prepared stream.
   *
   * Keyed on the telemetry id, not the response: an audio switch or a `?t=`
   * re-request replaces the response object but not the session. Reported once,
   * when the stream is left (another source, or the player closing). mpv never
   * fires these events, so its sessions report a zero first frame.
   */
  const telemetryId = prepared?.telemetryId;
  const observeRecovery = prepared?.observeRecovery;
  useEffect(() => {
    const video = videoRef.current;
    if (!telemetryId || !video) return;
    warningAnswerRef.current = undefined;
    const stats = new PlaybackStats(performance.now());
    const now = () => performance.now();
    const onPlaying = () => stats.playing(now());
    const onPause = () => stats.paused(now());
    const onWaiting = () => stats.waiting(now());
    const onSeeking = () => stats.seekStarted(now());
    const onSeeked = () => stats.seekFinished();
    const onSample = () => {
      if (video.seeking) return;
      const frames = video.getVideoPlaybackQuality();
      stats.sample(video.currentTime, frames.totalVideoFrames - frames.droppedVideoFrames);
    };
    const onMediaError = () => stats.mediaError();
    if (observeRecovery) {
      video.addEventListener('timeupdate', onSample);
      video.addEventListener('error', onMediaError);
    }
    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('seeking', onSeeking);
    video.addEventListener('seeked', onSeeked);
    return () => {
      video.removeEventListener('playing', onPlaying);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('waiting', onWaiting);
      video.removeEventListener('seeking', onSeeking);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('timeupdate', onSample);
      video.removeEventListener('error', onMediaError);
      void window.cloudstream
        ?.reportPlayback(telemetryId, {
          ...stats.report(now(), video.ended),
          mismatchWarning: warningAnswerRef.current,
        })
        .catch(() => undefined);
    };
  }, [telemetryId, observeRecovery]);

  // Rolling on to the next episode is the expected behaviour for a series, and
  // it is the one thing a viewer should never have to reach for. Dismissing the
  // up-next card is read as "not this time" and suppresses the roll-on, so
  // someone sitting through the credits is not yanked out of them.
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !nextEpisode || !onSelectEpisode || upNextDismissed) return;
    const onEnded = () => onSelectEpisode(nextEpisode);
    video.addEventListener('ended', onEnded);
    return () => video.removeEventListener('ended', onEnded);
  }, [nextEpisode, onSelectEpisode, upNextDismissed]);

  // --- watch progress ------------------------------------------------------

  // Held in a ref so the save interval reads current values without being torn
  // down and rebuilt four times a second by timeupdate.
  const progressSnapshot = useRef({ currentTime: 0, duration: 0 });
  progressSnapshot.current = { currentTime, duration };

  useEffect(() => {
    if (!progress || !window.cloudstream) return;

    const save = () => {
      const { currentTime: at, duration: total } = progressSnapshot.current;
      if (total <= 0 || at <= 0 || liveRef.current) return;
      window.cloudstream?.recordWatchProgress({
        title,
        year: progress.year,
        mediaUrl: progress.mediaUrl,
        posterUrl: progress.posterUrl,
        episodeTitle,
        season: progress.season,
        episode: progress.episode,
        positionSeconds: at,
        durationSeconds: total,
      });
    };

    const timer = window.setInterval(save, PROGRESS_SAVE_INTERVAL_MS);
    // Closing the player is the moment the position matters most, and the
    // interval will not have fired since the last few seconds of playback.
    return () => {
      window.clearInterval(timer);
      save();
    };
  }, [progress, title, episodeTitle]);

  // Resume from where the last session stopped, once the media knows how long
  // it is. Seeking before metadata loads is silently ignored by the element.
  const resumedRef = useRef<string | null>(null);

  /**
   * Where the viewer was when they switched quality or language in the player.
   *
   * `progress.resumeAt` is fixed when the session starts, so without this a
   * switch to 720p forty minutes in restarted the film from the session's
   * opening resume point — or from zero (PRD §123.9). It applies once, to the
   * next stream only, and takes precedence over the session's resume point.
   *
   * Applied where the *new* stream announces itself — the element's
   * `loadedmetadata` (a different `currentSrc` from the one switched away
   * from), or mpv's start position — never from an effect, which can run in
   * the same commit as the switch with the old stream's duration still set.
   */
  type CarriedPosition = { at: number; fromUrl: string; fromSrc: string };
  const [carriedPosition, setCarriedPosition] = useState<CarriedPosition | null>(null);
  const carriedPositionRef = useRef<CarriedPosition | null>(null);
  carriedPositionRef.current = carriedPosition;
  const carriedAt = carriedPosition && carriedPosition.fromUrl !== streamUrl ? carriedPosition.at : undefined;
  /** Where mpv opens when this stream moved to it mid-play (the forced retry). */
  const [nativeStartAt, setNativeStartAt] = useState<number | null>(null);
  useEffect(() => {
    setNativeStartAt(null);
  }, [streamUrl]);
  const nativeStartSeconds = nativeStartAt ?? carriedAt ?? progress?.resumeAt;

  /**
   * Attaches a re-prepared stream at the position the viewer was at.
   *
   * Each engine takes a position its own way: a conversion in its request
   * (`?t=`), mpv as `startSeconds`, the element as a seek once the new source
   * has loaded. A `?t=` on anything but a conversion is read by nothing — an
   * audio switch answered with an hls.js playlist began again from 0:00.
   */
  const attachAt = useCallback(
    (response: PlaybackStreamResponse, at: number) => {
      if (response.sessionId) {
        setNativeStartAt(null);
        setPlaybackOffset(at);
        setPrepared({ ...response, playbackUrl: atTime(response.playbackUrl, at) });
        return;
      }
      setPlaybackOffset(0);
      if (hasOwnSurface(response.capability?.requiredStrategy)) {
        setNativeStartAt(at > 0 && !liveRef.current ? at : null);
      } else if (at > 5) {
        // Same stream, new source on the element: `loadedmetadata` seeks to it.
        setCarriedPosition({ at, fromUrl: streamUrl, fromSrc: videoRef.current?.currentSrc ?? '' });
      }
      setPrepared(response);
    },
    [streamUrl]
  );
  const switchSourceKeepingPosition = useCallback(
    (source: TorrentResult) => {
      const at = currentPositionRef.current;
      setCarriedPosition(
        at > 5 && streamUrl ? { at, fromUrl: streamUrl, fromSrc: videoRef.current?.currentSrc ?? '' } : null
      );
      sourceSession?.onSelectSource(source);
    },
    [sourceSession, streamUrl]
  );

  useEffect(() => {
    const video = videoRef.current;
    const resumeAt = progress?.resumeAt;
    /*
     * Only on this stream's own metadata. `duration` alone still held the
     * previous source's length when the session moved on, so this ran once
     * against the outgoing element, marked the new stream resumed, and the
     * source that actually played started from 0:00.
     */
    if (!video || !resumeAt || duration <= 0 || metadataFor !== streamUrl) return;
    if (resumedRef.current === streamUrl) return;
    // A switch inside the player carries its own position; see above.
    if (carriedPositionRef.current) return;

    resumedRef.current = streamUrl;
    if (resumeAt < duration - 10) {
      video.currentTime = resumeAt;
      setResumeNotice(resumeAt);
    }
  }, [progress?.resumeAt, duration, metadataFor, streamUrl]);

  /**
   * "Resumed at 47:12 · Start over", for a few seconds.
   *
   * The resume itself is automatic — asking first would stop the film to ask a
   * question whose answer is nearly always yes. What the viewer needs is to
   * know it happened and a one-press way back to the start; after that the
   * notice is in the way and goes. It also goes the moment they seek, which is
   * them answering the question themselves.
   */
  const [resumeNotice, setResumeNotice] = useState<number | null>(null);
  useEffect(() => {
    if (resumeNotice === null) return;
    const timer = window.setTimeout(() => setResumeNotice(null), RESUME_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [resumeNotice]);
  useEffect(() => {
    setResumeNotice(null);
  }, [streamUrl]);
  // The native engine seeks itself from `startSeconds`; the notice follows its
  // first real frame rather than the element's metadata.
  const nativeResumeShown = useRef<string | null>(null);

  // --- controls ------------------------------------------------------------

  /**
   * Where a transport command should go.
   *
   * Three engines can hold the stream — the `<video>` element, mpv, or a
   * controlled external player — and every control has to ask the same question
   * or they disagree. Derived rather than stored, so it can never drift from
   * the state that actually decides it.
   */
  const togglePlayRaw = useCallback(() => {
    if (externalControl?.capability === 'full') {
      const nextPaused = isPlaying;
      setIsPlaying(!nextPaused);
      void window.cloudstream?.externalSetPaused(nextPaused);
      return;
    }
    if (isNativeEngine) {
      const nextPaused = isPlaying;
      setIsPlaying(!nextPaused);
      void window.cloudstream?.mpvSetPaused(nextPaused);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => undefined);
    else video.pause();
  }, [externalControl?.capability, isPlaying, isNativeEngine]);

  /**
   * Adult video under privacy (PRD §130). The verdict comes from the same
   * adult state as the posters; the hook pauses, hides and refuses to play
   * on whichever engine holds the stream, and resumes only what it paused.
   */
  const privacy = usePlaybackPrivacy({
    media: {
      title,
      originalTitle,
      episodeTitle,
      providerName: providerProvenance?.provider,
      url: progress?.mediaUrl,
    },
    itemKey: progress?.mediaUrl || title,
    video: videoRef,
    isNativeEngine,
    isPlaying,
    inFront: listening || !hidden,
    pause: () => {
      if (isPlaying) togglePlayRaw();
    },
    resume: () => {
      if (!isPlaying) togglePlayRaw();
    },
  });

  /**
   * The viewer's Play. On a protected video it reveals that video (and only
   * it) and plays; on a blocked one it does nothing. Media keys and the
   * background policy go through `controls` below, which never reveal.
   */
  const togglePlay = useCallback(() => {
    if (privacy.state === 'protected') privacy.requestPlay();
    else if (privacy.state === 'open') togglePlayRaw();
  }, [privacy.state, privacy.requestPlay, togglePlayRaw]);

  /**
   * Seeks, accounting for a remuxed stream having no seekable range.
   *
   * A fragmented MP4 produced live by ffmpeg carries no index, so setting
   * `currentTime` on it does nothing. Seeking is performed by restarting the
   * remux at the target time and remembering the offset, which is what keeps
   * the scrubber honest — the element always believes it is at zero.
   */
  const commitSeek = useCallback(
    ({ target, mode }: SeekRequest) => {
      currentPositionRef.current = target;
      if (liveRef.current && shakaRef.current === null && hlsRef.current === null) return;
      if (externalControl?.capability === 'full') {
        void window.cloudstream?.externalSeek(target, mode);
      } else if (isNativeEngine) {
        void window.cloudstream?.mpvSeek(target, mode);
      } else {
        const video = videoRef.current;
        if (video) {
          if (isConverted && prepared) {
            const seekAt = Math.max(0, Math.round(target * 100) / 100);
            offsetRef.current = seekAt;
            setPlaybackOffset(seekAt);
            const wasPlaying = !video.paused;
            video.src = atTime(prepared.playbackUrl, seekAt);
            video.load();
            if (wasPlaying) void video.play().catch(() => undefined);
          } else {
            video.currentTime = target;
          }
        }
      }
    },
    [externalControl?.capability, isNativeEngine, isConverted, prepared]
  );
  commitSeekRef.current = commitSeek;

  const seekTo = useCallback(
    (time: number, opts?: { scrubbing?: boolean; mode?: SeekMode }) => {
      if (liveRef.current && !rewindRef.current) return;
      seekControllerRef.current!.seekTo(Math.max(time, rewindRef.current?.start ?? 0), {
        isConverted,
        scrubbing: opts?.scrubbing,
        mode: opts?.mode,
        duration: durationRef.current,
        currentPosition: currentPositionRef.current,
      });
    },
    [isConverted]
  );

  useEffect(() => {
    const at = nativeStartSeconds;
    if (!isNativeEngine || !hasStartedPlayback || !at || at <= 0) return;
    if (nativeResumeShown.current === streamUrl) return;
    nativeResumeShown.current = streamUrl;
    setResumeNotice(at);
  }, [isNativeEngine, hasStartedPlayback, nativeStartSeconds, streamUrl]);

  const startOver = useCallback(() => {
    setResumeNotice(null);
    seekTo(0);
  }, [seekTo]);

  /** Seeks relative to where the last seek landed; returns where this one lands. */
  const seekBy = useCallback(
    (delta: number): number => {
      if (liveRef.current && !rewindRef.current) return currentPositionRef.current;
      if (rewindRef.current) delta = Math.max(delta, rewindRef.current.start - currentPositionRef.current);
      const decision = seekControllerRef.current!.seekBy(delta, {
        isConverted,
        duration: durationRef.current,
        currentPosition: currentPositionRef.current,
      });
      return decision.target;
    },
    [isConverted]
  );

  useEffect(() => {
    seekControllerRef.current?.reset();
  }, [streamUrl]);

  // --- live ----------------------------------------------------------------

  // The end of a broadcast's timeline is its live edge, and it moves.
  useEffect(() => {
    if (!live) return;
    const edge = liveWindow?.edge ?? 0;
    setDuration(edge);
    durationRef.current = edge;
  }, [live, liveWindow]);

  useEffect(() => {
    if (!live || !shakaRef.current) return;
    const timer = window.setInterval(() => setLiveWindow(shakaRef.current?.seekRange() ?? null), 2000);
    return () => window.clearInterval(timer);
  }, [live, prepared]);

  // Without a window, how far behind the viewer is can only be how long they paused.
  useEffect(() => {
    if (!live || isPlaying || !hasStartedPlayback) return;
    const since = Date.now();
    return () => setPausedSeconds((before) => before + (Date.now() - since) / 1000);
  }, [live, isPlaying, hasStartedPlayback]);

  /** Opens the same stream again; a broadcast then starts at its live edge. */
  const restartStream = useCallback(() => {
    skippedFor.current = null;
    forcedFor.current = null;
    recoveryBudget.current = EMPTY_BUDGET;
    setError(null);
    setPausedSeconds(0);
    setIsWaitingForBuffer(false);
    setIsMpvBuffering(false);
    setRestarts((count) => count + 1);
  }, []);

  const goLive = () => {
    const video = videoRef.current;
    if (video && liveWindow && !isNativeEngine) {
      seekTo(hlsRef.current?.liveSyncPosition ?? liveWindow.edge);
      void video.play().catch(() => undefined);
    } else restartStream();
  };

  const reconnectTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(reconnectTimer.current), [streamUrl]);

  /** A broadcast that ends, stalls or fails: the same stream again, then the channel's next one. */
  const onLiveBreak = useEffectEvent((reason: string) => {
    if (!live || !navigator.onLine) return;
    const { waitMs, breaks } = reconnects(liveBreaks.current, Date.now());
    liveBreaks.current = breaks;
    if (waitMs !== null) {
      setError(null);
      setIsWaitingForBuffer(true);
      window.clearTimeout(reconnectTimer.current);
      reconnectTimer.current = window.setTimeout(restartStream, waitMs);
    } else if (skipRef.current) skipRef.current(reason);
    else setError('This channel is not answering.');
  });

  useEffect(() => {
    const video = videoRef.current;
    if (!live || !video) return;
    const onEnded = () => onLiveBreak('The channel stopped sending.');
    video.addEventListener('ended', onEnded);
    return () => video.removeEventListener('ended', onEnded);
  }, [live]);

  const nativeEnded = isNativeEngine && nativeSnapshot?.state === 'ended';
  useEffect(() => {
    if (live && nativeEnded) onLiveBreak('The channel stopped sending.');
  }, [live, nativeEnded]);

  const onNoLiveStart = useEffectEvent(() => {
    const reason = 'This stream is too slow to play.';
    if (skipRef.current) skipRef.current(reason);
    else setError(reason);
  });
  const awaitingLiveStart = live && prepared?.ok === true && !hasStartedPlayback && !error;
  useEffect(() => {
    if (!awaitingLiveStart) return;
    const timer = window.setTimeout(() => onNoLiveStart(), LIVE_START_MS);
    return () => window.clearTimeout(timer);
  }, [awaitingLiveStart, prepared]);

  useEffect(() => {
    if (!live || !hasStartedPlayback || !(isWaitingForBuffer || isMpvBuffering)) return;
    const timer = window.setTimeout(() => onLiveBreak('The channel stopped sending.'), LIVE_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [live, hasStartedPlayback, isWaitingForBuffer, isMpvBuffering]);

  useEffect(() => {
    return () => {
      seekControllerRef.current?.reset();
      if (clickTimerRef.current) clearTimeout(clickTimerRef.current);
    };
  }, []);

  /**
   * Floating playback: native Picture-in-Picture, the window pin, and the
   * background policy, in one place.
   *
   * Declared after the transport helpers because it needs them — a PiP window
   * and the keyboard's media keys both drive playback through the Media Session
   * handlers this installs, and wiring those to anything other than the same
   * `togglePlay`/`seekTo` the on-screen controls use is how two sets of
   * controls come to disagree about whether the film is paused.
   */
  const floating = useFloatingPlayer({
    video: videoRef,
    isFloating: !listening && (mini || hidden),
    mode: floatingMode,
    backgroundPlayback,
    isNativeEngine,
    playBlocked: privacy.state !== 'open',
    // The OS media overlay shows this record: nothing identifying while protected.
    metadata: mediaSessionRecord(privacy.state, {
      title,
      subtitle: liveStreamTitle || episodeTitle,
      artwork: progress?.posterUrl || series?.posterUrl,
    }),
    controls: {
      play: () => {
        if (!isPlaying && privacy.state === 'open') togglePlayRaw();
      },
      pause: () => {
        if (isPlaying) togglePlayRaw();
      },
      seekBy,
      seekTo,
    },
  });

  // Picture-in-Picture draws raw frames, which CSS cannot blur: leave it.
  useEffect(() => {
    if (privacy.state !== 'open' && floating.isPip) void floating.exitPip();
  }, [privacy.state, floating.isPip, floating.exitPip]);

  const onSilenced = useEffectEvent(() => {
    if (listening && isPlaying) togglePlayRaw();
  });
  useEffect(() => {
    if (silenced) onSilenced();
  }, [silenced]);

  const toggleFullscreen = useCallback(() => {
    void toggleWindowFullScreen().then(fullScreen => {
      if (fullScreen !== undefined) fullscreenOwnedRef.current = fullScreen;
    });
  }, []);

  useEffect(() => {
    // Fullscreen transitions move the bars out from under the cursor without
    // reliably firing `mouseleave`; clear hover and restart any active idle
    // countdown for the new mode's timeout without forcing hidden controls open.
    setIsHoveringControls(false);
    if (controlsVisibleRef.current) {
      lastActivity.current = Date.now();
    }
    if (!isFullscreen) {
      // Left by any route — Esc, F11, the menu — so nothing is ours to give back.
      fullscreenOwnedRef.current = false;
    }
  }, [isFullscreen]);

  // Mini, hidden or gone: give back the fullscreen this player took, and only that.
  useEffect(() => {
    if ((mini || hidden || listening) && fullscreenOwnedRef.current) {
      fullscreenOwnedRef.current = false;
      setWindowFullScreen(false);
    }
  }, [mini, hidden, listening]);
  useEffect(
    () => () => {
      if (fullscreenOwnedRef.current) setWindowFullScreen(false);
    },
    []
  );

  /**
   * Volume, mute and speed, remembered across media and across restarts.
   *
   * These are properties of the *viewer*, not of the film — someone who watches
   * at 40% because the flat is quiet expects that to hold when the next episode
   * starts, and re-dragging the slider on every title is the kind of small
   * friction that makes an app feel unfinished. So they are loaded once on mount
   * and written back when they change.
   *
   * Two details that would otherwise bite:
   *
   * - The load is **applied through the same ref the attach effect reads**, so a
   *   source that attaches before the preference arrives still gets it. Setting
   *   only the React state would leave the first few seconds at full volume,
   *   which is the one moment a remembered volume most needs to be right.
   * - Writes are debounced. Dragging the volume slider fires a change per pixel,
   *   and each one is a datastore write behind an IPC round trip.
   */
  const preferencesLoaded = useRef(false);

  /**
   * How subtitles are drawn, held in state because `::cue` cannot be styled
   * inline — the rules live in the stylesheet and read these as custom
   * properties off the player root.
   */
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>(DEFAULT_SUBTITLE_STYLE);
  const [controlsLift, setControlsLift] = useState(0);
  const [mpvOpenCount, setMpvOpenCount] = useState(0);

  /**
   * Chromium resolves `video::cue` custom properties against the document,
   * not reliably against the player root, so the tokens are mirrored onto
   * `:root` while a player is mounted and withdrawn when it goes.
   */
  useEffect(() => {
    const root = document.documentElement.style;
    const vars = subtitleCssVariables(subtitleStyle);
    for (const [name, value] of Object.entries(vars)) root.setProperty(name, value);

    let styleTag = document.getElementById('cs3-cue-dynamic-style') as HTMLStyleElement | null;
    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = 'cs3-cue-dynamic-style';
      document.head.appendChild(styleTag);
    }

    const shadow =
      subtitleStyle.background === 'outline'
        ? '-1px -1px 2px #000, 1px -1px 2px #000, -1px 1px 2px #000, 1px 1px 2px #000'
        : subtitleStyle.background === 'shadow'
          ? '0 2px 4px rgba(0, 0, 0, 0.9)'
          : 'none';
    const bgColor = vars['--cue-bg'];
    const lineHeight = vars['--cue-line-height'] ?? '1.3';
    const textAlign = vars['--cue-align'] ?? 'center';

    styleTag.textContent = `
      .player video::cue,
      video::cue {
        font-size: calc(1.35rem * ${subtitleStyle.scale}) !important;
        color: ${subtitleStyle.color} !important;
        background-color: ${bgColor} !important;
        background: ${bgColor} !important;
        text-shadow: ${shadow} !important;
        font-weight: ${subtitleStyle.weight === 'bold' ? '700' : '400'} !important;
        line-height: ${lineHeight} !important;
        text-align: ${textAlign} !important;
        white-space: normal !important;
        padding: 0.1em 0.35em !important;
      }
      .player video::-webkit-media-text-track-container {
        transform: translateY(min(-${subtitleStyle.position}%, calc(-1 * var(--player-cue-clearance, 0px)))) !important;
      }
      .player video::-webkit-media-text-track-display {
        line-height: ${lineHeight} !important;
      }
    `;

    return () => {
      for (const name of Object.keys(vars)) root.removeProperty(name);
      const tag = document.getElementById('cs3-cue-dynamic-style');
      if (tag) tag.remove();
    };
  }, [subtitleStyle]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const stored = await window.cloudstream?.getPlayerPreferences();
      if (cancelled || !stored?.ok) {
        preferencesLoaded.current = true;
        return;
      }
      const preferences = stored.preferences;
      // Clamped on the way in: this is the one volume that comes from a file
      // rather than from a control, so it is the one that can be anything.
      // `startingAudio` also applies the "start muted" choice (#52).
      const start = startingAudio(preferences);
      audioSettings.current = start;
      setVolume(start.volume);
      setIsMuted(start.muted);
      setSpeed(preferences.speed);
      if (preferences.subtitleLanguage) preferredSubtitleLanguage.current = preferences.subtitleLanguage;
      // An empty stored language is an explicit "Off", not an absence of choice.
      subtitlesOff.current = preferences.subtitleLanguage === '';
      if (preferences.audioLanguage) preferredAudioLanguage.current = preferences.audioLanguage;
      setFloatingMode(preferences.floatingMode ?? 'mini');
      setBackgroundPlayback(preferences.backgroundPlayback ?? 'continue');
      setFloatWhenAway(preferences.floatWhenAway !== false);
      setAudioExpanded(preferences.audioExpanded === true);
      setSkipMode(preferences.skipSegments ?? DEFAULT_SKIP_MODE);
      const action = preferences.wheelAction === 'seek' ? 'seek' : 'volume';
      setWheelAction(action);
      wheelActionRef.current = action;
      setSubtitleStyle(subtitleStyleFromPreferences(preferences));
      preferencesLoaded.current = true;
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = window.cloudstream?.onPlayerPreferencesChanged?.((prefs) => {
      setSubtitleStyle(subtitleStyleFromPreferences(prefs));
      if (prefs.floatingMode) setFloatingMode(prefs.floatingMode);
      if (prefs.backgroundPlayback) setBackgroundPlayback(prefs.backgroundPlayback);
      if (typeof prefs.floatWhenAway === 'boolean') setFloatWhenAway(prefs.floatWhenAway);
      if (prefs.skipSegments) setSkipMode(prefs.skipSegments);
      if (prefs.wheelAction) {
        const action = prefs.wheelAction === 'seek' ? 'seek' : 'volume';
        setWheelAction(action);
        wheelActionRef.current = action;
      }
      if (prefs.audioLanguage) preferredAudioLanguage.current = prefs.audioLanguage;
      if (prefs.subtitleLanguage) {
        preferredSubtitleLanguage.current = prefs.subtitleLanguage;
        subtitlesOff.current = false;
      } else if (prefs.subtitleLanguage === '') {
        subtitlesOff.current = true;
      }
    });
    return () => {
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    // Never write before the load has landed, or the defaults this component
    // starts with would overwrite the stored values on every mount.
    if (!preferencesLoaded.current) return;
    const timer = window.setTimeout(() => {
      void window.cloudstream?.setPlayerPreferences({ volume, muted: isMuted, speed });
    }, 400);
    return () => window.clearTimeout(timer);
  }, [volume, isMuted, speed]);

  /**
   * The languages the viewer keeps choosing, remembered as a *preference*
   * rather than as a track number.
   *
   * A track index means nothing across files — audio track 2 is the Hindi dub on
   * one release and the director's commentary on another — so restoring the
   * index would confidently select the wrong thing. The language is the part
   * that carries over, and it is matched against whatever the next file happens
   * to contain.
   */
  const preferredAudioLanguage = useRef<string | null>(null);
  const preferredSubtitleLanguage = useRef<string | null>(null);
  const subtitlesOff = useRef(false);

  /**
   * The tracks chosen the last time *this* title and episode played.
   *
   * Narrower than the global language preference above and wins over it: the
   * viewer who watches most things in English but this one series in its
   * Hindi dub with English subtitles should get exactly that back on resume.
   * Read from the played-source record, which is keyed the way it is written.
   */
  const titlePreferences = useRef<PlaybackPreferences | null>(null);
  /** The source that played this title/episode last time, for the source list's "played before". */
  const [rememberedSource, setRememberedSource] = useState<StoredSource | null>(null);
  const currentTrackChoices = useRef<PlaybackPreferences | null>(null);
  /**
   * The audio language picked in this player for this title, if any.
   *
   * Outranks everything else for the rest of the title: a source switch, a
   * resolution change and a retry all re-prepare, and each of them used to
   * read the stored per-title language instead, putting the viewer back on
   * the audio they had just switched away from.
   */
  const audioChoice = useRef<string | null>(null);
  useEffect(() => {
    titlePreferences.current = playbackPreferences ?? null;
    currentTrackChoices.current = null;
    audioChoice.current = null;
    setRememberedSource(null);
    if (!title || playbackPreferences) return;
    let cancelled = false;
    void window.cloudstream
      ?.getPlayedSource?.(canonicalKey(title, progress?.year), progress?.season, progress?.episode)
      .then((response) => {
        if (cancelled) return;
        titlePreferences.current = response?.record?.preferences ?? null;
        setRememberedSource(response?.record?.source ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [title, progress?.year, progress?.season, progress?.episode, playbackPreferences]);

  /**
   * The audio language to ask the engine for: this session's pick, then a
   * pick stored for this title, then the language the viewer keeps choosing.
   * The stream's default is what plays only when none of these exists.
   */
  const wantedAudioLanguage = (): string | undefined =>
    pickAudioLanguage(audioChoice.current, titlePreferences.current, preferredAudioLanguage.current);

  /** Which row in the list is the release that played last time, if it is there. */
  const rememberedHash = useMemo(() => {
    if (!rememberedSource || !sourceSession) return undefined;
    return sourceSession.sources.find((candidate) => matchesRelease(rememberedSource, candidate))?.infoHash;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rememberedSource, sourceSession?.sources]);

  const { active: incognito } = usePrivacy();

  /**
   * A record of the *previous* engine says nothing about the next one.
   *
   * Handing over to VLC, coming back, or opening a new mpv process each starts a
   * player that has never been told anything. Keeping the old record would make
   * the suppression below skip the one push that matters — the first — and the
   * new engine would play at whatever level it defaulted to while the slider
   * showed something else.
   */
  useEffect(() => {
    engineAudio.current = null;
  }, [isNativeEngine, externalControl?.capability]);

  useEffect(() => {
    // Also the single place the ref is kept current, so a newly attached element
    // starts at the volume the viewer last chose rather than at 1.0.
    audioSettings.current = { volume, muted: isMuted };

    /**
     * Volume, mute and speed follow the stream wherever it is playing.
     *
     * Applied to *every* engine rather than to whichever is active, because the
     * element keeps its own value for when playback comes back to it — a
     * handoff to VLC and back should not restore the volume to 100%.
     */
    const external = externalControl?.capability === 'full';
    if (external || isNativeEngine) {
      const percent = toEnginePercent(volume);
      const held = engineAudio.current;
      // Nothing to say if the engine is the one that just told us this. See
      // `engineAudio` — echoing it back is what fought the viewer's own drag in
      // mpv's window.
      const alreadyThere =
        held !== null && held.volume === percent && held.muted === isMuted && held.speed === speed;

      if (!alreadyThere) {
        markAudioEcho();
        adoptEngineAudio(percent, isMuted, speed);
        if (external) {
          void window.cloudstream?.externalSetVolume(percent);
          void window.cloudstream?.externalSetMuted(isMuted);
          void window.cloudstream?.externalSetSpeed(speed);
        } else {
          void window.cloudstream?.mpvSetVolume(percent);
          void window.cloudstream?.mpvSetMuted(isMuted);
          void window.cloudstream?.mpvSetSpeed(speed);
        }
      }
    }

    const video = videoRef.current;
    if (!video) return;
    // Clamped, and this is the assignment that used to crash the player: the
    // setter throws `IndexSizeError` outside [0,1], and both engines above can
    // report a boosted level above unity. See `clampVolume`.
    video.volume = clampVolume(volume);
    video.muted = isMuted;
    video.playbackRate = speed;
  }, [
    volume,
    isMuted,
    speed,
    externalControl?.capability,
    isNativeEngine,
    markAudioEcho,
    adoptEngineAudio,
  ]);

  /**
   * Controls visibility.
   *
   * Expressed as a pure state machine (`controlsVisibility.ts`) polled on a
   * single timer rather than overlapping `setTimeout` chains:
   * - Zero-delta synthetic `mousemove` events (dispatched when hiding controls
   *   or toggling `cursor: none`) are ALWAYS ignored, whether controls are
   *   visible or hidden.
   * - Fullscreen uses a shorter inactivity timeout than windowed mode (both the
   *   viewer's to change), and hides the cursor once controls disappear.
   * - Two-tier pinning: `forcePinned` (errors, open panels/menus, active drag,
   *   windowed docked layout) always forces controls visible; paused state and
   *   keyboard `:focus-visible` hold already-visible controls open without
   *   forcing hidden controls to reveal (quiet Spacebar / double-click).
   */
  const lastPointer = useRef<PointerPosition | null>(null);
  const lastActivity = useRef<number>(Date.now());
  const pointerInside = useRef(true);
  const controlsVisibleRef = useRef(controlsVisible);
  controlsVisibleRef.current = controlsVisible;

  const hasOpenPanel =
    panelOpen ||
    sourcePanelOpen ||
    subtitlePanelOpen ||
    downloadPanelOpen ||
    skipTimesOpen;
  const effectiveDedicatedControls = !mini && !isFullscreen && dedicatedControls;

  const visibilityNow = evaluateControlsVisibility({
    controlsVisible,
    isPlaying,
    isFullscreen,
    dedicatedControls,
    isMini: mini,
    hasError: Boolean(error),
    hasOpenPanel,
    hasOpenMenu: activeMenuCount > 0,
    isInteracting,
    isHoveringControls,
    hideDelays,
    hasVisibleFocusInControls: false,
    pointerInside: pointerInside.current,
    lastActivityAt: lastActivity.current,
    now: lastActivity.current,
  });
  const showPlayerControls = visibilityNow.showControls;
  const hidePlayerCursor = visibilityNow.hideCursor;

  useEffect(() => {
    if (!isNativeEngine) return;
    const lift = nativeEmbedded && !effectiveDedicatedControls && !mini && showPlayerControls ? controlsLift : 0;
    void window.cloudstream?.mpvSetSubtitleStyle?.(subtitleMpvProperties({
      ...subtitleStyle,
      position: Math.max(subtitleStyle.position, lift),
    }));
  }, [isNativeEngine, nativeEmbedded, effectiveDedicatedControls, mini, showPlayerControls, controlsLift, subtitleStyle, mpvOpenCount]);

  useEffect(() => {
    if (isNativeEngine && mpvOpenCount > 0) void window.cloudstream?.mpvSetVideoScaling(aspect);
  }, [isNativeEngine, aspect, mpvOpenCount]);

  const visibilityStateRef = useRef({
    controlsVisible,
    isPlaying,
    isFullscreen,
    dedicatedControls,
    isMini: mini,
    hasError: Boolean(error),
    hasOpenPanel,
    hasOpenMenu: activeMenuCount > 0,
    isInteracting,
    isHoveringControls,
    hideDelays,
  });
  visibilityStateRef.current = {
    controlsVisible,
    isPlaying,
    isFullscreen,
    dedicatedControls,
    isMini: mini,
    hasError: Boolean(error),
    hasOpenPanel,
    hasOpenMenu: activeMenuCount > 0,
    isInteracting,
    isHoveringControls,
    hideDelays,
  };

  // Force-pinned conditions (errors, open panels/menus, active drag, windowed
  // docked layout) reveal controls immediately; releasing them starts a fresh
  // inactivity countdown so controls never snap away at 0 ms.
  const prevForcePinnedRef = useRef(visibilityNow.forcePinned);
  useEffect(() => {
    if (visibilityNow.forcePinned) {
      setControlsVisible(true);
      lastActivity.current = Date.now();
    } else if (prevForcePinnedRef.current && controlsVisibleRef.current) {
      lastActivity.current = Date.now();
    }
    prevForcePinnedRef.current = visibilityNow.forcePinned;
  }, [visibilityNow.forcePinned]);

  // When playback resumes while controls are already visible, start the idle
  // countdown cleanly from resume instead of snapping off at 0 ms.
  const prevPlayingRef = useRef(isPlaying);
  useEffect(() => {
    if (!prevPlayingRef.current && isPlaying && controlsVisibleRef.current) {
      lastActivity.current = Date.now();
    }
    prevPlayingRef.current = isPlaying;
  }, [isPlaying]);

  // Refresh the countdown when the pointer leaves the control bar while visible,
  // and ensure hover state cannot stick once controls hide.
  const prevHoveringRef = useRef(isHoveringControls);
  useEffect(() => {
    if (prevHoveringRef.current && !isHoveringControls && controlsVisibleRef.current) {
      lastActivity.current = Date.now();
    }
    prevHoveringRef.current = isHoveringControls;
  }, [isHoveringControls]);

  useEffect(() => {
    if (!showPlayerControls && isHoveringControls) {
      setIsHoveringControls(false);
    }
  }, [showPlayerControls, isHoveringControls]);

  const revealControls = useCallback((event?: React.MouseEvent | MouseEvent) => {
    if (event) {
      const native = ((event as React.MouseEvent).nativeEvent ?? event) as MouseEvent;
      const { real, next } = isRealPointerMove(
        {
          movementX: native.movementX,
          movementY: native.movementY,
          clientX: native.clientX,
          clientY: native.clientY,
        },
        lastPointer.current
      );
      lastPointer.current = next;
      // Ignore synthetic zero-delta events whether controls are visible OR hidden.
      if (!real) return;
    }
    pointerInside.current = true;
    lastActivity.current = Date.now();
    setControlsVisible(true);
  }, []);

  const handleControlsFocusCapture = useCallback((e: React.FocusEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('.player__top, .player__controls')) {
      revealControls();
    }
  }, [revealControls]);

  /**
   * The single place the controls are allowed to hide.
   *
   * Polled rather than scheduled, so there is exactly one decision-maker and no
   * pending timer can fire against state that has since changed.
   */
  useEffect(() => {
    const timer = window.setInterval(() => {
      const s = visibilityStateRef.current;
      if (!s.controlsVisible) return;
      const doc = playerElement()?.ownerDocument;
      const focused = doc?.activeElement;
      const hasVisibleFocusInControls = Boolean(
        focused?.matches(':focus-visible') && focused.closest('.player__top, .player__controls')
      );
      const hasOpenMediaPopover = Boolean(doc?.querySelector('[data-popover][data-on-media]'));
      const decision = evaluateControlsVisibility({
        ...s,
        hasOpenMenu: s.hasOpenMenu || hasOpenMediaPopover,
        hasVisibleFocusInControls,
        pointerInside: pointerInside.current,
        lastActivityAt: lastActivity.current,
        now: Date.now(),
      });
      if (decision.shouldAutoHide) {
        setControlsVisible(false);
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [playerElement]);

  const handlePlayerEnter = useCallback((e?: React.MouseEvent) => {
    pointerInside.current = true;
    if (e) {
      lastPointer.current = { x: e.clientX, y: e.clientY };
    }
    lastActivity.current = Date.now();
    setControlsVisible(true);
  }, []);

  const handlePlayerLeave = useCallback(() => {
    pointerInside.current = false;
    lastPointer.current = null;
    setIsHoveringControls(false);
  }, []);

  const handleSurfaceClick = useCallback((_e: React.MouseEvent) => {
    if (panelOpen || sourcePanelOpen || subtitlePanelOpen || downloadPanelOpen || skipTimesOpen) {
      setSkipTimesOpen(false);
      setPanelOpen(false);
      setSourcePanelOpen(false);
      setSubtitlePanelOpen(false);
      setDownloadPanelOpen(false);
      return;
    }

    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
      return;
    }

    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      playerElement()?.focus({ preventScroll: true });
      togglePlay();
    }, 220);
  }, [panelOpen, sourcePanelOpen, subtitlePanelOpen, downloadPanelOpen, skipTimesOpen, playerElement, togglePlay]);

  const handleSurfaceDoubleClick = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    playerElement()?.focus({ preventScroll: true });
    toggleFullscreen();
  }, [playerElement, toggleFullscreen]);

  /** A subtitle line dropped somewhere on the picture: shown at once, then stored. */
  const handleSubtitlePlaced = useCallback((placement: SubtitlePlacement) => {
    setSubtitleStyle((current) => ({ ...current, position: placement.lift, positionX: placement.x }));
    void window.cloudstream?.setPlayerPreferences({
      subtitlePosition: placement.lift,
      subtitlePositionX: placement.x,
    });
    revealControls();
  }, [revealControls]);

  // --- seek bar interaction ------------------------------------------------

  const timeFromPointer = useCallback(
    (clientX: number): number | null => {
      const bar = seekBarRef.current;
      if (!bar || !duration) return null;
      const rect = bar.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      return lineStart + ratio * (duration - lineStart);
    },
    [duration, lineStart]
  );

  const onSeekHover = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (nativeStandalone) return;
      const time = timeFromPointer(e.clientX);
      if (time === null) return;
      const rect = seekBarRef.current!.getBoundingClientRect();
      setHoverTime(time);
      setHoverX(e.clientX - rect.left);
      requestPreview(time);
    },
    [nativeStandalone, timeFromPointer, requestPreview]
  );

  const onSeekLeave = useCallback(() => {
    setHoverTime(null);
    clearPreview();
  }, [clearPreview]);

  const onSeekClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const time = timeFromPointer(e.clientX);
      if (time !== null) {
        seekTo(time, { mode: 'exact' });
        if (isConverted) seekControllerRef.current?.flush();
      }
    },
    [isConverted, timeFromPointer, seekTo]
  );

  const finishScrub = useCallback(
    (clientX?: number) => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      setIsInteracting(false);
      const finalTime =
        (clientX !== undefined ? timeFromPointer(clientX) : null) ?? scrubbingTimeRef.current;
      scrubbingTimeRef.current = null;
      setScrubbingTime(null);
      if (finalTime !== null && (isConverted || scrubMovedRef.current)) {
        seekTo(finalTime, { mode: 'exact' });
        seekControllerRef.current?.flush();
      }
      playerElement()?.focus({ preventScroll: true });
    },
    [isConverted, playerElement, seekTo, timeFromPointer]
  );

  /**
   * True only when playback is legitimately waiting for data to arrive:
   * 1. Initial startup: before playback has begun, when a torrent stream is
   *    gathering enough leading pieces from peers to start.
   * 2. Mid-stream stall: playback has started, is not paused by the user,
   *    but the engine (HTML5 video or MPV) has stalled waiting for buffer.
   *
   * NEVER true when the player is actively delivering playback (isPlaying is true
   * and not stalled), or when the user has intentionally paused the video.
   */
  const isBuffering = useMemo(() => {
    // Asked to play and no frame yet: without this the screen is black and silent.
    if (!hasStartedPlayback && isPlaying && !isNativeEngine && prepared?.ok && !error) {
      return true;
    }

    // If actively playing and not stalled, we are delivering frames — NEVER show buffer overlay
    if (isPlaying && !isWaitingForBuffer && !isMpvBuffering) {
      return false;
    }

    // If an error occurred or no streamUrl, no buffering overlay
    if (error || !streamUrl) {
      return false;
    }

    // Mid-stream stall while playing
    if (hasStartedPlayback) {
      if (isNativeEngine) {
        return isMpvBuffering;
      }
      return isWaitingForBuffer;
    }

    // Initial startup buffering: only before playback has started delivering
    if (!hasStartedPlayback && currentTime === 0 && !isPlaying) {
      return Boolean(stats && !stats.isPlayable && !stats.error);
    }

    return false;
  }, [
    isPlaying,
    isWaitingForBuffer,
    isMpvBuffering,
    error,
    streamUrl,
    hasStartedPlayback,
    isNativeEngine,
    currentTime,
    stats,
    prepared,
  ]);

  /**
   * True while the session is still producing a stream.
   *
   * This overlay outranks the buffering one: with no picture behind it yet,
   * "buffering from peers" would be describing a swarm that has not been chosen.
   */
  const isResolving = Boolean(sourceSession && sourceSession.phase !== 'playing');

  /**
   * True between having a URL and knowing what is inside it.
   *
   * Ranked below `isResolving`: a session that has not produced a source yet has
   * nothing to inspect, and saying "inspecting media" over a running search
   * would describe the wrong step.
   */
  const isInspecting = Boolean(streamUrl) && !prepared && !isResolving && !switchingTo;

  /**
   * Whether to say what the engine is doing to this stream.
   *
   * Only while nothing is on screen yet: once frames are decoding the viewer can
   * see it working, and a caption explaining a remux over a playing film is
   * noise.
   */
  /**
   * `capability.explanation` names the demuxer, the codec and what was copied
   * versus re-encoded — the one sentence that makes a compatibility decision
   * reviewable, and meaningless to somebody who pressed play on a film. It is
   * developer-only rather than reworded: there is no shorter true version of
   * "matroska,webm cannot be demuxed by the browser; EAC3 audio has no decoder
   * here", and a vaguer one would be a caption over a working picture.
   */
  const showStrategyNote =
    isDeveloper && Boolean(prepared?.sessionId) && !error && currentTime === 0 && !isResolving;

  // A switch that has landed clears the row spinner; comparing against the
  // session's active hash avoids leaving it spinning when the start failed.
  const sourceSessionPhase = sourceSession?.phase;
  const sourceSessionActiveInfoHash = sourceSession?.activeInfoHash;
  useEffect(() => {
    if (!sourceSessionPhase) return;
    if (sourceSessionPhase === 'playing' || sourceSessionPhase === 'error') {
      setPendingSourceHash(null);
    }
  }, [sourceSessionPhase, sourceSessionActiveInfoHash]);

  const effectiveTime = scrubbingTime !== null ? scrubbingTime : currentTime;
  // mpv reads the file itself; for the others it is what ffprobe found.
  const chapters =
    (isNativeEngine && nativeSnapshot?.url === prepared?.playbackUrl ? nativeSnapshot?.chapters : undefined) ??
    capability?.metadata?.chapters ??
    NO_CHAPTERS;
  // A file opened from disk has only its name.
  const isEpisode = Boolean(currentEpisode || episodeTitle) || progress?.episode !== undefined || /\bS\d{1,2}E\d{1,3}\b/i.test(title);
  // Asked only once it plays, so that it never makes a start slower.
  const skipWork =
    hasStartedPlayback && !live
      ? {
          imdbId: subtitleContext?.imdbId,
          title,
          year: progress?.year,
          season: subtitleContext?.season ?? progress?.season,
          episode: subtitleContext?.episode ?? progress?.episode,
          downloadId: infoHash?.startsWith('download:') ? infoHash.slice('download:'.length) : undefined,
        }
      : null;
  const [segmentMarks, markSegment] = useSegmentMarks(
    skipWork && duration > 0 && skipMode !== 'off' ? { ...skipWork, isEpisode, durationSeconds: Math.round(duration) } : null
  );
  const { offer: skipOffer, segments, nextIn } = useSkipSegment({
    chapters,
    marks: segmentMarks,
    duration: live ? 0 : duration,
    time: currentTime,
    isEpisode,
    mode: skipMode,
    streamUrl,
    work: skipWork,
    seekTo,
    playNext: nextEpisode && onSelectEpisode && !upNextDismissed ? () => onSelectEpisode(nextEpisode) : undefined,
  });
  /** What the preview calls the moment under the pointer: the file's own name for it, else the part it is in. */
  const hoverPart = hoverTime === null ? null : segmentAt(segments, hoverTime);
  const hoverName = hoverTime === null ? undefined : (chapterAt(chapters, hoverTime)?.title ?? (hoverPart && SEGMENT_NAMES[hoverPart.kind]));
  const progressPercent =
    duration > lineStart ? Math.min(100, Math.max(0, ((effectiveTime - lineStart) / (duration - lineStart)) * 100)) : 0;

  /** Read when a stream is prepared, not a reason to prepare it again. */
  const resumeAtRef = useRef(progress?.resumeAt);
  resumeAtRef.current = progress?.resumeAt;

  /**
   * Inspects the stream and opens whatever it needs, before anything plays.
   *
   * One call, one answer, and the answer is what gets attached. The version this
   * replaced probed *beside* playback and had four ways to lose the race; the
   * ordering is now structural rather than something every code path has to
   * remember.
   */
  useEffect(() => {
    if (!streamUrl) return;

    let cancelled = false;
    setConverting(false);
    setPrepared(null);

    void (async () => {
      const response = await preparation.start(window.cloudstream, {
        url: streamUrl,
        headers: sourceConfig.headers,
        isM3u8: mimeType === 'application/x-mpegURL',
        isDash: sourceConfig.isDash,
        // What the provider said about encryption, which outranks the probe —
        // and arrives before it, so an encrypted stream is never sent to
        // ffprobe to be misdiagnosed as a corrupt file.
        drm: sourceConfig.drm,
        hasExternalAudio: sourceConfig.hasExternalAudio,
        provider: providerProvenance?.provider,
        // The language the viewer keeps choosing, so the engine plans *that* track
        // (remuxing it in where the browser cannot pick it) rather than the default.
        preferredAudioLanguage: wantedAudioLanguage(),
        // Sound never opens mpv's window: what the app cannot play it converts.
        avoidNativeEngine: heard.current.listening,
      });
      if (cancelled || !response) return;

      setAudioNeedsComponents(Boolean(response.needsComponents));
      conversionSession.current = response.sessionId;

      /*
       * A clip the probe already measured is skipped before it is attached, as
       * the after-start check below would skip it a few seconds in. Only where
       * a skip goes somewhere: without a session the after-start check says so.
       */
      const clip = skipRef.current
        ? wrongMediaBeforePlay({
            sourceSeconds: response.capability?.metadata?.durationSeconds,
            soundSeconds: response.capability?.metadata?.soundSeconds,
            expectedSeconds: expectedSecondsRef.current,
          })
        : null;
      if (clip) {
        sanityCheckedFor.current = streamUrl;
        notify('That source was not the title — trying the next one', 'info');
        tellWrongMedia();
        skipRef.current?.(clip, 'confirmed-mismatch');
        return;
      }

      /**
       * The engine's pick, overridden by the language the viewer keeps choosing.
       *
       * `decideStrategy` selects from the file's own default, which is right
       * for a first play and wrong for someone who has said "Hindi" on the last
       * six episodes. The remembered *language* is matched against this file's
       * tracks, so it degrades to the engine's choice whenever the release does
       * not carry it — which is the correct outcome, not a failure.
       */
      const tracks = response.capability?.metadata?.audio ?? [];
      const wantedAudio = wantedAudioLanguage();
      const remembered = wantedAudio
        ? tracks.find((track) => track.language === wantedAudio)
        : undefined;
      /*
       * Where the engine chose the track itself — it remuxes or converts the
       * bytes, or hands over a file whose default it confirmed — the menu shows
       * *that* track. Showing the remembered language regardless was the menu
       * saying "Hindi" over English audio. Only hls.js renditions and mpv pick
       * tracks after this, and they keep the remembered one as their target.
       */
      const strategy = response.capability?.requiredStrategy;
      const engineChoseTrack =
        (strategy !== 'HLS_NATIVE' && !hasOwnSurface(strategy)) ||
        // hls.js plays the first of in-segment languages and cannot be told otherwise.
        Boolean(response.capability?.metadata?.audioMuxedInSegments);
      const preferred = engineChoseTrack
        ? response.capability?.transformationPlan.selectedAudioIndex ?? -1
        : remembered?.index ?? response.capability?.transformationPlan.selectedAudioIndex ?? -1;
      if (preferred >= 0) setSelectedAudioIndex(preferred);

      /*
       * A conversion begins where the viewer is. Its output has no index, so
       * nothing can seek into it once attached: the resume effect's
       * `currentTime = resumeAt` did nothing there, and a resumed episode
       * started again at 0:00. The position travels in the request instead,
       * as a seek does — and it is decided here, once, for the resume effect
       * and the carried position alike.
       */
      let startAt = 0;
      if (response.ok && response.sessionId) {
        const carried = carriedPositionRef.current;
        const carriedFrom = carried && carried.fromUrl !== streamUrl ? carried.at : undefined;
        const resumeFrom = resumedRef.current === streamUrl ? undefined : resumeAtRef.current;
        startAt = conversionStart(
          carriedFrom,
          resumeFrom,
          response.capability?.metadata?.durationSeconds
        );
        resumedRef.current = streamUrl;
        if (carriedFrom !== undefined) setCarriedPosition(null);
        else if (startAt > 0) setResumeNotice(startAt);
      }
      setPlaybackOffset(startAt);
      preparedForRef.current = streamUrl;
      setPrepared(startAt > 0 ? { ...response, playbackUrl: atTime(response.playbackUrl, startAt) } : response);
      if (!response.ok && response.error) setError(response.error);

      /**
       * A source that is gone gets the next mirror, not a conversion attempt.
       *
       * Waiting for ffmpeg to rediscover a 404 costs several seconds on a link
       * that no decoder could have helped with, and the source list usually has
       * a live mirror one row down.
       */
      if (response.capability?.failure?.dead) {
        skipRef.current?.(response.capability.failure.reason, verdictForProbeFailure(response.capability.failure));
        return;
      }
    })();

    return () => {
      cancelled = true;
      // The ffmpeg process outlives the component otherwise.
      preparation.cancel();
      if (conversionSession.current) void window.cloudstream?.closePlaybackStream(conversionSession.current);
      conversionSession.current = '';
    };
  }, [streamUrl, mimeType, providerProvenance?.provider, sourceConfig, preparation, restarts]);

  useEffect(() => {
    preparedRef.current = prepared;
  }, [prepared]);

  useEffect(() => {
    probeFailureRef.current = probeFailure;
  }, [probeFailure]);

  /**
   * The forced conversion pass — the last rung of the failover ladder.
   *
   * Runs only when the engine's verdict has already been disproved: it said this
   * would play, the element disagreed. So the decision is re-made with `force`,
   * which re-encodes unconditionally rather than trusting an inspection that has
   * just been shown to be wrong about this file.
   *
   * The implementation this replaces guessed here from the URL — searching the
   * link for `hevc`, `x265` and `10bit` — which is a guess about a filename some
   * scraper produced, and it was wrong in both directions: releases mislabelled
   * by whoever named them, and bare `?id=…` Drive URLs carrying 10-bit HEVC with
   * nothing in them to match on.
   */
  useEffect(() => {
    forceTranscodeRef.current = (options) => {
      /*
       * `inApp` is the native engine's "Play in this window": convert for the
       * built-in player and never route back to mpv. It used to call this same
       * forced retry, which (a) returned at once because the forced retry had
       * already run for this URL — usually it is how mpv was reached — and
       * (b) would have sent the stream straight back to mpv anyway. Allowed
       * once per URL, like the automatic retry.
       *
       * `asMeasured`: mpv could not open the stream, which says nothing about
       * the stream. Its inspection stands, and only what the built-in player
       * needs is converted.
       */
      const inApp = Boolean(options?.inApp);
      const guard = inApp ? inAppFor : forcedFor;
      if (guard.current === streamUrl) return;
      guard.current = streamUrl;

      void (async () => {
        const previous = prepared?.sessionId;
        // Under mpv the element is idle; the engine's own position is the truth.
        const at = isNativeEngine
          ? currentPositionRef.current
          : (isConverted ? playbackOffset : 0) + (videoRef.current?.currentTime ?? 0);

        // Still trying, not failed — standard mode says so rather than showing
        // an error panel for the length of a second attempt.
        setConverting(true);
        try {
          const response = await preparation.start(window.cloudstream, {
            url: streamUrl,
            headers: sourceConfig.headers,
            isM3u8: mimeType === 'application/x-mpegURL',
            isDash: sourceConfig.isDash,
            drm: sourceConfig.drm,
            provider: providerProvenance?.provider,
            preferredAudioLanguage: wantedAudioLanguage(),
            // The cached verdict is the one that was wrong; measure again and then
            // override it anyway.
            refresh: !options?.asMeasured,
            force: !options?.asMeasured,
            // "Play in this window": convert for the element, never back to mpv.
            avoidNativeEngine: inApp || heard.current.listening,
          });
          if (!response) return;
          if (!response?.ok || !response.playbackUrl) {
            // Conversion is unavailable; the source has had its chance.
            skipRef.current?.(
              response?.error ?? 'This file could not be converted for playback.'
            );
            return;
          }
          if (previous) void window.cloudstream?.closePlaybackStream(previous);
          conversionSession.current = response.sessionId;
          setError(null);
          // mpv used to open at the session's first resume point, not here.
          attachAt(response, at);
        } finally {
          setConverting(false);
        }
      })();
    };
  }, [
    streamUrl,
    mimeType,
    prepared,
    isConverted,
    playbackOffset,
    providerProvenance?.provider,
    sourceConfig,
    isNativeEngine,
    attachAt,
    preparation,
  ]);

  /*
   * Offline is not a source failure. Skipping while the connection is down
   * marked every source failed in turn and ended the walk with "nothing
   * plays"; instead the player holds the source, says so, and the viewer
   * presses play once the connection is back.
   */
  const online = useOnline();
  const wasOffline = useRef(false);
  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      notify('You are offline — playback continues from what is buffered. Sources will not be skipped.', 'bad');
    } else if (wasOffline.current) {
      wasOffline.current = false;
      if (liveRef.current) restartStream();
      else notify('Back online — press play to continue', 'good');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [online]);

  useEffect(() => {
    const skip = sourceSession?.onSourceUnplayable;
    skipRef.current = skip
      ? (reason: string, verdict?: SourceVerdict) => {
          if (!navigator.onLine) {
            notify('Connection lost — staying on this source until you are back online', 'info');
            return;
          }
          if (skippedFor.current === streamUrl) return;
          skippedFor.current = streamUrl;
          // Preserve playback position across automatic failover, matching manual source switches.
          const at = currentPositionRef.current;
          if (at > 5 && !liveRef.current) {
            setCarriedPosition({ at, fromUrl: streamUrl, fromSrc: videoRef.current?.currentSrc ?? '' });
          }
          skip(reason, verdict);
        }
      : null;
  }, [sourceSession?.onSourceUnplayable, streamUrl, notify]);

  /**
   * "The browser could not play this" — one meaning, one consequence.
   *
   * Every transport ends up here: the `<video>` element's `error` event, hls.js's
   * fatal errors, Shaka's rejected load. What follows is the same ladder in all
   * three cases, and that is the point — the element had it, the other two did
   * not, and a source that hls.js could not demux was therefore abandoned with
   * mpv idle, the ffmpeg path untried and the next candidate never reached.
   *
   * Order matters and is the same as it always was: a dead link outranks
   * anything guessed about codecs (there is nothing to convert and no decoder
   * that would help); otherwise convert first — which now means mpv first, see
   * `PlaybackEngine.prepare` — and abandon the source only once that has been
   * tried too.
   */
  useEffect(() => {
    escalateRef.current = (message: string) => {
      const failure = probeFailureRef.current;
      if (failure) {
        setError(failure.reason);
        skipRef.current?.(failure.reason, verdictForProbeFailure(failure));
        return;
      }

      if (liveRef.current && hasStartedRef.current) {
        onLiveBreak(message);
        return;
      }

      if (forcedFor.current !== streamUrl) {
        setError(`${message} Trying another engine…`);
        forceTranscodeRef.current?.();
        return;
      }

      setError(message);
      skipRef.current?.(message);
    };
  }, [streamUrl]);

  // A new stream invalidates everything learned about the previous one —
  // including its failure. A message about the source that was just abandoned,
  // left standing over the source that replaced it, is indistinguishable from
  // the new one failing too.
  useEffect(() => {
    forcedFor.current = null;
    skippedFor.current = null;
    recoveryBudget.current = EMPTY_BUDGET;
    setError(null);
    setPlaybackOffset(0);
    setAudioNeedsComponents(false);
  }, [streamUrl]);

  /**
   * Switches audio track, keeping the viewer's place.
   *
   * On a converted stream the element only ever receives the one track mapped
   * for it, so this restarts ffmpeg with a different `-map` at the current
   * position. On a direct stream there is nothing to restart — the element's own
   * `audioTracks` handles it, which the effect above already wires up.
   */
  const selectProbedAudio = useCallback(
    async (index: number) => {
      setSelectedAudioIndex(index);

      /**
       * Remembered by language, never by index.
       *
       * A viewer who picks the Hindi dub means "Hindi", not "track 2" — the next
       * release may order its tracks differently or carry a commentary there.
       * Storing the index would confidently select the wrong audio on the next
       * file, which is worse than not remembering at all.
       */
      const language = preparedRef.current?.capability?.metadata?.audio.find(
        (track) => track.index === index
      )?.language;
      if (language && language !== 'und') {
        audioChoice.current = language;
        preferredAudioLanguage.current = language;
        void window.cloudstream?.setPlayerPreferences({ audioLanguage: language });
      }

      if (isNativeEngine) {
        const match =
          audioTracks[index] ??
          audioTracks.find((t) => t.language === language) ??
          audioTracks.find((t) => Number(t.id) === index + 1);
        if (match) {
          void window.cloudstream?.mpvSetAudioTrack(Number(match.id));
          setActiveAudioTrack(match.id);
          setAudioTracks((prev) =>
            prev.map((t) => ({ ...t, active: String(t.id) === String(match.id) }))
          );
        }
        return;
      }

      const video = videoRef.current;
      const at = (isConverted ? playbackOffset : 0) + (video?.currentTime ?? 0);

      if (prepared?.sessionId) {
        const result = await window.cloudstream?.switchAudioTrack(prepared.sessionId, index, at);
        if (result?.ok && result.url) {
          setPlaybackOffset(at);
          setPrepared({ ...prepared, playbackUrl: result.url });
          return;
        }
      }

      /*
       * The cheapest thing that changes the soundtrack (`audioTrackSwitch.ts`).
       * Every direct file used to take the forced re-encode below, the path for
       * streams whose contents are unknown, which sent a dub change to mpv's
       * window or a software video encode. Languages muxed in an HLS stream's
       * segments are a known quantity too: the engine remuxes the chosen one
       * in, or hands the first back to hls.js.
       */
      const known = preparedRef.current?.capability;
      const probe = known?.metadata?.audio ?? [];
      const picked = probe.find((track) => track.index === index);
      const hlsRenditions = (hlsRef.current?.audioTracks?.length ?? 0) > 1;
      const live = picked
        ? liveTrackFor(audioTracks, picked, probe.length) ??
          // hls.js renditions the language cannot name: the position, as this
          // always did. A likely-right rendition beats a forced conversion.
          (hlsRenditions ? audioTracks[picked.index] : undefined)
        : undefined;
      const inSegments = Boolean(known?.metadata?.audioMuxedInSegments);
      const route = audioSwitchRoute({
        index,
        liveMatch: Boolean(live),
        measured:
          known?.transport === 'progressive' && Boolean(known.metadata?.video) && !known.languagesUnverified,
        inSegments,
        isConverted,
        defaultIndex: (probe.find((track) => track.isDefault) ?? probe[0])?.index ?? 0,
      });
      if (route === 'none') return;
      if (route === 'live') {
        if (live) selectAudioTrack(live.id);
        return;
      }

      if (streamUrl && window.cloudstream?.preparePlaybackStream) {
        const convert = route === 'convert';
        setConverting(true);
        try {
          const response = await preparation.start(window.cloudstream, {
            url: streamUrl,
            headers: activeSource?.directHeaders,
            isM3u8: mimeType === 'application/x-mpegURL',
            provider: providerProvenance?.provider,
            preferredAudioLanguage: language,
            preferredAudioIndex: index,
            refresh: convert,
            force: convert,
          });
          if (response?.ok && response.playbackUrl) {
            const previous = prepared?.sessionId;
            if (previous) void window.cloudstream?.closePlaybackStream(previous);
            conversionSession.current = response.sessionId;
            setError(null);
            attachAt(response, at);
          }
        } finally {
          setConverting(false);
        }
      }
    },
    [
      prepared,
      isConverted,
      playbackOffset,
      isNativeEngine,
      audioTracks,
      selectAudioTrack,
      streamUrl,
      mimeType,
      activeSource?.directHeaders,
      providerProvenance?.provider,
      attachAt,
      preparation,
    ]
  );

  /**
   * A live track (mpv's, or an hls.js rendition) picked from the menu.
   *
   * `selectAudioTrack` also serves the player's own automatic picks, so the
   * viewer's choice is recorded here, where only the menu reaches.
   */
  const chooseLiveAudio = useCallback(
    (trackId: string | number) => {
      const language = audioTracks.find((track) => String(track.id) === String(trackId))?.language;
      if (language && language !== 'und') {
        audioChoice.current = language;
        preferredAudioLanguage.current = language;
        void window.cloudstream?.setPlayerPreferences({ audioLanguage: language });
      }
      selectAudioTrack(trackId);
    },
    [audioTracks, selectAudioTrack]
  );

  /** Audio tracks as the inspection reported them, labelled for the picker. */
  const probedAudioTracks = useMemo(
    () =>
      (capability?.metadata?.audio ?? []).map((track) => {
        const language = track.language && track.language !== 'und'
          ? track.language.toUpperCase()
          : null;
        // "Hindi", not "HIN": the same words the control bar's trigger uses.
        const name = track.title || controlLanguageLabel(track.language) || language || `Track ${track.index + 1}`;
        const layout =
          track.channels === 8 ? '7.1'
          : track.channels === 6 ? '5.1'
          : track.channels === 2 ? 'Stereo'
          : track.channels === 1 ? 'Mono'
          : undefined;
        const facts = [
          track.codec.toUpperCase(),
          layout,
          // Worth saying: it is why this track sounds different from the file.
          track.playable && track.channels <= 2 ? undefined : 'converted',
        ].filter(Boolean);
        return { index: track.index, label: name, language: track.language, detail: facts.join(' · ') };
      }),
    [capability]
  );

  /**
   * Subtitles shipped with the stream, embedded inside it, and searched online.
   *
   * The embedded ones are new and matter most where the online search cannot
   * help at all: an extension-sourced film with no IMDb id has nothing for
   * OpenSubtitles to match on, while the release itself routinely carries its
   * own forced-narrative track. `<track>` rejects SubRip and ASS silently, so
   * these are served as WebVTT from loopback and extracted on first fetch.
   */
  const allSubtitles = useMemo(() => {
    const embedded = (prepared?.subtitles ?? []).map((track) => ({
      name: track.label,
      url: track.url,
      detail: 'in stream',
    }));
    const combined = [
      ...subtitles.map((s) => ({ ...s, detail: s.detail ?? 'stream' })),
      ...embedded,
      ...fetchedSubtitles,
    ];

    // Disambiguate identical subtitle names (e.g. multiple "English" tracks)
    const counts = new Map<string, number>();
    for (const sub of combined) {
      counts.set(sub.name, (counts.get(sub.name) ?? 0) + 1);
    }
    const occurrences = new Map<string, number>();
    const enriched = combined.map((sub) => {
      const total = counts.get(sub.name) ?? 0;
      if (total > 1) {
        const curr = (occurrences.get(sub.name) ?? 0) + 1;
        occurrences.set(sub.name, curr);
        const extra = sub.detail ? ` (${sub.detail})` : ` #${curr}`;
        return {
          ...sub,
          displayName: `${sub.name}${extra}`,
          detail: sub.detail ?? `#${curr}`,
        };
      }
      return {
        ...sub,
        displayName: sub.name,
        detail: sub.detail,
      };
    });

    const englishFirst = enriched.sort((a, b) => {
      const aIsEnglish = /english|eng/i.test(a.name);
      const bIsEnglish = /english|eng/i.test(b.name);
      if (aIsEnglish && !bIsEnglish) return -1;
      if (!aIsEnglish && bIsEnglish) return 1;
      return 0;
    });
    return englishFirst;
  }, [subtitles, fetchedSubtitles, prepared?.subtitles]);

  const nativeTracks = isNativeEngine && nativeSnapshot?.url === prepared?.playbackUrl ? nativeSnapshot?.subtitleTracks ?? [] : [];
  const loadedNames = new Set(nativeTracks.filter(track => track.external).map(track => track.title));
  const subtitleChoices = isNativeEngine ? [
    ...nativeTracks.map((track, i) => ({ url: 'mpv-track:' + track.id, name: trackLabel(track, i), detail: track.external ? 'Added' : undefined })),
    ...allSubtitles.filter(subtitle => !loadedNames.has(subtitle.name)),
  ] : allSubtitles;
  const selectedNativeTrack = isNativeEngine && nativeSnapshot?.url === prepared?.playbackUrl ? nativeSnapshot?.selectedSubtitleId : undefined;
  const selectedSubtitle = isNativeEngine ? (selectedNativeTrack == null ? null : 'mpv-track:' + selectedNativeTrack) : activeSubtitle;
  const subtitleLabels = useMemo(
    () => languageLabels(subtitleChoices.map((sub) => ({ label: sub.name }))),
    [subtitleChoices]
  );
  const selectedSubtitleIndex = subtitleChoices.findIndex(sub => sub.url === selectedSubtitle);
  const subtitleControlLabel = selectedSubtitleIndex >= 0 ? subtitleLabels[selectedSubtitleIndex] : 'Off';

  const audioControlLabel = useMemo(() => {
    const liveAudio = audioTracks.find((track) => String(track.id) === String(activeAudioTrack));
    const probedAudio = probedAudioTracks.find((track) => track.index === selectedAudioIndex);
    const selected = isNativeEngine ? liveAudio : probedAudio ?? liveAudio;
    return controlLanguageLabel(selected?.language, selected?.label) || 'Audio';
  }, [activeAudioTrack, audioTracks, isNativeEngine, probedAudioTracks, selectedAudioIndex]);

  /** The stream itself offers more than one audio track (Case A); then those win. */
  const embeddedAudioChoice = isNativeEngine
    ? audioTracks.length > 1
    : probedAudioTracks.length > 1 || audioTracks.length > 1;

  const readPicture = (element: HTMLVideoElement) => {
    setSoundOnly(element.videoWidth === 0);
    setElementPicture({ of: attachedForRef.current, width: element.videoWidth, height: element.videoHeight });
  };
  const seenPicture = measuredMedia({
    transport: capability?.transport,
    converted: isConverted,
    video: capability?.metadata?.video,
    sizeBytes: capability?.metadata?.sizeBytes,
    ladder: ladderTop?.of === streamUrl ? ladderTop : null,
    element: elementPicture?.of === streamUrl ? elementPicture : null,
    native: isNativeEngine && nativeSnapshot?.url === prepared?.playbackUrl ? nativeSnapshot : null,
  });
  const seenKey = seenPicture ? JSON.stringify(seenPicture) : '';
  const playingHash = sourceSession?.activeInfoHash;
  useEffect(() => {
    if (!seenKey || !playingHash || !hasStartedPlayback) return;
    // A change of source replaces the stream and its details over a few renders; only a settled answer counts.
    const settled = setTimeout(() => {
      setMeasuredBy((now) => (JSON.stringify(now[playingHash]) === seenKey ? now : { ...now, [playingHash]: JSON.parse(seenKey) }));
    }, 600);
    return () => clearTimeout(settled);
  }, [seenKey, playingHash, hasStartedPlayback, streamUrl]);

  const qualityControlLabel = useMemo(
    () =>
      qualities.find((item) => item.level === quality)?.label ??
      (currentResolution ? formatResolutionLabel(currentResolution) : ''),
    [currentResolution, qualities, quality]
  );

  const chosenSubtitleName = activeSubtitle
    ? (subtitleChoices.find(track => track.url === activeSubtitle) ?? allSubtitles.find(track => track.url === activeSubtitle))?.name
    : undefined;

  /**
   * Keeps the played-source record's track choices current.
   *
   * The record is written once, ten seconds in; the dub and subtitle a viewer
   * settles on are usually chosen after that, so each change is written onto
   * it. Before the record exists the choice is only held, and goes out with
   * the record itself.
   */
  useEffect(() => {
    const audio =
      audioTracks.find((track) => String(track.id) === String(activeAudioTrack)) ?? undefined;
    /*
     * Only a language somebody chose. Recording whatever played wrote the
     * stream's default (English) into the record ten seconds in, and the next
     * play read it back as this title's preference — above the Hindi the
     * viewer keeps picking. Written as `undefined` otherwise, which also
     * clears a default an older build stored.
     */
    const chosen = recordedAudioChoice(audioChoice.current, titlePreferences.current);
    const choices: PlaybackPreferences = {
      ...chosen,
      audioLabel: chosen.audioLanguage && audio?.language === chosen.audioLanguage ? audio.label : undefined,
      subtitleMode: chosenSubtitleName ? 'track' : subtitlesOff.current ? 'off' : undefined,
      subtitleLanguage: chosenSubtitleName ? (preferredSubtitleLanguage.current ?? chosenSubtitleName) : undefined,
      subtitleLabel: chosenSubtitleName,
    };
    currentTrackChoices.current = choices;

    if (!streamUrl || recordedSourceFor.current !== streamUrl || !title) return;
    const timer = window.setTimeout(() => {
      void window.cloudstream?.updatePlayedSourcePreferences?.({
        title,
        year: progress?.year,
        season: progress?.season,
        episode: progress?.episode,
        preferences: choices,
      });
    }, 800);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSubtitle, activeAudioTrack, selectedAudioIndex, audioTracks, streamUrl]);

  /**
   * Applies the selected subtitle by driving `TextTrack.mode` directly.
   *
   * Setting the `default` attribute on a `<track>` only has an effect before
   * the element loads; changing it afterwards, which is what a React re-render
   * does, switches nothing. That made subtitle selection silently inert. The
   * mode property is the runtime control and has to be set on every track,
   * including the ones being turned off.
   */
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const apply = () => {
      const selectedSub = allSubtitles.find((s) => s.url === activeSubtitle);
      let applied = false;

      // 1. DOM <track> elements
      const elements = Array.from(video.querySelectorAll('track'));
      const handledTracks = new Set<TextTrack>();

      for (const el of elements) {
        if (!el.track) continue;
        handledTracks.add(el.track);
        const isUrlMatch = Boolean(
          activeSubtitle &&
            (el.getAttribute('src') === activeSubtitle || el.src === activeSubtitle)
        );
        const match = !applied && isUrlMatch;
        if (match) {
          el.track.mode = 'showing';
          applied = true;
        } else {
          el.track.mode = 'disabled';
        }
      }

      // 2. Embedded in-stream text tracks not represented by <track> elements
      const tracks = video.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (handledTracks.has(track)) continue;
        const match =
          !applied &&
          Boolean(
            activeSubtitle &&
              selectedSub &&
              (track.label === selectedSub.name ||
                track.label === activeSubtitle ||
                (track.language && selectedSub.name.toLowerCase() === track.language.toLowerCase()))
          );
        if (match) {
          track.mode = 'showing';
          applied = true;
        } else {
          track.mode = 'disabled';
        }
      }
    };

    apply();
    // A track added in the same render is not in `video.textTracks` yet.
    video.textTracks.addEventListener?.('addtrack', apply);
    return () => video.textTracks.removeEventListener?.('addtrack', apply);
  }, [activeSubtitle, allSubtitles]);

  /**
   * Subtitle timing. `TextTrack` has no delay property, so every cue is moved,
   * measured from its original times (kept in a WeakMap so repeated nudges do
   * not accumulate drift). Cues arrive only once a `<track>` loads, hence the
   * `load` listeners. mpv has `sub-delay` and is simply told.
   */
  const [subtitleDelay, setSubtitleDelay] = useState(0);
  const cueOrigins = useRef(new WeakMap<TextTrackCue, [number, number]>());
  useEffect(() => {
    if (isNativeEngine) {
      void window.cloudstream?.mpvSetSubtitleDelay(subtitleDelay);
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    const shift = () => {
      const tracks = video.textTracks;
      for (let i = 0; i < tracks.length; i++) {
        const cues = tracks[i].cues;
        if (!cues) continue;
        for (let j = 0; j < cues.length; j++) {
          const cue = cues[j];
          let origin = cueOrigins.current.get(cue);
          if (!origin) {
            origin = [cue.startTime, cue.endTime];
            cueOrigins.current.set(cue, origin);
          }
          cue.startTime = Math.max(0, origin[0] + subtitleDelay);
          cue.endTime = Math.max(0, origin[1] + subtitleDelay);
        }
      }
    };
    shift();
    const elements = Array.from(video.querySelectorAll('track'));
    elements.forEach((el) => el.addEventListener('load', shift));
    return () => elements.forEach((el) => el.removeEventListener('load', shift));
  }, [subtitleDelay, activeSubtitle, allSubtitles, isNativeEngine, mpvOpenCount]);

  // A new film or episode starts in sync; an offset is a property of one file.
  useEffect(() => {
    setSubtitleDelay(0);
  }, [title, subtitleContext?.season, subtitleContext?.episode]);

  /**
   * Picks a subtitle on its own when nothing has been chosen: the stream's own
   * track in the preferred language first, then one saved on disk for this
   * title, then an online search. English unless the viewer chose otherwise;
   * a viewer who turned subtitles off is left alone. Runs once per title and
   * episode, and a failure only means no subtitle — playback never waits on it.
   */
  const autoSubtitleKey = useRef<string | null>(null);
  const subtitleKey = `${title}|${subtitleContext?.season ?? ''}|${subtitleContext?.episode ?? ''}`;
  // Another title in the same player: the last one's subtitles are not its own.
  useEffect(() => {
    if (!autoSubtitleKey.current || autoSubtitleKey.current === subtitleKey) return;
    setActiveSubtitle(null);
    setFetchedSubtitles([]);
  }, [subtitleKey]);
  // Read at check time, not effect time: the online search lands after the
  // duration is known even when `prepared` arrives before it.
  const subtitleDurationRef = useRef(0);
  subtitleDurationRef.current = duration;
  useEffect(() => {
    const titleChoice = titlePreferences.current;
    if (!prepared || activeSubtitle || !title) return;
    if (titleChoice?.subtitleMode === 'off' || (!titleChoice?.subtitleLanguage && subtitlesOff.current)) {
      return;
    }
    if (autoSubtitleKey.current === subtitleKey) return;
    autoSubtitleKey.current = subtitleKey;

    const wanted = (
      titleChoice?.subtitleLanguage ||
      preferredSubtitleLanguage.current ||
      'English'
    ).toLowerCase();
    const matches = (label: string) => {
      const l = label.toLowerCase();
      return l.startsWith(wanted) || (wanted === 'english' && /\b(eng|english|en)\b/.test(l));
    };
    const pick = (url: string, label: string) => {
      setFetchedSubtitles((prev) => (prev.some((s) => s.url === url) ? prev : [...prev, { name: label, url }]));
      setActiveSubtitle(url);
      if (isNativeEngine) void addNativeSubtitle(url, label).catch(() => undefined);
    };

    // In the wanted language, else whatever was put beside the file.
    const inStream = allSubtitles.find((s) => matches(s.name)) ?? allSubtitles.find((s) => s.detail === BESIDE_FILE);
    if (inStream) {
      // The native stage attaches the stream's own subtitles and selects this one.
      setActiveSubtitle(inStream.url);
      return;
    }
    // Nothing online is timed to a broadcast.
    if (live) return;

    let cancelled = false;
    void (async () => {
      const api = window.cloudstream;
      if (!api) return;
      const { season, episode, imdbId } = subtitleContext ?? {};
      const saved = await api.listSavedSubtitles(title, progress?.year, season, episode).catch(() => null);
      const local = saved?.entries.find((e) => matches(e.langName));
      if (local) {
        const read = await api.readSavedSubtitle(local.id);
        if (!cancelled && read.ok && read.vtt) {
          pick(URL.createObjectURL(new Blob([read.vtt], { type: 'text/vtt' })), local.langName);
        }
        return;
      }
      /**
       * One ranked search: the playing release's name, the year and the
       * language go with it, so the file timed to *this* release comes first
       * (`subtitleMatch.ts`). It used to search by IMDb id or bare title and
       * take the first three English files in feed order — on a bad draw all
       * three were another cut, the duration check refused them, and English
       * simply did not appear.
       */
      const found = await api
        .findSubtitles({
          imdbId,
          title,
          year: progress?.year,
          season,
          episode,
          mediaUrl: progress?.mediaUrl,
          sourceUrl: activeSource?.directUrl,
          languages: wanted === 'english' ? ['eng'] : [],
          releaseName: activeSource?.title,
        })
        .catch(() => null);
      const candidates = (found?.results ?? []).filter((r) => matches(r.langName)).slice(0, 5);
      // The first that fits closely wins; failing that, the closest that fits
      // at all. A refused file can still be picked by hand from the panel.
      let fallback: { vtt: string; label: string; closeness: number } | null = null;
      for (const best of candidates) {
        if (cancelled) return;
        const fetched = await api.fetchSubtitle(best.url).catch(() => null);
        if (cancelled || !fetched?.ok || !fetched.vtt) continue;
        if (!subtitleFitsMedia(fetched.vtt, subtitleDurationRef.current)) continue;
        const closeness = durationCloseness(fetched.vtt, subtitleDurationRef.current);
        if (closeness >= 0.9 || subtitleDurationRef.current <= 0) {
          pick(URL.createObjectURL(new Blob([fetched.vtt], { type: 'text/vtt' })), best.langName);
          return;
        }
        if (!fallback || closeness > fallback.closeness) {
          fallback = { vtt: fetched.vtt, label: best.langName, closeness };
        }
      }
      if (fallback && !cancelled) {
        pick(URL.createObjectURL(new Blob([fallback.vtt], { type: 'text/vtt' })), fallback.label);
      }
    })();
    return () => {
      cancelled = true;
    };
    // allSubtitles is read once at the moment the stream is prepared; later
    // additions are the viewer's own choices and must not re-trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepared, title, subtitleContext?.season, subtitleContext?.episode]);

  // Keep previous subtitle URLs readable while the viewer auditions another.
  const subtitleBlobs = useRef(new Set<string>());
  useEffect(() => {
    for (const subtitle of fetchedSubtitles) {
      if (subtitle.url.startsWith('blob:')) subtitleBlobs.current.add(subtitle.url);
    }
  }, [fetchedSubtitles]);
  useEffect(() => {
    const blobs = subtitleBlobs.current;
    return () => { for (const url of blobs) URL.revokeObjectURL(url); };
  }, []);

  const lastSelectedSubtitleRef = useRef<string | null>(null);

  const handleSelectSubtitle = useCallback(
    async (url: string | null, label?: string, detail?: string) => {
      if (isNativeEngine) {
        try {
          const result = url?.startsWith('mpv-track:')
            ? await window.cloudstream?.mpvSetSubtitleTrack(Number(url.slice('mpv-track:'.length)))
            : url ? await addNativeSubtitle(url, label ?? '') : await window.cloudstream?.mpvSetSubtitleTrack(null);
          if (!result?.ok) throw new Error(result?.error);
        } catch {
          showOsd({ kind: 'text', text: 'Could not load that subtitle.' });
          return;
        }
      }
      if (url && !url.startsWith('mpv-track:') && !allSubtitles.some((s) => s.url === url)) {
        setFetchedSubtitles((prev) => [...prev, { name: label ?? 'Subtitle', url, detail }]);
      }
      if (activeSubtitle && !url) {
        lastSelectedSubtitleRef.current = activeSubtitle;
      }
      setActiveSubtitle(url);

      /**
       * The label carries the language; the URL is per-file and worthless
       * to remember. Turning subtitles *off* is remembered too — an explicit
       * choice, and the one most likely to be undone by a default.
       */
      const language = url ? label?.split(/[^A-Za-z]+/)[0] ?? '' : '';
      void window.cloudstream?.setPlayerPreferences({ subtitleLanguage: language });
      preferredSubtitleLanguage.current = language || null;
      subtitlesOff.current = !url;
      showOsd({ kind: 'text', text: url ? `Subtitles: ${label ?? 'On'}` : 'Subtitles: Off' });
    },
    [activeSubtitle, allSubtitles, isNativeEngine, showOsd]
  );

  const toggleSubtitles = useCallback(() => {
    if (subtitleChoices.length === 0) {
      showOsd({ kind: 'text', text: 'No subtitles available' });
      return;
    }
    if (selectedSubtitle) {
      handleSelectSubtitle(null, 'Off');
    } else {
      const target =
        (lastSelectedSubtitleRef.current &&
          subtitleChoices.find((s) => s.url === lastSelectedSubtitleRef.current)) ||
        subtitleChoices[0];
      handleSelectSubtitle(target.url, target.name, target.detail);
    }
  }, [selectedSubtitle, subtitleChoices, handleSelectSubtitle, showOsd]);

  const cycleSubtitles = useCallback(() => {
    if (subtitleChoices.length === 0) {
      showOsd({ kind: 'text', text: 'No subtitles available' });
      return;
    }
    const currentIndex = subtitleChoices.findIndex((s) => s.url === selectedSubtitle);
    if (currentIndex === -1) {
      const first = subtitleChoices[0];
      handleSelectSubtitle(first.url, first.name, first.detail);
    } else if (currentIndex === subtitleChoices.length - 1) {
      handleSelectSubtitle(null, 'Off');
    } else {
      const next = subtitleChoices[currentIndex + 1];
      handleSelectSubtitle(next.url, next.name, next.detail);
    }
  }, [selectedSubtitle, subtitleChoices, handleSelectSubtitle, showOsd]);

  const toggleMute = useCallback(() => {
    const next = !isMuted;
    setIsMuted(next);
    showOsd({ kind: 'volume', volume, muted: next });
  }, [isMuted, showOsd, volume]);

  const [floatingWindowOpen, setFloatingWindowOpen] = useState(false);
  const floatingWindowOpenRef = useRef(false);
  floatingWindowOpenRef.current = floatingWindowOpen;
  const miniPointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const miniClickTimerRef = useRef<number | null>(null);

  const floatingPresentation = resolveFloatingPresentation({
    mini,
    hidden,
    isFloatingWindowOpen: floatingWindowOpen,
    isNativePipOpen: floating.isPip,
  });
  const showMini = !listening && floatingPresentation === 'app';
  /** The player itself is not drawn; as the audio bar it is drawn elsewhere. */
  const suppressPlayerOverlay = hidden || listening || floatingPresentation === 'windows';
  const overlayHost = useMpvOverlay(isNativeEngine && nativeEmbedded && !separateNative &&
    !suppressPlayerOverlay && !showMini);

  // Guarantee `isInteracting` can never get stuck if the user drags off a
  // slider and releases outside the element or window (including mpv overlay).
  useEffect(() => {
    if (!isInteracting) return;
    const endInteraction = () => setIsInteracting(false);
    const overlayWin = overlayHost?.ownerDocument.defaultView;
    window.addEventListener('pointerup', endInteraction, true);
    window.addEventListener('pointercancel', endInteraction, true);
    window.addEventListener('blur', endInteraction);
    overlayWin?.addEventListener('pointerup', endInteraction, true);
    overlayWin?.addEventListener('pointercancel', endInteraction, true);
    overlayWin?.addEventListener('blur', endInteraction);
    return () => {
      window.removeEventListener('pointerup', endInteraction, true);
      window.removeEventListener('pointercancel', endInteraction, true);
      window.removeEventListener('blur', endInteraction);
      overlayWin?.removeEventListener('pointerup', endInteraction, true);
      overlayWin?.removeEventListener('pointercancel', endInteraction, true);
      overlayWin?.removeEventListener('blur', endInteraction);
    };
  }, [isInteracting, overlayHost]);

  // Clear stale hover state when the player window or overlay loses focus.
  useEffect(() => {
    const onBlur = () => setIsHoveringControls(false);
    const overlayWin = overlayHost?.ownerDocument.defaultView;
    window.addEventListener('blur', onBlur);
    overlayWin?.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('blur', onBlur);
      overlayWin?.removeEventListener('blur', onBlur);
    };
  }, [overlayHost]);

  useEffect(onSeekLeave, [onSeekLeave, overlayHost, showMini, nativeStandalone, streamUrl]);
  useLayoutEffect(() => {
    const player = playerElement();
    const top = player?.querySelector('.player__top');
    const bottom = player?.querySelector('.player__controls');
    if (!player || !top || !bottom) return;
    const measure = () => {
      const headerHeight = Math.ceil(top.getBoundingClientRect().height);
      const footerHeight = Math.ceil(bottom.getBoundingClientRect().height);
      for (const node of [containerRef.current, overlayRef.current]) {
        node?.style.setProperty('--player-header-height', `${headerHeight}px`);
        node?.style.setProperty('--player-controls-height', `${footerHeight}px`);
        node?.style.setProperty('--player-width', `${player.clientWidth}px`);
        node?.style.setProperty('--player-height', `${player.clientHeight}px`);
      }
      setControlsLift(player.clientHeight ? Math.min(60, Math.ceil(footerHeight * 100 / player.clientHeight)) : 0);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(player);
    observer.observe(top);
    observer.observe(bottom);
    measure();
    return () => observer.disconnect();
  }, [showMini, overlayHost, playerElement]);

  // If fallback Chromium native PiP opens (e.g. DRM stream), never keep `.player--mini` open beside it.
  const wasNativePipRef = useRef(false);
  useEffect(() => {
    if (floating.isPip) {
      wasNativePipRef.current = true;
      if (!hidden) onHideForFloating?.();
    } else if (wasNativePipRef.current) {
      wasNativePipRef.current = false;
      if (hidden && !mini && !floatingWindowOpenRef.current && videoRef.current && !videoRef.current.paused) {
        onExpand?.();
      }
    }
  }, [floating.isPip, hidden, mini, onExpand, onHideForFloating]);

  const buildFloatingPayload = useCallback((): FloatingPlayerPayload | null => {
    if (isNativeEngine || !prepared?.ok || !prepared.playbackUrl || !capability) return null;
    if (capability.requiredStrategy === 'EME_NATIVE' || capability.requiredStrategy === 'DASH_NATIVE') {
      return null;
    }
    const video = videoRef.current;
    const position = offsetRef.current + (video?.currentTime ?? 0);
    const strategy =
      capability.requiredStrategy === 'HLS_NATIVE'
        ? 'HLS_NATIVE'
        : isConverted
          ? 'FULL_TRANSCODE'
          : 'DIRECT';
    const rawPlaybackUrl = isConverted ? prepared.playbackUrl.split('?')[0] : prepared.playbackUrl;
    return {
      playbackUrl: rawPlaybackUrl,
      strategy,
      isConverted,
      title,
      episodeTitle,
      provider: providerProvenance?.provider,
      currentTime: Number.isFinite(position) ? position : currentPositionRef.current,
      duration: durationRef.current > 0 ? durationRef.current : (video?.duration || duration || 0),
      paused: video ? video.paused : !isPlaying,
      volume,
      muted: isMuted,
      speed,
      aspect,
      wheelAction: wheelActionRef.current,
      subtitles: allSubtitles.map((s) => ({ name: s.name, url: s.url })),
      activeSubtitleUrl: activeSubtitle,
      subtitleScale: subtitleStyle.scale,
      subtitleColor: subtitleStyle.color,
      subtitleBackground: subtitleStyle.background,
      subtitleWeight: subtitleStyle.weight,
      subtitlePosition: subtitleStyle.position,
      hasNextEpisode: Boolean(nextEpisode && onSelectEpisode),
      hasPrevEpisode: Boolean(previousEpisode && onSelectEpisode),
      segments: [...segments],
      skipMode,
    };
  }, [
    activeSubtitle,
    allSubtitles,
    aspect,
    capability,
    duration,
    episodeTitle,
    isConverted,
    isMuted,
    isNativeEngine,
    isPlaying,
    nextEpisode,
    onSelectEpisode,
    prepared,
    previousEpisode,
    providerProvenance?.provider,
    segments,
    skipMode,
    speed,
    subtitleStyle,
    title,
    volume,
  ]);

  const enterWindowsFloating = useCallback(async (inBackground = false) => {
    // mpv's picture cannot leave the app window; the corner player keeps it.
    if (isNativeEngine) {
      onMinimize?.();
      return;
    }
    if (privacy.state !== 'open') {
      privacy.requestPlay();
      return;
    }
    const payload = buildFloatingPayload();
    if (payload && window.cloudstream?.openFloatingPlayer) {
      videoRef.current?.pause();
      setFloatingWindowOpen(true);
      onHideForFloating?.();
      await window.cloudstream.openFloatingPlayer(inBackground ? { ...payload, inBackground } : payload);
      return;
    }
    if (floating.isPipSupported) {
      onHideForFloating?.();
      await floating.enterPip();
      // Refused: the player was hidden for a window that never came.
      if (!document.pictureInPictureElement) onMinimize?.();
    }
  }, [buildFloatingPayload, floating, isNativeEngine, onHideForFloating, onMinimize, privacy]);

  /**
   * Where Minimise goes right now. One answer for the key, the button and its
   * tooltip, and always an answer: see `minimizeTarget`.
   */
  const minimizesTo = minimizeTarget({
    floatingMode,
    isNativeEngine,
    started: hasStartedPlayback,
    interrupted: Boolean(
      privacy.state !== 'open' || error || switchingTo || switchError || isResolving || isInspecting
    ),
    canOpenWindow:
      floating.isPipSupported ||
      Boolean(
        window.cloudstream?.openFloatingPlayer && prepared?.playbackUrl && capability &&
        capability.requiredStrategy !== 'EME_NATIVE' && capability.requiredStrategy !== 'DASH_NATIVE'
      ),
  });
  const minimizePlayer = useCallback(() => {
    if (minimizesTo === 'window') void enterWindowsFloating();
    else onMinimize?.();
  }, [minimizesTo, enterWindowsFloating, onMinimize]);

  /**
   * What the small player says while it has no picture; null once it has one.
   *
   * Worked out in both sizes, so a failure that already stood still in the full
   * player is not held back a second time when it is minimised.
   */
  const playerStatus = miniStatus({
    isDeveloper,
    switchingTo,
    switchError,
    resolving: isResolving && sourceSession
      ? { ...sourceSession, sourceCount: sourceSession.sources.length }
      : null,
    inspecting: isInspecting,
    failure: error
      ? {
          dead: probeFailure?.dead,
          retrying: converting,
          moreToTry: Boolean(
            sourceSession &&
            (sourceSession.tried ?? sourceSession.attempts.length) > 0 &&
            (sourceSession.tried ?? sourceSession.attempts.length) < sourceSession.sources.length
          ),
        }
      : null,
    nativeOpening: isNativeEngine && prepared?.ok === true && !hasStartedPlayback,
    buffering: isBuffering,
    stalled: Boolean(stats?.isStalled),
    started: hasStartedPlayback,
  });
  const settledStatus = useSettledPhase<'error' | 'busy'>(
    playerStatus?.settling ? 'error' : 'busy', 'busy', undefined, playerStatus?.label
  );
  const shownStatus = playerStatus?.settling && settledStatus === 'busy' ? settling(playerStatus) : playerStatus;
  const miniState = showMini ? shownStatus : null;
  /** The state stands where the picture will be, so there is nothing to seek or pause. */
  const miniWaiting = Boolean(miniState && !miniState.overPicture);

  const toggleWindowsFloating = useCallback(async () => {
    if (floatingWindowOpenRef.current) {
      await window.cloudstream?.closeFloatingPlayer?.({ restoreMain: true });
      return;
    }
    if (floating.isPip) {
      await floating.exitPip();
      onExpand?.();
      return;
    }
    await enterWindowsFloating();
  }, [enterWindowsFloating, floating, onExpand]);

  useEffect(() => {
    const api = window.cloudstream;
    if (!api?.onFloatingPlayerState || !api.onFloatingPlayerClosed || !api.onFloatingPlayerAction) {
      return;
    }

    const applySnapshot = (state: FloatingPlayerStateSnapshot | null, resumeAfter: boolean) => {
      if (!state) return;
      setVolume(state.volume);
      setIsMuted(state.muted);
      setSpeed(state.speed);
      setCurrentTime(state.currentTime);
      currentPositionRef.current = state.currentTime;
      if (state.duration > 0) {
        setDuration(state.duration);
        durationRef.current = state.duration;
      }
      if (state.activeSubtitleUrl !== activeSubtitle) {
        setActiveSubtitle(state.activeSubtitleUrl);
      }

      const video = videoRef.current;
      if (!video) return;
      video.volume = state.volume;
      video.muted = state.muted;
      video.playbackRate = state.speed;

      if (isConverted && prepared?.playbackUrl) {
        const startAt = Math.floor(state.currentTime);
        setPlaybackOffset(startAt);
        offsetRef.current = startAt;
        video.src = atTime(prepared.playbackUrl, startAt);
      } else if (Number.isFinite(state.currentTime) && Math.abs(video.currentTime - state.currentTime) > 0.75) {
        video.currentTime = state.currentTime;
      }

      if (resumeAfter && !state.paused && !state.ended) {
        void video.play().catch(() => {});
      } else {
        video.pause();
      }
    };

    const offState = api.onFloatingPlayerState((state) => {
      if (!floatingWindowOpenRef.current) return;
      setCurrentTime(state.currentTime);
      currentPositionRef.current = state.currentTime;
      if (state.duration > 0) {
        setDuration(state.duration);
        durationRef.current = state.duration;
      }
      setVolume(state.volume);
      setIsMuted(state.muted);
      setSpeed(state.speed);
      setIsPlaying(!state.paused);
      if (state.ended && nextEpisode && onSelectEpisode && !upNextDismissed) {
        onSelectEpisode(nextEpisode);
      }
    });

    const offClosed = api.onFloatingPlayerClosed(({ restoreMain, state }) => {
      const returning = awayFloatRef.current === 'returning';
      awayFloatRef.current = null;
      setFloatingWindowOpen(false);
      applySnapshot(state, restoreMain);
      if (state?.ended && nextEpisode && onSelectEpisode && !upNextDismissed) {
        onSelectEpisode(nextEpisode);
        return;
      }
      if (restoreMain) {
        // Floated because the viewer left: back into the corner it came from.
        if (returning) onMinimize?.();
        else onExpand?.();
      }
    });

    const offAction = api.onFloatingPlayerAction((action) => {
      // Expand or the privacy key in the floating window is the viewer's own
      // choice, not a return to the app: it is not undone into the corner.
      if (action === 'expand' || action === 'protect') awayFloatRef.current = null;
      if (action === 'next' && nextEpisode && onSelectEpisode) {
        onSelectEpisode(nextEpisode);
      } else if (action === 'prev' && previousEpisode && onSelectEpisode) {
        onSelectEpisode(previousEpisode);
      } else if (action === 'protect') {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: '`', code: 'Backquote', bubbles: true }));
      }
    });

    return () => {
      offState();
      offClosed();
      offAction();
    };
  }, [activeSubtitle, isConverted, nextEpisode, onExpand, onMinimize, onSelectEpisode, prepared?.playbackUrl, previousEpisode, upNextDismissed]);

  /**
   * The small player floats above other apps while the viewer is in one.
   *
   * Drawn inside CloudStream's window, the corner player went behind whatever
   * the viewer switched to. Leaving with it playing moves the film to the
   * floating window (shown without taking focus); coming back puts it in the
   * corner again. Only a float this opened is undone: one the viewer opened
   * stays. Not for the native engine, whose picture cannot leave the app
   * window, nor while privacy has the video covered.
   */
  const awayFloatRef = useRef<'away' | 'returning' | null>(null);
  const inAppRef = useRef(true);
  const onInAppChanged = useEffectEvent((inApp: boolean) => {
    inAppRef.current = inApp;
    if (inApp) {
      if (awayFloatRef.current === 'away' && floatingWindowOpenRef.current) {
        awayFloatRef.current = 'returning';
        void window.cloudstream?.closeFloatingPlayer?.({ restoreMain: true });
      }
      return;
    }
    const float = shouldFloatWhileAway({
      enabled: floatWhenAway,
      floatingMode,
      showingMini: showMini,
      isPlaying,
      isNativeEngine,
      protectedVideo: privacy.state !== 'open',
      alreadyFloating: floatingWindowOpenRef.current || floating.isPip,
    });
    if (!float || !window.cloudstream?.openFloatingPlayer) return;
    awayFloatRef.current = 'away';
    void enterWindowsFloating(true);
  });
  useEffect(() => window.cloudstream?.onWindowInAppChanged?.(onInAppChanged), []);

  // Minimised while it loaded, and the viewer has left since: a film that
  // starts now goes above the app they are in, as one already playing does.
  const onStartedWhileAway = useEffectEvent(() => {
    if (!inAppRef.current && buildFloatingPayload()) onInAppChanged(false);
  });
  const startSeenFor = useRef<string | null>(null);
  useEffect(() => {
    if (!hasStartedPlayback || !isPlaying || startSeenFor.current === streamUrl) return;
    startSeenFor.current = streamUrl;
    onStartedWhileAway();
  }, [hasStartedPlayback, isPlaying, streamUrl]);

  // If the viewer clicks "Return" in the app while the Windows floating player is open, close it cleanly.
  useEffect(() => {
    if (floatingWindowOpen && !hidden && !mini) {
      void window.cloudstream?.closeFloatingPlayer?.({ restoreMain: true });
    }
  }, [floatingWindowOpen, hidden, mini]);

  const buildFloatingPayloadRef = useRef(buildFloatingPayload);
  buildFloatingPayloadRef.current = buildFloatingPayload;

  // Keep the Windows floating window synced if the episode/source changes (e.g. Next Episode).
  // Not when it opens: the open carried the payload, and this video is paused by
  // then, so a second payload here made the floating window start paused.
  const floatingSyncedRef = useRef(false);
  useEffect(() => {
    if (!floatingWindowOpen) {
      floatingSyncedRef.current = false;
      return;
    }
    if (!floatingSyncedRef.current) {
      floatingSyncedRef.current = true;
      return;
    }
    const payload = buildFloatingPayloadRef.current();
    if (!payload) return;
    videoRef.current?.pause();
    void window.cloudstream?.updateFloatingPlayer?.(payload);
  }, [floatingWindowOpen, prepared?.playbackUrl, activeSubtitle, subtitleStyle]);

  useEffect(
    () => () => {
      if (floatingWindowOpenRef.current) {
        void window.cloudstream?.closeFloatingPlayer?.({ restoreMain: false });
      }
    },
    []
  );

  const toggleMiniPlayer = useCallback(() => {
    if (showMini) {
      onExpand?.();
      return;
    }
    if (!onMinimize) return;
    if (isWindowFullScreen()) {
      fullscreenOwnedRef.current = false;
      setWindowFullScreen(false);
    }
    if (document.fullscreenElement) {
      void document.exitFullscreen?.().catch(() => undefined);
    }
    minimizePlayer();
  }, [showMini, onExpand, onMinimize, minimizePlayer]);

  /** Opened with its key, the panel takes the keyboard; opened with the mouse, it does not. */
  const sourcePanelByKeyRef = useRef(false);
  const keyboardStateRef = useRef({
    hasSources: Boolean(sourceSession),
    togglePlay,
    seekBy,
    seekTo,
    toggleFullscreen,
    toggleMiniPlayer,
    toggleMute,
    toggleSubtitles,
    cycleSubtitles,
    onBack,
    onExpand,
    showMini,
    series,
    nextEpisode,
    previousEpisode,
    onSelectEpisode,
    skipOffer,
    channelStep,
    onLastChannel,
    panelOpen,
    sourcePanelOpen,
    subtitlePanelOpen,
    downloadPanelOpen,
    skipTimesOpen,
    setPanelOpen,
    setSourcePanelOpen,
    setSubtitlePanelOpen,
    setDownloadPanelOpen,
    setSkipTimesOpen,
    openSidePanel,
    volume,
    setVolume,
    isMuted,
    setIsMuted,
    speed,
    setSpeed,
    duration,
    activeSubtitle,
    setActiveSubtitle,
    allSubtitles,
    isNativeEngine,
    notify,
    showOsd,
    revealControls,
  });

  keyboardStateRef.current = {
    hasSources: Boolean(sourceSession),
    togglePlay,
    seekBy,
    seekTo,
    toggleFullscreen,
    toggleMiniPlayer,
    toggleMute,
    toggleSubtitles,
    cycleSubtitles,
    onBack,
    onExpand,
    showMini,
    series,
    nextEpisode,
    previousEpisode,
    onSelectEpisode,
    skipOffer,
    channelStep,
    onLastChannel,
    panelOpen,
    sourcePanelOpen,
    subtitlePanelOpen,
    downloadPanelOpen,
    skipTimesOpen,
    setPanelOpen,
    setSourcePanelOpen,
    setSubtitlePanelOpen,
    setDownloadPanelOpen,
    setSkipTimesOpen,
    openSidePanel,
    volume,
    setVolume,
    isMuted,
    setIsMuted,
    speed,
    setSpeed,
    duration,
    activeSubtitle,
    setActiveSubtitle,
    allSubtitles,
    isNativeEngine,
    notify,
    showOsd,
    revealControls,
  };

  useEffect(() => {
    // Still mounted while hidden — ignore all shortcuts while off screen.
    if (suppressPlayerOverlay) return;

    const onKey = (e: KeyboardEvent) => {
      const state = keyboardStateRef.current;
      const target = (e.target as HTMLElement | null)?.tagName ? e.target as HTMLElement : null;
      const fromOverlay = e.currentTarget !== window;
      const player = fromOverlay ? overlayRef.current : containerRef.current;
      const activeEl = player?.ownerDocument.activeElement;
      const onButton = target?.tagName === 'BUTTON';
      const onSlider = target?.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range';

      const isTextEntryTarget = isPlayerTextEntryTarget(
        target
          ? {
              tagName: target.tagName,
              type: (target as HTMLInputElement).type,
              isContentEditable: target.isContentEditable,
            }
          : null
      );

      const isFocusInsidePlayer = Boolean(
        player && (player.contains(activeEl ?? null) || player.contains(target))
      );

      // `C` toggles mini player on/off even when minimized and browsing the app,
      // provided focus is not in a text input or modal dialog.
      const isMiniToggleKey =
        (e.key === 'c' || e.key === 'C') && !e.ctrlKey && !e.metaKey && !e.altKey;
      const isModalOpen = Boolean(document.querySelector('[aria-modal="true"], dialog[open]'));

      if (
        !shouldHandlePlayerKeydown({
          hidden: suppressPlayerOverlay,
          mini: state.showMini && !isMiniToggleKey,
          isFocusInsidePlayer,
          isTextEntryTarget,
          isModalBlocking: isMiniToggleKey && isModalOpen,
        })
      ) {
        return;
      }

      if (e.defaultPrevented) return;
      if (fromOverlay && !isTextEntryTarget && (e.ctrlKey || e.metaKey || e.key === 'F12')) {
        if (!window.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code,
          ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey, cancelable: true }))) {
          e.preventDefault();
        }
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (shouldRevealControlsForKey(e.key)) {
        state.revealControls();
      }
      if (
        shouldYieldKeyToControl({
          key: e.key,
          onButton,
          onSlider,
          inSidePanel: Boolean(target?.closest('.player-panel, [data-popover]')),
        })
      ) {
        return;
      }

      if (isTextEntryTarget) {
        if (e.key === 'Escape') {
          target?.blur();
        }
        return;
      }

      // If a button or range slider currently has focus, blur it so browser default doesn't hijack player shortcuts
      if (onButton || onSlider) player?.focus({ preventScroll: true });

      switch (e.key) {
        case ' ':
        case 'k':
        case 'K':
          e.preventDefault();
          state.togglePlay();
          break;
        case 'ArrowRight':
        case 'ArrowLeft':
        case 'l':
        case 'L':
        case 'j':
        case 'J': {
          e.preventDefault();
          // Shift+arrow is the fine step; letters always take the full one.
          const forward = e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L';
          const step = e.shiftKey && e.key.startsWith('Arrow') ? FINE_SKIP_SECONDS : SKIP_SECONDS;
          const delta = forward ? step : -step;
          const position = state.seekBy(delta);
          state.showOsd({ kind: 'seek', delta, position, duration: state.duration });
          state.revealControls();
          break;
        }
        case 'ArrowUp': {
          e.preventDefault();
          const next = Math.min(1, Math.round((state.volume + 0.05) * 100) / 100);
          state.setVolume(next);
          if (state.isMuted) state.setIsMuted(false);
          state.showOsd({ kind: 'volume', volume: next, muted: false });
          state.revealControls();
          break;
        }
        case 'ArrowDown': {
          e.preventDefault();
          const next = Math.max(0, Math.round((state.volume - 0.05) * 100) / 100);
          state.setVolume(next);
          if (next === 0) state.setIsMuted(true);
          state.showOsd({ kind: 'volume', volume: next, muted: next === 0 || state.isMuted });
          state.revealControls();
          break;
        }
        case 'm':
        case 'M':
          e.preventDefault();
          state.toggleMute();
          state.revealControls();
          break;
        case 'F11':
        case 'f':
        case 'F':
          if (e.key === 'F11' && !fromOverlay) break; // The owner already handles this via its menu.
          e.preventDefault();
          if (!e.repeat && !state.showMini) state.toggleFullscreen();
          break;
        case 'c':
        case 'C':
          e.preventDefault();
          if (!e.repeat) state.toggleMiniPlayer();
          break;
        case 'v':
        case 'V':
          e.preventDefault();
          state.cycleSubtitles();
          state.revealControls();
          break;
        case '0':
        case '1':
        case '2':
        case '3':
        case '4':
        case '5':
        case '6':
        case '7':
        case '8':
        case '9': {
          e.preventDefault();
          const pct = Number(e.key) / 10;
          const targetTime = state.duration * pct;
          state.seekTo(targetTime);
          state.showOsd({ kind: 'jump', position: targetTime, duration: state.duration });
          state.revealControls();
          break;
        }
        case 'Home':
          e.preventDefault();
          state.seekTo(0);
          state.showOsd({ kind: 'jump', position: 0, duration: state.duration });
          state.revealControls();
          break;
        case 'End':
          e.preventDefault();
          if (state.duration > 0) {
            state.seekTo(Math.max(0, state.duration - 1));
            state.showOsd({ kind: 'jump', position: Math.max(0, state.duration - 1), duration: state.duration });
          }
          state.revealControls();
          break;
        case '>':
        case '.':
        case ']': {
          e.preventDefault();
          const currentIndex = SPEEDS.findIndex((s) => Math.abs(s - state.speed) < 0.05);
          const nextIndex = currentIndex >= 0 && currentIndex < SPEEDS.length - 1 ? currentIndex + 1 : currentIndex;
          const nextSpeed = SPEEDS[nextIndex] ?? state.speed;
          state.setSpeed(nextSpeed);
          state.showOsd({ kind: 'speed', speed: nextSpeed });
          state.revealControls();
          break;
        }
        case '<':
        case ',':
        case '[': {
          e.preventDefault();
          const currentIndex = SPEEDS.findIndex((s) => Math.abs(s - state.speed) < 0.05);
          const prevIndex = currentIndex > 0 ? currentIndex - 1 : 0;
          const prevSpeed = SPEEDS[prevIndex] ?? state.speed;
          state.setSpeed(prevSpeed);
          state.showOsd({ kind: 'speed', speed: prevSpeed });
          state.revealControls();
          break;
        }
        case 's':
        case 'S':
          e.preventDefault();
          state.openSidePanel('subtitles', true);
          state.revealControls();
          break;
        case 'o':
        case 'O':
          if (state.hasSources && !e.repeat) {
            e.preventDefault();
            sourcePanelByKeyRef.current = !state.sourcePanelOpen;
            state.openSidePanel('sources', true);
            state.revealControls();
          }
          break;
        case 'e':
        case 'E':
          if (state.series || state.channelStep) {
            e.preventDefault();
            state.openSidePanel('episodes', true);
            state.revealControls();
          }
          break;
        case 'n':
        case 'N':
          if (state.nextEpisode && state.onSelectEpisode) {
            e.preventDefault();
            state.onSelectEpisode(state.nextEpisode);
          }
          break;
        case 'i':
        case 'I':
          if (state.skipOffer) {
            e.preventDefault();
            state.skipOffer.run();
          }
          break;
        case 'p':
        case 'P':
          if (state.previousEpisode && state.onSelectEpisode) {
            e.preventDefault();
            state.onSelectEpisode(state.previousEpisode);
          }
          break;
        case 'PageUp':
        case 'PageDown':
          if (state.channelStep) {
            e.preventDefault();
            state.channelStep(e.key === 'PageUp' ? -1 : 1);
          }
          break;
        case 'Backspace':
          if (state.onLastChannel) {
            e.preventDefault();
            state.onLastChannel();
          }
          break;
        case 'Escape':
          if (e.repeat) break;
          if (isWindowFullScreen()) {
            e.preventDefault();
            fullscreenOwnedRef.current = false;
            setWindowFullScreen(false);
          } else if (state.showMini) {
            e.preventDefault();
            state.onExpand?.();
          } else if (state.panelOpen || state.sourcePanelOpen || state.subtitlePanelOpen || state.downloadPanelOpen || state.skipTimesOpen) {
            state.setSkipTimesOpen(false);
            state.setPanelOpen(false);
            state.setSourcePanelOpen(false);
            state.setSubtitlePanelOpen(false);
            state.setDownloadPanelOpen(false);
          } else {
            state.onBack();
          }
          break;
        default:
          break;
      }
    };
    const overlay = overlayHost?.ownerDocument.defaultView;
    window.addEventListener('keydown', onKey);
    overlay?.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      overlay?.removeEventListener('keydown', onKey);
    };
  }, [suppressPlayerOverlay, overlayHost]);

  useEffect(() => {
    if (!hidden && !mini && !listening) {
      playerElement()?.focus({ preventScroll: true });
    }
  }, [hidden, mini, listening, overlayHost, playerElement]);

  // Close any open side-panel when the user clicks outside it on the player.
  // Clicking the video canvas itself does not force hidden controls open so
  // quiet single-click pause and double-click fullscreen never flash chrome.
  const handlePlayerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement;
      if (target?.closest('.player__top, .player__controls, .player-panel, [data-popover]')) {
        revealControls();
      }
      const player = playerElement();
      const focused = player?.ownerDocument.activeElement;
      if (focused !== player && !focused?.closest('.player-panel, [data-popover]')) player?.focus({ preventScroll: true });
      if (!panelOpen && !sourcePanelOpen && !subtitlePanelOpen && !downloadPanelOpen && !skipTimesOpen) return;
      // If the click is inside a .player-panel element, leave it open. A menu
      // opened from a panel is drawn in the body (`ui/PopoverPortal`), outside
      // the panel's DOM but inside its React tree, so its presses arrive here
      // too and must not read as a click outside.
      if (target.closest('.player-panel, [data-popover]')) return;
      // Also ignore clicks on the toolbar buttons that toggle the panels.
      if (target.closest('[data-panel-toggle]')) return;
      setSkipTimesOpen(false);
      setPanelOpen(false);
      setSourcePanelOpen(false);
      setSubtitlePanelOpen(false);
      setDownloadPanelOpen(false);
    },
    [panelOpen, sourcePanelOpen, subtitlePanelOpen, downloadPanelOpen, skipTimesOpen, playerElement, revealControls]
  );

  const miniFrame = useMiniFrame(showMini);

  const handlePlayerWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      // Don't intercept scroll inside menus or panels (e.g. subtitle track list, episodes list, source list)
      const target = e.target as HTMLElement | null;
      if (
        target?.closest('.player-panel') ||
        target?.closest('[data-popover]') ||
        target?.closest('.ui-menu__list') ||
        target?.closest('.hover-menu') ||
        target?.closest('.player__menu')
      ) {
        return;
      }

      if (Math.abs(e.deltaY) < 2) return;
      e.preventDefault();

      if (wheelActionRef.current === 'seek') {
        // Scrolling up -> forward (fast-forward); scrolling down -> backward
        const forward = e.deltaY < 0;
        // Scale seek jump with scroll intensity for fast scrubbing, minimum SKIP_SECONDS
        const absDelta = Math.abs(e.deltaY);
        const multiplier = absDelta > 100 ? Math.min(6, Math.floor(absDelta / 50)) : 1;
        const delta = (forward ? SKIP_SECONDS : -SKIP_SECONDS) * multiplier;
        const position = seekBy(delta);
        showOsd({ kind: 'seek', delta, position, duration });
        revealControls();
      } else {
        // Default: volume control
        // Scaling with scroll intensity:
        // Slow tick (~2 to ~30): 0.02 - 0.03 for fine adjustments
        // Normal tick (~30 to ~100): 0.05
        // Fast/vigorous flick (>150): scales rapidly so a single vigorous scroll
        // can sweep straight from 0 to 100% or 100% to 0 (mute).
        const absDelta = Math.abs(e.deltaY);
        let step = 0.05;
        if (absDelta < 25) {
          step = 0.02;
        } else if (absDelta < 60) {
          step = 0.03;
        } else if (absDelta >= 450) {
          step = 1.0; // Instant 0 <-> 100% on a full flick
        } else if (absDelta > 200) {
          // Quadratic scaling for strong flicks (e.g. delta 300 gives step ~0.65, delta 400 gives step ~0.9)
          step = Math.min(1.0, Math.round((Math.pow(absDelta / 450, 1.8)) * 100) / 100);
        } else if (absDelta > 100) {
          step = Math.min(0.25, Math.round((absDelta / 600) * 100) / 100);
        }
        const change = e.deltaY < 0 ? step : -step;
        const currentVol = isMuted ? 0 : volume;
        const next = Math.max(0, Math.min(1, Math.round((currentVol + change) * 100) / 100));
        setVolume(next);
        if (next > 0 && isMuted) {
          setIsMuted(false);
        } else if (next === 0 && !isMuted) {
          setIsMuted(true);
        }
        showOsd({ kind: 'volume', volume: next, muted: next === 0 });
        revealControls();
      }
    },
    [duration, isMuted, revealControls, seekBy, showOsd, volume]
  );

  /**
   * Geometry for the floating window.
   *
   * Applied as inline style on the same element the full-screen player uses.
   * Swapping a class alone cannot express a position the user dragged to, and
   * rendering a second player would mean a second `<video>` — which is the one
   * thing this component must never do.
   */
  const miniStyle: React.CSSProperties | undefined = showMini
    ? {
        left: miniFrame.frame.x,
        top: miniFrame.frame.y,
        width: miniFrame.frame.width,
        height: miniFrame.height,
      }
    : undefined;

  const playerClass = `player${showPlayerControls ? '' : ' player--idle'}` +
    (hidePlayerCursor ? ' player--cursor-hidden' : '') +
    (showMini ? ' player--mini' : effectiveDedicatedControls ? ' player--docked' : ' player--overlay') +
    (showMini && floatingMode === 'background' ? ' player--audio-only' : '') +
    (miniWaiting ? ' player--mini-waiting' : '') +
    (showMini && miniFrame.isDragging ? ' player--dragging' : '') +
    (showMini && miniFrame.isResizing && miniFrame.resizeDirection
      ? ` player--resizing player--resizing-${miniFrame.resizeDirection}` : '');
  const renderChrome = (content: React.ReactNode) => overlayHost
    ? createPortal(
        <div
          className={`${playerClass} player--native-overlay`}
          ref={overlayRef}
          tabIndex={-1}
          onMouseEnter={handlePlayerEnter}
          onMouseLeave={handlePlayerLeave}
        >
          {content}
        </div>, overlayHost,
      )
    : content;

  const listed = channels?.find((channel) => channel.url === progress?.mediaUrl);
  const stationChannel = progress?.mediaUrl && isRadioAddress(progress.mediaUrl)
    ? {
        name: title,
        url: progress.mediaUrl,
        apiName: providerProvenance?.provider ?? '',
        type: 'Live' as const,
        posterUrl: progress.posterUrl ?? posterUrl,
        country: '',
        language: '',
        categories: [],
      }
    : undefined;
  const open = privacy.state === 'open';
  const stepTo = (by: 1 | -1) => {
    if (channelStep) return () => channelStep(by);
    const episode = by < 0 ? previousEpisode : nextEpisode;
    return episode && onSelectEpisode ? () => onSelectEpisode(episode) : undefined;
  };
  const seekable = live
    ? rewind && { start: rewind.start, end: rewind.edge }
    : duration > 0 && { start: 0, end: duration };
  const audioBar = listening && barHost ? createPortal(
    <AudioBar
      title={open ? episodeTitle || title : 'Playing'}
      posterUrl={open ? progress?.posterUrl ?? series?.posterUrl ?? posterUrl : undefined}
      detail={open ? (episodeTitle ? title : listed?.language) || undefined : undefined}
      channel={open ? listed ?? stationChannel : undefined}
      status={shownStatus}
      playing={isPlaying}
      live={live}
      timeline={seekable ? { ...seekable, at: currentTime, onSeek: (to) => seekTo(to, { mode: 'exact' }) } : null}
      volume={volume}
      muted={isMuted}
      onVolume={(next) => {
        setVolume(next);
        if (next > 0 && isMuted) setIsMuted(false);
      }}
      onToggleMute={() => setIsMuted((muted) => !muted)}
      onTogglePlay={togglePlay}
      onPrevious={stepTo(-1)}
      onNext={stepTo(1)}
      onLast={onLastChannel}
      onRetry={shownStatus?.tone === 'error' && shownStatus.needsViewer
        ? sourceSession?.onRestart ?? restartStream
        : undefined}
      onClose={onBack}
      expanded={audioExpanded}
      onToggleExpanded={() => {
        setAudioExpanded(!audioExpanded);
        void window.cloudstream?.setPlayerPreferences({ audioExpanded: !audioExpanded });
      }}
      streams={sourceSession && sessionSources.length > 1 ? (
        <SourcePanel
          open
          sources={sessionSources}
          activeInfoHash={sourceSession.activeInfoHash}
          searching={!sourceSession.searchDone}
          searched={sourceSession.searched}
          totalIndexers={sourceSession.totalIndexers}
          cancelled={sourceSession.searchCancelled}
          switchingTo={pendingSourceHash}
          error={sourceSession.phase === 'error' ? sourceSession.error : undefined}
          onClose={() => {
            setAudioExpanded(false);
            void window.cloudstream?.setPlayerPreferences({ audioExpanded: false });
          }}
          onSelect={(source) => {
            setPendingSourceHash(source.infoHash);
            switchSourceKeepingPosition(source);
          }}
          onRefresh={sourceSession.onRefresh}
          sourceStates={sourceSession.sourceStates}
          rememberedHash={rememberedHash}
        />
      ) : undefined}
    />,
    barHost,
  ) : null;

  return (
    <>
    <div
      ref={containerRef}
      data-aspect={aspect}
      tabIndex={-1}
      className={playerClass}
      // `display: none` rather than unmounting: see the `hidden` prop. The
      // element keeps its buffer, its position and its decoder.
      //
      // The subtitle tokens ride along here because `::cue` is not reachable
      // from an inline style — the stylesheet owns those rules and reads these
      // custom properties from the player root.
      style={
        suppressPlayerOverlay
          ? { display: 'none' }
          : { ...(miniStyle ?? {}), ...subtitleCssVariables(subtitleStyle) }
      }
      aria-hidden={suppressPlayerOverlay || undefined}
      onMouseMove={revealControls}
      onFocusCapture={handleControlsFocusCapture}
      onMouseEnter={handlePlayerEnter}
      onMouseLeave={handlePlayerLeave}
      onWheel={handlePlayerWheel}
      onPointerDown={(e) => {
        if (showMini) {
          containerRef.current?.focus({ preventScroll: true });
          miniPointerDownRef.current = { x: e.clientX, y: e.clientY };
          miniFrame.startDrag(e);
        } else {
          handlePlayerPointerDown(e);
        }
      }}
      onPointerUp={(e) => {
        if (!showMini || e.button !== 0) return;
        const target = e.target as HTMLElement | null;
        if (
          target?.closest(
            '.player-mini__top, .player-mini__bar, .player-mini__progress, .player-mini__resize, .player-mini__resize-edge'
          )
        ) {
          return;
        }
        // A tap plays and pauses, and there is nothing to play yet.
        if (miniWaiting) return;
        const down = miniPointerDownRef.current;
        if (!down || !isPointerTap(down.x, down.y, e.clientX, e.clientY)) return;
        if (privacy.state !== 'open') return;
        if (miniClickTimerRef.current) window.clearTimeout(miniClickTimerRef.current);
        miniClickTimerRef.current = window.setTimeout(() => {
          togglePlay();
        }, 190);
      }}
      onDoubleClick={(e) => {
        if (!showMini) return;
        const target = e.target as HTMLElement | null;
        if (
          target?.closest(
            '.player-mini__top, .player-mini__bar, .player-mini__progress, .player-mini__resize, .player-mini__resize-edge'
          )
        ) {
          return;
        }
        if (miniClickTimerRef.current) {
          window.clearTimeout(miniClickTimerRef.current);
          miniClickTimerRef.current = null;
        }
        onExpand?.();
      }}
    >
      {/*
        The mini player's own chrome.

        A separate, much smaller control set rather than the full one scaled
        down: at 420px the real controls are unusable — a seek bar three hundred
        pixels wide with eleven buttons on it — and the things wanted from a
        window in the corner are only ever pause, expand, and close.
      */}
      {showMini && (
        <>
          {miniState && (
            <MiniPlayerStatus
              status={miniState}
              title={title}
              posterUrl={
                privacy.state === 'open' ? progress?.posterUrl ?? series?.posterUrl ?? posterUrl : undefined
              }
              onOpen={onExpand}
            />
          )}
          {/* Top Window Bar: Title, Grip indicator, and Windows-style Top-Right Window Controls */}
          <div className="player-mini__top" role="presentation">
            <div
              className="player-mini__title-wrap"
              title={
                effectiveProvider
                  ? `${episodeTitle || title} — playing from ${effectiveProvider}`
                  : episodeTitle || title
              }
            >
              <GripHorizontal size={13} className="player-mini__grip-icon" />
              <span className="player-mini__title">{episodeTitle || title}</span>
              {/*
                Which provider is playing, on the row. A mini player is where a
                source is most likely to fail unattended, and "it stopped" is
                only actionable if the row says whose it was.
              */}
              {effectiveProvider && (
                <span className="player-mini__source">{effectiveProvider}</span>
              )}
            </div>
            <div className="player-mini__top-actions">
              {onExpand && (
                <button
                  type="button"
                  className="player-mini__btn player-mini__btn--expand"
                  onClick={(e) => {
                    e.stopPropagation();
                    onExpand();
                  }}
                  title="Expand to full player"
                  aria-label="Expand player"
                >
                  <Maximize2 size={13} />
                </button>
              )}
              <button
                type="button"
                className="player-mini__btn player-mini__btn--close"
                onClick={(e) => {
                  e.stopPropagation();
                  onBack();
                }}
                title="Close player"
                aria-label="Close player"
              >
                <X size={14} />
              </button>
            </div>
          </div>

          {/*
            A real timeline, not just a progress hint.

            The reported gap in the mini player was that it could be paused and
            closed and nothing else — no way to skip the recap, no way to see
            where you are. A 420px window has room for a scrubber as long as it
            is the only thing on its row, so it gets its own.

            `player-mini__progress` renders even when the bar is hidden, because
            a still frame with no indication of position looks like a paused
            screenshot rather than a film.
          */}
          <div
            className="player-mini__progress"
            role="presentation"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={1}
              value={Math.min(currentTime, Math.max(1, duration))}
              onChange={(e) => seekTo(Number(e.target.value), { mode: 'exact' })}
              onPointerUp={() => {
                seekControllerRef.current?.flush();
                playerElement()?.focus({ preventScroll: true });
              }}
              aria-label="Seek"
            />
            <div
              className="player-mini__progress-fill"
              style={{ width: `${duration > 0 ? (currentTime / duration) * 100 : 0}%` }}
              aria-hidden
            />
          </div>

          {/* Bottom Controls Bar: Playback controls, Volume, Time and Expand */}
          <div className="player-mini__bar">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                togglePlay();
              }}
              title={isPlaying ? 'Pause' : 'Play'}
              aria-label={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause size={15} /> : <Play size={15} fill="currentColor" />}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setIsMuted((value) => !value);
              }}
              title={isMuted ? 'Unmute' : 'Mute'}
              aria-label={isMuted ? 'Unmute' : 'Mute'}
            >
              {isMuted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            {/*
              A slider rather than mute-only. Volume is the single most likely
              thing to want changed by someone who has put the film in the
              corner to work beside it, and reaching for the full player to do
              it defeats the point of the corner.
            */}
            <input
              className="player-mini__volume"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                const next = Number(e.target.value);
                setVolume(next);
                if (next > 0 && isMuted) setIsMuted(false);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Volume"
            />
            {live ? (
              <span className="player-mini__time"><span className="player__live-mark">Live</span></span>
            ) : <button
              type="button"
              className="player-mini__time player__time-toggle"
              onClick={toggleTimeMode}
              onPointerDown={(e) => e.stopPropagation()}
              title={timeMode === 'total' ? 'Show remaining time' : 'Show total time'}
            >
              {formatTimecode(currentTime)} / {rightHandLabel}
            </button>}
            <div className="player-mini__spacer" />
            {!isNativeEngine && (floating.isPipSupported || Boolean(window.cloudstream?.openFloatingPlayer)) && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void toggleWindowsFloating();
                }}
                title="Open in Windows floating window"
                aria-label="Open in a floating window"
              >
                <PictureInPicture2 size={15} />
              </button>
            )}
            {onExpand && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onExpand();
                }}
                title="Back to full player (C)"
                aria-label="Expand player"
              >
                <Maximize2 size={15} />
              </button>
            )}
          </div>

          {/* Windows-style resizable corners and edges for mini player */}
          <div
            className="player-mini__resize player-mini__resize--nw"
            onPointerDown={miniFrame.startResize('nw')}
            title="Resize (Top-Left)"
            role="presentation"
          />
          <div
            className="player-mini__resize player-mini__resize--ne"
            onPointerDown={miniFrame.startResize('ne')}
            title="Resize (Top-Right)"
            role="presentation"
          />
          <div
            className="player-mini__resize player-mini__resize--sw"
            onPointerDown={miniFrame.startResize('sw')}
            title="Resize (Bottom-Left)"
            role="presentation"
          />
          <div
            className="player-mini__resize player-mini__resize--se"
            onPointerDown={miniFrame.startResize('se')}
            title="Resize (Bottom-Right)"
            role="presentation"
          />
          <div
            className="player-mini__resize-edge player-mini__resize-edge--n"
            onPointerDown={miniFrame.startResize('n')}
            title="Resize (Top)"
            role="presentation"
          />
          <div
            className="player-mini__resize-edge player-mini__resize-edge--s"
            onPointerDown={miniFrame.startResize('s')}
            title="Resize (Bottom)"
            role="presentation"
          />
          <div
            className="player-mini__resize-edge player-mini__resize-edge--w"
            onPointerDown={miniFrame.startResize('w')}
            title="Resize (Left)"
            role="presentation"
          />
          <div
            className="player-mini__resize-edge player-mini__resize-edge--e"
            onPointerDown={miniFrame.startResize('e')}
            title="Resize (Right)"
            role="presentation"
          />
        </>
      )}
      <video
        ref={videoRef}
        className={`player__video player__video--${aspect}${privacy.state === 'open' ? '' : ' player__video--protected'}${isNativeEngine ? '' : ' player__video--dom-cues'}`}
        playsInline
        crossOrigin="anonymous"
        // Asked of the picture itself: an HLS playlist need not say it has one.
        onLoadedData={(e) => readPicture(e.currentTarget)}
        onResize={(e) => readPicture(e.currentTarget)}
        onEmptied={() => setSoundOnly(false)}
      >
        {/* Selection is driven by TextTrack.mode in the effect above, not by
            `default` — see there for why. */}
        {allSubtitles.map((sub) => (
          <track key={sub.url} kind="subtitles" label={sub.name} src={sub.url} />
        ))}
      </video>

      {/* The `<video>` path's subtitles, drawn as DOM so they can be picked up
          and placed; the track still decides what shows and when. */}
      <SubtitleOverlay
        videoRef={videoRef}
        active={!isNativeEngine && privacy.state === 'open'}
        interactive={!showMini}
        placement={{ x: subtitleStyle.positionX ?? DEFAULT_SUBTITLE_STYLE.positionX ?? 0.5, lift: subtitleStyle.position }}
        onCommit={handleSubtitlePlaced}
        onClick={handleSurfaceClick}
        onDoubleClick={handleSurfaceDoubleClick}
      />

      {!isNativeEngine && !isBuffering && soundOnly && (
        <div className="player__sound" aria-hidden>
          <Poster src={progress?.posterUrl} title={title} decorative fallback={null} />
          <p>{title}</p>
        </div>
      )}

      {isNativeEngine && capability && prepared?.playbackUrl && ownWindow !== null && (
        <NativeEngineStage
          url={prepared.playbackUrl}
          protection={isProtectedStream ? { drm: capability.drm, transport: capability.transport } : undefined}
          onSnapshot={handleMpvSnapshot}
          videoCovered={Boolean(suppressPlayerOverlay || privacy.state !== 'open' || error ||
            switchingTo || switchError || isResolving || isInspecting || showUpNext ||
            (floatingMode === 'background' && showMini))}
          composited={Boolean(overlayHost)}
          headers={activeSource?.directHeaders}
          title={episodeTitle ? `${title} — ${episodeTitle}` : title}
          separate={separateNative}
          onEmbedded={setNativeEmbedded}
          onPointerActivity={revealControls}
          paused={handoff?.paused}
          speed={handoff?.speed}
          audioTrackId={handoff?.audioId}
          subtitleTrackId={handoff?.subtitleId}
          startProtected={privacy.state !== 'open'}
          startSeconds={handoff?.position ?? nativeStartSeconds}
          audioLanguage={wantedAudioLanguage()}
          initialVolume={audioSettings.current.volume}
          initialMuted={audioSettings.current.muted}
          externalSubtitles={allSubtitles.filter(sub => !handoff || sub.url === activeSubtitle)}
          externalAudioTracks={activeSource?.audioTracks}
          selectedSubtitle={activeSubtitle}
          onProgress={(position, total) => {
            // The new stream is playing, so the position it was opened at is spent.
            if (carriedAt !== undefined && position > 0) setCarriedPosition(null);
            // Feeds the same state the `<video>` path writes, so the existing
            // save interval, the resume point and the up-next card all work
            // without knowing which engine produced the numbers.
            if (seekControllerRef.current!.acceptEnginePosition(position)) {
              currentPositionRef.current = position;
              setCurrentTime(position);
            }
            if (total > 0 && !live) {
              setDuration(total);
              durationRef.current = total;
            }
          }}
          onEnded={() => {
            if (!reachedTheEnd(currentPositionRef.current, durationRef.current)) return;
            if (nextEpisode && onSelectEpisode && !upNextDismissed) onSelectEpisode(nextEpisode);
          }}
          onError={(message) => {
            setError(message);
            // No engine is left to try this link with, so the next link gets its turn.
            if (!hasStartedRef.current) skipRef.current?.(message);
          }}
          onOpenFailed={(message) => {
            // Nothing else here can open a protected stream, so its next link gets the turn.
            if (isProtectedStream) {
              setError(message);
              skipRef.current?.(message);
            } else if (inAppFor.current === streamUrl) setError(message);
            else forceTranscodeRef.current?.({ inApp: true, asMeasured: true });
          }}
          /* The engine is playing. Whatever raised the panel — this engine's own
             earlier attempt, or the rung of the ladder that handed the source
             here — has been answered by the film being on screen. */
          onRecovered={() => setError(null)}
        />
      )}

      {renderChrome(<>
      {privacy.state !== 'open' && (
        <PlaybackPrivacyOverlay
          state={privacy.state}
          onPlay={privacy.requestPlay}
          onBack={onBack}
          compact={showMini}
        />
      )}

      {/* Full-bleed click surface that cleanly delegates single-click play/pause and double-click fullscreen */}
      {!showMini && (
        <div
          className="player__click-surface"
          // A stray click must not reveal a protected video; Play and Space are the explicit asks.
          onClick={privacy.state === 'open' ? handleSurfaceClick : undefined}
          onDoubleClick={handleSurfaceDoubleClick}
          role="presentation"
        />
      )}

      {/*
        One stack per anchor, laid out in flow.

        These were four independently positioned `absolute` boxes — the external
        banner at `top: 4.5rem`, the components notice at `top: 4.2rem`, the
        strategy note at `bottom: 5.5rem`, the toasts at `bottom: 6.5rem`. Any
        two that were true at once overlapped, and since none of them paints an
        opaque background the two messages rendered *through each other*: the
        reported "two messages one layer upon the other". They can genuinely
        co-occur — a stream being converted, on a machine missing the components
        that would convert it, while a download finishes — so suppressing one
        was never the answer. Stacked in a column they simply sit beside each
        other, and the stack itself carries the blur.
      */}
      <div className="player__messages player__messages--top">
        {externalControl && (
          <div className="player__external-banner">
            <MonitorPlay size={18} />
            <div>
              <strong>Playing in {externalControl.playerName}</strong>
              <span>
                {externalControl.capability === 'full'
                  ? 'The controls below are connected to it.'
                  : 'This player cannot be controlled from here — use its own window.'}
              </span>
            </div>
            <Button
              onClick={() => {
                void window.cloudstream?.externalStop();
                setExternalControl(null);
                setExternalSnapshot(null);
              }}
            >
              Bring playback back here
            </Button>
          </div>
        )}
        {/* Silence with no error is the worst possible failure mode: the volume
            control works, the video plays, and nothing says why. If the audio
            cannot be decoded and the components that would fix it are missing,
            say so on screen. */}
        {audioNeedsComponents && (
          <div className="player__audio-notice">
            <AlertTriangle size={14} />
            <span>
              {isDeveloper
                ? 'This stream needs conversion to play here, and the media components are missing. Install them in Settings to enable Matroska, HEVC and Dolby audio.'
                : 'This file needs extra components to play here. You can install them in Settings.'}
            </span>
          </div>
        )}
        {!isResolving && !showMini && sourceSession && !sourceSession.searchDone && sourceSession.totalIndexers > 1 && (
          <button
            type="button"
            className="player__discovery-pill"
            onClick={(e) => {
              e.stopPropagation();
              setSourcePanelOpen(true);
            }}
            title="Sources are still being found in the background — click to browse"
          >
            <Loader2 size={12} className="spin" aria-hidden="true" />
            <span>
              {sourceSession.widened ? 'Finding more sources…' : 'Searching sources…'}{' '}
              {searchProgress({
                searched: sourceSession.searched, total: sourceSession.totalIndexers,
                found: sourceSession.sources.length, goal: sourceSession.goal,
              }).count}
            </span>
          </button>
        )}
      </div>

      {/* Resolving a source for another episode happens over the live player, so
          it needs its own overlay — the buffering one belongs to the stream that
          is still playing underneath. */}
      {switchingTo && (
        <div className="player__overlay">
          <Loader2 className="spin" size={36} />
          <p>
            Loading {switchingTo.season != null && switchingTo.episode != null
              ? `S${switchingTo.season} E${switchingTo.episode} — `
              : ''}
            {switchingTo.name}
          </p>
          <span className="muted">Searching sources and starting the best one…</span>
        </div>
      )}

      {switchError && !switchingTo && (
        <div className="player__overlay">
          <AlertTriangle size={36} />
          <p>{switchError}</p>
          <div className="player__overlay-actions">
            {series && (
              <Button variant="prominent" icon={List} onClick={() => setPanelOpen(true)}>
                Pick another episode
              </Button>
            )}
            <Button onClick={onBack}>Back</Button>
          </div>
        </div>
      )}

      {isResolving && sourceSession && !switchingTo && (
        <SourceResolveOverlay
          phase={sourceSession.phase === 'playing' ? 'starting' : sourceSession.phase}
          sources={sourceSession.phase === 'searching'
            ? sourceSession.sources.filter((row) => !failedSourceHashes.has(row.infoHash))
            : sourceSession.sources}
          searched={sourceSession.searched}
          totalIndexers={sourceSession.totalIndexers}
          lastIndexerName={sourceSession.lastIndexerName}
          searchDone={sourceSession.searchDone}
          error={sourceSession.error}
          title={title}
          episodeTitle={episodeTitle}
          attempts={sourceSession.attempts}
          onPlayNow={sourceSession.onPlayNow}
          onOpenSources={() => setSourcePanelOpen(true)}
          onRetry={sourceSession.onRefresh}
          onWiden={sourceSession.onWiden}
          canWiden={sourceSession.canWiden}
          walk={sourceSession.walk}
          goal={sourceSession.goal}
          onCancelSearch={sourceSession.onCancelSearch}
          searchCancelled={sourceSession.searchCancelled}
          widened={sourceSession.widened}
          retryingElsewhere={sourceSession.retryingElsewhere}
          tried={sourceSession.tried}
          refreshingOrigin={sourceSession.refreshingOrigin}
          restoring={sourceSession.restoring}
          onRestart={sourceSession.onRestart}
          onBack={onBack}
        />
      )}

      {/*
        INV-RACE-2: the probe gate is visible.

        Between "a source was chosen" and "it is safe to attach", nothing is
        playing and nothing has failed — and a frozen black frame reads as both.
        Inspection is 250 ms on a nearby CDN and a few seconds on a distant one,
        which is exactly long enough for silence to look like a bug.
      */}
      {isInspecting && (
        <div className="player__overlay">
          <Loader2 className="spin" size={36} />
          {isDeveloper ? (
            <>
              <p>Inspecting media…</p>
              <span className="muted">
                Checking the container and codecs so this plays first time.
              </span>
            </>
          ) : (
            <p>Getting it ready…</p>
          )}
        </div>
      )}

      {/*
        What the engine decided, when it decided to do work.

        Silent conversion is indistinguishable from a slow stream, and this is
        the difference between "nothing is happening" and "the audio is being
        converted because Chromium has no Dolby decoder". It clears itself once
        the picture is up.
      */}

      {/*
        Playback failed. One surface, one owner — see `PlaybackErrorPanel` for
        why there used to be two and what that looked like.
      */}
      {error && !switchingTo && !switchError && !isResolving && !isInspecting && (
        <PlaybackErrorPanel
          message={error}
          title={title}
          episodeTitle={episodeTitle}
          streamUrl={streamUrl}
          capability={capability}
          activeSource={activeSource}
          provenance={resolvedProvenance ?? providerProvenance ?? undefined}
          attempts={
            sourceSession && (sourceSession.tried ?? sourceSession.attempts.length) > 0
              ? {
                  tried: sourceSession.tried ?? sourceSession.attempts.length,
                  total: sourceSession.sources.length,
                }
              : undefined
          }
          isNativeEngine={isNativeEngine}
          dead={probeFailure?.dead}
          retrying={converting}
          onDownload={() => void handleDownloadCurrentMedia()}
          onChooseAnother={() => {
            // The in-player list, not `onBack` — leaving the player to change
            // source loses the position and the place in the series, which is
            // the whole reason the in-player switcher exists.
            if (sourceSession && sourceSession.sources.length > 0) setSourcePanelOpen(true);
            else onBack();
          }}
          onConvertHere={isProtectedStream ? undefined : () => forceTranscodeRef.current?.()}
        />
      )}

      {isBuffering && !error && !switchingTo && !switchError && !isResolving && !isInspecting && (
        <div className="player__overlay">
          <Loader2 className="spin" size={36} />
          {/* A swarm is a torrent's story. Said of an HTTP stream it is simply
              untrue, and said to a viewer it is a word they did not ask to
              learn — so the peer count and the swarm go together, behind the
              mode, and standard mode gets the one fact that is always true. */}
          <p>{isDeveloper && stats ? 'Buffering from peers…' : 'Buffering…'}</p>
          {/* Connected, and the opening of the file is still on its way: said
              in both modes, because "Buffering…" alone at 0:00 reads as stuck. */}
          {stats && !hasStartedPlayback && startOfFilePercent(stats) !== null && (
            <span className="muted">Getting the start of the file · {startOfFilePercent(stats)}%</span>
          )}
          {(() => {
            const metrics = formatBufferingMetrics({
              receivedBytes: stats
                ? stats.downloaded
                : isNativeEngine
                  ? nativeSnapshot?.cachedBytes
                  : hlsTransfer.receivedBytes,
              speedBytesPerSec: stats
                ? stats.downloadSpeed
                : isNativeEngine
                  ? nativeSnapshot?.cacheSpeedBytes
                  : hlsTransfer.speedBytesPerSec,
              bufferAheadLabel: bufferAhead,
            });
            if (!metrics && !(stats && isDeveloper)) return null;
            return (
              <span className="muted player__buffer-meta">
                {metrics}
                {stats && isDeveloper
                  ? `${metrics ? ' · ' : ''}${stats.peers} peer${stats.peers === 1 ? '' : 's'} · ${(stats.progress * 100).toFixed(1)}%`
                  : null}
              </span>
            );
          })()}
          {stats?.isStalled && (
            <>
              {/* Stalled is not a diagnostic, it is the reason the viewer is
                  still looking at a spinner — so it is said in both modes, and
                  only the swarm arithmetic behind it is held back. */}
              <span className="muted">
                {isDeveloper ? (
                  <>
                    Nothing has arrived for {Math.round(stats.stalledMs / 1000)}s
                    {stats.peers === 0 ? ' and no peers have connected' : ''}. This swarm
                    is probably dead.
                  </>
                ) : (
                  <>Nothing is arriving from this source. Another one should work.</>
                )}
              </span>
              <div className="player__overlay-actions">
                {/* A dead swarm is the case where downloading is *also* the
                    honest suggestion: the same bytes are not arriving either
                    way, and another source is the real fix. */}
                <Button variant="prominent" icon={List} onClick={() => setSourcePanelOpen(true)}>
                  Choose another source
                </Button>
              </div>
            </>
          )}
          {stats && !stats.isStalled && stats.peers === 0 && isDeveloper && (
            <span className="muted">
              No peers yet. If this persists the swarm may be dead — try a source with more seeders.
            </span>
          )}
          {/*
            Shown while the viewer is already waiting, which is the only moment
            the answer is worth anything. Most of it is not something the app can
            fix — a four-seeder swarm is a four-seeder swarm — but an unnamed
            limit reads as "this app is slow", and that was the report.
          */}
          {swarmLimit && !stats?.isStalled && (
            <span className="muted">
              {swarmLimit.summary}
              {swarmLimit.advice ? `. ${swarmLimit.advice}` : '.'}
            </span>
          )}
        </div>
      )}

      {/* Volume, seek and speed from the keyboard: one indicator, updated in
          place (playerOsd.ts). Toasts below are for things that happened. */}
      {osd && (() => {
        const shown = describeOsd(osd);
        return (
          <div className="player__osd" role="status" aria-live="polite" aria-atomic="true">
            {osd.kind === 'volume' &&
              (shown.level === 0 ? <VolumeX size={16} aria-hidden /> : <Volume2 size={16} aria-hidden />)}
            <span className="player__osd-primary">{shown.primary}</span>
            {shown.secondary && <span className="player__osd-secondary">{shown.secondary}</span>}
            {shown.level !== undefined && (
              <span className="player__osd-level" aria-hidden>
                <span style={{ width: `${shown.level * 100}%` }} />
              </span>
            )}
          </div>
        );
      })()}

      <div className="player__messages player__messages--bottom">
        {showStrategyNote && capability && (
          <div className="player__strategy-note">{capability.explanation}</div>
        )}
        {mismatchWarning && (
          <div className="player__mismatch" role="alert">
            <span>{mismatchWarning}</span>
            <Button
              size="compact"
              variant="prominent"
              onClick={() => {
                warningAnswerRef.current = 'chose-another';
                setMismatchWarning(null);
                setSourcePanelOpen(true);
              }}
            >
              Choose another source
            </Button>
            <Button
              size="compact"
              onClick={() => {
                warningAnswerRef.current = 'kept-watching';
                setMismatchWarning(null);
              }}
            >
              Keep watching
            </Button>
          </div>
        )}
        {/* Above the controls, clear of the seek bar, gone in four seconds. */}
        {toasts.length > 0 && (
          <div className="player__toasts" role="status" aria-live="polite">
            {toasts.map((toast) => (
              <div key={toast.id} className={`player__toast player__toast--${toast.tone}`}>
                {toast.text}
              </div>
            ))}
          </div>
        )}
      </div>

      <header
        className={`player__top${showPlayerControls ? '' : ' hidden'}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setIsHoveringControls(true)}
        onMouseLeave={() => setIsHoveringControls(false)}
      >
        <div className="player__titles">
          <div className="player__title-row">
            {onOpenDetail && progress?.mediaUrl ? (
              <button
                type="button"
                className="player__title-btn"
                onClick={onOpenDetail}
                title="Open title details"
                aria-label={`Open details for ${title}`}
              >
                <h2>{title}</h2>
                <span className="player__title-info-icon" aria-hidden="true">
                  <Info size={14} />
                </span>
              </button>
            ) : (
              <h2>{title}</h2>
            )}
            {progress?.mediaUrl && (() => {
              const pageSaved = savedBookmark?.mediaUrl === progress.mediaUrl;
              const savedCount = pageSaved ? savedPlaybacks.length : 0;
              const toPlay = [...(pageSaved ? [savedBookmark] : []), ...otherSaves].flatMap((page) =>
                playbacksOf(page).map((saved) => ({ page, saved })),
              );
              if (!pageSaved && toPlay.length === 0) {
                return (
                  <button
                    type="button"
                    className="player__title-search player__title-save-btn"
                    onClick={() => void saveCurrentPlayback('add')}
                    title="Save this source, tracks and position to Library › Bookmarks"
                    aria-label="Save playback"
                  >
                    <BookmarkPlus size={14} />
                    <span>Save</span>
                  </button>
                );
              }
              const items: MenuItem[] = !pageSaved
                ? [
                    {
                      label: 'Save this source too',
                      description: 'Kept with the ones you saved for this title',
                      icon: BookmarkPlus,
                      onSelect: () => void saveCurrentPlayback('add'),
                    },
                  ]
                : isCurrentSourceSaved
                ? [
                    {
                      label: 'Update position & tracks',
                      description: 'Save current timestamp and audio/subtitle tracks',
                      icon: RefreshCw,
                      onSelect: () => void saveCurrentPlayback('add'),
                    },
                    {
                      label: savedCount > 1 ? 'Remove this saved source' : 'Remove from Bookmarks',
                      description:
                        savedCount > 1
                          ? `Keeps the other ${savedCount - 1} saved source${savedCount - 1 === 1 ? '' : 's'}`
                          : undefined,
                      icon: Trash2,
                      tone: 'danger',
                      onSelect: () => void removeCurrentSavedSource(),
                    },
                    ...(savedCount > 1
                      ? [
                          {
                            label: `Remove all saved (${savedCount})`,
                            icon: Trash2,
                            tone: 'danger' as const,
                            separatorBefore: true,
                            onSelect: () => void removeAllSavedSources(),
                          },
                        ]
                      : []),
                  ]
                : [
                    {
                      label: 'Save as source',
                      description:
                        savedCount > 0
                          ? `Keep existing ${savedCount} and add this version`
                          : 'Add this source to Bookmarks',
                      icon: BookmarkPlus,
                      onSelect: () => void saveCurrentPlayback('add'),
                    },
                    {
                      label: 'Update saved source',
                      description: 'Replace the latest saved source with this one',
                      icon: RefreshCw,
                      onSelect: () => void saveCurrentPlayback('replace'),
                    },
                    {
                      label: savedCount > 1 ? `Remove all saved (${savedCount})` : 'Remove from Bookmarks',
                      icon: Trash2,
                      tone: 'danger',
                      separatorBefore: true,
                      onSelect: () => void removeAllSavedSources(),
                    },
                  ];
              if (onPlaySaved) {
                const entries: MenuItem[] = [];
                for (const { page, saved } of toPlay) {
                  if (!saved.source) continue;
                  const action = isWorthTryingFirst(saved.source) ? 'Play' : 'Find again';
                  const key = playbackSourceKey(saved);
                  entries.push({
                    label: `${action} · ${savedSourceName(saved)}`,
                    description: saved.source.title,
                    icon: Play,
                    onSelect: () => onPlaySaved(savedPlaybackTarget(page, saved)),
                    action: {
                      icon: Trash2,
                      label: `Remove ${savedSourceName(saved)}`,
                      tone: 'danger',
                      onSelect: () => void removeSavedSource(page, key),
                    },
                  });
                }
                if (entries.length) {
                  // Controls first (save, update, remove); the list of saved sources to play follows.
                  entries[0].separatorBefore = true;
                  items.push(...entries);
                }
              }
              const buttonLabel = isCurrentSourceSaved
                ? toPlay.length > 1
                  ? `Saved (${toPlay.length})`
                  : 'Saved'
                : toPlay.length > 0
                  ? `Save (${toPlay.length})`
                  : 'Save';
              return (
                <Menu
                  className="player__saved-sources"
                  align="start"
                  label="Saved source options"
                  onOpenChange={onMenuOpenChange}
                  header={
                    toPlay.length > 0
                      ? `${toPlay.length} saved source${toPlay.length === 1 ? '' : 's'} for this title`
                      : 'Saved page'
                  }
                  items={items}
                  trigger={(triggerProps) => (
                    <button
                      type="button"
                      {...triggerProps}
                      className={`player__title-search player__title-save-btn${isCurrentSourceSaved ? ' player__title-search--on' : ''}`}
                      title={
                        isCurrentSourceSaved
                          ? 'Play or manage saved sources'
                          : 'Play a saved source or save this one'
                      }
                      aria-label={buttonLabel}
                    >
                      {isCurrentSourceSaved ? <BookmarkCheck size={14} /> : <BookmarkPlus size={14} />}
                      <span>{buttonLabel}</span>
                    </button>
                  )}
                />
              );
            })()}
            {onSearchTitle && (
              <button
                type="button"
                className="player__title-search"
                /* The clean title, not the release name: "Avengers Age of Ultron"
                   finds the film, while "Avengers.Age.of.Ultron.2015.1080p.WEB-DL"
                   finds nothing on any catalogue. */
                onClick={() => onSearchTitle(title)}
                title={`Search for "${title}"`}
                aria-label={`Search for ${title}`}
              >
                <Search size={15} />
              </button>
            )}
          </div>
          {(episodeTitle || currentEpisode) && (
            <p>
              {/* Where you are in the series belongs on screen, not one click
                  away in a panel — it is the first thing a viewer checks. */}
              {currentEpisode?.season != null && currentEpisode?.episode != null && (
                <span className="player__episode-badge">
                  S{currentEpisode.season} · E{currentEpisode.episode}
                </span>
              )}
              {episodeTitle ?? currentEpisode?.name}
              {series && orderedEpisodes.length > 0 && currentIndex >= 0 && (
                <span className="player__episode-count">
                  {currentIndex + 1} of {orderedEpisodes.length}
                </span>
              )}
            </p>
          )}
          {/*
            What is playing, from the source record itself — never from the
            screen the title was opened on. One quiet line: provider, the
            extension and repository behind it, then the release's own facts.
            The release name sits in the tooltip; it used to be a second line
            labelled "Refined from", which on a title reopened from the library
            printed the search query of some earlier session.
          */}
          {(effectiveProvider || currentResolution > 0) && (
            <div
              className="player__provenance"
              title={activeSource?.title ? `Release: ${activeSource.title}` : undefined}
            >
              {effectiveProvider && <span className="player__provenance-provider">{effectiveProvider}</span>}
              {ratedProvider && ratedProvider === effectiveProvider && ratedWork ? (
                <SourceVote
                  provider={ratedProvider}
                  work={ratedWork}
                  content={series ? 'series' : 'movie'}
                  onVoted={(message) => notify(message)}
                />
              ) : null}
              {(resolvedProvenance?.extensionName ?? providerProvenance?.extensionName) &&
                (resolvedProvenance?.extensionName ?? providerProvenance?.extensionName) !==
                  effectiveProvider && (
                  <span>{resolvedProvenance?.extensionName ?? providerProvenance?.extensionName}</span>
                )}
              {(resolvedProvenance?.repositoryName ?? providerProvenance?.repositoryName) && (
                <span>{resolvedProvenance?.repositoryName ?? providerProvenance?.repositoryName}</span>
              )}
              {activeSource && currentResolution > 0 ? (
                <span title={describeQuality(activeSource).detail}>{formatResolutionLabel(currentResolution)}</span>
              ) : null}
              {activeSource?.parsed?.videoCodec && activeSource.parsed.videoCodec !== 'Unknown' && (
                <span className="player__provenance-codec">{activeSource.parsed.videoCodec}</span>
              )}
              {activeSource?.parsed?.languages?.length ? (
                <span>{activeSource.parsed.languages.slice(0, 3).join(' · ')}</span>
              ) : null}
            </div>
          )}
        </div>
        <div className="player__top-right">
          {incognito && (
            <div
              className="player__incognito-badge"
              title="Incognito Mode: Playback progress and history are not saved"
            >
              <EyeOff size={13} />
              <span>Incognito</span>
            </div>
          )}
          {stats && (
            <div className="player__stats">
              {isDeveloper && (
                <span title="Peers"><Users size={14} /> {stats.peers}</span>
              )}
              {/* The rate stays in both modes: it is how fast the film is
                  arriving, which is a fact about their evening rather than about
                  our swarm. */}
              <span title="Download speed"><Gauge size={14} /> {formatTransferRate(stats.downloadSpeed)}</span>
            </div>
          )}
          {/* Window actions sit together at the top right, as in the trailer
              player: the title and what is playing own the left. */}
          <div className="player__window-actions">
            {/*
              Minimise, beside Close and deliberately not folded into it.

              They are opposite intentions — "I am done with this" and "keep this
              running while I do something else" — and a viewer who wants the second
              and gets the first has lost their place and their buffer.
            */}
            {onMinimize && (
              <Button
                variant="ambient"
                iconOnly
                icon={Minimize2}
                onClick={(e) => {
                  e.stopPropagation();
                  minimizePlayer();
                }}
                aria-label="Minimise the player"
                title={
                  minimizesTo === 'window'
                    ? 'Detach into a floating window (C)'
                    : floatingMode === 'background'
                      ? 'Keep the sound playing while you browse (C)'
                      : 'Mini player — keep playing while you browse (C)'
                }
              />
            )}
            {/*
              Offered only when it can actually work. `requestPictureInPicture`
              rejects for a stream routed to mpv — that renders in mpv's own window
              and has no surface to detach — and a button that is present and
              refuses is worse than one that is absent, because it reads as the
              floating player being broken rather than as unavailable here.
            */}
            {!isNativeEngine && (floating.isPipSupported || Boolean(window.cloudstream?.openFloatingPlayer)) && (
              <Button variant="ambient" iconOnly icon={PictureInPicture2} aria-pressed={floatingWindowOpen || floating.isPip} onClick={(e) => { e.stopPropagation(); void toggleWindowsFloating(); }} aria-label={floatingWindowOpen || floating.isPip ? 'Close the floating window' : 'Open in a floating window'} title={ floating.isPip ? 'Bring playback back into the app' : 'Float above other applications, like a browser' } />
            )}
            <Button
              variant="ambient"
              iconOnly
              icon={X}
              onClick={(e) => {
                e.stopPropagation();
                onBack();
              }}
              aria-label="Close the player"
              title="Close (Esc)"
            />
          </div>
        </div>
      </header>

      {resumeNotice !== null && !showMini && (
        <div className="player__resume-notice" role="status">
          <span>Resumed at {formatTimecode(resumeNotice)}</span>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              startOver();
            }}
          >
            Start over
          </button>
        </div>
      )}

      {skipOffer && !showUpNext && nextIn === null && (skipOffer.fresh || showPlayerControls) && (
        <Button
          variant="prominent"
          size={showMini ? 'compact' : undefined}
          className="player__skip"
          icon={SkipForward}
          title={`${skipOffer.label} (I)`}
          onClick={(event) => {
            event.stopPropagation();
            skipOffer.run();
          }}
        >
          {skipOffer.label}
        </Button>
      )}

      {(showUpNext || nextIn !== null) && nextEpisode && (
        <UpNextCard
          episode={nextEpisode}
          secondsRemaining={nextIn ?? secondsLeft}
          countdownFrom={nextIn === null ? UP_NEXT_LEAD_SECONDS : NEXT_AFTER_SECONDS}
          isLoading={Boolean(switchingTo)}
          onPlayNow={() => onSelectEpisode?.(nextEpisode)}
          onDismiss={() => setUpNextDismissed(true)}
        />
      )}

      {series && (
        <EpisodePanel
          series={series}
          open={!mini && panelOpen}
          onClose={() => setPanelOpen(false)}
          onSelectEpisode={(episode) => {
            setPanelOpen(false);
            onSelectEpisode?.(episode);
          }}
        />
      )}

      {channelStep && !mini && panelOpen && (
        <ChannelPanel
          channels={channels ?? []}
          currentUrl={progress?.mediaUrl}
          onClose={() => setPanelOpen(false)}
          onPick={(channel) => {
            setPanelOpen(false);
            onSelectChannel?.(channel);
          }}
        />
      )}

      {sourceSession && (
        <SourcePanel
          open={!mini && sourcePanelOpen}
          openedByKey={sourcePanelByKeyRef}
          sources={sessionSources}
          activeInfoHash={sourceSession.activeInfoHash}
          searching={!sourceSession.searchDone}
          searched={sourceSession.searched}
          totalIndexers={sourceSession.totalIndexers}
          cancelled={sourceSession.searchCancelled}
          switchingTo={pendingSourceHash}
          error={sourceSession.phase === 'error' ? sourceSession.error : undefined}
          onClose={() => setSourcePanelOpen(false)}
          onSelect={(source) => {
            setPendingSourceHash(source.infoHash);
            switchSourceKeepingPosition(source);
            // Close on choose: the panel covers the video, and leaving it up
            // over the stream the viewer just asked for is what made picking a
            // source feel like nothing had happened.
            setSourcePanelOpen(false);
          }}
          onRefresh={sourceSession.onRefresh}
          onRefreshOrigin={sourceSession.onRefreshOrigin}
          onRemoveOrigin={sourceSession.onRemoveOrigin}
          refreshingOrigin={sourceSession.refreshingOrigin}
          onWiden={sourceSession.onWiden}
          canWiden={sourceSession.canWiden}
          walk={sourceSession.walk}
          goal={sourceSession.goal}
          onCancelSearch={sourceSession.onCancelSearch}
          onDownload={sourceSession.onDownloadSource}
          sourceStates={sourceSession.sourceStates}
          rememberedHash={rememberedHash}
          leadOrigin={selectedProviderOf(progress?.mediaUrl)}
          staleSources={sourceSession.staleSources}
          mediaContext={{
            title,
            originalTitle,
            episodeTitle,
            year: progress?.year ?? series?.year,
            mediaType: series || progress?.season !== undefined ? 'Series' : 'Movie',
            season: progress?.season ?? subtitleContext?.season,
            episode: progress?.episode ?? subtitleContext?.episode,
            imdbId: subtitleContext?.imdbId,
            mediaUrl: progress?.mediaUrl ?? series?.currentEpisodeUrl ?? series?.pageUrl,
            provider: providerProvenance?.provider ?? activeSource?.providerName,
            extensionName: providerProvenance?.extensionName,
            repositoryName: providerProvenance?.repositoryName,
            activeInfoHash: sourceSession.activeInfoHash,
            positionSeconds: currentTime,
            durationSeconds: duration || capability?.metadata?.durationSeconds,
            engine: isProtectedStream ? 'protected (WebView2)' : isNativeEngine ? 'native (mpv)' : isConverted ? 'ffmpeg conversion' : 'browser',
            strategy: capability?.requiredStrategy,
            container: capability?.metadata?.formatName ?? capability?.transport,
            videoCodec: capability?.metadata?.video
              ? `${capability.metadata.video.codec} ${capability.metadata.video.bitDepth}-bit`
              : undefined,
            videoResolution: capability?.metadata?.video
              ? `${capability.metadata.video.width}x${capability.metadata.video.height}`
              : undefined,
            videoHdr: capability?.metadata?.video?.isHdr,
            audioTracks: capability?.metadata?.audio?.map(
              (t) => `${t.codec}/${t.channels}ch${t.language ? `:${t.language}` : ''}`
            ),
            subtitleCount: allSubtitles.length || capability?.metadata?.subtitles?.length,
            searchSummary: sourceSession.walk ? providerCoverage(sourceSession.walk) : undefined,
          }}
        />
      )}

      <SubtitlePanel
        open={!mini && subtitlePanelOpen}
        imdbId={subtitleContext?.imdbId}
        title={title}
        episodeTitle={episodeTitle}
        // Lets the extension provider be asked for the subtitles it published
        // with the stream, which is the only set that exists for a title no
        // catalogue carries and so has no IMDb id to search by.
        mediaUrl={progress?.mediaUrl}
        sourceUrl={activeSource?.directUrl}
        season={subtitleContext?.season}
        episode={subtitleContext?.episode}
        embedded={subtitleChoices}
        activeUrl={selectedSubtitle}
        onClose={() => setSubtitlePanelOpen(false)}
        onSelect={handleSelectSubtitle}
        year={progress?.year}
        releaseName={activeSource?.title}
        delay={subtitleDelay}
        onDelayChange={setSubtitleDelay}
        currentTime={currentTime}
        onStyleChange={setSubtitleStyle}
        playerStyle={subtitleStyle}
        canDragOnVideo={!isNativeEngine}
      />

      <SkipTimesPanel
        open={!mini && skipTimesOpen && skipWork !== null}
        segments={segments}
        marks={segmentMarks}
        time={currentTime}
        duration={duration}
        isEpisode={isEpisode}
        onMark={markSegment}
        onSeek={seekTo}
        onClose={() => setSkipTimesOpen(false)}
      />

      <PlayerDownloadPanel
        open={!mini && downloadPanelOpen}
        tasks={downloadQueue}
        current={currentDownload ?? null}
        currentTitle={episodeTitle ? `${title} — ${episodeTitle}` : title}
        currentDetail={[
          currentResolution ? formatResolutionLabel(currentResolution) : null,
          activeSource?.indexerName ?? providerProvenance?.provider ?? null,
        ]
          .filter(Boolean)
          .join(' · ')}
        onDownloadCurrent={isProtectedStream ? undefined : () => void handleDownloadCurrentMedia()}
        onClose={() => setDownloadPanelOpen(false)}
        onPause={(id) => window.cloudstream?.pauseDownload(id)}
        onResume={(id) => window.cloudstream?.resumeDownload(id)}
        onRemove={(id) => window.cloudstream?.removeDownload(id)}
        onReveal={(filePath) => window.cloudstream?.revealInFolder(filePath)}
        onOpenDownloads={
          onOpenDownloads
            ? () => {
                setDownloadPanelOpen(false);
                onOpenDownloads();
              }
            : undefined
        }
      />

      <footer
        className={`player__controls${showPlayerControls ? '' : ' hidden'}`}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
        onMouseEnter={() => setIsHoveringControls(true)}
        onMouseLeave={() => setIsHoveringControls(false)}
      >
        {showQuickSourceSwitch && sourceSession && (() => {
          const nav = adjacentSources(sessionSources, sourceSession.activeInfoHash, selectedProviderOf(progress?.mediaUrl));
          if (nav.ordered.length < 2) return null;
          const stepSource = (target: TorrentResult | null, targetIndex: number) => {
            if (!target || pendingSourceHash) return;
            setPendingSourceHash(target.infoHash);
            switchSourceKeepingPosition(target);
            const res = describeQuality(target).label;
            const origin = originOf(target);
            const parts = [`Source ${targetIndex + 1}/${nav.ordered.length}`, res, origin].filter(Boolean);
            showOsd({ kind: 'text', text: parts.join(' · ') });
            revealControls();
            playerElement()?.focus({ preventScroll: true });
          };
          return (
            <div className="player__quick-sources-row">
              <div className="player__quick-sources" role="group" aria-label="Quick source switcher">
                <button
                  type="button"
                  className="player__quick-source-btn"
                  disabled={!nav.previous || Boolean(pendingSourceHash)}
                  onClick={(e) => {
                    e.stopPropagation();
                    stepSource(nav.previous, nav.currentIndex - 1);
                  }}
                  aria-label="Previous source"
                  title={
                    nav.previous
                      ? `Previous source (${nav.currentIndex}/${nav.ordered.length}): ${nav.previous.title}`
                      : 'First source'
                  }
                >
                  <ChevronLeft size={14} />
                </button>
                <span className="player__quick-source-count" aria-live="polite">
                  {nav.currentIndex + 1}/{nav.ordered.length}
                </span>
                <button
                  type="button"
                  className="player__quick-source-btn"
                  disabled={!nav.next || Boolean(pendingSourceHash)}
                  onClick={(e) => {
                    e.stopPropagation();
                    stepSource(nav.next, nav.currentIndex + 1);
                  }}
                  aria-label="Next source"
                  title={
                    nav.next
                      ? `Next source (${nav.currentIndex + 2}/${nav.ordered.length}): ${nav.next.title}`
                      : 'Last source'
                  }
                >
                  <ChevronRight size={14} />
                </button>
              </div>
            </div>
          );
        })()}
        {(!live || rewind) && <div
          ref={seekBarRef}
          className="player__seek"
          onMouseMove={onSeekHover}
          onMouseLeave={onSeekLeave}
          onClick={onSeekClick}
          onPointerDown={() => {
            setIsInteracting(true);
            revealControls();
          }}
          onPointerUp={() => setIsInteracting(false)}
          onPointerCancel={() => setIsInteracting(false)}
        >
          {/* The full timeline, so the ungathered part of the film is still
              represented on screen rather than simply absent. */}
          <div className="player__seek-track" />
          {stats && (
            <div className="player__seek-torrent" style={{ width: `${stats.progress * 100}%` }} />
          )}
          {rangeSegments(
            shownRanges.map(({ start, end }) => ({ start: start - lineStart, end: end - lineStart })),
            duration - lineStart
          ).map((segment) => (
            <div
              key={segment.left.toFixed(3)}
              className="player__seek-buffer"
              style={{ left: `${segment.left}%`, width: `${segment.width}%` }}
            />
          ))}
          <div className="player__seek-played" style={{ width: `${progressPercent}%` }} />
          {duration > 0 && segments.map((part) => (
            <div
              key={`${part.kind}-${part.start}`}
              className="player__seek-segment"
              style={{ left: `${(part.start / duration) * 100}%`, width: `${((part.end - part.start) / duration) * 100}%` }}
            />
          ))}
          {!live && duration > 0 && chapters.map((chapter) =>
            chapter.timeSeconds > 0 && chapter.timeSeconds < duration ? (
              <div key={chapter.index} className="player__seek-chapter" style={{ left: `${(chapter.timeSeconds / duration) * 100}%` }} />
            ) : null
          )}
          <div className="player__seek-handle" style={{ left: `${progressPercent}%` }} />

          {/*
            The frame is the answer; the time is its caption. It used to stack a
            thumbnail, the time, a signed offset and a "Buffered to …" line,
            which made the tooltip taller than the frame and gave a viewer
            three numbers to read while trying to land fifteen seconds back.
            Now: the frame, with the time on it, and the offset in small type.
          */}
          {!nativeStandalone && hoverTime !== null && (
            <div
              className={`player__preview${previewImage ? ' player__preview--image' : ''}`}
              style={{ '--preview-x': `${hoverX}px` } as React.CSSProperties}
              aria-hidden="true"
            >
              <div className="player__preview-frame">
                {previewImage && <img src={previewImage} alt="" />}
                <span className="player__preview-time">
                  {formatTimecode(hoverTime)}
                  {Math.abs(hoverTime - currentTime) >= 2 && (
                    <em className="player__preview-delta">{formatDeltaSeconds(hoverTime - currentTime)}</em>
                  )}
                </span>
              </div>
              {hoverName && <div className="player__preview-chapter">{hoverName}</div>}
            </div>
          )}

          <input
            className="player__seek-input"
            type="range"
            min={lineStart}
            max={duration || 0}
            step={0.1}
            value={effectiveTime}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // Ignore synthetic or unsupported pointer captures.
              }
              isScrubbingRef.current = true;
              scrubMovedRef.current = false;
              scrubStartXRef.current = e.clientX;
              setIsInteracting(true);
              const time = timeFromPointer(e.clientX);
              if (time !== null) {
                scrubbingTimeRef.current = time;
                setScrubbingTime(time);
                if (!isConverted) {
                  seekTo(time, { mode: 'exact' });
                }
              }
              revealControls();
            }}
            onPointerMove={(e) => {
              if (!isScrubbingRef.current) return;
              e.stopPropagation();
              if (Math.abs(e.clientX - scrubStartXRef.current) > 2) {
                scrubMovedRef.current = true;
              }
              const time = timeFromPointer(e.clientX);
              if (time !== null) {
                scrubbingTimeRef.current = time;
                setScrubbingTime(time);
                if (!isConverted) {
                  seekTo(time, { scrubbing: true });
                }
              }
              revealControls();
            }}
            onChange={(e) => {
              if (isScrubbingRef.current) return;
              const val = Number(e.target.value);
              seekTo(val, { mode: 'exact' });
              revealControls();
            }}
            onPointerUp={(e) => {
              e.stopPropagation();
              finishScrub(e.clientX);
            }}
            onLostPointerCapture={() => finishScrub()}
            onPointerCancel={() => finishScrub()}
            aria-label="Seek"
          />
        </div>}

        <div className="player__buttons">
          {/* Left to right, as in the trailer player: play, the two skips,
              episode steps, volume, then where you are. */}
          <Button
            variant="ambient"
            iconOnly
            icon={isPlaying ? Pause : Play}
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
              revealControls();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
          />

          {(!live || rewind) && <><button
            className="icon-button"
            onClick={(e) => {
              e.stopPropagation();
              const position = seekBy(-SKIP_SECONDS);
              showOsd({ kind: 'seek', delta: -SKIP_SECONDS, position, duration });
              revealControls();
              playerElement()?.focus({ preventScroll: true });
            }}
            aria-label={`Back ${SKIP_SECONDS} seconds`}
            title={`Back ${SKIP_SECONDS}s (←)`}
          >
            <RotateCcw size={18} />
            <span className="icon-button__badge">{SKIP_SECONDS}</span>
          </button>

          <button
            className="icon-button"
            onClick={(e) => {
              e.stopPropagation();
              const position = seekBy(SKIP_SECONDS);
              showOsd({ kind: 'seek', delta: SKIP_SECONDS, position, duration });
              revealControls();
              playerElement()?.focus({ preventScroll: true });
            }}
            aria-label={`Forward ${SKIP_SECONDS} seconds`}
            title={`Forward ${SKIP_SECONDS}s (→)`}
          >
            <RotateCw size={18} />
            <span className="icon-button__badge">{SKIP_SECONDS}</span>
          </button></>}

          {series && (
            <Button variant="ambient" iconOnly icon={SkipBack} onClick={(e) => { e.stopPropagation(); if (previousEpisode && onSelectEpisode) onSelectEpisode(previousEpisode); revealControls(); }} disabled={!previousEpisode} aria-label="Previous episode" title="Previous episode (P)" />
          )}

          {series && (
            <Button variant="ambient" iconOnly icon={SkipForward} onClick={(e) => { e.stopPropagation(); if (nextEpisode && onSelectEpisode) onSelectEpisode(nextEpisode); revealControls(); }} disabled={!nextEpisode} aria-label="Next episode" title="Next episode (N)" />
          )}

          {channelStep && (
            <>
              <Button variant="ambient" iconOnly icon={ChevronUp} onClick={(e) => { e.stopPropagation(); channelStep(-1); }} aria-label="Previous channel" title="Previous channel (Page Up)" />
              <Button variant="ambient" iconOnly icon={ChevronDown} onClick={(e) => { e.stopPropagation(); channelStep(1); }} aria-label="Next channel" title="Next channel (Page Down)" />
            </>
          )}
          {onLastChannel && (
            <Button variant="ambient" iconOnly icon={Undo2} onClick={(e) => { e.stopPropagation(); onLastChannel(); }} aria-label="Last channel" title="Last channel (Backspace)" />
          )}

          <Button
            variant="ambient"
            iconOnly
            icon={isMuted || volume === 0 ? VolumeX : Volume2}
            onClick={(e) => {
              e.stopPropagation();
              setIsMuted((v) => !v);
              revealControls();
            }}
            aria-label={isMuted ? 'Unmute' : 'Mute'}
            title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
          />
          <input
            className="player__volume"
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={isMuted ? 0 : volume}
            onPointerDown={(e) => {
              e.stopPropagation();
              setIsInteracting(true);
              revealControls();
            }}
            onPointerUp={() => {
              setIsInteracting(false);
              playerElement()?.focus({ preventScroll: true });
            }}
            onPointerCancel={() => setIsInteracting(false)}
            onChange={(e) => {
              setVolume(Number(e.target.value));
              setIsMuted(false);
              revealControls();
            }}
            aria-label="Volume"
          />

          {live ? (
            <span className="player__time player__live">
              {behind > 0 ? (
                <>
                  <span>-{formatTimecode(behind)}</span>
                  <Button size="compact" onClick={(e) => { e.stopPropagation(); goLive(); revealControls(); }}>Go live</Button>
                </>
              ) : (
                <span className="player__live-mark">Live</span>
              )}
            </span>
          ) : (
          <button
            type="button"
            className="player__time player__time-toggle"
            onClick={toggleTimeMode}
            title={timeMode === 'total' ? 'Click to show remaining time' : 'Click to show total time'}
          >
            {formatTimecode(currentTime)} / {rightHandLabel}
          </button>
          )}
          {!live && showBufferedTime && bufferAhead && (
            <span className="player__buffer-ahead" title="Buffered ahead of the playhead">
              {bufferAhead}
            </span>
          )}

          <div className="player__spacer" />

          {(series || channelStep) && (
            <Button
              variant="ambient"
              iconOnly
              icon={List}
              aria-pressed={panelOpen}
              data-panel-toggle
              onClick={(e) => {
                e.stopPropagation();
                openSidePanel('episodes', true);
                revealControls();
              }}
              aria-label={series ? 'Episodes' : 'Channels'}
              title={series ? 'Episodes (E)' : 'Channels (E)'}
            />
          )}

          {sourceSession && (
            <button
              className={`icon-button${sourcePanelOpen ? ' active' : ''}`}
              data-panel-toggle
              onClick={(e) => {
                e.stopPropagation();
                sourcePanelByKeyRef.current = false;
                openSidePanel('sources', true);
                revealControls();
              }}
              aria-label="Sources"
              title="Sources (O)"
            >
              <Radio size={18} />
              {sourceSession.sources.length > 0 && (
                <span className="icon-button__badge">{sourceSession.sources.length}</span>
              )}
            </button>
          )}

          {/*
            One Download button. It used to be two near-identical icons — one
            downloaded this video, the other opened the downloads list — plus
            a status pill, and nothing said which was which. The panel it opens
            leads with "Download this video" (or this video's progress), so the
            single icon covers both and the difference is explained in words.
          */}
          {showDownloadButton && !live && (
          <button
            className={`icon-button ${downloadPanelOpen ? 'active' : ''}`}
            data-panel-toggle
            onClick={(e) => {
              e.stopPropagation();
              openSidePanel('downloads', true);
              revealControls();
            }}
            aria-label="Downloads"
            title={
              currentDownload
                ? `This video: ${currentDownloadLabel(currentDownload)}`
                : activeDownloadsCount > 0
                  ? `Downloads (${activeDownloadsCount} active)`
                  : 'Download this video'
            }
            style={{ position: 'relative' }}
          >
            <Download size={18} />
            {currentDownload && currentDownload.state !== DownloadState.Completed ? (
              <span className="icon-button__progress" aria-hidden>
                {currentDownloadLabel(currentDownload)}
              </span>
            ) : activeDownloadsCount > 0 ? (
              <span className="icon-button__badge icon-button__badge--count">{activeDownloadsCount}</span>
            ) : null}
          </button>
          )}

          <div className="player__media-controls" aria-label="Tracks and quality">
            {((showSubtitlesControl && !soundOnly) || subtitleChoices.length > 0) && (
              subtitleChoices.length > 0 ? (
                <HoverMenu
                  icon={selectedSubtitle ? <Subtitles size={16} /> : <CaptionsOff size={16} />}
                  label="Subtitles"
                  value={selectedSubtitle ?? '__off__'}
                  onChange={(val) => {
                    if (val === '__off__') {
                      handleSelectSubtitle(null, 'Off');
                    } else {
                      const track = subtitleChoices.find((s) => s.url === val);
                      handleSelectSubtitle(val, track?.name, track?.detail);
                    }
                  }}
                  onOpenChange={onMenuOpenChange}
                  triggerText={selectedSubtitle ? subtitleControlLabel : 'Off'}
                  triggerClassName={`player__media-control ${selectedSubtitle ? 'player__media-control--on' : 'player__media-control--off'}`}
                  showChevron={true}
                  options={[
                    {
                      value: '__off__',
                      label: 'Off',
                      icon: <CaptionsOff size={14} />,
                    },
                    ...subtitleChoices.map((track, index) => ({
                      value: track.url,
                      label: subtitleLabels[index],
                      detail: track.detail,
                      icon: <Subtitles size={14} />,
                    })),
                  ]}
                  footer={
                    <button
                      type="button"
                      className="hover-menu__footer-action"
                      onClick={() => {
                        openSidePanel('subtitles');
                        revealControls();
                      }}
                    >
                      <Search size={13} />
                      <span>Search subtitles online...</span>
                    </button>
                  }
                />
              ) : (
                <button
                  type="button"
                  className={`player__media-control ${subtitlePanelOpen ? 'active' : ''} player__media-control--empty`}
                  data-panel-toggle
                  onClick={(e) => {
                    e.stopPropagation();
                    openSidePanel('subtitles', true);
                    revealControls();
                  }}
                  aria-label="Search subtitles"
                  title="Subtitles: None loaded · Click to search online"
                >
                  <Subtitles size={16} />
                  <span>Subtitles</span>
                </button>
              )
            )}

            {qualities.length > 1 ? (
              <HoverMenu
                icon={<Settings2 size={16} />}
                label="Quality"
                value={quality}
                onChange={setQuality}
                onOpenChange={onMenuOpenChange}
                showChevron={true}
                triggerText={quality === AUTO_QUALITY ? 'Auto' : (qualityControlLabel || 'Quality')}
                options={[
                  { value: AUTO_QUALITY, label: 'Auto', detail: qualityControlLabel || undefined },
                  ...qualities.map((q) => ({ value: q.level, label: q.label, detail: q.detail })),
                ]}
              />
            ) : resolutionVariants.length > 1 ? (
              <HoverMenu
                icon={<Settings2 size={16} />}
                label="Quality"
                value={currentResolution}
                onChange={(val) => {
                  const target = resolutionVariants.find((v) => v.resolution === Number(val));
                  // Re-picking the playing rung would restart the same link.
                  if (!target || target.isCurrent) return;
                  showOsd({ kind: 'text', text: `Quality: ${target.label}` });
                  switchSourceKeepingPosition(target.source);
                }}
                onOpenChange={onMenuOpenChange}
                showChevron={true}
                triggerText={qualityControlLabel || 'Quality'}
                options={resolutionVariants.map((v) => ({
                  value: v.resolution,
                  label: v.label,
                  // A separate link, so it can have failed where this one played.
                  detail: v.failed ? 'Failed earlier' : undefined,
                }))}
              />
            ) : qualityControlLabel ? (
              <span
                className="player__media-status"
                title={`Quality: ${qualityControlLabel}`}
                aria-label={`Quality: ${qualityControlLabel}`}
              >
                <Settings2 size={16} />
                <span>{qualityControlLabel}</span>
              </span>
            ) : null}

            {isNativeEngine && !isProtectedStream && (nativeEmbedded || nativeStandalone) && (
              <button type="button" className="player__media-control"
                aria-label={nativeStandalone ? 'Play in this window' : 'Open in separate mpv window'}
                title={nativeStandalone ? 'Play in this window' : 'Open in separate mpv window'}
                disabled={privacy.state !== 'open'}
                onClick={() => {
                  const url = prepared?.playbackUrl;
                  if (!url) return;
                  if (nativeStandalone && !separateNative) {
                    forceTranscodeRef.current?.({ inApp: true });
                    return;
                  }
                  const live = nativeSnapshot?.url === url ? nativeSnapshot : null;
                  const track = live?.subtitleTracks.find(item => item.id === live.selectedSubtitleId);
                  if (!separateNative && isFullscreen) setWindowFullScreen(false);
                  setNativeHandoff({ url, separate: !separateNative, position: live?.positionSeconds ?? currentPositionRef.current,
                    paused: live?.paused ?? !isPlaying, speed, audioId: live?.selectedAudioId ?? undefined,
                    subtitleId: live?.selectedSubtitleId === null ? null : track?.external ? undefined : track?.id });
                }}
              >{nativeStandalone ? <MonitorPlay size={16} /> : <ExternalLink size={16} />}</button>
            )}
            {embeddedAudioChoice ? (isNativeEngine ? (
              audioTracks.length > 1 && (
                <HoverMenu
                  icon={<Volume2 size={16} />}
                  label="Audio"
                  value={activeAudioTrack}
                  onChange={(val) => chooseLiveAudio(val)}
                  onOpenChange={onMenuOpenChange}
                  showChevron={true}
                  triggerText={audioControlLabel}
                  options={audioTracks.map((track) => ({
                    value: track.id,
                    // "Hindi", not "HIN"; the track's own title only when it says something more.
                    label: controlLanguageLabel(track.language, track.label) || track.label,
                    detail: track.label && track.label !== controlLanguageLabel(track.language, track.label) ? track.label : undefined,
                  }))}
                />
              )
            ) : probedAudioTracks.length > 1 ? (
              <HoverMenu
                icon={<Volume2 size={16} />}
                label="Audio"
                value={selectedAudioIndex}
                onChange={(val) => void selectProbedAudio(Number(val))}
                onOpenChange={onMenuOpenChange}
                showChevron={true}
                triggerText={audioControlLabel}
                options={probedAudioTracks.map((track) => ({
                  value: track.index,
                  label: track.label,
                  detail: track.detail,
                }))}
              />
            ) : (
              audioTracks.length > 1 && (
                <HoverMenu
                  icon={<Volume2 size={16} />}
                  label="Audio"
                  value={activeAudioTrack}
                  onChange={(val) => chooseLiveAudio(val)}
                  onOpenChange={onMenuOpenChange}
                  showChevron={true}
                  triggerText={audioControlLabel}
                  options={audioTracks.map((track) => ({
                    value: track.id,
                    // "Hindi", not "HIN"; the track's own title only when it says something more.
                    label: controlLanguageLabel(track.language, track.label) || track.label,
                    detail: track.label && track.label !== controlLanguageLabel(track.language, track.label) ? track.label : undefined,
                  }))}
                />
              )
            )) : languageVariants.length > 1 ? (
              /* The provider sent each language as its own link (PRD §123.4 Case B):
                 choosing one switches source, it is not an embedded track. */
              <HoverMenu
                icon={<Volume2 size={16} />}
                label="Audio"
                value={languageVariants.find((v) => v.isCurrent)?.key ?? ''}
                onChange={(key) => {
                  const target = languageVariants.find((v) => v.key === key);
                  if (!target || target.isCurrent) return;
                  const label = languageSetLabel(target.languages);
                  // A change of language that also had to change quality says so.
                  const qualityNote =
                    currentResolution && target.resolution && target.resolution !== currentResolution
                      ? ` · ${formatResolutionLabel(target.resolution)} (${formatResolutionLabel(currentResolution)} isn't available in ${label})`
                      : '';
                  showOsd({ kind: 'text', text: `Audio: ${label}${qualityNote}` });
                  switchSourceKeepingPosition(target.source);
                }}
                onOpenChange={onMenuOpenChange}
                showChevron={true}
                triggerText={languageSetLabel(languageVariants.find((v) => v.isCurrent)?.languages ?? []) || audioControlLabel}
                options={languageVariants.map((v) => ({
                  value: v.key,
                  label: languageSetLabel(v.languages),
                  detail: v.failed
                    ? 'Failed earlier'
                    : !v.isCurrent && v.resolution && v.resolution !== currentResolution
                      ? formatResolutionLabel(v.resolution)
                      : undefined,
                }))}
              />
            ) : audioControlLabel !== 'Audio' ? (
              <span
                className="player__media-status"
                title={`Audio: ${audioControlLabel}`}
                aria-label={`Audio: ${audioControlLabel}`}
              >
                <Volume2 size={16} />
                <span>{audioControlLabel}</span>
              </span>
            ) : null}
          </div>

          {showSpeedControl && !live && (
            <HoverMenu
              label="Speed"
              value={speed}
              onChange={setSpeed}
              onOpenChange={onMenuOpenChange}
              options={SPEEDS.map((s) => ({ value: s, label: `${s}×` }))}
              triggerText={`${speed}×`}
            />
          )}

          {showAspectControl && (
            <HoverMenu
              label="Display settings"
              value={aspect}
              onChange={(next) => {
                setAspect(next);
                void window.cloudstream?.setSetting('default_aspect_ratio', next);
              }}
              footer={
                <button type="button" className="hover-menu__footer-action"
                  aria-pressed={dedicatedControls}
                  onClick={() => {
                    const next = dedicatedControls ? 'overlay' : 'dedicated';
                    setControlLayout(next);
                    void window.cloudstream?.setSetting(PLAYER_CONTROL_LAYOUT_KEY, next);
                  }}>
                  {dedicatedControls && <Check size={13} aria-hidden />}
                  Dedicated control areas
                </button>
              }
              onOpenChange={onMenuOpenChange}
              options={Object.values(AspectRatioMode).map((mode) => ({ value: mode, label: mode }))}
            />
          )}

          {showNativePlayerBtn && !isProtectedStream && externalPlayers.some(player => !isNativeEngine || player.id !== 'mpv') && streamUrl && (
            <HoverMenu
              icon={<MonitorPlay size={16} />}
              label="Native Player"
              value=""
              onChange={(val) => void handleOpenExternalPlayer(String(val))}
              onOpenChange={onMenuOpenChange}
              options={externalPlayers.filter(player => !isNativeEngine || player.id !== 'mpv').map((p) => ({
                value: p.id,
                label: p.name,
                detail: p.id === 'system-default' ? 'OS Default' : 'Desktop App',
              }))}
              triggerText="Native"
            />
          )}

          {/* Less frequent playback options and diagnostics share one menu. */}
          <PlayerCopyMenu
            title={title}
            episodeTitle={episodeTitle}
            streamUrl={streamUrl}
            capability={capability}
            provenance={providerProvenance}
            activeSource={activeSource}
            allSources={sourceSession?.sources}
            download={currentDownload ?? null}
            onOpenChange={onMenuOpenChange}
            onSkipTimes={skipWork && skipMode !== 'off' ? () => openSidePanel('skip-times') : undefined}
            externalPlayers={isProtectedStream ? [] : isNativeEngine ? externalPlayers.filter(player => player.id !== 'mpv') : externalPlayers}
            onOpenExternal={(playerId) => void handleOpenExternalPlayer(playerId)}
            controlToggles={{
              showSpeed: showSpeedControl,
              onToggleSpeed: (next) => {
                setShowSpeedControl(next);
                void window.cloudstream?.setSetting('playback_speed_enabled_key', String(next));
                void window.cloudstream?.setSetting('player_show_playback_speed', String(next));
              },
              showAspect: showAspectControl,
              onToggleAspect: (next) => {
                setShowAspectControl(next);
                void window.cloudstream?.setSetting('player_resize_enabled_key', String(next));
                void window.cloudstream?.setSetting('player_show_aspect_ratio', String(next));
              },
              showExternalButton: showNativePlayerBtn,
              onToggleExternalButton: (next) => {
                setShowNativePlayerBtn(next);
                void window.cloudstream?.setSetting('player_show_native_player_btn', String(next));
              },
              showBufferedTime,
              onToggleBufferedTime: (next) => {
                setShowBufferedTime(next);
                void window.cloudstream?.setSetting('player_show_buffered_time', String(next));
              },
              showDownloadButton,
              onToggleDownloadButton: (next) => {
                setShowDownloadButton(next);
                if (!next) setDownloadPanelOpen(false);
                void window.cloudstream?.setSetting('player_show_download_btn', String(next));
              },
              showQuickSourceSwitch,
              onToggleQuickSourceSwitch: (next) => {
                setShowQuickSourceSwitch(next);
                void window.cloudstream?.setSetting('player_show_quick_source_switch', String(next));
              },
            }}
            playerState={() => ({
              position: `${Math.floor(currentTime)}s`,
              duration: duration ? `${Math.floor(duration)}s` : undefined,
              paused: !isPlaying,
              volume,
              muted: isMuted,
              speed,
              engine: isProtectedStream ? 'protected (WebView2)' : isNativeEngine ? 'native (mpv)' : isConverted ? 'ffmpeg conversion' : 'browser',
              buffering: isBuffering,
              error: error ?? undefined,
            })}
            onCopyDiagnostics={async (mode) => {
              const response = await window.cloudstream?.reportDiagnostics?.({
                mode,
                context: {
                  title: episodeTitle ? `${title} — ${episodeTitle}` : title,
                  url: streamUrl,
                  source: providerProvenance?.provider,
                },
              });
              return response?.text ?? null;
            }}
          />

          <Button
            variant="ambient"
            iconOnly
            icon={isFullscreen ? Minimize : Maximize}
            onClick={(e) => {
              e.stopPropagation();
              toggleFullscreen();
              revealControls();
              playerElement()?.focus({ preventScroll: true });
            }}
            aria-label="Fullscreen"
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
          />
        </div>
      </footer>

      {extPlayerStatus && (
        <div
          style={{
            position: 'absolute',
            top: '4.5rem',
            left: '50%',
            transform: 'translateX(-50%)',
            backgroundColor: 'rgba(15, 23, 42, 0.95)',
            border: '1px solid rgba(59, 130, 246, 0.4)',
            color: '#60a5fa',
            padding: '0.45rem 1.1rem',
            borderRadius: '20px',
            fontSize: '0.82rem',
            fontWeight: 600,
            boxShadow: '0 8px 24px rgba(0,0,0,0.6)',
            zIndex: 70,
            display: 'flex',
            alignItems: 'center',
            gap: '0.5rem',
            backdropFilter: 'blur(10px)',
            pointerEvents: 'none',
          }}
        >
          <MonitorPlay size={16} />
          <span>{extPlayerStatus}</span>
        </div>
      )}
      </>)}
    </div>
    {audioBar}
    </>
  );
};
