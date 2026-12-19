import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_VOTES_PER_PROVIDER,
  TIER_THRESHOLD,
  VOTE_HALF_LIFE_DAYS,
  orderByViewerTier,
  standingOf,
  tierOf,
  voteWeight,
  type VoteEntry,
} from './viewerStanding.ts';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-12-19T12:00:00Z');
const down = (daysAgo = 0): VoteEntry => ({ vote: 'down', at: now - daysAgo * DAY });
const up = (daysAgo = 0): VoteEntry => ({ vote: 'up', at: now - daysAgo * DAY });

test('nothing rated is neutral, with nothing to fade', () => {
  const standing = standingOf('P', [], now);
  assert.equal(standing.tier, null);
  assert.equal(standing.points, 0);
  assert.equal(standing.up + standing.down, 0);
  assert.equal(standing.lapsesAt, undefined);
  assert.equal(standing.lastVoteAt, undefined);
});

test('one thumbs-down is a warning, not a demotion', () => {
  const standing = standingOf('P', [down()], now);
  assert.equal(standing.tier, null);
  assert.equal(standing.points, 1);
});

test('two thumbs-down on two titles lower a provider; a thumbs-up cancels one', () => {
  assert.equal(standingOf('P', [down(), down()], now).tier, 'penalised');
  assert.equal(standingOf('P', [down(), down(), up()], now).tier, null);
  assert.equal(standingOf('P', [up(), up()], now).tier, 'liked');
  assert.equal(standingOf('P', [up(), up(), down()], now).tier, null);
});

test('thumbs fade: half after the half-life, so an old verdict lapses', () => {
  assert.equal(voteWeight(now, now), 1);
  assert.ok(Math.abs(voteWeight(now - VOTE_HALF_LIFE_DAYS * DAY, now) - 0.5) < 1e-9);
  // A vote from the future (clock moved) counts in full, never more.
  assert.equal(voteWeight(now + DAY, now), 1);
  // Two downs 40 days ago: 2 × 0.5^(40/90) ≈ 1.47, below the threshold.
  assert.equal(standingOf('P', [down(40), down(40)], now).tier, null);
  // Three are still a penalty after 80 days (≈ 1.62).
  assert.equal(standingOf('P', [down(80), down(80), down(80)], now).tier, 'penalised');
});

test('lapsesAt is when the faded net score crosses the threshold', () => {
  const standing = standingOf('P', [down(), down(), down()], now);
  assert.ok(standing.lapsesAt! > now);
  const later = standingOf('P', [down(), down(), down()], standing.lapsesAt! - 60_000);
  const after = standingOf('P', [down(), down(), down()], standing.lapsesAt! + 60_000);
  assert.equal(later.tier, 'penalised');
  assert.equal(after.tier, null);
  // Three votes at weight 1: log2(3 / 1.5) = one half-life.
  assert.equal(Math.round((standing.lapsesAt! - now) / DAY), VOTE_HALF_LIFE_DAYS);
});

test('the threshold sits between one and two thumbs', () => {
  assert.ok(TIER_THRESHOLD > 1 && TIER_THRESHOLD <= 2);
  assert.equal(tierOf(TIER_THRESHOLD), 'penalised');
  assert.equal(tierOf(-TIER_THRESHOLD), 'liked');
  assert.equal(tierOf(0), null);
  assert.ok(MAX_VOTES_PER_PROVIDER >= 10);
});

test('orderByViewerTier moves rated providers and keeps the neutral middle exactly', () => {
  const standings: Record<string, { tier: 'liked' | 'penalised' | null; points: number }> = {
    Loved: { tier: 'liked', points: -3 },
    Liked: { tier: 'liked', points: -1.6 },
    Bad: { tier: 'penalised', points: 1.6 },
    Worst: { tier: 'penalised', points: 4 },
  };
  const order = orderByViewerTier(['Worst', 'C', 'Liked', 'A', 'Bad', 'Loved', 'B'], (n) => standings[n]);
  assert.deepEqual(order, ['Loved', 'Liked', 'C', 'A', 'B', 'Bad', 'Worst']);
  assert.deepEqual(orderByViewerTier([], () => undefined), []);
  assert.deepEqual(orderByViewerTier(['x', 'y'], () => undefined), ['x', 'y']);
});
