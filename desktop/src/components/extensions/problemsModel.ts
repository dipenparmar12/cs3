/**
 * The Problems filter: what could not be installed or updated, what its maker
 * marks as not working, and what is installed and cannot run on a computer.
 * Each once, with its reason in plain words and what can be done about it.
 *
 * Measured after installing everything on 2026-12-25: 43 stood as "Not
 * installed", of which 24 were marked by their makers, 12 were video platforms
 * that start switched off and 7 had failed. None of them could be told apart.
 * Pure, tested (`problemsModel.test.mts`).
 */
import type { SitePlugin } from '../../types/plugin.ts';
import { extensionFacts, type ExtensionLine, type LineProblem } from './drilldownModel.ts';
import { plainJobFailure } from './jobFailure.ts';

export type ProblemKind = LineProblem['kind'];

export const PROBLEM_KINDS: ReadonlyArray<{ id: ProblemKind; label: string; note: string }> = [
  { id: 'install', label: 'Couldn’t install', note: 'Installing everything asks again for those a site refused or that were offline. A missing file waits for its maker to publish a new one.' },
  { id: 'update', label: 'Couldn’t update', note: 'The version you have stays and goes on working.' },
  { id: 'marked', label: 'Marked by their makers', note: 'Their own makers say these do not work just now. They become ordinary extensions again when that changes.' },
  { id: 'broken', label: 'Don’t run here', note: 'Installed, and made for something only a phone has. An update may change that.' },
];

const ON_A_COMPUTER = 'It needs a part of Android that a computer does not have.';

/** Why, in words a viewer can use. What was reported stays in the row's tooltip. */
export function describeProblem(problem: LineProblem): string {
  if (problem.kind === 'marked') return 'Its maker marks it as not working just now.';
  if (problem.kind === 'broken') {
    return /NoClassDefFound|NoSuchMethod|NoSuchField|Unsatisfied|AbstractMethod/i.test(problem.message ?? '')
      ? ON_A_COMPUTER
      : plainJobFailure(problem.message);
  }
  return plainJobFailure(problem.message);
}

export const problemsOf = (lines: readonly ExtensionLine[], kind: ProblemKind): ExtensionLine[] =>
  lines.filter((line) => line.problem?.kind === kind);

export interface ProblemActions {
  /** By the repository each is listed in, as an install asks for them. */
  install: Map<string, SitePlugin[]>;
  installCount: number;
  update: string[];
  /** Not installed: left out of installs from here on. */
  exclude: string[];
  /** Installed: switched off, which excludes them too. */
  turnOff: string[];
}

/** What the buttons over a selection would do. One that does not run here cannot be tried again: nothing about it changed. */
export function planProblems(lines: readonly ExtensionLine[]): ProblemActions {
  const plan: ProblemActions = { install: new Map(), installCount: 0, update: [], exclude: [], turnOff: [] };
  for (const line of lines) {
    const { internalName } = extensionFacts(line);
    if (line.entry) {
      plan.turnOff.push(internalName);
      if (line.problem?.kind === 'update') plan.update.push(internalName);
      continue;
    }
    plan.exclude.push(internalName);
    const url = line.row.fetchUrl || line.row.url;
    plan.install.set(url, [...(plan.install.get(url) ?? []), line.plugin!]);
    plan.installCount++;
  }
  return plan;
}
