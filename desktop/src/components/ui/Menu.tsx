/**
 * An action menu: a trigger and a short list of things to do.
 *
 * Distinct from `FacetMenu`, which *chooses a value* (a listbox with ticks).
 * This *runs a command* (role="menu"/"menuitem"). One behaviour for every
 * such menu: ArrowDown or Enter on the trigger opens it on the first item;
 * Up/Down/Home/End move; Enter/Space runs; Escape closes and returns focus to
 * the trigger; Tab or a click outside closes. Items may carry a second line
 * explaining what they do, an icon, and a destructive tone.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { useDismissable } from '../../utils/useDismissable';
import { PopoverPortal } from './PopoverPortal';

export interface MenuItem {
  label: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  /** Drawn where the icon goes, for something that is not a glyph (an avatar). */
  leading?: React.ReactNode;
  /** A quiet mark after the label (a lock). */
  trailing?: React.ReactNode;
  /** Starts a new group: a rule is drawn above the item. */
  separatorBefore?: boolean;
  onSelect: () => void;
  disabled?: boolean;
  tone?: 'default' | 'danger';
  /** A small caption drawn above this item, starting a group. */
  heading?: string;
  /** A toggle: drawn with a switch, announced as a checkbox, and the menu stays open. */
  checked?: boolean;
  /** The menu stays open after this item is chosen (several can be set in a row). */
  keepOpen?: boolean;
  /** Optional inline secondary action button beside this row (e.g. remove a single saved item). */
  action?: {
    icon: LucideIcon;
    label: string;
    tone?: 'default' | 'danger';
    onSelect: () => void;
  };
}

interface TriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  onClick: () => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  ref: React.Ref<HTMLButtonElement>;
}

export const Menu: React.FC<{
  /** Renders the trigger; spread the props onto a `Button` or `<button>`. */
  trigger: (props: TriggerProps) => React.ReactNode;
  items: MenuItem[];
  /** Which edge of the trigger the menu lines up with. */
  align?: 'start' | 'end';
  label: string;
  /** Non-interactive content above the items — who or what the menu is about. */
  header?: React.ReactNode;
  className?: string;
  /** Opens above the trigger (for controls at the bottom of a window). */
  placement?: 'below' | 'above';
  /** Notified only when the menu's open state transitions (and on unmount if open). */
  onOpenChange?: (open: boolean) => void;
}> = ({ trigger, items, align = 'end', label, header, className, placement = 'below', onOpenChange }) => {
  const [open, setOpen] = useState(false);
  const reportedOpenRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  const wrapper = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const list = useRef<HTMLDivElement | null>(null);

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

  const close = useCallback((refocus: boolean) => {
    setOpen(false);
    if (refocus) triggerRef.current?.focus();
  }, []);
  const dismiss = useCallback(() => close(false), [close]);
  useDismissable(open, wrapper, dismiss, [list]);

  const entries = () => [...(list.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled), [role="menuitemcheckbox"]:not(:disabled)') ?? [])];
  const focusAt = (index: number) => {
    const all = entries();
    if (all.length) all[(index + all.length) % all.length].focus();
  };

  useEffect(() => {
    if (open) requestAnimationFrame(() => focusAt(0));
  }, [open]);

  const onTriggerKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setOpen(true);
    } else if (event.key === 'Escape' && open) {
      event.stopPropagation();
      close(true);
    }
  };

  const onListKey = (event: React.KeyboardEvent) => {
    const all = entries();
    const index = all.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusAt(index + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusAt(index - 1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      focusAt(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      focusAt(all.length - 1);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  return (
    <div className={`ui-menu${className ? ` ${className}` : ''}`} ref={wrapper}>
      {trigger({
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        onClick: () => setOpen((value) => !value),
        onKeyDown: onTriggerKey,
        ref: triggerRef,
      })}
      {open && (
        <PopoverPortal
          ref={list}
          anchor={triggerRef}
          align={align}
          placement={placement}
          className={`ui-menu__list ui-menu__list--${align}${placement === 'above' ? ' ui-menu__list--above' : ''}`}
          role="menu"
          aria-label={label}
          onKeyDown={onListKey}
        >
          {header ? <div className="ui-menu__header">{header}</div> : null}
          {items.map((item, index) => {
            const Icon = item.icon;
            const ActionIcon = item.action?.icon;
            const toggle = item.checked !== undefined;
            const button = (
              <button
                type="button"
                role={toggle ? 'menuitemcheckbox' : 'menuitem'}
                aria-checked={toggle ? item.checked : undefined}
                tabIndex={-1}
                disabled={item.disabled}
                className={`ui-menu__item${item.tone === 'danger' ? ' ui-menu__item--danger' : ''}`}
                onClick={() => {
                  if (!toggle && !item.keepOpen) close(true);
                  item.onSelect();
                }}
              >
                {item.leading ? (
                  <span className="ui-menu__leading" aria-hidden>
                    {item.leading}
                  </span>
                ) : Icon ? (
                  <Icon size={14} aria-hidden className="ui-menu__icon" />
                ) : null}
                <span className="ui-menu__text">
                  <span>{item.label}</span>
                  {item.description ? <span className="ui-menu__description">{item.description}</span> : null}
                </span>
                {item.trailing ? <span className="ui-menu__trailing">{item.trailing}</span> : null}
                {toggle ? (
                  <span className={`ui-menu__switch${item.checked ? ' is-on' : ''}`} aria-hidden>
                    <span className="ui-menu__switch-thumb" />
                  </span>
                ) : null}
              </button>
            );
            return (
              <React.Fragment key={index}>
                {item.separatorBefore ? <div role="separator" className="ui-menu__separator" /> : null}
                {item.heading ? <div className="ui-menu__header ui-menu__header--label" role="presentation">{item.heading}</div> : null}
                {item.action && ActionIcon ? (
                  <div className="ui-menu__row">
                    {button}
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`ui-menu__row-action${item.action.tone === 'danger' ? ' ui-menu__row-action--danger' : ''}`}
                      title={item.action.label}
                      aria-label={item.action.label}
                      onClick={(event) => {
                        event.stopPropagation();
                        item.action?.onSelect();
                      }}
                    >
                      <ActionIcon size={13} aria-hidden />
                    </button>
                  </div>
                ) : (
                  button
                )}
              </React.Fragment>
            );
          })}
        </PopoverPortal>
      )}
    </div>
  );
};
