import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Info } from 'lucide-react';
import { useDismissable } from '../../utils/useDismissable';
import { Button } from '../ui';
import { PopoverPortal } from '../ui/PopoverPortal';

/** Long enough to cross the gap between the ⓘ and its bubble without it closing. */
const HOVER_CLOSE_DELAY_MS = 140;

/**
 * The explanation for one setting, out of the way until asked for.
 *
 * The settings screen used to print a paragraph of prose under every heading —
 * six of them, permanently, whether or not anyone was reading. That is a
 * screenful of text between the user and the two controls they came for, and it
 * makes a simple screen feel like documentation.
 *
 * The text is not deleted, because some of it is genuinely needed: what "secure
 * DNS" does, why a downloader engine has to be installed, what a backup import
 * will overwrite. It moves behind this.
 *
 * Three ways in, kept apart so they cannot cancel each other (2026-12-19):
 * - **Hover** shows it while the pointer is on the ⓘ or on the bubble, so a
 *   link inside the bubble can be reached.
 * - **Click** pins it open until a click elsewhere, Escape or a second click.
 *   It used to be one `open` flag that hover and focus set and click toggled,
 *   so a mouse click — which hovers and focuses first — closed it at once:
 *   clicking the ⓘ never showed anything.
 * - **Keyboard focus** (`:focus-visible` only) shows it while focused.
 */
export const InfoHint: React.FC<{ children: React.ReactNode; label?: string }> = ({
  children,
  label = 'More information',
}) => {
  const [hovered, setHovered] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [focused, setFocused] = useState(false);
  const open = hovered || pinned || focused;
  const wrapper = useRef<HTMLSpanElement | null>(null);
  const bubble = useRef<HTMLDivElement | null>(null);
  const leaveTimer = useRef<number | null>(null);
  const bubbleId = useId();

  const cancelLeave = () => {
    if (leaveTimer.current !== null) window.clearTimeout(leaveTimer.current);
    leaveTimer.current = null;
  };
  const enter = () => {
    cancelLeave();
    setHovered(true);
  };
  const leave = () => {
    cancelLeave();
    leaveTimer.current = window.setTimeout(() => setHovered(false), HOVER_CLOSE_DELAY_MS);
  };
  useEffect(() => cancelLeave, []);

  const close = useCallback(() => {
    setPinned(false);
    setHovered(false);
    setFocused(false);
  }, []);
  useDismissable(open, wrapper, close, [bubble]);

  return (
    <span className="hint" ref={wrapper} onMouseEnter={enter} onMouseLeave={leave}>
      <Button
        variant="ambient"
        iconOnly
        icon={Info}
        className={`hint__button${pinned ? ' hint__button--pinned' : ''}`}
        aria-label={label}
        aria-expanded={open}
        aria-describedby={open ? bubbleId : undefined}
        onClick={(event) => {
          // A click inside a label or a row must not also toggle what it sits on.
          event.preventDefault();
          event.stopPropagation();
          if (pinned) close();
          else setPinned(true);
        }}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) setFocused(true);
        }}
        onBlur={() => setFocused(false)}
      />
      {open && (
        <PopoverPortal
          ref={bubble}
          id={bubbleId}
          anchor={wrapper}
          align="start"
          className="hint__bubble"
          role="tooltip"
          onMouseEnter={enter}
          onMouseLeave={leave}
        >
          {children}
        </PopoverPortal>
      )}
    </span>
  );
};
