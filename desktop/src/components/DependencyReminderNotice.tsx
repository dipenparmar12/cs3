import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Download, Sparkles, X } from 'lucide-react';
import { Button } from './ui';
import { useDependencies } from '../utils/useDependencies';
import { evaluateDependencyReminder } from '../../electron/platform/dependencyReminders';
import type { DependencyReminderPrefs } from '../types/dependencies';

const USAGE_TICK_MS = 60_000;
const INITIAL_SETTLE_MS = 4_000;

interface DependencyReminderNoticeProps {
  /** Held while playback, fullscreen, onboarding, or another dialog is active. */
  held: boolean;
  isOffline: boolean;
  onViewDetails: () => void;
}

/**
 * Smart, non-intrusive reminder for optional dependencies skipped during
 * onboarding.
 *
 * Consolidates all missing installable tools into a single quiet bottom-right
 * notice, respects configured reminder intervals and active usage thresholds,
 * never interrupts playback or modals, and stops automatically once tools are
 * installed or permanently suppressed.
 */
export const DependencyReminderNotice: React.FC<DependencyReminderNoticeProps> = ({
  held,
  isOffline,
  onViewDetails,
}) => {
  const { items, install } = useDependencies();
  const [prefs, setPrefs] = useState<DependencyReminderPrefs | null>(null);
  const [settled, setSettled] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [hiddenThisLaunch, setHiddenThisLaunch] = useState(false);

  const loadPrefs = useCallback(async () => {
    const loaded = await window.cloudstream?.getDependencyReminderPrefs?.();
    if (loaded) setPrefs(loaded);
  }, []);

  useEffect(() => {
    void loadPrefs();
    const timer = window.setTimeout(() => {
      setSettled(true);
      setNow(Date.now());
    }, INITIAL_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [loadPrefs]);

  // Periodically record active foreground usage (excluding playback/modals/offline)
  // and re-evaluate reminder eligibility.
  useEffect(() => {
    const interval = window.setInterval(() => {
      setNow(Date.now());
      if (held || isOffline || document.visibilityState !== 'visible') return;
      void window.cloudstream?.recordDependencyUsage?.(USAGE_TICK_MS).then((next) => {
        if (next) setPrefs(next);
      });
    }, USAGE_TICK_MS);
    return () => window.clearInterval(interval);
  }, [held, isOffline]);

  const decision = useMemo(() => {
    if (!settled || !prefs || hiddenThisLaunch || items.length === 0) {
      return { show: false as const, reason: 'not-ready' };
    }
    return evaluateDependencyReminder({
      items,
      prefs,
      now,
      isPlaybackActive: held,
      isModalOpen: false,
      isOffline,
    });
  }, [settled, prefs, hiddenThisLaunch, items, now, held, isOffline]);

  if (!decision.show) return null;

  const handleDownload = async () => {
    setHiddenThisLaunch(true);
    await install(decision.missingIds);
    await loadPrefs();
  };

  const handleAction = async (action: 'remind-later' | 'dismiss' | 'never') => {
    setHiddenThisLaunch(true);
    const next = await window.cloudstream?.recordDependencyReminderAction?.(action);
    if (next) setPrefs(next);
  };

  return (
    <div className="toast ext-update-notice dep-reminder-notice" role="status" aria-live="polite">
      <Sparkles size={15} className="dep-reminder-notice__icon" aria-hidden />
      <div className="dep-reminder-notice__body">
        <strong>{decision.summary}</strong>
        <ul className="dep-reminder-notice__benefits">
          {decision.benefits.slice(0, 3).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
        <div className="dep-reminder-notice__actions">
          <Button size="compact" variant="prominent" icon={Download} onClick={() => void handleDownload()}>
            Download in background
          </Button>
          <Button
            size="compact"
            variant="ambient"
            onClick={() => {
              setHiddenThisLaunch(true);
              onViewDetails();
            }}
          >
            View details
          </Button>
          <Button size="compact" variant="ambient" onClick={() => void handleAction('remind-later')}>
            Remind me later
          </Button>
          <Button size="compact" variant="ambient" onClick={() => void handleAction('never')}>
            Don&apos;t remind me again
          </Button>
        </div>
      </div>
      <button
        type="button"
        className="ext-update-notice__close"
        aria-label="Dismiss reminder"
        title="Dismiss"
        onClick={() => void handleAction('dismiss')}
      >
        <X size={13} />
      </button>
    </div>
  );
};
