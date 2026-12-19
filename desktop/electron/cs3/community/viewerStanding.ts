import type { ViewerStanding, ViewerTier } from '../../../src/types/community.ts';

/**
 * What the viewer's own thumbs make of a provider (dpn, Dec 19).
 *
 * The thumbs already fed one ranking criterion, but the ranking orders
 * searches only when the viewer turns on "Use analytics to order searches",
 * which is off by default. So for most viewers a thumbs-down changed nothing,
 * and an extension that answers every query with the same unrelated rows kept
 * its lanes. This turns the thumbs into a **tier** that every order honours,
 * scored or not, the way pins and blocks already are.
 *
 * Three rules keep it fair to the extension:
 *
 * - **One tap is not a verdict.** A tier needs {@link TIER_THRESHOLD} net
 *   thumbs, and each title counts once, so it takes two titles that went
 *   wrong (and no good one) to lower a provider.
 * - **Thumbs fade.** Each counts half after {@link VOTE_HALF_LIFE_DAYS}. A
 *   site that broke in spring and was fixed by summer is not still paying for
 *   it in autumn; a provider that keeps disappointing keeps being rated down
 *   and stays down.
 * - **Up and down cancel.** A good night after two bad ones brings it back to
 *   neutral at once.
 *
 * Nothing here ever hides a provider or turns it off. It is asked later, and a
 * search that widens (or "Ask everyone") still reaches it.
 */

/** Days after which a thumb counts half. */
export const VOTE_HALF_LIFE_DAYS = 90;
/** Net faded thumbs that move a provider out of neutral. */
export const TIER_THRESHOLD = 1.5;
/** Thumbs remembered per provider; the oldest are forgotten first. */
export const MAX_VOTES_PER_PROVIDER = 50;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface VoteEntry {
  vote: 'up' | 'down';
  at: number;
}

/** How much a thumb cast at `at` still counts at `now`, in `(0, 1]`. */
export function voteWeight(at: number, now: number): number {
  const ageDays = Math.max(0, now - at) / DAY_MS;
  if (!Number.isFinite(ageDays)) return 0;
  return Math.pow(0.5, ageDays / VOTE_HALF_LIFE_DAYS);
}

/** The tier a net score puts a provider in. */
export function tierOf(points: number): ViewerTier | null {
  if (points >= TIER_THRESHOLD) return 'penalised';
  if (points <= -TIER_THRESHOLD) return 'liked';
  return null;
}

/**
 * One provider's standing from its remembered thumbs.
 *
 * `lapsesAt` is exact rather than estimated: every thumb fades at the same
 * rate, so the net score falls as `points · 0.5^(t / half-life)` and crosses the
 * threshold at one computable moment.
 */
export function standingOf(provider: string, entries: readonly VoteEntry[], now: number): ViewerStanding {
  let fadedUp = 0;
  let fadedDown = 0;
  let up = 0;
  let down = 0;
  let lastVoteAt: number | undefined;
  for (const entry of entries) {
    const weight = voteWeight(entry.at, now);
    if (entry.vote === 'up') {
      fadedUp += weight;
      up++;
    } else {
      fadedDown += weight;
      down++;
    }
    if (lastVoteAt === undefined || entry.at > lastVoteAt) lastVoteAt = entry.at;
  }
  const points = fadedDown - fadedUp;
  const tier = tierOf(points);
  const lapsesAt =
    tier === null ? undefined : now + VOTE_HALF_LIFE_DAYS * DAY_MS * Math.log2(Math.abs(points) / TIER_THRESHOLD);
  return {
    provider,
    tier,
    points: round(points),
    fadedUp: round(fadedUp),
    fadedDown: round(fadedDown),
    up,
    down,
    ...(lastVoteAt !== undefined ? { lastVoteAt } : {}),
    ...(lapsesAt !== undefined ? { lapsesAt: Math.round(lapsesAt) } : {}),
  };
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** The ordering key: tiers first, then the size of the verdict within one. */
export interface TierInput {
  tier: ViewerTier | null;
  points: number;
}

/**
 * Moves rated providers, keeps everyone else where they were.
 *
 * Liked providers lead (the most liked first), penalised ones trail (the
 * heaviest penalty last), and the neutral middle keeps its order exactly, so a
 * caller's shuffle or score survives. Used where no pin or block is known,
 * such as the built-in providers a search interleaves with extensions.
 */
export function orderByViewerTier(names: readonly string[], standing: (name: string) => TierInput | undefined): string[] {
  const liked: Array<[string, number]> = [];
  const neutral: string[] = [];
  const penalised: Array<[string, number]> = [];
  for (const name of names) {
    const s = standing(name);
    if (s?.tier === 'liked') liked.push([name, s.points]);
    else if (s?.tier === 'penalised') penalised.push([name, s.points]);
    else neutral.push(name);
  }
  // Ascending points both ways: most liked first, lightest penalty first.
  const byPoints = (a: [string, number], b: [string, number]) => a[1] - b[1];
  return [...liked.sort(byPoints).map(([n]) => n), ...neutral, ...penalised.sort(byPoints).map(([n]) => n)];
}
