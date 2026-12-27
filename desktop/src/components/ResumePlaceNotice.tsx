import React, { useEffect, useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import { Button } from './ui';

const SHOWN_MS = 12_000;

/**
 * "Continue where you left off?" after the sidebar opened a screen that had a
 * page open on it (issue #109). It goes away by itself; Alt+Right does the same
 * for as long as no other page is opened.
 */
export const ResumePlaceNotice: React.FC<{ title: string; onResume: () => void; onDismiss: () => void }> = ({
  title,
  onResume,
  onDismiss,
}) => {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return;
    const timer = window.setTimeout(onDismiss, SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [held, onDismiss]);

  return (
    <div
      className="resume-place"
      role="status"
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocusCapture={() => setHeld(true)}
      onBlurCapture={() => setHeld(false)}
    >
      <span className="resume-place__text" title={title}>
        Continue where you left off? <strong>{title}</strong>
      </span>
      <Button variant="prominent" size="compact" icon={RotateCcw} onClick={onResume} title={`Back to ${title} (Alt+→)`}>
        Resume
      </Button>
      <Button variant="ambient" size="compact" iconOnly icon={X} onClick={onDismiss} title="Dismiss" aria-label="Dismiss" />
    </div>
  );
};
