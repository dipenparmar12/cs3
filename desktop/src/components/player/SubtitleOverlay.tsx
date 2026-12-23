import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  SUBTITLE_DRAG_THRESHOLD_PX,
  SUBTITLE_HOLD_MS,
  dragBoxOrigin,
  placementFromBox,
  subtitleBoxStyle,
  type SubtitlePlacement,
} from '../../utils/subtitlePlacement';

/**
 * The `<video>` player's subtitles, drawn as ordinary DOM over the picture.
 *
 * Chromium's own cue rendering lives in a closed shadow tree with no pointer
 * events and positions a cue only by its WebVTT settings, so it can neither be
 * picked up nor placed at an arbitrary point. The track still decides *what*
 * is showing — its `activeCues`, timing and delay are untouched — and the
 * native drawing is hidden while this one is mounted.
 *
 * Press and hold on a line (or press and start moving) to pick it up; drag it
 * anywhere on the picture; release to keep it there; Esc puts it back. A plain
 * click still toggles playback and a double click still goes fullscreen,
 * because those are handed on to the player's own surface handlers.
 */

interface Props {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  /** Draw cues at all (false while another engine is playing). */
  active: boolean;
  /** Allow the line to be picked up (false in the mini player and under privacy). */
  interactive: boolean;
  placement: SubtitlePlacement;
  onCommit: (placement: SubtitlePlacement) => void;
  onClick: (event: React.MouseEvent) => void;
  onDoubleClick: (event: React.MouseEvent) => void;
}

interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Phase = 'idle' | 'pressed' | 'armed' | 'dragging';

export const SubtitleOverlay: React.FC<Props> = ({
  videoRef,
  active,
  interactive,
  placement,
  onCommit,
  onClick,
  onDoubleClick,
}) => {
  const [cues, setCues] = useState<TextTrackCue[]>([]);
  const [frame, setFrame] = useState<Box | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [live, setLive] = useState<(SubtitlePlacement & { snappedX: boolean }) | null>(null);

  const areaRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const phaseRef = useRef<Phase>('idle');
  const press = useRef<{ id: number; x: number; y: number; grabX: number; grabY: number } | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swallowClick = useRef(false);
  const liveRef = useRef<SubtitlePlacement | null>(null);

  const setPhaseBoth = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  // --- which cues are showing ---------------------------------------------
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !active) {
      setCues([]);
      return;
    }
    const tracks = video.textTracks;
    const listening = new Set<TextTrack>();
    const read = () => {
      let showing: TextTrack | null = null;
      for (let i = 0; i < tracks.length; i++) {
        const track = tracks[i];
        if (!listening.has(track)) {
          track.addEventListener('cuechange', read);
          listening.add(track);
        }
        if (!showing && track.mode === 'showing') showing = track;
      }
      // Held while a line is in the hand, so it does not vanish mid-drag when
      // its time runs out.
      if (phaseRef.current === 'armed' || phaseRef.current === 'dragging') return;
      const next = showing?.activeCues ? Array.from(showing.activeCues) : [];
      next.sort((a, b) => a.startTime - b.startTime || a.endTime - b.endTime);
      setCues((prev) => (prev.length === next.length && prev.every((cue, i) => cue === next[i]) ? prev : next));
    };
    read();
    tracks.addEventListener('change', read);
    tracks.addEventListener('addtrack', read);
    tracks.addEventListener('removetrack', read);
    return () => {
      tracks.removeEventListener('change', read);
      tracks.removeEventListener('addtrack', read);
      tracks.removeEventListener('removetrack', read);
      for (const track of listening) track.removeEventListener('cuechange', read);
    };
  }, [active, videoRef]);

  // --- follow the video element's box -----------------------------------------
  useLayoutEffect(() => {
    const video = videoRef.current;
    if (!video || !active) return;
    const measure = () => {
      const next = { left: video.offsetLeft, top: video.offsetTop, width: video.offsetWidth, height: video.offsetHeight };
      setFrame((prev) =>
        prev &&
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.height === next.height
          ? prev
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(video);
    if (video.parentElement) observer.observe(video.parentElement);
    return () => observer.disconnect();
  }, [active, videoRef]);

  // --- picking the line up --------------------------------------------------
  const clearHold = () => {
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = null;
  };

  const finish = useCallback(
    (commit: boolean) => {
      clearHold();
      const box = boxRef.current;
      const pressed = press.current;
      press.current = null;
      const placed = liveRef.current;
      liveRef.current = null;
      setLive(null);
      setPhaseBoth('idle');
      if (box && pressed && box.hasPointerCapture?.(pressed.id)) box.releasePointerCapture(pressed.id);
      if (commit && placed) onCommit({ x: placed.x, lift: placed.lift });
    },
    [onCommit],
  );

  // Esc while a line is in the hand puts it back, and goes no further: the
  // player's own Esc (leave fullscreen) is not what was meant.
  useEffect(() => {
    if (phase !== 'armed' && phase !== 'dragging') return;
    const target = boxRef.current?.ownerDocument.defaultView ?? window;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      swallowClick.current = true;
      finish(false);
    };
    target.addEventListener('keydown', onKey, true);
    return () => target.removeEventListener('keydown', onKey, true);
  }, [phase, finish]);

  useEffect(() => () => clearHold(), []);

  // A line picked up and then disallowed (mini player, privacy) is dropped
  // where it was, not moved.
  useEffect(() => {
    if (!interactive && phaseRef.current !== 'idle') finish(false);
  }, [interactive, finish]);

  const moveTo = (clientX: number, clientY: number) => {
    const area = areaRef.current?.getBoundingClientRect();
    const box = boxRef.current;
    const pressed = press.current;
    if (!area || !box || !pressed) return;
    const size = { width: box.offsetWidth, height: box.offsetHeight };
    const origin = dragBoxOrigin(area, size, { x: clientX, y: clientY }, { x: pressed.grabX, y: pressed.grabY });
    const next = placementFromBox(area, { ...origin, ...size });
    liveRef.current = next;
    setLive(next);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (!interactive || event.button !== 0 || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    press.current = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      grabX: event.clientX - rect.left,
      grabY: event.clientY - rect.top,
    };
    swallowClick.current = false;
    // Captured from the first moment so a quick flick that leaves the line
    // before the drag threshold is crossed still reaches it. Click and double
    // click still land here, since press and release share the element.
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setPhaseBoth('pressed');
    clearHold();
    holdTimer.current = setTimeout(() => {
      holdTimer.current = null;
      if (phaseRef.current !== 'pressed') return;
      setPhaseBoth('armed');
    }, SUBTITLE_HOLD_MS);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pressed = press.current;
    if (!pressed || event.pointerId !== pressed.id) return;
    if (phaseRef.current === 'pressed') {
      const moved = Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y);
      if (moved < SUBTITLE_DRAG_THRESHOLD_PX) return;
      clearHold();
    }
    if (phaseRef.current !== 'dragging') setPhaseBoth('dragging');
    moveTo(event.clientX, event.clientY);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    const pressed = press.current;
    if (!pressed || event.pointerId !== pressed.id) return;
    const was = phaseRef.current;
    // A hold that was let go without moving, or a drag, is not a click.
    if (was === 'armed' || was === 'dragging') swallowClick.current = true;
    finish(was === 'dragging');
  };

  const onPointerCancel = () => {
    if (!press.current) return;
    swallowClick.current = phaseRef.current !== 'pressed';
    finish(false);
  };

  const handleClick = (event: React.MouseEvent) => {
    if (swallowClick.current) {
      swallowClick.current = false;
      event.stopPropagation();
      return;
    }
    onClick(event);
  };

  if (!active || !frame || (cues.length === 0 && phase === 'idle')) return null;

  const shown = live ?? placement;
  const holding = phase === 'armed' || phase === 'dragging';

  return (
    <div
      className="player-subs"
      style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
    >
      <div className="player-subs__area" ref={areaRef}>
        {holding && live?.snappedX && <div className="player-subs__guide" aria-hidden />}
        <div
          ref={boxRef}
          className={
            'player-subs__box' +
            (interactive ? ' player-subs__box--movable' : '') +
            (holding ? ' player-subs__box--holding' : '')
          }
          style={subtitleBoxStyle(shown)}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerCancel}
          onLostPointerCapture={() => {
            if (phaseRef.current === 'dragging' || phaseRef.current === 'armed') onPointerCancel();
          }}
          onClick={handleClick}
          onDoubleClick={(event) => {
            if (holding) return;
            onDoubleClick(event);
          }}
          title={interactive && !holding ? 'Hold and drag to move subtitles' : undefined}
        >
          {cues.map((cue, index) => (
            <CueLine key={`${index}:${cue.startTime}:${cue.endTime}`} cue={cue} />
          ))}
        </div>
      </div>
      {holding && (
        <div className="player__osd player-subs__osd" role="status" aria-live="polite">
          <span className="player__osd-primary">Moving subtitles</span>
          <span className="player__osd-secondary">Release to place · Esc to cancel</span>
        </div>
      )}
    </div>
  );
};

/**
 * One cue's text, built by the browser's own WebVTT parser (`getCueAsHTML`),
 * so italics, bold and voice spans come through exactly as the native renderer
 * drew them and nothing in a subtitle file can become markup of its own.
 */
const CueLine: React.FC<{ cue: TextTrackCue }> = React.memo(({ cue }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const text = (cue as VTTCue).text ?? '';
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const vtt = cue as VTTCue;
    if (typeof vtt.getCueAsHTML === 'function') el.replaceChildren(vtt.getCueAsHTML());
    else el.textContent = text;
  }, [cue, text]);
  return (
    <div className="player-subs__line">
      <span className="player-subs__text" ref={ref} />
    </div>
  );
});
CueLine.displayName = 'CueLine';
