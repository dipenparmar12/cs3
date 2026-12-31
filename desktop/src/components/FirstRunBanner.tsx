import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, PackagePlus } from 'lucide-react';
import type { BootstrapProgress } from '../../electron/cs3/bootstrap';

/**
 * What the app is doing on its very first launch.
 *
 * The first run installs the verified extension repositories in the background,
 * and that takes a minute or two of downloading and DEX translation. Without
 * this strip that minute looks like a broken app: the user searches, gets
 * nothing because no provider has registered yet, and concludes the thing does
 * not work — right before it starts working.
 *
 * It appears only while there is something to say, and removes itself a few
 * seconds after the install finishes. Nothing here blocks anything: the app is
 * fully usable throughout, drawing on the catalogues and torrent indexers while
 * the providers arrive.
 */
export const FirstRunBanner: React.FC = () => {
  const [progress, setProgress] = useState<BootstrapProgress | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const prevPhaseRef = useRef<BootstrapProgress['phase'] | null>(null);

  useEffect(() => {
    let dispose: (() => void) | undefined;
    window.cloudstream?.getBootstrapProgress?.().then(setProgress);
    dispose = window.cloudstream?.onBootstrapProgress?.(setProgress);
    return () => dispose?.();
  }, []);

  // A new bootstrap run (e.g. adding a region later in the same session)
  // should surface again even if an earlier run already auto-dismissed.
  useEffect(() => {
    const phase = progress?.phase ?? null;
    if (phase === 'running' && prevPhaseRef.current !== 'running') {
      setDismissed(false);
    }
    prevPhaseRef.current = phase;
  }, [progress?.phase]);

  // The "done" state is worth showing briefly — it is the moment search becomes
  // materially better — but it is not worth keeping.
  const queued = progress?.queued ?? 0;
  useEffect(() => {
    if (progress?.phase !== 'done' || (progress.installed === 0 && queued === 0)) return;
    const timer = window.setTimeout(() => setDismissed(true), 6000);
    return () => window.clearTimeout(timer);
  }, [progress?.phase, progress?.installed, queued]);

  if (dismissed || !progress || progress.phase === 'idle' || progress.phase === 'needs-regions') return null;
  if (progress.phase === 'done' && progress.installed === 0 && queued === 0) return null;

  const done = progress.phase === 'done';
  // Every repository's list is read first; extensions are counted after.
  const reading =
    !done && (progress.repositoriesRead ?? 0) < (progress.repositoriesTotal ?? 0) ? progress : null;
  const settled = reading ? (reading.repositoriesRead ?? 0) : progress.installed + progress.failed;
  const denominator = reading ? (reading.repositoriesTotal ?? 0) : progress.total;
  const percent = denominator === 0 ? 0 : Math.min(100, Math.round((settled / denominator) * 100));

  return (
    <div className={`first-run${done ? ' first-run--done' : ''}`} role="status">
      <span className="first-run__icon">
        {done ? <CheckCircle2 size={15} /> : <Loader2 size={15} className="spin" />}
      </span>

      <div className="first-run__body">
        <strong>
          {done
            ? progress.installed > 0
              ? `${progress.installed} extension${progress.installed === 1 ? '' : 's'} ready`
              : `${queued} extension${queued === 1 ? '' : 's'} queued`
            : 'Setting up your extensions'}
        </strong>
        <span className="first-run__detail">
          {done
            ? queued > 0
              ? `${queued} more install${queued === 1 ? 's' : ''} on the Extensions queue, in the background.`
              : 'Search now draws on every provider they registered.'
            : reading
              ? `Reading repositories — ${settled} of ${denominator}`
              : progress.repository
                ? `${progress.repository} — ${settled} of ${progress.total}`
                : 'Fetching repositories…'}
        </span>
        {!done && (
          <div className="first-run__bar">
            <div className="first-run__fill" style={{ width: `${percent}%` }} />
          </div>
        )}
      </div>

      {!done && (
        <span className="first-run__note">
          <PackagePlus size={12} /> You can search while this finishes
        </span>
      )}

      <button className="first-run__close" onClick={() => setDismissed(true)} aria-label="Dismiss">
        ×
      </button>
    </div>
  );
};
