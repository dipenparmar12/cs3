import type { Segment, SegmentKind, SegmentQuery } from '../../src/utils/mediaSegments.ts';
import { fetchJson, HttpError } from '../torrent/http.ts';
import { JsonFileStore } from '../util/jsonFileStore.ts';

/**
 * Intro, recap, credits and preview times from public databases (issue #104),
 * for a file that does not name them itself. Off until the viewer turns it on.
 *
 * All three are filled in by volunteers and each holds mistakes (measured
 * 2026-12-27: an "intro" two hours into Iron Man, one series' intro at 0:00 in
 * one and at 2:21 in another), so no single answer is believed: two that agree
 * are `sure`, one alone gets a button and is never skipped by itself, and two
 * that disagree give nothing.
 *
 * They are asked by IMDb number, season and episode, and by the length of this
 * copy, since another cut has other times. Anime is in them too, so AniSkip and
 * its own numbering were not needed.
 */

/** Times in seconds; `end` is absent when it runs to the end. */
export interface Found {
  kind: SegmentKind;
  start: number;
  end?: number;
}

type Raw = { start_ms?: number | null; end_ms?: number | null } | null | undefined;

function found(kind: SegmentKind, raw: Raw): Found[] {
  if (!raw) return [];
  const start = (raw.start_ms ?? 0) / 1000;
  const end = raw.end_ms == null ? undefined : raw.end_ms / 1000;
  // Start and end both 0 is how they say "this episode has none".
  return Number.isFinite(start) && start >= 0 && (end === undefined || end > start) ? [{ kind, start, end }] : [];
}

export function fromSkipDb(body: unknown): Found[] {
  const parts = (body as { segments?: Record<string, (Raw & { match?: string }) | null> })?.segments ?? {};
  // It compares its own length with ours and says when the two are different cuts.
  const read = (kind: SegmentKind, name: string) => (parts[name]?.match === 'out-of-range' ? [] : found(kind, parts[name]));
  return [...read('recap', 'recap'), ...read('intro', 'intro'), ...read('credits', 'outro'), ...read('preview', 'preview')];
}

export function fromIntroDb(body: unknown): Found[] {
  const parts = (body ?? {}) as Record<string, Raw>;
  const [after] = found('preview', parts.post_credits);
  const credits = found('credits', parts.outro).map((part) =>
    // A skip must land on the scene after the credits, not past it.
    after && after.start > part.start ? { ...part, end: Math.min(part.end ?? Infinity, after.start) } : part
  );
  return [...found('recap', parts.recap), ...found('intro', parts.intro), ...credits];
}

export function fromTheIntroDb(body: unknown): Found[] {
  const parts = (body ?? {}) as Record<string, Raw[] | undefined>;
  return (['recap', 'intro', 'credits', 'preview'] as const).flatMap((kind) => (parts[kind] ?? []).flatMap((raw) => found(kind, raw)));
}

/** Where each part can be, as shares of the running time, and how long it lasts in seconds. */
const LIKELY: Record<SegmentKind, { from: number; to: number; least: number; most: number }> = {
  recap: { from: 0, to: 0.3, least: 8, most: 360 },
  intro: { from: 0, to: 0.5, least: 8, most: 300 },
  credits: { from: 0.6, to: 1, least: 8, most: 1800 },
  preview: { from: 0.6, to: 1, least: 5, most: 300 },
};
/** Two databases mean the same part when they differ by no more than this. */
const AGREE_SECONDS = 8;

/** What the answers together say about a video of this length. One list per database. */
export function agreeOn(answers: readonly Found[][], duration: number): Segment[] {
  const sources = answers
    // Something past our end was timed on a longer cut, and then none of it fits.
    .filter((parts) => parts.every((part) => part.start < duration && (part.end ?? 0) <= duration + 5))
    .map((parts) =>
      parts
        .map((part) => ({ ...part, end: Math.min(part.end ?? duration, duration) }))
        .filter(({ kind, start, end }) => {
          const { from, to, least, most } = LIKELY[kind];
          return start >= duration * from && start <= duration * to && end - start >= least && end - start <= most;
        })
    );

  const agreed = (Object.keys(LIKELY) as SegmentKind[]).flatMap((kind): Segment[] => {
    const groups: Array<{ start: number; end: number; first: { start: number; end: number }; sources: Set<number> }> = [];
    sources.forEach((parts, source) => {
      for (const part of parts.filter((entry) => entry.kind === kind)) {
        const same = groups.find(
          ({ first }) =>
            Math.abs(first.start - part.start) <= AGREE_SECONDS &&
            // Where credits end is told differently: some count the scene after them.
            (kind === 'credits' || Math.abs(first.end - part.end) <= AGREE_SECONDS)
        );
        if (same) {
          same.sources.add(source);
          // The part they share, so that nothing else is skipped.
          same.start = Math.max(same.start, part.start);
          same.end = Math.min(same.end, part.end);
        } else {
          groups.push({ start: part.start, end: part.end, first: part, sources: new Set([source]) });
        }
      }
    });
    const confirmed = groups.filter((group) => group.sources.size > 1);
    const told = new Set(groups.flatMap((group) => [...group.sources]));
    if (confirmed.length === 0 && told.size > 1) return [];
    return (confirmed.length > 0 ? confirmed : groups).map(({ start, end }) => ({
      kind,
      start,
      end,
      // Theirs is not our file: a few seconds of black are not a scene.
      last: end >= duration - 10,
      sure: confirmed.length > 0,
    }));
  });

  // Two parts cannot be on at once; what comes first and is sure wins.
  return agreed
    .sort((a, b) => a.start - b.start || Number(b.sure) - Number(a.sure))
    .filter((part, index, all) => index === 0 || part.start >= all[index - 1].end - 1);
}

const SOURCES: Array<{ url: (query: URLSearchParams, film: boolean, seconds: number) => string; read: (body: unknown) => Found[] }> = [
  { url: (query, _film, seconds) => `https://api.skipdb.tv/api/segments?${query}&duration=${seconds}`, read: fromSkipDb },
  { url: (query, film) => `https://api.introdb.app/segments?${query}${film ? '&is_movie=true' : ''}`, read: fromIntroDb },
  { url: (query, _film, seconds) => `https://api.theintrodb.org/v3/media?${query}&duration_ms=${seconds * 1000}`, read: fromTheIntroDb },
];

const TIMEOUT_MS = 8_000;
const HOUR = 60 * 60 * 1000;
/** Kept long when something was found; asked again sooner when nobody had it, or one did not answer. */
const KEEP_FOUND = 14 * 24 * HOUR;
const KEEP_NOTHING = 24 * HOUR;
const KEEP_PARTIAL = HOUR;
const MOST_ENTRIES = 1000;

interface Entry {
  segments: Segment[];
  until: number;
}

type ResolveTitle = (title: string, hint: { type?: 'TvSeries' | 'Movie'; year?: number }) => Promise<{ imdbId?: string } | null>;

export class SegmentLookup {
  private readonly store: JsonFileStore<Record<string, Entry>>;
  private readonly entries: Map<string, Entry>;
  private readonly asking = new Map<string, Promise<Segment[]>>();
  private readonly resolveTitle: ResolveTitle;
  private readonly getJson: (url: string) => Promise<unknown>;

  constructor(
    file: string,
    resolveTitle: ResolveTitle,
    getJson: (url: string) => Promise<unknown> = (url) => fetchJson(url, { timeoutMs: TIMEOUT_MS, retries: 0 })
  ) {
    this.resolveTitle = resolveTitle;
    this.getJson = getJson;
    this.store = new JsonFileStore(file, 2_000, () => Object.fromEntries(this.entries));
    this.entries = new Map(Object.entries(this.store.load() ?? {}).filter(([, entry]) => entry?.until > Date.now() && Array.isArray(entry.segments)));
  }

  public async find(query: SegmentQuery): Promise<Segment[]> {
    const { season, episode } = query;
    const seconds = Math.round(query.durationSeconds);
    const film = !query.isEpisode;
    // An episode that does not say which one it is would get another one's times.
    if (!Number.isFinite(seconds) || seconds < 60 || (!film && (season === undefined || episode === undefined))) return [];

    const known = /^tt\d+$/.test(query.imdbId ?? '') ? query.imdbId : undefined;
    const imdbId = known ?? (await this.resolveTitle(query.title, { type: film ? 'Movie' : 'TvSeries', year: query.year }).catch(() => null))?.imdbId;
    if (!imdbId) return [];

    const key = [imdbId, film ? 'film' : `${season}x${episode}`, seconds].join(':');
    const kept = this.entries.get(key);
    if (kept && kept.until > Date.now()) return kept.segments;

    let run = this.asking.get(key);
    if (!run) {
      run = this.ask(key, imdbId, film ? undefined : { season: season!, episode: episode! }, seconds).finally(() => this.asking.delete(key));
      this.asking.set(key, run);
    }
    return run;
  }

  private async ask(key: string, imdbId: string, at: { season: number; episode: number } | undefined, seconds: number): Promise<Segment[]> {
    const params = new URLSearchParams({ imdb_id: imdbId, ...(at ? { season: String(at.season), episode: String(at.episode) } : {}) });
    const answers = await Promise.allSettled(
      SOURCES.map(async ({ url, read }) => {
        try {
          return read(await this.getJson(url(params, !at, seconds)));
        } catch (error) {
          // "Not in our database", which is an answer.
          if (error instanceof HttpError && error.status === 404) return [];
          throw error;
        }
      })
    );
    const segments = agreeOn(answers.map((answer) => (answer.status === 'fulfilled' ? answer.value : [])), seconds);
    const all = answers.every((answer) => answer.status === 'fulfilled');
    const keep = !all ? KEEP_PARTIAL : segments.length > 0 ? KEEP_FOUND : KEEP_NOTHING;
    this.entries.delete(key);
    this.entries.set(key, { segments, until: Date.now() + keep });
    for (const old of this.entries.keys()) {
      if (this.entries.size <= MOST_ENTRIES) break;
      this.entries.delete(old);
    }
    this.store.schedule();
    return segments;
  }

  public clear(): void {
    this.entries.clear();
    this.store.flush();
  }
}
