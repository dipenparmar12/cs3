/**
 * The Installed tab's tables: repositories, extensions and sources.
 *
 * They replace the old tree. Each is the shared DataTable, so search, the
 * filter menus, sorting, choosing columns and Select all / Invert / Clear work
 * the same here as in Browse and Hidden. Language, content, category and
 * repository come from `extensionFacets.ts`, so a filter reads the same on
 * every tab. A row's name or its ⓘ opens the details panel; the switch and the
 * bulk bar change state.
 *
 * The three nest: a repository row opens onto its extensions (installed and,
 * once its list has been read, the ones it offers), an extension row onto its
 * sources, and the counts on a repository row open the same tables in the
 * drill-down dialog (`RepositoryDrilldown`). Every level is the same component
 * with the same actions, read from {@link ExtensionTablesProvider}, so a switch
 * flipped one level down is the switch the top level shows.
 */
import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { Ban, Boxes, CheckCheck, Clock, Download, Info, MoreHorizontal, Plus, Power, PowerOff, Radio, RotateCcw, Trash2 } from 'lucide-react';
import { Button, DataTable, Menu, type DataColumn, type MenuItem } from '../ui';
import { Badge, Toggle } from './primitives';
import { categoryColumn, contentColumn, languageColumn, repositoryColumn } from './extensionFacets';
import { withCategoryUi, withContentUi, withLanguageUi } from './facetIcons';
import type { InventoryRepositoryRow } from './inventoryView';
import { ViewerRatingBadge, viewerRatingColumn } from './viewerRating';
import { useViewerStandings } from '../feedback/viewerStandings';
import {
  extensionTarget,
  providerTarget,
  repositoryState,
  repositoryTarget,
  type InspectorTarget,
} from './inspectorModel';
import {
  canOpenRepository,
  extensionFacts,
  heldOffNote,
  planExtensionBulk,
  planProviderBulk,
  extensionKey,
  extensionLinesFor,
  extensionStatus,
  providerKey,
  providerLinesFor,
  providerStatus,
  sourcesOnFor,
  type DrilldownView,
  type ExtensionLine,
  type ProviderLine,
} from './drilldownModel';
import type { SitePlugin } from '../../types/plugin';
import type { AllowedKeys } from '../../utils/defaultOff';
import type { ExtensionJob } from './useExtensionJobs';

export { extensionKey, type ExtensionLine, type ProviderLine };

/** Everything a row can ask of the screen. One set, so every level of nesting acts the same. */
export interface ExtensionTableActions {
  /** The key of a direct action in progress (`ext:<name>`, `repo:<id>`, `provider:<name>`). */
  busy: string | null;
  installedNames: ReadonlySet<string>;
  /** Extensions the viewer left out of bulk installs. */
  leftOut: ReadonlySet<string>;
  /** Video platforms the viewer turned on (`utils/defaultOff.ts`); the rest are off by default. */
  defaultOffAllowed: AllowedKeys;
  adultAllowed: boolean;
  /** What the details panel shows, so its row is marked in every table that holds it. */
  selectedTarget: InspectorTarget | null;
  /** The queue's job for a target (`ext:<name>`), if any. */
  jobFor(target: string): ExtensionJob | null;
  /** The repository's stored list; `undefined` when it was never read. */
  listingFor(row: InventoryRepositoryRow): SitePlugin[] | null | undefined;
  inspect(target: InspectorTarget): void;
  openDrilldown(row: InventoryRepositoryRow, view: DrilldownView): void;
  toggleExtension(internalName: string, enabled: boolean): void;
  setExtensionsEnabled(internalNames: string[], enabled: boolean): void;
  uninstall(internalNames: string[]): void;
  install(plugins: SitePlugin[], repositoryUrl: string): void;
  retryJob(id: string): void;
  cancelJob(id: string): void;
  setLeftOut(internalNames: string[], leftOut: boolean): void;
  toggleProvider(name: string, enabled: boolean): void;
  setProvidersEnabled(names: string[], enabled: boolean): void;
  toggleRepository(row: InventoryRepositoryRow, enabled: boolean): void;
  addRepository(row: InventoryRepositoryRow): void;
  installMissing(row: InventoryRepositoryRow): void;
  removeRepository(row: InventoryRepositoryRow): void;
}

const TableActions = createContext<ExtensionTableActions | null>(null);

export const ExtensionTablesProvider: React.FC<{ value: ExtensionTableActions; children: React.ReactNode }> = ({
  value,
  children,
}) => <TableActions.Provider value={value}>{children}</TableActions.Provider>;

export function useTableActions(): ExtensionTableActions {
  const actions = useContext(TableActions);
  if (!actions) throw new Error('Extension tables need an ExtensionTablesProvider above them.');
  return actions;
}

const active = (job: ExtensionJob | null) => job !== null && (job.state === 'queued' || job.state === 'running');
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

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

/**
 * A count that opens what it counts. It reads as the number it is; the
 * underline on hover and the pointer say it opens.
 */
const CountLink: React.FC<{ children: React.ReactNode; title: string; onClick(): void }> = ({ children, title, onClick }) => (
  <button type="button" className="ext-count-link" title={title} onClick={onClick}>
    {children}
  </button>
);

/** What a not-installed row offers in place of a switch: Install, or the job doing it. */
const InstallCell: React.FC<{ line: ExtensionLine }> = ({ line }) => {
  const actions = useTableActions();
  const plugin = line.plugin!;
  const job = actions.jobFor(`ext:${plugin.internalName}`);
  if (job?.state === 'queued') {
    return (
      <Button size="compact" variant="ambient" icon={Clock} title="Waiting for a free slot. Click to cancel." onClick={() => actions.cancelJob(job.id)}>
        Waiting
      </Button>
    );
  }
  if (job?.state === 'running') {
    return (
      <Button size="compact" loading disabled>
        Installing{job.percent ? ` ${Math.round(job.percent)}%` : '…'}
      </Button>
    );
  }
  if (job?.state === 'failed') {
    return (
      <Button size="compact" icon={RotateCcw} title={job.message ?? 'The install failed'} onClick={() => actions.retryJob(job.id)}>
        Retry
      </Button>
    );
  }
  return (
    <Button
      size="compact"
      variant="ambient"
      icon={Download}
      aria-label={`Install ${plugin.name}`}
      onClick={() => actions.install([plugin], line.row.fetchUrl || line.row.url)}
    >
      Install
    </Button>
  );
};

export const ExtensionsTable: React.FC<{
  rows: readonly InventoryRepositoryRow[];
  /**
   * One repository's stored list. Given, the table also lists what the
   * repository offers that is not installed, with Install in place of the switch.
   */
  listing?: readonly SitePlugin[] | null;
  /** Storage name for the table's remembered layout. */
  name?: string;
  /** All of one repository: its column starts hidden. */
  scoped?: boolean;
  /** Drawn inside another table's row: no further nesting, table view only. */
  nested?: boolean;
  emptyMessage?: string;
  reveal?: { key: string; token: number } | null;
  toolbar?: React.ReactNode;
}> = ({ rows, listing, name = 'installed-extensions', scoped, nested, emptyMessage, reveal = null, toolbar }) => {
  const actions = useTableActions();
  const { busy, installedNames, leftOut, adultAllowed, selectedTarget, defaultOffAllowed } = actions;
  const lines = useMemo(
    () => extensionLinesFor(rows, { listing, installedNames, leftOut, adultAllowed, defaultOffAllowed }),
    [rows, listing, installedNames, leftOut, adultAllowed, defaultOffAllowed]
  );
  const [notesOpen, setNotesOpen] = useState(false);
  // The viewer's thumbs from the player: a badge only where they move a source.
  const standings = useViewerStandings();
  const hasNotes = lines.some((l) => l.entry !== null && l.entry.providers.length === 0 && !l.entry.extension.notLoaded);

  const columns = useMemo<DataColumn<ExtensionLine>[]>(
    () => [
      {
        id: 'name',
        label: 'Extension',
        locked: true,
        value: (l) => extensionFacts(l).name,
        render: (l) => {
          const facts = extensionFacts(l);
          return (
            <>
              {facts.name}
              {facts.version ? <span className="dt__ver">v{facts.version}</span> : null}
              {l.entry ? <ViewerRatingBadge providers={l.entry.providers.map((p) => p.name)} standings={standings} /> : null}
            </>
          );
        },
      },
      { ...repositoryColumn<ExtensionLine>((l) => l.row.name), defaultVisible: !scoped },
      viewerRatingColumn<ExtensionLine>((l) => (l.entry ? l.entry.providers.map((p) => p.name) : []), standings),
      {
        id: 'sources',
        label: 'Sources on',
        first: 'desc',
        value: (l) => (l.entry ? sourcesOnFor(l.entry) : null),
        render: (l) =>
          !l.entry || l.entry.extension.notLoaded ? (
            '—'
          ) : l.entry.providers.length === 0 ? (
            <Note>{l.entry.extension.unavailableReason ?? 'None registered'}</Note>
          ) : (
            `${sourcesOnFor(l.entry)} of ${l.entry.providers.length}`
          ),
      },
      withLanguageUi(languageColumn<ExtensionLine>((l) => extensionFacts(l).language, { defaultVisible: false })),
      withContentUi(contentColumn<ExtensionLine>((l) => extensionFacts(l).tvTypes, { defaultVisible: false, adultAllowed })),
      {
        id: 'version',
        label: 'Version',
        first: 'desc',
        value: (l) => extensionFacts(l).version,
        defaultVisible: false,
      },
      {
        id: 'providers',
        label: 'Providers',
        filter: 'text',
        value: (l) => (l.entry ? l.entry.providers.map((p) => p.name).join(', ') : ''),
        defaultVisible: false,
        render: (l) => <span className="dt__clip">{l.entry ? l.entry.providers.map((p) => p.name).join(', ') : ''}</span>,
      },
      /*
       * One status, in one place: the switch says on or off, and a badge
       * beside it only when that is not the whole story (its repository is
       * off, none of its sources are on, it cannot load). A separate "On"
       * label column beside an "On" switch read as two different states.
       * A row that is only listed has Install where the switch would be.
       */
      {
        id: 'status',
        label: 'Status',
        filter: 'select',
        align: 'right',
        first: 'desc',
        value: extensionStatus,
        render: (l) => {
          const status = extensionStatus(l);
          if (!l.entry) {
            return (
              <span className="ext-status">
                {l.leftOut ? (
                  <Badge title="Bulk installs skip it; Install still works">Excluded</Badge>
                ) : l.heldOff ? (
                  <Badge title="A video platform: bulk installs skip it until you install or turn it on yourself">Off by default</Badge>
                ) : null}
                <InstallCell line={l} />
              </span>
            );
          }
          const { extension } = l.entry;
          const on = extension.enabled !== false;
          const repoOn = l.row.installedRepository?.enabled !== false;
          return (
            <span className="ext-status">
              {status === 'Off by default' ? (
                <Badge title={extension.defaultOff}>Off by default</Badge>
              ) : status === 'Getting ready' ? (
                <Badge title="It is starting for the first time. You can search and play meanwhile.">{status}</Badge>
              ) : status === 'On' || status === 'Off' ? null : (
                <Badge tone="warning">{status}</Badge>
              )}
              <Toggle
                on={on}
                suppressedReason={!repoOn ? `${l.row.name} is off` : undefined}
                label={`Turn ${extension.name} ${on ? 'off' : 'on'}`}
                disabled={busy === `ext:${extension.internalName}`}
                onChange={(next) => actions.toggleExtension(extension.internalName, next)}
              />
            </span>
          );
        },
      },
    ],
    [busy, scoped, adultAllowed, actions, standings]
  );

  const activeKey =
    selectedTarget && selectedTarget.kind !== 'repository'
      ? extensionKey(selectedTarget.repoKey, selectedTarget.extensionInternalName)
      : null;

  return (
    <NotesOpen.Provider value={notesOpen}>
      <DataTable
        name={name}
        noun="extensions"
        rows={lines}
        rowKey={(l) => l.key}
        columns={columns}
        selectable
        views={nested ? ['table'] : undefined}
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
        rowDisabled={(l) => active(actions.jobFor(`ext:${extensionFacts(l).internalName}`))}
        rowClassName={(l) => (l.entry ? undefined : 'ext-row--listed')}
        onRowClick={(l) => actions.inspect(extensionTarget(l.row.key, extensionFacts(l).internalName))}
        renderExpanded={
          nested
            ? undefined
            : (l) => (
                <ProvidersTable rows={[l.row]} extension={l.entry!.extension.internalName} name="extension-sources" nested />
              )
        }
        canExpand={(l) => l.entry !== null && l.entry.providers.length > 0}
        expandLabel={(l, open) => `${open ? 'Hide' : 'Show'} the sources in ${extensionFacts(l).name}`}
        bulkActions={(picked, clear) => {
          const installed = picked.filter((l) => l.entry !== null);
          const listed = picked.filter((l) => l.entry === null);
          // Each action names how many it changes and only shows when it would change some.
          // A video platform off by default is passed by: it comes on from its own row (`utils/defaultOff.ts`).
          const plan = planExtensionBulk(picked);
          const off = plan.turnOn;
          const on = plan.turnOff;
          const toLeaveOut = listed.filter((l) => !l.leftOut).map((l) => l.plugin!.internalName);
          const toInclude = listed.filter((l) => l.leftOut).map((l) => l.plugin!.internalName);
          return (
            <>
              {plan.heldOff > 0 ? <span className="dt__muted">{heldOffNote(plan.heldOff)}</span> : null}
              {plan.excluded > 0 ? <span className="dt__muted">{plan.excluded} excluded, skipped by Install.</span> : null}
              {plan.install.length > 0 ? (
                <Button
                  size="compact"
                  variant="prominent"
                  icon={Download}
                  onClick={() => {
                    const byRepository = new Map<string, SitePlugin[]>();
                    for (const l of plan.install) {
                      const url = l.row.fetchUrl || l.row.url;
                      byRepository.set(url, [...(byRepository.get(url) ?? []), l.plugin!]);
                    }
                    byRepository.forEach((plugins, url) => actions.install(plugins, url));
                    clear();
                  }}
                >
                  Install {plan.install.length}
                </Button>
              ) : null}
              {toLeaveOut.length > 0 ? (
                <Button
                  size="compact"
                  icon={Ban}
                  title="Bulk installs (Install the rest, Install all) skip these; Install still works"
                  onClick={() => {
                    actions.setLeftOut(toLeaveOut, true);
                    clear();
                  }}
                >
                  Exclude {toLeaveOut.length}
                </Button>
              ) : null}
              {toInclude.length > 0 ? (
                <Button
                  size="compact"
                  icon={CheckCheck}
                  title="Bulk installs include these again"
                  onClick={() => {
                    actions.setLeftOut(toInclude, false);
                    clear();
                  }}
                >
                  Include {toInclude.length}
                </Button>
              ) : null}
              {off.length > 0 ? (
                <Button
                  size="compact"
                  icon={Power}
                  onClick={() => {
                    actions.setExtensionsEnabled(off, true);
                    clear();
                  }}
                >
                  Turn on {off.length}
                </Button>
              ) : null}
              {on.length > 0 ? (
                <Button
                  size="compact"
                  icon={PowerOff}
                  onClick={() => {
                    actions.setExtensionsEnabled(on, false);
                    clear();
                  }}
                >
                  Turn off {on.length}
                </Button>
              ) : null}
              {installed.length > 0 ? (
                <Button
                  size="compact"
                  variant="destructive"
                  icon={Trash2}
                  onClick={() => {
                    actions.uninstall(installed.map((l) => l.entry!.extension.internalName));
                    clear();
                  }}
                >
                  Uninstall {installed.length}
                </Button>
              ) : null}
            </>
          );
        }}
      />
    </NotesOpen.Provider>
  );
};

/**
 * Sources (providers): what a search actually asks. The same switch as the
 * details panel's, with the reason a switch that is on asks nothing (its
 * extension or repository is off) said beside it.
 */
export const ProvidersTable: React.FC<{
  rows: readonly InventoryRepositoryRow[];
  /** Only this extension's sources. */
  extension?: string;
  name?: string;
  /** All of one repository: its column starts hidden. */
  scoped?: boolean;
  nested?: boolean;
  emptyMessage?: string;
}> = ({ rows, extension, name = 'repository-sources', scoped, nested, emptyMessage }) => {
  const actions = useTableActions();
  const { busy, selectedTarget, adultAllowed } = actions;
  const lines = useMemo(() => providerLinesFor(rows, extension), [rows, extension]);
  const standings = useViewerStandings();

  const columns = useMemo<DataColumn<ProviderLine>[]>(
    () => [
      {
        id: 'name',
        label: 'Source',
        locked: true,
        value: (l) => l.provider.name,
        render: (l) => (
          <>
            {l.provider.name}
            {l.provider.adult ? <Badge tone="warning">18+</Badge> : null}
            <ViewerRatingBadge providers={[l.provider.name]} standings={standings} />
          </>
        ),
      },
      {
        id: 'extension',
        label: 'Extension',
        filter: 'select',
        value: (l) => l.entry.extension.name,
        defaultVisible: !extension,
      },
      { ...repositoryColumn<ProviderLine>((l) => l.row.name), defaultVisible: !scoped && !extension },
      viewerRatingColumn<ProviderLine>((l) => [l.provider.name], standings),
      withLanguageUi(languageColumn<ProviderLine>((l) => l.provider.lang ?? l.entry.extension.language)),
      withContentUi(contentColumn<ProviderLine>((l) => l.provider.supportedTypes, { adultAllowed })),
      {
        id: 'status',
        label: 'Status',
        filter: 'select',
        align: 'right',
        first: 'desc',
        value: providerStatus,
        render: (l) => {
          const status = providerStatus(l);
          const on = l.provider.enabled !== false;
          const reason =
            status === 'Repository off'
              ? `${l.row.name} is off`
              : status === 'Extension off'
                ? `${l.entry.extension.name} is off`
                : undefined;
          return (
            <span className="ext-status">
              {status === 'Off by default' ? (
                <Badge title={l.provider.defaultOff}>Off by default</Badge>
              ) : status === 'On' || status === 'Off' ? null : (
                <Badge tone="warning">{status}</Badge>
              )}
              <Toggle
                on={on}
                suppressedReason={reason}
                label={`Ask ${l.provider.name} when searching`}
                disabled={busy === `provider:${l.provider.name}` || busy === 'providers:bulk'}
                onChange={(next) => actions.toggleProvider(l.provider.name, next)}
              />
            </span>
          );
        },
      },
    ],
    [busy, extension, scoped, adultAllowed, actions, standings]
  );

  const activeKey =
    selectedTarget?.kind === 'provider'
      ? providerKey(selectedTarget.repoKey, selectedTarget.extensionInternalName, selectedTarget.providerName)
      : null;

  return (
    <DataTable
      name={name}
      noun="sources"
      rows={lines}
      rowKey={(l) => l.key}
      columns={columns}
      selectable
      views={nested ? ['table'] : undefined}
      defaultSort={{ by: 'name', order: 'asc' }}
      emptyMessage={emptyMessage ?? 'No sources registered.'}
      activeKey={activeKey}
      onRowClick={(l) => actions.inspect(providerTarget(l.row.key, l.entry.extension.internalName, l.provider.name))}
      bulkActions={(picked, clear) => {
        // Turn on passes a video platform's sources by; each comes on from its own switch.
        const plan = planProviderBulk(picked);
        const off = plan.turnOn;
        const on = plan.turnOff;
        return (
          <>
            {plan.heldOff > 0 ? <span className="dt__muted">{heldOffNote(plan.heldOff)}</span> : null}
            {off.length > 0 ? (
              <Button
                size="compact"
                icon={Power}
                onClick={() => {
                  actions.setProvidersEnabled(off, true);
                  clear();
                }}
              >
                Turn on {off.length}
              </Button>
            ) : null}
            {on.length > 0 ? (
              <Button
                size="compact"
                icon={PowerOff}
                onClick={() => {
                  actions.setProvidersEnabled(on, false);
                  clear();
                }}
              >
                Turn off {on.length}
              </Button>
            ) : null}
          </>
        );
      }}
    />
  );
};

const missingOf = (row: InventoryRepositoryRow) =>
  row.installed && row.listedCount !== null ? Math.max(0, row.listedCount - row.installedCount) : 0;

export const RepositoriesTable: React.FC<{
  rows: InventoryRepositoryRow[];
  emptyMessage?: string;
  reveal: { key: string; token: number } | null;
  toolbar?: React.ReactNode;
}> = ({ rows, emptyMessage, reveal, toolbar }) => {
  const actions = useTableActions();
  const { busy, selectedTarget } = actions;
  const columns = useMemo<DataColumn<InventoryRepositoryRow>[]>(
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
        id: 'installed',
        label: 'Installed',
        first: 'desc',
        value: (r) => (r.installed ? r.installedCount : null),
        render: (r) => {
          const text = r.installed
            ? `${r.installedCount}${r.listedCount === null ? '' : ` of ${r.listedCount}`}`
            : r.listedCount === null
              ? 'Not checked'
              : `${r.listedCount} available`;
          // A count opens what it counts; "Not checked" has nothing to open yet.
          if (r.installedCount === 0 && !r.listedCount) return text;
          return (
            <CountLink title={`Show the extensions in ${r.name}`} onClick={() => actions.openDrilldown(r, 'extensions')}>
              {text}
            </CountLink>
          );
        },
      },
      {
        id: 'sources',
        label: 'Sources on',
        first: 'desc',
        value: (r) => (r.installed ? r.enabledProviderCount : null),
        render: (r) =>
          r.installed && r.providerCount > 0 ? (
            <CountLink title={`Show the sources in ${r.name}`} onClick={() => actions.openDrilldown(r, 'sources')}>
              {r.enabledProviderCount} of {r.providerCount}
            </CountLink>
          ) : (
            '—'
          ),
      },
      withLanguageUi(languageColumn<InventoryRepositoryRow>((r) => r.language)),
      withCategoryUi(categoryColumn<InventoryRepositoryRow>((r) => r.category, { defaultVisible: false })),
      {
        id: 'origin',
        label: 'Origin',
        filter: 'select',
        value: (r) => (r.userAdded ? 'Added by you' : r.bundled ? 'First run' : r.officialEntry ? 'Catalogue' : 'Other'),
        defaultVisible: false,
      },
      // State and switch together, as on the extensions table.
      {
        id: 'state',
        label: 'Status',
        filter: 'select',
        align: 'right',
        value: (r) => repositoryState(r).label,
        render: (r) => {
          const s = repositoryState(r);
          return r.installed ? (
            <span className="ext-status">
              {s.tone === 'warning' ? (
                <Badge tone="warning">{s.label}</Badge>
              ) : s.label === 'Getting ready' ? (
                <Badge title="Its extensions are starting for the first time. You can search and play meanwhile.">
                  {s.label}
                </Badge>
              ) : null}
              <Toggle
                on={r.installedRepository?.enabled !== false}
                label={`Ask ${r.name} providers when searching`}
                disabled={busy === `repo:${r.installedRepository?.id ?? r.installedRepository?.url}`}
                onChange={(next) => actions.toggleRepository(r, next)}
              />
            </span>
          ) : (
            <Button size="compact" variant="ambient" icon={Plus} onClick={() => actions.addRepository(r)}>
              Add
            </Button>
          );
        },
      },
      {
        id: 'actions',
        label: 'Actions',
        sortable: false,
        filter: false,
        align: 'right',
        locked: true,
        value: () => null,
        render: (r) => {
          const missing = missingOf(r);
          const items: MenuItem[] = [
            { label: 'Details', icon: Info, onSelect: () => actions.inspect(repositoryTarget(r.key)) },
          ];
          if (r.installedCount > 0 || (r.listedCount ?? 0) > 0) {
            items.push({ label: 'Show extensions', icon: Boxes, onSelect: () => actions.openDrilldown(r, 'extensions') });
          }
          if (r.providerCount > 0) {
            items.push({ label: 'Show sources', icon: Radio, onSelect: () => actions.openDrilldown(r, 'sources') });
          }
          if (r.installed) {
            if (missing > 0) {
              items.push({
                label: `Install missing (${missing})`,
                icon: Download,
                separatorBefore: true,
                onSelect: () => actions.installMissing(r),
              });
            }
            items.push({
              label: 'Remove repository',
              icon: Trash2,
              tone: 'danger',
              separatorBefore: true,
              onSelect: () => actions.removeRepository(r),
            });
          } else {
            items.push({ label: 'Add repository', icon: Plus, separatorBefore: true, onSelect: () => actions.addRepository(r) });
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
    [busy, actions]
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
      onRowClick={(r) => actions.inspect(repositoryTarget(r.key))}
      renderExpanded={(r) => (
        <ExtensionsTable
          rows={[r]}
          listing={actions.listingFor(r)}
          name="repository-extensions"
          scoped
          nested
          emptyMessage={`Nothing from ${r.name} is installed, and its list has not been read yet.`}
        />
      )}
      canExpand={(r) => canOpenRepository(r, actions.listingFor(r))}
      expandLabel={(r, open) => `${open ? 'Hide' : 'Show'} the extensions in ${r.name}`}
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
                  notAdded.forEach(actions.addRepository);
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
                title={`Installs what ${plural(missing.length, 'repository', 'repositories')} list and you do not have`}
                onClick={() => {
                  missing.forEach(actions.installMissing);
                  clear();
                }}
              >
                Install missing in {missing.length}
              </Button>
            ) : null}
            {installed.length > 0 ? (
              <>
                {installed.some((r) => r.installedRepository?.enabled === false) ? (
                  <Button
                    size="compact"
                    icon={Power}
                    onClick={() => {
                      installed.filter((r) => r.installedRepository?.enabled === false).forEach((r) => actions.toggleRepository(r, true));
                      clear();
                    }}
                  >
                    Turn on {installed.filter((r) => r.installedRepository?.enabled === false).length}
                  </Button>
                ) : null}
                {installed.some((r) => r.installedRepository?.enabled !== false) ? (
                  <Button
                    size="compact"
                    icon={PowerOff}
                    onClick={() => {
                      installed.filter((r) => r.installedRepository?.enabled !== false).forEach((r) => actions.toggleRepository(r, false));
                      clear();
                    }}
                  >
                    Turn off {installed.filter((r) => r.installedRepository?.enabled !== false).length}
                  </Button>
                ) : null}
                <Button
                  size="compact"
                  variant="destructive"
                  icon={Trash2}
                  onClick={() => {
                    installed.forEach(actions.removeRepository);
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
