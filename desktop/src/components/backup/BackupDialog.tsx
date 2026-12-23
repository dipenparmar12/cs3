import React, { useEffect, useState } from 'react';
import { Archive, Loader2 } from 'lucide-react';
import type { BackupOverview, BackupSaveResult } from '../../types/backup';
import { backupClient } from '../../utils/backupClient';
import { describeError } from '../../utils/errors';
import { formatBytes } from '../../utils/format';
import { Button, Checkbox, Dialog, DialogActions } from '../ui';
import { CategoryPicker } from './CategoryPicker';
import { Say } from './Say';
import './dataCare.css';

/**
 * Settings → Storage → "Back up".
 *
 * Everything is ticked: the common case is one press and a place to save it.
 * Two things are said out loud, because nobody finds them out in time
 * otherwise: that keys in the file can be read by anyone who has it, and what
 * a backup does not hold.
 */
export const BackupDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const [overview, setOverview] = useState<BackupOverview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [withKeys, setWithKeys] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<BackupSaveResult | null>(null);

  useEffect(() => {
    let active = true;
    void backupClient.overview()?.then((answer) => {
      if (!active) return;
      if (!answer.overview) {
        setError(answer.error ?? 'What is here could not be read.');
        return;
      }
      setOverview(answer.overview);
      setSelected(new Set(answer.overview.categories.map((category) => category.id)));
    });
    return () => {
      active = false;
    };
  }, []);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const every = overview?.categories.every((category) => selected.has(category.id));
      const result = await backupClient.save({ ...(every ? {} : { only: [...selected] }), withoutKeys: !withKeys });
      if (result?.cancelled) return;
      if (result?.ok) setSaved(result);
      else setError(result?.error ?? 'The backup could not be saved.');
    } catch (err) {
      setError(describeError(err));
    } finally {
      setSaving(false);
    }
  };

  // Both returns are the same `<Dialog>` to React, so saving turns its page and does not open it again.
  if (saved?.path) {
    const { path, bytes = 0, items = 0, missing = [] } = saved;
    return (
      <Dialog
        step="saved"
        title="Backup saved"
        icon={<Archive size={18} />}
        onClose={onClose}
        footer={
          <DialogActions>
            <Button onClick={() => void backupClient.reveal(path)}>Show in folder</Button>
            <Button variant="prominent" onClick={onClose}>
              Done
            </Button>
          </DialogActions>
        }
      >
        <div className="care">
          <Say tone="good">
            <strong>{path.split(/[\\/]/).pop()}</strong>
            <br />
            {items.toLocaleString()} {items === 1 ? 'item' : 'items'}, {formatBytes(bytes)}. Read back and checked.
          </Say>
          {missing.length > 0 && (
            <Say tone="warn">
              {missing.join(', ')} could not be read and {missing.length === 1 ? 'is' : 'are'} not in the file.
            </Say>
          )}
          {withKeys && (overview?.secrets.length ?? 0) > 0 && (
            <p>It holds your server keys as readable text, so keep it to yourself.</p>
          )}
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      step="choose"
      title="Back up"
      description={
        overview?.profileName
          ? `Saves the profile “${overview.profileName}” in one file, to keep or to take to another computer.`
          : 'Saves what you choose in one file, to keep or to take to another computer.'
      }
      icon={<Archive size={18} />}
      onClose={onClose}
      dismissable={!saving}
      footer={
        <DialogActions>
          <Button onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button variant="prominent" loading={saving} disabled={!overview || selected.size === 0} onClick={() => void save()}>
            Save backup…
          </Button>
        </DialogActions>
      }
    >
      <div className="care">
        {!overview && !error && (
          <p role="status">
            <Loader2 size={14} className="spin" /> Looking at what is here…
          </p>
        )}
        {overview && (
          <>
            <CategoryPicker
              rows={overview.categories.map((category) => ({ ...category, meta: category.count ? category.count.toLocaleString() : undefined }))}
              selected={selected}
              onChange={setSelected}
            />
            {overview.secrets.length > 0 && (
              <Checkbox
                className="care-keys"
                checked={withKeys}
                onChange={setWithKeys}
                label="Include server keys and private links"
                description={`${overview.secrets.join(', ')}. The file is not locked: whoever has it can read them. Without them, you connect again after restoring.`}
              />
            )}
            <p>
              Not in a backup: downloaded films, the extensions themselves (restoring installs them again) and sign-ins
              inside extensions.
            </p>
          </>
        )}
        {error && <Say tone="bad">{error}</Say>}
      </div>
    </Dialog>
  );
};
