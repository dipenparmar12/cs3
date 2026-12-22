import React, { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Button, Dialog, DialogActions, Input } from '../ui';
import { InfoHint } from '../settings/InfoHint';

/**
 * Adding a repository by its address — a deliberate act, so a dialog.
 *
 * It used to be a URL bar across the top of the screen, which made a catalogue
 * read as a configuration screen and put the rarest action above every
 * repository. Look first is offered beside Add because looking costs one
 * fetch and keeping it is a commitment; neither installs anything.
 */
export const AddRepositoryDialog: React.FC<{
  knownAddresses: string[];
  /** Reads its list; answers with what went wrong, or null when it can be shown. */
  onLook(url: string): Promise<string | null>;
  onAdd(url: string): void;
  onClose(): void;
}> = ({ knownAddresses, onLook, onAdd, onClose }) => {
  const [url, setUrl] = useState('');
  const value = url.trim();
  const [looking, setLooking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const look = async () => {
    setProblem(null);
    setLooking(true);
    const failed = await onLook(value);
    if (!failed) return onClose();
    setLooking(false);
    setProblem(failed);
  };
  const [directory, setDirectory] = useState<{ addresses: string[]; stale: boolean }>();
  useEffect(() => {
    let live = true;
    void window.cloudstream?.discoverRepositories().then(result => {
      if (live) setDirectory(result);
    }).catch(() => { if (live) setDirectory({ addresses: [], stale: true }); });
    return () => { live = false; };
  }, []);
  const canonical = (address: string) => address.replace('/refs/heads/', '/').replace(/\/$/, '');
  const known = new Set(knownAddresses.map(canonical));
  const suggestions = directory?.addresses.filter(address => !known.has(canonical(address))) ?? [];

  return (
    <Dialog
      size="sm"
      icon={<Plus size={18} />}
      title="Add a repository"
      description="Its extensions are written by other people. Add only repositories you trust; on Windows they run in a sandbox that keeps them away from your files."
      onClose={onClose}
      footer={
        <DialogActions>
          <Button variant="ambient" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={!value}
            loading={looking}
            onClick={() => void look()}
          >
            Look first
          </Button>
          <Button
            variant="prominent"
            disabled={!value}
            onClick={() => {
              onAdd(value);
              onClose();
            }}
          >
            Add
          </Button>
        </DialogActions>
      }
    >
      <form
        className="add-repository"
        onSubmit={(event) => {
          event.preventDefault();
          if (!value) return;
          onAdd(value);
          onClose();
        }}
      >
        <label className="add-repository__label" htmlFor="add-repository-url">
          Repository address
          <InfoHint label="Which addresses work">
            A repository link, a project page or a shortcode. There is no fixed place a plugin
            list lives, so the usual branches and file names are tried for you. Adding keeps it
            in your list (and in backups); nothing is installed until you choose extensions.
          </InfoHint>
        </label>
        <Input
          id="add-repository-url"
          type="text"
          inputMode="url"
          autoFocus
          value={url}
          placeholder="https://example.com/repo.json"
          onChange={(event) => {
            setUrl(event.target.value);
            setProblem(null);
          }}
        />
        {problem ? <p className="ext-error" role="alert">Nothing could be read from that address ({problem.trim()}).</p> : null}
      </form>
      {suggestions.length > 0 && (
        <label>
          From the CloudStream community directory
          <select className="input" value={suggestions.includes(value) ? value : ''} onChange={event => setUrl(event.target.value)}>
            <option value="">Choose a repository</option>
            {suggestions.map(address => <option key={address} value={address}>{address}</option>)}
          </select>
        </label>
      )}
      <div role="status">
        {!directory && <p className="muted">Checking the community directory…</p>}
        {directory?.stale && (
          <p className="muted">{suggestions.length
            ? 'Showing saved suggestions. The community directory could not be refreshed.'
            : 'The community directory is unavailable. You can still enter an address.'}</p>
        )}
      </div>
    </Dialog>
  );
};
