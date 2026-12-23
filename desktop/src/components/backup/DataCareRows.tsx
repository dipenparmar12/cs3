import React, { useState } from 'react';
import { BackupPanel } from '../settings/BackupPanel';
import { SettingRow } from '../settings/SettingRow';
import { Button } from '../ui';
import { ResetDialog } from './ResetDialog';

/** Settings → Storage: the rows that open Back up, Restore and Reset. */
export const DataCareRows: React.FC = () => {
  const [open, setOpen] = useState<'reset' | null>(null);
  return (
    <>
      <BackupPanel />
      <SettingRow
        label="Reset the app"
        description="Starts over as on the first day, after saving a backup. Downloaded films stay."
        keywords="factory reset fresh start over onboarding first run clear everything"
      >
        <Button size="compact" onClick={() => setOpen('reset')}>
          Reset…
        </Button>
      </SettingRow>
      {open === 'reset' && <ResetDialog onClose={() => setOpen(null)} />}
    </>
  );
};
