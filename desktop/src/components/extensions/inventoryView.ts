import type { OfficialRepository } from '../../../electron/officialRepositories.ts';
import {
  canonicalRepoAddress,
  repositoryIdentity,
} from '../../../electron/cs3/newRepositories.ts';
import type {
  ProviderTreeExtension,
  ProviderTreeProvider,
  ProviderTreeRepository,
  SitePlugin,
} from '../../types/plugin.ts';
import {
  matchesLanguages,
  matchesQuery,
  matchesTags,
} from './bulkSelection.ts';
import { isAdultOnlyPlugin, pluginMatches } from './catalogInstall.ts';

/**
 * The one inventory All and the other task views read.
 *
 * Installed rows come from the provider tree; catalogue and directory rows from
 * `official`; available extension counts come only from a stored listing. A
 * repository that has never been read keeps `listedCount: null` ("Not checked")
 * instead of pretending to be empty.
 */
export interface InventoryFilters {
  query: string;
  tags: ReadonlySet<string>;
  languages: ReadonlySet<string>;
  categories: ReadonlySet<string>;
  status: string;
  /** When false/omitted, extensions with `unavailableReason` are hidden unless status === 'problems'. */
  includeUnavailable?: boolean;
  /** Invert query/category/tag/language matching to exclude matching repos, extensions and providers. */
  invertMatch?: boolean;
}

export interface InventoryExtensionRow {
  extension: ProviderTreeExtension;
  providers: ProviderTreeProvider[];
}

export interface InventoryRepositoryRow {
  key: string;
  name: string;
  /** The address details are fetched from. */
  fetchUrl: string;
  /** Human-facing address: project page when known. */
  url: string;
  aliases: string[];
  official?: OfficialRepository;
  installedRepository?: ProviderTreeRepository;
  installed: boolean;
  officialEntry: boolean;
  description?: string;
  category?: string;
  language?: string;
  verified?: boolean;
  bundled?: boolean;
  userAdded?: boolean;
  adult: boolean;
  installedCount: number;
  providerCount: number;
  enabledProviderCount: number;
  /** `null` means no stored listing has been read for this repository. */
  listedCount: number | null;
  matchingListingCount: number;
  /** Installed extensions hidden because they have an `unavailableReason` (e.g. duplicate provider conflict). */
  hiddenUnavailableCount: number;
  extensions: InventoryExtensionRow[];
  /** The row's own name, URL, description or facets matched. */
  matchedItself: boolean;
  /** A query matched an installed provider or a listed extension beneath it. */
  matchedBelow: boolean;
  /** Open the row because the query points at a child, not the repository itself. */
  autoExpand: boolean;
}

export interface InventorySnapshot {
  repositories: InventoryRepositoryRow[];
  repositoryCount: number;
  installedCount: number;
  providerCount: number;
  enabledProviderCount: number;
  uncheckedCount: number;
  hiddenUnavailableCount: number;
}

const EMPTY_PLUGINS = new Map<string, SitePlugin[] | null>();

export function identityOf(url: string | undefined): string {
  if (!url) return '';
  return repositoryIdentity(url) || canonicalRepoAddress(url);
}

function listingFor(
  listings: ReadonlyMap<string, SitePlugin[] | null>,
  aliases: string[]
): SitePlugin[] | null | undefined {
  for (const address of aliases) {
    if (listings.has(address)) return listings.get(address);
  }
  return undefined;
}

function repoStateHasProblems(repository: ProviderTreeRepository): boolean {
  return repository.extensions.some(
    (extension) =>
      Boolean(extension.unavailableReason) ||
      extension.providers.some(
        (provider) => provider.enabled !== false && provider.effectivelyEnabled === false
      )
  );
}

function pluginPassesFacets(plugin: SitePlugin, filters: InventoryFilters): boolean {
  if (!matchesTags(plugin.tvTypes, filters.tags)) return false;
  if (!matchesLanguages(plugin.language, filters.languages)) {
    return false;
  }
  return true;
}

export function buildInventory(input: {
  tree: readonly ProviderTreeRepository[];
  official: readonly OfficialRepository[];
  installedRepositories?: readonly string[];
  /** Addresses the viewer is looking at without having added them. */
  lookedAt?: readonly string[];
  installedNames?: ReadonlySet<string>;
  listings?: ReadonlyMap<string, SitePlugin[] | null>;
  adultAllowed: boolean;
  filters: InventoryFilters;
}): InventorySnapshot {
  const { tree, official, installedRepositories, installedNames, adultAllowed, filters } = input;
  const listings = input.listings ?? EMPTY_PLUGINS;
  const query = filters.query;

  const installedRepoIds = new Set<string>();
  for (const addr of installedRepositories ?? []) {
    const id = identityOf(addr);
    if (id) installedRepoIds.add(id);
    const canon = canonicalRepoAddress(addr);
    if (canon) installedRepoIds.add(canon);
  }

  const rows = new Map<
    string,
    {
      key: string;
      official?: OfficialRepository;
      installedRepository?: ProviderTreeRepository;
      aliases: Set<string>;
    }
  >();

  const slotFor = (key: string) => {
    let slot = rows.get(key);
    if (!slot) {
      slot = { key, aliases: new Set<string>() };
      rows.set(key, slot);
    }
    return slot;
  };

  for (const repository of official) {
    if (repository.adult && !adultAllowed) continue;
    const key =
      identityOf(repository.rawRepoUrl) ||
      identityOf(repository.url) ||
      repository.id ||
      repository.name;
    const slot = slotFor(key);
    slot.official = repository;
    for (const alias of [repository.url, repository.rawRepoUrl, repository.id]) {
      if (alias) slot.aliases.add(alias);
    }
  }

  for (const repository of tree) {
    const key =
      identityOf(repository.url) ||
      repository.id ||
      repository.url ||
      repository.name;
    const slot = slotFor(key);
    slot.installedRepository = repository;
    for (const alias of [repository.url, repository.id]) {
      if (alias) slot.aliases.add(alias);
    }
    if (slot.official) {
      if (slot.official.url) slot.aliases.add(slot.official.url);
      if (slot.official.rawRepoUrl) slot.aliases.add(slot.official.rawRepoUrl);
    }
  }

  // Added by its address and nothing installed from it yet, or only being looked at:
  // neither the catalogue nor the tree knows it.
  for (const address of [...(installedRepositories ?? []), ...(input.lookedAt ?? [])]) {
    const key = identityOf(address);
    if (key && !rows.has(key)) slotFor(key).aliases.add(address);
  }

  const built: InventoryRepositoryRow[] = [];

  for (const slot of rows.values()) {
    const { official: repoOfficial, installedRepository: repoInstalled } = slot;
    const aliases = [...slot.aliases];
    const catalogued = repoOfficial ?? repoInstalled;
    const name = catalogued?.name ?? slot.key;
    const fetchUrl =
      repoOfficial?.rawRepoUrl ?? repoInstalled?.url ?? repoOfficial?.url ?? aliases[0] ?? '';
    const url = repoOfficial?.url ?? repoInstalled?.url ?? fetchUrl;
    const description = repoOfficial?.description ?? repoInstalled?.description;
    const category = repoOfficial?.category ?? repoInstalled?.category;
    const language = repoOfficial?.language ?? repoInstalled?.language;
    const verified = repoOfficial?.verified ?? repoInstalled?.verified;
    const adult = Boolean(repoOfficial?.adult);
    const extensions = repoInstalled?.extensions ?? [];

    const rawPlugins = listingFor(listings, [fetchUrl, ...aliases]);
    const plugins = Array.isArray(rawPlugins)
      ? adultAllowed
        ? rawPlugins
        : rawPlugins.filter((plugin) => !isAdultOnlyPlugin(plugin))
      : rawPlugins;
    const listedCount = Array.isArray(plugins) ? plugins.length : null;
    const listedInstalledCount =
      Array.isArray(plugins) && installedNames
        ? plugins.filter((plugin) => installedNames.has(plugin.internalName)).length
        : 0;
    const addedInSettings = [fetchUrl, url, ...aliases].some(
      (addr) =>
        Boolean(addr) &&
        (installedRepoIds.has(identityOf(addr)) || installedRepoIds.has(canonicalRepoAddress(addr)))
    );
    const installed = Boolean(repoInstalled) || addedInSettings || listedInstalledCount > 0;

    const installedCount = Math.max(extensions.length, listedInstalledCount);
    const providerCount = extensions.reduce((sum, ext) => sum + ext.providers.length, 0);
    const enabledProviderCount = extensions.reduce(
      (sum, ext) => sum + ext.providers.filter((provider) => provider.effectivelyEnabled !== false).length,
      0
    );

    const repoOwnQueryMatch =
      query !== '' &&
      matchesQuery(
        query,
        name,
        url,
        fetchUrl,
        description,
        repoOfficial?.shortcode,
        repoOfficial?.id,
        repoInstalled?.name,
        repoInstalled?.url
      );

    const repoLanguageMatches =
      filters.languages.size === 0 ||
      matchesLanguages(language, filters.languages) ||
      extensions.some(
        (ext) =>
          matchesLanguages(ext.language, filters.languages) ||
          ext.providers.some((provider) => matchesLanguages(provider.lang, filters.languages))
      ) ||
      (Array.isArray(plugins) &&
        plugins.some((plugin) =>
          matchesLanguages(plugin.language, filters.languages)
        ));

    const repoTagMatches =
      filters.tags.size === 0 ||
      extensions.some((ext) =>
        ext.providers.some((provider) => matchesTags(provider.supportedTypes, filters.tags))
      ) ||
      (Array.isArray(plugins) &&
        plugins.some((plugin) => matchesTags(plugin.tvTypes, filters.tags)));

    const repoCategoryMatches =
      filters.categories.size === 0 ||
      (!!category && filters.categories.has(category));

    const listingMatches = Array.isArray(plugins)
      ? plugins.filter(
          (plugin) =>
            pluginPassesFacets(plugin, filters) &&
            (query === '' || repoOwnQueryMatch || pluginMatches(plugin, query))
        )
      : [];

    const hasCriteria =
      query !== '' ||
      filters.tags.size > 0 ||
      filters.languages.size > 0 ||
      filters.categories.size > 0;
    const invert = Boolean(filters.invertMatch) && hasCriteria;

    const showUnavailable = Boolean(filters.includeUnavailable) || filters.status === 'problems';
    let hiddenUnavailableCount = 0;
    const extensionRows: InventoryExtensionRow[] = [];

    if (invert) {
      // In Exclude/Invert mode, drop repositories whose own metadata matches the excluded criteria.
      const repoExcludedByQuery = query !== '' && repoOwnQueryMatch;
      const repoExcludedByCategory =
        filters.categories.size > 0 && Boolean(category && filters.categories.has(category));
      const repoExcludedByLanguage =
        filters.languages.size > 0 && matchesLanguages(language, filters.languages);
      if (repoExcludedByQuery || repoExcludedByCategory || repoExcludedByLanguage) {
        continue;
      }

      for (const ext of extensions) {
        const isUnavailable = Boolean(ext.unavailableReason);
        if (isUnavailable && !showUnavailable) {
          hiddenUnavailableCount++;
          continue;
        }
        if (
          filters.status === 'problems' &&
          !isUnavailable &&
          !ext.providers.some(
            (provider) => provider.enabled !== false && provider.effectivelyEnabled === false
          )
        ) {
          continue;
        }
        const extExcludedByQuery =
          query !== '' && matchesQuery(query, ext.name, ext.internalName);
        const extExcludedByLang =
          filters.languages.size > 0 && matchesLanguages(ext.language, filters.languages);
        if (extExcludedByQuery || extExcludedByLang) continue;

        const keptProviders = ext.providers.filter((provider) => {
          if (
            query !== '' &&
            matchesQuery(query, provider.name, provider.extensionName, provider.lang)
          ) {
            return false;
          }
          if (filters.tags.size > 0 && matchesTags(provider.supportedTypes, filters.tags)) {
            return false;
          }
          if (filters.languages.size > 0 && matchesLanguages(provider.lang, filters.languages)) {
            return false;
          }
          return true;
        });

        // If the extension had providers and every single one matched the excluded filter, exclude the extension.
        if (ext.providers.length > 0 && keptProviders.length === 0) continue;
        extensionRows.push({ extension: ext, providers: keptProviders });
      }

      // If an installed repo had extensions and all of them were excluded, hide the repo too.
      if (installed && extensions.length > 0 && extensionRows.length === 0 && hiddenUnavailableCount === 0) {
        continue;
      }
    } else {
      for (const ext of extensions) {
        const isUnavailable = Boolean(ext.unavailableReason);
        if (isUnavailable && !showUnavailable) {
          hiddenUnavailableCount++;
          continue;
        }
        if (
          filters.status === 'problems' &&
          !isUnavailable &&
          !ext.providers.some(
            (provider) => provider.enabled !== false && provider.effectivelyEnabled === false
          )
        ) {
          continue;
        }
        const extQueryMatch =
          query === '' || matchesQuery(query, ext.name, ext.internalName);
        const providers = ext.providers.filter((provider) => {
          if (!matchesTags(provider.supportedTypes, filters.tags)) return false;
          if (!matchesLanguages(provider.lang, filters.languages)) return false;
          if (!query || repoOwnQueryMatch || extQueryMatch) return true;
          return matchesQuery(query, provider.name, provider.extensionName, provider.lang);
        });
        const include =
          providers.length > 0 ||
          (query !== '' && extQueryMatch) ||
          repoOwnQueryMatch ||
          (query === '' && filters.tags.size === 0 && filters.languages.size === 0);
        if (include) extensionRows.push({ extension: ext, providers });
      }
    }

    const matchedBelow =
      !invert &&
      query !== '' &&
      !repoOwnQueryMatch &&
      (extensionRows.length > 0 || listingMatches.length > 0);
    const matchedItself = invert
      ? true
      : query === ''
        ? repoCategoryMatches && repoLanguageMatches && repoTagMatches
        : repoOwnQueryMatch && repoCategoryMatches && repoLanguageMatches && repoTagMatches;

    const queryMatches =
      invert ||
      query === '' ||
      repoOwnQueryMatch ||
      extensionRows.length > 0 ||
      listingMatches.length > 0;

    if (
      !invert &&
      (!(matchedItself || queryMatches) || !repoCategoryMatches || !repoLanguageMatches || !repoTagMatches)
    ) {
      continue;
    }

    if (filters.status === 'installed' && !installed) continue;
    if (filters.status === 'available' && installed) continue;
    if (
      filters.status === 'problems' &&
      !(repoInstalled && repoStateHasProblems(repoInstalled))
    ) {
      continue;
    }

    const autoExpand = matchedBelow;

    built.push({
      key: slot.key,
      name,
      fetchUrl,
      url,
      aliases,
      official: repoOfficial,
      installedRepository: repoInstalled,
      installed,
      officialEntry: Boolean(repoOfficial),
      description,
      category,
      language,
      verified,
      bundled: repoOfficial?.bundled ?? repoInstalled?.bundled,
      userAdded: catalogued ? repoInstalled?.userAdded : addedInSettings,
      adult,
      installedCount,
      providerCount,
      enabledProviderCount,
      listedCount,
      matchingListingCount: listingMatches.length,
      hiddenUnavailableCount,
      extensions: extensionRows,
      matchedItself,
      matchedBelow,
      autoExpand,
    });
  }

  built.sort((a, b) => {
    if (a.installed !== b.installed) return a.installed ? -1 : 1;
    return a.name.localeCompare(b.name);
  });

  return {
    repositories: built,
    repositoryCount: built.length,
    installedCount: built.reduce((sum, row) => sum + row.installedCount, 0),
    providerCount: built.reduce((sum, row) => sum + row.providerCount, 0),
    enabledProviderCount: built.reduce((sum, row) => sum + row.enabledProviderCount, 0),
    uncheckedCount: built.filter((row) => row.installed && row.listedCount === null).length,
    hiddenUnavailableCount: built.reduce((sum, row) => sum + row.hiddenUnavailableCount, 0),
  };
}

/** The view names whose state is remembered between visits. */
export const EXTENSION_VIEW_STORAGE_KEY = 'cs3_extensions_view';

export const STORED_EXTENSION_VIEWS = [
  'all',
  'installed',
  'available',
  'updates',
  'problems',
  'excluded',
  'builtin',
] as const;

export type StoredExtensionView = (typeof STORED_EXTENSION_VIEWS)[number];

export function readStoredExtensionView(storage: Pick<Storage, 'getItem'> | null | undefined): StoredExtensionView | null {
  try {
    const value = storage?.getItem(EXTENSION_VIEW_STORAGE_KEY);
    // Installed (`sources`) was merged into All; map legacy stored values cleanly.
    if (value === 'sources') return 'all';
    // Browse was a tab of its own until December 2026.
    if (value === 'repositories') return 'available';
    if (value && (STORED_EXTENSION_VIEWS as readonly string[]).includes(value)) {
      return value as StoredExtensionView;
    }
  } catch {
    // Private mode or a blocked storage must not stop the screen.
  }
  return null;
}

export function storeExtensionView(
  storage: Pick<Storage, 'setItem'> | null | undefined,
  view: StoredExtensionView
): void {
  try {
    storage?.setItem(EXTENSION_VIEW_STORAGE_KEY, view);
  } catch {
    // A view preference is not worth an error banner.
  }
}

