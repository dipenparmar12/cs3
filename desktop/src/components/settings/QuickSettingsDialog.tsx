import React, { useState } from 'react';
import { ArrowUpRight, SlidersHorizontal } from 'lucide-react';
import { Button, Dialog, DialogActions } from '../ui';
import {
  QUICK_SETTINGS_PAGES,
  QuickSettingsPageContent,
  settingsPageInfo,
  type QuickSettingsPageId,
} from './settingsPages';
import { QUICK_SETTINGS_LAST_PAGE_KEY } from './quickSettings';
import './QuickSettingsDialog.css';

interface QuickSettingsDialogProps {
  initialPage: QuickSettingsPageId;
  onClose: () => void;
  /** Opens the full Settings screen on this page; the dialog closes first. */
  onOpenAllSettings: (page: QuickSettingsPageId) => void;
}

/**
 * Quick settings, over whatever is on screen. See `quickSettings.ts` for why
 * it exists and which pages it offers.
 *
 * The pages are the Settings screen's own components (`settingsPages.tsx`),
 * so a change here is the same change there, saved the moment it is made.
 */
export const QuickSettingsDialog: React.FC<QuickSettingsDialogProps> = ({
  initialPage,
  onClose,
  onOpenAllSettings,
}) => {
  const [page, setPage] = useState<QuickSettingsPageId>(initialPage);
  const info = settingsPageInfo(page);

  const choose = (next: QuickSettingsPageId) => {
    setPage(next);
    try {
      localStorage.setItem(QUICK_SETTINGS_LAST_PAGE_KEY, next);
    } catch {
      // Storage can be unavailable; the dialog then opens on its default.
    }
  };

  return (
    <Dialog
      title="Quick settings"
      description="Changes save as you make them. What you were doing stays open behind this."
      icon={<SlidersHorizontal size={18} />}
      size="xl"
      className="quick-settings"
      onClose={onClose}
      initialFocus=".quick-settings__tab--on"
      footer={
        <DialogActions
          start={
            <Button
              variant="ambient"
              size="compact"
              icon={ArrowUpRight}
              onClick={() => onOpenAllSettings(page)}
            >
              All settings
            </Button>
          }
        >
          <Button variant="prominent" onClick={onClose}>
            Done
          </Button>
        </DialogActions>
      }
    >
      <div className="quick-settings__layout">
        <div className="quick-settings__nav" role="tablist" aria-orientation="vertical" aria-label="Quick settings pages">
          {QUICK_SETTINGS_PAGES.map((id) => {
            const entry = settingsPageInfo(id);
            const on = id === page;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                id={`quick-settings-tab-${id}`}
                aria-selected={on}
                aria-controls="quick-settings-panel"
                className={`settings__nav-item quick-settings__tab${on ? ' settings__nav-item--on quick-settings__tab--on' : ''}`}
                onClick={() => choose(id)}
              >
                {entry.icon}
                <span className="settings__nav-label">{entry.label}</span>
              </button>
            );
          })}
        </div>
        <div
          id="quick-settings-panel"
          role="tabpanel"
          aria-labelledby={`quick-settings-tab-${page}`}
          className="settings__content quick-settings__content"
        >
          <div className="settings__page">
            <div className="settings__page-head">
              <h2>{info.label}</h2>
              <p>{info.description}</p>
            </div>
            {/* Keyed so each page loads its values fresh when it is opened. */}
            <QuickSettingsPageContent key={page} id={page} />
          </div>
        </div>
      </div>
    </Dialog>
  );
};
