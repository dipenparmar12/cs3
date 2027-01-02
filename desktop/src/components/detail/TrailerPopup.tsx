import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PlaybackPreparation } from '../player/playbackPreparation';
import Hls from 'hls.js';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  PictureInPicture2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  Subtitles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

import type { TitleVideo } from '../../types/metadata';
import {
  buildTrailerQueue,
  current as currentOf,
  step,
  upNext,
  type TrailerQueue,
} from '../../utils/trailerQueue';
import { describeError } from '../../utils/errors';
import { formatTimecode } from '../../utils/format';
import {
  controlsFor,
  conversionSeek,
  isLiveConversionUrl,
  playheadSeconds,
  recoveryPlan,
  timeAtPointer,
} from '../../utils/trailerPlayback';
import { SeekController, type SeekMode, type SeekRequest } from '../player/seekController';
import { isTextEntryTarget, shouldYieldKeyToControl } from '../player/miniPlayerModel';
import {
  evaluateControlsVisibility,
  isRealPointerMove,
  shouldRevealControlsForKey,
  type PointerPosition,
} from '../player/controlsVisibility';
import { useControlsHideDelays } from '../player/useControlsHideDelays';
import { Button } from '../ui';
import { hasOwnSurface } from '../../types/media';

const SKIP_SECONDS = 10;
const FINE_SKIP_SECONDS = 3;

/**
 * Points a conversion URL at a timestamp, replacing any it already carries.
 *
 * A live fragmented MP4 has no index, so seeking is a re-request with `?t=`.
 */
function atTime(url: string, seconds: number): string {
  const [base] = url.split('?');
  const rounded = Math.max(0, Math.round(seconds * 100) / 100);
  return rounded > 0 ? `${base}?t=${rounded}` : base;
}

/** Where the current entry has got to. One entry, one state. */
type Stage =
  | { phase: 'resolving' }
  | {
      phase: 'ready';
      url: string;
      isHls: boolean;
      duration?: number;
      audioLanguage?: string;
      subtitles?: Array<{ name: string; url: string }>;
      sessionId?: string;
    }
  | {
      phase: 'error';
      message: string;
      needsComponents?: boolean;
    };

const AUTOPLAY_SECONDS = 5;

export const TrailerPopup: React.FC<{
  /** Everything the gallery drew, so the queue matches what is on screen. */
  videos: TitleVideo[];
  /** The card that was pressed. */
  startId: string;
  /** The film or series, for the dialog's second line. */
  titleName?: string;
  onClose: () => void;
  /**
   * Shrunk to a corner and still playing, so the rest of the app can be used
   * — the same idea as the main player's mini mode. The `<video>` element is
   * never remounted between the two layouts (same element types, only class
   * names change), which is what keeps the trailer playing through the switch.
   */
  mini?: boolean;
  onMinimize?: () => void;
  onExpand?: () => void;
}> = ({ videos, startId, titleName, onClose, mini = false, onMinimize, onExpand }) => {
  const [queue, setQueue] = useState<TrailerQueue>(() => buildTrailerQueue(videos, startId));
  const video = currentOf(queue);
  const next = useMemo(() => upNext(queue), [queue]);
  const previous = useMemo(() => step(queue, -1), [queue]);

  const [stage, setStage] = useState<Stage>({ phase: 'resolving' });
  const [attempt, setAttempt] = useState(0);
  const [autoplay, setAutoplay] = useState(true);
  /** Counts down after `ended`; null whenever nothing is queued up. */
  const [countdown, setCountdown] = useState<number | null>(null);

  // Playback & UI state
  const [isPlaying, setIsPlaying] = useState(false);
  /** A picture has been shown for this entry; until then the wait is named. */
  const [started, setStarted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [hideDelays] = useControlsHideDelays();
  const [isHoveringControls, setIsHoveringControls] = useState(false);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);

  const popupRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scrubberRef = useRef<HTMLDivElement>(null);
  const activeSessionIdRef = useRef<string | null>(null);
  const lastPointerRef = useRef<PointerPosition | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const pointerInsideRef = useRef<boolean>(true);
  const showControlsRef = useRef<boolean>(showControls);
  showControlsRef.current = showControls;
  /**
   * Read inside element listeners and timers, so they hold refs, not state.
   * `offsetRef` is where the current live conversion started.
   */
  const offsetRef = useRef(0);
  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const isScrubbingRef = useRef(false);
  const scrubbingTimeRef = useRef<number | null>(null);
  const scrubMovedRef = useRef(false);
  const scrubStartXRef = useRef(0);
  const commitSeekRef = useRef<(req: SeekRequest) => void>(() => {});
  const seekControllerRef = useRef<SeekController | null>(null);
  if (seekControllerRef.current === null) {
    seekControllerRef.current = new SeekController({
      onDisplayPosition: (target) => {
        currentTimeRef.current = target;
        setCurrentTime(target);
      },
      onCommit: (req) => commitSeekRef.current(req),
    });
  }
  /** Bumped on every restart and entry change, so a late keyframe answer is dropped. */
  const restartGenerationRef = useRef(0);
  /** Frames were presented for this entry; recoveries spent on it. */
  const hasPlayedRef = useRef(false);
  const recoveriesRef = useRef(0);

  const [elementDuration, setElementDuration] = useState(0);

  const duration =
    (stage.phase === 'ready' && stage.duration) ||
    video?.durationSeconds ||
    elementDuration ||
    0;
  durationRef.current = duration;

  const videoUrl = video?.url;
  const failPlayback = useCallback((detail: string) => {
    void window.cloudstream?.recordDiagnostic?.({
      level: 'warn',
      stage: 'playback',
      url: videoUrl,
      message: `Trailer stopped at ${Math.round(currentTimeRef.current)} of ${Math.round(durationRef.current)} s`,
      detail,
    });
    setStage({ phase: 'error', message: 'This trailer could not be played in the player.' });
  }, [videoUrl]);

  const isLiveConversion = stage.phase === 'ready' && !stage.isHls && isLiveConversionUrl(stage.url);

  const go = useCallback((delta: number) => {
    if (activeSessionIdRef.current) {
      void window.cloudstream?.closePlaybackStream(activeSessionIdRef.current);
      activeSessionIdRef.current = null;
    }
    setQueue((held) => step(held, delta) ?? held);
    setCountdown(null);
    setAttempt(0);
    setCurrentTime(0);
    setElementDuration(0);
    setIsPlaying(false);
    setIsScrubbing(false);
    offsetRef.current = 0;
    currentTimeRef.current = 0;
    isScrubbingRef.current = false;
    scrubbingTimeRef.current = null;
    hasPlayedRef.current = false;
    recoveriesRef.current = 0;
    restartGenerationRef.current += 1;
    seekControllerRef.current?.reset();
  }, []);

  // Escape closes or exits fullscreen
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        isTextEntryTarget(
          target
            ? {
                tagName: target.tagName,
                type: (target as HTMLInputElement).type,
                isContentEditable: target.isContentEditable,
              }
            : null
        )
      ) {
        return;
      }

      if (event.key === 'Escape') {
        if (document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => undefined);
          return;
        }
        // Minimised, the trailer is background: Escape belongs to whatever
        // the viewer is doing now, not to a corner they are not looking at.
        if (mini) return;
        event.stopPropagation();
        // Escape shrinks rather than ends when shrinking is possible: it is
        // the "get out of my way" key, and stopping a trailer halfway is a
        // second decision.
        if (onMinimize) onMinimize();
        else onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, onMinimize, mini]);

  // Keep focus inside the popup when opened/expanded so keyboard shortcuts work immediately
  useEffect(() => {
    if (!mini) {
      popupRef.current?.focus({ preventScroll: true });
    }
  }, [mini]);

  // Read viewer's stored volume preferences
  useEffect(() => {
    void (async () => {
      const response = await window.cloudstream?.getPlayerPreferences?.();
      const element = videoRef.current;
      if (!response?.ok || !element) return;
      const vol = Math.min(1, Math.max(0, response.preferences.volume));
      element.volume = vol;
      element.muted = response.preferences.muted;
      setVolume(vol);
      setMuted(response.preferences.muted);
    })();
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (activeSessionIdRef.current) {
        void window.cloudstream?.closePlaybackStream(activeSessionIdRef.current);
        activeSessionIdRef.current = null;
      }
      seekControllerRef.current?.reset();
    };
  }, []);

  // Fullscreen state listener
  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  /** Resolve, then prepare direct stream. */
  useEffect(() => {
    if (!video) return;
    let cancelled = false;
    const preparation = new PlaybackPreparation();
    let opened = '';

    setStage({ phase: 'resolving' });
    setStarted(false);
    setCountdown(null);
    setCurrentTime(0);
    setElementDuration(0);
    setIsPlaying(false);
    setIsScrubbing(false);
    offsetRef.current = 0;
    currentTimeRef.current = 0;
    isScrubbingRef.current = false;
    scrubbingTimeRef.current = null;
    hasPlayedRef.current = false;
    recoveriesRef.current = 0;
    restartGenerationRef.current += 1;
    seekControllerRef.current?.reset();

    void (async () => {
      const api = window.cloudstream;
      try {
        const resolved = await api?.resolvePromoVideo?.(video.url);
        if (cancelled) return;
        if (!resolved?.ok || !resolved.streamUrl) {
          setStage({
            phase: 'error',
            message: resolved?.needsComponents
              ? 'Direct streaming needs yt-dlp. Settings → Help can install it.'
              : (resolved?.error ?? 'That trailer could not be opened in the player.'),
            needsComponents: resolved?.needsComponents,
          });
          return;
        }

        const prepared = await preparation.start(api, {
          url: resolved.streamUrl,
          isM3u8: resolved.isM3u8,
          isDash: resolved.isDash,
          // Trailers play inside the popup `<video>` element, never in mpv.
          avoidNativeEngine: true,
        });
        if (cancelled) {
          const sid = prepared?.sessionId || resolved.sessionId;
          if (sid) void api?.closePlaybackStream(sid);
          return;
        }
        if (!prepared?.ok || !prepared.playbackUrl) {
          setStage({
            phase: 'error',
            message: prepared?.error ?? 'This trailer could not be prepared for playback.',
            needsComponents: prepared?.needsComponents,
          });
          return;
        }

        opened = prepared.sessionId || resolved.sessionId || '';
        activeSessionIdRef.current = opened || null;

        const strategy = prepared.capability.requiredStrategy;
        if (hasOwnSurface(strategy)) {
          setStage({
            phase: 'error',
            message: 'This video needs the native player, which trailers do not use.',
          });
          return;
        }

        setStage({
          phase: 'ready',
          url: prepared.playbackUrl,
          isHls: strategy === 'HLS_NATIVE' || prepared.capability.transport === 'hls',
          duration: resolved.durationSeconds || video.durationSeconds,
          audioLanguage: resolved.audioLanguage,
          subtitles: resolved.subtitles,
          sessionId: opened,
        });
      } catch (error) {
        if (!cancelled) {
          setStage({ phase: 'error', message: describeError(error) });
        }
      }
    })();

    return () => {
      cancelled = true;
      preparation.cancel();
      if (opened) {
        void window.cloudstream?.closePlaybackStream(opened);
        if (activeSessionIdRef.current === opened) {
          activeSessionIdRef.current = null;
        }
      }
    };
  }, [video, attempt]);

  /** Attach video source. */
  useEffect(() => {
    const element = videoRef.current;
    if (!element || stage.phase !== 'ready') return;

    let hls: Hls | null = null;
    if (stage.isHls && Hls.isSupported()) {
      hls = new Hls({
        enableWorker: true,
        ...(stage.audioLanguage ? { audioPreference: { lang: stage.audioLanguage } } : {}),
      });
      let hlsRecoveries = 0;
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal || !hls) return;
        if (hlsRecoveries < 2) {
          hlsRecoveries += 1;
          if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
            hls.recoverMediaError();
            return;
          }
          if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
            hls.startLoad();
            return;
          }
        }
        failPlayback(`${data.type} ${data.details}`);
      });
      hls.loadSource(stage.url);
      hls.attachMedia(element);
    } else {
      element.src = stage.url;
    }
    // Autoplay can be refused by browser policy: then the Play button is what is next.
    void element.play().catch(() => setStarted(true));

    return () => {
      hls?.destroy();
      if (!hls) {
        element.removeAttribute('src');
        element.load();
      }
    };
  }, [stage, failPlayback]);

  // The next one is read while this one plays, so autoplay moves on without a wait.
  useEffect(() => {
    if (isPlaying && next) void window.cloudstream?.prefetchPromoVideo?.(next.url);
  }, [isPlaying, next]);

  // Synchronize text tracks mode with subtitlesEnabled
  useEffect(() => {
    const element = videoRef.current;
    if (!element || !element.textTracks) return;
    for (let i = 0; i < element.textTracks.length; i++) {
      element.textTracks[i].mode = subtitlesEnabled ? 'showing' : 'hidden';
    }
  }, [subtitlesEnabled, stage]);

  const handleEnded = useCallback(() => {
    setIsPlaying(false);
    if (autoplay && next) setCountdown(AUTOPLAY_SECONDS);
  }, [autoplay, next]);

  // Autoplay countdown timer
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      go(1);
      return;
    }
    const timer = setTimeout(
      () => setCountdown((left) => (left === null ? null : left - 1)),
      1000
    );
    return () => clearTimeout(timer);
  }, [countdown, go]);

  // Time update from video element
  const handleTimeUpdate = useCallback(() => {
    const element = videoRef.current;
    if (!element) return;
    const isConv = stage.phase === 'ready' && !stage.isHls && isLiveConversionUrl(stage.url);
    const now = playheadSeconds(element.currentTime, offsetRef.current, isConv);

    if (element.currentTime > 0) {
      hasPlayedRef.current = true;
    }

    if (isScrubbingRef.current) return;

    if (seekControllerRef.current!.acceptEnginePosition(now)) {
      currentTimeRef.current = now;
      setCurrentTime(now);
    }

    // If near duration on fragmented live pipe, advance cleanly — but never
    // while a seek is still in flight (stale pre-seek ticks must not end it).
    if (
      seekControllerRef.current!.getPendingTarget() === null &&
      duration > 0 &&
      now >= duration - 0.5 &&
      !element.paused
    ) {
      handleEnded();
    }
  }, [stage, duration, handleEnded]);

  const handleSeeked = useCallback(() => {
    const element = videoRef.current;
    if (!element) return;
    const isConv = stage.phase === 'ready' && !stage.isHls && isLiveConversionUrl(stage.url);
    const realPos = playheadSeconds(element.currentTime, offsetRef.current, isConv);
    if (seekControllerRef.current!.onSeekSettled(realPos)) {
      currentTimeRef.current = realPos;
    }
  }, [stage]);

  const togglePlay = useCallback(() => {
    const element = videoRef.current;
    if (!element) return;
    if (element.paused) {
      void element.play().catch(() => undefined);
    } else {
      element.pause();
    }
  }, []);

  /**
   * Restarts the live conversion so it begins at the keyframe at or before
   * `target`, and counts the playhead from that keyframe.
   *
   * The keyframe is asked for first because a stream copy cannot begin
   * anywhere else: restarted at the target and counted from it, the clock ran
   * ahead of the picture by the distance back to the keyframe for the rest of
   * the trailer. See `conversionSeek`.
   */
  const restartConversionAt = useCallback(
    async (target: number, resume: boolean) => {
      const element = videoRef.current;
      if (!element || stage.phase !== 'ready') return;
      const generation = ++restartGenerationRef.current;
      const wanted = Math.max(0, Math.round(target * 100) / 100);
      let keyframe: number | null | undefined;
      try {
        keyframe = (await window.cloudstream?.keyframeAt(stage.url, wanted))?.keyframe;
      } catch {
        keyframe = undefined;
      }
      if (generation !== restartGenerationRef.current || videoRef.current !== element) return;
      const { startsAt, requestAt } = conversionSeek(wanted, keyframe);
      offsetRef.current = startsAt;
      currentTimeRef.current = startsAt;
      // The stream starts at the keyframe, so that is where the seek settled.
      seekControllerRef.current?.onSeekSettled(startsAt);
      element.src = atTime(stage.url, requestAt);
      element.load();
      if (resume) void element.play().catch(() => undefined);
    },
    [stage]
  );

  const commitSeek = useCallback(
    ({ target }: SeekRequest) => {
      const element = videoRef.current;
      if (!element || stage.phase !== 'ready') return;
      const isConv = !stage.isHls && isLiveConversionUrl(stage.url);
      if (isConv) {
        void restartConversionAt(target, !element.paused);
      } else {
        currentTimeRef.current = target;
        element.currentTime = target;
      }
    },
    [stage, restartConversionAt]
  );
  commitSeekRef.current = commitSeek;

  const seekTo = useCallback(
    (targetSeconds: number, opts?: { scrubbing?: boolean; mode?: SeekMode }) => {
      if (stage.phase !== 'ready') return;
      seekControllerRef.current!.seekTo(targetSeconds, {
        isConverted: isLiveConversion,
        scrubbing: opts?.scrubbing,
        mode: opts?.mode,
        duration: durationRef.current,
        currentPosition: currentTimeRef.current,
      });
    },
    [stage.phase, isLiveConversion]
  );

  const seekBy = useCallback(
    (delta: number) => {
      if (stage.phase !== 'ready') return;
      seekControllerRef.current!.seekBy(delta, {
        isConverted: isLiveConversion,
        duration: durationRef.current,
        currentPosition: currentTimeRef.current,
      });
    },
    [stage.phase, isLiveConversion]
  );

  const handleVideoError = useCallback(() => {
    const plan = recoveryPlan({
      hasPlayed: hasPlayedRef.current,
      recoveries: recoveriesRef.current,
      position: currentTimeRef.current,
      duration,
    });

    if (plan.action === 'ended') {
      handleEnded();
      return;
    }

    if (plan.action === 'restart') {
      recoveriesRef.current += 1;
      const element = videoRef.current;
      if (element && stage.phase === 'ready') {
        const isConv = !stage.isHls && isLiveConversionUrl(stage.url);
        seekControllerRef.current?.reset();
        if (isConv) {
          void restartConversionAt(plan.at, true);
          return;
        } else {
          // Restore position after reload — setting currentTime before load()
          // gets wiped back to 0 by the load().
          const restoreAt = plan.at;
          const onMeta = () => {
            if (restoreAt > 0 && Number.isFinite(element.duration)) {
              element.currentTime = Math.min(restoreAt, Math.max(0, element.duration - 0.5));
            }
            void element.play().catch(() => undefined);
          };
          element.addEventListener('loadedmetadata', onMeta, { once: true });
          element.load();
          return;
        }
      }
    }

    failPlayback(videoRef.current?.error?.message || 'the video element reported an error');
  }, [duration, handleEnded, stage, restartConversionAt, failPlayback]);

  const handleVolumeChange = useCallback((newVol: number) => {
    const element = videoRef.current;
    if (!element) return;
    const clamped = Math.max(0, Math.min(1, newVol));
    element.volume = clamped;
    element.muted = clamped === 0;
    setVolume(clamped);
    setMuted(clamped === 0);
  }, []);

  const toggleMute = useCallback(() => {
    const element = videoRef.current;
    if (!element) return;
    const nextMuted = !element.muted;
    element.muted = nextMuted;
    setMuted(nextMuted);
  }, []);

  const toggleFullscreen = useCallback(() => {
    const stageEl = stageRef.current;
    if (!stageEl) return;
    if (!document.fullscreenElement) {
      void stageEl.requestFullscreen?.().catch(() => undefined);
    } else {
      void document.exitFullscreen?.().catch(() => undefined);
    }
  }, []);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (
        isTextEntryTarget(
          target
            ? {
                tagName: target.tagName,
                type: (target as HTMLInputElement).type,
                isContentEditable: target.isContentEditable,
              }
            : null
        )
      ) {
        return;
      }

      const popup = popupRef.current;
      if (mini) {
        const active = document.activeElement;
        const focusInside = Boolean(popup && (popup.contains(active) || popup.contains(target)));
        if (!focusInside) return;
      }

      const onButton = target?.tagName === 'BUTTON';
      const onSlider = target?.tagName === 'INPUT' && (target as HTMLInputElement).type === 'range';
      const onCheckbox =
        target?.tagName === 'INPUT' && (target as HTMLInputElement).type === 'checkbox';
      if (shouldYieldKeyToControl({ key: e.key, onButton, onSlider, inSidePanel: false })) {
        return;
      }
      if (onButton || onSlider || onCheckbox) {
        popup?.focus({ preventScroll: true });
      }
      if (shouldRevealControlsForKey(e.key)) {
        pointerInsideRef.current = true;
        lastActivityRef.current = Date.now();
        setShowControls(true);
      }

      if (e.key === ' ' || e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        e.preventDefault();
        togglePlay();
        return;
      }
      if (e.key === 'ArrowLeft' || e.key === 'j' || e.key === 'J') {
        e.preventDefault();
        const delta = e.shiftKey && e.key === 'ArrowLeft' ? FINE_SKIP_SECONDS : SKIP_SECONDS;
        seekBy(-delta);
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        const delta = e.shiftKey && e.key === 'ArrowRight' ? FINE_SKIP_SECONDS : SKIP_SECONDS;
        seekBy(delta);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        handleVolumeChange(volume + 0.05);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        handleVolumeChange(volume - 0.05);
        return;
      }
      if (e.key === 'Home') {
        e.preventDefault();
        seekTo(0, { mode: 'exact' });
        if (isLiveConversion) seekControllerRef.current?.flush();
        return;
      }
      if (e.key === 'End' && durationRef.current > 0) {
        e.preventDefault();
        seekTo(Math.max(0, durationRef.current - 1), { mode: 'exact' });
        if (isLiveConversion) seekControllerRef.current?.flush();
        return;
      }
      if (/^[0-9]$/.test(e.key) && durationRef.current > 0) {
        e.preventDefault();
        seekTo((Number(e.key) / 10) * durationRef.current, { mode: 'exact' });
        if (isLiveConversion) seekControllerRef.current?.flush();
        return;
      }
      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        toggleMute();
        return;
      }
      if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mini, isLiveConversion, togglePlay, seekBy, seekTo, handleVolumeChange, volume, toggleMute, toggleFullscreen]);

  // Controls auto-hide via shared visibility state machine (mode-aware timeout,
  // zero-delta synthetic move immunity, quiet Spacebar/click pause, fullscreen cursor hide).
  const trailerVisibilityStateRef = useRef({
    controlsVisible: showControls,
    isPlaying,
    isFullscreen,
    isScrubbing,
    isHoveringControls,
    hideDelays,
  });
  trailerVisibilityStateRef.current = {
    controlsVisible: showControls,
    isPlaying,
    isFullscreen,
    isScrubbing,
    isHoveringControls,
    hideDelays,
  };

  useEffect(() => {
    setIsHoveringControls(false);
    if (showControlsRef.current) lastActivityRef.current = Date.now();
  }, [isFullscreen]);

  const prevTrailerPlayingRef = useRef(isPlaying);
  useEffect(() => {
    if (!prevTrailerPlayingRef.current && isPlaying && showControlsRef.current) {
      lastActivityRef.current = Date.now();
    }
    prevTrailerPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const s = trailerVisibilityStateRef.current;
      if (!s.controlsVisible) return;
      const focused = document.activeElement;
      const hasVisibleFocusInControls = Boolean(
        focused?.matches(':focus-visible') &&
        focused.closest('.trailer-popup__controls, .trailer-popup__fullscreen-head')
      );
      const decision = evaluateControlsVisibility({
        controlsVisible: s.controlsVisible,
        isPlaying: s.isPlaying,
        isFullscreen: s.isFullscreen,
        dedicatedControls: false,
        isMini: mini,
        hasError: stage.phase === 'error',
        hasOpenPanel: false,
        hasOpenMenu: false,
        isInteracting: s.isScrubbing,
        isHoveringControls: s.isHoveringControls,
        hideDelays: s.hideDelays,
        hasVisibleFocusInControls,
        pointerInside: pointerInsideRef.current,
        lastActivityAt: lastActivityRef.current,
        now: Date.now(),
      });
      if (decision.shouldAutoHide) setShowControls(false);
    }, 200);
    return () => window.clearInterval(timer);
  }, [mini, stage.phase]);

  const handleMouseMove = useCallback((event: React.MouseEvent) => {
    const native = event.nativeEvent;
    const { real, next } = isRealPointerMove(
      {
        movementX: native.movementX,
        movementY: native.movementY,
        clientX: native.clientX,
        clientY: native.clientY,
      },
      lastPointerRef.current
    );
    lastPointerRef.current = next;
    if (!real) return;
    pointerInsideRef.current = true;
    lastActivityRef.current = Date.now();
    setShowControls(true);
  }, []);

  // Scrubber pointer click & drag (with pointer capture so release outside the bar never stalls)
  const computeScrubTime = useCallback(
    (clientX: number) => {
      if (!scrubberRef.current || duration <= 0) return null;
      const rect = scrubberRef.current.getBoundingClientRect();
      return timeAtPointer(clientX, rect.left, rect.width, duration);
    },
    [duration]
  );

  const finishScrub = useCallback(
    (clientX?: number) => {
      if (!isScrubbingRef.current) return;
      isScrubbingRef.current = false;
      setIsScrubbing(false);
      const finalTarget =
        (clientX !== undefined ? computeScrubTime(clientX) : null) ?? scrubbingTimeRef.current;
      scrubbingTimeRef.current = null;
      if (finalTarget !== null && (isLiveConversion || scrubMovedRef.current)) {
        seekTo(finalTarget, { mode: 'exact' });
        seekControllerRef.current?.flush();
      }
      popupRef.current?.focus({ preventScroll: true });
    },
    [computeScrubTime, isLiveConversion, seekTo]
  );

  const handleScrubberPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const ctrl = controlsFor(stage.phase);
      if (!ctrl.transport || !scrubberRef.current || duration <= 0) return;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic or unsupported pointer captures.
      }
      isScrubbingRef.current = true;
      scrubMovedRef.current = false;
      scrubStartXRef.current = e.clientX;
      setIsScrubbing(true);

      const initialTarget = computeScrubTime(e.clientX);
      if (initialTarget !== null) {
        scrubbingTimeRef.current = initialTarget;
        currentTimeRef.current = initialTarget;
        setCurrentTime(initialTarget);
        if (!isLiveConversion) {
          seekTo(initialTarget, { mode: 'exact' });
        }
      }
    },
    [stage.phase, duration, computeScrubTime, isLiveConversion, seekTo]
  );

  const handleScrubberPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isScrubbingRef.current) return;
      e.stopPropagation();
      if (Math.abs(e.clientX - scrubStartXRef.current) > 2) {
        scrubMovedRef.current = true;
      }
      const nextTarget = computeScrubTime(e.clientX);
      if (nextTarget !== null) {
        scrubbingTimeRef.current = nextTarget;
        currentTimeRef.current = nextTarget;
        setCurrentTime(nextTarget);
        if (!isLiveConversion) {
          seekTo(nextTarget, { scrubbing: true });
        }
      }
    },
    [computeScrubTime, isLiveConversion, seekTo]
  );

  if (!video) return null;

  const position =
    queue.videos.length > 1 ? `${queue.index + 1} of ${queue.videos.length}` : null;
  const context = [titleName, position].filter(Boolean).join(' · ');
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;
  const trailerVisibility = evaluateControlsVisibility({
    controlsVisible: showControls,
    isPlaying,
    isFullscreen,
    dedicatedControls: false,
    isMini: mini,
    hasError: stage.phase === 'error',
    hasOpenPanel: false,
    hasOpenMenu: false,
    isInteracting: isScrubbing,
    isHoveringControls,
    hideDelays,
    hasVisibleFocusInControls: false,
    pointerInside: pointerInsideRef.current,
    lastActivityAt: lastActivityRef.current,
    now: lastActivityRef.current,
  });
  const showOverlayControls = trailerVisibility.showControls;
  const hideTrailerCursor = trailerVisibility.hideCursor;
  const ctrl = controlsFor(stage.phase);

  return (
    <div
      className={mini ? 'trailer-mini-host' : 'modal-backdrop trailer-popup__backdrop'}
      role="presentation"
      onClick={mini ? undefined : onMinimize ?? onClose}
    >
      <div
        ref={popupRef}
        tabIndex={-1}
        className={`trailer-popup${mini ? ' trailer-popup--mini' : ''}`}
        role={mini ? 'complementary' : 'dialog'}
        aria-modal={mini ? undefined : true}
        aria-label={`${video.label}${titleName ? ` — ${titleName}` : ''}`}
        onClick={(event) => event.stopPropagation()}
      >
        <header className="trailer-popup__head">
          <div className="trailer-popup__titles">
            <strong className="trailer-popup__label" title={video.title}>
              {video.label}
            </strong>
            {context && <span className="trailer-popup__context">{context}</span>}
          </div>
          <div className="trailer-popup__actions-group">
            {mini && onExpand && (
              <Button
                onClick={onExpand}
                title="Expand"
                aria-label="Expand trailer"
                variant="ambient"
                iconOnly
                icon={Maximize2}
                className="trailer-popup__btn"
              />
            )}
            {!mini && onMinimize && (
              <Button
                onClick={onMinimize}
                title="Minimise — keep playing while you browse (Esc)"
                aria-label="Minimise trailer"
                variant="ambient"
                iconOnly
                icon={PictureInPicture2}
                className="trailer-popup__btn"
              />
            )}
            {!mini && (
            <Button
              onClick={() => void window.cloudstream?.openExternalLink?.(video.url)}
              title={`Open video in external browser (${video.url})`}
              aria-label={`Open video in external browser: ${video.url}`}
              variant="ambient"
              iconOnly
              icon={ExternalLink}
              className="trailer-popup__btn"
            />
            )}
            <Button
              onClick={onClose}
              title="Close"
              aria-label="Close trailer"
              variant="ambient"
              iconOnly
              icon={X}
              className="trailer-popup__btn"
            />
          </div>
        </header>

        <div
          ref={stageRef}
          className={`trailer-popup__stage${hideTrailerCursor ? ' trailer-popup__stage--cursor-hidden' : ''}`}
          onMouseMove={handleMouseMove}
          onMouseEnter={(e) => {
            pointerInsideRef.current = true;
            lastPointerRef.current = { x: e.clientX, y: e.clientY };
            lastActivityRef.current = Date.now();
            setShowControls(true);
          }}
          onMouseLeave={() => {
            pointerInsideRef.current = false;
            lastPointerRef.current = null;
            setIsHoveringControls(false);
          }}
        >
          <video
            ref={videoRef}
            className="trailer-popup__video"
            playsInline
            poster={video.thumbnailUrl}
            onPlay={() => setIsPlaying(true)}
            onPlaying={() => setStarted(true)}
            onPause={() => setIsPlaying(false)}
            onTimeUpdate={handleTimeUpdate}
            onSeeked={handleSeeked}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setElementDuration(d);
            }}
            onEnded={handleEnded}
            onClick={togglePlay}
            onDoubleClick={toggleFullscreen}
            onError={handleVideoError}
          >
            {stage.phase === 'ready' &&
              stage.subtitles?.map((sub, i) => (
                <track
                  key={sub.url}
                  kind="subtitles"
                  label={sub.name}
                  src={sub.url}
                  default={i === 0 && /en|eng|english/i.test(sub.name)}
                />
              ))}
          </video>

          {/* Fullscreen top HUD */}
          {isFullscreen && (
            <div
              className={`trailer-popup__fullscreen-head ${
                showOverlayControls ? '' : 'trailer-popup__controls--hidden'
              }`}
              onMouseEnter={() => setIsHoveringControls(true)}
              onMouseLeave={() => setIsHoveringControls(false)}
            >
              <div className="trailer-popup__titles">
                <strong className="trailer-popup__label" title={video.title}>
                  {video.label}
                </strong>
                {context && <span className="trailer-popup__context">{context}</span>}
              </div>
              <Button
                onClick={toggleFullscreen}
                title="Exit Fullscreen (F)"
                aria-label="Exit Fullscreen"
                variant="ambient"
                iconOnly
                icon={Minimize2}
                className="trailer-popup__btn"
              />
            </div>
          )}

          {/* Center Play button when paused */}
          {stage.phase === 'ready' && started && !isPlaying && countdown === null && (
            <Button variant="ambient" iconOnly icon={Play} className="trailer-popup__center-play" onClick={togglePlay} aria-label="Play" />
          )}

          {/* Custom Player Controls - mounted across all phases */}
          <div
            className={`trailer-popup__controls ${
              showOverlayControls ? '' : 'trailer-popup__controls--hidden'
            }`}
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={() => setIsHoveringControls(true)}
            onMouseLeave={() => setIsHoveringControls(false)}
          >
            {/* Scrubber bar */}
            <div
              ref={scrubberRef}
              className={`trailer-popup__scrubber ${
                !ctrl.transport ? 'trailer-popup__scrubber--disabled' : ''
              }`}
              onPointerDown={handleScrubberPointerDown}
              onPointerMove={handleScrubberPointerMove}
              onPointerUp={(e) => {
                e.stopPropagation();
                finishScrub(e.clientX);
              }}
              onLostPointerCapture={() => finishScrub()}
              onPointerCancel={() => finishScrub()}
              role="slider"
              aria-label="Seek timeline"
              aria-valuemin={0}
              aria-valuemax={duration}
              aria-valuenow={currentTime}
            >
              <div className="trailer-popup__scrubber-track">
                <div
                  className="trailer-popup__scrubber-fill"
                  style={{ width: `${progressPercent}%` }}
                />
                <div
                  className="trailer-popup__scrubber-handle"
                  style={{ left: `${progressPercent}%` }}
                />
              </div>
            </div>

            {/* Controls bar */}
            <div className="trailer-popup__bar">
              <div className="trailer-popup__bar-group">
                <Button
                  variant="ambient"
                  iconOnly
                  icon={isPlaying ? Pause : Play}
                  className="trailer-popup__btn"
                  onClick={togglePlay}
                  disabled={!ctrl.transport}
                  title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
                  aria-label={isPlaying ? 'Pause' : 'Play'}
                />

                <Button
                  onClick={() => {
                    seekBy(-SKIP_SECONDS);
                    popupRef.current?.focus({ preventScroll: true });
                  }}
                  disabled={!ctrl.transport}
                  title="Skip back 10s (Left Arrow)"
                  aria-label="Skip back 10 seconds"
                  variant="ambient"
                  iconOnly
                  icon={RotateCcw}
                  className="trailer-popup__btn"
                />

                <Button
                  onClick={() => {
                    seekBy(SKIP_SECONDS);
                    popupRef.current?.focus({ preventScroll: true });
                  }}
                  disabled={!ctrl.transport}
                  title="Skip forward 10s (Right Arrow)"
                  aria-label="Skip forward 10 seconds"
                  variant="ambient"
                  iconOnly
                  icon={RotateCw}
                  className="trailer-popup__btn"
                />

                <Button
                  variant="ambient"
                  iconOnly
                  icon={muted || volume === 0 ? VolumeX : Volume2}
                  className="trailer-popup__btn"
                  onClick={toggleMute}
                  title={muted ? 'Unmute (M)' : 'Mute (M)'}
                  aria-label={muted ? 'Unmute' : 'Mute'}
                />

                <input
                  type="range"
                  min="0"
                  max="1"
                  step="0.05"
                  value={muted ? 0 : volume}
                  onChange={(e) => handleVolumeChange(parseFloat(e.target.value))}
                  onPointerUp={() => popupRef.current?.focus({ preventScroll: true })}
                  className="trailer-popup__volume-slider"
                  aria-label="Volume"
                />

                <span className="trailer-popup__time">
                  {formatTimecode(currentTime)} / {duration > 0 ? formatTimecode(duration) : '--:--'}
                </span>
              </div>

              <div className="trailer-popup__bar-group">
                {Boolean(stage.phase === 'ready' && stage.subtitles && stage.subtitles.length > 0) && (
                  <Button
                    variant="ambient"
                    iconOnly
                    icon={Subtitles}
                    className={`trailer-popup__btn ${subtitlesEnabled ? 'trailer-popup__btn--active' : ''}`}
                    aria-pressed={subtitlesEnabled}
                    onClick={() => setSubtitlesEnabled((prev) => !prev)}
                    title="Subtitles"
                    aria-label="Toggle subtitles"
                  />
                )}

                <Button
                  variant="ambient"
                  iconOnly
                  icon={isFullscreen ? Minimize2 : Maximize2}
                  className="trailer-popup__btn"
                  onClick={toggleFullscreen}
                  title={isFullscreen ? 'Exit Fullscreen (F)' : 'Fullscreen (F)'}
                  aria-label={isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
                />
              </div>
            </div>
          </div>

          {(stage.phase === 'resolving' || (stage.phase === 'ready' && !started)) && (
            <div className="trailer-popup__overlay" role="status">
              <Loader2 size={20} className="spin" />
              <span>Getting the trailer…</span>
            </div>
          )}

          {stage.phase === 'error' && (
            <div className="trailer-popup__overlay trailer-popup__overlay--error" role="alert">
              <AlertTriangle size={24} />
              <span>{stage.message}</span>
              <div className="trailer-popup__error-actions">
                <Button
                  variant="prominent"
                  icon={ExternalLink}
                  onClick={() => void window.cloudstream?.openExternalLink?.(video.url)}
                  title={`Open ${video.url} in external browser`}
                >
                  Open in external browser
                </Button>
                {!stage.needsComponents && (
                  <Button
                    size="compact"
                    icon={RotateCcw}
                    onClick={() => setAttempt((count) => count + 1)}
                    title="Retry loading this trailer"
                  >
                    Try again
                  </Button>
                )}
              </div>
              <span className="trailer-popup__error-url" title={video.url}>
                {video.url}
              </span>
            </div>
          )}

          {countdown !== null && next && (
            <div className="trailer-popup__overlay trailer-popup__overlay--next" role="status">
              <span className="trailer-popup__next-heading">Up next</span>
              <strong className="trailer-popup__next-label">{next.label}</strong>
              <div className="trailer-popup__next-actions">
                <Button variant="prominent" size="compact" icon={Play} onClick={() => go(1)}>
                  Play now
                </Button>
                <Button size="compact" onClick={() => setCountdown(null)}>
                  Cancel
                </Button>
              </div>
              <span className="trailer-popup__countdown">Starting in {countdown}s</span>
            </div>
          )}
        </div>

        <footer className="trailer-popup__foot">
          <div className="trailer-popup__steps">
            <Button size="compact" icon={ChevronLeft} onClick={() => go(-1)} disabled={!previous}>
              Previous
            </Button>
            <Button size="compact" onClick={() => go(1)} disabled={!next}>
              Next <ChevronRight size={14} />
            </Button>
          </div>

          <label className="trailer-popup__autoplay">
            <input
              type="checkbox"
              checked={autoplay}
              onChange={(event) => {
                setAutoplay(event.target.checked);
                if (!event.target.checked) setCountdown(null);
              }}
            />
            <span>{next ? `Autoplay — up next: ${next.label}` : 'Autoplay'}</span>
          </label>
        </footer>
      </div>
    </div>
  );
};
