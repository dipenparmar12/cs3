import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, AlertTriangle, CheckCircle2, Minus } from 'lucide-react';
import type { Episode } from '../types/api';
import type { BatchProgress, QualityPolicy } from '../../electron/cs3/batchDownloader';
import type { BatchLanguage, LanguagePolicy } from '../../electron/cs3/batchPlan';
import { Button, Checkbox, Dialog, DialogActions, FormField, Select } from './ui';
import { EpisodePicker, LANGUAGE_OPTIONS } from './downloads/EpisodePicker';
import { InfoHint } from './settings/InfoHint';
import { DOWNLOAD_CONCURRENCY_OPTIONS } from '../../electron/download/concurrency';
import {
  batchEpisodes,
  episodeKey,
  episodeStatuses,
  initialSelection,
  type EpisodeDownloadStatus,
} from './downloads/episodeSelection';

/**
 * The series download panel: every season, every episode, one press.
 *
 * Opened by a series' own Download button (the season on screen ticked) and
 * by each episode row's download button (that episode ticked). Seasons fold
 * with a checkbox each; an episode shows its name, date and synopsis, and can
 * take its own resolution and language over the defaults at the top. "Download
 * all with defaults" queues every episode of every season in one press.
 *
 * Downloading a 100-episode series episode by episode means 100 source
 * searches and 100 picks. Here resolution and queueing happen in the main
 * process, so minimising or closing this panel, leaving the page or
 * restarting the app does not abandon the run: it is kept, the floating
 * Bulk downloads window (downloads/BatchTray.tsx) follows it on every screen,
 * and Downloads shows it with pause, resume, retry and cancel. How many transfers run at once is the Downloads at once
 * setting, set here too.
 */

interface SeasonDownloadDialogProps {
  open: boolean;
  title: string;
  parentUrl: string;
  posterUrl?: string;
  providerName?: string;
  mediaType?: string;
  year?: number;
  episodes: Episode[];
  /** Season shown in the detail view: opened and ticked when the panel opens. */
  activeSeason: number;
  /** Opened from an episode row: only this episode (an `episodeKey`) is ticked. */
  initialEpisodeKey?: string;
  onClose: () => void;
}

const QUALITIES = [
  { value: 2160, label: '4K (2160p)' },
  { value: 1080, label: 'Full HD (1080p)' },
  { value: 720, label: 'HD (720p)' },
  { value: 480, label: 'SD (480p)' },
  { value: 0, label: 'Best available' },
];

const POLICIES: { value: QualityPolicy; label: string; hint: string }[] = [
  {
    value: 'preferred',
    label: 'This or the closest',
    hint: 'Takes this quality, else the nearest below it, else the nearest above. No episode is left out over quality.',
  },
  {
    value: 'maximum',
    label: 'At most this',
    hint: 'Never larger than this. Episodes with only bigger sources are listed as unavailable.',
  },
  {
    value: 'exact',
    label: 'Exactly this',
    hint: 'Only this quality. Episodes without it are listed as unavailable, so the series stays consistent.',
  },
  {
    value: 'minimum',
    label: 'At least this',
    hint: 'Never smaller than this. Episodes with only smaller sources are listed as unavailable.',
  },
];

const LANGUAGE_POLICIES: { value: LanguagePolicy; label: string; hint: string }[] = [
  {
    value: 'prefer',
    label: 'Prefer this language',
    hint: 'Episodes with no source in this language download in another one, and Downloads says which.',
  },
  {
    value: 'only',
    label: 'Only this language',
    hint: 'Episodes with no source in this language are listed as not found, so you can retry them later.',
  },
];

export const SeasonDownloadDialog: React.FC<SeasonDownloadDialogProps> = ({
  open,
  title,
  parentUrl,
  posterUrl,
  providerName,
  mediaType,
  year,
  episodes,
  activeSeason,
  initialEpisodeKey,
  onClose,
}) => {
  // Mounted afresh for each opening (the detail page keys it), so the ticks
  // always start from where it was opened.
  const [picked, setPicked] = useState<Set<string>>(() =>
    initialSelection(episodes, { season: activeSeason, episodeKey: initialEpisodeKey })
  );
  const [episodeQuality, setEpisodeQuality] = useState<Map<string, number>>(() => new Map());
  const [episodeLanguage, setEpisodeLanguage] = useState<Map<string, BatchLanguage>>(() => new Map());
  const [language, setLanguage] = useState<BatchLanguage>('all');
  const [languagePolicy, setLanguagePolicy] = useState<LanguagePolicy>('prefer');
  const [quality, setQuality] = useState(1080);
  const [policy, setPolicy] = useState<QualityPolicy>('preferred');
  const [skipExisting, setSkipExisting] = useState(true);
  const [concurrency, setConcurrency] = useState<number | null>(null);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  // Only while the request is in flight: the run itself goes on without us.
  const [starting, setStarting] = useState(false);
  const batchId = useRef<string | null>(null);
  // This title's episodes as Downloads has them, for badges and "Missing only".
  const [statuses, setStatuses] = useState<ReadonlyMap<string, EpisodeDownloadStatus> | null>(null);
  const running = starting || Boolean(progress && !progress.finished);
  const focusSeason = useMemo(() => {
    const own = initialEpisodeKey ? Number(initialEpisodeKey.split(':')[0]) : NaN;
    return Number.isFinite(own) ? own : activeSeason;
  }, [initialEpisodeKey, activeSeason]);

  const seasonCount = useMemo(() => new Set(episodes.map((e) => e.season ?? 1)).size, [episodes]);

  useEffect(() => {
    if (!window.cloudstream || !open) return;
    // Every batch reports on one channel; follow only the one started here.
    return window.cloudstream.onBatchProgress((next) => {
      if (next.batchId === batchId.current) setProgress(next);
    });
  }, [open]);

  useEffect(() => {
    const api = window.cloudstream;
    if (!api || !open) return;
    let live = true;
    const read = (tasks: Parameters<typeof episodeStatuses>[0]) => {
      if (live) setStatuses(episodeStatuses(tasks, parentUrl));
    };
    api.getDownloadQueue().then(read).catch(() => undefined);
    const off = api.onDownloadProgress(read);
    return () => {
      live = false;
      off();
    };
  }, [open, parentUrl]);

  useEffect(() => {
    const api = window.cloudstream;
    if (!api?.getDownloadConcurrency || !open) return;
    let live = true;
    api
      .getDownloadConcurrency()
      .then((reply) => {
        if (live && reply.ok) setConcurrency(reply.concurrency);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open]);

  if (!open) return null;

  const changeConcurrency = async (value: number) => {
    setConcurrency(value);
    const reply = await window.cloudstream?.setDownloadConcurrency?.(value).catch(() => null);
    // The main process clamps it; show what it kept.
    if (reply?.ok) setConcurrency(reply.concurrency);
  };

  /**
   * `everything` is "Download all with defaults": every episode of every
   * season, with the defaults above and no per-episode choice.
   */
  const start = async (everything: boolean) => {
    if (!window.cloudstream) return;
    const list = everything
      ? batchEpisodes(episodes, new Set(episodes.map((e) => episodeKey(e))), new Map(), new Map<string, BatchLanguage>())
      : batchEpisodes(episodes, picked, episodeQuality, episodeLanguage);
    if (list.length === 0) return;
    setStarting(true);
    setProgress(null);
    setStartError(null);

    const result = await window.cloudstream
      .startBatchDownload({
        parentUrl,
        title,
        posterUrl,
        providerName,
        mediaType,
        year,
        episodes: list,
        maxResolution: quality || undefined,
        qualityPolicy: quality ? policy : 'preferred',
        language,
        languagePolicy,
        skipExisting,
      })
      .catch((error: unknown) => ({ ok: false as const, error: String(error), progress: null }));
    setStarting(false);
    if (result.ok && result.progress) {
      batchId.current = result.progress.batchId;
      setProgress(result.progress);
    } else {
      setStartError(result.error || 'The download could not be started.');
    }
  };

  const cancel = async () => {
    if (progress?.batchId && window.cloudstream) {
      await window.cloudstream.cancelBatchDownload(progress.batchId);
    }
  };

  const percent = progress?.total ? (progress.resolved / progress.total) * 100 : 0;

  const qualityName = QUALITIES.find((q) => q.value === quality)?.label ?? 'Best available';
  const languageName = LANGUAGE_OPTIONS.find((l) => l.value === language)?.label ?? 'Any language';

  return (
    <Dialog
      title="Download episodes"
      description={`${title} · ${seasonCount === 1 ? '1 season' : `${seasonCount} seasons`} · ${
        episodes.length === 1 ? '1 episode' : `${episodes.length} episodes`
      }`}
      icon={<Download size={18} />}
      size="xl"
      className="bulk-download"
      onClose={onClose}
      dismissable={!starting}
      footer={
        <DialogActions
          start={
            !progress ? (
              <Checkbox
                label="Skip episodes already downloaded or in Downloads"
                checked={skipExisting}
                onChange={setSkipExisting}
                disabled={running}
              />
            ) : null
          }
        >
          {progress && !progress.finished ? (
            <>
              <Button variant="ambient" onClick={cancel}>
                Cancel remaining
              </Button>
              <Button
                variant="prominent"
                icon={Minus}
                onClick={onClose}
                title="Keep downloading in a small window in the corner while you use the app"
              >
                Minimise
              </Button>
            </>
          ) : (
            <Button onClick={onClose}>{progress?.finished ? 'Done' : 'Cancel'}</Button>
          )}
          {!progress && episodes.length > 1 && (
            <Button
              onClick={() => start(true)}
              disabled={running}
              title={`Every episode of ${seasonCount === 1 ? 'the season' : `all ${seasonCount} seasons`}, at ${qualityName}, ${languageName}. Per-episode choices are not used.`}
            >
              Download all {episodes.length} with defaults
            </Button>
          )}
          {!progress && (
            <Button
              variant="prominent"
              icon={Download}
              loading={running}
              onClick={() => start(false)}
              disabled={picked.size === 0}
            >
              {running
                ? 'Queueing…'
                : picked.size === 0
                  ? 'Select an episode'
                  : `Download ${picked.size} selected`}
            </Button>
          )}
        </DialogActions>
      }
    >
        {!progress && (
          <>
            <section className="bulk-download__defaults" aria-label="Defaults for every episode">
              <div className="bulk-download__head">
                <h3 className="bulk-download__heading">Defaults for every episode</h3>
                <InfoHint label="About these defaults">
                  {quality === 0
                    ? 'Best available takes the best ranked source of the highest quality there is.'
                    : POLICIES.find((p) => p.value === policy)?.hint}{' '}
                  {language === 'all'
                    ? 'Any language takes the best source whatever its language.'
                    : `${LANGUAGE_POLICIES.find((p) => p.value === languagePolicy)?.hint} The language is read from each release's name.`}{' '}
                  An episode's own quality or language, set in its row, wins over these. Downloads at once is the
                  same setting as in Settings, Downloads, and applies to everything in Downloads.
                </InfoHint>
              </div>
              <div className="bulk-download__grid">
                <FormField label="Resolution">
                  {(control) => (
                    <Select
                      {...control}
                      size="compact"
                      value={String(quality)}
                      disabled={running}
                      onChange={(e) => setQuality(Number(e.target.value))}
                      options={QUALITIES.map((q) => ({ value: String(q.value), label: q.label }))}
                    />
                  )}
                </FormField>
                {quality !== 0 && (
                  <FormField label="Quality rule">
                    {(control) => (
                      <Select
                        {...control}
                        size="compact"
                        value={policy}
                        disabled={running}
                        onChange={(e) => setPolicy(e.target.value as QualityPolicy)}
                        options={POLICIES.map((p) => ({ value: p.value, label: p.label }))}
                      />
                    )}
                  </FormField>
                )}
                <FormField label="Language">
                  {(control) => (
                    <Select
                      {...control}
                      size="compact"
                      value={language}
                      disabled={running}
                      onChange={(e) => setLanguage(e.target.value as BatchLanguage)}
                      options={LANGUAGE_OPTIONS}
                    />
                  )}
                </FormField>
                {language !== 'all' && (
                  <FormField label="Language rule">
                    {(control) => (
                      <Select
                        {...control}
                        size="compact"
                        value={languagePolicy}
                        disabled={running}
                        onChange={(e) => setLanguagePolicy(e.target.value as LanguagePolicy)}
                        options={LANGUAGE_POLICIES.map((p) => ({ value: p.value, label: p.label }))}
                      />
                    )}
                  </FormField>
                )}
                <FormField label="Downloads at once">
                  {(control) => (
                    <Select
                      {...control}
                      size="compact"
                      value={concurrency === null ? '' : String(concurrency)}
                      disabled={concurrency === null}
                      onChange={(e) => void changeConcurrency(Number(e.target.value))}
                      options={concurrency === null ? [{ value: '', label: '…' }] : DOWNLOAD_CONCURRENCY_OPTIONS}
                    />
                  )}
                </FormField>
              </div>
            </section>

            <EpisodePicker
              episodes={episodes}
              activeSeason={focusSeason}
              focusKey={initialEpisodeKey}
              selected={picked}
              onSelectedChange={setPicked}
              quality={episodeQuality}
              onQualityChange={setEpisodeQuality}
              language={episodeLanguage}
              onLanguageChange={setEpisodeLanguage}
              defaults={{ quality, language }}
              statuses={statuses ?? undefined}
              disabled={running}
            />

            {startError && (
              <p className="ui-field__error" role="alert">
                {startError}
              </p>
            )}
          </>
        )}

        {progress && (
          <div className="modal__progress">
            <div className="modal__progress-bar">
              <div style={{ width: `${percent}%` }} />
            </div>
            <div className="modal__progress-text">
              {progress.finished ? (
                <>
                  <CheckCircle2 size={15} style={{ color: 'var(--status-success)' }} />
                  {progress.cancelled ? 'Cancelled. ' : 'Finished. '}
                  Queued {progress.queued}
                  {progress.skipped > 0 && `, skipped ${progress.skipped}`}
                  {progress.failed > 0 && `, failed ${progress.failed}`}.
                </>
              ) : (
                <>
                  <Loader2 className="spin" size={15} />
                  {progress.status === 'paused' ? 'Paused at' : 'Finding sources:'} {progress.resolved} of{' '}
                  {progress.total}
                  {progress.currentEpisode && `, now ${progress.currentEpisode}`}
                </>
              )}
            </div>
            {!progress.finished && (
              <p className="modal__hint">
                Minimise to keep using the app: the run carries on in a small window in the corner. Each episode
                joins Downloads once its source is found, {concurrency ?? 3} at a time.
              </p>
            )}

            {progress.notes.length > 0 && (
              <details className="modal__failures">
                <summary>
                  {progress.notes.length} episode{progress.notes.length === 1 ? '' : 's'} in another language
                </summary>
                <ul>
                  {progress.notes.map((n) => (
                    <li key={n.key}>
                      <strong>{n.episode}</strong> — {n.note}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            {progress.failures.length > 0 && (
              <details className="modal__failures">
                <summary>
                  <AlertTriangle size={14} /> {progress.failures.length} episode
                  {progress.failures.length === 1 ? '' : 's'} not queued
                </summary>
                <ul>
                  {progress.failures.map((f, i) => (
                    <li key={i}>
                      <strong>{f.episode}</strong> — {f.reason}
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
        )}

    </Dialog>
  );
};
