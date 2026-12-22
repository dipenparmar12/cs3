import React, { useState } from 'react';
import { SettingRow } from './settings/SettingRow';
import { Button, Switch } from './ui';
import {
  setAdultAvailability,
  setAdultDoNotAskAgain,
  setAdultVisualBlurred,
  useAdultState,
} from '../utils/useAdultMode';

/**
 * Adult content & visual privacy controls (§129.2, §129.7). Shared by Settings
 * (inside a group) and the Extensions screen (inside a dialog), so it draws
 * only from the shared adult state and renders plain rows, no frame of its own.
 */
export const AdultContentSetting: React.FC = () => {
  const { allowed, doNotAskAgain, blurred } = useAdultState();
  const [confirmingEnable, setConfirmingEnable] = useState(false);
  const [busy, setBusy] = useState(false);

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };

  const handleSetAvailability = (enable: boolean) => {
    setConfirmingEnable(false);
    return run(() => setAdultAvailability(enable));
  };

  return (
    <div className="adult-setting-rows">
      <SettingRow
        label="Show adult content"
        onReset={allowed && (() => void handleSetAvailability(false))}
        description="Offers 18+ titles, catalogues and extensions. Their artwork starts blurred."
        keywords="adult nsfw 18 availability enable"
        hint="Sensitive artwork resets to blurred every time the app starts."
      >
        <Switch
          checked={allowed}
          disabled={busy}
          label="Show adult content"
          onChange={(next) => {
            if (next) setConfirmingEnable(true);
            else void handleSetAvailability(false);
          }}
        />
      </SettingRow>

      {confirmingEnable && !allowed && (
        <div className="adult-setting__confirm" role="alertdialog" aria-label="Turn on adult content">
          <span className="adult-setting__confirm-text">
            Turn on adult content? Posters and artwork stay blurred until you choose to show them.
          </span>
          <div className="adult-setting__confirm-actions">
            <Button size="compact" onClick={() => setConfirmingEnable(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              size="compact"
              variant="prominent"
              onClick={() => void handleSetAvailability(true)}
              disabled={busy}
            >
              Turn on
            </Button>
          </div>
        </div>
      )}

      <SettingRow
        label="Blur adult artwork"
        description="Blurs sensitive posters, banners and backgrounds. Turns back on every time the app starts."
        unavailable={!allowed && 'Always on while adult content is off.'}
        keywords="visual protection blur privacy"
      >
        <Switch
          checked={blurred}
          disabled={busy || !allowed}
          label="Blur adult artwork"
          onChange={(next) => void run(() => setAdultVisualBlurred(next))}
        />
      </SettingRow>

      <SettingRow
        label="Ask when the app starts"
        onReset={doNotAskAgain && (() => void run(() => setAdultDoNotAskAgain(false)))}
        description="Asks once each launch whether to allow adult content."
        keywords="startup prompt ask confirm launch"
      >
        <Switch
          checked={!doNotAskAgain}
          disabled={busy}
          label="Ask when the app starts"
          onChange={(ask) => void run(() => setAdultDoNotAskAgain(!ask))}
        />
      </SettingRow>
    </div>
  );
};
