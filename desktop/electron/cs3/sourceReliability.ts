import type { TorrentResult } from '../../src/types/torrent';
import type { SourceEvidence } from '../sourceCache.ts';

/**
 * How much a source has earned trust on this machine, as an ordering nudge.
 *
 * The release score (`torrent/ranker.ts`) judges a row by its name: resolution,
 * codec, language. It cannot know that this exact release played last week and
 * that its neighbour failed three times. The source cache does, per row
 * (`SourceCache.peek().evidence`), and the provider ranking knows how its
 * provider behaves across titles. This turns both into a bounded number of
 * points on the row's score, with a reason the picker shows.
 *
 * Same shape as `providerRanking.ts`, deliberately: criteria are rows in a
 * table, a criterion that cannot say returns `null` and is left out of the
 * denominator (a row nobody has tried is not ranked below one that failed),
 * and a neutral prior is blended in so one observation cannot dominate.
 *
 * Ordering only. Nothing here removes a source; the walk and the picker still
 * list every row, they just list proven ones higher.
 */

/** A provider's standing from `ProviderRanking.score`: 0..100 and 0..1. */
export interface ProviderStanding {
  score: number;
  confidence: number;
}

export interface ReliabilityInput extends SourceEvidence {
  provider?: ProviderStanding | null;
}

interface Criterion {
  id: string;
  weight: number;
  evaluate(input: ReliabilityInput, now: number): { score: number; weight?: number } | null;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Half-life of "worked recently". */
const WORKED_HALF_LIFE_DAYS = 14;
/** Failures at which a row has no reliability left on this criterion. */
const FAILURE_CEILING = 3;

/** The neutral starting point and how many observations it is worth. */
export const PRIOR = 0.5;
const PRIOR_WEIGHT = 1;
/** Points at full reliability (and minus at none). The ranker's terms run ±10..120. */
export const MAX_POINTS = 50;
const REASON_PREFIX = 'Reliability ';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

export const CRITERIA: readonly Criterion[] = [
  {
    // Played for real (10 s), not merely clicked. Never played says nothing.
    id: 'played',
    weight: 3,
    evaluate: (input) => (input.playedAt ? { score: 1 } : null),
  },
  {
    // Confirmed working, decaying with age: last week's success is worth more.
    id: 'worked-recently',
    weight: 2,
    evaluate: (input, now) => {
      if (!input.validatedAt) return null;
      const days = Math.max(0, now - input.validatedAt) / DAY_MS;
      return { score: Math.pow(0.5, days / WORKED_HALF_LIFE_DAYS) };
    },
  },
  {
    // Failures that were not conclusive. Zero counts only once it has worked.
    id: 'failures',
    weight: 2,
    evaluate: (input) => {
      const failures = input.failures ?? 0;
      if (failures > 0) return { score: clamp01(1 - failures / FAILURE_CEILING) };
      return input.validatedAt || input.playedAt ? { score: 1 } : null;
    },
  },
  {
    // How the provider does across titles, weighted by how much evidence it has.
    id: 'provider',
    weight: 1,
    evaluate: (input) => {
      const standing = input.provider;
      if (!standing || !(standing.confidence > 0)) return null;
      return { score: clamp01(standing.score / 100), weight: clamp01(standing.confidence) };
    },
  },
];

/**
 * 0..1 with the prior blended in; `evidenced` is false when no criterion
 * could say anything, so the caller leaves the row's score alone.
 */
export function sourceReliability(input: ReliabilityInput, now = Date.now()): { score: number; evidenced: boolean } {
  let weighted = PRIOR * PRIOR_WEIGHT;
  let total = PRIOR_WEIGHT;
  let evidenced = false;
  for (const criterion of CRITERIA) {
    const result = criterion.evaluate(input, now);
    if (!result) continue;
    const weight = criterion.weight * (result.weight ?? 1);
    if (weight <= 0) continue;
    evidenced = true;
    weighted += clamp01(result.score) * weight;
    total += weight;
  }
  return { score: weighted / total, evidenced };
}

/** Points for a reliability: 0.5 is none, 1 is `+MAX_POINTS`, 0 is `-MAX_POINTS`. */
export function reliabilityPoints(score: number): number {
  return Math.round((clamp01(score) - PRIOR) * 2 * MAX_POINTS);
}

/**
 * The row with `points` added to its score under one named reason. The points a
 * previous pass added under the same `prefix` are read back from that reason and
 * replaced, so a row that comes back through the cache is not counted twice.
 */
export function adjustScore(source: TorrentResult, prefix: string, points: number, detail: string): TorrentResult {
  const index = (source.scoreReasons ?? []).findIndex((reason) => reason.startsWith(prefix));
  const before = index < 0 ? 0 : Number(/\(([+-]\d+)\)\s*$/.exec(source.scoreReasons[index])?.[1] ?? 0);
  if (points === before && (points !== 0 || index < 0)) return source;
  const reasons = [...(source.scoreReasons ?? [])];
  if (index >= 0) reasons.splice(index, 1);
  if (points !== 0) reasons.push(`${prefix}${detail} (${points > 0 ? '+' : ''}${points})`);
  return { ...source, score: (source.score ?? 0) - before + points, scoreReasons: reasons };
}

/**
 * Returns the rows with their reliability added to `score` (and named in
 * `scoreReasons`). Copies only the rows it changes; idempotent, so a row that
 * comes back through the cache with last time's points is not counted twice.
 */
export function applyReliability(
  sources: TorrentResult[],
  inputOf: (source: TorrentResult) => ReliabilityInput | undefined,
  now = Date.now()
): TorrentResult[] {
  return sources.map((source) => {
    const input = inputOf(source);
    const { score, evidenced } = input ? sourceReliability(input, now) : { score: PRIOR, evidenced: false };
    const points = evidenced ? reliabilityPoints(score) : 0;
    return adjustScore(source, REASON_PREFIX, points, `${Math.round(score * 100)}%`);
  });
}
