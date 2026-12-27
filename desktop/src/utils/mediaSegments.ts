import type { MediaChapter } from '../types/media';

/**
 * The parts of a video a viewer may want to skip (issue #104): from the
 * chapters the file itself carries, and, when the viewer allows it, from the
 * databases `electron/media/segmentLookup.ts` asks.
 *
 * Only whole names count, and only at a length such a part has. "Opening Night"
 * is a scene; so is a chapter called "Intro" that runs for twenty minutes.
 */

/** Show a button (the default), skip without asking, or neither. */
export type SkipMode = 'button' | 'auto' | 'off';
export const SKIP_MODES: readonly SkipMode[] = ['button', 'auto', 'off'];
export const DEFAULT_SKIP_MODE: SkipMode = 'button';

export type SegmentKind = 'recap' | 'intro' | 'credits' | 'preview';
export const SEGMENT_NAMES: Record<SegmentKind, string> = { recap: 'Recap', intro: 'Intro', credits: 'Credits', preview: 'Preview' };

export interface Segment {
  kind: SegmentKind;
  start: number;
  end: number;
  /** Nothing comes after it. */
  last: boolean;
  /** Good enough to skip without asking: the file says so, another episode sounds the same there, or two databases agree. */
  sure: boolean;
}

/** What a database is asked about: which work, and how long this copy of it is. */
export interface SegmentQuery {
  imdbId?: string;
  title: string;
  year?: number;
  isEpisode: boolean;
  season?: number;
  episode?: number;
  durationSeconds: number;
  /** Set for a downloaded file: it is compared with the season's other downloads, on this computer. */
  downloadId?: string;
}

const NAMES: Array<[SegmentKind, RegExp]> = [
  ['recap', /^(?:recap|previously(?: on .+)?|story so far|ruckblick|was bisher geschah|resume des episodes precedents|resumen)$/],
  ['intro', /^(?:op|opening (?:credits|theme|song|titles?|sequence)|title sequence|theme song|intro (?:theme|song|sequence)|vorspann|generique de debut|オープニング)$/],
  ['credits', /^(?:ed|(?:end|ending|closing|final) (?:credits|titles?|theme|song)|credits|outro|abspann|generique(?: de fin)?|creditos(?: finales)?|エンディング)$/],
  ['preview', /^(?:next (?:episode|time)(?: preview)?|(?:episode )?preview of next .+|予告|次回予告)$/],
];
/** In an episode these are its songs and trailers; in a film they are scenes. */
const EPISODE_NAMES: Array<[SegmentKind, RegExp]> = [
  ['intro', /^(?:intro|opening)$/],
  ['credits', /^(?:ending|closing)$/],
  ['preview', /^preview$/],
];
/** Seconds: shorter is a stray mark, longer is a scene that shares the name. */
const LENGTHS: Record<SegmentKind, [number, number]> = {
  recap: [8, 360],
  intro: [8, 240],
  credits: [8, 1200],
  preview: [5, 180],
};

export function segmentKind(title: string, isEpisode: boolean): SegmentKind | null {
  const name = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/^(?:chapter|ch\.?)?\s*\d+\s*[-:.)]+\s*/, '')
    .replace(/[\s\-_:.]+/g, ' ')
    .replace(/\s*(?:part )?\d+$/, '')
    .trim();
  const all = isEpisode ? [...NAMES, ...EPISODE_NAMES] : NAMES;
  return all.find(([, pattern]) => pattern.test(name))?.[0] ?? null;
}

export function segmentsFrom(chapters: readonly MediaChapter[], duration: number, isEpisode: boolean): Segment[] {
  if (chapters.length < 2 || !(duration > 0)) return [];
  const ordered = [...chapters].sort((a, b) => a.timeSeconds - b.timeSeconds);
  return ordered.flatMap((chapter, index): Segment[] => {
    const kind = segmentKind(chapter.title, isEpisode);
    const start = chapter.timeSeconds;
    const end = Math.min(duration, ordered[index + 1]?.timeSeconds ?? duration);
    if (!kind || end - start < LENGTHS[kind][0] || end - start > LENGTHS[kind][1]) return [];
    return [{ kind, start, end, last: end >= duration - 2, sure: true }];
  });
}

/** The file knows its own times; a database fills in the parts it does not name. */
export function withLookedUp(own: readonly Segment[], lookedUp: readonly Segment[]): Segment[] {
  const added = lookedUp.filter((part) => !own.some((mine) => mine.kind === part.kind || (part.start < mine.end && mine.start < part.end)));
  return [...own, ...added].sort((a, b) => a.start - b.start);
}

export function segmentAt(segments: readonly Segment[], time: number): Segment | null {
  // The last moments are not worth a button.
  return segments.find((segment) => time >= segment.start && time < segment.end - 2) ?? null;
}

/**
 * Whether the film has just played into this part, rather than been moved into
 * it. Someone who seeks back to an intro wants to see it, and a resume must not
 * be answered with a skip.
 */
export function playedInto(segment: Segment, before: number, now: number): boolean {
  return before <= segment.start && now >= segment.start && now > before && now - before < 5;
}

/** This part and what follows it directly: a recap and the intro after it are one skip. */
export function skipRun(segments: readonly Segment[], first: Segment): Segment[] {
  const run = [first];
  for (const next of segments) {
    if (next.start === run[run.length - 1].end && !next.last) run.push(next);
  }
  return run;
}

export function chapterAt(chapters: readonly MediaChapter[], time: number): MediaChapter | null {
  let found: MediaChapter | null = null;
  for (const chapter of chapters) {
    if (chapter.timeSeconds <= time && (!found || chapter.timeSeconds >= found.timeSeconds)) found = chapter;
  }
  return found;
}
