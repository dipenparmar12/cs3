/**
 * The Installed tab's two tables: every extension, and every repository.
 *
 * They replace the old tree. Each is the shared DataTable, so search (global
 * and per column), sorting, choosing columns and Select all / Invert / Clear
 * work the same here as in Browse and Hidden. A row's name opens the details
 * panel; the switch and the bulk bar change state.
 */
import React, { createContext, useContext, useEffect, useState } from 'react';
import { Download, Info, MoreHorizontal, Plus, Power, PowerOff, Trash2 } from 'lucide-react';
import { Button, DataTable, Menu, type DataColumn, type MenuItem } from '../ui';
import { Badge, Toggle } from './primitives';
import type { InventoryExtensionRow, InventoryRepositoryRow } from './inventoryView';
import {
  extensionTarget,
  repositoryState,
  repositoryTarget,
  type InspectorTarget,
} from './inspectorModel';

export interface ExtensionLine {
  key: string;
  row: InventoryRepositoryRow;
  entry: InventoryExtensionRow;
}

export const extensionKey = (repoKey: string, internalName: string) => `${repoKey}::${internalName}`;

export function flattenExtensions(rows: readonly InventoryRepositoryRow[]): ExtensionLine[] {
  const out: ExtensionLine[] = [];
  for (const row of rows) {
    for (const entry of row.extensions) {
      out.push({ key: extensionKey(row.key, entry.extension.internalName), row, entry });
    }
  }
  return out;
}

function statusOf(line: ExtensionLine): string {
  const { extension, providers } = line.entry;
  if (extension.unavailableReason) return 'Unavailable';
  if (line.row.installedRepository?.enabled === false) return 'Repository off';
  if (extension.enabled === false) return 'Off';
  const on = providers.filter((p) => p.enabled !== false && p.effectivelyEnabled !== false).length;
  if (providers.length > 0 && on === 0) return 'Nothing on';
  return 'On';
}

const sourcesOn = (line: ExtensionLine) =>
  line.entry.providers.filter((p) => p.enabled !== false && p.effectivelyEnabled !== false).length;

/**
 * A long reason ("Name conflict: …") would stretch the row, so it is clipped to
 * one line and opens on a click. The table's own switch opens or closes all of
 * them; a click on one still wins afterwards.
 */
const NotesOpen = createContext(false);
const Note: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const all = useContext(NotesOpen);
  const [own, setOwn] = useState<boolean | null>(null);
  useEffect(() => setOwn(null), [all]);
  const open = own ?? all;
  return (
    <button
      type="button"
      className={`dt__note${open ? ' dt__note--open' : ''}`}
      aria-expanded={open}
      title={open ? 'Click to shorten' : 'Click to read all'}
      onClick={() => setOwn(!open)}
    >
      {children}
    </button>
  );
};

export const ExtensionsTable: React.FC<{
  rows: InventoryRepositoryRow[];
  emptyMessage?: string;
  selectedTarget: InspectorTarget | null;
  reveal: { key: string; token: number } | null;
  busy: string | null;
  onInspect(target: InspectorTarget): void;
  onToggleExtension(internalName: string, enabled: boolean): void;
  onSetEnabled(internalNames: string[], enabled: boolean): void;
  onUninstall(internalNames: string[]): void;
  toolbar?: React.ReactNode;
}> = ({
  rows,
  emptyMessage,
  selectedTarget,
  reveal,
  busy,
  onInspect,
  onToggleExtension,
  onSetEnabled,
  onUninstall,
  toolbar,
}) => {
  const lines = React.useMemo(() => flattenExtensions(rows), [rows]);
  const [notesOpen, setNotesOpen] = useState(false);
  const hasNotes = lines.some((l) => l.entry.providers.length === 0);

  const columns = React.useMemo<DataColumn<ExtensionLine>[]>(
    () => [
      {
        id: 'name',
        label: 'Extension',
        locked: true,
        value: (l) => l.entry.extension.name,
        render: (l) => (
          <>
            {l.entry.extension.name}
            {l.entry.extension.version ? <span className="dt__ver">v{l.entry.extension.version}</span> : null}
          </>
        ),
      },
      { id: 'repo', label: 'Repository', value: (l) => l.row.name, filter: 'text' },
      {
        id: 'sources',
        label: 'Sources on',
        first: 'desc',
        value: (l) => sourcesOn(l),
        render: (l) =>
          l.entry.providers.length === 0 ? (
            <Note>{l.entry.extension.unavailableReason ?? 'None registered'}</Note>
          ) : (
            `${sourcesOn(l)} of ${l.entry.providers.length}`
          ),
      },
      {
        id: 'status',
        label: 'Status',
        filter: 'select',
        value: statusOf,
        render: (l) => {
          const s = statusOf(l);
          return s === 'On' ? (
            <span className="dt__muted">On</span>
          ) : (
            <Badge tone={s === 'Off' ? 'neutral' : 'warning'}>{s}</Badge>
          );
        },
      },
      {
        id: 'language',
        label: 'Language',
        filter: 'select',
        value: (l) => l.entry.extension.language ?? '',
        defaultVisible: false,
      },
      {
        id: 'types',
        label: 'Types',
        filter: 'text',
        value: (l) => (l.entry.extension.tvTypes ?? []).join(', '),
        defaultVisible: false,
      },
      {
        id: 'version',
        label: 'Version',
        first: 'desc',
        value: (l) => l.entry.extension.version ?? null,
        defaultVisible: false,
      },
      {
        id: 'providers',
        label: 'Providers',
        value: (l) => l.entry.providers.map((p) => p.name).join(', '),
        defaultVisible: false,
        render: (l) => <span className="dt__clip">{l.entry.providers.map((p) => p.name).join(', ')}</span>,
      },
      {
        id: 'on',
        label: 'On',
        first: 'desc',
        align: 'right',
        value: (l) => (l.entry.extension.enabled !== false ? 1 : 0),
        render: (l) => {
          const { extension } = l.entry;
          const on = extension.enabled !== false;
          const repoOn = l.row.installedRepository?.enabled !== false;
          return (
            <Toggle
              on={on}
              suppressedReason={!repoOn ? `${l.row.name} is off` : undefined}
              label={`Turn ${extension.name} ${on ? 'off' : 'on'}`}
              disabled={busy === `ext:${extension.internalName}`}
              onChange={(next) => onToggleExtension(extension.internalName, next)}
            />
          );
        },
      },
    ],
    [busy, onToggleExtension]
  );

  const activeKey =
    selectedTarget && selectedTarget.kind !== 'repository'
      ? extensionKey(selectedTarget.repoKey, selectedTarget.extensionInternalName)
      : null;

  return (
    <NotesOpen.Provider value={notesOpen}>
    <DataTable
      name="installed-extensions"
      noun="extensions"
      rows={lines}
      rowKey={(l) => l.key}
      columns={columns}
      selectable
      toolbar={
        <>
          {hasNotes ? (
            <Button
              size="compact"
              variant="ambient"
              className="dt__notes-switch"
              aria-pressed={notesOpen}
              onClick={() => setNotesOpen((on) => !on)}
              title="Read or shorten every note in Sources on"
            >
              {notesOpen ? 'Shorten notes' : 'Read all notes'}
            </Button>
          ) : null}
          {toolbar}
        </>
      }
      defaultSort={{ by: 'name', order: 'asc' }}
      emptyMessage={emptyMessage ?? 'No installed extensions.'}
      activeKey={activeKey}
      reveal={reveal}
      onRowClick={(l) => onInspect(extensionTarget(l.row.key, l.entry.extension.internalName))}
      bulkActions={(picked, clear) => {
        const names = picked.map((l) => l.entry.extension.internalName);
        return (
          <>
            <Button
              size="compact"
              icon={Power}
              onClick={() => {
                onSetEnabled(names, true);
                clear();
              }}
            >
              Turn on
            </Button>
            <Button
              size="compact"
              icon={PowerOff}
              onClick={() => {
                onSetEnabled(names, false);
                clear();
              }}
            >
              Turn off
            </Button>
            <Button
              size="compact"
              variant="destructive"
              icon={Trash2}
              onClick={() => {
                onUninstall(names);
                clear();
              }}
            >
              Uninstall
            </Button>
          </>
        );
      }}
    />
    </NotesOpen.Provider>
  );
};

const missingOf = (row: InventoryRepositoryRow) =>
  row.installed && row.listedCount !== null ? Math.max(0, row.listedCount - row.installedCount) : 0;

export const RepositoriesTable: React.FC<{
  rows: InventoryRepositoryRow[];
  emptyMessage?: string;
  selectedTarget: InspectorTarget | null;
  reveal: { key: string; token: number } | null;
  busy: string | null;
  onInspect(target: InspectorTarget): void;
  onToggleRepository(row: InventoryRepositoryRow, enabled: boolean): void;
  onAddRepository(row: InventoryRepositoryRow): void;
  onInstallMissing(row: InventoryRepositoryRow): void;
  onRemoveRepository(row: InventoryRepositoryRow): void;
  toolbar?: React.ReactNode;
}> = ({
  rows,
  emptyMessage,
  selectedTarget,
  reveal,
  busy,
  onInspect,
  onToggleRepository,
  onAddRepository,
  onInstallMissing,
  onRemoveRepository,
  toolbar,
}) => {
  const columns = React.useMemo<DataColumn<InventoryRepositoryRow>[]>(
    () => [
      {
        id: 'name',
        label: 'Repository',
        locked: true,
        value: (r) => r.name,
        render: (r) => (
          <>
            {r.name}
            {r.adult ? <Badge tone="warning">18+</Badge> : null}
          </>
        ),
      },
      {
        id: 'state',
        label: 'State',
        filter: 'select',
        value: (r) => repositoryState(r).label,
        render: (r) => {
          const s = repositoryState(r);
          return <Badge tone={s.tone}>{s.label}</Badge>;
        },
      },
      {
        id: 'installed',
        label: 'Installed',
        first: 'desc',
        value: (r) => (r.installed ? r.installedCount : null),
        render: (r) =>
          r.installed
            ? `${r.installedCount}${r.listedCount === null ? '' : ` of ${r.listedCount}`}`
            : r.listedCount === null
              ? 'Not checked'
              : `${r.listedCount} available`,
      },
      {
        id: 'sources',
        label: 'Sources on',
        first: 'desc',
        value: (r) => (r.installed ? r.enabledProviderCount : null),
        render: (r) => (r.installed && r.providerCount > 0 ? `${r.enabledProviderCount} of ${r.providerCount}` : '—'),
      },
      { id: 'language', label: 'Language', filter: 'select', value: (r) => r.language ?? '' },
      {
        id: 'category',
        label: 'Category',
        filter: 'select',
        value: (r) => r.category ?? '',
        defaultVisible: false,
      },
      {
        id: 'origin',
        label: 'Origin',
        filter: 'select',
        value: (r) => (r.userAdded ? 'Added by you' : r.bundled ? 'First run' : r.officialEntry ? 'Catalogue' : 'Other'),
        defaultVisible: false,
      },
      {
        id: 'on',
        label: 'On',
        first: 'desc',
        align: 'right',
        value: (r) => (r.installed ? (r.installedRepository?.enabled !== false ? 1 : 0) : null),
        render: (r) =>
          r.installed ? (
            <Toggle
              on={r.installedRepository?.enabled !== false}
              label={`Ask ${r.name} providers when searching`}
              disabled={busy === `repo:${r.installedRepository?.id ?? r.installedRepository?.url}`}
              onChange={(next) => onToggleRepository(r, next)}
            />
          ) : (
            <Button size="compact" variant="ambient" icon={Plus} onClick={() => onAddRepository(r)}>
              Add
            </Button>
          ),
      },
      {
        id: 'actions',
        label: 'Actions',
        sortable: false,
        align: 'right',
        locked: true,
        value: () => null,
        render: (r) => {
          const missing = missingOf(r);
          const items: MenuItem[] = [
            { label: 'Details', icon: Info, onSelect: () => onInspect(repositoryTarget(r.key)) },
          ];
          if (r.installed) {
            if (missing > 0) {
              items.push({
                label: `Install missing (${missing})`,
                icon: Download,
                onSelect: () => onInstallMissing(r),
              });
            }
            items.push({
              label: 'Remove repository',
              icon: Trash2,
              tone: 'danger',
              separatorBefore: true,
              onSelect: () => onRemoveRepository(r),
            });
          } else {
            items.push({ label: 'Add repository', icon: Plus, onSelect: () => onAddRepository(r) });
          }
          return (
            <Menu
              label={`Actions for ${r.name}`}
              items={items}
              trigger={(props) => (
                <Button
                  {...props}
                  size="compact"
                  variant="ambient"
                  iconOnly
                  icon={MoreHorizontal}
                  aria-label={`More actions for ${r.name}`}
                />
              )}
            />
          );
        },
      },
    ],
    [busy, onInspect, onToggleRepository, onAddRepository, onInstallMissing, onRemoveRepository]
  );

  return (
    <DataTable
      name="installed-repositories"
      noun="repositories"
      rows={rows}
      rowKey={(r) => r.key}
      columns={columns}
      selectable
      toolbar={toolbar}
      defaultSort={{ by: 'name', order: 'asc' }}
      emptyMessage={emptyMessage ?? 'No repositories yet.'}
      activeKey={selectedTarget ? selectedTarget.repoKey : null}
      reveal={reveal}
      onRowClick={(r) => onInspect(repositoryTarget(r.key))}
      bulkActions={(picked, clear) => {
        const installed = picked.filter((r) => r.installed);
        const missing = installed.filter((r) => missingOf(r) > 0);
        const notAdded = picked.filter((r) => !r.installed);
        return (
          <>
            {notAdded.length > 0 ? (
              <Button
                size="compact"
                variant="prominent"
                icon={Plus}
                onClick={() => {
                  notAdded.forEach(onAddRepository);
                  clear();
                }}
              >
                Add {notAdded.length}
              </Button>
            ) : null}
            {missing.length > 0 ? (
              <Button
                size="compact"
                icon={Download}
                onClick={() => {
                  missing.forEach(onInstallMissing);
                  clear();
                }}
              >
                Install missing in {missing.length}
              </Button>
            ) : null}
            {installed.length > 0 ? (
              <>
                <Button
                  size="compact"
                  icon={Power}
                  onClick={() => {
                    installed.forEach((r) => onToggleRepository(r, true));
                    clear();
                  }}
                >
                  Turn on
                </Button>
                <Button
                  size="compact"
                  icon={PowerOff}
                  onClick={() => {
                    installed.forEach((r) => onToggleRepository(r, false));
                    clear();
                  }}
                >
                  Turn off
                </Button>
                <Button
                  size="compact"
                  variant="destructive"
                  icon={Trash2}
                  onClick={() => {
                    installed.forEach(onRemoveRepository);
                    clear();
                  }}
                >
                  Remove {installed.length}
                </Button>
              </>
            ) : null}
          </>
        );
      }}
    />
  );
};
