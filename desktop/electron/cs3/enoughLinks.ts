/**
 * When a search for something to play has found enough and may pause.
 *
 * Asking everybody brought 100 to 300 links for one stream every time (dpn,
 * 2026-12-25). The number is of distinct direct links: a torrent index answers
 * with thousands, so torrents say nothing about how well a search has done.
 *
 * Poor links do not end a search early. Below {@link FITTING} links in the
 * preferred quality it goes on to one and a half times the number, and below
 * that many of the right title and language to three times. That last is a stop
 * rather than a verdict: titles in another script cannot be judged at all.
 */
export interface FoundLink {
  hash: string;
  torrent: boolean;
  /** The right title, in a language the viewer watches, from a provider that sends what it says. */
  fits: boolean;
  /** At least the preferred quality. */
  sharp: boolean;
}

/** One good link may be dead; this many are a choice. */
export const FITTING = 5;

/** `ruledOut`: listed before this search, or failed while it ran. */
export function countLinks(found: Iterable<FoundLink>, ruledOut: ReadonlyArray<ReadonlySet<string>> = []) {
  let links = 0;
  let fitting = 0;
  let sharp = 0;
  for (const link of found) {
    if (link.torrent || ruledOut.some((set) => set.has(link.hash))) continue;
    links++;
    if (!link.fits) continue;
    fitting++;
    if (link.sharp) sharp++;
  }
  return { links, fitting, sharp };
}

/** `target` 0 never pauses. */
export function enoughLinks(count: ReturnType<typeof countLinks>, target: number): boolean {
  if (!(target > 0)) return false;
  return (count.links >= target && count.sharp >= FITTING) ||
    (count.links >= target * 1.5 && count.fitting >= FITTING) ||
    count.links >= target * 3;
}
