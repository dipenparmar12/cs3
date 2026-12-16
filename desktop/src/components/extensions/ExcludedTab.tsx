import React, { useMemo, useState } from 'react';
import { Download, RotateCcw, ShieldOff } from 'lucide-react';
import { Button, SearchInput } from '../ui';
import type { SitePlugin } from '../../types/plugin';
import type { ExcludedEntry, ExcludedReason } from './excludedModel';

const REASON_LABELS: Record<ExcludedReason, string> = {
  disabled: 'Disabled',
  uninstalled: 'Uninstalled',
  'bulk-excluded': 'Excluded from bulk install',
};

const KIND_LABELS = {
  repository: 'Repository',
  extension: 'Extension',
  provider: 'Provider',
} as const;

export const ExcludedTab: React.FC<{
  entries: ExcludedEntry[];
  busy: string | null;
  onRestore: (entries: ExcludedEntry[]) => Promise<void> | void;
  onReinstall: (plugin: SitePlugin, repositoryUrl: string) => void;
}> = ({ entries, busy, onRestore, onReinstall }) => {
  const [query, setQuery] = useState('');
  const [reasonFilter, setReasonFilter] = useState<'all' | ExcludedReason>('all');
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  const counts = useMemo(() => {
    const map = { disabled: 0, uninstalled: 0, 'bulk-excluded': 0 };
    for (const entry of entries) map[entry.reason]++;
    return map;
  }, [entries]);

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (reasonFilter !== 'all' && entry.reason !== reasonFilter) return false;
      if (!needle) return true;
      return (
        entry.name.toLowerCase().includes(needle) ||
        entry.id.toLowerCase().includes(needle) ||
        (entry.parent?.toLowerCase().includes(needle) ?? false) ||
        entry.appliesTo.toLowerCase().includes(needle)
      );
    });
  }, [entries, query, reasonFilter]);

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
      <div className="ext-empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.5rem', padding: '2.5rem 1rem' }}>
        <ShieldOff size={24} style={{ opacity: 0.45 }} aria-hidden />
        <strong>No excluded or disabled items</strong>
        <span style={{ color: 'var(--text-subtle)', fontSize: '0.88rem', textAlign: 'center', maxWidth: '30rem' }}>
          Repositories, extensions, or providers you turn off, uninstall, or uncheck during bulk install appear here so bulk actions never undo your choices.
        </span>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      <div className="ext-inventory-summary">
        <div className="ext-inventory-summary__meta" style={{ flexWrap: 'wrap', gap: '0.5rem' }}>
          <div style={{ minWidth: '14rem', flex: '1 1 14rem' }}>
            <SearchInput
              value={query}
              onChange={setQuery}
              label="Filter excluded items"
              placeholder="Filter excluded repositories, extensions, providers…"
            />
          </div>
          <div className="type-tabs" role="tablist" aria-label="Filter by exclusion type">
            {(
              [
                ['all', `All (${entries.length})`],
                ['disabled', `Disabled (${counts.disabled})`],
                ['uninstalled', `Uninstalled (${counts.uninstalled})`],
                ['bulk-excluded', `Bulk excluded (${counts['bulk-excluded']})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={reasonFilter === id}
                className={`type-tabs__tab${reasonFilter === id ? ' type-tabs__tab--on' : ''}`}
                onClick={() => setReasonFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="ext-inventory-summary__controls">
          {selectedVisible.length > 0 ? (
            <Button
              size="compact"
              variant="prominent"
              icon={RotateCcw}
              disabled={busy !== null}
              onClick={() => void restoreSelected()}
            >
              Restore selected ({selectedVisible.length})
            </Button>
          ) : (
            <Button
              size="compact"
              variant="ambient"
              icon={RotateCcw}
              disabled={busy !== null || visible.length === 0}
              onClick={() => void onRestore(visible)}
            >
              Restore all ({visible.length})
            </Button>
          )}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="ext-empty">No excluded items match your filter.</p>
      ) : (
        <div
          style={{
            display: 'flex',
            flexDirection: 'column',
            border: '1px solid var(--border)',
            borderRadius: '0.65rem',
            overflow: 'hidden',
          }}
        >
          {visible.map((entry) => (
            <div
              key={entry.key}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.75rem',
                padding: '0.6rem 0.85rem',
                borderBottom: '1px solid var(--border)',
                flexWrap: 'wrap',
              }}
            >
              <input
                type="checkbox"
                aria-label={`Select ${entry.name}`}
                checked={selected.has(entry.key)}
                onChange={() => toggle(entry.key)}
              />
              <div style={{ flex: '1 1 16rem', minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                  <strong>{entry.name}</strong>
                  <span className="chip">{KIND_LABELS[entry.entityKind]}</span>
                  <span className="chip">{REASON_LABELS[entry.reason]}</span>
                </div>
                <div style={{ fontSize: '0.8rem', color: 'var(--text-subtle)', marginTop: '0.15rem' }}>
                  {[entry.parent, `Applies to: ${entry.appliesTo}`].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                {entry.reason === 'uninstalled' && entry.plugin && entry.repositoryUrl && (
                  <Button
                    size="compact"
                    variant="prominent"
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
                  {entry.reason === 'disabled'
                    ? 'Re-enable'
                    : entry.reason === 'uninstalled'
                      ? 'Allow in bulk install'
                      : 'Include in bulk install'}
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
