import React, { useState } from 'react';
import { EyeOff, ShieldCheck, Trash2 } from 'lucide-react';
import { Button, Switch } from '../ui';
import { EraseDataDialog } from './EraseDataDialog';
import { ExtensionSandboxSetting } from './ExtensionSandboxSetting';
import { SettingGroup, SettingRow } from './SettingRow';
import { usePrivacy } from '../../utils/usePrivacy';
import type { IncognitoSettings } from '../../../electron/cs3/privacyMode';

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
        icon={<EyeOff size={16} />}
        description="Watch without the app remembering it. Press Ctrl+Shift+N to switch it on or off anywhere."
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
          label="Allow downloads"
          description="Files you download in Incognito are kept afterwards."
          keywords="incognito downloads"
        >
          {toggle('allowDownloads', 'Allow downloads in Incognito')}
        </SettingRow>
        <SettingRow
          label="Allow saving pages"
          description="A page you save on purpose is kept; pages you only open are not."
          keywords="incognito saving pages bookmarks"
        >
          {toggle('allowExplicitSaves', 'Allow saving pages in Incognito')}
        </SettingRow>
        <SettingRow
          label="Stay in Incognito next time"
          description="Off means every launch starts in normal mode."
          keywords="start in incognito if I left it on remember"
        >
          {toggle('rememberPreference', 'Stay in Incognito next time')}
        </SettingRow>
      </SettingGroup>

      {adultContent}

      <SettingGroup
        title="Your data"
        icon={<Trash2 size={16} />}
        keywords="privacy erase delete wipe clear reset data history library progress profile"
      >
        <SettingRow
          label="Erase my data"
          description="Clears history, library, progress, saved pages, searches and the downloads list."
          hint="Keeps everything the app needs to run: media tools, the Java runtime, extensions, repositories and your settings. A copy is saved first so it can be restored from Storage & backup."
          keywords="erase delete wipe clear reset data history library progress profile"
        >
          <Button size="compact" variant="destructive" icon={Trash2} onClick={() => setErasing(true)}>
            Erase…
          </Button>
        </SettingRow>
        {erasing && <EraseDataDialog onClose={() => setErasing(false)} />}
      </SettingGroup>

      <SettingGroup
        title="Extension safety"
        icon={<ShieldCheck size={16} />}
        keywords="privacy security sandbox extensions"
      >
        <ExtensionSandboxSetting />
      </SettingGroup>
    </>
  );
};
