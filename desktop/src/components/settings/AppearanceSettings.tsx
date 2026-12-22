import React from 'react';
import {
  BUILTIN_THEME_STYLES,
  DEFAULT_APPEARANCE_PREFERENCES,
  type AppearancePreferences,
  type ColorAppearance,
  type MotionPreference,
  type SidebarMode,
  type TransparencyPreference,
} from '../../theme/appearanceModel';
import { useAppearance } from '../../theme/AppearanceContext';
import { Layers, Monitor, Moon, Sun, Square, PanelLeft, PanelLeftClose, PanelLeftDashed, Minus } from 'lucide-react';
import { Button, ChoiceCards } from '../ui';
import { SettingGroup, SettingRow } from './SettingRow';

export const AppearanceSettings: React.FC = () => {
  const { preferences, resolved, persistError, updatePreferences, resetAppearance } = useAppearance();
  const resetOf = (key: keyof AppearancePreferences) =>
    preferences[key] !== DEFAULT_APPEARANCE_PREFERENCES[key] &&
    (() => updatePreferences({ [key]: DEFAULT_APPEARANCE_PREFERENCES[key] }));
  const isClassic = resolved.style === 'classic';

  return (
    <>
      <SettingGroup
        title="Look"
        description="Light or dark, flat or layered, and how much room the sidebar takes."
        keywords="theme appearance light dark system classic modern glass material sidebar navigation layout"
      >
        <SettingRow
          label="Theme"
          onReset={resetOf('appearance')}
          description="Follow your operating system or lock the app to Light or Dark."
          note={persistError ?? undefined}
          keywords="color appearance light dark system theme"
        >
          <ChoiceCards<ColorAppearance>
            label="Theme"
            value={preferences.appearance}
            onChange={(value) => updatePreferences({ appearance: value })}
            options={[
              { value: 'light', label: 'Light', icon: <Sun size={18} /> },
              { value: 'dark', label: 'Dark', icon: <Moon size={18} /> },
              { value: 'system', label: 'System', icon: <Monitor size={18} /> },
            ]}
          />
        </SettingRow>

        {/*
          A segmented choice like every other row, the style's own line in the
          ⓘ. The mock preview that sat under it is gone (2026-12-19): the
          choice applies to the whole app the moment it is made, so the app
          behind the setting already is the preview, at full size.
        */}
        <SettingRow
          label="Style"
          onReset={resetOf('style')}
          description="Classic is flat. Modern adds layered, translucent surfaces over a calm ambient colour."
          hint={BUILTIN_THEME_STYLES.map((style) => `${style.label}: ${style.description}.`).join(' ')}
          keywords="visual style classic modern glass theme"
        >
          <ChoiceCards<string>
            label="Style"
            value={preferences.style}
            onChange={(value) => updatePreferences({ style: value })}
            options={BUILTIN_THEME_STYLES.map((style) => ({
              value: style.id,
              label: style.label,
              icon: style.usesTransparency ? <Layers size={18} /> : <Square size={18} />,
            }))}
          />
        </SettingRow>

        <SettingRow
          label="Transparency"
          onReset={resetOf('transparency')}
          description="How much the navigation and floating panels let the colour behind them through."
          unavailable={isClassic && 'Only with the Modern style.'}
          note={
            resolved.materialDegraded
              ? `Showing as ${resolved.material}: your system asks for less transparency.`
              : undefined
          }
          keywords="transparency blur glass modern reduced opaque"
        >
          <ChoiceCards<TransparencyPreference>
            label="Transparency"
            disabled={isClassic}
            value={preferences.transparency}
            onChange={(value) => updatePreferences({ transparency: value })}
            options={[
              { value: 'system', label: 'System' },
              { value: 'reduced', label: 'Reduced' },
              { value: 'off', label: 'Off' },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Motion"
          onReset={resetOf('motion')}
          description="Fewer transitions and no smooth-scrolling animation when reduced."
          note={resolved.motionDegraded ? 'Reduced: your system asks for less motion.' : undefined}
          keywords="motion animation reduced"
        >
          <ChoiceCards<MotionPreference>
            label="Motion"
            value={preferences.motion}
            onChange={(value) => updatePreferences({ motion: value })}
            options={[
              { value: 'system', label: 'System', icon: <Monitor size={18} /> },
              { value: 'reduced', label: 'Reduced', icon: <Minus size={18} /> },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Sidebar"
          onReset={resetOf('sidebarMode')}
          description="Expanded shows labels, Compact shows only icons, and Auto follows the window width."
          keywords="sidebar compact expanded auto rail"
        >
          <ChoiceCards<SidebarMode>
            label="Sidebar"
            value={preferences.sidebarMode}
            onChange={(value) => updatePreferences({ sidebarMode: value })}
            options={[
              { value: 'expanded', label: 'Expanded', icon: <PanelLeft size={18} /> },
              { value: 'compact', label: 'Compact', icon: <PanelLeftClose size={18} /> },
              { value: 'auto', label: 'Auto', icon: <PanelLeftDashed size={18} /> },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Reset to defaults"
          description="Back to Classic, Dark and an expanded sidebar. Your other settings are not touched."

          keywords="reset appearance theme default"
        >
          <Button size="compact" variant="ambient" onClick={resetAppearance}>
            Reset
          </Button>
        </SettingRow>
      </SettingGroup>
    </>
  );
};
