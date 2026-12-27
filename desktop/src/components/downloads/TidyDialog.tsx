import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';
import type { DownloadTidyPlan, DownloadTidyResult } from '../../types/download';
import { Button, Dialog, DialogActions } from '../ui';

const files = (count: number) => `${count.toLocaleString()} file${count === 1 ? '' : 's'}`;
/** More than anyone reads; the count above says how many there are. */
const LISTED = 200;

/**
 * Moves downloads from before one folder per title into today's layout
 * (issue #110). Asked for, never done by itself: every move is shown first,
 * nothing is deleted, and the answer has an Undo.
 */
export const TidyDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [plan, setPlan] = useState<DownloadTidyPlan | null>(null);
  const [done, setDone] = useState<{ result: DownloadTidyResult; undone: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void window.cloudstream?.getTidyPlan().then(setPlan, () => setError('The download folder could not be read.'));
  }, []);

  const run = async (undone: boolean) => {
    setBusy(true);
    setError(null);
    try {
      const result = await (undone ? window.cloudstream?.undoTidyDownloads() : window.cloudstream?.tidyDownloads());
      if (result) setDone({ result, undone });
    } catch {
      setError('Something went wrong. Files that were not moved are where they were.');
    }
    setBusy(false);
  };

  const count = plan?.moves.length ?? 0;
  const left = plan && [
    plan.torrents > 0 && `Files from torrents (${plan.torrents}) keep their own names, which the torrent needs.`,
    plan.elsewhere > 0 && `Files outside the download folder (${plan.elsewhere}) stay there.`,
  ].filter(Boolean);
  const said = done
    ? done.undone
      ? `${files(done.result.moved)} put back.`
      : `${files(done.result.moved)} moved.`
    : !plan
      ? error ? undefined : 'Looking at your downloads…'
      : count === 0
        ? 'Every download is in its title’s folder already.'
        : `${files(count)} will move into one folder for each title, with their subtitles. Nothing is deleted.`;

  return (
    <Dialog
      title="Tidy folders"
      description={said}
      size="lg"
      dismissable={!busy}
      onClose={onClose}
      step={done ? 'done' : 'plan'}
      footer={
        <DialogActions>
          {done && !done.undone && done.result.moved > 0 && <Button disabled={busy} onClick={() => void run(true)}>Undo</Button>}
          {!done && count > 0 ? (
            <>
              <Button disabled={busy} onClick={onClose}>Cancel</Button>
              <Button variant="prominent" disabled={busy} onClick={() => void run(false)}>{busy ? 'Moving…' : `Move ${files(count)}`}</Button>
            </>
          ) : (
            <Button variant="prominent" disabled={busy} onClick={onClose}>{busy ? 'Putting back…' : 'Done'}</Button>
          )}
        </DialogActions>
      }
    >
      {error && <p role="alert">{error}</p>}
      {!done && count > 0 && (
        <ul className="tidy-list" tabIndex={0} aria-label="What moves where">
          {plan!.moves.slice(0, LISTED).map(({ id, from, to }) => (
            <li key={id}>
              <span className="tidy-list__from" title={from}>{from}</span>
              <span className="tidy-list__to" title={to}><ArrowRight size={13} aria-label="to" /> {to}</span>
            </li>
          ))}
          {count > LISTED && <li className="tidy-list__from">and {files(count - LISTED)} more</li>}
        </ul>
      )}
      {!done && left?.map((line) => <p key={String(line)} className="tidy-list__note">{line}</p>)}
      {done && done.result.stayed.length > 0 && (
        <p className="tidy-list__note">
          {files(done.result.stayed.length)} stayed, probably because {done.result.stayed.length === 1 ? 'it is' : 'they are'} open: {done.result.stayed.slice(0, 5).join(', ')}{done.result.stayed.length > 5 ? '…' : ''}
        </p>
      )}
    </Dialog>
  );
};
