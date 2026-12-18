import type { Episode } from '../../types/api.ts';

/**
 * Choosing episodes to download from a long series (download batch dialog).
 *
 * A series can list hundreds of episodes across many seasons, so the list is
 * grouped by season, each group foldable with a select-all of its own, and
 * filtered by number or name; a quality can be set per episode over the run's
 * default. Episodes are keyed by season and number (their address can repeat
 * across a provider's pages), falling back to the address. Pure.
 */

export function episodeKey(episode: Pick<Episode, 'season' | 'episode' | 'url'>): string {
  return episode.episode !== undefined ? `${episode.season ?? 1}:${episode.episode}` : `url:${episode.url}`;
}

export interface SeasonGroup {
  season: number;
  episodes: Episode[];
}

export function groupBySeason(episodes: Episode[]): SeasonGroup[] {
  const bySeason = new Map<number, Episode[]>();
  for (const episode of episodes) {
    const season = episode.season ?? 1;
    const list = bySeason.get(season) ?? [];
    list.push(episode);
    bySeason.set(season, list);
  }
  return [...bySeason.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([season, list]) => ({
      season,
      episodes: [...list].sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0)),
    }));
}

/**
 * Episodes matching a filter: a bare number is an episode number (`3`), `s2`
 * a season, `s2e3` or `2x03` one episode, anything else words of the name.
 */
export function filterEpisodes(groups: SeasonGroup[], query: string): SeasonGroup[] {
  const q = query.trim().toLowerCase();
  if (!q) return groups;
  const se = /^s?(\d+)\s*(?:e|x)\s*(\d+)$/.exec(q);
  const seasonOnly = /^s(\d+)$/.exec(q);
  const number = /^\d+$/.test(q) ? Number(q) : null;
  const words = q.split(/\s+/).filter(Boolean);
  return groups
    .map((group) => ({
      season: group.season,
      episodes: group.episodes.filter((e) => {
        if (se) return group.season === Number(se[1]) && e.episode === Number(se[2]);
        if (seasonOnly) return group.season === Number(seasonOnly[1]);
        if (number !== null) return e.episode === number;
        // Name and synopsis both: "the one where they go to the lake" is how
        // people remember an episode they want again.
        const text = `${e.name ?? ''} ${e.description ?? ''}`.toLowerCase();
        return words.every((w) => text.includes(w));
      }),
    }))
    .filter((group) => group.episodes.length > 0);
}

/** A season's select-all: every episode in it, some, or none. */
export function seasonState(group: SeasonGroup, selected: ReadonlySet<string>): 'all' | 'some' | 'none' {
  const count = group.episodes.filter((e) => selected.has(episodeKey(e))).length;
  return count === 0 ? 'none' : count === group.episodes.length ? 'all' : 'some';
}

/** Ticks or unticks a whole season (only what is shown, when filtered). */
export function toggleSeason(group: SeasonGroup, selected: ReadonlySet<string>): Set<string> {
  const next = new Set(selected);
  const on = seasonState(group, selected) !== 'all';
  for (const episode of group.episodes) {
    if (on) next.add(episodeKey(episode));
    else next.delete(episodeKey(episode));
  }
  return next;
}

/** The episodes to send, in season and episode order, each with its own quality and language. */
export function batchEpisodes<L extends string = string>(
  episodes: Episode[],
  selected: ReadonlySet<string>,
  quality: ReadonlyMap<string, number>,
  language: ReadonlyMap<string, L> = new Map()
): Array<{ url: string; name?: string; season?: number; episode?: number; maxResolution?: number; language?: L }> {
  return groupBySeason(episodes)
    .flatMap((group) => group.episodes)
    .filter((e) => selected.has(episodeKey(e)))
    .map((e) => {
      const key = episodeKey(e);
      const own = quality.get(key);
      const lang = language.get(key);
      return {
        url: e.url,
        name: e.name,
        season: e.season,
        episode: e.episode,
        ...(own !== undefined ? { maxResolution: own } : {}),
        ...(lang !== undefined ? { language: lang } : {}),
      };
    });
}

/**
 * Sets one value (a quality or a language) on every ticked episode in one step,
 * or clears it back to the run's default with `undefined`. Unticked episodes
 * keep what they had.
 */
export function setForSelected<V>(
  map: ReadonlyMap<string, V>,
  selected: ReadonlySet<string>,
  value: V | undefined
): Map<string, V> {
  const next = new Map(map);
  for (const key of selected) {
    if (value === undefined) next.delete(key);
    else next.set(key, value);
  }
  return next;
}

/** Flips every shown episode: ticked ones untick, the rest tick. */
export function invertSelection(groups: SeasonGroup[], selected: ReadonlySet<string>): Set<string> {
  const next = new Set(selected);
  for (const group of groups) {
    for (const episode of group.episodes) {
      const key = episodeKey(episode);
      if (next.has(key)) next.delete(key);
      else next.add(key);
    }
  }
  return next;
}

/**
 * The episodes a typed range names, or null when it is not a range.
 *
 * - `25-100`: episodes 25 to 100 of `season` (the season on screen), which is
 *   how long anime with one season of hundreds of episodes is numbered;
 * - `s1e5-s2e3` (or `1x05-2x03`): from one episode to another across seasons;
 * - `s2-s4`: whole seasons;
 * - `s2e5-12`: episodes 5 to 12 of season 2.
 *
 * Ends may be given either way round. Episodes the list does not have are
 * simply not there; a range never invents keys.
 */
export function rangeKeys(groups: SeasonGroup[], input: string, season: number): string[] | null {
  const q = input.trim().toLowerCase().replace(/\s+/g, '').replace(/[–—]/g, '-');
  if (!q) return null;
  const point = (s: number, e: number) => s * 1_000_000 + e;
  let from: number;
  let to: number;
  let m: RegExpExecArray | null;
  if ((m = /^(\d+)-(\d+)$/.exec(q))) {
    from = point(season, Number(m[1]));
    to = point(season, Number(m[2]));
  } else if ((m = /^s?(\d+)(?:e|x)(\d+)-s?(\d+)(?:e|x)(\d+)$/.exec(q))) {
    from = point(Number(m[1]), Number(m[2]));
    to = point(Number(m[3]), Number(m[4]));
  } else if ((m = /^s(\d+)(?:e|x)(\d+)-(?:e)?(\d+)$/.exec(q))) {
    from = point(Number(m[1]), Number(m[2]));
    to = point(Number(m[1]), Number(m[3]));
  } else if ((m = /^s(\d+)-s?(\d+)$/.exec(q))) {
    from = point(Number(m[1]), 0);
    to = point(Number(m[2]), 999_999);
  } else {
    return null;
  }
  if (from > to) [from, to] = [to, from];
  const keys: string[] = [];
  for (const group of groups) {
    for (const episode of group.episodes) {
      if (episode.episode === undefined) continue;
      const at = point(group.season, episode.episode);
      if (at >= from && at <= to) keys.push(episodeKey(episode));
    }
  }
  return keys;
}

/** Where an episode stands in Downloads, shown beside it in the picker. */
export type EpisodeDownloadStatus = 'downloaded' | 'downloading' | 'queued' | 'paused' | 'failed' | 'missing';

/** Highest first: an episode with a finished file and a failed retry reads as downloaded. */
const STATUS_ORDER: EpisodeDownloadStatus[] = ['downloaded', 'downloading', 'queued', 'paused', 'failed', 'missing'];

function statusOf(state: string): EpisodeDownloadStatus | null {
  switch (state) {
    case 'Completed':
      return 'downloaded';
    case 'Downloading':
    case 'Retrying':
    case 'RefreshingSource':
      return 'downloading';
    case 'Queued':
      return 'queued';
    case 'Paused':
      return 'paused';
    case 'Failed':
      return 'failed';
    case 'File missing':
    case 'File unavailable':
      return 'missing';
    default:
      return null;
  }
}

/**
 * Each episode's state in Downloads, for one series. Matched on the series and
 * the episode's numbers (any source variant counts), never a source address.
 */
export function episodeStatuses(
  tasks: ReadonlyArray<{
    parentId?: string;
    parentMediaUrl?: string;
    seasonNumber?: number;
    episodeNumber?: number;
    state: string;
  }>,
  parentUrl: string
): Map<string, EpisodeDownloadStatus> {
  const out = new Map<string, EpisodeDownloadStatus>();
  for (const task of tasks) {
    if (task.episodeNumber === undefined) continue;
    if (task.parentId !== parentUrl && task.parentMediaUrl !== parentUrl) continue;
    const status = statusOf(task.state);
    if (!status) continue;
    const key = `${task.seasonNumber ?? 1}:${task.episodeNumber}`;
    const had = out.get(key);
    if (!had || STATUS_ORDER.indexOf(status) < STATUS_ORDER.indexOf(had)) out.set(key, status);
  }
  return out;
}

/**
 * Episodes with no file and nothing on its way: never downloaded, failed, or
 * whose file went missing. What "Download missing" queues.
 */
export function missingEpisodes(episodes: Episode[], statuses: ReadonlyMap<string, EpisodeDownloadStatus>): Episode[] {
  return episodes.filter((e) => {
    const status = statuses.get(episodeKey(e));
    return status === undefined || status === 'failed' || status === 'missing';
  });
}

/**
 * What the download panel opens with ticked. From an episode's own download
 * button: that episode alone. From the title's Download button: the season on
 * screen, or, when that season lists nothing (a stale tab, a provider that
 * numbers seasons from 0), every episode, so the panel never opens on an
 * empty selection with a disabled Download.
 */
export function initialSelection(
  episodes: Episode[],
  options: { season: number; episodeKey?: string }
): Set<string> {
  if (options.episodeKey && episodes.some((e) => episodeKey(e) === options.episodeKey)) {
    return new Set([options.episodeKey]);
  }
  const season = episodes.filter((e) => (e.season ?? 1) === options.season);
  return new Set((season.length > 0 ? season : episodes).map((e) => episodeKey(e)));
}
