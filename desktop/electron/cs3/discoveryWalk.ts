import type { SearchExpansion } from '../../src/types/api.ts';
import type { ProviderAttempt } from './providerAttempts.ts';

/**
 * How the widened provider search walks the installed providers (PRD Part C,
 * Phase 2): ranked, in small batches, inside elapsed time and provider budgets.
 *
 * Asking every provider at once was the old behaviour. On a machine with 506
 * providers (search-stage p50 9.0 s, p90 32.8 s) that is minutes of fan-out for
 * a title the second provider already had, and it competes with the playback
 * the search exists to serve. Ranking decides the order, never eligibility:
 * every provider stays reachable, either further down the walk or through an
 * exhaustive search (`SourceQuery.exhaustive`, the player's "Keep looking").
 *
 * Pure: the clock, the batch runner and the stop test are injected.
 */

/** A fast empty response must not turn the time budget into an exhaustive sweep.
 * Smaller libraries and lower concurrency settings start more conservatively.
 * These are selection limits, independent of the number of worker lanes. */
export function discoveryBudget(total: number, concurrency: number) {
  const initial = Math.min(total, 10, Math.max(3, concurrency + 2), Math.max(3, Math.ceil(Math.sqrt(total))));
  return { initial, maximum: Math.min(total, initial * 8) };
}

export function nextBatchSize(initial: number, asked: number): number {
  return Math.max(initial, Math.min(asked, initial * 4));
}

export function providerCoverage(eligible: string[], answers: ReadonlyMap<string, Pick<ProviderAttempt, 'outcome'>>) {
  let checked = 0;
  let retryable = 0;
  for (const name of eligible) {
    const answer = answers.get(name);
    if (!answer) continue;
    checked++;
    if (answer.outcome === 'error' || answer.outcome === 'no-sources') retryable++;
  }
  return { checked, total: eligible.length, remaining: eligible.length - checked, retryable };
}

/** Recompute eligibility on every press. A cursor into yesterday's ranking would
 * miss newly installed providers and repeat providers whose scores changed. */
export function planSourceDiscovery(input: {
  ranked: string[];
  played: string[];
  routes: ReadonlyMap<string, string>;
  answers: ReadonlyMap<string, ProviderAttempt>;
  /**
   * The provider the viewer opened this title from (a search row, a bookmark,
   * a revisit). It is asked before anything history or cache would prefer;
   * once it has answered without a source the walk moves on to the rest.
   */
  selected?: string;
  continuation?: 'auto' | SearchExpansion;
  exhaustive?: boolean;
  refresh?: boolean;
  concurrency: number;
}) {
  const { answers, continuation, routes } = input;
  const ranked = input.ranked.filter((name) => {
    const answer = answers.get(name);
    if (continuation === 'retry') return answer?.outcome === 'error' || answer?.outcome === 'no-sources';
    if (continuation) return !answer;
    return input.refresh || !answer || answer.outcome === 'sources';
  });
  const { initial, maximum } = discoveryBudget(ranked.length, input.concurrency);
  const preferred = [...input.played, ...ranked.filter((name) => answers.get(name)?.outcome === 'sources'), ...routes.keys()];
  const automatic = continuation ? continuation === 'auto' : !input.exhaustive;
  const limit = typeof continuation === 'number' ? continuation : automatic ? maximum : ranked.length;
  // A saved address can be refreshed directly. Give it a chance before a
  // single catalogue RPC, including in an explicit exhaustive search.
  // In the routes' own order, not the ranking's: the opened page first, then
  // its merged copies, then the other rows the search screen showed it from.
  // That order is evidence about this work; the ranking (now shuffled by
  // default) is not.
  const asked = new Set(ranked);
  const known = [...routes.keys()].filter((name) => asked.has(name));
  const firstBatch = known.length ? Math.min(known.length, initial) : initial;
  const selected = input.selected && ranked.includes(input.selected) ? [input.selected] : [];
  const batches = planDiscoveryWalk({
    ranked, preferred: [...selected, ...input.played.filter((name) => routes.has(name)), ...known, ...preferred],
    firstBatch: Math.max(firstBatch, selected.length),
    batchSize: known.length ? initial : undefined,
  });
  return { batches, automatic, limit };
}

export interface WalkPlanInput {
  /** Every provider that may be asked, best first (`applySearchOrder`). */
  ranked: string[];
  /** Providers with history for this work (a source of theirs played); asked first. */
  preferred: string[];
  /** Size of the first batch, which holds the preferred providers. */
  firstBatch: number;
  /** Fixed size for callers without progressive expansion. */
  batchSize?: number;
}

/** The batches, in order. Every ranked provider appears exactly once. */
export function planDiscoveryWalk(input: WalkPlanInput): string[][] {
  const ranked = [...new Set(input.ranked)];
  const known = new Set(ranked);
  const preferred = [...new Set(input.preferred)].filter((name) => known.has(name));
  const first = preferred.slice(0, Math.max(1, input.firstBatch));
  const taken = new Set(first);
  for (const name of ranked) {
    if (first.length >= Math.max(1, input.firstBatch)) break;
    if (!taken.has(name)) {
      first.push(name);
      taken.add(name);
    }
  }
  // Preferred providers that did not fit lead what follows, then the ranking.
  const preferredSet = new Set(preferred);
  const rest = [
    ...preferred.filter((name) => !taken.has(name)),
    ...ranked.filter((name) => !taken.has(name) && !preferredSet.has(name)),
  ];
  const batches = first.length > 0 ? [first] : [];
  for (let i = 0; i < rest.length; ) {
    const size = Math.max(1, input.batchSize ?? nextBatchSize(first.length, first.length + i));
    batches.push(rest.slice(i, i + size));
    i += size;
  }
  return batches;
}

/**
 * An exhaustive search's batches: everyone, but the providers a source of this
 * work played from go first, on their own. One batch of everyone is re-sorted
 * by ranking (`searchEach`), which put the provider a resume needs anywhere
 * among 170, answering up to a minute in (logs, 2026-12-09).
 */
export function planExhaustiveWalk(ranked: string[], preferred: string[]): string[][] {
  const all = [...new Set(ranked)];
  const known = new Set(all);
  const first = [...new Set(preferred)].filter((name) => known.has(name));
  if (first.length === 0) return [all];
  const asked = new Set(first);
  const rest = all.filter((name) => !asked.has(name));
  return rest.length > 0 ? [first, rest] : [first];
}

export type WalkStop = 'finished' | 'verified' | 'budget' | 'cancelled';

export interface WalkOutcome {
  stoppedBy: WalkStop;
  /** Providers asked, in order. */
  asked: string[];
  /** Providers never asked because the walk stopped first. */
  remaining: string[];
}

export async function walkDiscovery(options: {
  batches: string[][];
  runBatch: (names: string[]) => Promise<void>;
  /** True once a source from a verified hit has been found. */
  verifiedFound: () => boolean;
  budgetMs: number;
  maximum?: number;
  now: () => number;
  signal?: AbortSignal;
}): Promise<WalkOutcome> {
  const started = options.now();
  const asked: string[] = [];
  const remainingFrom = (index: number) => options.batches.slice(index).flat();
  for (let index = 0; index < options.batches.length; index += 1) {
    if (options.signal?.aborted) return { stoppedBy: 'cancelled', asked, remaining: remainingFrom(index) };
    // Checked before a batch, never during one: a batch that started is
    // allowed to answer, so the budget cannot discard replies already paid for.
    if (index > 0 && options.verifiedFound()) {
      return { stoppedBy: 'verified', asked, remaining: remainingFrom(index) };
    }
    const available = (options.maximum ?? Infinity) - asked.length;
    if (available <= 0 || (index > 0 && options.now() - started >= options.budgetMs)) {
      return { stoppedBy: 'budget', asked, remaining: remainingFrom(index) };
    }
    const batch = options.batches[index].slice(0, available);
    await options.runBatch(batch);
    asked.push(...batch);
    if (batch.length < options.batches[index].length) {
      return {
        stoppedBy: options.signal?.aborted ? 'cancelled' : 'budget',
        asked,
        remaining: remainingFrom(index).slice(batch.length),
      };
    }
  }
  if (options.signal?.aborted) return { stoppedBy: 'cancelled', asked, remaining: [] };
  return { stoppedBy: 'finished', asked, remaining: [] };
}
