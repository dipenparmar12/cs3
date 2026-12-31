import type { Segment, SegmentKind } from './mediaSegments';

/**
 * Skip times the viewer set by hand for one video (issue #104). They stand
 * before anything the app found. Pure, tested.
 */

/** Start and end in seconds, or null for "there is none here". A kind that is absent was not touched. */
export type SegmentMarks = Partial<Record<SegmentKind, [number, number] | null>>;
export const MARK_KINDS: readonly SegmentKind[] = ['recap', 'intro', 'credits', 'preview'];

/** Seconds; anything shorter is a slip. */
const LEAST = 3;

export function withMarks(found: readonly Segment[], marks: SegmentMarks, duration: number): Segment[] {
  const own = MARK_KINDS.flatMap((kind): Segment[] => {
    const mark = marks[kind];
    if (!mark) return [];
    const [start, end] = [mark[0], Math.min(mark[1], duration)];
    return end - start < LEAST ? [] : [{ kind, start, end, last: end >= duration - 2, sure: true }];
  });
  const rest = found.filter((part) => marks[part.kind] === undefined && !own.some((mine) => part.start < mine.end && mine.start < part.end));
  return [...own, ...rest].sort((a, b) => a.start - b.start);
}

export interface HalfMark {
  start?: number;
  end?: number;
}

/**
 * One edge set to where the video is. The other stays where it was, unless that
 * is now on the wrong side. Credits run to the end until told otherwise.
 */
export function setEdge(current: HalfMark, edge: 'start' | 'end', time: number, kind: SegmentKind, duration: number): HalfMark {
  const next: HalfMark = { ...current, [edge]: time };
  if (next.start !== undefined && next.end !== undefined && next.end - next.start < LEAST) delete next[edge === 'start' ? 'end' : 'start'];
  if (edge === 'start' && kind === 'credits' && next.end === undefined && duration - time >= LEAST) next.end = duration;
  return next;
}

/** From a file or another process: only what has the right shape. */
export function readMarks(value: unknown): SegmentMarks {
  const marks: SegmentMarks = {};
  if (!value || typeof value !== 'object') return marks;
  for (const kind of MARK_KINDS) {
    const mark = (value as Record<string, unknown>)[kind];
    if (mark === null) marks[kind] = null;
    else if (Array.isArray(mark) && mark.length === 2 && mark.every((at) => typeof at === 'number' && at >= 0 && Number.isFinite(at)) && mark[1] - mark[0] >= LEAST) {
      marks[kind] = [mark[0], mark[1]];
    }
  }
  return marks;
}
