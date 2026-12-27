/**
 * The extensions manager: one table over every repository and extension,
 * installed or not (`buildInventory`), with filters for what to show. Rows show
 * by repository or by extension; a repository opens in place. "Updates" is a
 * filter too; finding and installing them is one button in the header
 * (`UpdateButton.tsx`), never a row. Excluded and the built-in sources are tabs
 * of their own.
 */
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Boxes,
  Check,
  Eye,
  EyeOff,
  FileDown,
  Globe,
  Info,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useExtensionCatalog } from './useExtensionCatalog';
import { ExtensionUpdates } from '../ExtensionUpdates';
import { UpdateButton } from './UpdateButton';
import { InstallEverythingButton } from './InstallEverything';
import { useExtensionUpdates } from './useExtensionUpdates';
import { Button, Chip, Dialog, Menu } from '../ui';
import { AddRepositoryDialog } from './AddRepositoryDialog';
import { BulkConfirmDialog } from './BulkConfirmDialog';
import { BulkInstallDialog } from './BulkInstallDialog';
import { ExcludedTab } from './ExcludedTab';
import { ProblemsTable } from './ProblemsTable';
import { useExtensionFailures } from './useExtensionFailures';
import { ExtensionLoadNotice } from './ExtensionLoadNotice';
import { buildExcludedEntries, excludedGroup, type ExcludedEntry } from './excludedModel';
import {
  filterTree,
  planBulk,
  extKey,
  NO_FILTER,
} from './bulkSelection';
import { BuiltInSources } from './BuiltInSources';
import { countJobs, jobsLine } from './jobCounts';
import { JobsTray, SHOW_JOBS } from './JobsTray';
import { useExtensionJobs, useOnJobsSettled } from './useExtensionJobs';
import type { SitePlugin } from '../../types/plugin';
import './extensions.css';
import './extensions-overrides.css';
import { describeError } from '../../utils/errors';
import { AdultContentSetting } from '../AdultContentSetting';
import { RegionSettings } from '../regions/RegionSettings';
import { useAdultState } from '../../utils/useAdultMode';
import { rememberListing, useCatalogListings } from './useCatalogListings';
import {
  describeExclusions,
  planCatalogInstall,
  type CatalogInstallPlan,
} from './catalogInstall';
import {
  buildInventory,
  identityOf,
  readStoredExtensionView,
  storeExtensionView,
  type InventoryRepositoryRow,
} from './inventoryView';
import {
  ExtensionTablesProvider,
  ExtensionsTable,
  RepositoriesTable,
  extensionKey,
  type ExtensionTableActions,
} from './InstalledTables';
import { RepositoryDrilldown } from './RepositoryDrilldown';
import {
  DETAILS_PLACEMENT_KEY,
  INSTALLED_VIEW_KEY,
  extensionLinesFor,
  lineShown,
  listingForRow,
  searchLines,
  readDetailsPlacement,
  readInstalledView,
  type DetailsPlacement,
  type DrilldownView,
  type ExtensionLine,
  type ShowFilter,
  type InstalledListView,
} from './drilldownModel';
import { profileStorage } from '../../utils/profileStorage';
import { backupClient } from '../../utils/backupClient';
import { useSessionState } from '../../utils/useSessionState';
import { EntityInspector } from './EntityInspector';
import { allowedExtensionKey, allowedProviderKey } from '../../utils/defaultOff';
import {
  currentInspectorTarget,
  EMPTY_INSPECTOR_HISTORY,
  historyHasNext,
  historyHasPrevious,
  openInspectorTarget,
  resolveInspectorTarget,
  stepInspectorHistory,
  type InspectorHistory,
  type InspectorTarget,
} from './inspectorModel';

/** A tab, or on the Extensions tab the filter it stands on. */
export type ExtensionsTab = ShowFilter | 'excluded' | 'builtin';
type Tab = ExtensionsTab;

const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: 'all', label: 'Extensions', hint: 'Every repository and extension: install, turn on or off, update or remove' },
  { id: 'excluded', label: 'Excluded', hint: 'Turned off, removed, or left out: bulk and automatic actions skip them' },
  { id: 'builtin', label: 'Built-in', hint: 'Sources that ship inside the app: switch them on or off' },
];

const ALL_INVENTORY_FILTERS = {
  query: '',
  tags: new Set<string>(),
  languages: new Set<string>(),
  categories: new Set<string>(),
  status: 'all',
  includeUnavailable: true,
};

function storedView(): Tab {
  return readStoredExtensionView(typeof window !== 'undefined' ? window.localStorage : null) ?? 'all';
}

export const ExtensionsScreen: React.FC<{
  /** The tab to open on — the update notice opens Updates. */
  initialTab?: ExtensionsTab;
}> = ({ initialTab }) => {
  const { state, busy, refresh, actions, browseRepository, peekRepository } = useExtensionCatalog();
  const adult = useAdultState();
  const [adultOpen, setAdultOpen] = useState(false);
  const [regionsOpen, setRegionsOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [addingRepository, setAddingRepository] = useState(false);
  const jobs = useExtensionJobs();
  /** The ones the progress window holds; updates and "Install everything" have their own. */
  const ownJobs = jobs.snapshot.jobs.filter((job) => !job.group);
  // The tree is re-read, never predicted, once background work lands.
  useOnJobsSettled(jobs.snapshot, () => void refresh());
  const [tab, setTabState] = useState<Tab>(() => initialTab ?? storedView());
  /** The filter over the table, or null on the other two tabs. */
  const show: ShowFilter | null = tab === 'excluded' || tab === 'builtin' ? null : tab;
  const [query, setQuery] = useSessionState('extensions.query', '');
  // The box answers every key at once; the table follows.
  const find = useDeferredValue(query);
  const setTab = useCallback((next: Tab) => {
    setTabState(next);
    storeExtensionView(typeof window !== 'undefined' ? window.localStorage : null, next);
  }, []);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  const updates = useExtensionUpdates(() => void refresh());
  const activeUpdates = updates.active;
  const failures = useExtensionFailures();
  const updatesReady = useMemo(() => new Set(activeUpdates.map((update) => update.internalName)), [activeUpdates]);

  const installedNames = useMemo(
    () => new Set(state.installedPlugins.map((plugin) => plugin.internalName)),
    [state.installedPlugins]
  );

  const [installPlan, setInstallPlan] = useState<CatalogInstallPlan | null>(null);
  /** Opened with "Look first": listed like the rest, but not added. */
  const [lookedAt, setLookedAt] = useState<string[]>([]);
  /**
   * The stored plugin lists, so the table holds what nobody has installed yet and
   * a repository says how many it lists: the catalogue's, and those of addresses
   * the viewer added or is looking at. Reading is a peek, no fetch.
   */
  const listed = useMemo(() => {
    const known = new Set(state.official.map((repository) => repository.rawRepoUrl));
    return [
      ...state.official,
      ...[...state.installedRepositories, ...lookedAt]
        .filter((address) => !known.has(address))
        .map((address) => ({ rawRepoUrl: address, url: address })),
    ];
  }, [state.official, state.installedRepositories, lookedAt]);
  /*
   * One module-level map the hook fills in place, so its identity never
   * changes: what reads it also keys on `listingsSize`, or a list that lands
   * after the tree left Installed saying "2" where it now knows "2 of 4".
   */
  const catalogListings = useCatalogListings(listed, tab !== 'builtin', adult.allowed);
  const listingsSize = catalogListings.size;
  const activeTargets = useMemo(
    () =>
      new Set(
        jobs.snapshot.jobs
          .filter((job) => job.state === 'queued' || job.state === 'running')
          .map((job) => job.target)
      ),
    [jobs.snapshot]
  );
  const uninstalledSet = useMemo(
    () => new Set(state.uninstalledExtensions),
    [state.uninstalledExtensions]
  );
  const bulkExcludedSet = useMemo(
    () => new Set(state.bulkExcludedExtensions),
    [state.bulkExcludedExtensions]
  );
  const removedSet = useMemo(() => new Set(state.removedRepositories), [state.removedRepositories]);
  const defaultOffAllowedSet = useMemo(
    () => new Set(state.defaultOffAllowed),
    [state.defaultOffAllowed]
  );
  // The viewer's own off switches. A video platform held off by default is not
  // one (`utils/defaultOff.ts`): it is counted as that, not as "excluded by you".
  const disabledExtensionsSet = useMemo(
    () =>
      new Set(
        state.tree.flatMap((repo) =>
          repo.extensions
            .filter((ext) => ext.enabled === false && !ext.defaultOff)
            .map((ext) => ext.internalName)
        )
      ),
    [state.tree]
  );
  const repositoryNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const repo of state.official) {
      if (repo.rawRepoUrl) map.set(repo.rawRepoUrl, repo.name);
      if (repo.url) map.set(repo.url, repo.name);
    }
    for (const repo of state.tree) {
      if (repo.url) map.set(repo.url, repo.name);
      if (repo.id) map.set(repo.id, repo.name);
    }
    return map;
  }, [state.official, state.tree]);
  const excludedEntries = useMemo(
    () =>
      buildExcludedEntries({
        tree: state.tree,
        uninstalledExtensions: state.uninstalledExtensions,
        bulkExcludedExtensions: state.bulkExcludedExtensions,
        languageOffExtensions: state.languageOffExtensions,
        removedRepositories: state.removedRepositories,
        disabledProviders: state.disabledProviders,
        defaultOffAllowed: defaultOffAllowedSet,
        catalogListings,
        repositoryNames,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.tree, state.uninstalledExtensions, state.bulkExcludedExtensions, state.languageOffExtensions, state.removedRepositories, state.disabledProviders, defaultOffAllowedSet, catalogListings, listingsSize, repositoryNames]
  );
  const excludedByViewer = excludedEntries.filter((entry) => excludedGroup(entry) === 'yours').length;
  const installMatching = useCallback(
    (plan: CatalogInstallPlan, excludedExtensionNames?: string[]) => {
      if (excludedExtensionNames && excludedExtensionNames.length > 0) {
        void actions.addBulkExcluded(excludedExtensionNames);
      }
      const requests = [
        ...plan.items.map((item) => ({
          kind: 'install' as const,
          plugin: item.plugin,
          repositoryUrl: item.repositoryUrl,
          bulk: true,
        })),
        ...plan.unread.map((repository) => ({
          kind: 'installRepository' as const,
          url: repository.url,
          name: repository.name,
          bulk: true,
        })),
      ];
      if (requests.length > 0) void jobs.enqueue(requests);
    },
    [actions, jobs]
  );
  const restoreExcluded = useCallback(
    async (entries: ExcludedEntry[]) => {
      const api = window.cloudstream;
      if (!api || entries.length === 0) return;
      const repoIds: string[] = [];
      const extIds: string[] = [];
      const provIds: string[] = [];
      const uninstalledIds: string[] = [];
      const bulkIds: string[] = [];
      const defaultOffKeys: string[] = [];
      for (const entry of entries) {
        if (entry.reason === 'default-off' && entry.plugin && entry.repositoryUrl) {
          // Not here yet: turning it on is installing it.
          void jobs.enqueue([{ kind: 'install', plugin: entry.plugin, repositoryUrl: entry.repositoryUrl, switchOn: true }]);
        } else if (entry.reason === 'default-off') {
          defaultOffKeys.push(
            entry.entityKind === 'provider' ? allowedProviderKey(entry.id) : allowedExtensionKey(entry.id)
          );
        } else if (entry.reason === 'removed') {
          void jobs.enqueue([{ kind: 'addRepository', url: entry.id, name: entry.name }]);
        } else if (entry.reason === 'disabled' || entry.reason === 'language') {
          if (entry.entityKind === 'repository') repoIds.push(entry.id);
          else if (entry.entityKind === 'extension') extIds.push(entry.id);
          else provIds.push(entry.id);
        } else if (entry.reason === 'uninstalled') {
          uninstalledIds.push(entry.id);
        } else if (entry.reason === 'bulk-excluded') {
          bulkIds.push(entry.id);
        }
      }
      if (repoIds.length > 0) await api.setRepositoriesEnabled(repoIds, true);
      if (extIds.length > 0) await api.setExtensionsEnabled(extIds, true);
      if (provIds.length > 0) await api.setProvidersEnabled(provIds, true);
      if (uninstalledIds.length > 0) await actions.removeUninstalledExclusion(uninstalledIds);
      if (bulkIds.length > 0) await actions.removeBulkExcluded(bulkIds);
      // Restoring a video platform is the viewer turning that one on.
      if (defaultOffKeys.length > 0) await api.setDefaultOffAllowed?.(defaultOffKeys, true);
      if (repoIds.length > 0 || extIds.length > 0 || provIds.length > 0 || defaultOffKeys.length > 0) {
        await refresh();
      }
    },
    [actions, jobs, refresh]
  );

  const inventoryAll = useMemo(
    () =>
      buildInventory({
        tree: state.tree,
        official: state.official,
        installedRepositories: state.installedRepositories,
        lookedAt,
        installedNames,
        listings: catalogListings,
        adultAllowed: adult.allowed,
        filters: ALL_INVENTORY_FILTERS,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.tree, state.official, state.installedRepositories, lookedAt, installedNames, catalogListings, listingsSize, adult.allowed]
  );
  const inventoryRef = useRef(inventoryAll);
  inventoryRef.current = inventoryAll;
  const [history, setHistory] = useState<InspectorHistory>(EMPTY_INSPECTOR_HISTORY);
  const inspectedTarget = currentInspectorTarget(history);
  const inspectedRepoKey = inspectedTarget?.repoKey ?? null;
  const inspectToken = useRef(0);
  const [inspectPlugins, setInspectPlugins] = useState<SitePlugin[]>([]);
  const [inspectWarnings, setInspectWarnings] = useState<string[]>([]);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);

  // Read the inspected repository's stored listing once per repository key.
  // Moving between its extensions and providers keeps the loaded listing.
  useEffect(() => {
    const token = ++inspectToken.current;
    const current = () => token === inspectToken.current;
    setInspectError(null);
    setInspectPlugins([]);
    setInspectWarnings([]);
    if (!inspectedRepoKey) {
      setInspectLoading(false);
      return;
    }
    const row = inventoryRef.current.repositories.find((entry) => entry.key === inspectedRepoKey);
    if (!row) {
      setInspectLoading(false);
      return;
    }
    setInspectLoading(true);
    const address = row.fetchUrl || row.url;
    void (async () => {
      const cached = await peekRepository(address).catch(() => null);
      if (!current()) return;
      if (cached) {
        setInspectPlugins(cached.plugins ?? []);
        setInspectWarnings(cached.warnings ?? []);
        setInspectLoading(false);
      }

      try {
        const result = await browseRepository(address);
        if (!current()) return;
        setInspectPlugins(result.plugins ?? []);
        setInspectWarnings(result.warnings ?? []);
      } catch (error) {
        if (current() && !cached) setInspectError(describeError(error));
      } finally {
        if (current()) setInspectLoading(false);
      }
    })();
  }, [inspectedRepoKey, browseRepository, peekRepository, adult.allowed]);

  const resolution = useMemo(
    () =>
      inspectedTarget
        ? resolveInspectorTarget(inventoryAll, inspectedTarget, inspectPlugins)
        : null,
    [inventoryAll, inspectedTarget, inspectPlugins]
  );

  const openInspector = useCallback((target: InspectorTarget) => {
    setHistory((current) => openInspectorTarget(current, target));
  }, []);

  const stepInspector = useCallback((delta: number) => {
    setHistory((current) => stepInspectorHistory(current, delta).history);
  }, []);

  const closeInspector = useCallback(() => {
    setHistory(EMPTY_INSPECTOR_HISTORY);
  }, []);

  const [tableReveal, setTableReveal] = useState<{ key: string; token: number } | null>(null);
  const revealToken = useRef(0);
  // Installed opens on repositories (their counts open everything else); the choice is remembered.
  const [listView, setListViewState] = useState<InstalledListView>(() => {
    try {
      return readInstalledView(profileStorage.getItem(INSTALLED_VIEW_KEY));
    } catch {
      return 'repositories';
    }
  });
  const setListView = useCallback((next: InstalledListView) => {
    setListViewState(next);
    try {
      profileStorage.setItem(INSTALLED_VIEW_KEY, next);
    } catch {
      // The choice lasts until the screen is left.
    }
  }, []);
  // Where a row's ⓘ opens its details: beside the table (default) or in a dialog.
  const [detailsPlacement, setDetailsPlacementState] = useState<DetailsPlacement>(() => {
    try {
      return readDetailsPlacement(profileStorage.getItem(DETAILS_PLACEMENT_KEY));
    } catch {
      return 'panel';
    }
  });
  const setDetailsPlacement = useCallback((next: DetailsPlacement) => {
    setDetailsPlacementState(next);
    try {
      profileStorage.setItem(DETAILS_PLACEMENT_KEY, next);
    } catch {
      // The choice lasts until the screen is left.
    }
  }, []);
  /** The repository whose counts were opened, by key, so it redraws as its switches change. */
  const [drill, setDrill] = useState<{ key: string; view: DrilldownView } | null>(null);
  const closeDrill = useCallback(() => setDrill(null), []);

  const toggleInventoryRepository = useCallback(
    (row: InventoryRepositoryRow, enabled: boolean) => {
      void actions.setRepositoryEnabled(
        row.installedRepository?.id ?? row.installedRepository?.url ?? row.key,
        enabled
      );
    },
    [actions]
  );

  const toggleInventoryExtension = useCallback(
    (internalName: string, enabled: boolean) => {
      void actions.setExtensionEnabled(internalName, enabled);
    },
    [actions]
  );

  const addInventoryRepository = useCallback(
    (row: InventoryRepositoryRow) => {
      void jobs.enqueue([{ kind: 'addRepository', url: row.fetchUrl, name: row.name }]);
    },
    [jobs]
  );

  const requestUninstall = useCallback(
    (names: string[]) => {
      if (names.length === 0) return;
      if (names.length === 1) {
        const internalName = names[0];
        const displayName =
          state.installedPlugins.find((p) => p.internalName === internalName)?.name ?? internalName;
        void jobs.enqueue([{ kind: 'uninstall', internalName, name: displayName }]);
        return;
      }
      setNamedUninstall(names);
    },
    [jobs, state.installedPlugins]
  );

  const removeInventoryRepository = useCallback(
    (row: InventoryRepositoryRow) => {
      const id = row.installedRepository?.id ?? row.installedRepository?.url ?? row.fetchUrl;
      if (id) void actions.removeRepository(id);
    },
    [actions]
  );

  /**
   * Find the inspected thing in the Installed tables: pick the table that holds
   * it, scroll to the row and flash it. The table clears its own search and
   * filters if they hide the row.
   */
  const showInInventory = useCallback((target: InspectorTarget) => {
    setDrill(null);
    setTab('all');
    setQuery('');
    setListView(target.kind === 'repository' ? 'repositories' : 'extensions');
    setTableReveal({
      key:
        target.kind === 'repository'
          ? target.repoKey
          : extensionKey(target.repoKey, target.extensionInternalName),
      token: ++revealToken.current,
    });
    // A dialog would cover the row it just found.
    if (detailsPlacement === 'dialog') closeInspector();
  }, [detailsPlacement, closeInspector, setListView, setQuery, setTab]);

  const setExtensionsOnOff = useCallback(
    async (names: string[], enabled: boolean) => {
      const api = window.cloudstream;
      if (!api || names.length === 0) return;
      await api.setExtensionsEnabled(names, enabled);
      await refresh();
    },
    [refresh]
  );

  /** What installing these would do. The exclusions are `planCatalogInstall`'s, the same for every bulk install. */
  const planInstall = useCallback(
    (lines: readonly ExtensionLine[], unread: readonly InventoryRepositoryRow[] = []) => {
      const byRow = new Map<InventoryRepositoryRow, SitePlugin[] | null>(unread.map((row) => [row, null]));
      for (const line of lines) {
        if (line.plugin) byRow.set(line.row, [...(byRow.get(line.row) ?? []), line.plugin]);
      }
      return planCatalogInstall({
        repositories: [...byRow].map(([row, offered]) => ({
          url: row.fetchUrl || row.url,
          name: row.name,
          matchedItself: true,
          plugins: offered,
          disabled: Boolean(row.installed && row.installedRepository?.enabled === false),
        })),
        query: '',
        installed: installedNames,
        active: activeTargets,
        adultAllowed: adult.allowed,
        disabledExtensions: disabledExtensionsSet,
        uninstalledExtensions: uninstalledSet,
        bulkExcludedExtensions: bulkExcludedSet,
        defaultOffAllowed: defaultOffAllowedSet,
      });
    },
    [installedNames, activeTargets, adult.allowed, disabledExtensionsSet, uninstalledSet, bulkExcludedSet, defaultOffAllowedSet]
  );

  const reviewInstall = useCallback((plan: CatalogInstallPlan) => setInstallPlan(plan), []);

  const installFrom = useCallback(
    (chosen: SitePlugin[], repositoryUrl: string, bulk = chosen.length > 1) => {
      void jobs.enqueue(
        chosen.map((plugin) => ({ kind: 'install' as const, plugin, repositoryUrl, bulk }))
      );
    },
    [jobs]
  );

  /** Extensions a queued or running job is holding, with what the job is doing. */
  const busyExtensions = useMemo(() => {
    const doing: Record<string, string> = {
      install: 'being installed',
      update: 'being updated',
      uninstall: 'being uninstalled',
    };
    const map = new Map<string, string>();
    for (const job of jobs.snapshot.jobs) {
      if ((job.state === 'queued' || job.state === 'running') && job.target.startsWith('ext:')) {
        map.set(job.target.slice(4), doing[job.kind] ?? 'busy');
      }
    }
    return map;
  }, [jobs.snapshot]);

  /**
   * Uninstalls asked for by name — a row's own button, or a selection —
   * through the same confirmation and the same queue as the bulk one. Planned
   * over the unfiltered tree: these were named explicitly, not selected through
   * a filter.
   */
  const [namedUninstall, setNamedUninstall] = useState<string[] | null>(null);

  useEffect(() => {
    // Inside a dialog (the drill-down, or details shown as a dialog) the dialog owns Escape.
    if (!inspectedTarget || addingRepository || adultOpen || regionsOpen || installPlan || namedUninstall || drill || detailsPlacement === 'dialog') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        closeInspector();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedTarget, addingRepository, adultOpen, regionsOpen, installPlan, namedUninstall, drill, detailsPlacement, closeInspector]);
  const namedPlan = useMemo(
    () =>
      namedUninstall
        ? planBulk(new Set(namedUninstall.map(extKey)), filterTree(state.tree, NO_FILTER), busyExtensions)
        : null,
    [namedUninstall, state.tree, busyExtensions]
  );

  /** "Look first": its list is read and shown like any other repository's, and nothing is added. */
  const lookAt = useCallback(
    async (address: string): Promise<string | null> => {
      try {
        const result = await browseRepository(address);
        rememberListing(result.repositoryUrl, result.plugins ?? []);
        setLookedAt((current) => [...current, result.repositoryUrl]);
        setTab('all');
        setListView('repositories');
        // By owner and name: the list may know the same repository under another address.
        setQuery(identityOf(result.repositoryUrl));
        return null;
      } catch (error) {
        return describeError(error);
      }
    },
    [browseRepository, setListView, setQuery, setTab]
  );

  /*
   * What every Installed table can ask of the screen, at every level of nesting
   * (repository rows, the drill-down dialog, an extension's sources). The
   * handlers are read through a ref so the object only changes with the data a
   * row draws from; a new object on every render would rebuild every table's
   * columns, and each table re-finds its revealed row when its columns change.
   */
  const lineOptions = {
    installedNames,
    leftOut: bulkExcludedSet,
    uninstalled: uninstalledSet,
    removedRepositories: removedSet,
    failures,
    defaultOffAllowed: defaultOffAllowedSet,
    adultAllowed: adult.allowed,
    updates: updatesReady,
  };
  const tableHandlers = {
    jobFor: (target: string) => jobs.jobFor(target),
    listingFor: (row: InventoryRepositoryRow) => listingForRow(row, catalogListings),
    inspect: openInspector,
    openDrilldown: (row: InventoryRepositoryRow, view: DrilldownView) => setDrill({ key: row.key, view }),
    toggleExtension: toggleInventoryExtension,
    setExtensionsEnabled: (names: string[], enabled: boolean) => void setExtensionsOnOff(names, enabled),
    uninstall: requestUninstall,
    install: installFrom,
    retryJob: (id: string) => void jobs.retry(id),
    cancelJob: (id: string) => void jobs.cancel(id),
    setLeftOut: (names: string[], leftOut: boolean) =>
      void (leftOut
        ? actions.addBulkExcluded(names)
        : actions.removeBulkExcluded(names).then(() => actions.removeUninstalledExclusion(names.filter((name) => uninstalledSet.has(name))))),
    toggleProvider: (name: string, enabled: boolean) => void actions.setProviderEnabled(name, enabled),
    setProvidersEnabled: (names: string[], enabled: boolean) => void actions.setProvidersEnabled(names, enabled),
    toggleRepository: toggleInventoryRepository,
    addRepository: addInventoryRepository,
    installRepository: (row: InventoryRepositoryRow) => {
      const lines = extensionLinesFor([row], { ...lineOptions, listingFor: (one) => listingForRow(one, catalogListings) });
      const plan = planInstall(lines, row.listedCount === null ? [row] : []);
      if (plan.items.length + plan.unread.length > 0) return reviewInstall(plan);
      const why = describeExclusions(plan.excluded);
      setBulkNotice(`Nothing to install from ${row.name}${why ? `: ${why}` : ''}.`);
    },
    reviewInstall,
    update: (internalName: string) => void jobs.enqueue([{ kind: 'update', internalName }]),
    removeRepository: removeInventoryRepository,
  };
  const handlersRef = useRef(tableHandlers);
  handlersRef.current = tableHandlers;
  const tableActions = useMemo<ExtensionTableActions>(
    () => ({
      busy,
      ...lineOptions,
      selectedTarget: inspectedTarget,
      jobFor: (target) => handlersRef.current.jobFor(target),
      listingFor: (row) => handlersRef.current.listingFor(row),
      inspect: (target) => handlersRef.current.inspect(target),
      openDrilldown: (row, view) => handlersRef.current.openDrilldown(row, view),
      toggleExtension: (name, enabled) => handlersRef.current.toggleExtension(name, enabled),
      setExtensionsEnabled: (names, enabled) => handlersRef.current.setExtensionsEnabled(names, enabled),
      uninstall: (names) => handlersRef.current.uninstall(names),
      install: (plugins, url, bulk) => handlersRef.current.install(plugins, url, bulk),
      retryJob: (id) => handlersRef.current.retryJob(id),
      cancelJob: (id) => handlersRef.current.cancelJob(id),
      setLeftOut: (names, leftOut) => handlersRef.current.setLeftOut(names, leftOut),
      toggleProvider: (name, enabled) => handlersRef.current.toggleProvider(name, enabled),
      setProvidersEnabled: (names, enabled) => handlersRef.current.setProvidersEnabled(names, enabled),
      toggleRepository: (row, enabled) => handlersRef.current.toggleRepository(row, enabled),
      addRepository: (row) => handlersRef.current.addRepository(row),
      installRepository: (row) => handlersRef.current.installRepository(row),
      reviewInstall,
      update: (name) => handlersRef.current.update(name),
      planInstall,
      removeRepository: (row) => handlersRef.current.removeRepository(row),
    }),
    // `catalogListings` is one map filled in place; `listingsSize` changes when a listing lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, installedNames, bulkExcludedSet, uninstalledSet, removedSet, failures, defaultOffAllowedSet, adult.allowed, updatesReady, planInstall, reviewInstall, inspectedTarget, listingsSize]
  );
  /** Everything the search leaves, for the numbers on the filters. */
  const allLines = useMemo(
    () => extensionLinesFor(inventoryAll.repositories, tableActions),
    [inventoryAll.repositories, tableActions]
  );
  const foundLines = useMemo(() => searchLines(allLines, find), [allLines, find]);
  const shownCount = (filter: ShowFilter) => foundLines.filter((line) => lineShown(line, filter)).length;
  const problemLines = useMemo(() => allLines.filter((line) => lineShown(line, 'problems')), [allLines]);
  const foundProblems = useMemo(() => foundLines.filter((line) => lineShown(line, 'problems')), [foundLines]);
  // Read through a ref, or the Problems table rebuilds its columns on every render.
  const skipRef = useRef(updates.skip);
  skipRef.current = updates.skip;
  const skipUpdate = useCallback((name: string) => void skipRef.current(name), []);
  const filters: Array<{ id: ShowFilter; label: string; count?: number; title?: string }> = [
    { id: 'all', label: 'All', count: find ? foundLines.length : undefined },
    { id: 'installed', label: 'Installed', count: shownCount('installed') },
    { id: 'available', label: 'Not installed', count: shownCount('available'), title: 'What installing everything would install' },
    { id: 'updates', label: 'Updates', count: updates.ready.length + updates.running.length + updates.queued.length },
    ...(problemLines.length > 0 || show === 'problems'
      ? [{ id: 'problems' as const, label: 'Problems', count: foundProblems.length, title: 'Couldn’t be installed or updated, or don’t work, each with its reason' }]
      : []),
  ];
  const search = { value: query, onChange: setQuery, label: 'Search extensions and repositories' };

  const drillRow = drill ? inventoryAll.repositories.find((row) => row.key === drill.key) ?? null : null;
  // A repository removed while its drill-down is open closes it.
  useEffect(() => {
    if (drill && !drillRow && !state.loading) setDrill(null);
  }, [drill, drillRow, state.loading]);

  const inspector =
    resolution && inspectedTarget ? (
      <EntityInspector
        placement={drillRow ? 'pane' : detailsPlacement === 'dialog' ? 'dialog' : 'panel'}
        resolution={resolution}
        plugins={inspectPlugins}
        loading={inspectLoading}
        error={inspectError}
        warnings={inspectWarnings}
        installedNames={installedNames}
        busy={busy}
        jobFor={jobs.jobFor}
        canBack={historyHasPrevious(history)}
        canForward={historyHasNext(history)}
        onBack={() => stepInspector(-1)}
        onForward={() => stepInspector(1)}
        onNavigate={openInspector}
        onShowInInventory={showInInventory}
        onClose={closeInspector}
        onAdd={(row) => void jobs.enqueue([{ kind: 'addRepository', url: row.fetchUrl, name: row.name }])}
        onInstall={installFrom}
        onUninstall={requestUninstall}
        onCancelJob={(id) => void jobs.cancel(id)}
        onRetryJob={(id) => void jobs.retry(id)}
        onRemoveRepository={(row) => {
          closeInspector();
          void actions.removeRepository(row.installedRepository?.url ?? row.fetchUrl);
        }}
        onToggleRepository={(row, enabled) =>
          void actions.setRepositoryEnabled(row.installedRepository?.id ?? row.installedRepository?.url ?? row.key, enabled)
        }
        onToggleExtension={(name, enabled) => void actions.setExtensionEnabled(name, enabled)}
        onToggleProvider={(name, enabled) => void actions.setProviderEnabled(name, enabled)}
      />
    ) : null;
  const inspectorKind =
    inspectedTarget?.kind === 'provider' ? 'Source' : inspectedTarget?.kind === 'extension' ? 'Extension' : 'Repository';

  const exportExtensionsConfig = useCallback(async () => {
    setExportNotice(null);
    try {
      const result = await backupClient.save({
        only: ['repositories', 'extensions', 'extensionSwitches', 'providerPreferences'],
      });
      if (!result || result.cancelled) return;
      if (!result.ok) {
        setExportNotice(result.error ?? 'Could not export extensions config.');
        return;
      }
      const name = result.path?.split(/[\\/]/).pop() ?? 'extensions-config.json';
      setExportNotice(`Exported extensions state to ${name}`);
      setTimeout(() => setExportNotice(null), 5000);
    } catch (error) {
      setExportNotice(describeError(error));
    }
  }, []);

  return (
    <div className="ext-screen">
      <header className="ext-header">
        <div className="ext-header__title">
          <Boxes size={18} />
          <h2>Extensions</h2>
        </div>
        <p className="ext-header__summary">
          {state.loading ? (
            <span>
              <Loader2 size={13} className="spin" /> Reading what is installed…
            </span>
          ) : (
            <span>
              {inventoryAll.repositoryCount} repositories · {installedNames.size} installed ·{' '}
              <strong>{inventoryAll.enabledProviderCount}</strong> of {inventoryAll.providerCount} providers enabled
            </span>
          )}
        </p>
        <InstallEverythingButton />
        <UpdateButton updates={updates} onOpen={() => {
            const failed = updates.view.state === 'failed';
            setTab(failed ? 'problems' : 'updates');
            // They are kept there; the button is for updates again.
            if (failed) updates.clearHistory();
          }} />
        <Button
          size="compact"
          variant="ambient"
          icon={Plus}
          onClick={() => setAddingRepository(true)}
          title="Add a repository by its address"
          aria-label="Add repository"
        >
          <span className="ext-header__label">Add repository</span>
        </Button>
        <Menu
          label="Extension options"
          trigger={(props) => (
            <Button
              {...props}
              size="compact"
              variant="ambient"
              iconOnly
              icon={MoreHorizontal}
              aria-label="More extension options"
              title="Regions, adult content, and export"
            />
          )}
          items={[
            ...(ownJobs.length > 0
              ? [{
                  label: 'Show progress',
                  description: jobsLine(countJobs(ownJobs)),
                  icon: Loader2,
                  onSelect: () => window.dispatchEvent(new Event(SHOW_JOBS)),
                }]
              : []),
            {
              label: 'Regions',
              separatorBefore: ownJobs.length > 0,
              icon: Globe,
              onSelect: () => setRegionsOpen(true),
            },
            {
              label: `Adult content: ${
                adult.allowed
                  ? adult.blurred
                    ? 'Enabled (Blurred)'
                    : 'Enabled'
                  : 'Disabled'
              }`,
              icon: adult.allowed ? Eye : EyeOff,
              onSelect: () => setAdultOpen(true),
            },
            // Ticked like the Update settings menu's choices: the chosen one carries the check.
            {
              heading: 'Open details in',
              label: 'Side panel',
              description: 'Beside the table, which stays in view',
              icon: detailsPlacement === 'panel' ? Check : undefined,
              separatorBefore: true,
              onSelect: () => setDetailsPlacement('panel'),
            },
            {
              label: 'Dialog',
              description: 'Over the table, with more room',
              icon: detailsPlacement === 'dialog' ? Check : undefined,
              onSelect: () => setDetailsPlacement('dialog'),
            },
            {
              label: 'Read this list again',
              icon: RefreshCw,
              separatorBefore: true,
              disabled: state.loading || busy !== null,
              onSelect: () => void refresh(),
            },
            {
              label: 'Export configuration',
              icon: FileDown,
              onSelect: () => void exportExtensionsConfig(),
            },
          ]}
        />
      </header>

      <ExtensionLoadNotice atLastRead={state.progress} />
      {state.error ? <p className="ext-error">{state.error}</p> : null}
      {bulkNotice ? <p className="ext-error" role="status">{bulkNotice}</p> : null}
      {exportNotice ? <p className="ext-notice">{exportNotice}</p> : null}

      <JobsTray />

      <nav className="ext-tabs" role="tablist">
        {TABS.map((entry) => {
          const on = entry.id === (show === null ? tab : 'all');
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={on}
              className={`ext-tab${on ? ' ext-tab--on' : ''}`}
              onClick={() => setTab(entry.id)}
              title={entry.hint}
            >
              <div className="ext-tab__head">
                <span className="ext-tab__label">{entry.label}</span>
                {entry.id === 'excluded' && excludedByViewer > 0 && (
                  <span className="ext-tab__count">{excludedByViewer}</span>
                )}
              </div>
            </button>
          );
        })}
      </nav>

      {show !== null ? (
        <>
          <div className="ext-installed-bar">
            <span className="ext-show" role="group" aria-label="Show">
              {filters.map((filter) => (
                <Chip key={filter.id} size="compact" title={filter.title} icon={filter.id === 'problems' && foundProblems.length > 0 ? AlertTriangle : undefined} className={filter.id === 'problems' ? 'ext-chip--problems' : undefined} selected={filter.id === show} count={filter.count} onClick={() => setTab(filter.id)}>
                  {filter.label}
                </Chip>
              ))}
            </span>
            <span className="ext-installed-bar__spacer" />
            {show === 'updates' || show === 'problems' ? null : (
              <>
                <span className="ext-installed-bar__count" id="ext-show-by">Show by</span>
                <span className="ext-view-switch" role="group" aria-labelledby="ext-show-by">
                  {(['repositories', 'extensions'] as const).map((view) => (
                    <button key={view} type="button" aria-pressed={listView === view} onClick={() => setListView(view)}>
                      {view === 'repositories' ? 'Repository' : 'Extension'}
                    </button>
                  ))}
                </span>
              </>
            )}
          </div>
          {show === 'updates' ? <ExtensionUpdates updates={updates} onOpenProblems={() => setTab('problems')} /> : null}
        </>
      ) : null}

      {show !== null && show !== 'updates' ? (
        <ExtensionTablesProvider value={tableActions}>
          <div
            className={`ext-workspace${inspector && !drillRow && detailsPlacement === 'panel' ? ' ext-workspace--inspecting' : ''}`}
          >
            <div className="ext-workspace__main">
              {state.loading && inventoryAll.repositoryCount === 0 ? (
                <p className="ext-empty">
                  <Loader2 size={14} className="spin" /> Reading what is installed…
                </p>
              ) : show === 'problems' ? (
                <ProblemsTable lines={problemLines} found={foundProblems} search={search} onSkipUpdate={skipUpdate} />
              ) : listView === 'extensions' ? (
                <ExtensionsTable
                  flow="page"
                  rows={inventoryAll.repositories}
                  show={show}
                  search={search}
                  query={find}
                  emptyMessage={
                    show === 'installed'
                      ? 'Nothing installed yet. Choose Not installed to see what there is.'
                      : problemLines.length > 0
                        ? 'Everything that can be installed is installed. The rest is under Problems and Excluded.'
                        : 'Everything is installed.'
                  }
                  reveal={tableReveal}
                />
              ) : (
                <RepositoriesTable
                  rows={inventoryAll.repositories}
                  show={show}
                  search={search}
                  query={find}
                  emptyMessage="No repositories yet. Add one by its address."
                  reveal={tableReveal}
                />
              )}
            </div>
            {inspector && !drillRow && detailsPlacement === 'panel' ? inspector : null}
          </div>
          {inspector && !drillRow && detailsPlacement === 'dialog' ? (
            <Dialog
              size="lg"
              className="ext-details-dialog"
              icon={<Info size={18} />}
              title={`${inspectorKind} details`}
              onClose={closeInspector}
            >
              {inspector}
            </Dialog>
          ) : null}
          {drillRow && drill ? (
            <RepositoryDrilldown
              row={drillRow}
              view={drill.view}
              onViewChange={(view) => setDrill({ key: drillRow.key, view })}
              onClose={() => {
                closeDrill();
                // Details opened from inside it belong to it.
                closeInspector();
              }}
              details={inspector}
              onCloseDetails={closeInspector}
            />
          ) : null}
        </ExtensionTablesProvider>
      ) : null}

      {tab === 'excluded' ? (
        <ExcludedTab
          entries={excludedEntries}
          busy={busy}
          onRestore={restoreExcluded}
          onReinstall={(plugin, repositoryUrl, switchOn) =>
            void jobs.enqueue([{ kind: 'install', plugin, repositoryUrl, ...(switchOn ? { switchOn } : {}) }])
          }
        />
      ) : null}

      {installPlan ? (
        <BulkInstallDialog
          plan={installPlan}
          onCancel={() => setInstallPlan(null)}
          onConfirm={(chosen, excludedNames) => {
            setInstallPlan(null);
            installMatching(chosen, excludedNames);
          }}
        />
      ) : null}

      {namedPlan && (namedPlan.uninstall.length > 0 || namedPlan.busy.length > 0) ? (
        <BulkConfirmDialog
          verb="uninstall"
          plan={namedPlan}
          onCancel={() => setNamedUninstall(null)}
          onConfirm={() => {
            const targets = namedPlan.uninstall;
            setNamedUninstall(null);
            void jobs
              .enqueue(targets.map((target) => ({ kind: 'uninstall' as const, internalName: target.internalName, name: target.name })))
              .then((refused) =>
                setBulkNotice(refused.length ? refused.map((r) => `${r.label}: ${r.reason}`).join(' ') : null)
              );
          }}
        />
      ) : null}

      {tab === 'builtin' ? <BuiltInSources /> : null}

      {addingRepository && (
        <AddRepositoryDialog
          knownAddresses={[...state.installedRepositories, ...state.official.map(repo => repo.rawRepoUrl)]}
          onAdd={(url) => void jobs.enqueue([{ kind: 'addRepository', url }])}
          onLook={lookAt}
          onClose={() => setAddingRepository(false)}
        />
      )}

      {adultOpen && (
        /* The same control as Settings → Adult content, bound to the same state. */
        <Dialog size="md" icon={<EyeOff size={18} />} title="Adult content" onClose={() => setAdultOpen(false)}>
          <AdultContentSetting />
        </Dialog>
      )}

      {regionsOpen && (
        <Dialog
          size="md"
          icon={<Globe size={18} />}
          title="Regions & language presets"
          onClose={() => setRegionsOpen(false)}
        >
          <RegionSettings onChanged={() => void refresh()} />
        </Dialog>
      )}
    </div>
  );
};
