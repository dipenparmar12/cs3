import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ChevronDown, ChevronLeft, ChevronRight, FolderOpen, GitMerge, Loader2, Replace, RotateCw, Undo2 } from 'lucide-react';
import type { BackupAnalysis, BackupFileInfo, BackupOverview, BackupSectionAnalysis, RestoreSummary } from '../../types/backup';
import { backupClient } from '../../utils/backupClient';
import { describeError } from '../../utils/errors';
import { formatBytes } from '../../utils/format';
import { Button, Checkbox, ChoiceCards, Dialog, DialogActions, RadioGroup } from '../ui';
import { CategoryPicker } from './CategoryPicker';
import { Say } from './Say';
import {
  actionLabel,
  buildPlan,
  changeWords,
  countsFor,
  defaultSelection,
  isRestorable,
  offered,
  openQuestions,
  preview,
  reasonWords,
  removedHere,
  systemName,
  totalsOf,
  type RestoreChoices,
} from './restoreModel';
import './dataCare.css';

const when = (at: number) =>
  at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'an unknown date';
const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const names = (list: string[], count: number) =>
  list.slice(0, 4).join(', ') + (count > Math.min(4, list.length) ? ` and ${(count - Math.min(4, list.length)).toLocaleString()} more` : '');

/**
 * Settings → Storage → "Restore", and the first run's way back.
 *
 * Two screens: which backup, and what happens. The second answers one question
 * (keep what is here and add, or make it match) and shows, before anything
 * changes, what that comes to in numbers and names. Whatever needs no decision
 * is decided by the merge itself; settings that differ are one question for
 * all of them, with each behind one press.
 *
 * On the first run there is nothing here worth weighing against the backup, so
 * that question is not asked either.
 */
export const RestoreDialog: React.FC<{
  onClose: () => void;
  firstRun?: boolean;
  /** Opens on this backup instead of the list. */
  file?: string;
  /** The first run is over once something was restored. */
  onRestored?: () => void;
}> = ({ onClose, firstRun = false, file, onRestored }) => {
  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [analysis, setAnalysis] = useState<BackupAnalysis | null>(null);
  const [choices, setChoices] = useState<RestoreChoices | null>(null);
  const [summary, setSummary] = useState<{ result: RestoreSummary; undone: boolean } | null>(null);
  const [busy, setBusy] = useState<string | null>(file ? 'Reading the backup…' : null);
  const [error, setError] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);

  const work = useCallback(async (words: string, run: () => Promise<void>) => {
    setBusy(words);
    setError(null);
    try {
      await run();
    } catch (err) {
      setError(describeError(err));
    } finally {
      setBusy(null);
    }
  }, []);

  const look = useCallback(
    (path?: string) =>
      work('Reading the backup…', async () => {
        const answer = await backupClient.inspect(path);
        if (answer?.cancelled) return;
        if (!answer?.analysis) {
          setError(answer?.error ?? 'That file could not be read.');
          return;
        }
        setAnalysis(answer.analysis);
        setChoices({
          mode: firstRun ? 'merge' : 'smart',
          selected: defaultSelection(answer.analysis),
          settings: 'local',
          items: {},
          bringBack: false,
        });
      }),
    [firstRun, work]
  );

  useEffect(() => {
    void backupClient.overview()?.then((answer) => {
      if (answer.overview) setOverview(answer.overview);
      else setError(answer.error ?? 'What is here could not be read.');
    });
    if (file) void look(file);
  }, [file, look]);

  const finished = (result: RestoreSummary | undefined, undone = false) => {
    if (!result?.ok) {
      setError(result?.error ?? 'The app did not answer.');
      return;
    }
    setSummary({ result, undone });
    if (!undone) onRestored?.();
  };
  const restore = () =>
    analysis && choices
      ? work('Saving a copy of what is here, then restoring…', async () => finished(await backupClient.restore(analysis.path, buildPlan(choices))))
      : undefined;
  const undo = () => work('Putting back what was here…', async () => finished(await backupClient.undo(), true));
  const finish = () => work('Finishing the restore…', async () => finished(await backupClient.finish()));

  // Each page returns the same `<Dialog>`, so moving between them turns its page and does not open it again.
  if (busy) {
    return (
      <Dialog step="busy" title="Restore a backup" icon={<Archive size={18} />} size="lg" onClose={onClose} dismissable={false}>
        <div className="care-busy" role="status">
          <Loader2 size={18} className="spin" />
          {busy}
        </div>
      </Dialog>
    );
  }
  if (summary) {
    return resultPage({
      ...summary,
      error,
      restarting,
      onUndo: () => void undo(),
      onRestart: () => {
        setRestarting(true);
        void window.cloudstream?.relaunchApp();
      },
      onClose,
    });
  }
  if (analysis && choices) {
    return reviewPage({
      analysis,
      choices,
      setChoices,
      firstRun,
      error,
      onBack: () => {
        setAnalysis(null);
        setError(null);
      },
      onRestore: () => void restore(),
      onClose,
    });
  }
  return choosePage({
    overview,
    firstRun,
    error,
    onChoose: (path) => void look(path),
    onUndo: () => void undo(),
    onFinish: () => void finish(),
    onLeave: () =>
      void work('One moment…', async () => {
        await backupClient.dismissInterrupted();
        const answer = await backupClient.overview();
        if (answer?.overview) setOverview(answer.overview);
      }),
    onClose,
  });
};

// --- which backup ------------------------------------------------------------

interface ChoosePage {
  overview: BackupOverview | null;
  firstRun: boolean;
  error: string | null;
  onChoose: (path?: string) => void;
  onUndo: () => void;
  onFinish: () => void;
  onLeave: () => void;
  onClose: () => void;
}

function choosePage({ overview, firstRun, error, onChoose, onUndo, onFinish, onLeave, onClose }: ChoosePage): React.ReactElement {
  const cut = overview?.interrupted;
  return (
    <Dialog
      step="choose"
      title="Restore a backup"
      description="Choose one. You see what it would change before anything does."
      icon={<Archive size={18} />}
      size="lg"
      onClose={onClose}
      footer={
        <DialogActions
          start={
            overview?.undoAt && !cut && !firstRun ? (
              <Button variant="ambient" size="compact" icon={Undo2} onClick={onUndo} title={`What was here on ${when(overview.undoAt)}`}>
                Undo the last restore
              </Button>
            ) : undefined
          }
        >
          <Button onClick={onClose}>Cancel</Button>
          <Button icon={FolderOpen} onClick={() => onChoose()}>
            Choose a file…
          </Button>
        </DialogActions>
      }
    >
      <div className="care">
        {error && <Say tone="bad">{error}</Say>}
        {cut && (
          <Say tone="warn">
            <strong>The last {cut.kind === 'undo' ? 'undo' : 'restore'} was cut off before it was done.</strong>
            <br />
            {cut.canFinish ? 'Finish it, or put back what was here before it.' : 'Its file is gone, so it cannot be finished.'}
            <div className="care-row">
              {cut.canFinish && (
                <Button size="compact" variant="prominent" onClick={onFinish}>
                  Finish it
                </Button>
              )}
              {cut.kind === 'restore' && overview?.undoAt && (
                <Button size="compact" onClick={onUndo}>
                  Undo it
                </Button>
              )}
              <Button size="compact" variant="ambient" onClick={onLeave}>
                Leave it as it is
              </Button>
            </div>
          </Say>
        )}
        {!overview && !error && (
          <p role="status">
            <Loader2 size={14} className="spin" /> Looking for backups…
          </p>
        )}
        {overview &&
          (overview.files.length === 0 ? (
            <p>There is no backup on this computer yet. If you saved one elsewhere, choose the file.</p>
          ) : (
            <section>
              <h4 className="care-title">On this computer</h4>
              {new Set(overview.files.map((file) => file.profileName ?? '')).size > 1 && (
                <p>Each file holds one profile, and is restored into the profile you are using now.</p>
              )}
              <ul className="care-files">
                {overview.files.map((file) => (
                  <li key={file.path}>
                    <FileRow file={file} onChoose={() => onChoose(file.path)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
      </div>
    </Dialog>
  );
}

const FileRow: React.FC<{ file: BackupFileInfo; onChoose: () => void }> = ({ file, onChoose }) => (
  <Button variant="ambient" className="care-file" onClick={onChoose} title={file.path}>
    <span className="care-file__text">
      <strong>{when(file.createdAt)}</strong>
      <small>
        {[
          reasonWords(file.reason),
          file.profileName && `profile “${file.profileName}”`,
          file.appVersion && `version ${file.appVersion}`,
          formatBytes(file.bytes),
        ]
          .filter(Boolean)
          .join(' · ')}
      </small>
      {file.reason === 'manual' && <small>{fileName(file.path)}</small>}
    </span>
    <ChevronRight size={16} aria-hidden />
  </Button>
);

// --- what happens ------------------------------------------------------------

interface ReviewPage {
  analysis: BackupAnalysis;
  choices: RestoreChoices;
  setChoices: (next: RestoreChoices) => void;
  firstRun: boolean;
  error: string | null;
  onBack: () => void;
  onRestore: () => void;
  onClose: () => void;
}

function reviewPage({ analysis, choices, setChoices, firstRun, error, onBack, onRestore, onClose }: ReviewPage): React.ReactElement {
  const found = preview(analysis, choices);
  const removed = removedHere(analysis, choices);
  const skipped = analysis.sections.filter((section) => !isRestorable(section) && section.status !== 'exportOnly');
  const rows = offered(analysis, choices.mode);
  const replacing = choices.mode === 'replace';
  return (
    <Dialog
      step="review"
      title={`Restore from ${when(analysis.createdAt)}`}
      description={[
        analysis.profileName && `Profile “${analysis.profileName}”`,
        `made by version ${analysis.appVersion} on ${systemName(analysis.platform)}`,
        analysis.withoutKeys && 'without server keys',
      ]
        .filter(Boolean)
        .join(', ')}
      icon={<Archive size={18} />}
      size="lg"
      onClose={onClose}
      onEscape={onBack}
      footer={
        <DialogActions
          start={
            <Button variant="ambient" icon={ChevronLeft} onClick={onBack}>
              Other backups
            </Button>
          }
        >
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant={replacing && found.total.remove > 0 ? 'destructive' : 'prominent'}
            disabled={found.changes === 0}
            onClick={onRestore}
          >
            {actionLabel(found, choices.mode, firstRun)}
          </Button>
        </DialogActions>
      }
    >
      <div className="care">
        {error && <Say tone="bad">{error}</Say>}
        {analysis.newerFormat && (
          <Say tone="warn" quiet>
            A newer version of the app made this backup. What this version does not know is left out.
          </Say>
        )}
        {!firstRun && (
          <ChoiceCards
            label="How to restore"
            value={replacing ? 'replace' : 'smart'}
            onChange={(mode) => setChoices({ ...choices, mode })}
            options={[
              {
                value: 'smart',
                label: 'Merge',
                icon: <GitMerge size={16} />,
                hint: 'Keeps everything here and adds what only the backup has. Where both changed, the later change counts.',
              },
              {
                value: 'replace',
                label: 'Replace',
                icon: <Replace size={16} />,
                hint: 'Makes this app match the backup. What is here and not in the backup is removed.',
              },
            ]}
          />
        )}
        <Questions analysis={analysis} choices={choices} setChoices={setChoices} />

        {removed.count > 0 && (
          <Checkbox
            checked={choices.bringBack}
            onChange={(bringBack) => setChoices({ ...choices, bringBack })}
            label={`Bring back ${removed.count === 1 ? 'one thing' : `${removed.count.toLocaleString()} things`} you removed`}
            description={`${names(removed.names, removed.count)}. Removed here after this backup was made.`}
          />
        )}

        <section aria-live="polite">
          <h4 className="care-title">What changes</h4>
          {found.changes === 0 ? (
            <p>
              {choices.selected.size === 0
                ? 'Nothing is chosen.'
                : removed.count > 0
                  ? 'Everything else in this backup is already here.'
                  : 'Everything in this backup is already here.'}
            </p>
          ) : (
            <>
              <p className="care-sum">
                {changeWords(found.total)}
                {found.total.same > 0 && `. ${found.total.same === 1 ? '1 more is' : `${found.total.same.toLocaleString()} more are`} the same here already`}.
              </p>
              <ul className="care-changes">
                {found.lines.map((line) => (
                  <li key={line.id}>
                    <strong>{line.label}</strong>
                    <span>
                      {changeWords(line.counts)}
                      {line.names.length > 0 && line.counts.add > 0 && <small>{names(line.names, line.counts.add)}</small>}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>

        <Categories rows={rows} choices={choices} setChoices={setChoices} />
        {skipped.length > 0 && (
          <p>
            Left out:{' '}
            {skipped.map((section) => `${section.label} (${(section.reason ?? 'not known to this version').replace(/\.$/, '')})`).join('; ')}.
          </p>
        )}
        <p>What is here now is saved first, so you can undo this.</p>
      </div>
    </Dialog>
  );
}

/** Leaving something out: one press away, because most people restore everything. */
const Categories: React.FC<{
  rows: BackupSectionAnalysis[];
  choices: RestoreChoices;
  setChoices: (next: RestoreChoices) => void;
}> = ({ rows, choices, setChoices }) => {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <Button
        className="care-more"
        variant="ambient"
        size="compact"
        icon={open ? ChevronDown : ChevronRight}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Choose what to restore ({rows.filter((row) => choices.selected.has(row.id)).length} of {rows.length})
      </Button>
      {open && (
        <CategoryPicker
          rows={rows.map((section) => ({
            ...section,
            meta: changeWords(countsFor(section, choices)) || (section.backupCount ? 'already here' : 'empty in the backup'),
          }))}
          selected={choices.selected}
          onChange={(selected) => setChoices({ ...choices, selected })}
        />
      )}
    </div>
  );
};

/** Settings both sides have, set differently, with nothing that says which came later. */
const Questions: React.FC<{
  analysis: BackupAnalysis;
  choices: RestoreChoices;
  setChoices: (next: RestoreChoices) => void;
}> = ({ analysis, choices, setChoices }) => {
  const [open, setOpen] = useState(false);
  const asked = openQuestions(analysis, choices);
  if (asked.total === 0) return null;
  const setItem = (sectionId: string, key: string, value: 'local' | 'backup') =>
    setChoices({ ...choices, items: { ...choices.items, [sectionId]: { ...choices.items[sectionId], [key]: value } } });
  return (
    <section>
      <RadioGroup
        inline
        legend={asked.total === 1 ? 'One setting is different in the backup' : `${asked.total} settings are different in the backup`}
        value={choices.settings}
        options={[
          { value: 'local', label: 'Keep mine' },
          { value: 'backup', label: 'Use the backup’s' },
        ]}
        onChange={(settings) => setChoices({ ...choices, settings, items: {} })}
      />
      <Button
        className="care-more"
        variant="ambient"
        size="compact"
        icon={open ? ChevronDown : ChevronRight}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        Choose one by one
      </Button>
      {open && (
        <ul className="care-questions">
          {asked.items.map(({ section, item }) => (
            <li key={`${section.id}/${item.key}`}>
              <span>
                <strong>{item.label}</strong>
              </span>
              <ChoiceCards
                compact
                label={item.label}
                value={(choices.items[section.id]?.[item.key] ?? choices.settings) === 'backup' ? 'backup' : 'local'}
                onChange={(value) => setItem(section.id, item.key, value)}
                options={[
                  // Two long lists can read the same in words; then only the side is named.
                  { value: 'local', label: item.current === item.backup ? 'Mine' : `Mine: ${item.current}` },
                  { value: 'backup', label: item.current === item.backup ? 'The backup’s' : `Backup: ${item.backup}` },
                ]}
              />
            </li>
          ))}
          {asked.total > asked.items.length && <li>{asked.total - asked.items.length} more follow the choice above.</li>}
        </ul>
      )}
    </section>
  );
};

// --- afterwards --------------------------------------------------------------

interface ResultPage {
  result: RestoreSummary;
  undone: boolean;
  error: string | null;
  restarting: boolean;
  onUndo: () => void;
  onRestart: () => void;
  onClose: () => void;
}

function resultPage({ result, undone, error, restarting, onUndo, onRestart, onClose }: ResultPage): React.ReactElement {
  const broken = result.sections.filter((row) => row.status === 'failed');
  const failures = result.sections.flatMap((row) => row.failed.map((failure) => ({ ...failure, section: row.label })));
  const notes = result.sections.flatMap((row) => row.notes);
  const words = changeWords(totalsOf(result));
  return (
    <Dialog
      step={undone ? 'undone' : 'result'}
      title={undone ? 'Put back as it was' : broken.length || failures.length ? 'Restored, with exceptions' : 'Restored'}
      icon={<Archive size={18} />}
      size="lg"
      onClose={onClose}
      dismissable={!restarting}
      footer={
        <DialogActions
          start={
            !undone && result.undoAvailable ? (
              <Button variant="ambient" icon={Undo2} disabled={restarting} onClick={onUndo}>
                Undo
              </Button>
            ) : undefined
          }
        >
          <Button variant={result.restartRecommended ? 'default' : 'prominent'} disabled={restarting} onClick={onClose}>
            {result.restartRecommended ? 'Later' : 'Done'}
          </Button>
          {result.restartRecommended && (
            <Button
              variant="prominent"
              icon={RotateCw}
              loading={restarting}
              onClick={onRestart}
            >
              Restart now
            </Button>
          )}
        </DialogActions>
      }
    >
      <div className="care">
        {error && <Say tone="bad">{error}</Say>}
        <Say tone="good">
          <strong>{undone ? 'What was here before the restore is back.' : words ? `${words}.` : 'Everything was already here.'}</strong>
          {result.restartRecommended && (
            <>
              <br />
              Restart the app to use all of it: some settings are read only when it starts.
            </>
          )}
        </Say>
        {notes.length > 0 && (
          <ul className="care-plain">
            {notes.map((note) => (
              <li key={note}>{note}</li>
            ))}
          </ul>
        )}
        {(broken.length > 0 || failures.length > 0) && (
          <section>
            <h4 className="care-title">Not restored</h4>
            <ul className="care-changes">
              {broken.map((row) => (
                <li key={row.id}>
                  <strong>{row.label}</strong>
                  <span>{row.reason ?? 'It could not be written.'}</span>
                </li>
              ))}
              {failures.slice(0, 30).map((failure, index) => (
                <li key={`${failure.section}/${failure.label}/${index}`}>
                  <strong>{failure.label}</strong>
                  <span>{failure.reason}</span>
                </li>
              ))}
            </ul>
            {failures.length > 30 && <p>and {failures.length - 30} more</p>}
          </section>
        )}
      </div>
    </Dialog>
  );
}
