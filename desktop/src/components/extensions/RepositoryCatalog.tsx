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
import { AlertTriangle, Check, Download, ChevronDown, ChevronRight, ChevronUp, Loader2, Plus, Search, Trash2, X } from 'lucide-react';
import { Badge, ExternalLink, ProgressBar } from './primitives';
import { matchesQuery, type FilterState } from './useExtensionFilters';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin';
import { planCatalogInstall, pluginMatches, type CatalogInstallPlan } from './catalogInstall';
import { CatalogInstallBar } from './CatalogInstallBar';
import type { OfficialRepository } from './useExtensionCatalog';
import type { ExtensionJob, RepositoryJobsSummary } from './useExtensionJobs';
import { Button, DataTable, SearchInput, type DataColumn } from '../ui';
import { profileStorage } from '../../utils/profileStorage';

type BrowseView = 'cards' | 'list' | 'table';
const VIEW_KEY = 'cs3.browse.view';
const readView = (): BrowseView => {
  try {
    const saved = profileStorage.getItem(VIEW_KEY);
    return saved === 'list' || saved === 'table' ? saved : 'cards';
  } catch {
    return 'cards';
  }
};

interface RepositoryCatalogProps {
  official: OfficialRepository[];
  installed: string[];
  adultAllowed: boolean;
  filters: FilterState;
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
  onInstallMatching,
  onRetryJobs,
}) => {
  const [catalogueOpen, setCatalogueOpen] = useState(true);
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
  const [drawerSearch, setDrawerSearch] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);

  // A new repository starts the drawer fresh: no stale search, facts folded.
  useEffect(() => {
    setDrawerQuery('');
    setDrawerSearch(false);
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
  const [customOpen, setCustomOpen] = useState(true);

  /**
   * Repositories the viewer added by address that no catalogue entry knows.
   * They are theirs, not the app's: listed first, labelled as added by them,
   * and never touched by a catalogue or bootstrap update.
   */
  const custom = useMemo(
    () =>
      installed.filter(
        (url) =>
          !official.some(
            (repository) =>
              isInstalled(repository, [url]) ||
              repositoryKey(repository.url).toLowerCase() === repositoryKey(url).toLowerCase() ||
              repositoryKey(repository.rawRepoUrl).toLowerCase() === repositoryKey(url).toLowerCase()
          ) &&
          matchesQuery(filters.query, url) &&
          filters.status !== 'available'
      ),
    [installed, official, filters.query, filters.status]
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
        if (filters.languages.size > 0 && !filters.languages.has(repository.language.toLowerCase())) {
          return false;
        }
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
  const narrowed = filters.query !== '' || filters.categories.size > 0 || filters.languages.size > 0;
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
  const catalogueColumns = useMemo<DataColumn<OfficialRepository>[]>(
    () => [
      {
        id: 'name',
        label: 'Repository',
        locked: true,
        value: (repository) => repository.name,
        render: (repository) => (
          <>
            {repository.name}
            {repository.verified ? null : <Badge tone="warning">unverified</Badge>}
          </>
        ),
      },
      {
        id: 'state',
        label: 'State',
        filter: 'select',
        value: (repository) => (isInstalled(repository, installed) ? 'In your list' : 'Not added'),
        render: (repository) =>
          isInstalled(repository, installed) ? (
            <span className="ext-card__state">
              <Check size={12} />
              {(() => {
                const count = nodeFor(repository.url, repository.rawRepoUrl)?.extensions.length ?? 0;
                return count > 0 ? `${count} installed` : 'In your list';
              })()}
            </span>
          ) : (
            <span className="dt__muted">Not added</span>
          ),
      },
      { id: 'language', label: 'Language', filter: 'select', value: (repository) => repository.language },
      { id: 'category', label: 'Category', filter: 'select', value: (repository) => repository.category },
      {
        id: 'about',
        label: 'About',
        value: (repository) => repository.description ?? '',
        defaultVisible: false,
        render: (repository) => <span className="dt__clip">{repository.description}</span>,
      },
      {
        id: 'source',
        label: 'Source',
        filter: 'select',
        value: (repository) => (repository.source === 'directory' ? 'Community directory' : 'Catalogue'),
        defaultVisible: false,
      },
      {
        id: 'checked',
        label: 'Checked',
        filter: 'select',
        value: (repository) => (repository.verified ? 'Verified' : 'Unverified'),
        defaultVisible: false,
      },
      {
        id: 'firstrun',
        label: 'First run',
        filter: 'select',
        value: (repository) => (repository.bundled ? 'Yes' : 'No'),
        defaultVisible: false,
      },
      {
        id: 'add',
        label: '',
        sortable: false,
        locked: true,
        align: 'right',
        value: () => null,
        render: (repository) => {
          if (isInstalled(repository, installed)) return null;
          const addJob = jobFor(`repo-add:${repository.rawRepoUrl}`);
          return addJob?.state === 'done' ? (
            <span className="ext-card__state">
              <Check size={12} /> Added
            </span>
          ) : (
            <Button
              size="compact"
              variant="ambient"
              icon={Plus}
              loading={working(addJob)}
              onClick={() => onAdd(repository.rawRepoUrl, repository.name)}
            >
              Add
            </Button>
          );
        },
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [installed, tree, jobFor, onAdd]
  );

  const plan = useMemo(
    () =>
      narrowed && onInstallMatching
        ? planCatalogInstall({
            repositories: visible.map((repository) => ({
              url: repository.rawRepoUrl,
              name: repository.name,
              matchedItself: namesRepository(repository),
              plugins: listings?.get(repository.rawRepoUrl) ?? null,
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
          })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      narrowed,
      visible,
      listings,
      filters.query,
      installedNames,
      activeTargets,
      adultAllowed,
      disabledRepoUrls,
      disabledExtensions,
      uninstalledExtensions,
      bulkExcludedExtensions,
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
  return (
    <div className="ext-browse">
    <div className="ext-panel ext-browse__list">
      <div className="ext-browse__views">
        <span className="ext-view-switch" role="group" aria-label="Catalogue view">
          {(['cards', 'list', 'table'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              onClick={() => setView(option)}
              title={
                option === 'cards'
                  ? 'Cards: a description for each repository'
                  : option === 'list'
                    ? 'List: one line per repository'
                    : 'Table: sortable columns, filters and bulk selection'
              }
            >
              {option === 'cards' ? 'Cards' : option === 'list' ? 'List' : 'Table'}
            </button>
          ))}
        </span>
      </div>
      <button
        type="button"
        className="ext-section-toggle"
        aria-expanded={catalogueOpen}
        onClick={() => setCatalogueOpen((open) => !open)}
      >
        {catalogueOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        Catalogue <span>{visible.length === official.length ? official.length : `${visible.length} of ${official.length}`}</span>
      </button>

      {catalogueOpen && plan && onInstallMatching ? (
        <CatalogInstallBar
          plan={plan}
          jobFor={jobFor}
          onInstall={onInstallMatching}
          onRetry={(ids) => onRetryJobs?.(ids)}
        />
      ) : null}

      {catalogueOpen && view === 'list' ? (
        <ul className="ext-browse-list">
          {visible.map((repository) => {
            const here = isInstalled(repository, installed);
            const addJob = jobFor(`repo-add:${repository.rawRepoUrl}`);
            const open = expandedUrl === repository.rawRepoUrl;
            const count = nodeFor(repository.url, repository.rawRepoUrl)?.extensions.length ?? 0;
            return (
              <li key={repository.id} className={`ext-browse-list__row${open ? ' ext-browse-list__row--open' : ''}`}>
                <button
                  type="button"
                  className="ext-browse-list__main"
                  onClick={() => (open ? onCollapse() : onBrowse({ name: repository.name, url: repository.rawRepoUrl }))}
                >
                  <span className="ext-browse-list__name">
                    {repository.name}
                    {repository.verified ? null : <Badge tone="warning">unverified</Badge>}
                  </span>
                  <span className="ext-browse-list__meta">
                    {[repository.language, repository.category].filter(Boolean).join(' · ')}
                  </span>
                </button>
                {here ? (
                  <span className="ext-card__state">
                    <Check size={12} /> {count > 0 ? `${count} installed` : 'In your list'}
                  </span>
                ) : addJob?.state === 'done' ? (
                  <span className="ext-card__state">
                    <Check size={12} /> Added
                  </span>
                ) : (
                  <Button size="compact" variant="ambient" icon={Plus} loading={working(addJob)} onClick={() => onAdd(repository.rawRepoUrl, repository.name)}>
                    Add
                  </Button>
                )}
                <Button
                  size="compact"
                  variant="ambient"
                  iconOnly
                  icon={ChevronRight}
                  aria-label={`Details for ${repository.name}`}
                  aria-expanded={open}
                  onClick={() => (open ? onCollapse() : onBrowse({ name: repository.name, url: repository.rawRepoUrl }))}
                />
              </li>
            );
          })}
        </ul>
      ) : null}

      {catalogueOpen && view === 'table' ? (
        <div className="ext-browse-table">
          <DataTable
            name="browse-catalogue"
            noun="repositories"
            rows={visible}
            rowKey={(repository) => repository.rawRepoUrl}
            columns={catalogueColumns}
            selectable
            defaultSort={{ by: 'name', order: 'asc' }}
            activeKey={expandedUrl}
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
        </div>
      ) : null}

      {catalogueOpen && view === 'cards' && (
      <ul className="ext-cards">
        {visible.map((repository) => {
          const here = isInstalled(repository, installed);
          const addJob = jobFor(`repo-add:${repository.rawRepoUrl}`);
          const installJob = jobFor(`repo:${repository.rawRepoUrl}`);
          const failedJob = [installJob, addJob].find((job) => job?.state === 'failed') ?? null;
          const open = expandedUrl === repository.rawRepoUrl;
          const installedDeep = deepMatchFor(repository, tree, filters.query);
          const listed = ownTextMatches(repository) ? [] : listingMatches(repository);
          const deep =
            installedDeep || listed.length > 0
              ? {
                  providers: installedDeep?.providers ?? [],
                  extensions: [...new Set([...(installedDeep?.extensions ?? []), ...listed])],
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

          return (
            <React.Fragment key={repository.id}>
            <li
              className={`ext-card ext-card--selectable${open ? ' ext-card--open' : ''}`}
              onClick={(event) => {
                // The card is the target; its own buttons and links keep theirs.
                if ((event.target as HTMLElement).closest('button, a, input')) return;
                if (!open) onBrowse({ name: repository.name, url: repository.rawRepoUrl });
              }}
            >
              <div className="ext-row__title">
                {repository.name}
                {activeJobCount > 0 ? (
                  <Badge tone="accent" title={`${activeJobCount} installation tasks active`}>
                    <Loader2 size={11} className="spin" />
                    {currentRunningJob ? `Installing (${activeJobCount})` : `Queued (${activeJobCount})`}
                  </Badge>
                ) : null}
                {/* Title row carries state only; what the repository is lives in the line below. */}
                {repository.verified ? null : (
                  <Badge tone="warning" title="Not confirmed to return a plugin list">
                    unverified
                  </Badge>
                )}
                {here ? <Badge tone="accent">installed</Badge> : null}
              </div>
              <p className="ext-card__description">{repository.description}</p>
              {activeJobCount > 0 ? (
                <div className="ext-card__job-status">
                  <div className="ext-card__job-info">
                    <Loader2 size={13} className="spin" />
                    <span>
                      {currentRunningJob
                        ? `Installing ${currentRunningJob.label}${currentRunningJob.percent ? ` (${Math.round(currentRunningJob.percent)}%)` : ''}${repoJobs && repoJobs.queued.length > 0 ? ` · ${repoJobs.queued.length} queued` : ''}`
                        : `${repoJobs?.queued.length ?? 1} task(s) waiting in queue`}
                    </span>
                  </div>
                  {currentRunningJob?.percent !== undefined ? (
                    <ProgressBar
                      step={currentRunningJob.step ?? 'Installing…'}
                      percent={currentRunningJob.percent}
                    />
                  ) : null}
                </div>
              ) : repoJobs && repoJobs.failed.length > 0 ? (
                <div className="ext-card__job-error">
                  <AlertTriangle size={12} />
                  <span>
                    {repoJobs.failed.length} extension install{repoJobs.failed.length === 1 ? '' : 's'} failed
                  </span>
                </div>
              ) : null}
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
              {/* One quiet line. Links, shortcodes and provenance live in the drawer. */}
              <div className="ext-row__subtitle">
                {[repository.language, repository.category].filter(Boolean).join(' · ')}
              </div>
              <div className="ext-card__actions">
                {here ? (
                  <span className="ext-card__state">
                    <Check size={12} />
                    {(() => {
                      const count = nodeFor(repository.url, repository.rawRepoUrl)?.extensions.length ?? 0;
                      return count > 0 ? `${count} installed` : 'In your list';
                    })()}
                  </span>
                ) : addJob?.state === 'done' ? (
                  <span className="ext-card__state">
                    <Check size={12} /> Added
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
                )}
                {failedJob?.message ? <span className="ext-item__error">{failedJob.message}</span> : null}
                <Button
                  size="compact"
                  variant="ambient"
                  iconOnly
                  icon={ChevronRight}
                  className="ext-card__open"
                  aria-label={`Details for ${repository.name}`}
                  aria-expanded={open}
                  aria-controls="ext-browse-details"
                  onClick={() =>
                    open ? onCollapse() : onBrowse({ name: repository.name, url: repository.rawRepoUrl })
                  }
                />
              </div>
            </li>

            </React.Fragment>
          );
        })}
      </ul>
      )}

      {catalogueOpen && visible.length === 0 && view !== 'table' ? (
        <p className="ext-empty">No repositories match those filters.</p>
      ) : null}

      {custom.length > 0 && (
        <section className="ext-custom-repos" aria-label="Repositories you added">
          <button
            type="button"
            className="ext-section-toggle"
            aria-expanded={customOpen}
            onClick={() => setCustomOpen((open) => !open)}
          >
            {customOpen ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            Added by you <span>{custom.length}</span>
          </button>
          {customOpen && view === 'table' ? (
            <div className="ext-browse-table ext-browse-table--short">
              <DataTable
                name="browse-added"
                noun="repositories"
                rows={custom}
                rowKey={(url) => url}
                selectable
                defaultSort={{ by: 'name', order: 'asc' }}
                activeKey={expandedUrl}
                onRowClick={(url) =>
                  expandedUrl === url ? onCollapse() : onBrowse({ name: repositoryKey(url), url })
                }
                columns={[
                  { id: 'name', label: 'Repository', locked: true, value: (url: string) => repositoryKey(url) },
                  { id: 'address', label: 'Address', value: (url: string) => url, render: (url: string) => <span className="dt__clip">{url}</span> },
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
            </div>
          ) : null}
          {customOpen && view !== 'table' && (
            <ul className="ext-custom-list">
              {custom.map((url) => {
                const open = expandedUrl === url;
                return (
                  <React.Fragment key={url}>
                    <li className="ext-custom-list__row">
                      <span className="ext-custom-list__name" title={url}>
                        {repositoryKey(url)}
                      </span>
                      <Button
                        size="compact"
                        variant="ambient"
                        icon={ChevronRight}
                        aria-expanded={open}
                        aria-controls="ext-browse-details"
                        onClick={() => (open ? onCollapse() : onBrowse({ name: repositoryKey(url), url }))}
                      >
                        {open ? 'Showing' : 'Details'}
                      </Button>
                      <Button
                        size="compact"
                        variant="ambient"
                        iconOnly
                        icon={Trash2}
                        aria-label={`Remove ${repositoryKey(url)}`}
                        title="Remove from your list (installed extensions stay until you uninstall them)"
                        onClick={() => onRemove(url)}
                      />
                    </li>
                  </React.Fragment>
                );
              })}
            </ul>
          )}
        </section>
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
            ['About', catalogued.description],
            ['Category', catalogued.category],
            ['Language', catalogued.language],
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
          <header className="ext-drawer__head">
            <div className="ext-drawer__title">
              <strong>{opened.name}</strong>
              <span className="ext-drawer__badges">
                {catalogued?.verified ? <Badge tone="success">verified</Badge> : null}
                {catalogued?.adult ? <Badge tone="warning">18+</Badge> : null}
                {!catalogued ? <Badge tone="neutral">added by you</Badge> : null}
              </span>
            </div>
            {(available?.total ?? 0) > 6 ? (
              <Button
                size="compact"
                variant="ambient"
                iconOnly
                icon={Search}
                aria-label="Search this repository"
                aria-pressed={drawerSearch}
                onClick={() => {
                  setDrawerSearch((on) => !on);
                  setDrawerQuery('');
                }}
              />
            ) : null}
            <Button size="compact" variant="ambient" iconOnly icon={X} aria-label="Close details" onClick={onCollapse} />
          </header>

          {/* State first, with the one action that state calls for. */}
          <div className="ext-drawer__status">
            {!inList && addJob?.state !== 'done' ? (
              <>
                <span>Not in your list</span>
                <Button size="compact" variant="prominent" icon={Plus} loading={working(addJob)} onClick={() => onAdd(expandedUrl ?? '', opened.name)}>
                  Add
                </Button>
                <Button size="compact" loading={working(installJob)} onClick={() => onInstallAll(expandedUrl ?? '', opened.name)}>
                  Install all
                </Button>
              </>
            ) : available && available.missing > 0 ? (
              <>
                <span>
                  {installedCount > 0 ? `${available.total - available.missing} of ${available.total} installed` : `${available.total} extensions, none installed`}
                </span>
                <Button size="compact" variant="prominent" loading={working(installJob)} onClick={() => onInstallAll(expandedUrl ?? '', opened.name)}>
                  {installedCount > 0 ? `Install ${available.missing} more` : 'Install all'}
                </Button>
              </>
            ) : available ? (
              <span className="ext-drawer__ok">
                <Check size={13} /> All {available.total} extensions installed
              </span>
            ) : (
              <span>{installedCount > 0 ? `${installedCount} installed` : 'In your list'}</span>
            )}
          </div>

          {drawerSearch ? (
            <div className="ext-drawer__search">
              <SearchInput
                variant="compact"
                autoFocus
                label="Search this repository"
                placeholder="Extensions and providers"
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
                About this repository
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
