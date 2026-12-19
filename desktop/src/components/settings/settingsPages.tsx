import React from 'react';
import {
  Captions,
  Download,
  HardDrive,
  Info,
  Keyboard,
  Layers,
  LifeBuoy,
  Palette,
  Play,
  Shield,
  Sliders,
} from 'lucide-react';
import { AppearanceSettings } from './AppearanceSettings';
import { SubtitleSettings } from './SubtitleSettings';
import { PrivacySettings } from './PrivacySettings';
import { SettingGroup } from './SettingRow';
import { PlayerSettings } from '../PlayerSettings';
import { AdultContentSetting } from '../AdultContentSetting';
import { QUICK_SETTINGS_PAGES, type QuickSettingsPageId, type SettingsPageId } from './quickSettings';

export { QUICK_SETTINGS_PAGES, type QuickSettingsPageId, type SettingsPageId };

/**
 * What each settings page is called and what it is for.
 *
 * One list, read by the Settings screen's side list and by the quick settings
 * dialog, so a page is never "Playback" in one place and "Player" in the other.
 */
export interface SettingsPageInfo {
  id: SettingsPageId;
  label: string;
  description: string;
  icon: React.ReactNode;
  /** Draws a rule above this entry in the side list. */
  divider?: boolean;
}

export const SETTINGS_PAGES: readonly SettingsPageInfo[] = [
  {
    id: 'general',
    label: 'General',
    description: 'What the home screen shows and the regions you watch from.',
    icon: <Sliders size={16} />,
  },
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'Light or dark mode, Classic or Modern style, transparency, motion and sidebar layout.',
    icon: <Palette size={16} />,
  },
  {
    id: 'player',
    label: 'Playback',
    description: 'How videos start, which buttons the player shows, and what it does while you do other things.',
    icon: <Play size={16} />,
  },
  {
    id: 'subtitles',
    label: 'Subtitles',
    description: 'How subtitles look while you watch.',
    icon: <Captions size={16} />,
  },
  {
    id: 'downloads',
    label: 'Downloads',
    description: 'Where downloads are saved and what happens when you start or remove one.',
    icon: <Download size={16} />,
  },
  {
    id: 'sources',
    label: 'Sources',
    description: 'Where videos are found, which copies you are offered first, and how extensions update.',
    icon: <Layers size={16} />,
  },
  {
    id: 'privacy',
    label: 'Privacy & safety',
    description: 'Incognito, adult content, and what the app keeps about you.',
    icon: <Shield size={16} />,
  },
  {
    id: 'storage',
    label: 'Storage & backup',
    description: 'Disk space the app uses, and a copy of your data to keep or move.',
    icon: <HardDrive size={16} />,
  },
  {
    id: 'help',
    label: 'Help & repair',
    description:
      'When something will not play, download or load: check what is missing, test the connection, and gather details for a report.',
    icon: <LifeBuoy size={16} />,
    divider: true,
  },
  {
    id: 'shortcuts',
    label: 'Keyboard shortcuts',
    description: 'Keys you can press while a video is playing.',
    icon: <Keyboard size={16} />,
  },
  {
    id: 'about',
    label: 'About',
    description: 'Version, updates, the people behind the app and how to support it.',
    icon: <Info size={16} />,
  },
];

export function settingsPageInfo(id: SettingsPageId): SettingsPageInfo {
  const page = SETTINGS_PAGES.find((entry) => entry.id === id);
  if (!page) throw new Error(`Unknown settings page: ${id}`);
  return page;
}

/**
 * The content of a page that can also open in quick settings.
 *
 * These pages are whole components that load their own values and save as
 * they change, so the Settings screen and the dialog draw the very same
 * thing: there is no second copy of any control to drift from the first.
 */
export const QuickSettingsPageContent: React.FC<{ id: QuickSettingsPageId }> = ({ id }) => {
  switch (id) {
    case 'appearance':
      return <AppearanceSettings />;
    case 'player':
      return <PlayerSettings />;
    case 'subtitles':
      return <SubtitleSettings />;
    case 'privacy':
      return (
        <PrivacySettings
          adultContent={
            <SettingGroup
              title="Adult content"
              description="Whether 18+ titles and extensions are offered, and how their artwork is shown."
              keywords="adult nsfw 18 content mature hide show blur parental"
            >
              <AdultContentSetting />
            </SettingGroup>
          }
        />
      );
  }
};
