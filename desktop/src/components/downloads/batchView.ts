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
