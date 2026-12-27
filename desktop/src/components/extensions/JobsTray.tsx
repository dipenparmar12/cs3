/**
 * What the extension queue is doing, above everything else on the screen.
 *
 * Collapsed to one line by default — "Downloading 2 · 5 waiting" — because the
 * rows themselves already show their own state; the tray exists for the work
 * that is *not* on screen (an Install-all's forty extensions) and for the
 * failures, which stay here with a Retry until cleared. Updates and "Install
 * everything" are not here: each has its own button in the header.
 */
import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Clock, Loader2, RotateCcw, X } from 'lucide-react';
import { ProgressBar } from './primitives';
import { useExtensionJobs, type ExtensionJob } from './useExtensionJobs';
import { useReveal } from '../../utils/ExperienceModeContext';
import { countJobs, jobsLine } from './jobCounts';
import { plainJobFailure } from './jobFailure';
import { Button } from '../ui';
import { FloatingTray, type FloatingTrayView } from '../ui/FloatingTray';

const KIND_LABEL: Record<ExtensionJob['kind'], string> = {
  install: 'Install',
  update: 'Update',
  uninstall: 'Uninstall',
  addRepository: 'Add repository',
  installRepository: 'Install repository',
};

/**
 * The outcome in words a viewer can use.
 *
 * An install's own message is the runtime's verdict — "every referenced type
 * resolves against the runtime classpath" — which is the right thing for a
 * developer and noise for everyone else. Standard mode says what happened and
 * keeps the original one hover away; developer mode shows it as written.
 */
function outcomeText(job: ExtensionJob, technical: boolean): string | undefined {
  if (!job.message || technical) return job.message;
  if (job.state === 'done') {
    if (job.kind === 'install') return 'Installed';
    if (job.kind === 'update') return 'Updated';
    return job.message;
  }
  return plainJobFailure(job.message);
}

export const JobRow: React.FC<{
  job: ExtensionJob;
  showKind?: boolean;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
}> = ({ job, onCancel, onRetry, showKind = true }) => {
  const technical = useReveal('technical');
  const outcome = outcomeText(job, technical);
  return (
    <li className={`ext-job ext-job--${job.state}`}>
      <span className="ext-job__icon" aria-hidden>
        {job.state === 'queued' ? <Clock size={13} /> : null}
        {job.state === 'running' ? <Loader2 size={13} className="spin" /> : null}
        {job.state === 'done' ? <CheckCircle2 size={13} /> : null}
        {job.state === 'failed' ? <AlertCircle size={13} /> : null}
        {job.state === 'cancelled' ? <X size={13} /> : null}
      </span>
      <span className="ext-job__main">
        <span className="ext-job__label">
          {job.label}
          {showKind && <span className="ext-job__kind">{KIND_LABEL[job.kind]}</span>}
        </span>
        {job.state === 'running' ? (
          <ProgressBar step={job.step ?? 'Starting…'} percent={job.percent ?? 0} />
        ) : null}
        {job.state === 'queued' ? <span className="ext-job__note">Waiting for a free slot</span> : null}
        {job.state === 'cancelled' ? <span className="ext-job__note">Cancelled</span> : null}
        {(job.state === 'done' || job.state === 'failed') && outcome ? (
          <span className="ext-job__note" title={job.message}>
            {outcome}
          </span>
        ) : null}
      </span>
      {job.state === 'queued' ? (
        <Button variant="ambient" iconOnly icon={X}  size="compact" aria-label={`Cancel ${job.label}`} title="Cancel" onClick={() => onCancel(job.id)} />
      ) : null}
      {job.state === 'failed' || job.state === 'cancelled' ? (
        <Button size="compact" icon={RotateCcw} onClick={() => onRetry(job.id)}>Retry</Button>
      ) : null}
    </li>
  );
};

/** Sent by the screen's `...` menu to bring a closed window back. */
export const SHOW_JOBS = 'cs3:show-extension-jobs';
const POSITION_KEY = 'cs3.jobsTray.position';

/**
 * The extension queue in the shared background-activity window
 * ({@link FloatingTray}). Collapsed to one line by default; close hides it
 * until new work starts. A failure always brings it back open, because a
 * failure is the one outcome that needs a decision.
 */
export const JobsTray: React.FC = () => {
  const { snapshot, cancel, cancelQueued, retry, clearFinished } = useExtensionJobs();
  const [view, setView] = useState<FloatingTrayView>('collapsed');
  // Jobs that were already there when the tray was closed stay hidden; anything newer brings it back.
  const [hiddenBefore, setHiddenBefore] = useState<number | null>(null);

  // Updates and "Install everything" have their own buttons in the header, with everything they do behind them.
  const jobs = snapshot.jobs.filter((job) => !job.group);
  const queued = jobs.filter(job => job.state === 'queued');
  const running = jobs.filter(job => job.state === 'running').length;
  const counts = countJobs(jobs);
  const { failed } = counts;
  const finished = jobs.length - queued.length - running;
  const busy = queued.length + running > 0;
  const newest = jobs.reduce((latest, job) => Math.max(latest, job.enqueuedAt), 0);
  const hidden = hiddenBefore !== null && newest <= hiddenBefore;

  useEffect(() => {
    if (failed > 0) {
      setView('open');
      setHiddenBefore(null);
    }
  }, [failed]);

  useEffect(() => {
    const show = () => {
      setHiddenBefore(null);
      setView('open');
    };
    window.addEventListener(SHOW_JOBS, show);
    return () => window.removeEventListener(SHOW_JOBS, show);
  }, []);

  if (jobs.length === 0 || hidden) return null;

  // Newest first, with anything still working ahead of what has finished.
  const ordered = [...jobs].sort((a, b) => {
    const rank = (job: ExtensionJob) =>
      job.state === 'running' ? 0 : job.state === 'failed' ? 1 : job.state === 'queued' ? 2 : 3;
    return rank(a) - rank(b) || b.enqueuedAt - a.enqueuedAt;
  });

  return (
    <FloatingTray
      label="Background activity"
      summary={jobsLine(counts)}
      tone={busy ? 'busy' : failed > 0 ? 'failed' : 'done'}
      count={busy ? running + queued.length : jobs.length}
      view={view}
      onViewChange={setView}
      onClose={() => {
        setHiddenBefore(newest);
        setView('collapsed');
      }}
      closeTitle={busy ? 'Close. Work keeps going; the ... menu above brings this back.' : 'Close'}
      positionKey={POSITION_KEY}
      footer={
        queued.length > 0 || finished > 0 ? (
          <>
            <span className="ui-tray__hint">Keeps going if you leave this screen</span>
            {queued.length > 0 ? (
              <Button size="compact" onClick={() => void cancelQueued('other')}>
                Cancel {queued.length} waiting
              </Button>
            ) : null}
            {finished > 0 ? (
              <Button size="compact" variant="ambient" onClick={() => void clearFinished('other')}>
                Clear finished
              </Button>
            ) : null}
          </>
        ) : null
      }
    >
      {busy && jobs.length > 1 && (
        <div className="ext-jobs__whole">
          <ProgressBar step={`${counts.done + counts.failed} of ${counts.done + counts.failed + running + queued.length}`} percent={counts.percent} />
        </div>
      )}
      <ul className="ui-tray__list">
        {ordered.map((job) => (
          <JobRow
            key={job.id}
            job={job}
            onCancel={(id) => void cancel(id)}
            onRetry={(id) => void retry(id)}
          />
        ))}
      </ul>
    </FloatingTray>
  );
};
