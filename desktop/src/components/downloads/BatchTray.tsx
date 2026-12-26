import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Pause, Play, RotateCw, X } from 'lucide-react';
import type { BatchProgress } from '../../../electron/cs3/batchDownloader';
import { Button, FloatingTray, type FloatingTrayView } from '../ui';
import { batchLine, batchTrayState, trayBatches } from './batchView';
import { useBatchDownloads, type BatchAction } from './useBatchDownloads';

const POSITION_KEY = 'cs3.batchTray.position';
/** Above the extension jobs window's corner, so the two do not start stacked. */
const DEFAULT_OFFSET = { right: 20, bottom: 64 };

/**
 * Bulk episode downloads in the background-activity window, on every screen.
 *
 * A 100- or 500-episode run finds its sources for minutes; the series panel
 * that started it is a dialog, and a dialog holds the whole app. Minimising
 * the panel (or just closing it) leaves the run here: one line in the corner,
 * expandable to a row per run with pause, resume, retry and cancel, or down
 * to a pill. Close hides it until a newer run starts; a run that finishes
 * with episodes not found opens it, because Retry is a decision. Hidden on
 * the Downloads screen, which shows the same runs as cards, and while the
 * player is in front.
 */
export const BatchTray: React.FC<{
  /** True where the window would cover something more important, or repeat the screen. */
  held?: boolean;
  /** Hides runs the app hides, such as adult titles with adult mode off. */
  hide?: (batch: BatchProgress) => boolean;
  onOpenDownloads: () => void;
}> = ({ held, hide, onOpenDownloads }) => {
  const { batches, act, isBusy } = useBatchDownloads();
  // Runs that finished before this launch belong to the Downloads screen, not to a pop-up.
  const [mountedAt] = useState(() => Date.now());
  const [view, setView] = useState<FloatingTrayView>('collapsed');
  const [hiddenBefore, setHiddenBefore] = useState<number | null>(null);

  const runs = useMemo(() => trayBatches(batches, mountedAt).filter((b) => !hide?.(b)), [batches, mountedAt, hide]);
  const state = batchTrayState(runs);
  const hidden = hiddenBefore !== null && state.newest <= hiddenBefore;

  // A run that ends with episodes not found brings the window back open, once per run.
  const announced = useRef(new Set<string>());
  const endedWithFailures = runs.filter((b) => b.finished && b.failed > 0 && !announced.current.has(b.batchId));
  useEffect(() => {
    if (endedWithFailures.length === 0) return;
    for (const b of endedWithFailures) announced.current.add(b.batchId);
    setHiddenBefore(null);
    setView('open');
  }, [endedWithFailures.map((b) => b.batchId).join(',')]); // eslint-disable-line react-hooks/exhaustive-deps

  if (held || runs.length === 0 || hidden) return null;

  const busy = state.tone === 'busy' || state.tone === 'paused';
  return (
    <FloatingTray
      label="Bulk downloads"
      className="batch-tray"
      summary={state.summary}
      tone={state.tone}
      count={state.count}
      view={view}
      onViewChange={setView}
      onClose={() => {
        setHiddenBefore(state.newest);
        setView('collapsed');
      }}
      closeTitle={busy ? 'Close. Downloads keep going; this comes back when a new run starts.' : 'Close'}
      positionKey={POSITION_KEY}
      defaultOffset={DEFAULT_OFFSET}
      footer={
        <>
          <span className="ui-tray__hint">Keeps going while you use the app</span>
          <Button size="compact" onClick={onOpenDownloads}>
            Open Downloads
          </Button>
        </>
      }
    >
      <ul className="ui-tray__list">
        {runs.map((batch) => (
          <BatchTrayRow key={batch.batchId} batch={batch} act={act} isBusy={isBusy} />
        ))}
      </ul>
    </FloatingTray>
  );
};

const BatchTrayRow: React.FC<{
  batch: BatchProgress;
  act: (batch: BatchProgress, action: BatchAction) => Promise<void>;
  isBusy: (batch: BatchProgress, action: BatchAction) => boolean;
}> = ({ batch, act, isBusy }) => {
  const percent = batch.total ? Math.round((batch.resolved / batch.total) * 100) : 100;
  const failedRun = batch.finished && batch.failed > 0;
  const modifier = failedRun ? 'failed' : batch.status;
  const line = batchLine(batch);
  return (
    <li className={`batch-tray-row batch-tray-row--${modifier}`}>
      <span className="batch-tray-row__icon" aria-hidden>
        {batch.status === 'running' ? <Loader2 size={13} className="spin" /> : null}
        {batch.status === 'paused' ? <Pause size={13} /> : null}
        {batch.finished ? (failedRun ? <AlertCircle size={13} /> : batch.cancelled ? <X size={13} /> : <CheckCircle2 size={13} />) : null}
      </span>
      <span className="batch-tray-row__main">
        <span className="batch-tray-row__title">{batch.title}</span>
        <span className="batch-tray-row__line" title={line}>{line}</span>
        {!batch.finished ? (
          <span
            className="batch-card__bar"
            role="progressbar"
            aria-valuenow={percent}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={`${batch.title}: sources found for ${batch.resolved} of ${batch.total}`}
          >
            <div style={{ width: `${percent}%` }} />
          </span>
        ) : null}
      </span>
      <span className="batch-tray-row__actions">
        {batch.status === 'running' ? (
          <Button variant="ambient" iconOnly size="compact" icon={Pause} aria-label={`Pause ${batch.title}`} title="Pause" loading={isBusy(batch, 'pause')} onClick={() => void act(batch, 'pause')} />
        ) : null}
        {batch.status === 'paused' ? (
          <Button variant="ambient" iconOnly size="compact" icon={Play} aria-label={`Resume ${batch.title}`} title="Resume" loading={isBusy(batch, 'resume')} onClick={() => void act(batch, 'resume')} />
        ) : null}
        {batch.failed > 0 ? (
          <Button size="compact" icon={RotateCw} loading={isBusy(batch, 'retry')} title="Look again for the episodes that found nothing" onClick={() => void act(batch, 'retry')}>
            Retry {batch.failed}
          </Button>
        ) : null}
        {batch.finished ? (
          <Button variant="ambient" iconOnly size="compact" icon={X} aria-label={`Dismiss ${batch.title}`} title="Dismiss. The queued episodes stay in Downloads." loading={isBusy(batch, 'dismiss')} onClick={() => void act(batch, 'dismiss')} />
        ) : (
          <Button variant="ambient" iconOnly size="compact" icon={X} aria-label={`Stop finding sources for ${batch.title}`} title="Stop finding sources. Episodes already queued keep downloading." loading={isBusy(batch, 'cancel')} onClick={() => void act(batch, 'cancel')} />
        )}
      </span>
    </li>
  );
};
