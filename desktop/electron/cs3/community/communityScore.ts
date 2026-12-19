import type { CommunityProviderAggregate, ViewerStanding } from '../../../src/types/community.ts';

/**
 * Turns votes and outcomes into a score that respects how much evidence there
 * is (issue #38 §8).
 *
 * The issue's example is the whole design brief: 9 of 10 must not outrank
 * 9,000 of 10,000. A raw share says 90% for both. The **Wilson score lower
 * bound** says "at 95% confidence the true share is at least this", which for
 * 9/10 is 0.60 and for 9,000/10,000 is 0.89, so the provider with more evidence
 * wins at an equal share, and a provider with a handful of votes sits in the
 * middle instead of at either end.
 *
 * And a provider with too little evidence gets **no** community score
 * (`null`): the ranking then excludes the criterion, exactly as it does for any
 * unmeasured one, so a new extension is never punished for being new.
 */

/** z for a two-sided 95% interval. */
const Z = 1.96;

/** Distinct installations needed before the community has an opinion. */
export const MIN_INSTALLS = 5;
/** Distinct voting installations needed before votes count. */
export const MIN_VOTES = 5;
/** Plays observed (across installations) before "right content" counts. */
export const MIN_PLAYS = 10;

/** Lower bound of the Wilson score interval for `positive` of `total`. */
export function wilsonLowerBound(positive: number, total: number, z = Z): number {
  if (!Number.isFinite(positive) || !Number.isFinite(total) || total <= 0) return 0;
  const p = Math.min(1, Math.max(0, positive / total));
  const z2 = z * z;
  const centre = p + z2 / (2 * total);
  const margin = z * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  return Math.max(0, (centre - margin) / (1 + z2 / total));
}

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export interface CriterionOutcome {
  score: number | null;
  samples: number;
  detail: string;
}

/**
 * The community's view of one provider, as a ranking criterion.
 *
 * Two parts, because the issue separates them: whether people **approve** of
 * what the provider played (explicit votes), and whether what it played was
 * **the right content** (wrong-title and advert votes, and the player's own
 * wrong-media skips, against plays). Approval is weighted more, because it is
 * the only part a person confirmed. Technical outcomes (search answered,
 * links resolved, playback started) are already measured locally on this
 * machine, where they matter most, so they are reported to the developer but
 * deliberately not folded into this number.
 */
export function communityCriterion(aggregate: CommunityProviderAggregate | undefined): CriterionOutcome {
  if (!aggregate || aggregate.installs < MIN_INSTALLS) {
    return {
      score: null,
      samples: aggregate?.installs ?? 0,
      detail: aggregate
        ? `Only ${aggregate.installs} installation${aggregate.installs === 1 ? '' : 's'} reported this source so far.`
        : 'No community data for this source yet.',
    };
  }

  const votes = aggregate.up + aggregate.down;
  const approval = votes >= MIN_VOTES ? wilsonLowerBound(aggregate.up, votes) : null;

  const plays = aggregate.stages.playback?.success ?? 0;
  const wrong = (aggregate.reasons.wrong_title ?? 0) + (aggregate.reasons.advert ?? 0) + aggregate.clip;
  const accuracy = plays >= MIN_PLAYS ? wilsonLowerBound(Math.max(0, plays - wrong), plays) : null;

  const parts: string[] = [];
  if (approval !== null) parts.push(`${aggregate.up} of ${votes} installations rated it up`);
  if (accuracy !== null && wrong > 0) parts.push(`${wrong} of ${plays} plays were the wrong title or an advert`);
  else if (accuracy !== null) parts.push(`no wrong-title reports across ${plays} plays`);

  if (approval === null && accuracy === null) {
    return {
      score: null,
      samples: aggregate.installs,
      detail: `${aggregate.installs} installations use it; not enough ratings yet.`,
    };
  }
  const score =
    approval !== null && accuracy !== null
      ? approval * 0.7 + accuracy * 0.3
      : (approval ?? accuracy)!;
  return {
    score,
    samples: aggregate.installs,
    detail: `${parts.join('; ')} (${pct(score)} at 95% confidence).`,
  };
}

/** This viewer's own thumbs for one provider, on this machine. */
export interface LocalVotes {
  up: number;
  down: number;
}

/**
 * The viewer's own thumbs, as a ranking criterion.
 *
 * Local, so no confidence bound: the viewer is the only audience and their
 * word is the evidence. Smoothed with two neutral votes so one thumbs-down
 * lowers a provider without burying it (0.33 rather than 0), and a provider
 * whose sites change can climb back on the next good night. With `faded`, the
 * score uses thumbs after fading (`viewerStanding.ts`), so old ones count less;
 * the wording and the sample count still use the thumbs as cast.
 */
export function viewerCriterion(
  votes: LocalVotes | undefined,
  faded?: Pick<ViewerStanding, 'fadedUp' | 'fadedDown'>
): CriterionOutcome {
  const total = (votes?.up ?? 0) + (votes?.down ?? 0);
  if (!votes || total === 0) return { score: null, samples: 0, detail: 'You have not rated this source.' };
  const up = faded ? faded.fadedUp : votes.up;
  const down = faded ? faded.fadedDown : votes.down;
  const score = (up + 1) / (up + down + 2);
  return {
    score,
    samples: total,
    detail:
      votes.down === 0
        ? `You rated it up ${votes.up} time${votes.up === 1 ? '' : 's'}.`
        : votes.up === 0
          ? `You rated it down ${votes.down} time${votes.down === 1 ? '' : 's'}.`
          : `You rated it up ${votes.up} and down ${votes.down} times.`,
  };
}

/**
 * Finds a provider's aggregate. Provider names are not unique across
 * extensions, so the extension is matched when both sides know it; a name
 * alone matches only when exactly one aggregate carries it.
 */
export function findAggregate(
  providers: CommunityProviderAggregate[],
  provider: string,
  extension?: string
): CommunityProviderAggregate | undefined {
  const byName = providers.filter((entry) => entry.provider === provider);
  if (extension) {
    const exact = byName.find((entry) => entry.extension === extension);
    if (exact) return exact;
  }
  return byName.length === 1 ? byName[0] : undefined;
}
