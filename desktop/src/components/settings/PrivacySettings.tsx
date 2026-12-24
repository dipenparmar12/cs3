import React, { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { Button, Switch } from '../ui';
import { EraseDataDialog } from './EraseDataDialog';
import { ExtensionSandboxSetting } from './ExtensionSandboxSetting';
import { SettingGroup, SettingRow } from './SettingRow';
import { usePrivacy } from '../../utils/usePrivacy';
import type { IncognitoSettings } from '../../../electron/cs3/privacyMode';
import type { TelemetryConsent, TelemetrySettings } from '../../types/telemetry';

const sharingOptions = [
  ['errors', 'Share crash and error reports', 'Send Sentry application error categories, stack locations and build details.'],
  ['usage', 'Share anonymous usage analytics', 'Send Google Analytics the screens and features used, and which extensions and repositories worked or failed, with a resettable random identifier. A repository that is on no public list is never named.'],
  ['performance', 'Share performance diagnostics', 'Send Sentry a sample of startup and operation timings.'],
] as const;

function TelemetrySettingsGroup() {
  const [telemetry, setTelemetry] = useState<TelemetrySettings>();
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const api = window.cloudstream;
  useEffect(() => {
    void api?.getTelemetrySettings().then(setTelemetry, () => setFeedback('Sharing preferences could not be loaded.'));
  }, [api]);

  async function save(action: Promise<TelemetrySettings>, success = '') {
    setPending(true);
    setFeedback('');
    try {
      setTelemetry(await action);
      setFeedback(success);
    } catch {
      setFeedback('Could not save the sharing preference.');
    } finally {
      setPending(false);
    }
  }

  const update = (key: keyof TelemetryConsent, enabled: boolean) => {
    if (api) void save(api.setTelemetryConsent(key, enabled));
  };

  return (
    <SettingGroup title="Diagnostics and analytics" keywords="privacy telemetry crash reports usage performance analytics"
      description="Optional. Pauses in Incognito and adult mode. Never includes searches, titles or links.">
      {sharingOptions.map(([key, label, description]) => (
        <SettingRow key={key} label={label} description={description}
          unavailable={!telemetry?.available[key] && !telemetry?.consent[key] && 'This build has no service to send it to.'}>
          <Switch label={label} checked={telemetry?.consent[key] ?? false}
            disabled={pending || !telemetry || (!telemetry.available[key] && !telemetry.consent[key])}
            onChange={(checked) => update(key, checked)} />
        </SettingRow>
      ))}
      <SettingRow label="Reset analytics identifier" description="Discard queued usage events and start with a new random identifier."
        unavailable={!telemetry?.available.usage && 'This build has no service to send it to.'}>
        <Button size="compact" disabled={pending || !telemetry} onClick={() => {
          if (api) void save(api.resetTelemetryIdentity(), 'Analytics identifier reset.');
        }}>Reset</Button>
      </SettingRow>
      {feedback && <p role="status">{feedback}</p>}
    </SettingGroup>
  );
}

/**
 * Incognito (PRD-52 §14). Every row writes through `privacy:updateSettings`,
 * which answers with the whole state; the shared hook redraws from the push.
 * The copy deliberately promises only what the app does: it stops *saving*
 * activity on this computer, and nothing about the network.
 */
export const PrivacySettings: React.FC<{
  /** Drawn between Incognito and the rest: the adult content group, owned by the caller. */
  adultContent?: React.ReactNode;
}> = ({ adultContent }) => {
  const { active, state, setActive } = usePrivacy();
  const [erasing, setErasing] = useState(false);
  const settings = state?.settings;
  const update = (partial: Partial<IncognitoSettings>) =>
    void window.cloudstream?.updatePrivacySettings(partial);

  const toggle = (key: keyof IncognitoSettings, label: string) => (
    <Switch
      checked={settings?.[key] ?? false}
      disabled={!settings}
      muted={!active}
      onChange={(checked) => update({ [key]: checked })}
      label={label}
    />
  );

  return (
    <>
      <SettingGroup
        title="Incognito"
        description="Watch without the app remembering it. Ctrl+Shift+N switches it on or off from anywhere."
        keywords="privacy incognito private history progress search saved"
      >
        <SettingRow
          label="Use Incognito now"
          description="History, progress, searches and visited titles are not saved while it is on."
          hint="Bookmarks and downloads you choose are still kept. It does not hide your activity from your network or the sites you watch from."
        >
          <Switch checked={active} disabled={!state} onChange={setActive} label="Use Incognito now" />
        </SettingRow>
        <SettingRow
          label="Stay in Incognito next time"
          onReset={settings?.rememberPreference === true && (() => update({ rememberPreference: false }))}
          description="Off means every launch starts in normal mode."
          keywords="start in incognito if I left it on remember"
        >
          {toggle('rememberPreference', 'Stay in Incognito next time')}
        </SettingRow>
        <SettingRow
          label="Allow downloads"
          onReset={settings?.allowDownloads === false && (() => update({ allowDownloads: true }))}
          level="advanced"
          description="Files you download in Incognito are kept afterwards."
          keywords="incognito downloads"
        >
          {toggle('allowDownloads', 'Allow downloads in Incognito')}
        </SettingRow>
        <SettingRow
          label="Allow saving pages"
          onReset={settings?.allowExplicitSaves === false && (() => update({ allowExplicitSaves: true }))}
          level="advanced"
          description="A page you save on purpose is kept; pages you only open are not."
          keywords="incognito saving pages bookmarks"
        >
          {toggle('allowExplicitSaves', 'Allow saving pages in Incognito')}
        </SettingRow>
      </SettingGroup>

      {adultContent}

      <TelemetrySettingsGroup />

      <SettingGroup
        title="Your data"
        keywords="privacy erase delete wipe clear reset data history library progress profile"
      >
        <SettingRow
          label="Erase my data"
          description="Clears history, library, progress, saved pages, searches and the downloads list."
          hint="Keeps everything the app needs to run: media tools, the Java runtime, extensions, repositories and your settings. A copy is saved first so it can be restored from Storage."
          keywords="erase delete wipe clear reset data history library progress profile"
        >
          <Button size="compact" icon={Trash2} onClick={() => setErasing(true)}>
            Erase…
          </Button>
        </SettingRow>
        {erasing && <EraseDataDialog onClose={() => setErasing(false)} />}
      </SettingGroup>

      <SettingGroup
        title="Extension safety"
        keywords="privacy security sandbox extensions"
      >
        <ExtensionSandboxSetting />
      </SettingGroup>
    </>
  );
};
