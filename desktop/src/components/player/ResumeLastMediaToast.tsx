import React, { useEffect, useState } from 'react';
import { Play, X } from 'lucide-react';
import type { WatchProgress } from '../../../electron/cs3/libraryStore';
import { formatResumeSubtitle } from './resumePrompt';

interface ResumeLastMediaToastProps {
  item: WatchProgress;
  onResume: (item: WatchProgress) => void;
  onDismiss: () => void;
}

const AUTO_DISMISS_MS = 15_000;

/**
 * Quiet bottom-right floating prompt offered on startup when the viewer has an
 * in-progress title from their last session, letting them jump right back in
 * with one click instead of navigating to Library or History.
 */
export const ResumeLastMediaToast: React.FC<ResumeLastMediaToastProps> = ({
  item,
  onResume,
  onDismiss,
}) => {
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const timer = window.setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [paused, onDismiss, item.key]);

  const percent =
    item.durationSeconds && item.durationSeconds > 0
      ? Math.min(100, Math.max(0, (item.positionSeconds / item.durationSeconds) * 100))
      : 0;

  return (
    <div
      className="resume-last-toast"
      role="status"
      aria-live="polite"
      aria-label={`Continue watching ${item.title}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
      style={{
        position: 'fixed',
        bottom: '1.1rem',
        right: '1.4rem',
        zIndex: 54,
        display: 'flex',
        alignItems: 'center',
        gap: '0.7rem',
        padding: '0.55rem 0.65rem 0.62rem 0.75rem',
        maxWidth: 'min(26rem, calc(100vw - 2.8rem))',
        background: 'var(--overlay-solid)',
        backdropFilter: 'blur(14px)',
        border: '1px solid var(--border-default)',
        borderRadius: '10px',
        boxShadow: 'var(--shadow-lg)',
        color: 'var(--text-main)',
        overflow: 'hidden',
      }}
    >
      <div style={{ overflow: 'hidden', minWidth: 0, flex: 1 }}>
        <div
          style={{
            fontSize: '0.66rem',
            fontWeight: 600,
            letterSpacing: '0.03em',
            textTransform: 'uppercase',
            color: 'var(--text-subtle, #9ca3af)',
            marginBottom: '0.1rem',
          }}
        >
          Continue last played
        </div>
        <div
          style={{
            fontSize: '0.82rem',
            fontWeight: 600,
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
          }}
          title={item.title}
        >
          {item.title}
        </div>
        <div
          style={{
            fontSize: '0.72rem',
            color: 'var(--text-subtle, #9ca3af)',
            whiteSpace: 'nowrap',
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {formatResumeSubtitle(item)}
        </div>
      </div>

      <button
        type="button"
        onClick={() => onResume(item)}
        title={`Continue ${item.title}`}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '0.32rem',
          padding: '0.38rem 0.7rem',
          background: 'var(--accent-primary)',
          border: 'none',
          borderRadius: '6px',
          color: 'var(--text-on-accent)',
          fontSize: '0.78rem',
          fontWeight: 600,
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        <Play size={13} fill="currentColor" aria-hidden="true" />
        Continue
      </button>

      <button
        type="button"
        onClick={onDismiss}
        title="Dismiss"
        aria-label="Dismiss resume notification"
        style={{
          display: 'inline-flex',
          padding: '0.32rem',
          background: 'transparent',
          border: 'none',
          color: 'var(--text-subtle, #9ca3af)',
          cursor: 'pointer',
          flexShrink: 0,
        }}
      >
        <X size={14} aria-hidden="true" />
      </button>

      {percent > 0 && (
        <div
          aria-hidden="true"
          style={{
            position: 'absolute',
            left: 0,
            right: 0,
            bottom: 0,
            height: '2px',
            background: 'rgba(255, 255, 255, 0.08)',
          }}
        >
          <div
            style={{
              width: `${percent}%`,
              height: '100%',
              background: 'var(--accent-primary)',
            }}
          />
        </div>
      )}
    </div>
  );
};
