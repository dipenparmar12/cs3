/**
 * What could be added: the verified catalogue, plus any URL the user has.
 *
 * `verified` is load-bearing rather than reassuring. The catalogue previously
 * assumed every repository lived under one organisation on a `builds` branch;
 * 23 of 26 entries were wrong and returned 404. So an unverified row is labelled
 * unverified rather than silently offered as if it worked.
 *
 * ## Three actions, because they cost differently
 *
 * This file used to carry a note explaining that there was deliberately no
 * "Add" button, since the main process had no standalone concept of adding a
 * repository — a URL joined the installed set only when an extension was
 * installed *from* it, so an Add button would have created a row that vanished
 * on the next read. That was true, and it described a gap rather than a
 * decision: of 29 catalogued repositories only the 4 bundled ones ever appeared
 * in a user's list, and reaching any other meant keeping its URL somewhere
 * outside the app.
 *
 * `addRepository` closes it, and the three actions stay separate because their
 * costs are not comparable:
 *
 * | Action | Cost | Reversible |
 * |---|---|---|
 * | **Browse** | one fetch | nothing to reverse |
 * | **Add** | one fetch, then the row persists | yes, Remove |
 * | **Install all** | tens of downloads and DEX translations | uninstalls them |
 *
 * Folding Add into Browse would commit someone who wanted a look; folding
 * Install into Add would commit them to a catalogue. Install-all is styled as
 * the heavier action and says how many extensions it is about to fetch.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Download, ChevronDown, ChevronUp, Loader2, Plus, Search, ShieldAlert, ShieldCheck, Trash2, X } from 'lucide-react';
import { Badge, ExternalLink, ProgressBar } from './primitives';
import { matchesLanguages, matchesQuery, matchesTags, type FilterState } from './useExtensionFilters';
import { languageChoices } from './extensionFacets';
import { categoryIcon, IconChips, LanguageFlags, withVerdictUi } from './facetIcons';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin';
import { planCatalogInstall, pluginMatches, type CatalogInstallPlan } from './catalogInstall';
import { CatalogInstallBar } from './CatalogInstallBar';
import type { MenuPlace } from './ExtensionFilterMenus';
import type { OfficialRepository } from './useExtensionCatalog';
import type { ExtensionJob, RepositoryJobsSummary } from './useExtensionJobs';
import { Button, DataTable, SearchInput, type DataColumn } from '../ui';
import { profileStorage } from '../../utils/profileStorage';
import { readBrowseView, type BrowseView } from './inventoryView';

const VIEW_KEY = 'cs3.browse.view';
const readView = (): BrowseView => {
  try {
    return readBrowseView(profileStorage.getItem(VIEW_KEY));
  } catch {
    return 'table';
  }
};

interface RepositoryCatalogProps {
  official: OfficialRepository[];
  installed: string[];
  adultAllowed: boolean;
  /** The debounced search and filters the rows are narrowed by. */
  filters: FilterState;
  /** The search box's own text, ahead of the debounce. */
  search: { value: string; onChange(next: string): void };
  /** All of Browse's filter menus (`ExtensionFilterMenus`), for the "Added by you" table's Filters row. */
  filterControls: React.ReactNode;
  /**
   * The catalogue's menus, one per column it narrows, so each opens from the filter
   * button beside its heading in the table view; `content` has no column and stays in the Filters row.
   */
  menus: {
    state(place: MenuPlace): React.ReactNode;
    language(place: MenuPlace): React.ReactNode;
    category(place: MenuPlace): React.ReactNode;
    content: React.ReactNode;
  };
  filterCount: number;
  onClearFilters(): void;
  /** The key of a removal in progress; Add and Install all are queued jobs. */
  busy: string | null;
  /** The queue's job for a target (`repo:<url>`, `repo-add:<url>`), if any. */
  jobFor(target: string): ExtensionJob | null;
  /** Active and finished jobs belonging to a repository and its extensions. */
  jobsForRepository?(urls: { url?: string; rawRepoUrl?: string } | string): RepositoryJobsSummary;
  /**
   * The installed tree, so a search can reach *through* a repository.
   *
   * The query used to match a repository's own name, description, language and
   * shortcode and nothing else — so looking for a provider you know you have
   * ("VegaMovies") found nothing here, even though the repository carrying it
   * was on screen. The thing a user searches for is usually the leaf, and the
   * repository is what they need to act on.
   */
  tree: ProviderTreeRepository[];
  /** Which repository's extension list is open, if any. */
  expandedUrl: string | null;
  onBrowse(repository: { name: string; url: string }): void;
  /** Closes the inline extension list without navigating anywhere. */
  onCollapse(): void;
  /** Rendered inside the expanded card — the repository's extension list. */
  /** The open repository's extensions, narrowed by the drawer's own search. */
  renderExpanded(query: string): React.ReactNode;
  /** What the open repository publishes against what is installed, once read. */
  available?: { total: number; missing: number } | null;
  onRemove(url: string): void;
  /** Keeps the repository without downloading any of its extensions. */
  onAdd(url: string, name?: string): void;
  /** Downloads and installs its extensions. The expensive one. */
  onInstallAll(url: string, name?: string): void;
  /**
   * The plugin lists already stored for catalogue repositories, keyed by
   * `rawRepoUrl` — what lets a search reach extensions nobody has installed.
   */
  listings?: ReadonlyMap<string, SitePlugin[] | null>;
  /** `ext:<name>` targets with a queued or running job. */
  activeTargets?: ReadonlySet<string>;
  /** Extensions explicitly uninstalled or excluded from bulk install. */
  uninstalledExtensions?: ReadonlySet<string>;
  bulkExcludedExtensions?: ReadonlySet<string>;
  /** Video platforms the viewer turned on; the rest stay out of Install all (`utils/defaultOff.ts`). */
  defaultOffAllowed?: ReadonlySet<string>;
  /** Installs everything a search matched (`catalogInstall.ts`). */
  onInstallMatching?(plan: CatalogInstallPlan, excludedExtensionNames?: string[]): void;
  onRetryJobs?(ids: string[]): void;
}

const working = (job: ExtensionJob | null) =>
  job !== null && (job.state === 'queued' || job.state === 'running');

/**
 * What a repository matched on, when it did not match on its own text.
 *
 * Shown on the card, because a result with no visible reason reads as a bug:
 * searching "vega" and getting a repository whose name, description and
 * language contain none of it looks like the filter is broken until you are
 * told the match is a provider three levels down.
 */
interface DeepMatch {
  extensions: string[];
  providers: string[];
}

/** The installed extensions and providers under one catalogue repository. */
function deepMatchFor(
  repository: OfficialRepository,
  tree: ProviderTreeRepository[],
  query: string
): DeepMatch | null {
  if (!query) return null;
  const node = tree.find(
    (row) =>
      row.url === repository.url ||
      row.url === repository.rawRepoUrl ||
      row.name?.toLowerCase() === repository.name.toLowerCase()
  );
  if (!node) return null;

  const extensions: string[] = [];
  const providers: string[] = [];
  for (const extension of node.extensions) {
    if (matchesQuery(query, extension.name, extension.internalName)) {
      extensions.push(extension.name);
    }
    for (const provider of extension.providers) {
      if (matchesQuery(query, provider.name)) providers.push(provider.name);
    }
  }
  if (extensions.length === 0 && providers.length === 0) return null;
  return { extensions, providers };
}

function normalizeRepoUrl(url: string): string {
  return (url || '').replace(/\/refs\/heads\//, '/').replace(/\/$/, '').toLowerCase();
}

/**
 * `owner/repo` for a repository address — the same reduction the main process
 * uses (`repositoryLabel`), plus jsDelivr's `gh/owner/repo@branch` form. It is
 * both the readable name and the identity: an address the catalogue already
 * lists under another spelling must not appear a second time as the viewer's.
 */
function repositoryKey(url: string): string {
  try {
    const parsed = new URL(url);
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (parsed.hostname.includes('jsdelivr') && segments[0] === 'gh' && segments.length >= 3) {
      return `${segments[1]}/${segments[2].split('@')[0]}`;
    }
    if (/github|gitlab|disroot|codeberg/.test(parsed.hostname) && segments.length >= 2) {
      return `${segments[0]}/${segments[1]}`;
    }
    return parsed.hostname;
  } catch {
    return url;
  }
}

/** A repository is installed if any of the URLs it is known by is. */
function isInstalled(repository: OfficialRepository, installed: string[]): boolean {
  const normRepoUrl = normalizeRepoUrl(repository.url);
  const normRawUrl = normalizeRepoUrl(repository.rawRepoUrl);
  return installed.some((url) => {
    const norm = normalizeRepoUrl(url);
    return norm === normRepoUrl || norm === normRawUrl;
  });
}

export const RepositoryCatalog: React.FC<RepositoryCatalogProps> = ({
  official,
  installed,
  adultAllowed,
  filters,
  search,
  filterControls,
  menus,
  filterCount,
  onClearFilters,
  busy,
  jobFor,
  jobsForRepository,
  tree,
  expandedUrl,
  onBrowse,
  onCollapse,
  renderExpanded,
  available,
  onRemove,
  onAdd,
  onInstallAll,
  listings,
  activeTargets,
  uninstalledExtensions,
  bulkExcludedExtensions,
  defaultOffAllowed,
  onInstallMatching,
  onRetryJobs,
}) => {
  const [section, setSection] = useState<'catalogue' | 'added'>('catalogue');
  const [view, setViewState] = useState<BrowseView>(readView);
  const setView = (next: BrowseView) => {
    setViewState(next);
    try {
      profileStorage.setItem(VIEW_KEY, next);
    } catch {
      // The choice lasts until the screen is left.
    }
  };
  const [drawerQuery, setDrawerQuery] = useState('');
  const [aboutOpen, setAboutOpen] = useState(false);

  // A new repository starts the drawer fresh: no stale search, facts folded.
  useEffect(() => {
    setDrawerQuery('');
    setAboutOpen(false);
  }, [expandedUrl]);

  // Escape closes the drawer. Clicks outside the drawer hit the backdrop overlay,
  // which invokes onCollapse and prevents interaction with underlying elements.
  useEffect(() => {
    if (!expandedUrl) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.stopPropagation();
        onCollapse();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [expandedUrl, onCollapse]);

  /** The installed tree's node for a repository, matched the way the main process matches. */
  const nodeFor = (url: string, rawUrl?: string) =>
    tree.find(
      (row) =>
        row.url === url ||
        row.url === rawUrl ||
        repositoryKey(row.url).toLowerCase() === repositoryKey(rawUrl ?? url).toLowerCase()
    );

  /**
   * Repositories the viewer added by address that no catalogue entry knows.
   * They are theirs, not the app's: listed first, labelled as added by them,
   * and never touched by a catalogue or bootstrap update.
   */
  const allCustom = useMemo(
    () =>
      installed.filter(
        (url) =>
          !official.some(
            (repository) =>
              isInstalled(repository, [url]) ||
              repositoryKey(repository.url).toLowerCase() === repositoryKey(url).toLowerCase() ||
              repositoryKey(repository.rawRepoUrl).toLowerCase() === repositoryKey(url).toLowerCase()
          )
      ),
    [installed, official]
  );
  const custom = useMemo(
    () => allCustom.filter((url) => matchesQuery(filters.query, url) && filters.status !== 'available'),
    [allCustom, filters.query, filters.status]
  );
  // The section switch only exists while there is something added; without it, the catalogue.
  const showingAdded = section === 'added' && allCustom.length > 0;
  const offered = useMemo(
    () => official.filter((repository) => !repository.adult || adultAllowed),
    [official, adultAllowed]
  );

  /** Extensions in a repository's stored list that the search names. */
  const listingMatches = (repository: OfficialRepository): string[] => {
    if (!filters.query) return [];
    const plugins = listings?.get(repository.rawRepoUrl);
    return plugins ? plugins.filter((plugin) => pluginMatches(plugin, filters.query)).map((plugin) => plugin.name) : [];
  };
  /**
   * Whether the search names the repository itself — its name, shortcode or
   * language — so "Install all" may take everything it lists. A description
   * that merely mentions the word ("…movies, TV series, and anime") shows the
   * card but offers only the extensions that match.
   */
  const namesRepository = (repository: OfficialRepository) =>
    matchesQuery(filters.query, repository.name, repository.language, repository.shortcode, repository.id);
  /**
   * Whether a repository carries the chosen content types, read from what is
   * installed from it and from its stored list. One whose list has not been
   * read yet cannot say, so it is left out while a content type is chosen.
   */
  const carriesContent = (repository: OfficialRepository): boolean => {
    if (filters.tags.size === 0) return true;
    const node = nodeFor(repository.url, repository.rawRepoUrl);
    if (node?.extensions.some((extension) => matchesTags(extension.tvTypes, filters.tags))) return true;
    const plugins = listings?.get(repository.rawRepoUrl);
    return Boolean(plugins?.some((plugin) => matchesTags(plugin.tvTypes, filters.tags)));
  };
  const ownTextMatches = (repository: OfficialRepository) =>
    matchesQuery(
      filters.query,
      repository.name,
      repository.description,
      repository.language,
      repository.shortcode,
      repository.id
    );

  const visible = useMemo(
    () =>
      official.filter((repository) => {
        /**
         * Adult repositories are not merely filtered out of results — they are
         * not offered at all until the setting is on. `BootstrapService`
         * declines to download them for the same reason.
         */
        if (repository.adult && !adultAllowed) return false;
        if (filters.categories.size > 0 && !filters.categories.has(repository.category)) {
          return false;
        }
        // Canonical codes on both sides, so "English", "en" and "en-US" are one language.
        if (!matchesLanguages(repository.language, filters.languages)) return false;
        if (!carriesContent(repository)) return false;
        const here = isInstalled(repository, installed);
        if (filters.status === 'installed' && !here) return false;
        if (filters.status === 'available' && here) return false;
        // Own text first, then the extensions and providers underneath it.
        // A repository whose *contents* match is exactly as relevant as one
        // whose description does, and far more often what was being looked for.
        if (ownTextMatches(repository)) return true;
        return deepMatchFor(repository, tree, filters.query) !== null || listingMatches(repository).length > 0;
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [official, filters, adultAllowed, installed, tree, listings]
  );

  /**
   * "Install all" for what the search and filters selected — only while they
   * narrow something, never for the whole catalogue at once.
   */
  const narrowed =
    filters.query !== '' || filters.categories.size > 0 || filters.languages.size > 0 || filters.tags.size > 0;
  const installedNames = useMemo(
    () => new Set(tree.flatMap((repository) => repository.extensions.map((extension) => extension.internalName))),
    [tree]
  );
  const disabledRepoUrls = useMemo(
    () =>
      new Set(
        tree
          .filter((repository) => repository.enabled === false)
          .flatMap((repository) => [repository.url, repository.id].filter((v): v is string => Boolean(v)))
          .map(normalizeRepoUrl)
      ),
    [tree]
  );
  const disabledExtensions = useMemo(
    () =>
      new Set(
        tree.flatMap((repository) =>
          repository.extensions.filter((ext) => ext.enabled === false).map((ext) => ext.internalName)
        )
      ),
    [tree]
  );
  /** How many extensions a repository lists, when its list has been read. */
  const listedCount = (repository: OfficialRepository): number | null => {
    const plugins = listings?.get(repository.rawRepoUrl);
    return Array.isArray(plugins) ? plugins.length : null;
  };
  const installedCountOf = (repository: OfficialRepository): number =>
    nodeFor(repository.url, repository.rawRepoUrl)?.extensions.length ?? 0;

  /** In the list or not, with the one action that calls for; the same on cards, list and table. */
  const statusFor = (repository: OfficialRepository) => {
    if (isInstalled(repository, installed)) {
      const count = installedCountOf(repository);
      return (
        <span className="ext-card__state ext-card__state--in">
          <Check size={12} aria-hidden />
          {count > 0 ? `${count} installed` : 'In your list'}
        </span>
      );
    }
    const addJob = jobFor(`repo-add:${repository.rawRepoUrl}`);
    return addJob?.state === 'done' ? (
      <span className="ext-card__state ext-card__state--in">
        <Check size={12} aria-hidden /> Added
      </span>
    ) : (
      <Button
        size="compact"
        variant="ambient"
        icon={Plus}
        loading={working(addJob)}
        title="Keep this repository in your list without installing anything"
        onClick={() => onAdd(repository.rawRepoUrl, repository.name)}
      >
        Add
      </Button>
    );
  };

  const verifiedMark = (repository: OfficialRepository) =>
    repository.verified ? (
      <ShieldCheck size={13} className="facet-glyph facet-glyph--ok" aria-label="Verified" />
    ) : (
      <ShieldAlert size={13} className="facet-glyph facet-glyph--warn" aria-label="Not verified" />
    );

  const catalogueColumns = useMemo<DataColumn<OfficialRepository>[]>(
    () => [
      {
        id: 'name',
        label: 'Repository',
        locked: true,
        value: (repository) => repository.name,
        render: (repository) => (
          <span className="facet-cell" title={repository.verified ? 'Verified' : 'Not confirmed to return a plugin list'}>
            {verifiedMark(repository)}
            <span>{repository.name}</span>
            {repository.adult ? <Badge tone="warning">18+</Badge> : null}
          </span>
        ),
      },
      // State, Language and Category filter through Browse's own menus (they also narrow the
      // details panel and "Install all"), drawn as these columns' filters.
      {
        id: 'language',
        label: 'Language',
        filterControl: menus.language,
        value: (repository) => languageChoices(repository.language).join(', ') || repository.language,
        render: (repository) => <LanguageFlags labels={languageChoices(repository.language)} />,
      },
      {
        id: 'category',
        label: 'Category',
        filterControl: menus.category,
        value: (repository) => repository.category,
        render: (repository) => (
          <IconChips values={repository.category ? [repository.category] : []} icon={categoryIcon} max={1} />
        ),
      },
      {
        id: 'extensions',
        label: 'Extensions',
        first: 'desc',
        value: (repository) => listedCount(repository),
        render: (repository) => {
          const count = listedCount(repository);
          return count === null ? <span className="dt__muted">—</span> : count;
        },
      },
      {
        id: 'about',
        label: 'About',
        filter: 'text',
        value: (repository) => repository.description ?? '',
        defaultVisible: false,
        render: (repository) => <span className="dt__clip">{repository.description}</span>,
      },
      withVerdictUi<OfficialRepository>({
        id: 'source',
        label: 'Source',
        filter: 'select',
        value: (repository) => (repository.source === 'directory' ? 'Community directory' : 'Catalogue'),
        defaultVisible: false,
      }),
      withVerdictUi<OfficialRepository>({
        id: 'checked',
        label: 'Checked',
        filter: 'select',
        value: (repository) => (repository.verified ? 'Verified' : 'Unverified'),
        defaultVisible: false,
      }),
      {
        id: 'state',
        label: 'Status',
        locked: true,
        filterControl: menus.state,
        align: 'right',
        value: (repository) => (isInstalled(repository, installed) ? 'In your list' : 'Not added'),
        render: statusFor,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [installed, tree, jobFor, onAdd, listings, menus]
  );

  const plan = useMemo(
    () =>
      narrowed && onInstallMatching
        ? planCatalogInstall({
            repositories: visible.map((repository) => ({
              url: repository.rawRepoUrl,
              name: repository.name,
              matchedItself: namesRepository(repository),
              // A chosen content type narrows what "Install all" takes, as it narrows the list.
              plugins: (() => {
                const plugins = listings?.get(repository.rawRepoUrl) ?? null;
                return plugins && filters.tags.size > 0
                  ? plugins.filter((plugin) => matchesTags(plugin.tvTypes, filters.tags))
                  : plugins;
              })(),
              disabled:
                disabledRepoUrls.has(normalizeRepoUrl(repository.rawRepoUrl)) ||
                disabledRepoUrls.has(normalizeRepoUrl(repository.url)),
            })),
            query: filters.query,
            installed: installedNames,
            active: activeTargets ?? new Set(),
            adultAllowed,
            disabledExtensions,
            uninstalledExtensions,
            bulkExcludedExtensions,
            defaultOffAllowed,
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      narrowed,
      visible,
      listings,
      filters.query,
      filters.tags,
      installedNames,
      activeTargets,
      adultAllowed,
      disabledRepoUrls,
      disabledExtensions,
      uninstalledExtensions,
      bulkExcludedExtensions,
      defaultOffAllowed,
      onInstallMatching,
    ]
  );

  /** The repository whose details are open, catalogued or added by the viewer. */
  const opened = expandedUrl
    ? official.find((repository) => repository.rawRepoUrl === expandedUrl) ??
      (custom.includes(expandedUrl) ? { name: repositoryKey(expandedUrl), description: expandedUrl } : null)
    : null;

  /*
   * Master-detail, the way an extension marketplace works: opening a
   * repository shows its extensions in a panel beside the list instead of
   * inside it. The list reflows once when the panel opens and then holds
   * still — switching from one repository to the next moves nothing — where
   * an inline expansion pushed every card below it down by the height of a
   * forty-row list, so comparing three columns meant hunting for your place
   * after every click. The panel is sticky, so it stays in view however far
   * down the list the viewer has scrolled.
   */
  const cardFor = (repository: OfficialRepository) => {
    const here = isInstalled(repository, installed);
    const addJob = jobFor(`repo-add:${repository.rawRepoUrl}`);
    const installJob = jobFor(`repo:${repository.rawRepoUrl}`);
    const failedJob = [installJob, addJob].find((job) => job?.state === 'failed') ?? null;
    const installedDeep = deepMatchFor(repository, tree, filters.query);
    const listedMatches = ownTextMatches(repository) ? [] : listingMatches(repository);
    const deep =
      installedDeep || listedMatches.length > 0
        ? {
            providers: installedDeep?.providers ?? [],
            extensions: [...new Set([...(installedDeep?.extensions ?? []), ...listedMatches])],
          }
        : null;

    const repoJobs = jobsForRepository ? jobsForRepository(repository) : null;
    const isRepoWorking = working(installJob) || working(addJob);
    const activeJobCount = (repoJobs?.activeCount ?? 0) + (isRepoWorking ? 1 : 0);
    const currentRunningJob =
      repoJobs?.running[0] ??
      (installJob?.state === 'running'
        ? installJob
        : addJob?.state === 'running'
          ? addJob
          : null);

    const listed = listedCount(repository);
    const installedCount = installedCountOf(repository);
    const languages = languageChoices(repository.language);

    /*
     * A card is a summary: what the repository is, whether it is yours, and
     * how big it is. Everything else (links, shortcode, provenance, the
     * extensions themselves) is one click away in the panel, and the whole
     * card is that click.
     */
    return (
      <div className="ext-browse-card">
        <div className="ext-browse-card__head">
          {verifiedMark(repository)}
          <strong className="ext-browse-card__name" title={repository.name}>{repository.name}</strong>
          {repository.adult ? <Badge tone="warning">18+</Badge> : null}
          <span className="ext-browse-card__spacer" />
          {here ? statusFor(repository) : null}
        </div>
        {repository.description ? <p className="ext-card__description">{repository.description}</p> : null}
        {/*
          Why this row is in the results when its own text does not say so.
          Without it, searching a provider name and getting a repository
          that never mentions it reads as a broken filter.
        */}
        {deep ? (
          <p className="ext-card__matched">
            <Search size={11} aria-hidden /> matches{' '}
            {[
              deep.providers.length
                ? `${deep.providers.length} provider${deep.providers.length === 1 ? '' : 's'}: ${deep.providers.slice(0, 3).join(', ')}`
                : '',
              deep.extensions.length
                ? `${deep.extensions.length} extension${deep.extensions.length === 1 ? '' : 's'}: ${deep.extensions.slice(0, 3).join(', ')}`
                : '',
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        ) : null}
        {activeJobCount > 0 ? (
          <div className="ext-card__job-status">
            <span className="ext-card__job-info">
              <Loader2 size={12} className="spin" aria-hidden />
              {currentRunningJob
                ? `Installing ${currentRunningJob.label}${repoJobs && repoJobs.queued.length > 0 ? ` · ${repoJobs.queued.length} waiting` : ''}`
                : `${repoJobs?.queued.length ?? 1} waiting`}
            </span>
            {currentRunningJob?.percent !== undefined ? (
              <ProgressBar step="" percent={currentRunningJob.percent} />
            ) : null}
          </div>
        ) : repoJobs && repoJobs.failed.length > 0 ? (
          <div className="ext-card__job-error">
            <AlertTriangle size={12} aria-hidden />
            {repoJobs.failed.length} install{repoJobs.failed.length === 1 ? '' : 's'} failed
          </div>
        ) : failedJob?.message ? (
          <div className="ext-card__job-error">
            <AlertTriangle size={12} aria-hidden /> {failedJob.message}
          </div>
        ) : null}
        <div className="ext-browse-card__foot">
          {languages.length > 0 ? <LanguageFlags labels={languages} max={3} /> : null}
          {repository.category ? (
            <span className="facet-cell">
              {categoryIcon(repository.category)}
              <span>{repository.category}</span>
            </span>
          ) : null}
          <span className="ext-browse-card__spacer" />
          <span className="ext-browse-card__counts">
            {listed !== null ? `${listed} extension${listed === 1 ? '' : 's'}` : null}
            {listed !== null && here ? ' · ' : null}
            {here ? `${installedCount} installed` : null}
          </span>
          {here ? null : statusFor(repository)}
        </div>
      </div>
    );
  };

  const total = showingAdded ? allCustom.length : offered.length;
  const shownCount = showingAdded ? custom.length : visible.length;
  const tableSearch = { ...search, label: 'Search repositories, extensions and providers' };

  /*
   * The same frame as Installed: a bar with the section switch and a count,
   * then one table whose own bar holds the one search field, the Filters
   * button (Browse's menus open in its Filters row, directly under it) and the
   * Cards / List / Table switch. Details open in the drawer.
   */
  return (
    <div className="ext-browse">
      <div className="ext-installed-bar">
        {allCustom.length > 0 ? (
          <span className="ext-view-switch" role="group" aria-label="Which repositories">
            <button
              type="button"
              aria-pressed={!showingAdded}
              onClick={() => setSection('catalogue')}
              title="Repositories the app knows about"
            >
              Catalogue
            </button>
            <button
              type="button"
              aria-pressed={showingAdded}
              onClick={() => setSection('added')}
              title="Repositories you added by their address"
            >
              Added by you
            </button>
          </span>
        ) : null}
        <span className="ext-installed-bar__count">
          {shownCount === total ? total : `${shownCount} of ${total}`}{' '}
          {showingAdded ? 'added by you' : 'in the catalogue'}
        </span>
        <span className="ext-installed-bar__spacer" />
      </div>

      {!showingAdded && plan && onInstallMatching ? (
        <CatalogInstallBar
          plan={plan}
          jobFor={jobFor}
          onInstall={onInstallMatching}
          onRetry={(ids) => onRetryJobs?.(ids)}
        />
      ) : null}

      <div className="ext-browse__table">
        {showingAdded ? (
          <DataTable
            key="added"
            name="browse-added"
            noun="repositories"
            view={view}
            onViewChange={setView}
            rows={custom}
            total={allCustom.length}
            search={tableSearch}
            filterControls={filterControls}
            filterCount={filterCount}
            onClearFilters={onClearFilters}
            rowKey={(url) => url}
            selectable
            defaultSort={{ by: 'name', order: 'asc' }}
            activeKey={expandedUrl}
            emptyMessage="You have not added a repository by its address."
            onRowClick={(url) => (expandedUrl === url ? onCollapse() : onBrowse({ name: repositoryKey(url), url }))}
            columns={[
              { id: 'name', label: 'Repository', locked: true, value: (url: string) => repositoryKey(url) },
              {
                id: 'address',
                label: 'Address',
                value: (url: string) => url,
                render: (url: string) => <span className="dt__clip">{url}</span>,
              },
              {
                id: 'remove',
                label: '',
                sortable: false,
                filter: false,
                locked: true,
                align: 'right',
                value: () => null,
                render: (url: string) => (
                  <Button
                    size="compact"
                    variant="ambient"
                    iconOnly
                    icon={Trash2}
                    aria-label={`Remove ${repositoryKey(url)}`}
                    title="Remove from your list (installed extensions stay until you uninstall them)"
                    onClick={() => onRemove(url)}
                  />
                ),
              },
            ]}
            bulkActions={(picked, clear) => (
              <Button
                size="compact"
                variant="destructive"
                icon={Trash2}
                onClick={() => {
                  picked.forEach((url) => onRemove(url));
                  clear();
                }}
              >
                Remove {picked.length}
              </Button>
            )}
          />
        ) : (
          <DataTable
            key="catalogue"
            name="browse-catalogue"
            noun="repositories"
            view={view}
            onViewChange={setView}
            rows={visible}
            total={offered.length}
            search={tableSearch}
            filterControls={menus.content}
            filterCount={filterCount}
            onClearFilters={onClearFilters}
            rowKey={(repository) => repository.rawRepoUrl}
            columns={catalogueColumns}
            selectable
            defaultSort={{ by: 'name', order: 'asc' }}
            activeKey={expandedUrl}
            emptyMessage="The catalogue is empty."
            renderCard={cardFor}
            onRowClick={(repository) =>
              expandedUrl === repository.rawRepoUrl
                ? onCollapse()
                : onBrowse({ name: repository.name, url: repository.rawRepoUrl })
            }
            bulkActions={(picked, clear) => {
              const toAdd = picked.filter((repository) => !isInstalled(repository, installed));
              return (
                <>
                  {toAdd.length > 0 ? (
                    <Button
                      size="compact"
                      variant="prominent"
                      icon={Plus}
                      onClick={() => {
                        toAdd.forEach((repository) => onAdd(repository.rawRepoUrl, repository.name));
                        clear();
                      }}
                    >
                      Add {toAdd.length}
                    </Button>
                  ) : null}
                  <Button
                    size="compact"
                    icon={Download}
                    title="Downloads every extension in these repositories"
                    onClick={() => {
                      picked.forEach((repository) => onInstallAll(repository.rawRepoUrl, repository.name));
                      clear();
                    }}
                  >
                    Install everything in {picked.length}
                  </Button>
                </>
              );
            }}
          />
        )}
      </div>
    {opened ? (() => {
      const catalogued = official.find((repository) => repository.rawRepoUrl === expandedUrl);
      const inList = catalogued ? isInstalled(catalogued, installed) : true;
      const node = nodeFor(catalogued?.url ?? expandedUrl ?? '', expandedUrl ?? undefined);
      const installedCount = node?.extensions.length ?? 0;
      const addJob = jobFor(`repo-add:${expandedUrl}`);
      const installJob = jobFor(`repo:${expandedUrl}`);
      const facts: Array<[string, React.ReactNode]> = catalogued
        ? [
            // What it is, its languages and category are at the top of the panel already.
            ...(catalogued.shortcode ? [['Shortcode', catalogued.shortcode] as [string, React.ReactNode]] : []),
            ['Checked', catalogued.verified ? 'Returns a plugin list' : 'Not confirmed to return a plugin list'],
            ['Project', <ExternalLink key="p" url={catalogued.url} />],
            ...(catalogued.communityUrl
              ? [['Community', <ExternalLink key="c" url={catalogued.communityUrl} />] as [string, React.ReactNode]]
              : []),
            ...(catalogued.bundled ? [['Installed at first run', 'Yes'] as [string, React.ReactNode]] : []),
            ['Index', <code key="i">{catalogued.rawRepoUrl}</code>],
          ]
        : [['Index', <code key="i">{expandedUrl}</code>], ['Origin', 'Added by you by its address']];
      return (
        <>
          {/*
           * Backdrop overlay with opacity over the catalogue: dims the background,
           * intercepts clicks so underlying links/cards are not triggered,
           * and closes the drawer when clicked.
           */}
          <div
            className="ext-drawer-backdrop"
            onClick={onCollapse}
            role="presentation"
            aria-hidden="true"
          />
          <aside
            id="ext-browse-details"
            className="ext-drawer"
            role="dialog"
            aria-modal="true"
            aria-label={`${opened.name} details`}
          >
          {/*
           * Hierarchy: who it is (name, marks, one line of what it is), then
           * where you stand with it (a count, a bar, the one action that state
           * calls for), then what it holds. Search sits with the list it
           * searches, always visible on a long list rather than behind an icon.
           */}
          <header className="ext-drawer__head">
            <div className="ext-drawer__title">
              {catalogued ? verifiedMark(catalogued) : null}
              <strong>{opened.name}</strong>
              {catalogued?.adult ? <Badge tone="warning">18+</Badge> : null}
              {!catalogued ? <Badge tone="neutral">added by you</Badge> : null}
            </div>
            <Button size="compact" variant="ambient" iconOnly icon={X} aria-label="Close details" onClick={onCollapse} />
          </header>
          {catalogued ? (
            <div className="ext-drawer__intro">
              {catalogued.description ? <p className="ext-drawer__description">{catalogued.description}</p> : null}
              <div className="ext-drawer__meta">
                {languageChoices(catalogued.language).length > 0 ? (
                  <LanguageFlags labels={languageChoices(catalogued.language)} max={6} />
                ) : null}
                {catalogued.category ? (
                  <span className="facet-cell">
                    {categoryIcon(catalogued.category)}
                    <span>{catalogued.category}</span>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* State first, with the one action that state calls for. */}
          <div className="ext-drawer__status">
            {!inList && addJob?.state !== 'done' ? (
              <>
                <span className="ext-drawer__state">Not in your list</span>
                <Button size="compact" loading={working(installJob)} onClick={() => onInstallAll(expandedUrl ?? '', opened.name)}>
                  Install all
                </Button>
                <Button size="compact" variant="prominent" icon={Plus} loading={working(addJob)} onClick={() => onAdd(expandedUrl ?? '', opened.name)}>
                  Add
                </Button>
              </>
            ) : available && available.missing > 0 ? (
              <>
                <span className="ext-drawer__state">
                  <span>
                    {available.total - available.missing} of {available.total} installed
                  </span>
                  <span className="ext-drawer__meter" aria-hidden>
                    <span style={{ width: `${((available.total - available.missing) / Math.max(1, available.total)) * 100}%` }} />
                  </span>
                </span>
                <Button size="compact" variant="prominent" icon={Download} loading={working(installJob)} onClick={() => onInstallAll(expandedUrl ?? '', opened.name)}>
                  {installedCount > 0 ? `Install ${available.missing} more` : 'Install all'}
                </Button>
              </>
            ) : available ? (
              <span className="ext-drawer__state ext-drawer__ok">
                <Check size={13} aria-hidden /> All {available.total} extensions installed
              </span>
            ) : (
              <span className="ext-drawer__state">{installedCount > 0 ? `${installedCount} installed` : 'In your list'}</span>
            )}
          </div>

          {(available?.total ?? 0) > 6 ? (
            <div className="ext-drawer__search">
              <SearchInput
                variant="compact"
                label="Search this repository"
                placeholder="Search extensions and providers"
                value={drawerQuery}
                onChange={setDrawerQuery}
              />
            </div>
          ) : null}

          <div className="ext-drawer__body">
            {renderExpanded(drawerQuery)}

            <section className="ext-drawer__about">
              <button type="button" className="ext-section-toggle" aria-expanded={aboutOpen} onClick={() => setAboutOpen((o) => !o)}>
                {aboutOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
                Links and details
              </button>
              {aboutOpen ? (
                <dl className="ext-drawer__facts">
                  {facts.map(([label, value]) => (
                    <React.Fragment key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </React.Fragment>
                  ))}
                </dl>
              ) : null}
            </section>
          </div>

          {inList ? (
            <footer className="ext-drawer__foot">
              <Button
                size="compact"
                variant="destructive"
                icon={Trash2}
                disabled={busy === `remove:${expandedUrl}`}
                title={installedCount > 0 ? 'Remove the repository and uninstall what it installed' : 'Remove from your list'}
                onClick={() => onRemove(expandedUrl ?? '')}
              >
                Remove repository
              </Button>
            </footer>
          ) : null}
        </aside>
      </>
    );
    })() : null}
    </div>
  );
};
