/**
 * Installing everything that is available, from one button.
 *
 * The button only opens the window: a thousand downloads are never one press
 * away. The window says how many, how big, what is skipped and why, and holds
 * the two choices about what would otherwise stay out. While a run goes on, the
 * button is its progress and the window its details; both can be left, and the
 * run carries on (`extensionJobs.ts`).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, PackagePlus, Play, RotateCcw, Square, type LucideIcon } from 'lucide-react';
import type { EverythingOffer } from '../../../electron/cs3/bootstrap';
import type { EverythingOptions } from '../../../electron/cs3/everythingPlan';
import type { ExtensionJob } from '../../../electron/cs3/extensionJobs';
import { describeError } from '../../utils/errors';
import { Button, Checkbox, Dialog, DialogActions } from '../ui';
import { JobRow } from './JobsTray';
import { ProgressBar } from './primitives';
import { batchPosition, isRunning } from './updateButtonModel';
import {
  addedBy,
  countOf,
  describeAdded,
  describeDownload,
  describeEverythingButton,
  describeLeftOut,
  otherLanguages,
  sumEverything,
  type EverythingButtonView,
} from './everythingModel';
import { useExtensionJobs } from './useExtensionJobs';
// Settings opens the window too, without the Extensions screen having been loaded.
import './extensions.css';

const INSTALLED_FOR_MS = 6000;

/** The run as the queue has it: where it is, and what of it failed. */
function useEverythingRun() {
  const jobs = useExtensionJobs();
  const batch = jobs.snapshot.batches?.everything;
  const mine = jobs.snapshot.jobs.filter((job) => job.group === 'everything');
  return {
    ...jobs,
    batch,
    running: isRunning(batch),
    active: mine.filter((job) => job.state === 'running'),
    failures: mine.filter((job) => job.state === 'failed'),
  };
}

const ICON: Record<Exclude<EverythingButtonView['state'], 'installing'>, LucideIcon> = {
  idle: PackagePlus,
  unfinished: Play,
  failed: AlertCircle,
  installed: CheckCircle2,
};

export const InstallEverythingButton: React.FC = () => {
  const { batch, running, failures } = useEverythingRun();
  const [open, setOpen] = useState(false);
  const [unfinished, setUnfinished] = useState(false);
  const [justInstalled, setJustInstalled] = useState(0);
  const wasRunning = useRef(false);
  const done = batch?.done ?? 0;

  // Asked again whenever a run starts or ends, or the window that can let go of it closes.
  useEffect(() => {
    void window.cloudstream?.getUnfinishedEverything?.().then((options) => setUnfinished(options !== null)).catch(() => undefined);
  }, [running, open]);
  useEffect(() => {
    if (wasRunning.current && !running) setJustInstalled(done);
    wasRunning.current = running;
  }, [running, done]);
  useEffect(() => {
    if (justInstalled === 0) return;
    const timer = window.setTimeout(() => setJustInstalled(0), INSTALLED_FOR_MS);
    return () => window.clearTimeout(timer);
  }, [justInstalled]);

  const view = describeEverythingButton({ batch, failed: failures.length, unfinished, justInstalled });
  const Icon = view.state === 'installing' ? null : ICON[view.state];
  return (
    <>
      <Button
        size="compact"
        className={`ext-progress-button ext-everything${view.state === 'failed' ? ' ext-progress-button--attention' : ''}${view.state === 'installed' ? ' ext-progress-button--done' : ''}`}
        style={view.percent === undefined ? undefined : ({ '--progress': `${view.percent}%` } as React.CSSProperties)}
        aria-busy={running || undefined}
        aria-haspopup="dialog"
        title={view.title}
        onClick={() => setOpen(true)}
      >
        {Icon ? <Icon size={13} aria-hidden /> : <Loader2 size={13} className="spin" aria-hidden />}
        <span>{view.label}</span>
      </Button>
      {/* Each change of state once, never every count. */}
      <span className="sr-only" role="status">{view.state === 'installing' ? 'Installing everything' : view.state === 'idle' ? '' : view.label}</span>
      {open && <InstallEverythingDialog onClose={() => setOpen(false)} />}
    </>
  );
};

/** What the window shows: the offer, the run, or how the run ended. */
export const InstallEverythingDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const run = useEverythingRun();
  const [again, setAgain] = useState(false);
  // How a run ended is worth a page of its own when it was watched, or when something still needs an answer.
  const [watched, setWatched] = useState(run.running || run.failures.length > 0);
  useEffect(() => {
    if (!run.running) return;
    setWatched(true);
    setAgain(false);
  }, [run.running]);

  if (run.running) return <Running run={run} onClose={onClose} />;
  if (watched && !again && run.batch) return <Ended run={run} onClose={onClose} onAgain={() => setAgain(true)} />;
  return <Offer onClose={onClose} />;
};

type Run = ReturnType<typeof useEverythingRun>;

const Failures: React.FC<{ run: Run }> = ({ run }) =>
  run.failures.length === 0 ? null : (
    <section className="ext-everything__failures">
      <h4>{countOf(run.failures.length, 'extension')} couldn’t be installed</h4>
      <p className="ext-everything__now">Also under Problems in Extensions, until they work.</p>
      <ul className="ext-updates__list ext-updates__work ext-everything__list">
        {run.failures.map((job: ExtensionJob) => (
          <JobRow key={job.id} job={job} showKind={false} onCancel={() => undefined} onRetry={(id) => void run.retry(id)} />
        ))}
      </ul>
    </section>
  );

const Running: React.FC<{ run: Run; onClose: () => void }> = ({ run, onClose }) => {
  const batch = run.batch!;
  const { at, total, percent } = batchPosition(batch);
  return (
    <Dialog
      size="md"
      icon={<PackagePlus size={18} />}
      title={`Installing ${countOf(total, 'extension')}`}
      description="You can close this and use the app. It carries on in the background."
      onClose={onClose}
      initialFocus=".ext-everything__hide"
      footer={
        <DialogActions>
          <Button icon={Square} onClick={() => void run.cancelQueued('everything')} title="Those already started finish; what is installed stays">
            Stop
          </Button>
          <Button variant="prominent" className="ext-everything__hide" onClick={onClose}>Close</Button>
        </DialogActions>
      }
    >
      <div className="ext-everything__body">
        <ProgressBar step={`${at.toLocaleString('en-US')} of ${total.toLocaleString('en-US')}`} percent={percent} />
        <p className="ext-everything__now">
          {run.active.length > 0 ? run.active.map((job) => job.label).join(', ') : 'Starting…'}
        </p>
        <Failures run={run} />
      </div>
    </Dialog>
  );
};

const Ended: React.FC<{ run: Run; onClose: () => void; onAgain: () => void }> = ({ run, onClose, onAgain }) => {
  const { done, cancelled, skipped = 0 } = run.batch!;
  const failed = run.failures.length;
  // Seen: the button goes back to its offer. What failed stays under Problems.
  const close = () => {
    if (cancelled === 0) void run.clearFinished('everything');
    onClose();
  };
  return (
    <Dialog
      size="md"
      icon={cancelled > 0 ? <Square size={18} /> : failed > 0 ? <AlertCircle size={18} /> : <CheckCircle2 size={18} />}
      title={cancelled > 0 ? 'Stopped' : failed > 0 ? 'Finished, with some problems' : 'Everything is installed'}
      description={`${countOf(done, 'extension')} installed${skipped > 0 ? `, ${skipped.toLocaleString('en-US')} you exclude skipped` : ''}${cancelled > 0 ? `, ${cancelled.toLocaleString('en-US')} not started` : ''}.`}
      onClose={close}
      footer={
        <DialogActions>
          {failed > 0 && (
            <Button icon={RotateCcw} onClick={() => void run.retry(run.failures.map((job) => job.id))}>
              Try {failed === 1 ? 'it' : `all ${failed}`} again
            </Button>
          )}
          <Button variant={cancelled > 0 ? 'default' : 'prominent'} onClick={close}>Close</Button>
          {cancelled > 0 && <Button variant="prominent" icon={Play} onClick={onAgain}>Continue installing</Button>}
        </DialogActions>
      }
    >
      <Failures run={run} />
    </Dialog>
  );
};

/** What it would do, and the two choices, before anything is downloaded. */
const Offer: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const api = window.cloudstream;
  const { installEverything, clearFinished } = useExtensionJobs();
  const [offer, setOffer] = useState<EverythingOffer | null>(null);
  const [reading, setReading] = useState<{ read: number; total: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [options, setOptions] = useState<EverythingOptions>({});
  /** The choices of a run that was not finished, which these start from. */
  const [resumed, setResumed] = useState(false);
  const [switchedOn, setSwitchedOn] = useState(0);

  const read = useCallback(async () => {
    setProblem(null);
    setReading({ read: 0, total: 0 });
    try {
      const result = await api?.offerEverything?.();
      if (!result?.ok || !result.offer) throw new Error(result?.error || 'The repositories could not be read.');
      setOffer(result.offer);
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setReading(null);
    }
  }, [api]);

  useEffect(() => {
    const stopReading = api?.onEverythingReading?.(setReading);
    // The first set-up was in the way when this opened: what it installed changes the numbers.
    const stopSetup = api?.onBootstrapProgress?.((progress) => progress.phase === 'done' && void read());
    void read();
    void api?.getUnfinishedEverything?.().then((unfinished) => {
      if (!unfinished) return;
      setOptions(unfinished);
      setResumed(true);
    }).catch(() => undefined);
    return () => {
      stopReading?.();
      stopSetup?.();
    };
  }, [api, read]);

  const install = async () => {
    setStarting(true);
    setProblem(null);
    try {
      const started = await installEverything(options);
      // Installs show themselves from here on; switching on is done already, so say so.
      if (started.queued === 0 && started.switchedOn === 0) onClose();
      else if (started.queued === 0) {
        setSwitchedOn(started.switchedOn);
        await read();
      }
    } catch (error) {
      setProblem(describeError(error));
    } finally {
      setStarting(false);
    }
  };

  const sum = offer ? sumEverything(offer, options) : null;
  const leftOut = offer ? describeLeftOut(offer) : [];
  const excluded = offer ? addedBy(offer, options, 'includeExcluded') : { install: 0, switchOn: 0 };
  const platforms = offer ? addedBy(offer, options, 'includeVideoPlatforms') : { install: 0, switchOn: 0 };
  const hasExcluded = offer !== null && (excluded.install + excluded.switchOn > 0 || offer.excludedRepositories > 0);
  const hasPlatforms = platforms.install + platforms.switchOn > 0;
  const nothingRead = offer !== null && offer.repositories === 0;
  const others = offer ? otherLanguages(offer, options) : 0;
  const updates = offer?.updates ?? 0;
  const canStart = sum !== null && sum.install + sum.switchOn + updates > 0 && !offer?.settingUp;
  const back = offer?.excludedRepositories ?? 0;

  return (
    <Dialog
      size="md"
      icon={<PackagePlus size={18} />}
      title={resumed ? 'Continue installing everything' : 'Install everything'}
      description="Every extension that is available, in the background, while you use the app."
      onClose={onClose}
      footer={
        <DialogActions>
          {resumed ? (
            <Button
              variant="ambient"
              onClick={() => {
                void clearFinished('everything');
                onClose();
              }}
              title="The button goes back to Install everything. What is installed stays"
            >
              Don’t continue
            </Button>
          ) : null}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="prominent" icon={PackagePlus} loading={starting} disabled={!canStart || starting || reading !== null} onClick={() => void install()}>
            {sum && sum.install === 0 && sum.switchOn > 0 ? `Switch on ${sum.switchOn.toLocaleString('en-US')}` : sum && sum.install > 0 ? `Install ${sum.install.toLocaleString('en-US')}` : updates > 0 ? `Update ${updates.toLocaleString('en-US')}` : 'Install'}
          </Button>
        </DialogActions>
      }
    >
      <div className="ext-everything__body" aria-busy={reading !== null || undefined}>
        {reading && !offer ? (
          <ProgressBar
            step={reading.total > 0 ? `Reading repositories, ${reading.read} of ${reading.total}` : 'Reading repositories…'}
            percent={reading.total > 0 ? Math.round((reading.read / reading.total) * 100) : 0}
          />
        ) : null}
        {problem ? <p className="ext-updates__message ext-updates__message--error"><AlertCircle size={14} aria-hidden /> {problem}</p> : null}
        {switchedOn > 0 ? <p className="ext-updates__message"><CheckCircle2 size={14} aria-hidden /> Switched on {countOf(switchedOn, 'extension')}.</p> : null}

        {offer && sum && nothingRead ? (
          <p className="ext-everything__none">No repository answered. Check the connection and try again.</p>
        ) : offer && sum ? (
          <>
            <div className="ext-everything__sum">
              <strong>
                {sum.install > 0
                  ? `${countOf(sum.install, 'extension')} to install`
                  : sum.switchOn > 0
                    ? `${countOf(sum.switchOn, 'extension')} to switch on`
                    : 'Everything available is installed'}
              </strong>
              <span>
                {updates > 0
                  ? `${countOf(updates, 'installed extension')} will be updated as well.`
                  : sum.install > 0 ? 'What is installed already is checked for updates as well.' : 'Nothing installed has an update waiting.'}
              </span>
              {describeDownload(sum) ? <span>{describeDownload(sum)}</span> : null}
              {sum.off > 0 ? (
                <span>
                  {sum.off === sum.install ? 'All of them are' : `${sum.off.toLocaleString('en-US')} ${sum.off === 1 ? 'is' : 'are'}`} in languages you did not choose, and {sum.off === 1 ? 'arrives' : 'arrive'} switched off.
                </span>
              ) : null}
              {sum.adult > 0 ? <span>{sum.adult.toLocaleString('en-US')} {sum.adult === 1 ? 'is' : 'are'} adult, because adult content is on.</span> : null}
              {sum.install > 0 && sum.switchOn > 0 ? <span>{countOf(sum.switchOn, 'installed extension')} will be switched on.</span> : null}
            </div>

            {hasExcluded || hasPlatforms || others > 0 ? (
              <div className="ext-everything__choices">
                {hasExcluded ? (
                  <Checkbox
                    checked={options.includeExcluded === true}
                    onChange={(includeExcluded) => setOptions({ ...options, includeExcluded })}
                    label="Include what you excluded"
                    description={[
                      describeAdded(excluded),
                      back > 0 ? `${countOf(back, 'repository', 'repositories')} you turned off or removed ${back === 1 ? 'comes' : 'come'} back` : '',
                    ].filter(Boolean).join('. ') + '.'}
                  />
                ) : null}
                {hasPlatforms ? (
                  <Checkbox
                    checked={options.includeVideoPlatforms === true}
                    onChange={(includeVideoPlatforms) => setOptions({ ...options, includeVideoPlatforms })}
                    label="Include video platforms"
                    description={`${describeAdded(platforms)}. YouTube, Twitch and others like them start switched off, because they answer every search.`}
                  />
                ) : null}
                {others > 0 ? (
                  <Checkbox
                    checked={options.includeOtherLanguages === true}
                    onChange={(includeOtherLanguages) => setOptions({ ...options, includeOtherLanguages })}
                    label="Switch on other languages"
                    description={`${countOf(others, 'extension')} in languages you did not choose. Each one that is on is asked in every search, which makes searching slower.`}
                  />
                ) : null}
              </div>
            ) : null}

            {leftOut.length > 0 ? <p className="ext-everything__skipped">Skipped: {leftOut.join(', ')}.</p> : null}
            {offer.settingUp ? (
              <p className="ext-updates__message"><Loader2 size={14} className="spin" aria-hidden /> Your first extensions are still being installed. This can start when they have finished.</p>
            ) : null}
          </>
        ) : null}

        {offer && offer.unread.length > 0 ? (
          <div className="ext-everything__unread">
            <span title={offer.unread.join('\n')}>
              {nothingRead ? '' : `${countOf(offer.unread.length, 'repository', 'repositories')} did not answer, so ${offer.unread.length === 1 ? 'its' : 'their'} extensions are not counted.`}
            </span>
            <Button size="compact" icon={RotateCcw} loading={reading !== null} disabled={reading !== null} onClick={() => void read()}>Try again</Button>
          </div>
        ) : null}
        {problem && !offer ? <Button size="compact" icon={RotateCcw} onClick={() => void read()}>Try again</Button> : null}
      </div>
    </Dialog>
  );
};
