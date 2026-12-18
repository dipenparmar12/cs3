/**
 * What the extension queue is doing, above everything else on the screen.
 *
 * Collapsed to one line by default — "Installing 2 · 5 waiting" — because the
 * rows themselves already show their own state; the tray exists for the work
 * that is *not* on screen (an Install-all's forty extensions, an update started
 * from another tab) and for the failures, which stay here with a Retry until
 * cleared.
 */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Clock, GripVertical, Loader2, Minus, RotateCcw, X } from 'lucide-react';
import { ProgressBar } from './primitives';
import { useExtensionJobs, type ExtensionJob } from './useExtensionJobs';
import { useReveal } from '../../utils/ExperienceModeContext';
import { plainMessage } from '../../utils/experienceMode';
import { Button } from '../ui';
import { clampTrayOffset, DEFAULT_TRAY_OFFSET, dragTrayOffset, parseTrayOffset, type TrayOffset } from './trayPosition';

const KIND_LABEL: Record<ExtensionJob['kind'], string> = {
  install: 'Install',
  update: 'Update',
  uninstall: 'Uninstall',
  addRepository: 'Add repository',
  installRepository: 'Install repository',
};

function summary(queued: number, running: number, failed: number, done: number): string {
  const parts: string[] = [];
  if (running > 0) parts.push(`Working on ${running}`);
  if (queued > 0) parts.push(`${queued} waiting`);
  if (failed > 0) parts.push(`${failed} failed`);
  if (parts.length === 0 && done > 0) parts.push(`All done — ${done} finished`);
  return parts.join(' · ');
}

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
  return plainMessage(job.message).summary;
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

type TrayView = 'collapsed' | 'open' | 'minimized';

const POSITION_KEY = 'cs3.jobsTray.position';

function readPosition(): TrayOffset {
  try {
    return parseTrayOffset(localStorage.getItem(POSITION_KEY)) ?? DEFAULT_TRAY_OFFSET;
  } catch {
    return DEFAULT_TRAY_OFFSET;
  }
}

function savePosition(offset: TrayOffset): void {
  try {
    localStorage.setItem(POSITION_KEY, JSON.stringify(offset));
  } catch {
    // Storage full or blocked: the tray still moves, it just will not remember.
  }
}

/**
 * The background-activity window, laid out like any small dialog: a title bar
 * on top (what is happening, then Cancel waiting, Clear finished, expand,
 * minimise and close), the list under it. Drag the title bar to move it; the
 * spot is remembered and kept on screen. Double-click the title bar to put it
 * back in the corner. Minimise leaves a small pill that still spins while work
 * runs; close hides it until new work starts. A failure always brings it back
 * open, because a failure is the one outcome that needs a decision.
 */
export const JobsTray: React.FC<{ hideUpdates?: boolean }> = ({ hideUpdates }) => {
  const { snapshot, cancel, cancelQueued, retry, clearFinished } = useExtensionJobs();
  const [view, setView] = useState<TrayView>('collapsed');
  // Jobs that were already there when the tray was closed stay hidden; anything newer brings it back.
  const [hiddenBefore, setHiddenBefore] = useState<number | null>(null);
  const [offset, setOffset] = useState<TrayOffset>(readPosition);
  const tray = useRef<HTMLElement | null>(null);
  const drag = useRef<{ x: number; y: number; start: TrayOffset; moved: boolean } | null>(null);

  const jobs = snapshot.jobs.filter(job => !hideUpdates || job.kind !== 'update');
  const queued = jobs.filter(job => job.state === 'queued');
  const running = jobs.filter(job => job.state === 'running').length;
  const failed = jobs.filter(job => job.state === 'failed').length;
  const done = jobs.filter(job => job.state === 'done').length;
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

  // Keep the whole window on screen when it grows (list opened) or the app window shrinks.
  const keepOnScreen = useCallback(() => {
    const node = tray.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    setOffset((current) => {
      const next = clampTrayOffset(current, rect, { width: window.innerWidth, height: window.innerHeight });
      return next.right === current.right && next.bottom === current.bottom ? current : next;
    });
  }, []);
  useLayoutEffect(keepOnScreen, [keepOnScreen, view, jobs.length, hidden]);
  useEffect(() => {
    window.addEventListener('resize', keepOnScreen);
    return () => window.removeEventListener('resize', keepOnScreen);
  }, [keepOnScreen]);

  if (jobs.length === 0 || hidden) return null;

  const onPointerDown = (event: React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as Element).closest('button')) return;
    drag.current = { x: event.clientX, y: event.clientY, start: offset, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    const node = tray.current;
    if (!state || !node) return;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    if (!state.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    state.moved = true;
    const rect = node.getBoundingClientRect();
    setOffset(clampTrayOffset(dragTrayOffset(state.start, dx, dy), rect, { width: window.innerWidth, height: window.innerHeight }));
  };
  const onPointerUp = (event: React.PointerEvent<HTMLElement>) => {
    const state = drag.current;
    drag.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    if (state?.moved) savePosition(offset);
  };
  const resetPosition = () => {
    setOffset(DEFAULT_TRAY_OFFSET);
    savePosition(DEFAULT_TRAY_OFFSET);
  };
  const close = () => {
    setHiddenBefore(newest);
    setView('collapsed');
  };

  const status = busy ? <Loader2 size={14} className="spin" /> : failed > 0 ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />;
  const position = { right: offset.right, bottom: offset.bottom };

  if (view === 'minimized') {
    return (
      <button
        type="button"
        ref={(node) => { tray.current = node; }}
        className={`ext-jobs-pill${busy ? ' ext-jobs-pill--busy' : ''}${failed > 0 ? ' ext-jobs-pill--failed' : ''}`}
        style={position}
        onClick={() => setView('collapsed')}
        aria-label={`Background activity: ${summary(queued.length, running, failed, done)}. Show`}
        title={summary(queued.length, running, failed, done)}
      >
        {status}
        <span>{busy ? running + queued.length : jobs.length}</span>
      </button>
    );
  }

  // Newest first, with anything still working ahead of what has finished.
  const ordered = [...jobs].sort((a, b) => {
    const rank = (job: ExtensionJob) =>
      job.state === 'running' ? 0 : job.state === 'failed' ? 1 : job.state === 'queued' ? 2 : 3;
    return rank(a) - rank(b) || b.enqueuedAt - a.enqueuedAt;
  });
  const open = view === 'open';

  return (
    <aside
      ref={(node) => { tray.current = node; }}
      className={`ext-jobs ext-jobs--floating${busy ? ' ext-jobs--busy' : ''}${open ? ' ext-jobs--open' : ''}`}
      style={position}
      aria-live="polite"
      aria-label="Background activity"
    >
      <div
        className="ext-jobs__head"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onDoubleClick={(event) => { if (!(event.target as Element).closest('button')) resetPosition(); }}
        title="Drag to move. Double-click to put it back in the corner."
      >
        <GripVertical size={13} className="ext-jobs__grip" aria-hidden />
        <span className={`ext-jobs__status${failed > 0 && !busy ? ' ext-jobs__status--failed' : ''}`} aria-hidden>{status}</span>
        <span className="ext-jobs__summary">{summary(queued.length, running, failed, done)}</span>
        <span className="ext-jobs__tools">
          <Button
            variant="ambient"
            iconOnly
            size="compact"
            icon={open ? ChevronDown : ChevronUp}
            aria-expanded={open}
            aria-label={open ? 'Hide the list' : 'Show the list'}
            title={open ? 'Hide the list' : 'Show the list'}
            onClick={() => setView(open ? 'collapsed' : 'open')}
          />
          <Button variant="ambient" iconOnly size="compact" icon={Minus} aria-label="Minimise" title="Minimise" onClick={() => setView('minimized')} />
          <Button
            variant="ambient"
            iconOnly
            size="compact"
            icon={X}
            aria-label="Close"
            title={busy ? 'Close. Work keeps going; this comes back when something new starts.' : 'Close'}
            onClick={close}
          />
        </span>
      </div>
      {open ? (
        <>
          <ul className="ext-jobs__list">
            {ordered.map((job) => (
              <JobRow
                key={job.id}
                job={job}
                onCancel={(id) => void cancel(id)}
                onRetry={(id) => void retry(id)}
              />
            ))}
          </ul>
          {queued.length > 0 || finished > 0 ? (
            <div className="ext-jobs__foot">
              <span className="ext-jobs__hint">Keeps going if you leave this screen</span>
              {queued.length > 0 ? (
                <Button size="compact" onClick={() => void cancelQueued(hideUpdates ? 'other' : undefined)}>
                  Cancel {queued.length} waiting
                </Button>
              ) : null}
              {finished > 0 ? (
                <Button size="compact" variant="ambient" onClick={() => void clearFinished(hideUpdates ? 'other' : undefined)}>
                  Clear finished
                </Button>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </aside>
  );
};
