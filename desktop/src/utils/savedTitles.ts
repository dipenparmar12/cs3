import type { Bookmark } from '../../electron/cs3/bookmarkStore';
import { LANGUAGE_ALIASES } from '../../electron/cs3/regions.ts';
import type { SavedPlayback } from '../types/library';
import { tidyReleaseName } from './releaseName.ts';
import { fold, kindOf } from './sameWork.ts';

/**
 * Which saves are one title, whatever page each was saved from.
 *
 * Every save keeps its own page and provider; this only decides what is shown
 * together. Not sure means apart: a wrong join plays another film, a missed one
 * is one more card.
 */
export type SavedTitle = Pick<Bookmark, 'title' | 'originalTitle' | 'year' | 'type'> & {
  origin?: Pick<Bookmark['origin'], 'imdbId'>;
};

const DUB_NOTE = /^(?:dubbed|dub|subbed|dual|multi|audio)$/i;
/** Names only: the two-letter codes are also words ("it", "no", "in"). */
const isLanguage = (word: string) => word.length > 3 && Object.hasOwn(LANGUAGE_ALIASES, word.toLowerCase());

/** "Green Book (Hindi)" and "Green Book Hindi Dubbed 1080p" are both "Green Book". */
function plain(raw: string): { name: string; year?: number } {
  const unbracketed = raw.replace(/[[({]([^\])}]*)[\])}]/g, (group, inner: string) => {
    const words = inner.split(/[\s,/&+-]+/).filter(Boolean);
    return words.length > 0 && words.every((word) => DUB_NOTE.test(word) || isLanguage(word)) ? ' ' : group;
  });
  const { title, year } = tidyReleaseName(unbracketed);
  const words = title.split(/\s+/);
  // A language goes only with the note that makes it one: "The Italian" is a title.
  let end = words.length;
  while (end > 1 && DUB_NOTE.test(words[end - 1]!)) end--;
  if (end < words.length) while (end > 1 && isLanguage(words[end - 1]!)) end--;
  return { name: fold(words.slice(0, end).join(' ')), year };
}

interface Identity {
  kind?: 'movie' | 'series';
  imdbId?: string;
  year?: number;
  names: string[];
}

function identify(save: SavedTitle): Identity {
  const own = plain(save.title);
  return {
    kind: kindOf(save.type),
    imdbId: save.origin?.imdbId,
    year: save.year ?? own.year,
    // "Wonder Woman 1984" (2020) keeps its number: only the film's own year is a note.
    names: [own.year && save.year && own.year !== save.year ? `${own.name}${own.year}` : own.name, save.originalTitle ? plain(save.originalTitle).name : ''].filter(Boolean),
  };
}

function sameIdentity(a: Identity, b: Identity): boolean {
  if (a.kind && b.kind && a.kind !== b.kind) return false;
  if (a.imdbId && b.imdbId) return a.imdbId === b.imdbId;
  // Remakes share titles, so an unknown year settles nothing.
  if (!a.year || a.year !== b.year) return false;
  return a.names.some((name) => b.names.includes(name));
}

export const sameSavedTitle = (a: SavedTitle, b: SavedTitle): boolean => sameIdentity(identify(a), identify(b));

const changedAt = (bookmark: Bookmark) => Math.max(bookmark.updatedAt ?? 0, bookmark.savedAt ?? 0);

/** In the order given; in each group the save used last comes first. One joins only if it matches every member. */
export function groupSavedTitles(bookmarks: readonly Bookmark[]): Bookmark[][] {
  const groups: Array<{ saves: Bookmark[]; identities: Identity[] }> = [];
  for (const bookmark of bookmarks) {
    const identity = identify(bookmark);
    const group = groups.find(({ identities }) => identities.every((member) => sameIdentity(member, identity)));
    if (group) {
      group.saves.push(bookmark);
      group.identities.push(identity);
    } else groups.push({ saves: [bookmark], identities: [identity] });
  }
  return groups.map(({ saves }) => saves.sort((a, b) => changedAt(b) - changedAt(a)));
}

/** The save to name and picture the group by: one called what a person would call it, not a file name. */
export const faceOf = (group: readonly Bookmark[]): Pick<Bookmark, 'title' | 'year' | 'posterUrl'> => {
  const named = group.find((save) => save.year && !tidyReleaseName(save.title).changed) ?? group[0]!;
  return { title: named.title, year: named.year, posterUrl: named.posterUrl ?? group.find((save) => save.posterUrl)?.posterUrl };
};

/** The saves of the title that is playing, from every page but its own. */
export function savesOfTitle(playing: SavedTitle & { mediaUrl: string }, bookmarks: readonly Bookmark[]): Bookmark[] {
  const current: Bookmark = { origin: {}, ...playing, id: '', savedAt: 0, openCount: 0 };
  const others = bookmarks.filter((bookmark) => bookmark.mediaUrl !== playing.mediaUrl);
  const group = groupSavedTitles([current, ...others]).find((saves) => saves.includes(current)) ?? [];
  return group.filter((save) => save !== current);
}

export const playbacksOf = (bookmark: Bookmark): SavedPlayback[] =>
  [bookmark.playback, ...(bookmark.previousPlaybacks ?? [])].filter((p): p is SavedPlayback => Boolean(p));
