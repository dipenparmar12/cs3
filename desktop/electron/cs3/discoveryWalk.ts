import type { SearchExpansion } from '../../src/types/api.ts';
import type { ProviderAttempt } from './providerAttempts.ts';

/**
 * How the widened provider search walks the installed providers (PRD Part C,
 * Phase 2): ranked, one queue, inside elapsed time and provider budgets.
 *
 * Asking every provider at once was the old behaviour. On a machine with 506
 * providers (search-stage p50 9.0 s, p90 32.8 s) that is minutes of fan-out for
 * a title the second provider already had, and it competes with the playback
 * the search exists to serve. Ranking decides the order, never eligibility:
 * every provider stays reachable, either further down the walk or through an
 * exhaustive search (`SourceQuery.exhaustive`, the player's "Keep looking").
 *
 * Pure: the clock, the request and the stop test are injected.
 */

/** A fast empty response must not turn the time budget into an exhaustive sweep.
 * Smaller libraries and lower concurrency settings start more conservatively.
 * These are selection limits, independent of the number of worker lanes. */
export function discoveryBudget(total: number, concurrency: number) {
  const initial = Math.min(total, 10, Math.max(3, concurrency + 2), Math.max(3, Math.ceil(Math.sqrt(total))));
  return { initial, maximum: Math.min(total, initial * 8) };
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
  continuation?: 'auto' | 'more' | SearchExpansion;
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
  const { maximum } = discoveryBudget(ranked.length, input.concurrency);
  const automatic = continuation ? continuation === 'auto' : !input.exhaustive;
  const limit = typeof continuation === 'number' ? continuation : automatic ? maximum : ranked.length;
  // Known addresses keep the routes' own order, not the ranking's: the opened
  // page first, then its merged copies, then the other rows the search screen
  // showed it from. That order is evidence about this work; the ranking (dealt
  // afresh each time by default) is not. Three others go along with the first
  // three, because sites that show a title often share its dead links.
  const eligible = new Set(ranked);
  const opened = input.selected && eligible.has(input.selected) ? [input.selected] : [];
  const rest = (names: string[]) => [...new Set(names)].filter((name) => eligible.has(name) && !opened.includes(name));
  const known = rest([...input.played.filter((name) => routes.has(name)), ...routes.keys()]);
  const others = rest([
    ...input.played,
    ...ranked.filter((name) => answers.get(name)?.outcome === 'sources'),
    ...ranked,
  ]).filter((name) => !routes.has(name));
  const group = [...opened, ...known.slice(0, FROM_EACH), ...others.slice(0, FROM_EACH)];
  return {
    names: [...group, ...known.slice(FROM_EACH), ...others.slice(FROM_EACH)],
    /** Asked first and together, whatever one of them finds. */
    first: group.length,
    automatic,
    limit,
  };
}

/** The first to be asked: so many that showed the title, and so many others. */
const FROM_EACH = 3;

/** `enough` and `playing` are pauses: the search goes on when somebody asks. */
export type WalkStop = 'finished' | 'verified' | 'budget' | 'cancelled' | 'enough' | 'playing';

export interface WalkOutcome {
  stoppedBy: WalkStop;
  /** Providers asked, in order. */
  asked: string[];
  /** Providers never asked because the walk stopped first. */
  remaining: string[];
}

/**
 * Asks the providers in order, `lanes` at a time. A place that comes free goes
 * to the next one at once, so one slow site holds up nobody. (Groups waited for
 * their slowest: one search stood still for 40 s on two sites with 93 waiting,
 * 2026-12-22.)
 */
export function walkDiscovery(options: {
  names: string[];
  /** The first so many are asked whatever has been found by then. */
  first: number;
  lanes: number;
  ask: (name: string) => Promise<void>;
  /** True, or the reason, once nobody else needs to be asked. */
  enough: () => boolean | WalkStop;
  /** Told once, when nobody new is asked any more and some are still answering. */
  onStop?: (stoppedBy: WalkStop, answering: number) => void;
  budgetMs: number;
  maximum?: number;
  now: () => number;
  signal?: AbortSignal;
}): Promise<WalkOutcome> {
  const { names, first, now, signal } = options;
  const started = now();
  const asked: string[] = [];
  let running = 0;
  const stop = (): WalkStop | undefined => {
    if (signal?.aborted) return 'cancelled';
    if (asked.length === names.length) return 'finished';
    if (asked.length >= (options.maximum ?? Infinity)) return 'budget';
    if (asked.length < first) return undefined;
    // Checked before a request, never during one: what was asked may answer.
    const enough = options.enough();
    return enough === true ? 'verified' : enough || (now() - started >= options.budgetMs ? 'budget' : undefined);
  };
  let stopped: WalkStop | undefined;
  return new Promise((resolve, reject) => {
    const next = () => {
      // Enough stays enough: a link that fails while the last ones answer does
      // not start it again. The other limits may be lifted meanwhile (Play).
      const stoppedBy = signal?.aborted ? 'cancelled' : stopped === 'enough' ? stopped : stop();
      if (stoppedBy) {
        if (stoppedBy !== stopped && running > 0) options.onStop?.(stoppedBy, running);
        stopped = stoppedBy;
        if (running > 0) return;
        resolve({ stoppedBy, asked, remaining: names.slice(asked.length) });
        return;
      }
      if (running >= options.lanes) return;
      const name = names[asked.length];
      asked.push(name);
      running++;
      options.ask(name).then(() => {
        running--;
        next();
      }).catch(reject);
      next();
    };
    next();
  });
}
