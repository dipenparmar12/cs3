/**
 * What Search's "Fix sources" window lists, counts and says.
 * Pure, tested (`fixSourcesModel.test.mts`); the run itself is the main
 * process's (`electron/cs3/sourceFixes.ts`).
 */
import type { SourceFixState } from '../../../electron/cs3/sourceFixes.ts';
import { matchesQuery } from '../extensions/bulkSelection.ts';

export interface SourcePlan {
  provider: string;
  steps: ReadonlyArray<{ kind: string; target: string; label: string; costly?: boolean }>;
  blocked?: string;
  extension?: { internalName: string; name: string; repositoryUrl?: string };
  excluded?: boolean;
}

/** `off`: a switch, instant. `missing`: a download. `stuck`: nothing here can help. `excluded`: the viewer's own no. */
export type SourceKind = 'off' | 'missing' | 'stuck' | 'excluded';

export const SOURCE_KINDS: ReadonlyArray<{ id: SourceKind; label: string; note: string }> = [
  { id: 'off', label: 'Turned off', note: 'Installed already. Turning them on is instant.' },
  { id: 'missing', label: 'Not installed', note: 'These are downloaded, in the background.' },
  { id: 'stuck', label: 'Can’t be fixed here', note: 'Each says why. Exclude them to stop being told.' },
  { id: 'excluded', label: 'Excluded by you', note: 'Left out of searches, and not counted in the warning.' },
];

export function kindOf(plan: SourcePlan): SourceKind {
  if (plan.excluded) return 'excluded';
  if (plan.blocked || plan.steps.length === 0) return 'stuck';
  return plan.steps.some((step) => step.costly) ? 'missing' : 'off';
}

/** The reasons are shared with a saved title's page, whose advice to look for the title again makes no sense beside a list of sources. */
export const withoutTitleAdvice = (reason: string): string => reason.replace(/\s*Search (?:for the title )?again[^.]*\.$/, '');

export const whyStuck = (plan: SourcePlan): string => (plan.blocked ? withoutTitleAdvice(plan.blocked) : 'It is turned on, but did not answer.');

export const canFix = (plan: SourcePlan): boolean => !plan.blocked && plan.steps.length > 0;

/** Opened from a page whose sources are all the viewer's own exclusions: then they are what the window is for. */
const onlyExcluded = (plans: readonly SourcePlan[]): boolean => plans.every((plan) => plan.excluded);

export function findPlans(plans: readonly SourcePlan[], query: string, kind: SourceKind | 'all'): SourcePlan[] {
  const wanted = query.trim().toLowerCase();
  const showExcluded = wanted !== '' || onlyExcluded(plans);
  return plans.filter(
    (plan) => (kind === 'all' ? kindOf(plan) !== 'excluded' || showExcluded : kindOf(plan) === kind) && matchesQuery(wanted, plan.provider, plan.extension?.name)
  );
}

/** Ticked to begin with: all that can be fixed, so that one press fixes it. The button says how many are downloads. */
export const firstPicks = (plans: readonly SourcePlan[]): Set<string> =>
  new Set(plans.filter((plan) => canFix(plan) && (!plan.excluded || onlyExcluded(plans))).map((plan) => plan.provider));

export interface PickSummary {
  /** Of the ticked ones, those something can be done for. */
  fix: string[];
  downloads: number;
  /** Ticked ones the viewer has not excluded yet. */
  exclude: string[];
  label: string;
}

export function summarisePicks(plans: readonly SourcePlan[], picked: ReadonlySet<string>): PickSummary {
  const chosen = plans.filter((plan) => picked.has(plan.provider));
  const fix = chosen.filter(canFix);
  const downloads = fix.filter((plan) => plan.steps.some((step) => step.costly)).length;
  const switches = fix.length - downloads;
  return {
    fix: fix.map((plan) => plan.provider),
    downloads,
    exclude: chosen.filter((plan) => !plan.excluded).map((plan) => plan.provider),
    label: downloads === 0 ? `Turn on ${switches}` : switches === 0 ? `Install ${downloads}` : `Turn on ${switches}, install ${downloads}`,
  };
}

const sources = (count: number) => `${count} source${count === 1 ? '' : 's'}`;

/** The one line on the small window. */
export function describeRun(state: SourceFixState): string {
  if (state.running) return `Fixing ${sources(state.asked.length)}, ${state.fixed.length + state.failed.length} done`;
  const parts = [
    state.fixed.length > 0 ? `${sources(state.fixed.length)} work${state.fixed.length === 1 ? 's' : ''} again` : '',
    state.failed.length > 0 ? `${state.failed.length} couldn’t be fixed` : '',
    state.stopped.length > 0 ? `${state.stopped.length} not started` : '',
  ].filter(Boolean);
  return parts.join(', ');
}

/** What Search's warning says about the sources this search could not ask, given what has happened since. */
export type WarningView =
  | { state: 'none' }
  | { state: 'missing'; names: string[] }
  | { state: 'fixing'; done: number; total: number }
  | { state: 'fixed'; count: number; left: string[] };

export function describeWarning(missing: readonly string[], run: SourceFixState | null, excluded: ReadonlySet<string>): WarningView {
  const names = missing.filter((name) => !excluded.has(name));
  if (names.length === 0) return { state: 'none' };
  const fixed = names.filter((name) => run?.fixed.includes(name));
  if (run?.running && names.some((name) => run.asked.includes(name))) {
    return { state: 'fixing', done: run.fixed.length + run.failed.length, total: run.asked.length };
  }
  if (fixed.length > 0) return { state: 'fixed', count: fixed.length, left: names.filter((name) => !fixed.includes(name)) };
  return { state: 'missing', names };
}
