import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, Loader2, Pause, Play, RotateCw, X } from 'lucide-react';
import type { BatchProgress } from '../../../electron/cs3/batchDownloader';
import { Button } from '../ui';
import { batchLine, mergeBatch, visibleBatches } from './batchView';

/**
 * Bulk downloads on the Downloads screen: one card per run, above the list.
 *
 * A run finds a source for each episode and queues it; the episodes then
 * appear in the list below like any other download. This card is about the
 * finding: how far it got, which episodes found nothing and why, and the
 * controls for the run itself (pause, resume, retry the ones that failed,
 * cancel the rest, dismiss once done). Runs are kept by the main process, so
 * a run started before a restart is here after it.
 */
export const BatchPanel: React.FC<{
  /** Hides runs the screen hides, such as adult titles with adult mode off. */
  hide?: (batch: BatchProgress) => boolean;
}> = ({ hide }) => {
  const [batches, setBatches] = useState<BatchProgress[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const api = window.cloudstream;
    if (!api) return;
    let live = true;
    api
      .getBatchDownloads()
      .then((list) => live && setBatches(list))
      .catch(() => undefined);
    const off = api.onBatchProgress((next) => setBatches((prev) => mergeBatch(prev, next)));
    return () => {
      live = false;
      off();
    };
  }, []);

  const shown = visibleBatches(batches).filter((b) => !hide?.(b));
  if (shown.length === 0) return null;

  const act = async (batch: BatchProgress, action: 'pause' | 'resume' | 'retry' | 'cancel' | 'dismiss') => {
    const api = window.cloudstream;
    if (!api) return;
    setBusy(`${batch.batchId}:${action}`);
    try {
      if (action === 'pause') await api.pauseBatchDownload(batch.batchId);
      else if (action === 'resume') await api.resumeBatchDownload(batch.batchId);
      else if (action === 'retry') await api.retryBatchDownload(batch.batchId);
      else if (action === 'cancel') await api.cancelBatchDownload(batch.batchId);
      else if (await api.dismissBatchDownload(batch.batchId)) {
        setBatches((prev) => prev.filter((b) => b.batchId !== batch.batchId));
      }
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="batch-panel" aria-label="Bulk downloads">
      {shown.map((batch) => {
        const percent = batch.total ? Math.round((batch.resolved / batch.total) * 100) : 100;
        const isBusy = (action: string) => busy === `${batch.batchId}:${action}`;
        return (
          <article key={batch.batchId} className={`batch-card batch-card--${batch.status}`}>
            <div className="batch-card__head">
              <span className="batch-card__icon" aria-hidden>
                {batch.status === 'running' ? (
                  <Loader2 size={16} className="spin" />
                ) : batch.status === 'paused' ? (
                  <Pause size={16} />
                ) : batch.failed > 0 ? (
                  <AlertTriangle size={16} />
                ) : batch.status === 'finished' ? (
                  <CheckCircle2 size={16} />
                ) : (
                  <Layers size={16} />
                )}
              </span>
              <div className="batch-card__titles">
                <strong className="batch-card__title">{batch.title}</strong>
                <span className="batch-card__line">{batchLine(batch)}</span>
              </div>
              <div className="batch-card__actions">
                {batch.status === 'running' && (
                  <Button size="compact" variant="ambient" icon={Pause} loading={isBusy('pause')} onClick={() => act(batch, 'pause')}>
                    Pause
                  </Button>
                )}
                {batch.status === 'paused' && (
                  <Button size="compact" variant="ambient" icon={Play} loading={isBusy('resume')} onClick={() => act(batch, 'resume')}>
                    Resume
                  </Button>
                )}
                {batch.failed > 0 && (
                  <Button
                    size="compact"
                    variant="ambient"
                    icon={RotateCw}
                    loading={isBusy('retry')}
                    onClick={() => act(batch, 'retry')}
                    title="Look again for the episodes that found nothing"
                  >
                    Retry {batch.failed}
                  </Button>
                )}
                {batch.finished ? (
                  <Button
                    size="compact"
                    variant="ambient"
                    iconOnly
                    icon={X}
                    aria-label="Dismiss"
                    title="Dismiss. The queued episodes stay in Downloads."
                    loading={isBusy('dismiss')}
                    onClick={() => act(batch, 'dismiss')}
                  />
                ) : (
                  <Button
                    size="compact"
                    variant="ambient"
                    loading={isBusy('cancel')}
                    onClick={() => act(batch, 'cancel')}
                    title="Stop finding sources. Episodes already queued keep downloading."
                  >
                    Cancel rest
                  </Button>
                )}
              </div>
            </div>
            {!batch.finished && (
              <div
                className="batch-card__bar"
                role="progressbar"
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label={`${batch.title}: sources found for ${batch.resolved} of ${batch.total}`}
              >
                <div style={{ width: `${percent}%` }} />
              </div>
            )}
            {batch.failures.length > 0 && (
              <details className="batch-card__failures">
                <summary>
                  {batch.failures.length} episode{batch.failures.length === 1 ? '' : 's'} not queued
                </summary>
                <ul>
                  {batch.failures.map((f) => (
                    <li key={f.key}>
                      <strong>{f.episode}</strong> {f.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
            {batch.notes.length > 0 && (
              <details className="batch-card__failures">
                <summary>
                  {batch.notes.length} episode{batch.notes.length === 1 ? '' : 's'} in another language
                </summary>
                <ul>
                  {batch.notes.map((n) => (
                    <li key={n.key}>
                      <strong>{n.episode}</strong> {n.note}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </article>
        );
      })}
    </section>
  );
};
