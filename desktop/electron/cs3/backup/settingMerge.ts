import { MAX_VISITS } from '../titleInteractions.ts';

/**
 * Settings whose value is a list of things a person added or chose.
 *
 * A datastore row is one key, and comparing it whole made a merge pick one
 * side's list: favourites added on the other computer were lost, or the ones
 * here were. Each key below says how two values become one. `winner` is the
 * copy that stands where both speak of the same thing; the other only adds.
 *
 * Every function settles: merging the result with either value again gives the
 * result. A key that is not here is one setting, and a person chooses.
 */
type Merge = (winner: unknown, other: unknown) => unknown;

type Row = Record<string, unknown>;
const isRow = (value: unknown): value is Row => !!value && typeof value === 'object' && !Array.isArray(value);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** The winner's items in their order, then what only the other has. */
function unionBy(identify: (item: unknown) => string | null): Merge {
  return (winner, other) => {
    const seen = new Set<string>();
    const out: unknown[] = [];
    for (const item of [...list(winner), ...list(other)]) {
      const key = identify(item);
      if (key === null || seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  };
}

const names = unionBy((item) => (typeof item === 'string' && item ? item : null));
const by = (field: string) =>
  unionBy((item) => (isRow(item) && typeof item[field] === 'string' && item[field] ? (item[field] as string) : null));

/** Per item, the winner's choice; an item only the other decided keeps that. */
const perItem: Merge = (winner, other) => ({ ...(isRow(other) ? other : {}), ...(isRow(winner) ? winner : {}) });

/** Search set-ups: one per name, and which one is in use stays the winner's. */
const searchSetups: Merge = (winner, other) => {
  const mine = isRow(winner) ? winner : {};
  const theirs = isRow(other) ? other : {};
  const ids = new Set<unknown>();
  const taken = new Set<string>();
  const nameOf = (profile: Row) => String(profile.name ?? '').trim().toLowerCase();
  const profiles: Row[] = [];
  for (const profile of [...list(mine.profiles), ...list(theirs.profiles)].filter(isRow)) {
    if (ids.has(profile.id) || taken.has(nameOf(profile))) continue;
    ids.add(profile.id);
    taken.add(nameOf(profile));
    profiles.push(profile);
  }
  return { ...theirs, ...mine, profiles };
};

/** When a title was opened: the first time of either, the last of either. */
const visits: Merge = (winner, other) => {
  const byTitle = new Map<string, Row>();
  for (const row of [...list(winner), ...list(other)]) {
    if (!isRow(row) || typeof row.key !== 'string') continue;
    const seen = byTitle.get(row.key);
    const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    byTitle.set(
      row.key,
      seen
        ? {
            ...seen,
            firstAt: Math.min(number(seen.firstAt), number(row.firstAt)),
            lastAt: Math.max(number(seen.lastAt), number(row.lastAt)),
            // Not added up: both copies counted the same opening once each.
            count: Math.max(number(seen.count), number(row.count)),
          }
        : row
    );
  }
  return [...byTitle.values()].sort((a, b) => (b.lastAt as number) - (a.lastAt as number)).slice(0, MAX_VISITS);
};

const MERGES: Record<string, Merge> = {
  live_favourites: by('url'),
  cs3_playlists: by('localId'),
  cs3_stremio_addons: by('localId'),
  cs3_media_servers: by('localId'),
  cs3_source_profiles: searchSetups,
  cs3_title_visits: visits,
  ott_enabled_platforms: perItem,
  ott_pinned_platforms: names,
  ott_recent_platforms: names,
  cs3_removed_repositories: names,
};

/** Brings two values of one setting together; undefined when a person decides. */
export function mergeSetting(key: string, winner: unknown, other: unknown): unknown | undefined {
  return MERGES[key]?.(winner, other);
}

export const MERGED_SETTINGS: readonly string[] = Object.keys(MERGES);
