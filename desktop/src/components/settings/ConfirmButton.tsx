import React, { useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Button } from '../ui';

/**
 * A button for something that cannot be undone, asking in place.
 *
 * The first press turns the button into its question with Cancel and the
 * action itself, where the button was, so the eye does not have to travel to
 * a dialog for a one-line decision. Cancel takes focus, so a second Enter does
 * nothing harmful; Escape backs out. Anything bigger than one sentence of
 * consequence (Erase my data) keeps its dialog.
 */
export const ConfirmButton: React.FC<{
  /** The button as first shown. */
  children: React.ReactNode;
  /** One sentence: what will happen. */
  question: string;
  /** The confirming button's text, naming the action ("Erase", "Free up 1.2 GB"). */
  confirmLabel: string;
  onConfirm: () => Promise<void> | void;
  icon?: LucideIcon;
  /** The resting button. Red is kept for the confirming one (design-system.md). */
  variant?: 'default' | 'ambient';
  disabled?: boolean;
}> = ({ children, question, confirmLabel, onConfirm, icon, variant = 'default', disabled }) => {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (asking) cancelRef.current?.focus();
  }, [asking]);

  if (!asking) {
    return (
      <Button size="compact" variant={variant} icon={icon} disabled={disabled} onClick={() => setAsking(true)}>
        {children}
      </Button>
    );
  }

  return (
    <span
      className="confirm-inline"
      role="group"
      aria-label={question}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) {
          event.stopPropagation();
          setAsking(false);
        }
      }}
    >
      <span className="confirm-inline__question">{question}</span>
      <Button ref={cancelRef} size="compact" variant="ambient" disabled={busy} onClick={() => setAsking(false)}>
        Cancel
      </Button>
      <Button
        size="compact"
        variant="destructive"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          try {
            await onConfirm();
          } finally {
            setBusy(false);
            setAsking(false);
          }
        }}
      >
        {confirmLabel}
      </Button>
    </span>
  );
};
