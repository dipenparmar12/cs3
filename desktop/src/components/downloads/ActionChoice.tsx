import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LucideIcon } from 'lucide-react';
import { Checkbox } from '../ui';
import { PopoverPortal } from '../ui/PopoverPortal';
import { useDismissable } from '../../utils/useDismissable';

export interface Choice {
  label: string;
  /** What it does, when the label alone does not say. */
  detail?: string;
  icon: LucideIcon;
  danger?: boolean;
  /** `remember` is the checkbox, where there is one. */
  onChoose: (remember: boolean) => void;
}

/**
 * A question with two or three answers, asked at the button that raised it
 * (issue #110): what Remove means, and what to do with the file there is.
 *
 * It was a dialog in the middle of the window, which is a long way to move for
 * a choice made this often. The first answer has the focus and is the one that
 * loses nothing, so Enter is safe; Escape or a click elsewhere changes nothing.
 */
export const ActionChoice: React.FC<{
  /** The button it belongs to. */
  anchor: HTMLElement;
  title: string;
  note?: string;
  choices: Choice[];
  /** The label of the "stop asking" box. Absent where the choice is not kept. */
  remember?: string;
  onClose: () => void;
}> = ({ anchor, title, note, choices, remember, onClose }) => {
  const [keep, setKeep] = useState(false);
  const at = useRef<HTMLElement | null>(anchor);
  const box = useRef<HTMLDivElement | null>(null);
  at.current = anchor;

  const close = useCallback(() => {
    onClose();
    if (anchor.isConnected) anchor.focus();
  }, [anchor, onClose]);
  useDismissable(true, at, close, [box]);

  useEffect(() => {
    requestAnimationFrame(() => box.current?.querySelector('button')?.focus());
  }, []);
  // Its row can leave the list meanwhile: a filter, or a transfer that finished.
  useEffect(() => {
    if (!anchor.isConnected) onClose();
  });

  const onKeyDown = (event: React.KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, Tab: event.shiftKey ? -1 : 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const all = [...(box.current?.querySelectorAll<HTMLElement>('button, input') ?? [])];
    const index = all.indexOf(document.activeElement as HTMLElement);
    all[(index + step + all.length) % all.length]?.focus();
  };

  return (
    <PopoverPortal ref={box} anchor={at} align="end" className="ui-menu__list action-choice" role="dialog" aria-label={title} onKeyDown={onKeyDown}>
      <div className="ui-menu__header action-choice__title">
        {title}
        {note && <span className="ui-menu__description">{note}</span>}
      </div>
      {choices.map(({ label, detail, icon: Icon, danger, onChoose }) => (
        <button
          key={label}
          type="button"
          className={`ui-menu__item${danger ? ' ui-menu__item--danger' : ''}`}
          onClick={() => {
            close();
            onChoose(keep);
          }}
        >
          <Icon size={14} aria-hidden className="ui-menu__icon" />
          <span className="ui-menu__text">
            <span>{label}</span>
            {detail && <span className="ui-menu__description">{detail}</span>}
          </span>
        </button>
      ))}
      {remember && (
        <div className="action-choice__remember">
          <Checkbox checked={keep} onChange={setKeep} label={remember} />
        </div>
      )}
    </PopoverPortal>
  );
};
