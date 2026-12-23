import React, { useState } from 'react';
import { SettingRow } from '../settings/SettingRow';
import { Button } from '../ui';
import { BackupDialog } from './BackupDialog';
import { ResetDialog } from './ResetDialog';
import { RestoreDialog } from './RestoreDialog';

/** Settings → Storage: the rows that open Back up, Restore and Reset. */
export const DataCareRows: React.FC = () => {
  const [open, setOpen] = useState<'backup' | 'restore' | 'reset' | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <SettingRow
        label="Back up"
        description="Your library, history, settings and list of extensions, in one file."
        keywords="export save file copy move computer"
      >
        <Button size="compact" onClick={() => setOpen('backup')}>
          Back up…
        </Button>
      </SettingRow>
      <SettingRow
        label="Restore a backup"
        description="Merges it with what is here, or replaces it. You see what changes first, and can undo it."
        keywords="import load file merge replace undo"
      >
        <Button size="compact" onClick={() => setOpen('restore')}>
          Restore…
        </Button>
      </SettingRow>
      <SettingRow
        label="Reset the app"
        description="Starts over as on the first day, after saving a backup. Downloaded films stay."
        keywords="factory reset fresh start over onboarding first run clear everything"
      >
        <Button size="compact" onClick={() => setOpen('reset')}>
          Reset…
        </Button>
      </SettingRow>
      {open === 'backup' && <BackupDialog onClose={close} />}
      {open === 'restore' && <RestoreDialog onClose={close} />}
      {open === 'reset' && <ResetDialog onClose={close} />}
    </>
  );
};
