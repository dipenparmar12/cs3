/**
 * What "Install everything" says: its button, its sums and what it leaves out.
 * Pure, so every state is tested (`everythingModel.test.mts`); the plan behind
 * the numbers is the main process's (`electron/cs3/everythingPlan.ts`).
 */
import { isPicked, type EverythingOptions, type EverythingPreview } from '../../../electron/cs3/everythingPlan.ts';
import { batchLeft, type ExtensionJobBatch } from '../../../electron/cs3/extensionJobs.ts';
import { formatBytes } from '../../utils/format.ts';
import { batchPosition, isRunning } from './updateButtonModel.ts';

const number = (count: number) => count.toLocaleString('en-US');
export const countOf = (count: number, noun: string, many = `${noun}s`) => `${number(count)} ${count === 1 ? noun : many}`;

// --- the button --------------------------------------------------------------

export interface EverythingFacts {
  /** The latest run in the queue, finished or not. */
  batch: ExtensionJobBatch | undefined;
  /** Failures of the run that still wait for a Retry. */
  failed: number;
  /** A run was stopped, or cut short by closing the app. */
  unfinished: boolean;
  /** How many the run that has just ended installed, for the moment it is worth saying. */
  justInstalled: number;
}

export interface EverythingButtonView {
  state: 'idle' | 'installing' | 'unfinished' | 'failed' | 'installed';
  label: string;
  title: string;
  percent?: number;
}

export function describeEverythingButton(facts: EverythingFacts): EverythingButtonView {
  if (isRunning(facts.batch)) {
    const { at, total, percent } = batchPosition(facts.batch);
    const failed = facts.batch.failed > 0 ? ` ${number(facts.batch.failed)} failed so far.` : '';
    return {
      state: 'installing',
      label: total === 1 ? 'Installing…' : `Installing ${number(at)} of ${number(total)}`,
      title: `${countOf(batchLeft(facts.batch), 'extension')} to go.${failed} Press to see it, or to stop it.`,
      percent,
    };
  }
  if (facts.unfinished) {
    return { state: 'unfinished', label: 'Continue installing', title: 'Installing everything was not finished. Press to go on with it.' };
  }
  // Never "3 failed": the update button beside this one says that about updates.
  if (facts.failed > 0) {
    return {
      state: 'failed',
      label: `${number(facts.failed)} couldn’t install`,
      title: `${countOf(facts.failed, 'extension')} couldn’t be installed. Press to see why.`,
    };
  }
  if (facts.justInstalled > 0) {
    return { state: 'installed', label: `Installed ${number(facts.justInstalled)}`, title: `${countOf(facts.justInstalled, 'extension')} installed.` };
  }
  return {
    state: 'idle',
    label: 'Install everything',
    title: 'Install every extension that is available. It shows how many, and what it skips, before it starts.',
  };
}

// --- the offer ---------------------------------------------------------------

export interface EverythingSum {
  install: number;
  bytes: number;
  unsized: number;
  /** Of those, how many arrive switched off for their language. */
  off: number;
  adult: number;
  /** Installed already, and switched on again. */
  switchOn: number;
}

/** What these choices come to. */
export function sumEverything(offer: EverythingPreview, options: EverythingOptions): EverythingSum {
  const sum: EverythingSum = { install: 0, bytes: 0, unsized: 0, off: 0, adult: 0, switchOn: 0 };
  for (const slice of offer.slices) {
    if (!isPicked(slice, options)) continue;
    sum.install += slice.count;
    sum.bytes += slice.bytes;
    sum.unsized += slice.unsized;
    sum.adult += slice.adult;
    if (slice.off && !options.includeOtherLanguages) sum.off += slice.count;
  }
  for (const group of offer.switchedOff) if (isPicked(group, options)) sum.switchOn += group.count;
  if (options.includeOtherLanguages) sum.switchOn += offer.languageOff;
  return sum;
}

/** What one more tick adds to these choices: extensions to install, and to switch on. */
export function addedBy(offer: EverythingPreview, options: EverythingOptions, tick: keyof EverythingOptions): { install: number; switchOn: number } {
  const without = sumEverything(offer, { ...options, [tick]: false });
  const withIt = sumEverything(offer, { ...options, [tick]: true });
  return { install: withIt.install - without.install, switchOn: withIt.switchOn - without.switchOn };
}

/** Extensions the third tick would have on: those that arrive, and those that are here and off. */
export function otherLanguages(offer: EverythingPreview, options: EverythingOptions): number {
  return sumEverything(offer, { ...options, includeOtherLanguages: false }).off + offer.languageOff;
}

/** "19 to install, 4 to switch on" */
export function describeAdded({ install, switchOn }: { install: number; switchOn: number }): string {
  return [install > 0 ? `${number(install)} to install` : '', switchOn > 0 ? `${number(switchOn)} to switch on` : ''].filter(Boolean).join(', ');
}

/** The size to download, only ever as good as what the repositories say. */
export function describeDownload({ install, bytes, unsized }: EverythingSum): string | null {
  if (install === 0) return null;
  if (bytes === 0) return 'The repositories do not say how big the download is.';
  if (unsized === 0) return `About ${formatBytes(bytes)} to download.`;
  return `At least ${formatBytes(bytes)} to download. ${countOf(unsized, 'extension')} ${unsized === 1 ? 'does' : 'do'} not say how big ${unsized === 1 ? 'it is' : 'they are'}.`;
}

/** What is left alone whatever is ticked, and why. */
export function describeLeftOut(offer: EverythingPreview): string[] {
  return [
    offer.alreadyInstalled > 0 ? `${number(offer.alreadyInstalled)} already installed` : '',
    offer.notWorking > 0 ? `${number(offer.notWorking)} marked as not working by ${offer.notWorking === 1 ? 'its maker' : 'their makers'}` : '',
    offer.failedBefore > 0
      ? `${number(offer.failedBefore)} that couldn’t be installed before and ${offer.failedBefore === 1 ? 'has' : 'have'} no new file (they are under Problems)`
      : '',
    offer.adultHidden > 0 ? `${number(offer.adultHidden)} adult, because adult content is off` : '',
  ].filter(Boolean);
}
