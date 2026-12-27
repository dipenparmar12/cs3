import { useEffect, useMemo, useRef, useState } from 'react';
import type { MediaChapter } from '../../types/media';
import { playedInto, segmentAt, segmentsFrom, skipRun, type SegmentKind, type SkipMode } from '../../utils/mediaSegments';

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

export interface SkipOffer {
  label: string;
  run: () => void;
  /** Shown although the controls are hidden. */
  fresh: boolean;
}

/** The Skip button for the part being played, and skipping it when that is chosen (issue #104). */
export function useSkipSegment(options: {
  chapters: readonly MediaChapter[];
  duration: number;
  time: number;
  isEpisode: boolean;
  mode: SkipMode;
  streamUrl: string;
  seekTo: (time: number) => void;
  /** Absent when there is no next episode. */
  playNext?: () => void;
}): SkipOffer | null {
  const { chapters, duration, time, isEpisode, mode, streamUrl, seekTo, playNext } = options;
  const segments = useMemo(
    () => (mode === 'off' ? [] : segmentsFrom(chapters, duration, isEpisode)),
    [chapters, duration, isEpisode, mode]
  );
  const segment = segmentAt(segments, time);

  const [undo, setUndo] = useState<{ kind: SegmentKind; from: number } | null>(null);
  const before = useRef(time);
  /** Skipped once in this video. Going back to it means wanting to see it. */
  const done = useRef(new Set<number>());

  useEffect(() => {
    done.current.clear();
    before.current = 0;
    setUndo(null);
  }, [streamUrl]);

  useEffect(() => {
    const last = before.current;
    before.current = time;
    // What runs to the end is left alone: the next episode has its own countdown.
    if (mode !== 'auto' || !segment || segment.last || done.current.has(segment.start)) return;
    if (!playedInto(segment, last, time)) return;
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
