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
 * `primitives`, `FilterBar`, `BulkActionBar`, `ProvenancePanel`,
 * `CompatibilityReport` and `useExtensionFilters` are the original components.
 * The container and the three views were reconstructed on 2026-08-21 after an
 * unanchored `extensions/` ignore rule meant they were never committed and
 * `App.tsx` imported a module no clone contained. Where the two overlapped the
 * originals won — `Toggle` carrying a `suppressedReason` says something the
 * reconstruction's plain switch could not.
 */
import React, { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Boxes,
  ChevronsDownUp,
  ChevronsUpDown,
  ListFilter,
  Download,
  Eye,
  EyeOff,
  FileDown,
  Globe,
  Loader2,
  MoreHorizontal,
  Plus,
  PowerOff,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useExtensionCatalog } from './useExtensionCatalog';
import { useExtensionFilters } from './useExtensionFilters';
import { FilterBar } from './FilterBar';
import { ExtensionUpdates } from '../ExtensionUpdates';
import { Button, Dialog, Menu } from '../ui';
import { AddRepositoryDialog } from './AddRepositoryDialog';
import { BulkConfirmDialog } from './BulkConfirmDialog';
import { BulkInstallDialog } from './BulkInstallDialog';
import { ExcludedTab } from './ExcludedTab';
import { buildExcludedEntries, type ExcludedEntry } from './excludedModel';
import {
  filterTree,
  matchesLanguages,
  matchesTags,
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
import { describeError } from '../../utils/errors';
import { AdultContentSetting } from '../AdultContentSetting';
import { RegionSettings } from '../regions/RegionSettings';
import { useAdultState } from '../../utils/useAdultMode';
import { useCatalogListings } from './useCatalogListings';
import {
  describeExclusions,
  planCatalogInstall,
  pluginMatches,
  type CatalogInstallPlan,
} from './catalogInstall';
import {
  buildInventory,
  readStoredExtensionView,
  storeExtensionView,
  type InventoryRepositoryRow,
} from './inventoryView';
import { ExtensionList } from './ExtensionList';
import { InventoryList } from './InventoryList';
import { useIsDeveloper } from '../../utils/ExperienceModeContext';
import { EntityInspector } from './EntityInspector';
import {
  currentInspectorTarget,
  EMPTY_INSPECTOR_HISTORY,
  historyHasNext,
  historyHasPrevious,
  openInspectorTarget,
  resolveInspectorTarget,
  stepInspectorHistory,
  targetInInventory,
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
  { id: 'excluded', label: 'Hidden', hint: 'Turned off, removed, or left out of searches' },
  { id: 'builtin', label: 'Built-in', hint: 'Sources that ship with the app', advanced: true },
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
  const browseToken = useRef(0);
  const adult = useAdultState();
  const [adultOpen, setAdultOpen] = useState(false);
  const [regionsOpen, setRegionsOpen] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);
  const [addingRepository, setAddingRepository] = useState(false);
  const jobs = useExtensionJobs();
  // The tree is re-read, never predicted, once background work lands.
  useOnJobsSettled(jobs.snapshot, () => void refresh());
  const [tab, setTabState] = useState<Tab>(() => initialTab ?? storedView());
  const isAdvanced = useIsDeveloper();
  // Built-in sources are for advanced users; anyone else who lands there goes to All.
  useEffect(() => {
    if (!isAdvanced && tab === 'builtin') setTabState('all');
  }, [isAdvanced, tab]);
  const setTab = useCallback((next: Tab) => {
    setTabState(next);
    storeExtensionView(typeof window !== 'undefined' ? window.localStorage : null, next);
  }, []);
  const [bulkNotice, setBulkNotice] = useState<string | null>(null);

  const [updateCounts, setUpdateCounts] = useState<{ pending: number; ignored: number; failed: number }>({
    pending: 0,
    ignored: 0,
    failed: 0,
  });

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
        setUpdateCounts((prev) => ({ ...prev, pending, ignored: ignoredCount }));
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

  /**
   * The stored plugin lists, read once a Browse search or filter narrows
   * something — so the search reaches extensions nobody has installed, and
   * "Install all" can act on them (`catalogInstall.ts`).
   */
  const browseNarrowed =
    filters.state.query !== '' || filters.state.categories.size > 0 || filters.state.languages.size > 0;
  const [reviewingBulkInstall, setReviewingBulkInstall] = useState(false);
  const catalogListings = useCatalogListings(
    state.official,
    tab === 'all' || tab === 'excluded' || (tab === 'repositories' && browseNarrowed),
    adult.allowed
  );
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
  const disabledExtensionsSet = useMemo(
    () =>
      new Set(
        state.tree.flatMap((repo) =>
          repo.extensions.filter((ext) => ext.enabled === false).map((ext) => ext.internalName)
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
        catalogListings,
        repositoryNames,
      }),
    [state.tree, state.uninstalledExtensions, state.bulkExcludedExtensions, catalogListings, repositoryNames]
  );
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
        })),
        ...plan.unread.map((repository) => ({
          kind: 'installRepository' as const,
          url: repository.url,
          name: repository.name,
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
      for (const entry of entries) {
        if (entry.reason === 'disabled') {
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
      if (repoIds.length > 0 || extIds.length > 0 || provIds.length > 0) await refresh();
    },
    [actions, refresh]
  );

  const [showUnavailable, setShowUnavailable] = useState(false);
  const [invertMatch, setInvertMatch] = useState(false);

  const hasSearchCriteria =
    filters.state.query !== '' ||
    filters.state.tags.size > 0 ||
    filters.state.languages.size > 0 ||
    filters.state.categories.size > 0;

  useEffect(() => {
    if (!hasSearchCriteria && invertMatch) setInvertMatch(false);
  }, [hasSearchCriteria, invertMatch]);

  const inventoryFilters = useMemo(
    () => ({
      query: filters.state.query,
      tags: filters.state.tags,
      languages: filters.state.languages,
      categories: filters.state.categories,
      status: filters.state.status,
      includeUnavailable: showUnavailable,
      invertMatch,
    }),
    [filters.state, showUnavailable, invertMatch]
  );
  const deferredInventoryFilters = useDeferredValue(inventoryFilters);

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
    [state.tree, state.official, state.installedRepositories, installedNames, catalogListings, adult.allowed]
  );
  const inventoryVisible = useMemo(
    () =>
      buildInventory({
        tree: state.tree,
        official: state.official,
        installedRepositories: state.installedRepositories,
        installedNames,
        listings: catalogListings,
        adultAllowed: adult.allowed,
        filters: deferredInventoryFilters,
      }),
    [
      state.tree,
      state.official,
      state.installedRepositories,
      installedNames,
      catalogListings,
      adult.allowed,
      deferredInventoryFilters,
    ]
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

  const [reveal, setReveal] = useState<{ target: InspectorTarget; token: number } | null>(null);
  const revealToken = useRef(0);
  const [revealOutsideFilters, setRevealOutsideFilters] = useState(false);
  const [listView, setListView] = useState<'extensions' | 'repositories'>('extensions');
  const [allExpanded, setAllExpanded] = useState(false);
  const expandToken = useRef(0);
  const [expandCommand, setExpandCommand] = useState<{ open: boolean; token: number } | null>(null);

  const toggleExpandAll = useCallback(() => {
    setAllExpanded((current) => {
      const next = !current;
      setExpandCommand({ open: next, token: ++expandToken.current });
      return next;
    });
  }, []);

  useEffect(() => {
    setRevealOutsideFilters(false);
  }, [filters.state]);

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

  const uninstallInventoryExtension = useCallback(
    (internalName: string) => {
      requestUninstall([internalName]);
    },
    [requestUninstall]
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

  /** Reveal without silently changing the user's filters while they stay set. */
  const showInInventory = useCallback(
    (target: InspectorTarget) => {
      setRevealOutsideFilters(!targetInInventory(inventoryVisible, target));
      setReveal({ target, token: ++revealToken.current });
    },
    [inventoryVisible]
  );

  const displayedRepositories = revealOutsideFilters
    ? inventoryAll.repositories
    : inventoryVisible.repositories;

  const matchingInstalledExtensions = useMemo(() => {
    const names: string[] = [];
    for (const row of displayedRepositories) {
      for (const entry of row.extensions) {
        names.push(entry.extension.internalName);
      }
    }
    return names;
  }, [displayedRepositories]);

  const setExtensionsOnOff = useCallback(
    async (names: string[], enabled: boolean) => {
      const api = window.cloudstream;
      if (!api || names.length === 0) return;
      await api.setExtensionsEnabled(names, enabled);
      await refresh();
    },
    [refresh]
  );

  const turnOffMatchingExtensions = useCallback(async () => {
    const api = window.cloudstream;
    if (!api || matchingInstalledExtensions.length === 0) return;
    await api.setExtensionsEnabled(matchingInstalledExtensions, false);
    await refresh();
  }, [matchingInstalledExtensions, refresh]);

  const allInstallPlan = useMemo(() => {
    const query = filters.state.query;
    const repositories = displayedRepositories.map((row) => {
      let plugins: SitePlugin[] | null = null;
      for (const address of [row.fetchUrl, ...row.aliases]) {
        if (address && catalogListings.has(address)) {
          plugins = catalogListings.get(address) ?? null;
          break;
        }
      }
      if (invertMatch && hasSearchCriteria && Array.isArray(plugins)) {
        plugins = plugins.filter((plugin) => {
          if (query !== '' && pluginMatches(plugin, query)) return false;
          if (filters.state.tags.size > 0 && matchesTags(plugin.tvTypes, filters.state.tags)) {
            return false;
          }
          if (
            filters.state.languages.size > 0 &&
            matchesLanguages(plugin.language, filters.state.languages)
          ) {
            return false;
          }
          return true;
        });
      }
      return {
        url: row.fetchUrl || row.url,
        name: row.name,
        matchedItself: invertMatch ? true : query === '' || row.matchedItself,
        plugins,
        disabled: Boolean(row.installed && row.installedRepository?.enabled === false),
      };
    });
    return planCatalogInstall({
      repositories,
      query: invertMatch ? '' : query,
      installed: installedNames,
      active: activeTargets,
      adultAllowed: adult.allowed,
      disabledExtensions: disabledExtensionsSet,
      uninstalledExtensions: uninstalledSet,
      bulkExcludedExtensions: bulkExcludedSet,
    });
  }, [
    displayedRepositories,
    catalogListings,
    filters.state.query,
    filters.state.tags,
    filters.state.languages,
    invertMatch,
    hasSearchCriteria,
    installedNames,
    activeTargets,
    adult.allowed,
    disabledExtensionsSet,
    uninstalledSet,
    bulkExcludedSet,
  ]);

  const installFrom = useCallback(
    (chosen: SitePlugin[], repositoryUrl: string) => {
      void jobs.enqueue(
        chosen.map((plugin) => ({ kind: 'install' as const, plugin, repositoryUrl }))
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
    if (!inspectedTarget || addingRepository || adultOpen || regionsOpen || reviewingBulkInstall || namedUninstall) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        closeInspector();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedTarget, addingRepository, adultOpen, regionsOpen, reviewingBulkInstall, namedUninstall, closeInspector]);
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
        chosen.map((plugin) => ({ kind: 'install' as const, plugin, repositoryUrl: browsing.url }))
      );
    },
    [jobs, browsing]
  );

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
    <div className={`ext-screen${tab === 'all' ? ' ext-screen--all' : ''}`}>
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
              label: 'Export configuration',
              icon: FileDown,
              separatorBefore: true,
              onSelect: () => void exportExtensionsConfig(),
            },
          ]}
        />
      </header>

      {state.error ? <p className="ext-error">{state.error}</p> : null}
      {bulkNotice ? <p className="ext-error" role="status">{bulkNotice}</p> : null}
      {exportNotice ? <p className="ext-notice">{exportNotice}</p> : null}

      <JobsTray hideUpdates={tab === 'updates'} />

      <nav className="ext-tabs" role="tablist">
        {TABS.filter((entry) => !entry.advanced || isAdvanced).map((entry) => {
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
                {isExcludedTab && excludedEntries.length > 0 && (
                  <span className="ext-tab__count">
                    {excludedEntries.length}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </nav>

      {(tab === 'all' || tab === 'repositories') && (
        <FilterBar
          query={filters.query}
          onQuery={filters.setQuery}
          status={filters.status}
          onStatus={filters.setStatus}
          tags={filters.tags}
          onToggleTag={filters.toggleTag}
          languages={filters.languages}
          onToggleLanguage={filters.toggleLanguage}
          categories={filters.categories}
          onToggleCategory={filters.toggleCategory}
          facets={filters.facets}
          activeCount={filters.activeCount}
          onReset={() => {
            setInvertMatch(false);
            setRevealOutsideFilters(false);
            filters.reset();
          }}
          showCategories={true}
          scope={tab === 'repositories' ? 'repositories' : 'all'}
        />
      )}

      {tab === 'all' ? (
        <>
          {!state.loading && displayedRepositories.length > 0 ? (
            <div className="ext-inventory-summary">
              <div className="ext-inventory-summary__meta">
                <span className="ext-view-switch" role="group" aria-label="List view">
                  <button
                    type="button"
                    aria-pressed={listView === 'extensions'}
                    onClick={() => setListView('extensions')}
                    title="One list of every extension, with a switch and a tick on each"
                  >
                    Extensions
                  </button>
                  <button
                    type="button"
                    aria-pressed={listView === 'repositories'}
                    onClick={() => setListView('repositories')}
                    title="Grouped by repository, with its extensions and sources underneath"
                  >
                    Repositories
                  </button>
                </span>
                <span>
                  <strong>{displayedRepositories.length}</strong>{' '}
                  {displayedRepositories.length === 1 ? 'repo' : 'repos'}
                </span>
                {revealOutsideFilters ? (
                  <span className="ext-inventory-reveal">
                    · all shown
                    <button
                      type="button"
                      className="ext-link"
                      onClick={() => setRevealOutsideFilters(false)}
                    >
                      Return to filters
                    </button>
                  </span>
                ) : null}
                {inventoryVisible.uncheckedCount > 0 && !revealOutsideFilters ? (
                  <span>· {inventoryVisible.uncheckedCount} unchecked</span>
                ) : null}
                {inventoryVisible.hiddenUnavailableCount > 0 && !showUnavailable ? (
                  <span title="Name conflicts and other extensions that cannot run. Show them from Bulk actions.">
                    · {inventoryVisible.hiddenUnavailableCount} unavailable
                  </span>
                ) : null}
                {filters.activeCount > 0 ? (
                  <button
                    type="button"
                    className="ext-link"
                    onClick={() => {
                      setInvertMatch(false);
                      filters.reset();
                    }}
                  >
                    · Reset
                  </button>
                ) : null}
              </div>
              <div className="ext-inventory-summary__controls">
                {allInstallPlan.items.length > 0 || allInstallPlan.unread.length > 0 ? (
                  <Button
                    size="compact"
                    variant="prominent"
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
                    {invertMatch
                      ? 'Install non-excluded'
                      : filters.activeCount > 0
                        ? 'Install matching'
                        : 'Install all'}
                    {allInstallPlan.items.length > 0
                      ? ` (${allInstallPlan.items.length}${allInstallPlan.unread.length > 0 ? '+' : ''})`
                      : allInstallPlan.unread.length > 0
                        ? ` (${allInstallPlan.unread.length} repos)`
                        : ''}
                  </Button>
                ) : null}
                {/* Everything else a power user reaches for sits in one menu,
                    so the bar shows one primary action instead of six. */}
                <Menu
                  label="Bulk actions and view"
                  trigger={(props) => (
                    <Button {...props} size="compact" variant="ambient" icon={ListFilter}>
                      Bulk actions
                    </Button>
                  )}
                  items={[
                    {
                      heading: hasSearchCriteria
                        ? `On ${matchingInstalledExtensions.length} matching installed`
                        : 'Narrow with search or filters to act on matches',
                      label: invertMatch ? 'Excluding matches' : 'Exclude matches',
                      description: 'Act on everything that does not match the search or filters',
                      icon: ArrowLeftRight,
                      checked: invertMatch,
                      keepOpen: true,
                      disabled: !hasSearchCriteria,
                      onSelect: () => setInvertMatch((current) => !current),
                    },
                    {
                      label: `Turn off (${matchingInstalledExtensions.length})`,
                      icon: PowerOff,
                      disabled: !hasSearchCriteria || invertMatch || matchingInstalledExtensions.length === 0,
                      onSelect: () => void turnOffMatchingExtensions(),
                    },
                    {
                      label: `Uninstall (${matchingInstalledExtensions.length})`,
                      icon: Trash2,
                      tone: 'danger',
                      disabled: !hasSearchCriteria || invertMatch || matchingInstalledExtensions.length === 0,
                      onSelect: () => requestUninstall(matchingInstalledExtensions),
                    },
                    ...(listView === 'repositories'
                      ? [
                          {
                            heading: 'View',
                            label: allExpanded ? 'Collapse all repositories' : 'Expand all repositories',
                            icon: allExpanded ? ChevronsDownUp : ChevronsUpDown,
                            separatorBefore: true,
                            onSelect: toggleExpandAll,
                          },
                        ]
                      : []),
                    {
                      label: showUnavailable
                        ? 'Hide unavailable extensions'
                        : `Show unavailable (${inventoryVisible.hiddenUnavailableCount})`,
                      description: 'Name conflicts and other extensions that cannot run',
                      icon: showUnavailable ? EyeOff : Eye,
                      disabled: filters.state.status === 'problems',
                      onSelect: () => setShowUnavailable((current) => !current),
                    },
                  ]}
                />
              </div>
            </div>
          ) : null}
          <div className={`ext-workspace${resolution ? ' ext-workspace--inspecting' : ''}`}>
            <div className="ext-workspace__main">
              {state.loading && inventoryAll.repositoryCount === 0 ? (
                <p className="ext-empty">
                  <Loader2 size={14} className="spin" /> Reading what is installed…
                </p>
              ) : (
                listView === 'extensions' ? (
                <ExtensionList
                  rows={displayedRepositories}
                  emptyMessage={
                    inventoryAll.repositoryCount === 0
                      ? 'No repositories yet. Add one, or open Browse to choose from the catalogue.'
                      : undefined
                  }
                  selectedTarget={inspectedTarget}
                  onInspect={openInspector}
                  onToggleExtension={toggleInventoryExtension}
                  onSetEnabled={(names, enabled) => void setExtensionsOnOff(names, enabled)}
                  onUninstall={requestUninstall}
                  busy={busy}
                />
                ) : (
                <InventoryList
                  rows={displayedRepositories}
                  expandCommand={expandCommand}
                  emptyMessage={
                    inventoryAll.repositoryCount === 0
                      ? 'No repositories yet. Add one, or open Browse to choose from the catalogue.'
                      : undefined
                  }
                  selectedTarget={inspectedTarget}
                  reveal={reveal}
                  onInspect={openInspector}
                  onToggleRepository={toggleInventoryRepository}
                  onToggleExtension={toggleInventoryExtension}
                  onAddRepository={addInventoryRepository}
                  onInstallMissing={installMissingFromRow}
                  onRemoveRepository={removeInventoryRepository}
                  onUninstallExtension={uninstallInventoryExtension}
                  busy={busy}
                />
                )
              )}
            </div>
          {resolution && inspectedTarget ? (
            <EntityInspector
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
              onAdd={(row) =>
                void jobs.enqueue([{ kind: 'addRepository', url: row.fetchUrl, name: row.name }])
              }
              onInstall={installFrom}
              onUninstall={requestUninstall}
              onCancelJob={(id) => void jobs.cancel(id)}
              onRetryJob={(id) => void jobs.retry(id)}
              onRemoveRepository={(row) => {
                closeInspector();
                void actions.removeRepository(row.installedRepository?.url ?? row.fetchUrl);
              }}
              onToggleRepository={(row, enabled) =>
                void actions.setRepositoryEnabled(
                  row.installedRepository?.id ?? row.installedRepository?.url ?? row.key,
                  enabled
                )
              }
              onToggleExtension={(name, enabled) => void actions.setExtensionEnabled(name, enabled)}
              onToggleProvider={(name, enabled) => void actions.setProviderEnabled(name, enabled)}
            />
          ) : null}
          </div>
        </>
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
          onInstallMatching={installMatching}
          onRetryJobs={(ids) => ids.forEach((id) => void jobs.retry(id))}
          official={state.official}
          installed={state.installedRepositories}
          adultAllowed={adult.allowed}
          filters={filters.state}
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

      {tab === 'builtin' ? (
        <BuiltInSources />
      ) : null}

      {tab === 'updates' ? (
        <ExtensionUpdates
          onUpdated={() => void refresh()}
          onCountsChange={(counts) => setUpdateCounts(counts)}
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
