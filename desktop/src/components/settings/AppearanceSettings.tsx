import React from 'react';
import {
  BUILTIN_THEME_STYLES,
  type ColorAppearance,
  type MotionPreference,
  type SidebarMode,
  type TransparencyPreference,
} from '../../theme/appearanceModel';
import { useAppearance } from '../../theme/AppearanceContext';
import { Monitor, Moon, Sun, PanelLeft, PanelLeftClose, PanelLeftDashed, Minus } from 'lucide-react';
import { Button, ChoiceCards } from '../ui';
import { SettingGroup, SettingRow } from './SettingRow';

export const AppearanceSettings: React.FC = () => {
  const { preferences, resolved, persistError, updatePreferences, resetAppearance } = useAppearance();
  const isClassic = resolved.style === 'classic';

  return (
    <>
      <SettingGroup
        title="Theme & surfaces"
        description="Choose light or dark appearance, and whether surfaces use the Classic or Modern style."
        keywords="theme appearance light dark system classic modern glass material"
      >
        <SettingRow
          label="Color appearance"
          description="Follow your operating system or lock the app to Light or Dark."
          note={persistError ?? undefined}
          keywords="color appearance light dark system theme"
        >
          <ChoiceCards<ColorAppearance>
            label="Color appearance"
            value={preferences.appearance}
            onChange={(value) => updatePreferences({ appearance: value })}
            options={[
              { value: 'light', label: 'Light', icon: <Sun size={18} /> },
              { value: 'dark', label: 'Dark', icon: <Moon size={18} /> },
              { value: 'system', label: 'System', icon: <Monitor size={18} /> },
            ]}
          />
        </SettingRow>

        <SettingRow
          label="Visual style"
          description="Classic keeps flat, traditional desktop surfaces. Modern adds calm ambient colour behind layered, translucent chrome."
          keywords="style classic modern glass theme"
        >
          <div className="appearance-style-grid" role="radiogroup" aria-label="Visual style">
            {BUILTIN_THEME_STYLES.map((style) => {
              const selected = preferences.style === style.id;
              return (
                <button
                  key={style.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={
                    selected
                      ? 'appearance-style-card appearance-style-card--selected'
                      : 'appearance-style-card'
                  }
                  onClick={() => updatePreferences({ style: style.id })}
                >
                  <span className="appearance-style-card__title">{style.label}</span>
                  <span className="appearance-style-card__desc">{style.description}</span>
                </button>
              );
            })}
          </div>
        </SettingRow>

        <div className="appearance-preview" aria-hidden="true">
          <div className="appearance-preview__rail">
            <div className="appearance-preview__pill appearance-preview__pill--active" />
            <div className="appearance-preview__pill" />
            <div className="appearance-preview__pill" />
          </div>
          <div className="appearance-preview__main">
            <div className="appearance-preview__cards">
              <div className="appearance-preview__card" />
              <div className="appearance-preview__card" />
              <div className="appearance-preview__card" />
            </div>
            <div className="appearance-preview__row" />
          </div>
        </div>

        <SettingRow
          label="Transparency"
          description={
            isClassic
              ? 'Applies only when the Modern visual style is selected.'
              : resolved.materialDegraded
                ? `Currently rendering as ${resolved.material} due to system accessibility or capability settings.`
                : 'Control translucency and blur on navigation and elevated overlays.'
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
          description={
            resolved.motionDegraded
              ? 'Reduced motion is active because your system preference requests it.'
              : 'Reduce UI transitions and smooth scrolling animations.'
          }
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
      </SettingGroup>

      <SettingGroup
        title="Navigation & layout"
        description="Control how much space the sidebar uses."
        keywords="sidebar compact expanded auto navigation layout"
      >
        <SettingRow
          label="Sidebar"
          description="Expanded shows labels, Compact shows an icon rail, and Auto adapts to window width."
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
          label="Reset appearance"
          description="Restore Classic Dark and expanded navigation without affecting your other settings."
          note={persistError ?? undefined}
          keywords="reset appearance theme default"
        >
          <Button size="compact" variant="ambient" onClick={resetAppearance}>
            Reset appearance
          </Button>
        </SettingRow>
      </SettingGroup>
    </>
  );
};
