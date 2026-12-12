import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Pause,
  Play,
  RotateCcw,
  Settings,
  X,
} from 'lucide-react';
import { Button } from './ui';
import { formatSetupSize } from '../utils/format';
import { isDependencyBusy, stateLabel, useDependencies } from '../utils/useDependencies';
import type { DependencyItemSnapshot, OptionalDependencyId } from '../types/dependencies';

interface DependencyProgressIndicatorProps {
  /** Hidden while fullscreen playback is in front; downloads keep running unaffected. */
  held: boolean;
  onOpenSettings: () => void;
}

/**
 * Lightweight, ambient progress indicator for background optional dependency
 * installations.
 *
 * Stays completely absent while idle; appears quietly in the bottom-right when
 * dependencies are downloading, paused, failing, or just finished. Dismissing
 * only hides the indicator — background downloads continue uninterrupted.
 */
export const DependencyProgressIndicator: React.FC<DependencyProgressIndicatorProps> = ({
  held,
  onOpenSettings,
}) => {
  const { snapshot, pause, resume, cancel, retry } = useDependencies();
  const [expanded, setExpanded] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [recentCompleted, setRecentCompleted] = useState<OptionalDependencyId[]>([]);
  const prevStatesRef = useRef<Map<OptionalDependencyId, DependencyItemSnapshot['state']>>(new Map());
  const prevActiveRef = useRef<number>(0);

  // Track transitions from active -> ready so we can show a brief completion summary,
  // and un-dismiss if a brand new install starts or a running install fails.
  useEffect(() => {
    if (!snapshot) return;
    const newlyReady: OptionalDependencyId[] = [];
    let newlyFailed = false;

    for (const item of snapshot.items) {
      const prev = prevStatesRef.current.get(item.id);
      if (prev && isDependencyBusy(prev) && item.state === 'ready') {
        newlyReady.push(item.id);
      }
      if (prev && isDependencyBusy(prev) && item.state === 'failed') {
        newlyFailed = true;
      }
      prevStatesRef.current.set(item.id, item.state);
    }

    if (snapshot.activeCount > prevActiveRef.current) {
      setDismissed(false);
    }
    prevActiveRef.current = snapshot.activeCount;

    if (newlyFailed) {
      setDismissed(false);
      setExpanded(true);
    }

    if (newlyReady.length > 0) {
      setRecentCompleted((prev) => Array.from(new Set([...prev, ...newlyReady])));
    }
  }, [snapshot]);

  // Auto-clear the brief "ready" pill after 6s once nothing is active, paused, or failed.
  useEffect(() => {
    if (!snapshot) return;
    if (
      snapshot.activeCount === 0 &&
      snapshot.pausedCount === 0 &&
      snapshot.failedCount === 0 &&
      recentCompleted.length > 0
    ) {
      const timer = window.setTimeout(() => {
        setRecentCompleted([]);
        setExpanded(false);
      }, 6000);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [snapshot, recentCompleted.length]);

  const trackedItems = useMemo(() => {
    if (!snapshot) return [];
    const recentSet = new Set(recentCompleted);
    return snapshot.items.filter(
      (item) =>
        isDependencyBusy(item.state) ||
        item.state === 'paused' ||
        item.state === 'failed' ||
        (item.state === 'ready' && recentSet.has(item.id))
    );
  }, [snapshot, recentCompleted]);

  if (held || dismissed || !snapshot || trackedItems.length === 0) return null;

  const { activeCount, pausedCount, failedCount, overallPercent } = snapshot;

  const summaryText = (() => {
    if (activeCount > 0) {
      const label = activeCount === 1 ? 'Installing 1 tool' : `Installing ${activeCount} tools`;
      return `${label} · ${overallPercent}%`;
    }
    if (failedCount > 0) {
      return failedCount === 1 ? '1 tool needs attention' : `${failedCount} tools need attention`;
    }
    if (pausedCount > 0) {
      return pausedCount === 1 ? '1 tool install paused' : `${pausedCount} tool installs paused`;
    }
    return recentCompleted.length === 1
      ? `${trackedItems[0].title} ready`
      : `${recentCompleted.length} tools ready`;
  })();

  const toneClass =
    failedCount > 0
      ? 'dep-progress--warn'
      : activeCount === 0 && pausedCount === 0
        ? 'dep-progress--ok'
        : '';

  return (
    <aside className={`dep-progress ${toneClass}`} aria-live="polite" aria-label="Background tool installation">
      <div className="dep-progress__pill">
        <button
          type="button"
          className="dep-progress__toggle"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
        >
          <span className="dep-progress__icon" aria-hidden>
            {activeCount > 0 ? (
              <Loader2 size={14} className="spin" />
            ) : failedCount > 0 ? (
              <AlertCircle size={14} />
            ) : pausedCount > 0 ? (
              <Pause size={14} />
            ) : (
              <CheckCircle2 size={14} />
            )}
          </span>
          <span className="dep-progress__summary">{summaryText}</span>
          {expanded ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
        </button>

        <button
          type="button"
          className="dep-progress__close"
          aria-label="Hide progress indicator (downloads continue in the background)"
          title="Hide (downloads keep running)"
          onClick={() => {
            setDismissed(true);
            setExpanded(false);
          }}
        >
          <X size={13} />
        </button>
      </div>

      {activeCount > 0 && !expanded && (
        <div
          className="dep-progress__mini-bar"
          role="progressbar"
          aria-valuenow={overallPercent}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="dep-progress__mini-fill" style={{ width: `${Math.max(4, overallPercent)}%` }} />
        </div>
      )}

      {expanded && (
        <div className="dep-progress__panel">
          <ul className="dep-progress__list">
            {trackedItems.map((item) => {
              const busy = isDependencyBusy(item.state);
              const sizeText =
                item.totalBytes > 0
                  ? `${formatSetupSize(item.downloadedBytes)} / ${formatSetupSize(item.totalBytes)}`
                  : null;
              const transferMeta = [sizeText, item.speedFormatted, item.etaFormatted]
                .filter(Boolean)
                .join(' · ');

              return (
                <li key={item.id} className={`dep-progress__item dep-progress__item--${item.state}`}>
                  <div className="dep-progress__item-head">
                    <div className="dep-progress__item-title">
                      <strong>{item.title}</strong>
                      <span className="dep-progress__item-state">{stateLabel(item.state)}</span>
                    </div>
                    <div className="dep-progress__item-actions">
                      {busy && (
                        <>
                          <button
                            type="button"
                            className="dep-progress__act"
                            aria-label={`Pause ${item.title}`}
                            title="Pause"
                            onClick={() => void pause(item.id)}
                          >
                            <Pause size={12} />
                          </button>
                          <button
                            type="button"
                            className="dep-progress__act"
                            aria-label={`Cancel ${item.title}`}
                            title="Cancel"
                            onClick={() => void cancel(item.id)}
                          >
                            <X size={12} />
                          </button>
                        </>
                      )}
                      {item.state === 'paused' && (
                        <>
                          <button
                            type="button"
                            className="dep-progress__act"
                            aria-label={`Resume ${item.title}`}
                            title="Resume"
                            onClick={() => void resume(item.id)}
                          >
                            <Play size={12} />
                          </button>
                          <button
                            type="button"
                            className="dep-progress__act"
                            aria-label={`Cancel ${item.title}`}
                            title="Cancel"
                            onClick={() => void cancel(item.id)}
                          >
                            <X size={12} />
                          </button>
                        </>
                      )}
                      {item.state === 'failed' && item.canInstallInApp && (
                        <button
                          type="button"
                          className="dep-progress__act"
                          aria-label={`Retry ${item.title}`}
                          title="Retry"
                          onClick={() => void retry(item.id)}
                        >
                          <RotateCcw size={12} />
                        </button>
                      )}
                    </div>
                  </div>

                  {(busy || item.state === 'paused') && (
                    <div
                      className="dep-progress__bar"
                      role="progressbar"
                      aria-valuenow={item.percent}
                      aria-valuemin={0}
                      aria-valuemax={100}
                    >
                      <div className="dep-progress__fill" style={{ width: `${Math.max(3, item.percent)}%` }} />
                    </div>
                  )}

                  <div className="dep-progress__meta">
                    {item.state === 'failed'
                      ? item.error || 'Could not finish installing.'
                      : transferMeta || item.statusMessage || item.benefit}
                  </div>
                </li>
              );
            })}
          </ul>

          <div className="dep-progress__foot">
            <span className="dep-progress__note">You can keep using the app while this finishes.</span>
            <Button
              size="compact"
              variant="ambient"
              icon={Settings}
              onClick={() => {
                setExpanded(false);
                onOpenSettings();
              }}
            >
              Manage tools
            </Button>
          </div>
        </div>
      )}
    </aside>
  );
};
