import { useCallback, useEffect, useState } from 'react';
import type { BatchProgress } from '../../../electron/cs3/batchDownloader';
import { mergeBatch } from './batchView';

export type BatchAction = 'pause' | 'resume' | 'retry' | 'cancel' | 'dismiss';

/**
 * Every bulk run the main process keeps, live, plus its controls. Shared by
 * the Downloads screen's cards and the floating window, so both read and act
 * on the same runs the same way.
 */
export function useBatchDownloads() {
  const [batches, setBatches] = useState<BatchProgress[]>([]);
  /** `<batchId>:<action>` while that press is in flight. */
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

  const act = useCallback(async (batch: BatchProgress, action: BatchAction) => {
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
  }, []);

  const isBusy = useCallback((batch: BatchProgress, action: BatchAction) => busy === `${batch.batchId}:${action}`, [busy]);

  return { batches, act, isBusy };
}
