import type { BatchProgress } from '../../../electron/cs3/batchPlan.ts';
import { languageName } from '../../../electron/cs3/batchPlan.ts';

/**
 * What the Downloads screen shows of bulk runs, kept pure so it is tested
 * without a renderer.
 */

/** Folds one progress report into the list: replaces its run, or adds it first. */
export function mergeBatch(list: readonly BatchProgress[], next: BatchProgress): BatchProgress[] {
  const index = list.findIndex((b) => b.batchId === next.batchId);
  if (index === -1) return [next, ...list];
  const copy = list.slice();
  copy[index] = next;
  return copy;
}

/**
 * Runs worth a card: every one still going, and finished ones until they are
 * dismissed, except a run cancelled before it queued anything, which has
 * nothing left to say. Running and paused first, then newest first.
 */
export function visibleBatches(list: readonly BatchProgress[]): BatchProgress[] {
  return list
    .filter((b) => !(b.cancelled && b.queued === 0 && b.failed === 0))
    .slice()
    .sort((a, b) => Number(a.finished) - Number(b.finished) || b.createdAt - a.createdAt);
}

const POLICY_WORD: Record<BatchProgress['qualityPolicy'], string> = {
  preferred: '',
  maximum: 'at most ',
  exact: 'exactly ',
  minimum: 'at least ',
};

function qualityLabel(batch: Pick<BatchProgress, 'maxResolution' | 'qualityPolicy'>): string {
  if (!batch.maxResolution) return 'best quality';
  const res = batch.maxResolution >= 2160 ? '4K' : `${batch.maxResolution}p`;
  return `${POLICY_WORD[batch.qualityPolicy]}${res}`;
}

/** One line under a run's title: where it stands, in plain words. */
export function batchLine(batch: BatchProgress): string {
  const parts: string[] = [];
  const of = `${batch.total} episode${batch.total === 1 ? '' : 's'}`;
  if (batch.status === 'running') {
    parts.push(`Finding sources, ${batch.resolved} of ${of}`);
    if (batch.resolving.length > 0) parts.push(`now ${batch.resolving.join(', ')}`);
  } else if (batch.status === 'paused') {
    parts.push(`Paused at ${batch.resolved} of ${of}`);
  } else if (batch.status === 'cancelled') {
    parts.push(`Cancelled at ${batch.resolved - batch.cancelledCount} of ${of}`);
  } else {
    parts.push(`Done, ${of}`);
  }
  if (batch.queued > 0) parts.push(`${batch.queued} queued`);
  if (batch.skipped > 0) parts.push(`${batch.skipped} already there`);
  if (batch.failed > 0) parts.push(`${batch.failed} not found`);
  if (batch.notes?.length) parts.push(`${batch.notes.length} in another language`);
  parts.push(qualityLabel(batch));
  if (batch.language && batch.language !== 'all') {
    parts.push(`${batch.languagePolicy === 'only' ? 'only ' : ''}${languageName(batch.language)}`);
  }
  return parts.join(' · ');
}

/**
 * Runs the floating window speaks for: every run still going (running or
 * paused), and runs that finished while this window has been mounted. A run
 * that finished in an earlier session stays on the Downloads screen until it
 * is dismissed, but it must not pop a window up at every launch.
 */
export function trayBatches(list: readonly BatchProgress[], since: number): BatchProgress[] {
  return visibleBatches(list).filter((b) => !b.finished || (b.finishedAt ?? 0) >= since);
}

export type BatchTrayTone = 'busy' | 'paused' | 'failed' | 'done';

export interface BatchTrayState {
  /** The title-bar line. */
  summary: string;
  tone: BatchTrayTone;
  /** The pill's number: episodes still to look up, or runs once all are done. */
  count: number;
  /** Newest run's start, so closing hides only what was already there. */
  newest: number;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What the floating window's title bar says about the runs it shows. */
export function batchTrayState(runs: readonly BatchProgress[]): BatchTrayState {
  const active = runs.filter((b) => !b.finished);
  const running = active.filter((b) => b.status === 'running');
  const failed = runs.reduce((sum, b) => sum + b.failed, 0);
  const newest = runs.reduce((latest, b) => Math.max(latest, b.createdAt), 0);
  const notFound = failed > 0 ? ` · ${failed} not found` : '';

  if (active.length > 0) {
    const resolved = active.reduce((sum, b) => sum + b.resolved, 0);
    const total = active.reduce((sum, b) => sum + b.total, 0);
    const tone: BatchTrayTone = running.length > 0 ? 'busy' : 'paused';
    const where =
      active.length === 1
        ? `${active[0].title} · ${tone === 'busy' ? 'finding sources' : 'paused at'} ${resolved} of ${total}`
        : `${active.length} bulk downloads · ${tone === 'busy' ? '' : 'paused at '}${resolved} of ${plural(total, 'episode')}`;
    return { summary: `${where}${notFound}`, tone, count: total - resolved, newest };
  }

  const queued = runs.reduce((sum, b) => sum + b.queued, 0);
  const head = runs.length === 1 ? runs[0].title : `${runs.length} bulk downloads`;
  return {
    summary: `${head} · ${plural(queued, 'episode')} queued${notFound}`,
    tone: failed > 0 ? 'failed' : 'done',
    count: runs.length,
    newest,
  };
}
