import React from 'react';

export interface ChoiceCardOption<T extends string> {
  value: T;
  label: string;
  icon?: React.ReactNode;
  /** One short line under the label; the row's description says the rest. */
  hint?: string;
  disabled?: boolean;
}

interface ChoiceCardsProps<T extends string> {
  label: string;
  value: T;
  options: ReadonlyArray<ChoiceCardOption<T>>;
  onChange: (value: T) => void;
  disabled?: boolean;
  /** Short labels in a single row of small segments (for six or so values). */
  compact?: boolean;
}

/**
 * Two or three mutually exclusive options as icon cards (a radio group). Use
 * this instead of a dropdown when the choice is small and visible: the viewer
 * sees every option and its icon at once. Arrow keys move between cards.
 */
export function ChoiceCards<T extends string>({ label, value, options, onChange, disabled, compact = false }: ChoiceCardsProps<T>) {
  const onKey = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
    for (let i = 1; i <= options.length; i++) {
      const next = options[(index + step * i + options.length * 2) % options.length];
      if (next.disabled) continue;
      onChange(next.value);
      const node = event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[
        options.indexOf(next)
      ];
      node?.focus();
      return;
    }
  };
  return (
    <div className={`choice-cards${compact ? " choice-cards--compact" : ""}`} role="radiogroup" aria-label={label}>
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={disabled || option.disabled}
            className={`choice-card${selected ? ' choice-card--on' : ''}`}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => onKey(event, index)}
          >
            {option.icon ? <span className="choice-card__icon" aria-hidden>{option.icon}</span> : null}
            <span className="choice-card__label">{option.label}</span>
            {option.hint ? <span className="choice-card__hint">{option.hint}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
