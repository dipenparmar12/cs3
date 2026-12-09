import type { PlayedSource, StoredSource } from '../../src/types/library';
import type { TorrentResult } from '../../src/types/torrent';
import { hasRealInfoHash, normaliseReleaseName } from '../../src/utils/sourceIdentity.ts';
import { parseExtensionUrl } from './extensionAddress.ts';
import { deadlineFromUrl } from '../sourceCache.ts';

/**
 * Finding a saved source again after its link has died.
 *
 * The whole difficulty is that **a provider source has no durable id**. Torrents
 * do — an infohash addresses content, so the same release is the same infohash
 * forever. A provider stream's `infoHash` is *synthesised* by `ContentService`
 * as the SHA-1 of its URL, purely so the ranker and the dedupe key have
 * something to work with. Re-resolve that release an hour later, get a freshly
 * signed URL, and the synthetic id is different — for the identical file.
 *
 * So matching by id alone silently never re-finds a provider source, which is
 * precisely the case this feature exists for. What is durable is the release
 * itself: which provider served it, what the release is called, and at what
 * resolution. That triple is what a viewer means by "the same source".
 */

/**
 * Whether a stored link can still be handed to the player without re-resolving.
 *
 * Magnets are always usable: an infohash addresses content rather than a server,
 * so there is nothing to expire and re-running discovery to "refresh" one is
 * pure waste — the same magnet comes back.
 *
 * A direct link is usable only while its stated deadline holds. Where no
 * deadline was recorded the answer is **no**, deliberately: an unknown expiry on
 * someone else's CDN is not evidence of a working link, and the cost of being
 * wrong is asymmetric. Guessing "still good" spends the ffmpeg startup and the
 * player's timeout before failing over; guessing "expired" costs one provider
 * call and produces a stream that works.
 */
export function isLinkUsable(source: StoredSource, now = Date.now()): boolean {
  if (source.magnet || source.torrentUrl) return true;
  if (!source.directUrl) return false;
  return typeof source.expiresAt === 'number' && source.expiresAt > now;
}

/**
 * Whether a resume should start the saved link before searching.
 *
 * Wider than {@link isLinkUsable}: a link that states no deadline is not known
 * to be dead, only not known to be alive, and most provider links state none.
 * Treating those as expired made every resume a fresh search ("Searching for
 * sources" on a film paused yesterday). Trying costs one request; the session
 * runs discovery alongside and moves on if the link refuses. A link whose own
 * deadline has passed is still not tried.
 *
 * "Own" is read from the link: a stored `expiresAt` can be the 20-minute guess
 * `torrentResultToStoredSource` gives a link that states none, and honouring
 * the guess skipped every saved link once 20 minutes had passed — each resume
 * after that was a fresh search (in one profile, 10 of 10 saved links).
 */
export function isWorthTryingFirst(source: StoredSource, now = Date.now()): boolean {
  if (isLinkUsable(source, now)) return true;
  if (!source.directUrl) return false;
  return typeof source.expiresAt !== 'number' || deadlineFromUrl(source.directUrl) === null;
}

/**
 * Whether a freshly discovered candidate is the release that was saved.
 *
 * Strict on purpose. Returning the wrong release is worse than returning
 * nothing: the viewer asked to resume *this* stream, and quietly starting a
 * different encode — a different cut, a different dub, a 480p rip where a 1080p
 * was saved — is a failure they will attribute to the app losing their place.
 * When nothing matches, the caller offers the full list, which is honest.
 */
export function matchesRelease(saved: StoredSource, candidate: TorrentResult): boolean {
  // Content-addressed on both sides: exact, and nothing else needs checking.
  if (hasRealInfoHash(saved) && hasRealInfoHash(candidate)) {
    const savedHash = (saved.infoHash ?? '').toLowerCase();
    const candidateHash = (candidate.infoHash ?? '').toLowerCase();
    if (savedHash && candidateHash) return savedHash === candidateHash;
  }

  /**
   * Otherwise the durable triple. The provider has to match — the same release
   * name from a different site is a different file with different headers and a
   * different lifetime — and so does the resolution, because "1080p" versus
   * "720p" is the distinction most viewers are actually expressing when they
   * pick a source.
   */
  const savedProvider = normaliseReleaseName(saved.providerName ?? saved.indexerName);
  // An extension link names itself in `indexerName` ("Multi-voice (Main)") and
  // its provider in `providerName`; reading only the first, the release that
  // played was never found again for such providers.
  const candidateProvider = normaliseReleaseName(candidate.providerName ?? candidate.indexerName);
  if (!savedProvider || savedProvider !== candidateProvider) return false;

  const savedResolution = saved.resolution ?? saved.parsed?.resolution;
  const candidateResolution = candidate.parsed?.resolution;
  if (savedResolution && candidateResolution && String(savedResolution) !== String(candidateResolution)) {
    return false;
  }

  const savedTitle = normaliseReleaseName(saved.title);
  const candidateTitle = normaliseReleaseName(candidate.title);
  if (!savedTitle || !candidateTitle) return false;
  if (savedTitle === candidateTitle) return true;

  /**
   * One concession to reality: providers append and drop decorations between
   * refreshes — a size, a mirror name, a "[Dual Audio]" tag. Containment in
   * either direction covers that without opening the door to matching two
   * genuinely different releases, which a similarity score would.
   */
  return savedTitle.includes(candidateTitle) || candidateTitle.includes(savedTitle);
}

/**
 * The best candidate that is the saved release, or null.
 *
 * Prefers an exact title match over a decorated one, so a provider offering both
 * `Dune 2021 1080p` and `Dune 2021 1080p [Dual Audio]` returns whichever the
 * viewer actually saved rather than whichever happens to sort first.
 */
export function pickReplacement(
  saved: StoredSource,
  candidates: TorrentResult[]
): TorrentResult | null {
  const matches = candidates.filter((candidate) => matchesRelease(saved, candidate));
  if (matches.length === 0) return null;

  const savedTitle = normaliseReleaseName(saved.title);
  return matches.find((candidate) => normaliseReleaseName(candidate.title) === savedTitle) ?? matches[0];
}

/**
 * The candidate closest to what played on a *neighbouring* episode, or null.
 *
 * A different episode is a different file, so `matchesRelease` can never
 * succeed across episodes — but the viewer's choice still carries: the provider
 * they settled on, the resolution, the dub. Someone who picked the 720p Hindi
 * stream for episode 4 wants episode 5 the same way, not whatever ranks first.
 *
 * Only ever an ordering preference, never a pinned start: the caller puts this
 * first and lets the normal walk fail over from it. The provider must match;
 * resolution and language each narrow further when the candidate states them,
 * and an unstated one is not held against it.
 */
/**
 * Whether what played last time may steer a Play on this provider's page.
 *
 * The record is keyed on the title, so The Matrix played from Provider A is the
 * record for The Matrix. Pressing Play on Provider B's page used to start A's
 * saved link (and order B's walk by A's release): the viewer chose B. A record
 * counts only for the provider it was played through, by the page it was
 * played from or by the source's own provider. A request that names no provider
 * (a catalogue row, a resume surface that replays the recorded page) takes any.
 */
export function playedThroughProvider(
  record: Pick<PlayedSource, 'source' | 'origin'>,
  requestUrl: string | undefined
): boolean {
  const wanted = requestUrl ? parseExtensionUrl(requestUrl)?.provider : undefined;
  if (!wanted) return true;
  const same = (name: string | undefined) => Boolean(name) && normaliseReleaseName(name) === normaliseReleaseName(wanted);
  return same(parseExtensionUrl(record.origin.mediaUrl)?.provider) || same(record.source.providerName);
}

export function pickSibling(
  saved: StoredSource,
  candidates: TorrentResult[]
): TorrentResult | null {
  const savedProvider = normaliseReleaseName(saved.providerName ?? saved.indexerName);
  if (!savedProvider) return null;

  const sameProvider = candidates.filter(
    (candidate) => normaliseReleaseName(candidate.providerName ?? candidate.indexerName) === savedProvider
  );
  if (sameProvider.length === 0) return null;

  const savedResolution = saved.resolution ?? saved.parsed?.resolution;
  const savedLanguages = new Set(
    (saved.languages ?? saved.parsed?.languages ?? []).map((language) => language.toLowerCase())
  );

  const score = (candidate: TorrentResult): number => {
    let points = 0;
    const resolution = candidate.parsed?.resolution;
    if (savedResolution && resolution && String(savedResolution) === String(resolution)) points += 2;
    const languages = candidate.parsed?.languages ?? [];
    if (savedLanguages.size > 0 && languages.some((l) => savedLanguages.has(l.toLowerCase()))) {
      points += 1;
    }
    return points;
  };

  // Stable: equal scores keep the ranker's order, which already weighs health.
  return sameProvider.reduce((best, candidate) => (score(candidate) > score(best) ? candidate : best));
}
