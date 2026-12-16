import React, { useMemo, useState } from 'react';
import { ChevronDown, Download, MoreHorizontal, RotateCcw, ShieldOff } from 'lucide-react';
import { Button, Menu, SearchInput, Select } from '../ui';
import type { SitePlugin } from '../../types/plugin';
import type { ExcludedEntry, ExcludedReason } from './excludedModel';

const REASON_LABELS: Record<ExcludedReason, string> = {
  disabled: 'Disabled',
  uninstalled: 'Uninstalled',
  'bulk-excluded': 'Bulk excluded',
};

const KIND_LABELS = {
  repository: 'Repository',
  extension: 'Extension',
  provider: 'Provider',
} as const;

const PAGE_SIZE = 60;

export const ExcludedTab: React.FC<{
  entries: ExcludedEntry[];
  busy: string | null;
  onRestore: (entries: ExcludedEntry[]) => Promise<void> | void;
  onReinstall: (plugin: SitePlugin, repositoryUrl: string) => void;
}> = ({ entries, busy, onRestore, onReinstall }) => {
  const [query, setQuery] = useState('');
  const [reasonFilter, setReasonFilter] = useState<'all' | ExcludedReason>('all');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [limit, setLimit] = useState(PAGE_SIZE);

  const counts = useMemo(() => {
    const map = { disabled: 0, uninstalled: 0, 'bulk-excluded': 0 };
    for (const entry of entries) map[entry.reason]++;
    return map;
  }, [entries]);

  // Only offer reason filters that have items, avoiding zero-count clutter.
  const reasonOptions = useMemo(() => {
    const opts: Array<{ value: 'all' | ExcludedReason; label: string }> = [
      { value: 'all', label: `All exclusions (${entries.length})` },
    ];
    if (counts.disabled > 0) opts.push({ value: 'disabled', label: `Disabled (${counts.disabled})` });
    if (counts.uninstalled > 0) opts.push({ value: 'uninstalled', label: `Uninstalled (${counts.uninstalled})` });
    if (counts['bulk-excluded'] > 0) {
      opts.push({ value: 'bulk-excluded', label: `Bulk excluded (${counts['bulk-excluded']})` });
    }
    return opts;
  }, [entries.length, counts]);

  const activeReason =
    reasonFilter !== 'all' && counts[reasonFilter] === 0 ? 'all' : reasonFilter;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (activeReason !== 'all' && entry.reason !== activeReason) return false;
      if (!needle) return true;
      return (
        entry.name.toLowerCase().includes(needle) ||
        entry.id.toLowerCase().includes(needle) ||
        (entry.parent?.toLowerCase().includes(needle) ?? false)
      );
    });
  }, [entries, query, activeReason]);

  const shown = useMemo(() => visible.slice(0, limit), [visible, limit]);
  const selectedVisible = useMemo(
    () => visible.filter((entry) => selected.has(entry.key)),
    [visible, selected]
  );

  const toggle = (key: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const restoreSelected = async () => {
    if (selectedVisible.length === 0) return;
    await onRestore(selectedVisible);
    setSelected(new Set());
  };

  if (entries.length === 0) {
    return (
      <div className="ext-excluded__empty">
        <ShieldOff size={20} aria-hidden />
        <strong>No excluded items</strong>
        <p>
          Repositories, extensions, and providers you turn off, uninstall, or skip during bulk
          install appear here so bulk actions never undo your choices.
        </p>
      </div>
    );
  }

  return (
    <div className="ext-excluded">
      <div className="ext-excluded__bar">
        <div className="ext-excluded__search">
          <SearchInput
            value={query}
            onChange={(value) => {
              setQuery(value);
              setLimit(PAGE_SIZE);
            }}
            label="Filter excluded items"
            placeholder="Filter excluded repositories, extensions, or providers…"
          />
        </div>
        {reasonOptions.length > 2 && (
          <Select
            size="compact"
            aria-label="Filter by exclusion reason"
            value={activeReason}
            options={reasonOptions}
            onChange={(event) => {
              setReasonFilter(event.target.value as 'all' | ExcludedReason);
              setLimit(PAGE_SIZE);
            }}
          />
        )}
        <Menu
          label="Exclusion actions"
          trigger={(props) => (
            <Button
              {...props}
              size="compact"
              variant="ambient"
              iconOnly
              icon={MoreHorizontal}
              aria-label="More exclusion actions"
              title="Bulk exclusion actions"
            />
          )}
          items={[
            {
              label: `Restore all visible (${visible.length})`,
              icon: RotateCcw,
              disabled: busy !== null || visible.length === 0,
              onSelect: () => void onRestore(visible),
            },
          ]}
        />
      </div>

      {/* Contextual selection bar: appears only when items are selected. */}
      {selectedVisible.length > 0 && (
        <div className="ext-excluded__selection" role="status">
          <span>
            <strong>{selectedVisible.length}</strong> selected
          </span>
          <div className="ext-excluded__selection-actions">
            <Button
              size="compact"
              variant="ambient"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </Button>
            <Button
              size="compact"
              variant="prominent"
              icon={RotateCcw}
              disabled={busy !== null}
              onClick={() => void restoreSelected()}
            >
              Restore selected
            </Button>
          </div>
        </div>
      )}

      <p className="ext-excluded__summary">
        {visible.length === entries.length
          ? `${entries.length} skipped by bulk install and search`
          : `${visible.length} of ${entries.length} shown`}
      </p>

      {visible.length === 0 ? (
        <p className="ext-empty">No excluded items match “{query}”.</p>
      ) : (
        <>
          <ul className="ext-excluded__list" aria-label="Excluded items">
            {shown.map((entry) => {
              const meta = [
                KIND_LABELS[entry.entityKind],
                activeReason === 'all' && reasonOptions.length > 2 ? REASON_LABELS[entry.reason] : null,
                entry.parent,
              ]
                .filter(Boolean)
                .join(' · ');

              return (
                <li key={entry.key} className="ext-excluded__row">
                  <input
                    type="checkbox"
                    className="ext-excluded__check"
                    aria-label={`Select ${entry.name}`}
                    checked={selected.has(entry.key)}
                    onChange={() => toggle(entry.key)}
                  />
                  <div className="ext-excluded__info">
                    <span className="ext-excluded__name">{entry.name}</span>
                    <span className="ext-excluded__meta">{meta}</span>
                  </div>
                  <div className="ext-excluded__actions">
                    {entry.reason === 'uninstalled' && entry.plugin && entry.repositoryUrl && (
                      <Button
                        size="compact"
                        variant="ambient"
                        icon={Download}
                        disabled={busy !== null}
                        onClick={() => onReinstall(entry.plugin!, entry.repositoryUrl!)}
                      >
                        Reinstall
                      </Button>
                    )}
                    <Button
                      size="compact"
                      variant="ambient"
                      icon={RotateCcw}
                      disabled={busy !== null}
                      onClick={() => void onRestore([entry])}
                    >
                      {entry.reason === 'disabled' ? 'Re-enable' : 'Include'}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>

          {visible.length > shown.length && (
            <div className="ext-excluded__more">
              <Button
                size="compact"
                variant="ambient"
                icon={ChevronDown}
                onClick={() => setLimit((n) => n + PAGE_SIZE)}
              >
                Show more ({visible.length - shown.length} remaining)
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
};
