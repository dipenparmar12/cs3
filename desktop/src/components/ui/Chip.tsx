/**
 * The app's chip: a small pill that filters, toggles or labels one thing.
 *
 * One look everywhere a chip means the same thing. `selected` makes it a
 * toggle (`aria-pressed`) and lights it with the selected tokens, so a chip
 * that is on reads the same in the player, on a trailer rail and in Search.
 * Without `selected` it is a plain action pill.
 *
 * Styles live in `styles/ui.css` (`.ui-chip`) over the palette tokens, so
 * Classic and Modern, Light and Dark, and the player's dark scope all follow.
 */
import React from 'react';
import type { LucideIcon } from 'lucide-react';

export type ChipSize = 'default' | 'compact';

export interface ChipProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** Toggle state. Omit for an action chip. */
  selected?: boolean;
  size?: ChipSize;
  icon?: LucideIcon;
  /** A count shown after the label, e.g. "Trailers 3". */
  count?: number;
}

export const Chip = React.forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  { selected, size = 'default', icon: Icon, count, className, children, ...rest },
  ref
) {
  const classes = [
    'ui-chip',
    size === 'compact' ? 'ui-chip--compact' : '',
    selected ? 'ui-chip--on' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      ref={ref}
      type="button"
      className={classes}
      aria-pressed={selected === undefined ? undefined : selected}
      {...rest}
    >
      {Icon ? <Icon size={size === 'compact' ? 12 : 14} aria-hidden /> : null}
      <span>{children}</span>
      {count !== undefined ? <span className="ui-chip__count">{count}</span> : null}
    </button>
  );
});
