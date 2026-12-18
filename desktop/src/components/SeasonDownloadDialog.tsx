import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { Episode } from '../types/api';
import type { BatchProgress, QualityPolicy } from '../../electron/cs3/batchDownloader';
import type { BatchLanguage, LanguagePolicy } from '../../electron/cs3/batchPlan';
import { Button, Dialog, DialogActions, Select } from './ui';
import { EpisodePicker, LANGUAGE_OPTIONS } from './downloads/EpisodePicker';
import {
  batchEpisodes,
  episodeKey,
  episodeStatuses,
  missingEpisodes,
  type EpisodeDownloadStatus,
} from './downloads/episodeSelection';

/**
 * One decision, then a whole season downloads.
 *
 * Downloading a 100-episode series episode-by-episode means 100 source searches
 * and 100 picks. Here the user chooses a scope, a quality and a language once
 * (or per episode, under Choose episodes); resolution
 * and queueing happen in the main process, so closing this dialog, leaving
 * the page or restarting the app does not abandon the run: it is kept, and
 * Downloads shows it with pause, resume, retry and cancel.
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
  /** Season currently shown in the detail view; the default scope. */
  activeSeason: number;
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
    label: 'This quality, or the closest',
    hint: 'Takes this quality, else the nearest below it, else the nearest above. No episode is left out over quality.',
  },
  {
    value: 'maximum',
    label: 'At most this quality',
    hint: 'Never larger than this. Episodes with only bigger sources are listed as unavailable.',
  },
  {
    value: 'exact',
    label: 'Exactly this quality',
    hint: 'Only this quality. Episodes without it are listed as unavailable, so the series stays consistent.',
  },
  {
    value: 'minimum',
    label: 'At least this quality',
    hint: 'Never smaller than this. Episodes with only smaller sources are listed as unavailable.',
  },
];

const LANGUAGE_POLICIES: { value: LanguagePolicy; label: string; hint: string }[] = [
  {
    value: 'prefer',
    label: 'This language if there is one',
    hint: 'Episodes with no source in this language download in another one, and Downloads says which.',
  },
  {
    value: 'only',
    label: 'Only this language',
    hint: 'Episodes with no source in this language are listed as not found, so you can retry them later.',
  },
];

type Scope = 'season' | 'all' | 'missing' | 'pick';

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
  onClose,
}) => {
  const [scope, setScope] = useState<Scope>('season');
  // "Choose episodes": the picked keys and any per-episode quality.
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [episodeQuality, setEpisodeQuality] = useState<Map<string, number>>(() => new Map());
  const [episodeLanguage, setEpisodeLanguage] = useState<Map<string, BatchLanguage>>(() => new Map());
  const [language, setLanguage] = useState<BatchLanguage>('all');
  const [languagePolicy, setLanguagePolicy] = useState<LanguagePolicy>('prefer');
  const [quality, setQuality] = useState(1080);
  const [policy, setPolicy] = useState<QualityPolicy>('preferred');
  const [skipExisting, setSkipExisting] = useState(true);
  const [progress, setProgress] = useState<BatchProgress | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  // Only while the request is in flight: the run itself goes on without us.
  const [starting, setStarting] = useState(false);
  const batchId = useRef<string | null>(null);
  // This title's episodes as Downloads has them, for badges and "Missing".
  const [statuses, setStatuses] = useState<ReadonlyMap<string, EpisodeDownloadStatus> | null>(null);
  const running = starting || Boolean(progress && !progress.finished);

  const seasonNumbers = useMemo(
    () => [...new Set(episodes.map((e) => e.season ?? 1))].sort((a, b) => a - b),
    [episodes]
  );

  const selected = useMemo(
    () =>
      scope === 'all'
        ? episodes
        : scope === 'pick'
          ? episodes.filter((e) => picked.has(episodeKey(e)))
          : scope === 'missing'
            ? missingEpisodes(episodes, statuses ?? new Map())
            : episodes.filter((e) => (e.season ?? 1) === activeSeason),
    [scope, episodes, activeSeason, picked, statuses]
  );
  const missingCount = useMemo(
    () => (statuses ? missingEpisodes(episodes, statuses).length : null),
    [episodes, statuses]
  );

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

  // Closing never stops a run: it is kept in the main process and listed in
  // Downloads, so Escape and the backdrop close this at any point except the
  // moment the request is in flight.

  if (!open) return null;

  const start = async () => {
    if (!window.cloudstream || selected.length === 0) return;
    setStarting(true);
    setProgress(null);
    setStartError(null);

    const result = await window.cloudstream.startBatchDownload({
      parentUrl,
      title,
      posterUrl,
      providerName,
      mediaType,
      year,
      episodes:
        scope === 'pick'
          ? batchEpisodes(episodes, picked, episodeQuality, episodeLanguage)
          : selected.map((e) => ({
              url: e.url,
              name: e.name,
              season: e.season,
              episode: e.episode,
            })),
      maxResolution: quality || undefined,
      qualityPolicy: quality ? policy : 'preferred',
      language,
      languagePolicy,
      skipExisting,
    }).catch((error: unknown) => ({ ok: false as const, error: String(error), progress: null }));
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

  return (
    /*
      Escape and a backdrop click both close this. They did not, and the only
      exit was the × — while `DeleteDownloadDialog` and `SourcePicker` had both
      done it correctly the whole time, so this was the odd one out rather than
      a considered choice. `role="dialog"` also sat on the *backdrop*, which
      makes the accessible dialog region the whole screen.
    */
    <Dialog
      title={`Download ${
        scope === 'all'
          ? 'entire series'
          : scope === 'pick'
            ? 'episodes'
            : scope === 'missing'
              ? 'missing episodes'
              : `season ${activeSeason}`
      }`}
      icon={<Download size={18} />}
      size={scope === 'pick' ? 'lg' : 'md'}
      onClose={onClose}
      dismissable={!starting}
      footer={
        <DialogActions>
          {progress && !progress.finished ? (
            <>
              <Button variant="ambient" onClick={cancel}>
                Cancel remaining
              </Button>
              <Button onClick={onClose}>Close</Button>
            </>
          ) : (
            <Button onClick={onClose}>{progress?.finished ? 'Done' : 'Cancel'}</Button>
          )}
          {!progress && (
            <Button
              variant="prominent"
              icon={Download}
              loading={running}
              onClick={start}
              disabled={selected.length === 0}
            >
              {running
                ? 'Queueing…'
                : `Download ${selected.length} episode${selected.length === 1 ? '' : 's'}`}
            </Button>
          )}
        </DialogActions>
      }
    >

        {!progress && (
          <>
            <div className="modal__field">
              <span className="modal__label">What to download</span>
              <div className="modal__choices">
                <button
                  className={`btn ${scope === 'season' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setScope('season')}
                  disabled={running}
                >
                  Season {activeSeason}
                  <em>
                    {episodes.filter((e) => (e.season ?? 1) === activeSeason).length} episodes
                  </em>
                </button>
                <button
                  className={`btn ${scope === 'all' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setScope('all')}
                  disabled={running || seasonNumbers.length < 2}
                  title={
                    seasonNumbers.length < 2
                      ? 'This title has only one season'
                      : `${seasonNumbers.length} seasons`
                  }
                >
                  All seasons
                  <em>{episodes.length} episodes</em>
                </button>
                <button
                  className={`btn ${scope === 'missing' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => setScope('missing')}
                  disabled={running || missingCount === null}
                  title="Every episode not downloaded and not on its way, failed ones included"
                >
                  Missing episodes
                  <em>{missingCount === null ? 'checking Downloads…' : `${missingCount} episodes`}</em>
                </button>
                <button
                  className={`btn ${scope === 'pick' ? 'btn-primary' : 'btn-secondary'}`}
                  onClick={() => {
                    // Starts from the active season ticked, the commonest pick.
                    if (scope !== 'pick' && picked.size === 0) {
                      setPicked(
                        new Set(episodes.filter((e) => (e.season ?? 1) === activeSeason).map((e) => episodeKey(e)))
                      );
                    }
                    setScope('pick');
                  }}
                  disabled={running}
                >
                  Choose episodes
                  <em>{scope === 'pick' ? `${picked.size} selected` : 'any season, any quality'}</em>
                </button>
              </div>
            </div>

            {scope === 'pick' && (
              <EpisodePicker
                episodes={episodes}
                activeSeason={activeSeason}
                selected={picked}
                onSelectedChange={setPicked}
                quality={episodeQuality}
                onQualityChange={setEpisodeQuality}
                language={episodeLanguage}
                onLanguageChange={setEpisodeLanguage}
                statuses={statuses ?? undefined}
                disabled={running}
              />
            )}

            <div className="modal__field">
              <span className="modal__label">{scope === 'pick' ? 'Default quality' : 'Quality'}</span>
              <div className="modal__choices modal__choices--wrap">
                {QUALITIES.map((q) => (
                  <button
                    key={q.value}
                    className={`btn ${quality === q.value ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setQuality(q.value)}
                    disabled={running}
                  >
                    {q.label}
                  </button>
                ))}
              </div>
              {quality === 0 ? (
                <p className="modal__hint">The best ranked source of the highest quality is taken.</p>
              ) : (
                <>
                  <Select
                    size="compact"
                    aria-label="How strict the quality is"
                    value={policy}
                    disabled={running}
                    onChange={(e) => setPolicy(e.target.value as QualityPolicy)}
                    options={POLICIES.map((p) => ({ value: p.value, label: p.label }))}
                  />
                  <p className="modal__hint">{POLICIES.find((p) => p.value === policy)?.hint}</p>
                </>
              )}
            </div>

            <div className="modal__field">
              <span className="modal__label">{scope === 'pick' ? 'Default language' : 'Language'}</span>
              <div className="modal__inline">
                <Select
                  size="compact"
                  aria-label="Audio language"
                  value={language}
                  disabled={running}
                  onChange={(e) => setLanguage(e.target.value as BatchLanguage)}
                  options={LANGUAGE_OPTIONS}
                />
                {language !== 'all' && (
                  <Select
                    size="compact"
                    aria-label="How strict the language is"
                    value={languagePolicy}
                    disabled={running}
                    onChange={(e) => setLanguagePolicy(e.target.value as LanguagePolicy)}
                    options={LANGUAGE_POLICIES.map((p) => ({ value: p.value, label: p.label }))}
                  />
                )}
              </div>
              <p className="modal__hint">
                {language === 'all'
                  ? 'The best ranked source is taken, whatever its language.'
                  : `${LANGUAGE_POLICIES.find((p) => p.value === languagePolicy)?.hint} The language is read from each release's name.`}
              </p>
            </div>

            <label className="modal__check">
              <input
                type="checkbox"
                checked={skipExisting}
                onChange={(e) => setSkipExisting(e.target.checked)}
                disabled={running}
              />
              Skip episodes already downloaded or in Downloads
            </label>
            {startError && (
              <p className="modal__hint" role="alert" style={{ color: 'var(--status-error)' }}>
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
                You can close this. Episodes are looked up two at a time, and each joins Downloads once its source is
                found. Downloads fetches three at a time, starts the next as one finishes, and shows the run with
                pause, retry and cancel.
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
