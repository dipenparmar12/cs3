/**
 * The extensions manager.
 *
 * Three tabs, split by the question each answers:
 *
 * - **Sources** — what do I have? The repository → extension → provider tree,
 *   with the enable cascade visible at every level.
 * - **Repositories** — what could I add? The verified catalogue, plus any URL.
 * - **Extensions** — what does this repository offer? Install and uninstall.
 *
 * There is deliberately no fourth "Providers" tab. A flattened re-listing of the
 * tree's leaves carries its own filter and selection state, so toggling a
 * provider in one view does not update the other — two screens disagreeing about
 * which sources a search will ask.
 *
 * ## Where the pieces come from
 *
 * `primitives`, `BulkActionBar`, `ProvenancePanel`, `CompatibilityReport`
 * and `useExtensionFilters` are the original components. (`FilterBar`, the
 * chip drawer above Browse, was replaced on 2026-12-18 by `ExtensionFilterMenus`
 * in the table's Filters row, so every tab filters with the same menus.)
 * The container and the three views were reconstructed on 2026-08-21 after an
 * unanchored `extensions/` ignore rule meant they were never committed and
 * `App.tsx` imported a module no clone contained. Where the two overlapped the
 * originals won — `Toggle` carrying a `suppressedReason` says something the
 * reconstruction's plain switch could not.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Boxes,
  Check,
  Download,
  Eye,
  EyeOff,
  FileDown,
  Globe,
  Info,
  Server,
  Loader2,
  MoreHorizontal,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { useExtensionCatalog } from './useExtensionCatalog';
import { useExtensionFilters } from './useExtensionFilters';
import { CategoryMenu, ContentMenu, ExtensionFilterMenus, LanguageMenu, StateMenu } from './ExtensionFilterMenus';
import { browseFilterCount } from './extensionFacets';
import { ExtensionUpdates } from '../ExtensionUpdates';
import { Button, Dialog, Menu } from '../ui';
import { AddRepositoryDialog } from './AddRepositoryDialog';
import { BulkConfirmDialog } from './BulkConfirmDialog';
import { BulkInstallDialog } from './BulkInstallDialog';
import { ExcludedTab } from './ExcludedTab';
import { ExtensionLoadNotice } from './ExtensionLoadNotice';
import { buildExcludedEntries, excludedGroup, type ExcludedEntry } from './excludedModel';
import {
  filterTree,
  planBulk,
  extKey,
  NO_FILTER,
} from './bulkSelection';
import { BuiltInSources } from './BuiltInSources';
import { RepositoryCatalog } from './RepositoryCatalog';
import { ExtensionCatalog } from './ExtensionCatalog';
import { JobsTray } from './JobsTray';
import { useExtensionJobs, useOnJobsSettled } from './useExtensionJobs';
import type { SitePlugin } from '../../types/plugin';
import './extensions.css';
import './extensions-overrides.css';
import { describeError } from '../../utils/errors';
import { AdultContentSetting } from '../AdultContentSetting';
import { RegionSettings } from '../regions/RegionSettings';
import { useAdultState } from '../../utils/useAdultMode';
import { useCatalogListings } from './useCatalogListings';
import {
  describeExclusions,
  planCatalogInstall,
  type CatalogInstallPlan,
} from './catalogInstall';
import {
  buildInventory,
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
  listingForRow,
  readDetailsPlacement,
  readInstalledView,
  type DetailsPlacement,
  type DrilldownView,
  type InstalledListView,
} from './drilldownModel';
import { profileStorage } from '../../utils/profileStorage';
import { NO_UPDATE_COUNTS, settleUpdateCounts, type UpdateCounts } from './updateCounts';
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

/**
 * Task views of one inventory:
 * - **All** — installed and available repositories, with install/enabled filters and bulk actions
 * - **Available** — the repository catalogue and custom addresses
 * - **Updates** — maintenance for installed extensions
 * - **Excluded** — repositories, extensions and providers disabled, uninstalled or excluded by the user
 * - **Built-in Sources** — native scrapers, Stremio addons, and media servers
 */
export type ExtensionsTab = 'all' | 'repositories' | 'updates' | 'excluded' | 'builtin';
type Tab = ExtensionsTab;

const TABS: Array<{ id: Tab; label: string; hint: string; advanced?: boolean }> = [
  { id: 'all', label: 'Installed', hint: 'Your repositories and extensions: turn on, off, update or remove' },
  { id: 'repositories', label: 'Browse', hint: 'Find extensions in repositories and add the ones you want' },
  { id: 'updates', label: 'Updates', hint: 'Extensions with a newer version' },
  { id: 'excluded', label: 'Excluded', hint: 'Turned off, removed, or left out of searches' },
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
  const view = readStoredExtensionView(typeof window !== 'undefined' ? window.localStorage : null) ?? 'all';
  // Built-in sources open a dialog; they are never a place to come back to.
  return view === 'builtin' ? 'all' : view;
}

export const ExtensionsScreen: React.FC<{
  /** The tab to open on — the update notice opens Updates. */
  initialTab?: ExtensionsTab;
}> = ({ initialTab }) => {
  const { state, busy, refresh, actions, browseRepository, peekRepository } = useExtensionCatalog();
  const browseToken = useRef(0);
  const adult = useAdultState();
  const [adultOpen, setAdultOpen] = useState(false);
  const [regionsOpen, setRegionsOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [addingRepository, setAddingRepository] = useState(false);
  const jobs = useExtensionJobs();
  // The tree is re-read, never predicted, once background work lands.
  useOnJobsSettled(jobs.snapshot, () => void refresh());
  const [tab, setTabState] = useState<Tab>(() => (initialTab === 'builtin' ? 'all' : initialTab) ?? storedView());
  const [builtInOpen, setBuiltInOpen] = useState(false);
  const setTab = useCallback((next: Tab) => {
    setTabState(next);
    storeExtensionView(typeof window !== 'undefined' ? window.localStorage : null, next);
  }, []);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  const [updateCounts, setUpdateCounts] = useState<UpdateCounts>(NO_UPDATE_COUNTS);
  // Stable, and a no-op when the numbers match: the Updates tab reports from an effect (updateCounts.ts).
  const reportUpdateCounts = useCallback(
    (counts: UpdateCounts) => setUpdateCounts((prev) => settleUpdateCounts(prev, counts)),
    []
  );

  useEffect(() => {
    const api = window.cloudstream;
    if (!api) return;

    const loadCounts = async () => {
      try {
        const [cached, ignored] = await Promise.all([
          api.getCachedExtensionUpdates().catch(() => []),
          api.getIgnoredExtensionUpdates?.().catch(() => ({})) ?? {},
        ]);
        const safeCached = Array.isArray(cached) ? cached : [];
        const ignoredMap: Record<string, unknown> = (ignored as Record<string, unknown>) ?? {};
        const pending = safeCached.filter((u) => !u.ignored && !ignoredMap[u.internalName]).length;
        const ignoredCount = Object.keys(ignoredMap).length;
        setUpdateCounts((prev) => settleUpdateCounts(prev, { pending, ignored: ignoredCount }));
      } catch {
        // Ignore background tally error
      }
    };

    void loadCounts();

    return api.onExtensionUpdateEvent?.((event) => {
      if (event === 'extension:updateCheckFinished') {
        void loadCounts();
      } else if (event === 'extension:repositoriesSynced') {
        void refresh();
      }
    });
  }, [refresh, adult.allowed]);

  const [browsing, setBrowsing] = useState<{ name: string; url: string } | null>(null);
  const [plugins, setPlugins] = useState<SitePlugin[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [browseError, setBrowseError] = useState<string | null>(null);
  const [browseLoading, setBrowseLoading] = useState(false);

  const installedNames = useMemo(
    () => new Set(state.installedPlugins.map((plugin) => plugin.internalName)),
    [state.installedPlugins]
  );

  const filters = useExtensionFilters(
    state.tree,
    plugins,
    state.official,
    installedNames,
    adult.allowed
  );

  const [reviewingBulkInstall, setReviewingBulkInstall] = useState(false);
  /**
   * The stored plugin lists, so a Browse search reaches extensions nobody has
   * installed, "Install all" can act on them (`catalogInstall.ts`), and a card
   * can say how many extensions its repository lists.
   */
  /*
   * One module-level map the hook fills in place, so its identity never
   * changes: what reads it also keys on `listingsSize`, or a list that lands
   * after the tree left Installed saying "2" where it now knows "2 of 4".
   */
  const catalogListings = useCatalogListings(
    state.official,
    // Browse reads them always: a card says how many extensions a repository
    // lists. Reading is a peek at what the main process already holds, no fetch.
    tab === 'all' || tab === 'excluded' || tab === 'repositories',
    adult.allowed
  );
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
        catalogListings,
        repositoryNames,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.tree, state.uninstalledExtensions, state.bulkExcludedExtensions, state.languageOffExtensions, state.removedRepositories, catalogListings, listingsSize, repositoryNames]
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
        if (entry.reason === 'default-off') {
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
        installedNames,
        listings: catalogListings,
        adultAllowed: adult.allowed,
        filters: ALL_INVENTORY_FILTERS,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [state.tree, state.official, state.installedRepositories, installedNames, catalogListings, listingsSize, adult.allowed]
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

  const installMissingFromRow = useCallback(
    (row: InventoryRepositoryRow) => {
      void jobs.enqueue([
        { kind: 'installRepository', url: row.fetchUrl || row.url, name: row.name },
      ]);
    },
    [jobs]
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
  }, [detailsPlacement, closeInspector, setListView, setTab]);

  const displayedRepositories = inventoryAll.repositories;

  const setExtensionsOnOff = useCallback(
    async (names: string[], enabled: boolean) => {
      const api = window.cloudstream;
      if (!api || names.length === 0) return;
      await api.setExtensionsEnabled(names, enabled);
      await refresh();
    },
    [refresh]
  );

  /**
   * Installed's "Install the rest…": everything not yet installed from the
   * repositories in the list. It used to read Browse's search text, which
   * Installed does not show, so a word typed in Browse quietly shrank this
   * plan on another tab. Installed's own search narrows its table, not this.
   */
  const allInstallPlan = useMemo(() => {
    const repositories = displayedRepositories.map((row) => {
      let plugins: SitePlugin[] | null = null;
      for (const address of [row.fetchUrl, ...row.aliases]) {
        if (address && catalogListings.has(address)) {
          plugins = catalogListings.get(address) ?? null;
          break;
        }
      }
      return {
        url: row.fetchUrl || row.url,
        name: row.name,
        matchedItself: true,
        plugins,
        disabled: Boolean(row.installed && row.installedRepository?.enabled === false),
      };
    });
    return planCatalogInstall({
      repositories,
      query: '',
      installed: installedNames,
      active: activeTargets,
      adultAllowed: adult.allowed,
      disabledExtensions: disabledExtensionsSet,
      uninstalledExtensions: uninstalledSet,
      bulkExcludedExtensions: bulkExcludedSet,
      defaultOffAllowed: defaultOffAllowedSet,
    });
  }, [
    displayedRepositories,
    catalogListings,
    installedNames,
    activeTargets,
    adult.allowed,
    disabledExtensionsSet,
    uninstalledSet,
    bulkExcludedSet,
    defaultOffAllowedSet,
  ]);

  const installFrom = useCallback(
    (chosen: SitePlugin[], repositoryUrl: string) => {
      void jobs.enqueue(
        chosen.map((plugin) => ({ kind: 'install' as const, plugin, repositoryUrl, bulk: chosen.length > 1 }))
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
   * Uninstalls asked for by name — a row's own button, or Browse's selection —
   * through the same confirmation and the same queue as the bulk one. Planned
   * over the unfiltered tree: these were named explicitly, not selected through
   * a filter.
   */
  const [namedUninstall, setNamedUninstall] = useState<string[] | null>(null);

  useEffect(() => {
    // Inside a dialog (the drill-down, or details shown as a dialog) the dialog owns Escape.
    if (!inspectedTarget || addingRepository || adultOpen || regionsOpen || reviewingBulkInstall || namedUninstall || drill || detailsPlacement === 'dialog') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        closeInspector();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedTarget, addingRepository, adultOpen, regionsOpen, reviewingBulkInstall, namedUninstall, drill, detailsPlacement, closeInspector]);
  const namedPlan = useMemo(
    () =>
      namedUninstall
        ? planBulk(new Set(namedUninstall.map(extKey)), filterTree(state.tree, NO_FILTER), busyExtensions)
        : null,
    [namedUninstall, state.tree, busyExtensions]
  );

  /**
   * Open a repository's extension list without leaving the page.
   *
   * This used to `setTab('extensions')`, which answered "what does this
   * repository offer?" by throwing away the list the question was asked from —
   * the scroll position, the filter chips and the neighbouring repositories
   * being compared against. Comparing two catalogues meant three tab switches
   * per comparison. The list now opens as a full-width panel directly under the
   * card, so the answer appears next to the question.
   */
  const browse = useCallback(
    async (repository: { name: string; url: string }) => {
      const token = ++browseToken.current;
      const current = () => token === browseToken.current;
      setTab('repositories');
      setBrowsing(repository);
      setBrowseError(null);

      // Show the stored listing at once; the fetch below only refreshes it.
      const cached = await peekRepository(repository.url).catch(() => null);
      if (!current()) return;
      if (cached) {
        setBrowsing({ name: cached.name || repository.name, url: cached.repositoryUrl });
        setPlugins(cached.plugins ?? []);
        setWarnings(cached.warnings ?? []);
        setBrowseLoading(false);
      } else {
        setPlugins([]);
        setWarnings([]);
        setBrowseLoading(true);
      }

      try {
        const result = await browseRepository(repository.url);
        if (!current()) return;
        setBrowsing({ name: result.name || repository.name, url: result.repositoryUrl });
        setPlugins(result.plugins ?? []);
        setWarnings(result.warnings ?? []);
      } catch (error) {
        // A failed refresh must not replace a listing that is already on screen.
        if (current() && !cached) setBrowseError(describeError(error));
      } finally {
        if (current()) setBrowseLoading(false);
      }
    },
    [browseRepository, peekRepository]
  );

  // Re-peek an open repository drawer when adult content toggles so hidden
  // 18+-only extensions disappear or reappear immediately.
  useEffect(() => {
    if (!browsing?.url) return;
    let live = true;
    void peekRepository(browsing.url)
      .then((cached) => {
        if (live && cached) {
          setPlugins(cached.plugins ?? []);
          setWarnings(cached.warnings ?? []);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [adult.allowed, browsing?.url, peekRepository]);

  const install = useCallback(
    (chosen: SitePlugin[]) => {
      if (!browsing) return;
      void jobs.enqueue(
        chosen.map((plugin) => ({ kind: 'install' as const, plugin, repositoryUrl: browsing.url, bulk: chosen.length > 1 }))
      );
    },
    [jobs, browsing]
  );

  /*
   * What every Installed table can ask of the screen, at every level of nesting
   * (repository rows, the drill-down dialog, an extension's sources). The
   * handlers are read through a ref so the object only changes with the data a
   * row draws from; a new object on every render would rebuild every table's
   * columns, and each table re-finds its revealed row when its columns change.
   */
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
      void (leftOut ? actions.addBulkExcluded(names) : actions.removeBulkExcluded(names)),
    toggleProvider: (name: string, enabled: boolean) => void actions.setProviderEnabled(name, enabled),
    setProvidersEnabled: (names: string[], enabled: boolean) => void actions.setProvidersEnabled(names, enabled),
    toggleRepository: toggleInventoryRepository,
    addRepository: addInventoryRepository,
    installMissing: installMissingFromRow,
    removeRepository: removeInventoryRepository,
  };
  const handlersRef = useRef(tableHandlers);
  handlersRef.current = tableHandlers;
  const tableActions = useMemo<ExtensionTableActions>(
    () => ({
      busy,
      installedNames,
      leftOut: bulkExcludedSet,
      defaultOffAllowed: defaultOffAllowedSet,
      adultAllowed: adult.allowed,
      selectedTarget: inspectedTarget,
      jobFor: (target) => handlersRef.current.jobFor(target),
      listingFor: (row) => handlersRef.current.listingFor(row),
      inspect: (target) => handlersRef.current.inspect(target),
      openDrilldown: (row, view) => handlersRef.current.openDrilldown(row, view),
      toggleExtension: (name, enabled) => handlersRef.current.toggleExtension(name, enabled),
      setExtensionsEnabled: (names, enabled) => handlersRef.current.setExtensionsEnabled(names, enabled),
      uninstall: (names) => handlersRef.current.uninstall(names),
      install: (plugins, url) => handlersRef.current.install(plugins, url),
      retryJob: (id) => handlersRef.current.retryJob(id),
      cancelJob: (id) => handlersRef.current.cancelJob(id),
      setLeftOut: (names, leftOut) => handlersRef.current.setLeftOut(names, leftOut),
      toggleProvider: (name, enabled) => handlersRef.current.toggleProvider(name, enabled),
      setProvidersEnabled: (names, enabled) => handlersRef.current.setProvidersEnabled(names, enabled),
      toggleRepository: (row, enabled) => handlersRef.current.toggleRepository(row, enabled),
      addRepository: (row) => handlersRef.current.addRepository(row),
      installMissing: (row) => handlersRef.current.installMissing(row),
      removeRepository: (row) => handlersRef.current.removeRepository(row),
    }),
    // `catalogListings` is one map filled in place; `listingsSize` changes when a listing lands.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busy, installedNames, bulkExcludedSet, defaultOffAllowedSet, adult.allowed, inspectedTarget, listingsSize]
  );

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
    const api = window.cloudstream;
    if (!api?.exportUserData) return;
    setExportNotice(null);
    try {
      const result = await api.exportUserData([
        'repositories',
        'extensions',
        'extensionSwitches',
        'providerPreferences',
      ]);
      if (result.cancelled) return;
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
    <div className={`ext-screen${tab === 'all' || tab === 'repositories' ? ' ext-screen--fill' : ''}`}>
      <header className="ext-header">
        <div className="ext-header__title">
          <Boxes size={18} />
          <h2>Extensions</h2>
        </div>
        <p className="ext-header__summary">
          {state.loading ? (
            <>
              <Loader2 size={13} className="spin" /> Reading what is installed…
            </>
          ) : (
            <>
              {inventoryAll.repositoryCount} repositories · {inventoryAll.installedCount} installed ·{' '}
              <strong>{inventoryAll.enabledProviderCount}</strong> of {inventoryAll.providerCount} providers enabled
            </>
          )}
        </p>
        <Button
          size="compact"
          variant="ambient"
          icon={Plus}
          onClick={() => setAddingRepository(true)}
          title="Add a repository by its address"
        >
          Add repository
        </Button>
        <Button
          size="compact"
          variant="ambient"
          icon={RefreshCw}
          iconOnly
          aria-label="Refresh extensions"
          title="Refresh extensions"
          onClick={() => void refresh()}
          disabled={state.loading || busy !== null}
        />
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
            {
              label: 'Regions',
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
            {
              label: 'Built-in sources',
              icon: Server,
              onSelect: () => setBuiltInOpen(true),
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
              label: 'Export configuration',
              icon: FileDown,
              separatorBefore: true,
              onSelect: () => void exportExtensionsConfig(),
            },
          ]}
        />
      </header>

      <ExtensionLoadNotice atLastRead={state.progress} />
      {state.error ? <p className="ext-error">{state.error}</p> : null}
      {bulkNotice ? <p className="ext-error" role="status">{bulkNotice}</p> : null}
      {exportNotice ? <p className="ext-notice">{exportNotice}</p> : null}

      <JobsTray hideUpdates={tab === 'updates'} />

      <nav className="ext-tabs" role="tablist">
        {TABS.map((entry) => {
          const isUpdatesTab = entry.id === 'updates';
          const isExcludedTab = entry.id === 'excluded';
          return (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={`ext-tab${tab === entry.id ? ' ext-tab--on' : ''}`}
              onClick={() => setTab(entry.id)}
              title={entry.hint}
            >
              <div className="ext-tab__head">
                <span className="ext-tab__label">{entry.label}</span>
                {isUpdatesTab && updateCounts.pending > 0 && (
                  <span className="ext-tab__badge ext-tab__badge--accent">
                    {updateCounts.pending}
                  </span>
                )}
                {isExcludedTab && excludedByViewer > 0 && (
                  <span className="ext-tab__count">
                    {excludedByViewer}
                  </span>
                )}
              </div>
            </button>
          );
        })}
        <button
          type="button"
          role="tab"
          aria-selected={false}
          aria-haspopup="dialog"
          className="ext-tab"
          onClick={() => setBuiltInOpen(true)}
          title="Sources that ship inside the app: switch them on or off"
        >
          <div className="ext-tab__head">
            <span className="ext-tab__label">Built-in</span>
          </div>
        </button>
      </nav>

      {tab === 'all' ? (
        <ExtensionTablesProvider value={tableActions}>
          <div className="ext-installed-bar">
            <span className="ext-view-switch" role="group" aria-label="List view">
              <button
                type="button"
                aria-pressed={listView === 'repositories'}
                onClick={() => setListView('repositories')}
                title="Every repository, installed or not. Open a row, or click a count, to see what it holds."
              >
                Repositories
              </button>
              <button
                type="button"
                aria-pressed={listView === 'extensions'}
                onClick={() => setListView('extensions')}
                title="Every installed extension in one table"
              >
                Extensions
              </button>
            </span>
            <span className="ext-installed-bar__count">
              {listView === 'extensions'
                ? `${inventoryAll.installedCount} installed`
                : `${inventoryAll.repositoryCount} repositories`}
              {inventoryAll.uncheckedCount > 0 ? ` · ${inventoryAll.uncheckedCount} not checked yet` : ''}
            </span>
            <span className="ext-installed-bar__spacer" />
            {allInstallPlan.items.length > 0 || allInstallPlan.unread.length > 0 ? (
              <Button
                size="compact"
                variant="ambient"
                icon={Download}
                onClick={() => setReviewingBulkInstall(true)}
                title={[
                  allInstallPlan.items.length > 0
                    ? `Install ${allInstallPlan.items.length} extension${allInstallPlan.items.length === 1 ? '' : 's'}`
                    : null,
                  allInstallPlan.unread.length > 0
                    ? `read & install ${allInstallPlan.unread.length} unchecked ${allInstallPlan.unread.length === 1 ? 'repository' : 'repositories'}`
                    : null,
                  describeExclusions(allInstallPlan.excluded)
                    ? `Skipped: ${describeExclusions(allInstallPlan.excluded)}`
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              >
                Install the rest…
              </Button>
            ) : null}
          </div>
          <div
            className={`ext-workspace${inspector && !drillRow && detailsPlacement === 'panel' ? ' ext-workspace--inspecting' : ''}`}
          >
            <div className="ext-workspace__main">
              {state.loading && inventoryAll.repositoryCount === 0 ? (
                <p className="ext-empty">
                  <Loader2 size={14} className="spin" /> Reading what is installed…
                </p>
              ) : listView === 'extensions' ? (
                <ExtensionsTable
                  rows={displayedRepositories}
                  emptyMessage={
                    inventoryAll.repositoryCount === 0
                      ? 'No repositories yet. Add one, or open Browse to choose from the catalogue.'
                      : 'Nothing installed yet. Open Browse to add extensions.'
                  }
                  reveal={tableReveal}
                />
              ) : (
                <RepositoriesTable
                  rows={displayedRepositories}
                  emptyMessage="No repositories yet. Add one, or open Browse to choose from the catalogue."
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
          onReinstall={(plugin, repositoryUrl) =>
            void jobs.enqueue([{ kind: 'install', plugin, repositoryUrl }])
          }
        />
      ) : null}

      {reviewingBulkInstall && (allInstallPlan.items.length > 0 || allInstallPlan.unread.length > 0) ? (
        <BulkInstallDialog
          plan={allInstallPlan}
          onCancel={() => setReviewingBulkInstall(false)}
          onConfirm={(chosen, excludedNames) => {
            setReviewingBulkInstall(false);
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

      {tab === 'repositories' ? (
        <RepositoryCatalog
          listings={catalogListings}
          activeTargets={activeTargets}
          uninstalledExtensions={uninstalledSet}
          bulkExcludedExtensions={bulkExcludedSet}
          defaultOffAllowed={defaultOffAllowedSet}
          onInstallMatching={installMatching}
          onRetryJobs={(ids) => ids.forEach((id) => void jobs.retry(id))}
          official={state.official}
          installed={state.installedRepositories}
          adultAllowed={adult.allowed}
          filters={filters.state}
          search={{ value: filters.query, onChange: filters.setQuery }}
          filterControls={<ExtensionFilterMenus filters={filters} />}
          menus={{
            state: (place) => <StateMenu filters={filters} place={place} />,
            language: (place) => <LanguageMenu filters={filters} place={place} />,
            category: (place) => <CategoryMenu filters={filters} place={place} />,
            content: <ContentMenu filters={filters} />,
          }}
          filterCount={browseFilterCount(filters)}
          onClearFilters={filters.reset}
          busy={busy}
          jobFor={jobs.jobFor}
          jobsForRepository={jobs.jobsForRepository}
          tree={state.tree}
          expandedUrl={browsing?.url ?? null}
          onBrowse={(repository) => void browse(repository)}
          onCollapse={() => setBrowsing(null)}
          available={
            browsing && !browseLoading && plugins.length > 0
              ? {
                  total: plugins.length,
                  missing: plugins.filter((plugin) => !installedNames.has(plugin.internalName)).length,
                }
              : null
          }
          renderExpanded={(query) => (
            <ExtensionCatalog
              repository={browsing}
              plugins={plugins}
              warnings={warnings}
              installedNames={installedNames}
              filters={query ? { ...filters.state, query } : filters.state}
              loading={browseLoading}
              error={browseError}
              busy={busy}
              jobFor={(internalName) => jobs.jobFor(`ext:${internalName}`)}
              embedded
              onInstall={install}
              onUninstall={(names) => setNamedUninstall(names)}
              onCancelJob={(id) => void jobs.cancel(id)}
              onRetryJob={(id) => void jobs.retry(id)}
            />
          )}
          onRemove={(url) => void actions.removeRepository(url)}
          onAdd={(url, name) => void jobs.enqueue([{ kind: 'addRepository', url, name }])}
          onInstallAll={(url, name) => void jobs.enqueue([{ kind: 'installRepository', url, name }])}
        />
      ) : null}

      {builtInOpen ? (
        <Dialog size="lg" icon={<Server size={18} />} title="Built-in sources" onClose={() => setBuiltInOpen(false)}>
          <BuiltInSources />
        </Dialog>
      ) : null}

      {tab === 'updates' ? (
        <ExtensionUpdates
          onUpdated={() => void refresh()}
          onCountsChange={reportUpdateCounts}
        />
      ) : null}


      {addingRepository && (
        <AddRepositoryDialog
          knownAddresses={[...state.installedRepositories, ...state.official.map(repo => repo.rawRepoUrl)]}
          onAdd={(url) => void jobs.enqueue([{ kind: 'addRepository', url }])}
          onBrowse={(url) => {
            // Looking is Browse's job: show it there, opened under its row.
            setTab('repositories');
            void browse({ name: url, url });
          }}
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
