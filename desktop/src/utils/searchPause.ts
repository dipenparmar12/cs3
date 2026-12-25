import type { PlaybackSnapshot } from '../../electron/playbackSession';

/** What the list, the player's panel and the overlay say about a search that pauses itself. */

const some = (count: number, what: string) => `${count.toLocaleString('en')} ${what}${count === 1 ? '' : 's'}`;

interface Listed {
  directUrl?: string;
}

/**
 * The line for a search that stopped with providers left to ask, or null when
 * it did not. Torrents are named apart: they are not what it was counting.
 */
export function searchPause(
  walk: PlaybackSnapshot['walk'],
  sources: ReadonlyArray<Listed>
): { title: string; detail: string } | null {
  if (!walk?.remaining || walk.checked === undefined || walk.total === undefined) return null;
  const links = sources.filter((source) => source.directUrl).length;
  const torrents = sources.length - links;
  const title = walk.stoppedBy === 'enough' ? `Paused at ${some(links, 'link')}`
    : walk.stoppedBy === 'playing' ? 'Paused while this plays'
      : walk.stoppedBy === 'cancelled' ? 'Search stopped'
        : null;
  if (!title) return null;
  return {
    title,
    detail: `${walk.checked} of ${some(walk.total, 'provider')} asked${torrents ? ` · ${some(torrents, 'torrent')} too` : ''}`,
  };
}

/** The running search: against the links it is after, or the providers when it asks them all. */
export function searchProgress({ searched, total, found, goal }: {
  searched: number;
  total: number;
  /** Everything on the list. */
  found: number;
  goal?: PlaybackSnapshot['goal'];
}): { label: string; count: string; percent: number } {
  const asked = total > 0 ? (searched / total) * 100 : 0;
  if (!goal) {
    return {
      label: total > 0 ? `Searching ${searched}/${total}` : 'Searching…',
      count: `${found} found`,
      percent: Math.min(100, Math.round(asked)),
    };
  }
  const more = goal.more ? 'new link' : 'link';
  if (goal.finishing !== undefined) {
    return {
      label: goal.finishing > 0 ? `Enough links. Waiting for ${goal.finishing === 1 ? 'one more provider' : `${goal.finishing} more providers`}` : 'Enough links',
      count: some(goal.found, more),
      percent: 100,
    };
  }
  return {
    label: searched > 0 ? `Searching · ${some(searched, 'provider')} asked` : 'Searching…',
    // Past the number, the ones it has are not the right quality or language yet.
    count: goal.found < goal.target ? `${goal.found} of ${goal.target} ${more}s` : some(goal.found, more),
    percent: Math.min(100, Math.round(Math.max(asked, (goal.found / goal.target) * 100))),
  };
}

/** The wait before a picture. The total is left out when the search will not go through it. */
export function placesChecked(searched: number, total: number, goal?: PlaybackSnapshot['goal']): string {
  return goal ? `Checked ${some(searched, 'place')}` : `Checked ${searched} of ${total} places`;
}
