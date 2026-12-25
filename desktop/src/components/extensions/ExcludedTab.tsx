import React, { useMemo, useState } from 'react';
import { Download, RotateCcw, ShieldOff } from 'lucide-react';
import { Button, Chip, DataTable, type DataColumn } from '../ui';
import type { SitePlugin } from '../../types/plugin';
import { excludedGroup, type ExcludedEntry, type ExcludedGroup, type ExcludedReason } from './excludedModel';

const REASON_LABELS: Record<ExcludedReason, string> = {
  disabled: 'You turned it off',
  uninstalled: 'You uninstalled it',
  'bulk-excluded': 'You excluded it',
  removed: 'You removed it',
  language: 'Another language',
  'default-off': 'Video platform, off by default',
};

const GROUPS: ReadonlyArray<{ id: ExcludedGroup; label: string; note: string }> = [
  { id: 'yours', label: 'Your choices', note: 'Searches and bulk or automatic actions leave these alone.' },
  { id: 'language', label: 'Other languages', note: 'Downloaded, and off until you add the language or turn one on.' },
  { id: 'default-off', label: 'Video platforms', note: 'Off until you turn one on.' },
];

const BACK_LABEL: Partial<Record<ExcludedReason, string>> = { uninstalled: 'Include', 'bulk-excluded': 'Include', removed: 'Add back' };

const KIND_LABELS = {
  repository: 'Repository',
  extension: 'Extension',
  provider: 'Provider',
} as const;

/**
 * Everything the viewer turned off, removed or excluded, with what the app
 * itself keeps off one press away, as one table: search across columns, filter by kind or reason, sort, choose
 * columns, and tick rows (Select all, Invert) to put them back together.
 */
export const ExcludedTab: React.FC<{
  entries: ExcludedEntry[];
  busy: string | null;
  onRestore: (entries: ExcludedEntry[]) => Promise<void> | void;
  /** `switchOn`: a video platform, which would otherwise arrive switched off. */
  onReinstall: (plugin: SitePlugin, repositoryUrl: string, switchOn: boolean) => void;
}> = ({ entries, busy, onRestore, onReinstall }) => {
  const [group, setGroup] = useState<ExcludedGroup>('yours');
  const count = (id: ExcludedGroup) => entries.filter((e) => excludedGroup(e) === id).length;
  // The viewer's own list always; the app's only while it holds something.
  const groups = GROUPS.filter((g) => g.id === 'yours' || count(g.id) > 0);
  const shown = groups.find((g) => g.id === group) ?? GROUPS[0]!;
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
            {(e.reason === 'uninstalled' || e.reason === 'default-off') && e.plugin && e.repositoryUrl ? (
              <Button
                size="compact"
                variant="ambient"
                icon={Download}
                disabled={busy !== null}
                onClick={() => onReinstall(e.plugin!, e.repositoryUrl!, e.reason === 'default-off')}
              >
                {e.reason === 'uninstalled' ? 'Reinstall' : 'Install'}
              </Button>
            ) : null}
            {e.reason === 'default-off' && e.plugin ? null : <Button
              size="compact"
              variant="ambient"
              icon={RotateCcw}
              disabled={busy !== null}
              onClick={() => void onRestore([e])}
            >
              {BACK_LABEL[e.reason] ?? 'Turn on'}
            </Button>}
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
          What you turn off, uninstall or exclude is listed here, and bulk and automatic actions
          leave it alone.
        </p>
      </div>
    );
  }

  return (
    <div className="ext-excluded ext-excluded--table">
      <div className="ext-excluded__summary">
        {groups.length > 1
          ? groups.map((g) => (
              <Chip key={g.id} size="compact" selected={g.id === shown.id} count={count(g.id)} onClick={() => setGroup(g.id)}>
                {g.label}
              </Chip>
            ))
          : null}
        <span>{shown.note}</span>
      </div>
      <DataTable
        key={shown.id}
        flow="page"
        name="hidden-items"
        noun="excluded items"
        rows={entries.filter((e) => excludedGroup(e) === shown.id)}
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
            Include {picked.length}
          </Button>
        )}
      />
    </div>
  );
};
