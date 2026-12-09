import React, { useEffect, useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { Button, Dialog, DialogActions, Switch } from '../ui';
import { SettingRow } from './SettingRow';
import type { ExtensionSandboxState } from '../../../electron/preload';

/**
 * Settings → Privacy: whether extensions run in the operating-system sandbox
 * (`electron/cs3/extensionSandbox.ts`). A security control, so it is shown in
 * both modes and levels. The note is what the running runtime has, not what
 * the switch says: with the switch on, a sandbox that could not start means
 * extensions are stopped, and the note says so.
 */
export const ExtensionSandboxSetting: React.FC = () => {
  const [state, setState] = useState<ExtensionSandboxState | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingOff, setConfirmingOff] = useState(false);

  useEffect(() => {
    let live = true;
    void window.cloudstream?.getExtensionSandbox?.().then((next) => {
      if (live) setState(next);
    });
    return () => {
      live = false;
    };
  }, []);

  const apply = async (enabled: boolean) => {
    setConfirmingOff(false);
    setBusy(true);
    const next = await window.cloudstream?.setExtensionSandbox?.(enabled);
    if (next) setState(next);
    setBusy(false);
  };

  const sandbox = state?.sandbox ?? null;
  const note = !state
    ? 'Checking…'
    : !state.ok
      ? (state.error ?? 'Could not read the extension sandbox.')
      : sandbox
        ? sandbox.detail
        : state.reason;

  return (
    <>
      <SettingRow
        label="Run extensions in a sandbox"
        description="Extensions are made by other people. The sandbox keeps them away from your files and this app’s data."
        note={note}
        hint={
          <>
            Extensions are written by other people and run on this computer. In the sandbox they can read only their
            own files and reach the internet; your files, this app’s data (history, profiles, saved keys), other
            programs and the clipboard are out of reach. Turn it off only to test whether the sandbox is what stops an
            extension.
            {sandbox && sandbox.limits.length > 0 && ` ${sandbox.limits.join(' ')}`}
          </>
        }
        keywords="security sandbox extensions files access permission appcontainer isolation untrusted"
      >
        <Switch
          label="Run extensions in a sandbox"
          checked={state?.enabled ?? true}
          disabled={!state || busy || sandbox?.state === 'unavailable'}
          onChange={(enabled) => (enabled ? void apply(true) : setConfirmingOff(true))}
        />
      </SettingRow>

      {confirmingOff && (
        <Dialog
          title="Run extensions without the sandbox?"
          description="Every extension you have installed will be able to read and change your files, this app’s data and other programs. Extensions restart now."
          icon={<ShieldAlert size={18} />}
          tone="danger"
          size="sm"
          onClose={() => setConfirmingOff(false)}
          footer={
            <DialogActions>
              <Button onClick={() => setConfirmingOff(false)}>Keep the sandbox</Button>
              <Button variant="destructive" onClick={() => void apply(false)}>
                Turn it off
              </Button>
            </DialogActions>
          }
        />
      )}
    </>
  );
};
