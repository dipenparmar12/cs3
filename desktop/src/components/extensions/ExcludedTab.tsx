import React, { useMemo } from 'react';
import { Download, RotateCcw, ShieldOff } from 'lucide-react';
import { Button, DataTable, type DataColumn } from '../ui';
import type { SitePlugin } from '../../types/plugin';
import type { ExcludedEntry, ExcludedReason } from './excludedModel';

const REASON_LABELS: Record<ExcludedReason, string> = {
  disabled: 'Turned off',
  uninstalled: 'Uninstalled',
  'bulk-excluded': 'Skipped by bulk install',
  'default-off': 'Video platform, off by default',
};

const KIND_LABELS = {
  repository: 'Repository',
  extension: 'Extension',
  provider: 'Provider',
} as const;

/**
 * Everything the viewer turned off, uninstalled or left out of a bulk install,
 * as one table: search across columns, filter by kind or reason, sort, choose
 * columns, and tick rows (Select all, Invert) to put them back together.
 */
export const ExcludedTab: React.FC<{
  entries: ExcludedEntry[];
  busy: string | null;
  onRestore: (entries: ExcludedEntry[]) => Promise<void> | void;
  onReinstall: (plugin: SitePlugin, repositoryUrl: string) => void;
}> = ({ entries, busy, onRestore, onReinstall }) => {
  const columns = useMemo<DataColumn<ExcludedEntry>[]>(
    () => [
      { id: 'name', label: 'Name', locked: true, value: (e) => e.name },
      { id: 'kind', label: 'Kind', filter: 'select', value: (e) => KIND_LABELS[e.entityKind] },
      { id: 'reason', label: 'Why', filter: 'select', value: (e) => REASON_LABELS[e.reason] },
      { id: 'parent', label: 'From', filter: 'select', value: (e) => e.parent ?? '' },
      {
        id: 'actions',
        label: '',
        sortable: false,
        filter: false,
        locked: true,
        align: 'right',
        value: () => null,
        render: (e) => (
          <span className="dt__cells">
            {e.reason === 'uninstalled' && e.plugin && e.repositoryUrl ? (
              <Button
                size="compact"
                variant="ambient"
                icon={Download}
                disabled={busy !== null}
                onClick={() => onReinstall(e.plugin!, e.repositoryUrl!)}
              >
                Reinstall
              </Button>
            ) : null}
            <Button
              size="compact"
              variant="ambient"
              icon={RotateCcw}
              disabled={busy !== null}
              onClick={() => void onRestore([e])}
            >
              {e.reason === 'disabled' || e.reason === 'default-off' ? 'Turn on' : 'Include'}
            </Button>
          </span>
        ),
      },
    ],
    [busy, onReinstall, onRestore]
  );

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
    <div className="ext-excluded ext-excluded--table">
      <DataTable
        name="hidden-items"
        noun="hidden items"
        rows={entries}
        rowKey={(e) => e.key}
        columns={columns}
        selectable
        defaultSort={{ by: 'name', order: 'asc' }}
        bulkActions={(picked, clear) => (
          <Button
            size="compact"
            variant="prominent"
            icon={RotateCcw}
            disabled={busy !== null}
            onClick={async () => {
              await onRestore(picked);
              clear();
            }}
          >
            Put back {picked.length}
          </Button>
        )}
      />
    </div>
  );
};
