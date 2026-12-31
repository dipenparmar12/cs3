import { createHash } from 'node:crypto';
import type { SegmentQuery } from '../../src/utils/mediaSegments.ts';
import { readMarks, type SegmentMarks } from '../../src/utils/segmentMarks.ts';

/** A profile's own. */
const KEY = 'segment_marks';
const MOST = 1000;
/** Seconds: a copy that is longer or shorter by more is another cut, with other times. */
const SAME_LENGTH = 3;

interface Entry {
  at: number;
  length: number;
  marks: SegmentMarks;
}

export interface MarkStore {
  getObject<T>(key: string, fallback: T): T | null;
  setObject(key: string, value: unknown): void;
}

/** Known by its IMDb number and by its name, as either may be missing the next time. No title is written down. */
function keysOf(work: SegmentQuery): string[] {
  const part = `${work.season ?? ''}/${work.episode ?? ''}`;
  const names = [work.imdbId, `${work.title.trim().toLowerCase()}/${work.isEpisode ? '' : (work.year ?? '')}`];
  return names.flatMap((name) => (name ? [createHash('sha256').update(`${name}/${part}`).digest('hex').slice(0, 24)] : []));
}

/** Skip times the viewer set by hand (issue #104). Kept on this computer only. */
export class SegmentMarkStore {
  private readonly store: MarkStore;

  constructor(store: MarkStore) {
    this.store = store;
  }

  private all(): Record<string, Entry> {
    return this.store.getObject<Record<string, Entry>>(KEY, {}) ?? {};
  }

  get(work: SegmentQuery): SegmentMarks {
    const all = this.all();
    const entry = keysOf(work).map((key) => all[key]).find(Boolean);
    return entry && Math.abs(entry.length - work.durationSeconds) <= SAME_LENGTH ? readMarks(entry.marks) : {};
  }

  set(work: SegmentQuery, value: unknown): void {
    const marks = readMarks(value);
    const all = this.all();
    for (const key of keysOf(work)) {
      delete all[key];
      if (Object.keys(marks).length > 0) all[key] = { at: Date.now(), length: work.durationSeconds, marks };
    }
    const kept = Object.entries(all).sort(([, a], [, b]) => b.at - a.at).slice(0, MOST);
    this.store.setObject(KEY, Object.fromEntries(kept));
  }
}
