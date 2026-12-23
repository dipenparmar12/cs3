import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { BackupGroup } from '../../types/backup';
import { Button, Checkbox } from '../ui';
import { GROUP_LABELS, GROUP_ORDER } from './restoreModel';

export interface PickerRow {
  id: string;
  label: string;
  description: string;
  group: BackupGroup;
  /** Beside the label: how many, or what would happen. */
  meta?: string;
}

/**
 * Three groups to tick, and the categories inside them behind one press.
 *
 * Most people want everything, and some want "not my history": three ticks
 * answer both without reading a list of thirty.
 */
export const CategoryPicker: React.FC<{
  rows: PickerRow[];
  selected: ReadonlySet<string>;
  onChange: (next: Set<string>) => void;
}> = ({ rows, selected, onChange }) => {
  const [open, setOpen] = useState<BackupGroup | null>(null);
  const set = (ids: string[], on: boolean) => {
    const next = new Set(selected);
    for (const id of ids) {
      if (on) next.add(id);
      else next.delete(id);
    }
    onChange(next);
  };
  return (
    <ul className="care-groups">
      {GROUP_ORDER.map((group) => {
        const own = rows.filter((row) => row.group === group);
        if (own.length === 0) return null;
        const on = own.filter((row) => selected.has(row.id));
        const expanded = open === group;
        const Icon = expanded ? ChevronDown : ChevronRight;
        return (
          <li key={group}>
            <div className="care-group">
              <Checkbox
                checked={on.length === own.length}
                indeterminate={on.length > 0 && on.length < own.length}
                onChange={(all) => set(own.map((row) => row.id), all)}
                label={GROUP_LABELS[group]}
                description={own.slice(0, 5).map((row) => row.label).join(', ') + (own.length > 5 ? ` and ${own.length - 5} more` : '')}
              />
              <Button
                variant="ambient"
                size="compact"
                icon={Icon}
                aria-expanded={expanded}
                aria-label={`${GROUP_LABELS[group]}: choose in detail`}
                onClick={() => setOpen(expanded ? null : group)}
              >
                {on.length} of {own.length}
              </Button>
            </div>
            {expanded && (
              <ul className="care-group__rows">
                {own.map((row) => (
                  <li key={row.id}>
                    <Checkbox
                      checked={selected.has(row.id)}
                      onChange={(tick) => set([row.id], tick)}
                      label={
                        <>
                          {row.label}
                          {row.meta && <span className="care-meta">{row.meta}</span>}
                        </>
                      }
                      description={row.description}
                    />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
};
