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
  Download,
  Eye,
  EyeOff,
  FileDown,
  Globe,
  Library,
  Loader2,
  Plus,
  PowerOff,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useExtensionCatalog } from './useExtensionCatalog';
import { useExtensionFilters } from './useExtensionFilters';
import { FilterBar } from './FilterBar';
import { ExtensionUpdates } from '../ExtensionUpdates';
import { Button, Dialog } from '../ui';
import { AddRepositoryDialog } from './AddRepositoryDialog';
import { BulkActionBar } from './BulkActionBar';
import { BulkConfirmDialog, type BulkVerb } from './BulkConfirmDialog';
import {
  extKey,
  filterTree,
  invertSelection,
  matchesLanguages,
  matchesTags,
  planBulk,
  provKey,
  selectEverything,
  selectMatching,
  splitSelection,
  NO_FILTER,
  type SelectionKey,
} from './bulkSelection';
import type { ProviderTreeExtension, ProviderTreeProvider } from '../../types/plugin';
import { SourceTree } from './SourceTree';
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
import { InventoryList } from './InventoryList';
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
 * - **All** — installed and available repositories, with their relationships
 * - **Installed** — the repository → extension → provider tree and its bulk actions
 * - **Available** — the repository catalogue and custom addresses
 * - **Updates** — maintenance for installed extensions
 * - **Built-in Sources** — native scrapers, Stremio addons, and media servers
 */
export type ExtensionsTab = 'all' | 'sources' | 'repositories' | 'builtin' | 'updates';
type Tab = ExtensionsTab;

const TABS: Array<{ id: Tab; label: string; hint: string }> = [
  { id: 'all', label: 'All', hint: 'Installed and available repositories in one inventory' },
  { id: 'sources', label: 'Installed', hint: 'What you have, and what will be searched' },
  { id: 'repositories', label: 'Available', hint: 'Collections of add-ons you can add or install' },
  { id: 'updates', label: 'Updates', hint: 'Available updates, changelogs & maintenance' },
  { id: 'builtin', label: 'Built-in Sources', hint: 'Ship with the app — native scrapers & servers' },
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
  const setTab = useCallback((next: Tab) => {
    setTabState(next);
    storeExtensionView(typeof window !== 'undefined' ? window.localStorage : null, next);
  }, []);
  /**
   * Extensions (`ext:`) and providers (`prov:`), kept across filter changes;
   * an action only ever reaches the part on screen (see `bulkSelection.ts`).
   */
  const [selected, setSelected] = useState<Set<SelectionKey>>(new Set());
  const [confirming, setConfirming] = useState<BulkVerb | null>(null);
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
  const catalogListings = useCatalogListings(
    state.official,
    tab === 'all' || (tab === 'repositories' && browseNarrowed),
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
  const installMatching = useCallback(
    (plan: CatalogInstallPlan) =>
      void jobs.enqueue([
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
      ]),
    [jobs]
  );

  const counts = useMemo(() => {
    let extensions = 0;
    let providers = 0;
    let answering = 0;
    for (const repository of state.tree) {
      extensions += repository.extensions.length;
      for (const extension of repository.extensions) {
        providers += extension.providers.length;
        answering += extension.providers.filter(
          (provider) => provider.effectivelyEnabled !== false && provider.enabled !== false
        ).length;
      }
    }
    return { repositories: state.tree.length, extensions, providers, answering };
  }, [state.tree]);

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

  const turnOffMatchingExtensions = useCallback(async () => {
    const api = window.cloudstream;
    if (!api || matchingInstalledExtensions.length === 0) return;
    await api.setExtensionsEnabled(matchingInstalledExtensions, false);
    await refresh();
  }, [matchingInstalledExtensions, refresh]);

  const allInstallPlan = useMemo(() => {
    const query = filters.state.query;
    const repositories = displayedRepositories
      .filter((row) => !(row.installed && row.installedRepository?.enabled === false))
      .map((row) => {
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
        };
      });
    return planCatalogInstall({
      repositories,
      query: invertMatch ? '' : query,
      installed: installedNames,
      active: activeTargets,
      adultAllowed: adult.allowed,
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
  ]);

  const installFrom = useCallback(
    (chosen: SitePlugin[], repositoryUrl: string) => {
      void jobs.enqueue(
        chosen.map((plugin) => ({ kind: 'install' as const, plugin, repositoryUrl }))
      );
    },
    [jobs]
  );

  const visibleTree = useMemo(() => filterTree(state.tree, filters.state), [state.tree, filters.state]);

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

  const plan = useMemo(
    () => planBulk(selected, visibleTree, busyExtensions),
    [selected, visibleTree, busyExtensions]
  );
  const matching = useMemo(() => selectMatching(visibleTree), [visibleTree]);

  const toggleExtension = useCallback((extension: ProviderTreeExtension) => {
    setSelected((current) => {
      const next = new Set(current);
      const key = extKey(extension.internalName);
      const wasOn = next.has(key);
      // The extension stands for its providers; individual picks are folded in.
      for (const provider of extension.providers) next.delete(provKey(provider.name));
      if (wasOn) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const toggleProvider = useCallback(
    (provider: ProviderTreeProvider, extension: ProviderTreeExtension, shown: ProviderTreeProvider[]) => {
      setSelected((current) => {
        const next = new Set(current);
        const ext = extKey(extension.internalName);
        if (next.has(ext)) {
          // Narrowing from "the whole extension" to "these providers but this one".
          next.delete(ext);
          for (const other of shown) if (other.name !== provider.name) next.add(provKey(other.name));
          return next;
        }
        const key = provKey(provider.name);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    },
    []
  );

  /** Runs the confirmed action: enable/disable at once, uninstall through the queue. */
  const runBulk = useCallback(
    async (verb: BulkVerb) => {
      setConfirming(null);
      setBulkNotice(null);
      const api = window.cloudstream;
      if (!api) return;
      try {
        if (verb === 'uninstall') {
          const refused = await jobs.enqueue(
            plan.uninstall.map((extension) => ({
              kind: 'uninstall' as const,
              internalName: extension.internalName,
              name: extension.name,
            }))
          );
          if (refused.length > 0) {
            setBulkNotice(refused.map((entry) => `${entry.label}: ${entry.reason}`).join(' '));
          }
        } else {
          const enabled = verb === 'enable';
          const part = plan[verb];
          if (part.extensions.length > 0) {
            await api.setExtensionsEnabled(part.extensions.map((extension) => extension.internalName), enabled);
          }
          if (part.providers.length > 0) {
            await api.setProvidersEnabled(part.providers.map((provider) => provider.name), enabled);
          }
          await refresh();
        }
        // What was acted on leaves the selection; hidden and busy items stay.
        setSelected((current) => {
          const { hidden } = splitSelection(current, visibleTree);
          const busyKeys = [...current].filter((key) => key.startsWith('ext:') && busyExtensions.has(key.slice(4)));
          return new Set([...hidden, ...busyKeys]);
        });
      } catch (error) {
        setBulkNotice(describeError(error));
      }
    },
    [jobs, plan, refresh, visibleTree, busyExtensions]
  );

  /**
   * Uninstalls asked for by name — a row's own button, or Browse's selection —
   * through the same confirmation and the same queue as the bulk one. Planned
   * over the unfiltered tree: these were named explicitly, not selected through
   * a filter.
   */
  const [namedUninstall, setNamedUninstall] = useState<string[] | null>(null);

  useEffect(() => {
    if (!inspectedTarget || addingRepository || adultOpen || regionsOpen || confirming || namedUninstall) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        closeInspector();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [inspectedTarget, addingRepository, adultOpen, regionsOpen, confirming, namedUninstall, closeInspector]);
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
          icon={Globe}
          onClick={() => setRegionsOpen(true)}
          title="Choose regions and reset enabled repositories to region defaults"
        >
          Regions
        </Button>
        <Button
          size="compact"
          variant="ambient"
          icon={FileDown}
          onClick={() => void exportExtensionsConfig()}
          title="Export repositories, installed extensions, and all enable/disable states"
        >
          Export
        </Button>
        <Button
          size="compact"
          variant="ambient"
          icon={Plus}
          onClick={() => setAddingRepository(true)}
          title="Add a repository by its address"
        >
          Add repository
        </Button>
        {/*
          The adult gate was a full-width panel under every tab — the largest
          control on the screen for a setting most people touch once. Its state
          stays visible here; changing it opens the same control.
        */}
        <Button
          size="compact"
          variant="ambient"
          icon={!adult.allowed ? EyeOff : Eye}
          onClick={() => setAdultOpen(true)}
          title="Adult content availability, visual privacy, and startup prompt settings"
        >
          Adult:{' '}
          {adult.allowed
            ? adult.blurred
              ? 'Enabled · Blurred'
              : 'Enabled · Unblurred'
            : 'Disabled'}
        </Button>
        <Button
          size="compact"
          variant="ambient"
          icon={RefreshCw}
          onClick={() => void refresh()}
          disabled={state.loading || busy !== null}
        >
          Refresh
        </Button>
      </header>

      {state.error ? <p className="ext-error">{state.error}</p> : null}
      {exportNotice ? <p className="ext-notice">{exportNotice}</p> : null}

      <JobsTray hideUpdates={tab === 'updates'} />

      <nav className="ext-tabs" role="tablist">
        {TABS.map((entry) => {
          const isUpdatesTab = entry.id === 'updates';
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
                {isUpdatesTab && updateCounts.pending === 0 && updateCounts.ignored > 0 && (
                  <span
                    className="ext-tab__badge ext-tab__badge--muted"
                    title={`${updateCounts.ignored} ignored update(s)`}
                  >
                    {updateCounts.ignored} ignored
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </nav>

      {(tab === 'all' || tab === 'sources' || tab === 'repositories') && (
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
          scope={tab === 'repositories' ? 'repositories' : tab === 'all' ? 'all' : 'sources'}
        />
      )}

      {tab === 'all' ? (
        <>
          {!state.loading && displayedRepositories.length > 0 ? (
            <div className="ext-inventory-summary">
              <div className="ext-inventory-summary__meta">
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
                {(inventoryVisible.hiddenUnavailableCount > 0 || showUnavailable) &&
                filters.state.status !== 'problems' ? (
                  <button
                    type="button"
                    className="ext-link"
                    onClick={() => setShowUnavailable((current) => !current)}
                    title="Non-working extensions (e.g. duplicate provider name conflicts) are hidden by default"
                  >
                    {showUnavailable
                      ? '· Hide unavailable'
                      : `· ${inventoryVisible.hiddenUnavailableCount} unavailable (Show)`}
                  </button>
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
                {hasSearchCriteria ? (
                  <Button
                    size="compact"
                    variant={invertMatch ? 'prominent' : 'ambient'}
                    icon={ArrowLeftRight}
                    aria-pressed={invertMatch}
                    onClick={() => setInvertMatch((current) => !current)}
                    title={
                      invertMatch
                        ? 'Excluding everything matching your search/filters — click to include matches instead'
                        : 'Invert search/filters to exclude matching repositories, extensions and providers'
                    }
                  >
                    {invertMatch ? 'Excluding matches' : 'Exclude matches'}
                  </Button>
                ) : null}
                {hasSearchCriteria && !invertMatch && matchingInstalledExtensions.length > 0 ? (
                  <>
                    <Button
                      size="compact"
                      variant="ambient"
                      icon={PowerOff}
                      onClick={() => void turnOffMatchingExtensions()}
                      title={`Turn off ${matchingInstalledExtensions.length} matching installed extension${matchingInstalledExtensions.length === 1 ? '' : 's'}`}
                    >
                      Turn off ({matchingInstalledExtensions.length})
                    </Button>
                    <Button
                      size="compact"
                      variant="destructive"
                      icon={Trash2}
                      onClick={() => requestUninstall(matchingInstalledExtensions)}
                      title={`Uninstall ${matchingInstalledExtensions.length} matching installed extension${matchingInstalledExtensions.length === 1 ? '' : 's'}`}
                    >
                      Uninstall ({matchingInstalledExtensions.length})
                    </Button>
                  </>
                ) : null}
                <Button
                  size="compact"
                  variant="ambient"
                  icon={allExpanded ? ChevronsDownUp : ChevronsUpDown}
                  iconOnly
                  aria-label={allExpanded ? 'Collapse all repositories' : 'Expand all repositories'}
                  title={allExpanded ? 'Collapse all' : 'Expand all'}
                  onClick={toggleExpandAll}
                />
                {allInstallPlan.items.length > 0 || allInstallPlan.unread.length > 0 ? (
                  <Button
                    size="compact"
                    variant="prominent"
                    icon={Download}
                    onClick={() => installMatching(allInstallPlan)}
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
                <InventoryList
                  rows={displayedRepositories}
                  expandCommand={expandCommand}
                  emptyMessage={
                    inventoryAll.repositoryCount === 0
                      ? 'No repositories yet. Add one, or open Available to choose from the catalogue.'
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

      {tab === 'sources' ? (
        <>
          {counts.extensions === 0 && (
          <div className="ext-builtin-banner">
            <div className="ext-builtin-banner__content">
              <Library size={18} className="ext-builtin-banner__icon" />
              <div className="ext-builtin-banner__text">
                <strong>Built-in sources</strong>
                <span>Ship with the app — nothing to install. Network sources can still be offline or need a sign-in.</span>
              </div>
            </div>
            <Button size="compact" onClick={() => setTab('builtin')}>
              View built-in sources
            </Button>
          </div>
          )}

          {/*
            One selection model over both levels the actions work at: an
            extension (enable, disable, uninstall) or a provider (enable,
            disable). The tree, the bar and the confirmation all read the same
            plan from `bulkSelection.ts`, so they cannot disagree about what an
            action will reach.
          */}
          {counts.extensions > 0 && (
          <BulkActionBar
            plan={plan}
            matchingCount={matching.size}
            everythingCount={selectEverything(state.tree).size}
            filtersActive={filters.activeCount > 0 || filters.query.trim() !== ''}
            onSelectMatching={() => setSelected(new Set([...splitSelection(selected, visibleTree).hidden, ...matching]))}
            onSelectEverything={() => setSelected(selectEverything(state.tree))}
            onInvert={() => setSelected((current) => invertSelection(current, visibleTree))}
            onClear={() => setSelected(new Set())}
            onClearHidden={() => setSelected((current) => splitSelection(current, visibleTree).shown)}
            onAction={(verb) => (verb === 'uninstall' ? setConfirming(verb) : void runBulk(verb))}
          />
          )}
          {bulkNotice ? (
            <p className="ext-error" role="status">
              {bulkNotice}
            </p>
          ) : null}

          <SourceTree
            onAddRepository={() => setAddingRepository(true)}
            tree={state.tree}
            visible={visibleTree}
            busy={busy}
            selected={selected}
            onToggleExtension={toggleExtension}
            onToggleProvider={toggleProvider}
            jobFor={(internalName) => jobs.jobFor(`ext:${internalName}`)}
            onRepositoryToggle={(id, enabled) => void actions.setRepositoryEnabled(id, enabled)}
            onExtensionToggle={(name, enabled) => void actions.setExtensionEnabled(name, enabled)}
            onProviderToggle={(name, enabled) => void actions.setProviderEnabled(name, enabled)}
            onUninstall={(name) => requestUninstall([name])}
            onRemoveRepository={(url) => void actions.removeRepository(url)}
          />

          {confirming === 'uninstall' ? (
            <BulkConfirmDialog
              verb="uninstall"
              plan={plan}
              onCancel={() => setConfirming(null)}
              onConfirm={() => void runBulk('uninstall')}
            />
          ) : null}
        </>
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
