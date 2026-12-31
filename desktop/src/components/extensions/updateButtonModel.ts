/**
 * What the update button on the Extensions screen says, and what a press does.
 *
 * Updating has one place on the screen: this button. It once had a banner above
 * the table and a status row under the Updates filter, and both pushed the list
 * down whenever something was found or running (2026-12-23). Pure, so every
 * state is tested (`updateButtonModel.test.mts`); drawn by `UpdateButton.tsx`.
 */
import { batchLeft, type ExtensionJobBatch } from '../../../electron/cs3/extensionJobs.ts';

export interface UpdateFacts {
  /** When updates were last looked for; 0 for never. */
  checkedAt: number;
  checking: boolean;
  /** Why the check just asked for could not be made. */
  checkError: string | null;
  /** Repositories the last check asked, and those that did not answer. */
  reach: { repositories: number; unread: number } | undefined;
  /** Updates ready for what is switched on. */
  ready: number;
  /** The latest run of updates in the queue, finished or not. */
  batch: ExtensionJobBatch | undefined;
  /** Updates that failed and still wait for a Retry. */
  failed: number;
  /** How many the run that has just ended updated, for the moment it is worth saying. */
  justUpdated: number;
}

export type UpdateButtonState =
  | 'updating'
  | 'checking'
  | 'ready'
  | 'failed'
  | 'check-failed'
  | 'updated'
  | 'unchecked'
  | 'current';

export interface UpdateButtonView {
  state: UpdateButtonState;
  label: string;
  /** Said by the tooltip, with what a press does. */
  title: string;
  press: 'check' | 'update' | 'open' | 'nothing';
  /** 0–100 while updating. */
  percent?: number;
  /** Part of the check got no answer: what is said may not be all. */
  incomplete?: boolean;
}

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`;
const number = (count: number) => count.toLocaleString('en-US');

/** Which one of `total` is being worked on: "3 of 12". Stopped ones no longer count. */
export function batchPosition(batch: ExtensionJobBatch): { at: number; total: number; percent: number } {
  const total = batch.total - batch.cancelled;
  const ended = batch.done + batch.failed + (batch.skipped ?? 0);
  return {
    at: Math.min(total, ended + 1),
    total,
    percent: total === 0 ? 0 : Math.round((ended / total) * 100),
  };
}

export const isRunning = (batch: ExtensionJobBatch | undefined): batch is ExtensionJobBatch =>
  batch !== undefined && batchLeft(batch) > 0;

export function describeUpdateButton(facts: UpdateFacts): UpdateButtonView {
  if (isRunning(facts.batch)) {
    const { at, total, percent } = batchPosition(facts.batch);
    const failed = facts.batch.failed > 0 ? ` ${facts.batch.failed} failed so far.` : '';
    return {
      state: 'updating',
      label: total === 1 ? 'Updating…' : `Updating ${number(at)} of ${number(total)}`,
      title: `${plural(batchLeft(facts.batch), 'extension')} to go.${failed} Press to see each one.`,
      press: 'open',
      percent,
    };
  }
  if (facts.checking) {
    return { state: 'checking', label: 'Checking…', title: 'Asking every repository for newer versions.', press: 'nothing' };
  }
  if (facts.ready > 0) {
    return {
      state: 'ready',
      label: facts.failed > 0 ? `Update ${number(facts.ready)} · ${facts.failed} failed` : `Update ${number(facts.ready)}`,
      title: `Update ${plural(facts.ready, 'extension')}.`,
      press: 'update',
    };
  }
  if (facts.failed > 0) {
    return {
      state: 'failed',
      label: `${facts.failed} failed`,
      title: `${plural(facts.failed, 'extension')} couldn’t be updated. Press to see why.`,
      press: 'open',
    };
  }
  const { repositories = 0, unread = 0 } = facts.reach ?? {};
  const unanswered = facts.checkedAt > 0 && unread > 0 && unread >= repositories;
  if (facts.checkError || unanswered) {
    const why = facts.checkError ?? 'No repository answered. Is this computer online?';
    return { state: 'check-failed', label: 'Couldn’t check', title: `${why} Press to try again.`, press: 'check' };
  }
  if (facts.justUpdated > 0) {
    return {
      state: 'updated',
      label: `Updated ${number(facts.justUpdated)}`,
      title: `${plural(facts.justUpdated, 'extension')} updated. Press to see them.`,
      press: 'open',
    };
  }
  if (facts.checkedAt === 0) {
    return { state: 'unchecked', label: 'Check for updates', title: 'Not checked yet.', press: 'check' };
  }
  const missed = unread > 0 ? `, but ${unread === 1 ? 'one repository' : `${unread} repositories`} did not answer` : '';
  return {
    state: 'current',
    label: 'Up to date',
    title: `${describeLastCheck(facts.checkedAt)}${missed}. Press to check again.`,
    press: 'check',
    ...(missed ? { incomplete: true } : {}),
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** "today at 10:42", "yesterday at 21:05", "3 Oct": a bare time says nothing about the day. */
export function describeWhen(at: number, now = Date.now()): string {
  const time = new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (sameDay(at, now)) return `today at ${time}`;
  if (sameDay(at, now - DAY_MS)) return `yesterday at ${time}`;
  return new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' });
}

export const describeLastCheck = (at: number | undefined, now = Date.now()): string =>
  at ? `Checked ${describeWhen(at, now)}` : 'Not checked yet';
