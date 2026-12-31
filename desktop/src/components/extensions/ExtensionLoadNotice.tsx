import React, { useEffect, useState } from 'react';
import type { ProviderLoadProgress } from '../../../electron/pluginManager';
import { InfoHint } from '../settings/InfoHint';

/** A shorter pass is over before its notice could be read. */
const WORTH_SAYING = 10;

/**
 * How far a first run has got with starting the installed extensions. Follows
 * the progress itself, so each step redraws this line and not the tables.
 */
export const ExtensionLoadNotice: React.FC<{ atLastRead: ProviderLoadProgress | null }> = ({ atLastRead }) => {
  const [latest, setLatest] = useState<ProviderLoadProgress | null>(null);
  useEffect(() => window.cloudstream?.onProviderLoadProgress?.(setLatest), []);

  const progress = latest ?? atLastRead;
  if (!progress?.running || progress.total < WORTH_SAYING) return null;
  return (
    <p className="ext-notice">
      Getting {progress.total} extensions ready: {progress.loaded} done. You can search and play now.{' '}
      <InfoHint label="About getting extensions ready">
        Each extension is started once so the app knows which sources it has. This happens on a first run and after
        some app updates. The ones you use most go first. Ones that are off wait until you turn them on.
      </InfoHint>
    </p>
  );
};
