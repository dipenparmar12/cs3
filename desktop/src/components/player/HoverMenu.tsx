import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

/**
 * A control that opens on hover and commits on a single click.
 *
 * The player previously used native `<select>` elements for quality, speed,
 * subtitles and aspect ratio. Every change cost two clicks — one to open the
 * list, one to choose — which is a lot of friction for settings people adjust
 * mid-scene.
 *
 * Hovering the trigger opens the list, so the click that follows is the only
 * one needed. Two details keep that from becoming annoying:
 *
 * - **A close delay.** Cursors cut corners when travelling from the trigger to
 *   the list. Closing the instant the pointer leaves would make the menu snap
 *   shut mid-approach, so a short grace period covers the gap.
 * - **Keyboard and touch still work.** Hover is an accelerator, not the only
 *   way in: the trigger is a real button that toggles on click and responds to
 *   Enter, Escape and arrow keys, so pointer-less use is unaffected.
 */

export interface HoverMenuOption<T> {
  value: T;
  label: string;
  /** Secondary text, e.g. a bitrate under a resolution. */
  detail?: string;
  /** Optional icon displayed next to the option label. */
  icon?: React.ReactNode;
}

interface HoverMenuProps<T> {
  icon?: React.ReactNode;
  label: string;
  value: T;
  options: Array<HoverMenuOption<T>>;
  onChange: (value: T) => void;
  /** Text on the trigger; falls back to the active option's label. */
  triggerText?: string;
  triggerClassName?: string;
  align?: 'left' | 'right';
  showChevron?: boolean;
  footer?: React.ReactNode;
  onOpenChange?: (open: boolean) => void;
}

const CLOSE_DELAY_MS = 220;

export function HoverMenu<T extends string | number>({
  icon,
  label,
  value,
  options,
  onChange,
  triggerText,
  triggerClassName,
  align = 'right',
  showChevron,
  footer,
  onOpenChange,
}: HoverMenuProps<T>) {
  const [open, setOpen] = useState(false);
  const reportedOpenRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const closeTimer = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();

  useEffect(() => {
    if (open !== reportedOpenRef.current) {
      reportedOpenRef.current = open;
      onOpenChangeRef.current?.(open);
    }
  }, [open]);

  useEffect(() => {
    return () => {
      if (reportedOpenRef.current) {
        reportedOpenRef.current = false;
        onOpenChangeRef.current?.(false);
      }
    };
  }, []);

  const cancelClose = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  // A menu left open while the pointer is elsewhere would sit on top of the
  // video; closing on outside interaction keeps it out of the way.
  useEffect(() => {
    const doc = rootRef.current?.ownerDocument;
    if (!open || !doc) return;
    const onDocClick = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    doc.addEventListener('mousedown', onDocClick);
    return () => doc.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const activeIndex = options.findIndex((o) => o.value === value);
  const activeLabel = triggerText ?? options[activeIndex]?.label ?? label;
  const hasChevron = showChevron ?? (options.length > 1);

  const commit = useCallback(
    (next: T) => {
      onChange(next);
      setOpen(false);
    },
    [onChange]
  );

  const onTriggerKey = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (open) e.stopPropagation();
        setOpen(false);
        return;
      }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        // With the menu closed, arrows step through values directly — no need
        // to open a list to nudge speed or quality by one.
        const step = e.key === 'ArrowDown' ? 1 : -1;
        const next = options[Math.min(options.length - 1, Math.max(0, activeIndex + step))];
        if (next) onChange(next.value);
      }
    },
    [activeIndex, open, options, onChange]
  );

  return (
    <div
      ref={rootRef}
      className="hover-menu"
      data-open={open ? 'true' : 'false'}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <button
        type="button"
        className={`hover-menu__trigger icon-button ${triggerClassName ?? ''}`.trim()}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={label}
        title={label}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={onTriggerKey}
      >
        {icon}
        <span className="hover-menu__value">{activeLabel}</span>
        {hasChevron && <ChevronDown size={11} className="hover-menu__chevron" aria-hidden="true" />}
      </button>

      {open && (
        <ul
          id={menuId}
          role="listbox"
          aria-label={label}
          className={`hover-menu__list hover-menu__list--${align}`}
        >
          <li className="hover-menu__heading" aria-hidden="true">
            {label}
          </li>
          {options.map((option) => (
            <li key={String(option.value)}>
              <button
                type="button"
                role="option"
                aria-selected={option.value === value}
                className={`hover-menu__option${
                  option.value === value ? ' hover-menu__option--active' : ''
                }`}
                onClick={() => commit(option.value)}
              >
                <span className="hover-menu__option-content">
                  {option.icon && <span className="hover-menu__option-icon" aria-hidden="true">{option.icon}</span>}
                  <span className="hover-menu__option-label">{option.label}</span>
                </span>
                <span className="hover-menu__option-meta">
                  {option.detail && <span className="hover-menu__detail">{option.detail}</span>}
                  {option.value === value && <Check size={13} className="hover-menu__check" aria-hidden="true" />}
                </span>
              </button>
            </li>
          ))}
          {footer && (
            <li className="hover-menu__footer" role="presentation">
              {footer}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
