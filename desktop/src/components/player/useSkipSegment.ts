import { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaChapter } from '../../types/media';
import {
  playedInto,
  segmentAt,
  segmentsFrom,
  skipRun,
  withLookedUp,
  type Segment,
  type SegmentKind,
  type SegmentQuery,
  type SkipMode,
} from '../../utils/mediaSegments';
import { withMarks, type SegmentMarks } from '../../utils/segmentMarks';

const SKIP_LABEL: Record<SegmentKind, string> = {
  recap: 'Skip recap',
  intro: 'Skip intro',
  credits: 'Skip credits',
  preview: 'Skip preview',
};
const WATCH_LABEL: Record<SegmentKind, string> = {
  recap: 'Watch recap',
  intro: 'Watch intro',
  credits: 'Watch credits',
  preview: 'Watch preview',
};
/** The button shows by itself this long; after that, only with the controls. */
const SHOW_SECONDS = 10;
const UNDO_MS = 8000;
/** Skipping by itself, this much of the last credits plays before the next episode. */
export const NEXT_AFTER_SECONDS = 10;
const NONE: readonly Segment[] = [];
const NO_MARKS: SegmentMarks = {};

export interface SkipOffer {
  label: string;
  run: () => void;
  /** Shown although the controls are hidden. */
  fresh: boolean;
}

/** Asks the databases about this copy, once it plays. The main process says no when the viewer has not allowed it. */
function useLookedUp(query: SegmentQuery | null, streamUrl: string): readonly Segment[] {
  const [answer, setAnswer] = useState<{ key: string; segments: Segment[] } | null>(null);
  const key = query ? `${streamUrl} ${JSON.stringify(query)}` : '';
  const latest = useRef(query);
  latest.current = query;
  useEffect(() => {
    if (!key || !latest.current) return;
    let left = false;
    void window.cloudstream?.findSegments(latest.current).then((result) => {
      if (!left && result?.ok) setAnswer({ key, segments: result.segments });
    });
    return () => {
      left = true;
    };
  }, [key]);
  return answer?.key === key ? answer.segments : NONE;
}

/** The Skip button for the part being played, and skipping it when that is chosen (issue #104). */
export function useSkipSegment(options: {
  chapters: readonly MediaChapter[];
  /** Already worked out by the main window: used instead of the chapters. */
  known?: readonly Segment[];
  /** Set by the viewer for this video; they stand before everything else. */
  marks?: SegmentMarks;
  duration: number;
  time: number;
  isEpisode: boolean;
  mode: SkipMode;
  streamUrl: string;
  /** Which work this is, or null while it must not be asked about. */
  work: Omit<SegmentQuery, 'isEpisode' | 'durationSeconds'> | null;
  seekTo: (time: number) => void;
  /** Absent when there is no next episode, or the viewer has waved it away. */
  playNext?: () => void;
}): { offer: SkipOffer | null; segments: readonly Segment[]; nextIn: number | null } {
  const { chapters, known, marks = NO_MARKS, duration, time, isEpisode, mode, streamUrl, work, seekTo, playNext } = options;
  const own = useMemo(
    () => (mode === 'off' ? [] : (known ?? segmentsFrom(chapters, duration, isEpisode))),
    [chapters, known, duration, isEpisode, mode]
  );
  // A file that names both ends itself leaves nothing to ask.
  const complete = own.some((part) => part.kind === 'intro') && own.some((part) => part.kind === 'credits');
  const lookedUp = useLookedUp(
    work && mode !== 'off' && duration > 0 && !complete ? { ...work, isEpisode, durationSeconds: Math.round(duration) } : null,
    streamUrl
  );
  const segments = useMemo(
    () => (mode === 'off' ? NONE : withMarks(withLookedUp(own, lookedUp), marks, duration)),
    [own, lookedUp, marks, duration, mode]
  );
  const segment = segmentAt(segments, time);

  const [undo, setUndo] = useState<{ kind: SegmentKind; from: number } | null>(null);
  const before = useRef(time);
  /** Skipped once in this video. Going back to it means wanting to see it. */
  const done = useRef(new Set<number>());
  /** The last part, once playback has run into it; seeking there is looking at it. */
  const ending = useRef<number | null>(null);

  useEffect(() => {
    ending.current = null;
    done.current.clear();
    before.current = 0;
    setUndo(null);
  }, [streamUrl]);

  useEffect(() => {
    const last = before.current;
    before.current = time;
    if (mode !== 'auto' || !segment?.sure || done.current.has(segment.start)) return;
    if (!playedInto(segment, last, time)) return;
    if (segment.last) {
      // Nowhere to skip to: the next episode's countdown starts early instead.
      ending.current = segment.start;
      return;
    }
    const run = skipRun(segments, segment);
    for (const part of run) done.current.add(part.start);
    setUndo({ kind: segment.kind, from: segment.start });
    seekTo(run[run.length - 1].end);
  }, [mode, seekTo, segment, segments, time]);

  useEffect(() => {
    if (!undo) return;
    const timer = window.setTimeout(() => setUndo(null), UNDO_MS);
    return () => window.clearTimeout(timer);
  }, [undo]);

  const nextIn =
    playNext && segment?.last && ending.current === segment.start ? Math.max(0, Math.ceil(segment.start + NEXT_AFTER_SECONDS - time)) : null;
  const go = useRef(playNext);
  go.current = playNext;
  const isOver = nextIn === 0;
  useEffect(() => {
    if (!isOver) return;
    ending.current = null;
    go.current?.();
  }, [isOver]);

  return { offer: offerNow(), segments, nextIn };

  function offerNow(): SkipOffer | null {
    if (undo) {
      return {
        label: WATCH_LABEL[undo.kind],
        fresh: true,
        run: () => {
          setUndo(null);
          seekTo(undo.from);
        },
      };
    }
    if (!segment) return null;
    const fresh = time - segment.start < SHOW_SECONDS;
    if (!segment.last) return { label: SKIP_LABEL[segment.kind], fresh, run: () => seekTo(segment.end) };
    // Nothing after it: the only place left to go is the next episode.
    return playNext ? { label: 'Next episode', fresh, run: playNext } : null;
  }
}
