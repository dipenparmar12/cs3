import React, { useState } from 'react';
import { Button, Dialog, DialogActions, FormField, Input } from '../ui';
import type { LiveAdded } from '../../types/live';

interface AddLiveDialogProps {
  onClose: () => void;
  onAdded: (added: LiveAdded) => void;
}

/** One field: a playlist of channels is added to the lists, anything else plays. */
export const AddLiveDialog: React.FC<AddLiveDialogProps> = ({ onClose, onAdded }) => {
  const [address, setAddress] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (given?: string) => {
    setBusy(true);
    setError(null);
    const answer = await window.cloudstream?.addLive(given);
    setBusy(false);
    if (answer?.added) onAdded(answer.added);
    else if (!answer?.ok) setError(answer?.error ?? 'This could not be added.');
  };

  return (
    <Dialog
      title="Add channels"
      onClose={onClose}
      footer={
        <DialogActions start={<Button disabled={busy} onClick={() => void add()}>Choose a file</Button>}>
          <Button type="submit" form="add-live" variant="prominent" disabled={busy || !address.trim()}>
            {busy ? 'Opening…' : 'Add or play'}
          </Button>
        </DialogActions>
      }
    >
      <form
        id="add-live"
        onSubmit={(event) => {
          event.preventDefault();
          if (address.trim()) void add(address);
        }}
      >
        <FormField label="Playlist or stream address" helper="A playlist that names a programme guide also gets a Guide view." error={error ?? undefined}>
          {(control) => (
            <Input
              {...control}
              autoFocus
              value={address}
              placeholder="https://… or rtsp://…"
              onChange={(event) => setAddress(event.target.value)}
            />
          )}
        </FormField>
      </form>
    </Dialog>
  );
};
