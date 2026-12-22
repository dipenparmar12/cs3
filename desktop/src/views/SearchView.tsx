import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTitleInteractions } from '../components/useTitleInteractions';
import { Chip } from '../components/ui';
import { EmptyState } from '../components/EmptyState';
import { PROVIDER_BATCH_OPTIONS, type EntitySuggestion, type TitleSearchExpansion, type SearchHistoryEntry, type SearchResponse } from '../types/api';
import { TYPE_TABS, allCount, ownTabRowsBelongInAll, matchesTab, tabsFor } from '../utils/contentTypes';
import {
  ResultContextMenuProvider,
  useOpenResultMenu,
  type ResultMenuActions,
} from '../components/search/ResultContextMenu';
import { useFlash } from '../utils/useFlash';
import { groupResults, isBareGroup, isFoldedGroup, isRelevant, onlyCatalogueRow, type ResultGroup, type ResultGroupId } from '../utils/resultGroups';
import type { SearchSnapshot, SearchSourceOutcome } from '../../electron/searchSession';
import { AlertTriangle, Bookmark, BookmarkCheck, CheckCircle2, ChevronDown, ChevronRight, Eye, EyeOff, Filter, Loader2, MoreHorizontal, RotateCcw, RotateCw, Search, SearchX, Server, Target, Trash2, Wrench, X } from 'lucide-react';
import { PosterCard } from '../components/PosterCard';
import { Poster } from '../components/Poster';
import { partitionDeadRows } from '../utils/deadRows';
import { cardKeyOf, calculateVirtualWindow, gridColumns, rowPitch } from './searchVirtualGrid';
import { resultSources } from '../utils/resultSources';
import { FacetMenu, type FacetOption } from '../components/FacetMenu';
import { CopyErrorButton } from '../components/CopyErrorButton';
import { FixProvidersModal } from '../components/FixProvidersModal';
import { useTitleEnrichment } from '../components/useTitleEnrichment';
import { useReveal } from '../utils/ExperienceModeContext';
import { plainMessage } from '../utils/experienceMode';
import {
  clearHiddenSearchProviders,
  hideSearchProvider,
  unhideSearchProvider,
  type SearchUiState,
} from './searchUiState';
import { Button, Menu } from '../components/ui';
import { InfoHint } from '../components/settings/InfoHint';
import { filterAdultItems, isSensitiveTitle } from '../utils/adultContent';
import { useAdultMode } from '../utils/useAdultMode';
import { useCreditsForQuery } from '../components/search/useCreditsForQuery';
import { matchReasons, reasonFor, workAsItem } from '../utils/matchReasons';
import { HomeRow } from '../components/home/HomeRow';
import { SearchWithMenu } from '../components/search/SearchWithMenu';
import { useSessionPick } from '../components/search/useSessionPick';
import { ranOnPick } from '../components/search/sessionSources';
import type { Filmography } from '../types/filmography';

/** The credited work of the person or company the query names; cards say which credit put them here. */
const CreditsContext = React.createContext<Filmography | null>(null);

interface SearchViewProps {
  query: string;
  /** The live search, or null before the first one has been started. */
  search: SearchSnapshot | null;
  onSelectMedia: (item: SearchResponse) => void;
  /** Quick-play from the card, bypassing the detail page. */
  onPlayDirectly?: (item: SearchResponse) => void;
  /** Abandons the running search, keeping what it has already found. */
  onCancel?: () => void;
  onExtend?: (count: TitleSearchExpansion) => void;
  /** Surfaced when the search itself failed, so the user sees a cause not an empty grid. */
  error?: string | null;
  /**
   * Filters and disclosure state, held by the parent.
   *
   * Opening a title unmounts this view — the detail page replaces it inside the
   * same scroll container — so anything kept in local state is gone by the time
   * the viewer presses Back. Which filter they had picked and which groups they
   * had opened are decisions, and asking someone to make them again because
   * they looked at a poster is the kind of thing that makes an app tiring.
   */
  ui: SearchUiState;
  onUiChange: React.Dispatch<React.SetStateAction<SearchUiState>>;
  /**
   * Re-run this query against every source, dropping the scope.
   *
   * Offered only when a scoped search found nothing, which is exactly when the
   * sentence above has just said the chosen providers had none of it. Without
   * this the empty screen names a cause and offers no way to act on it.
   */
  onSearchAllSources?: () => void;
  /**
   * Runs the current query on these providers and keeps them for searches
   * until the app restarts; null goes back to the saved sources. Never changes
   * the saved scope. See `sessionSources.ts`.
   */
  onSearchWith?: (providers: string[] | null) => void;
  /**
   * Re-runs the current query unchanged.
   *
   * Used after sources are switched back on: the scope report travels inside a
   * search snapshot, so until the query runs again the warning still names
   * providers that now work — which reads as the fix having failed.
   */
  onRetry?: () => void;
  /**
   * Set when the results on screen are a saved copy rather than a live search.
   *
   * The screen then says so, with the date, and offers to search again —
   * saved results that looked live would be exactly the stale list that
   * search history deliberately never keeps.
   */
  savedView?: { id: string; savedAt: number } | null;
  /** Keeps these results to reopen from the Library or the search box. */
  onSaveResults?: () => Promise<boolean>;
  /** Clears active search results and returns view to clean state. */
  onClearResults?: () => void;
  /** Runs a query; the idle screen's recent searches use it. */
  onSearch?: (query: string) => void;
  /** Opens a person's or company's whole filmography (the "With <name>" row's Show all). */
  onOpenEntity?: (entity: EntitySuggestion) => void;
}

/** "3 Sep 2026, 14:05" — a date a person reads, not a relative age that drifts. */
function savedDate(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Save, then Saved — at any point, not only once the slowest source answers.
 *
 * With hundreds of providers a search can run for a minute while the rows the
 * viewer wanted arrived in the first five seconds; making them wait for the
 * last scraper before they could keep the list was waiting for nothing. A
 * save while results are still arriving keeps what is there, and the button
 * offers to update the saved copy once more have come in. Saving the same
 * query again updates the stored copy rather than adding a second one.
 */
const SaveResultsButton: React.FC<{
  searchId: string;
  count: number;
  onSave: () => Promise<boolean>;
}> = ({ searchId, count, onSave }) => {
  const [state, setState] = useState<{ id: string; phase: 'saving' | 'saved'; count: number } | null>(null);
  const mine = state?.id === searchId ? state : null;
  const stale = mine?.phase === 'saved' && count > mine.count;
  const saved = mine?.phase === 'saved' && !stale;
  return (
    <Button
      size="compact"
      variant="ambient"
      icon={saved ? BookmarkCheck : Bookmark}
      loading={mine?.phase === 'saving'}
      className={saved ? 'search-toolbar__saved' : undefined}
      title={
        stale
          ? `${count - (mine?.count ?? 0)} more since you saved — update the saved copy`
          : 'Keep these results to come back to — they appear in the Library and under the search box'
      }
      onClick={async () => {
        setState({ id: searchId, phase: 'saving', count });
        const ok = await onSave();
        setState(ok ? { id: searchId, phase: 'saved', count } : null);
      }}
    >
      {saved ? 'Saved' : stale ? 'Update saved' : 'Save'}
    </Button>
  );
};


/** Clearing the screen is rare and should not sit beside Save at full size. */
const MoreActions: React.FC<{ onClearResults: () => void }> = ({ onClearResults }) => (
  <Menu
    label="More search actions"
    trigger={(props) => (
      <Button {...props} size="compact" variant="ambient" iconOnly icon={MoreHorizontal} aria-label="More" title="More" />
    )}
    items={[
      {
        label: 'Clear results',
        description: 'Empty this screen. Search history and saved searches are kept.',
        icon: Trash2,
        onSelect: onClearResults,
      },
    ]}
  />
);

/** Quiet toolbar control to restore providers hidden from the current search. */
const HiddenProvidersMenu: React.FC<{
  providers: readonly string[];
  counts: ReadonlyMap<string, number>;
  onUnhide: (provider: string) => void;
  onUnhideAll: () => void;
}> = ({ providers, counts, onUnhide, onUnhideAll }) => {
  const totalHidden = providers.reduce((sum, name) => sum + (counts.get(name) ?? 0), 0);
  const items = providers.map((provider) => {
    const count = counts.get(provider) ?? 0;
    return {
      label: `Show ${provider}`,
      description: count > 0 ? `${count} hidden result${count === 1 ? '' : 's'}` : 'Hidden in this search',
      icon: Eye,
      onSelect: () => onUnhide(provider),
    };
  });
  if (providers.length > 1) {
    items.push({
      label: 'Show all hidden',
      description:
        totalHidden > 0
          ? `Restore ${totalHidden} result${totalHidden === 1 ? '' : 's'} from ${providers.length} sources`
          : `Restore all ${providers.length} hidden sources`,
      icon: RotateCcw,
      onSelect: onUnhideAll,
    });
  }
  return (
    <Menu
      label="Hidden sources"
      header="Hidden in this search"
      trigger={(props) => (
        <Button
          {...props}
          size="compact"
          variant="ambient"
          icon={EyeOff}
          title="Restore results from hidden sources"
        >
          Hidden ({providers.length})
        </Button>
      )}
      items={items.map((item, idx) =>
        providers.length > 1 && idx === items.length - 1 ? { ...item, separatorBefore: true } : item
      )}
    />
  );
};

/** A row's sources for the Source filter, never empty so every row can be filtered to. */
function sourcesOf(item: SearchResponse): string[] {
  const names = resultSources(item);
  return names.length > 0 ? names : ['Unknown source'];
}

/** "MegaRepo > Extension A" style scope line, kept to one line. */
function describeScope(snapshot: SearchSnapshot | null): string {
  if (!snapshot || !snapshot.scope.active) return 'All sources';
  const names = [...snapshot.scope.providers, ...snapshot.scope.indexers];
  if (names.length === 0) return 'No available sources selected';
  if (names.length <= 3) return names.join(' · ');
  return `${names.slice(0, 3).join(' · ')} +${names.length - 3} more`;
}

const SourceProgress: React.FC<Pick<SearchViewProps, 'onCancel' | 'onExtend' | 'onRetry'> & {
  snapshot: SearchSnapshot;
}> = ({
  snapshot,
  onCancel,
  onExtend,
  onRetry,
}) => {
  /**
   * The bar, the count and the failure tally are for everyone — they are what
   * says the app is working rather than stuck, and a search that quietly asked
   * fewer sources than it claims is the worst failure this app has.
   *
   * What is held back is the attribution: which source answered last, and the
   * exception text behind each failure. Both name third-party code by its own
   * internal vocabulary, and neither is something a viewer waiting on a list of
   * films can act on.
   */
  const technical = useReveal('technical');
  const percent = snapshot.total === 0 ? 0 : Math.round((snapshot.settled / snapshot.total) * 100);
  const failed = snapshot.outcomes.filter((outcome) => outcome.state === 'failed');
  const remaining = snapshot.remainingProviders ?? 0;
  const reused = snapshot.outcomes.filter((outcome) => outcome.cached).length;
  const actions = [];
  // While the search runs, "remaining" still counts the providers in flight.
  // Only the ones nobody has asked yet can be added (dpn, Dec 18).
  const unasked = Math.max(0, snapshot.total - snapshot.outcomes.length);
  const adding: Array<{ label: string; onSelect: () => void }> = [];
  if (onExtend && !snapshot.done && !snapshot.cancelled && unasked > 0) {
    for (const count of PROVIDER_BATCH_OPTIONS) {
      if (count < unasked) adding.push({ label: `Add ${count} more providers`, onSelect: () => onExtend(count) });
    }
    adding.push({
      label: unasked === 1 ? 'Add the last provider' : `Add all ${unasked} not yet asked`,
      onSelect: () => onExtend('all'),
    });
  }
  if (onExtend && remaining > 0) {
    for (const count of PROVIDER_BATCH_OPTIONS) {
      if (count < remaining) actions.push({ label: `Next ${count} providers`, onSelect: () => onExtend(count) });
    }
    actions.push({
      label: remaining === 1 ? 'Last provider' : `All ${remaining} remaining providers`,
      onSelect: () => onExtend('all'),
    });
  }
  if (onExtend && failed.length) actions.push({ label: 'Retry failed sources', onSelect: () => onExtend('retry') });
  if (onRetry) actions.push({ label: 'Refresh results', onSelect: onRetry });

  return (
    <div className="search-progress">
      {!snapshot.done && (
        <div className="search-progress__bar" role="progressbar" aria-label="Sources checked" aria-valuenow={percent}>
          <div className="search-progress__fill" style={{ width: `${percent}%` }} />
        </div>
      )}

      <div className="search-progress__line">
        {!snapshot.done && <Loader2 size={12} className="spin" />}
        {/*
          Two numbers, and only two: how many sources have been checked out of
          how many. The rest (answered from memory, the last to answer, the
          ones that could not be reached) was four figures on one line that
          even a developer did not read (dpn, Dec 19), so it waits behind the
          ⓘ. Failures are not lost: the ⓘ lists them and "Retry failed sources"
          stays in the options menu once the search is done.
        */}
        <span>
          {snapshot.settled} of {snapshot.total} source{snapshot.total === 1 ? '' : 's'} checked
        </span>
        {(reused > 0 || failed.length > 0 || (technical && snapshot.lastSource)) && (
          <InfoHint label="Search details">
            <dl className="search-progress__details">
              {reused > 0 && (
                <>
                  <dt>From memory</dt>
                  <dd>{reused} source{reused === 1 ? '' : 's'} answered from an earlier search</dd>
                </>
              )}
              {technical && snapshot.lastSource && !snapshot.done && (
                <>
                  <dt>Last to answer</dt>
                  <dd>{snapshot.lastSource}</dd>
                </>
              )}
              {failed.length > 0 && (
                <>
                  <dt>Not reached</dt>
                  <dd>
                    {technical
                      ? failed.map((outcome) => `${outcome.name}: ${outcome.error ?? 'failed'}`).join('\n')
                      : `${failed.length} could not be reached. The rest still answered.`}
                  </dd>
                </>
              )}
            </dl>
          </InfoHint>
        )}
        {snapshot.cancelled && <span className="search-progress__last">· stopped</span>}
        {snapshot.cancelled && onExtend && (remaining > 0 || !snapshot.total) && (
          <Button size="compact" variant="ambient" icon={RotateCw} onClick={() => onExtend('resume')}>
            Resume
          </Button>
        )}

        {snapshot.done && actions.length > 0 && (
          <Menu
            label="Search options"
            align="start"
            trigger={(props) => (
              <Button {...props} size="compact" variant="ambient" icon={ChevronDown}>
                {remaining ? 'Search more providers' : 'Search options'}
              </Button>
            )}
            items={actions}
          />
        )}
        {adding.length > 0 && (
          <Menu
            label="Add providers to this search"
            align="start"
            trigger={(props) => (
              <Button {...props} size="compact" variant="ambient" icon={ChevronDown}>
                Search more providers
              </Button>
            )}
            items={adding}
          />
        )}
        {!snapshot.done && onCancel && (
          <Button size="compact" variant="ambient" icon={X} onClick={onCancel}>Stop</Button>
        )}
      </div>
    </div>
  );
};

/**
 * A search that did not run, said once and kept in full.
 *
 * The banner used to read `Search failed: ` followed by whatever threw, which
 * on the common causes is a sentence about our own machinery — a DNS failure,
 * an aborted fan-out, a sidecar that had not started. `plainMessage` turns that
 * into something a viewer can act on and keeps the original in `detail`, so
 * nothing is lost: developer mode opens with it showing, and standard mode has
 * it one click away for a bug report.
 */
const SearchFailure: React.FC<{ message: string }> = ({ message }) => {
  const technical = useReveal('technical');
  const plain = plainMessage(message);
  const hasDetail = plain.detail !== '' && plain.detail !== plain.summary;
  const [showDetail, setShowDetail] = useState(false);
  const detailOpen = technical || showDetail;

  return (
    <div className="search-alert" role="alert">
      <AlertTriangle size={14} />
      <span>{plain.summary}</span>
      {hasDetail && !detailOpen && (
        <button
          type="button"
          className="search-alert__action"
          onClick={() => setShowDetail(true)}
        >
          Show details
        </button>
      )}
      {hasDetail && detailOpen && (
        <code className="search-alert__detail">{plain.detail}</code>
      )}
    </div>
  );
};

/**
 * The Search tab before anything has been asked.
 *
 * It used to fall through to the results branch with zero rows and say
 * "Nothing found" — a verdict about a search nobody ran. What belongs here is
 * where to type, and the searches already made, one press from running again.
 */
const SearchIdle: React.FC<{ onSearch?: (query: string) => void }> = ({ onSearch }) => {
  const [recent, setRecent] = useState<SearchHistoryEntry[]>([]);
  const adult = useAdultMode();
  useEffect(() => {
    let live = true;
    void window.cloudstream?.getSearchHistory?.().then((entries) => {
      if (live && Array.isArray(entries)) setRecent(entries.slice(0, 8));
    });
    return () => {
      live = false;
    };
  }, []);

  const visibleRecent = useMemo(
    () => (adult.allowed ? recent : recent.filter((entry) => !isSensitiveTitle(entry.query))),
    [recent, adult.allowed]
  );

  return (
    <div className="search-idle">
      <EmptyState
        icon={Search}
        title="Find something to watch"
        description="Type a film, show or anime in the search box. Every source you have enabled is asked at once, and results appear as each one answers."
        action={{
          label: 'Start a search',
          onClick: () => window.dispatchEvent(new CustomEvent('cs3:focus-navbar-search')),
        }}
      />
      {onSearch && visibleRecent.length > 0 && (
        <section className="search-idle__recent" aria-label="Recent searches">
          <h3>Recent searches</h3>
          <ul>
            {visibleRecent.map((entry) => (
              <li key={entry.query}>
                <Chip
                  className={entry.resultCount === 0 ? 'ui-chip--empty' : undefined}
                  icon={RotateCw}
                  onClick={() => onSearch(entry.query)}
                  title={entry.resultCount === 0 ? 'Found nothing last time' : `Search for "${entry.query}" again`}
                >
                  {entry.query}
                </Chip>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};

export const SearchView: React.FC<SearchViewProps> = ({
  query,
  search,
  onSelectMedia,
  onPlayDirectly,
  onCancel,
  error,
  ui,
  onUiChange,
  onSearchAllSources,
  onSearchWith,
  onExtend,
  onRetry,
  savedView,
  onSaveResults,
  onClearResults,
  onSearch,
  onOpenEntity,
}) => {
  const { sourceFilter, typeTab, openGroups, hiddenProviders, showDead } = ui;
  const adult = useAdultMode();
  const named = useCreditsForQuery(search?.query ?? query);
  const credits = named?.credits ?? null;
  /** The provider names the fix modal is open for, or null when it is closed. */
  const [fixing, setFixing] = useState<string[] | null>(null);
  const missingCount =
    (search?.scope.missingProviders.length ?? 0) + (search?.scope.missingIndexers.length ?? 0);
  const setSourceFilter = useCallback(
    (value: string) => onUiChange((current) => ({ ...current, sourceFilter: value })),
    [onUiChange]
  );
  const setTypeTab = useCallback(
    (value: string) => onUiChange((current) => ({ ...current, typeTab: value })),
    [onUiChange]
  );
  const setShowDead = useCallback(
    (value: boolean) => onUiChange((current) => ({ ...current, showDead: value })),
    [onUiChange]
  );

  const onToggleGroup = useCallback(
    (id: ResultGroupId) => {
      const fallback = !isFoldedGroup(id);
      onUiChange((current) => ({
        ...current,
        openGroups: { ...current.openGroups, [id]: !(current.openGroups[id] ?? fallback) },
      }));
    },
    [onUiChange]
  );

  /**
   * Results, with release names replaced by the titles they are about.
   *
   * Applied as a display transform over whatever the latest snapshot holds, so
   * rows appear immediately under the provider's own name and are rewritten a
   * moment later. Grouping, filtering and the type tabs all run on the enriched
   * names, which is the point: `Avengers.Endgame.2019.1080p.BluRay` and
   * `Avengers End Game 720p Hindi` cannot be grouped as one title until they
   * are both called *Avengers: Endgame*.
   */
  const rawResults = useTitleEnrichment(search?.results ?? []);
  const activeQuery = search?.query || query;
  const adultSafeResults = useMemo(
    () => filterAdultItems(rawResults, adult.allowed, adult.adultProviders),
    [rawResults, adult.allowed, adult.adultProviders]
  );
  const hiddenProviderSet = useMemo(() => new Set(hiddenProviders), [hiddenProviders]);
  const hiddenProviderCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (hiddenProviderSet.size === 0) return counts;
    for (const item of adultSafeResults) {
      if (hiddenProviderSet.has(item.apiName)) {
        counts.set(item.apiName, (counts.get(item.apiName) ?? 0) + 1);
      }
    }
    return counts;
  }, [adultSafeResults, hiddenProviderSet]);
  const results = useMemo(
    () => adultSafeResults.filter((item) => !hiddenProviderSet.has(item.apiName)),
    [adultSafeResults, hiddenProviderSet]
  );
  const { message: menuNotice, flash: setMenuNotice } = useFlash<string>(4000);

  const menuActions = useMemo<ResultMenuActions>(
    () => ({
      async save(item) {
        await window.cloudstream?.upsertLibraryEntry({
          title: item.name,
          year: item.year,
          type: item.type,
          posterUrl: item.posterUrl,
          mediaUrl: item.url,
          status: 'PlanToWatch',
          metadata: { provider: item.apiName },
        });
        setMenuNotice(`Saved “${item.name}” to Plan to watch.`);
      },
      async askAgain(item, provider) {
        await window.cloudstream?.forgetProviderAttempt?.(item.name, item.year, provider);
        onSelectMedia(item);
      },
      hideProvider(provider) {
        onUiChange((current) => hideSearchProvider(current, provider));
        setMenuNotice(`Hiding results from ${provider} in this search.`);
      },
      async excludeProvider(provider) {
        // Scope selections are provider names. Leaving one out of "everything"
        // means selecting every other enabled provider, which the sources menu
        // then shows as a hand-picked set.
        const options = await window.cloudstream?.getSearchScopeOptions();
        if (!options?.ok) return;
        if (options.progress.running && options.scope.providers.length === 0) {
          // "Every other provider" is not known yet, and the rest would be left out too.
          setMenuNotice('Your extensions are still getting ready. Try this again when they are done.');
          return;
        }
        const disabled = new Set(options.disabledProviders);
        const names = options.repositories
          .flatMap((repo) => repo.extensions.flatMap((ext) => ext.providers))
          .map((p) => p.name)
          .filter((name) => !disabled.has(name));
        const current = options.scope.providers.length > 0 ? options.scope.providers : names;
        await window.cloudstream?.setSearchScope({
          providers: current.filter((name) => name !== provider),
          indexers: options.scope.indexers,
        });
        onUiChange((now) => hideSearchProvider(now, provider));
        setMenuNotice(`${provider} is left out of your searches. Change it under Search sources.`);
      },
      async disableProvider(provider) {
        await window.cloudstream?.setProviderEnabled(provider, false);
        onUiChange((now) => hideSearchProvider(now, provider));
        setMenuNotice(`${provider} is turned off. Turn it back on in Extensions.`);
      },
    }),
    [setMenuNotice, onSelectMedia, onUiChange]
  );

  /**
   * Tabs that would actually leave something, with counts.
   *
   * Only shown when the results span more than one — a search that returned
   * nothing but films does not need a row of tabs to say so, and offering tabs
   * that lead to an empty grid is worse than offering none.
   */
  const typeTabs = useMemo(() => tabsFor(results), [results]);
  const ownTabRowsInAll = useMemo(() => ownTabRowsBelongInAll(results), [results]);

  // A tab that stops matching as results stream in must not strand the grid.
  const activeTab = typeTabs.some((tab) => tab.id === typeTab) ? typeTab : 'all';

  /**
   * Source options, with the count each would leave.
   *
   * Rebuilt as results stream in, so the list grows with the search rather than
   * appearing only once it finishes.
   */
  const sourceOptions = useMemo<FacetOption[]>(() => {
    const stats = new Map<string, { total: number; matched: number }>();
    for (const item of results) {
      const relevant = Boolean(item.isExactMatch || item.isPossibleMatch) || isRelevant(item, activeQuery);
      for (const name of sourcesOf(item)) {
        const entry = stats.get(name) ?? { total: 0, matched: 0 };
        entry.total += 1;
        if (relevant) entry.matched += 1;
        stats.set(name, entry);
      }
    }
    return [...stats.entries()]
      .sort(
        (a, b) =>
          b[1].matched - a[1].matched ||
          b[1].total - a[1].total ||
          a[0].localeCompare(b[0])
      )
      .map(([value, { total }]) => ({ value, label: value, count: total }));
  }, [results, activeQuery]);

  const filtered = useMemo(
    () =>
      results.filter((item) => {
        if (sourceFilter !== 'all' && !sourcesOf(item).includes(sourceFilter)) return false;
        return matchesTab(item, activeTab, { ownTabRowsInAll });
      }),
    [results, sourceFilter, activeTab, ownTabRowsInAll]
  );

  /**
   * What the viewer asked for, what is nearby, and what the sources volunteered.
   *
   * Grouped after filtering so the counts on each heading describe what is
   * actually on screen rather than what would be there without the tabs.
   */
  const groups = useMemo(() => groupResults(filtered, activeQuery), [filtered, activeQuery]);

  const running = Boolean(search && !search.done);
  const scopeLabel = describeScope(search);
  const scoped = Boolean(search?.scope.active);
  const sessionPick = useSessionPick();
  /** This search ran on the session pick, which the Search with chip already names. */
  const onPick = Boolean(search && ranOnPick(search.scope, sessionPick));

  /*
   * The per-source breakdown lives under the results, closed. "from 12
   * sources" in the header opens it and brings it into view, so the one place
   * that says which providers answered is reachable from where people look.
   */
  const [sourcesOpen, setSourcesOpen] = useState(false);
  const sourcesRef = useRef<HTMLDetailsElement | null>(null);
  // A saved search shows the sources it recorded when it was saved, if any.
  const showSourceSummary = Boolean(
    search?.done && !search.cancelled && filtered.length > 0 && (!savedView || search.outcomes.length > 0)
  );
  const revealSources = () => {
    setSourcesOpen(true);
    requestAnimationFrame(() =>
      sourcesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    );
  };

  // No snapshot and no query: nothing has been asked. A query without a
  // snapshot is the moment between pressing Enter and the first reply (longer
  // for an IMDb link, which is resolved to its title first) — that is a search
  // in progress, not an empty screen and certainly not "Nothing found".
  const awaitingFirstReply = !search && !error && !savedView && Boolean(query.trim());
  if (!search && !error && !savedView && !awaitingFirstReply) return <SearchIdle onSearch={onSearch} />;

  // Nothing has arrived yet: the only state where a full-page spinner is
  // right, because there is genuinely nothing to show.
  if (awaitingFirstReply || (running && results.length === 0 && (search?.settled ?? 0) === 0)) {
    return (
      <div className="search-boot">
        <div className="search-boot__ring">
          <Loader2 size={28} className="spin" />
        </div>
        <h3>{query ? `Searching for "${query}"…` : 'Searching…'}</h3>
        <p>
          {search?.total
            ? <>Checking {search.outcomes.length} of {search.total} sources · results appear as each one answers</>
            : 'Starting the search…'}
        </p>
        {onCancel && (
          <Button size="compact" variant="ambient" icon={X} onClick={onCancel}>Stop</Button>
        )}
      </div>
    );
  }

  return (
    <CreditsContext.Provider value={credits}>
    <ResultContextMenuProvider actions={menuActions}>
    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
      {menuNotice && (
        <p className="settings-note" role="status">
          {menuNotice}
        </p>
      )}
      {/*
        One quiet toolbar instead of a heading, a scope paragraph and three
        buttons. The query is already in the search box, so "Search Results for
        …" said nothing; what is left is what a viewer acts on — the type tabs,
        the source filter, Save — and, small and muted, what was searched and
        how many answered. The scope line stays (searching fewer sources than
        you think is this app's worst failure) but no longer shouts.
      */}
      <h2 className="sr-only">{query ? `Results for ${query}` : 'Search'}</h2>
      <div className="search-toolbar">
        <div className="search-toolbar__start">
          {typeTabs.length > 1 && (
            <div className="type-tabs" role="tablist" aria-label="Filter by content type">
              <button
                role="tab"
                aria-selected={activeTab === 'all'}
                className={`type-tabs__tab${activeTab === 'all' ? ' type-tabs__tab--on' : ''}`}
                onClick={() => setTypeTab('all')}
              >
                All <span>{allCount(results)}</span>
              </button>
              {typeTabs.map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  className={`type-tabs__tab${activeTab === tab.id ? ' type-tabs__tab--on' : ''}`}
                  onClick={() => setTypeTab(tab.id)}
                >
                  {tab.label} <span>{tab.count}</span>
                </button>
              ))}
            </div>
          )}
          <p className="search-toolbar__meta">
            {scoped && !onPick && (
              <span className="search-toolbar__scope" title={`Searching only: ${scopeLabel}`}>
                <Target size={11} aria-hidden /> {scopeLabel}
              </span>
            )}
            <span>
              {results.length} title{results.length === 1 ? '' : 's'}
              {sourceOptions.length > 0 && (
                <>
                  {' · '}
                  {showSourceSummary ? (
                    <button
                      type="button"
                      className="search-head__sources-link"
                      onClick={revealSources}
                      title="See what each source returned"
                    >
                      {sourceOptions.length} source{sourceOptions.length === 1 ? '' : 's'}
                    </button>
                  ) : (
                    `${sourceOptions.length} source${sourceOptions.length === 1 ? '' : 's'}`
                  )}
                </>
              )}
            </span>
          </p>
        </div>

        <div className="search-toolbar__actions">
          {search && onSearchWith && (
            <SearchWithMenu outcomes={search.outcomes} adultAllowed={adult.allowed} onApply={onSearchWith} />
          )}
          {hiddenProviders.length > 0 && (
            <HiddenProvidersMenu
              providers={hiddenProviders}
              counts={hiddenProviderCounts}
              onUnhide={(provider) => {
                onUiChange((current) => unhideSearchProvider(current, provider));
                setMenuNotice(`Showing results from ${provider} again.`);
              }}
              onUnhideAll={() => {
                onUiChange(clearHiddenSearchProviders);
                setMenuNotice('Showing results from all hidden sources again.');
              }}
            />
          )}
          {sourceOptions.length > 1 && (
            <FacetMenu
              label="Source"
              icon={<Filter size={12} aria-hidden />}
              title="Show only titles from one source"
              value={sourceFilter}
              options={sourceOptions}
              onChange={setSourceFilter}
              allLabel={`All sources (${results.length})`}
            />
          )}
          {search && !savedView && results.length > 0 && onSaveResults ? (
            <SaveResultsButton searchId={search.id} count={results.length} onSave={onSaveResults} />
          ) : null}
          {results.length > 0 && onClearResults && (
            <MoreActions onClearResults={onClearResults} />
          )}
        </div>
      </div>

      {savedView ? (
        <div className="search-alert search-alert--saved" role="status">
          <BookmarkCheck size={14} />
          <span>
            Saved results from {savedDate(savedView.savedAt)}. Titles may have changed since.
          </span>
          {onRetry ? (
            <button type="button" className="search-alert__action" onClick={onRetry}>
              <RotateCw size={13} /> Search again
            </button>
          ) : null}
        </div>
      ) : null}

      {search && (search.settled < search.total || search.cancelled ||
        search.outcomes.some((outcome) => outcome.cached || outcome.state === 'failed')) && (
        <SourceProgress snapshot={search} onCancel={onCancel} onExtend={onExtend} onRetry={onRetry} />
      )}

      {error && <SearchFailure message={error} />}

      {search?.scope.missingProviders.length || search?.scope.missingIndexers.length ? (
        <div className="search-alert search-alert--warn" role="status">
          <AlertTriangle size={14} />
          <span>
            {/*
              * The names are summarised rather than listed. This warning was
              * reported carrying *seventy* of them, which is a paragraph of
              * provider names where a sentence and a button belong — and the
              * full list is one click away in the modal, grouped by what each
              * one actually needs.
              */}
            {missingCount === 1
              ? `${[...search.scope.missingProviders, ...search.scope.missingIndexers][0]} is`
              : `${missingCount} selected sources are`}{' '}
            no longer installed or enabled.
          </span>
          {search.scope.missingProviders.length > 0 && (
            <button
              type="button"
              className="search-alert__action"
              onClick={() => setFixing(search.scope.missingProviders)}
            >
              <Wrench size={13} /> Fix
            </button>
          )}
        </div>
      ) : null}

      {fixing && (
        <FixProvidersModal
          providers={fixing}
          onClose={() => setFixing(null)}
          onFixed={() => {
            /*
             * Re-run rather than merely closing. The scope report is part of a
             * search snapshot, so until the query runs again the warning still
             * names providers that now work — which reads as the fix having
             * failed.
             */
            setFixing(null);
            onRetry?.();
          }}
        />
      )}

      {named && (
        <CreditedRow
          entity={named.entity}
          credits={named.credits}
          tab={activeTab}
          onSelectMedia={onSelectMedia}
          onPlayDirectly={onPlayDirectly}
          onSearch={onSearch}
          onOpenEntity={onOpenEntity}
        />
      )}

      {filtered.length === 0 ? (
        <>
          <div className="search-empty">
            {sourceFilter !== 'all' || activeTab !== 'all' || hiddenProviders.length > 0 ? (
              <>
                <p>
                  Nothing matched
                  {activeTab !== 'all'
                    ? ` in ${TYPE_TABS.find((t) => t.id === activeTab)?.label ?? activeTab}`
                    : ''}
                  {sourceFilter !== 'all' ? ` from ${sourceFilter}` : ''}
                  {hiddenProviders.length > 0 && sourceFilter === 'all' && activeTab === 'all'
                    ? ' after hiding providers'
                    : ''}.
                </p>
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    onUiChange((current) => ({
                      ...current,
                      sourceFilter: 'all',
                      typeTab: 'all',
                      hiddenProviders: [],
                    }));
                  }}
                >
                  Clear filters
                </button>
              </>
            ) : (
              /*
                The reason, plus the one action that can change it.
                `canWiden` means this title came from a scoped set of providers —
                the sentence above has just said those had nothing, so offering to
                ask the rest is the only useful next move, and it existed already
                with no way to reach it from here.
              */
              <EmptyState
                icon={SearchX}
                title={running ? 'Still looking…' : search?.remainingProviders ? 'No matches yet' : 'Nothing found'}
                description={
                  search?.emptyReason ??
                  (running
                    ? 'The first sources are still answering. Results appear as each one replies.'
                    : search?.cancelled ? 'Search stopped before all sources answered.' : 'Try a shorter query.')
                }
                action={
                  !running && onPick && onSearchWith
                    ? { label: 'Search all my sources', onClick: () => onSearchWith(null) }
                    : !running && scoped && !search?.remainingProviders && onSearchAllSources
                      ? { label: 'Clear selection and search globally', onClick: onSearchAllSources }
                      : undefined
                }
              />
            )}
          </div>
          {search && !savedView && !error && onExtend && !search.cancelled && Boolean(search.remainingProviders) && (
            <SearchTail key={search.id} loading={running} unasked={Math.max(0, search.total - search.outcomes.length)} rows={search.results.length} onExtend={onExtend} />
          )}
        </>
      ) : (
        <ResultGrid
          groups={groups}
          openGroups={openGroups}
          onToggleGroup={onToggleGroup}
          showDead={showDead}
          onShowDead={() => setShowDead(true)}
          onSelectMedia={onSelectMedia}
          onPlayDirectly={onPlayDirectly}
          tail={
            search && !savedView && !error && onExtend && !search.cancelled && Boolean(search.remainingProviders) ? (
              <SearchTail key={search.id} loading={running} unasked={Math.max(0, search.total - search.outcomes.length)} rows={search.results.length} onExtend={onExtend} />
            ) : null
          }
        />
      )}

      {search && showSourceSummary && (
        <SourceSummary
          snapshot={search}
          open={sourcesOpen}
          onOpenChange={setSourcesOpen}
          anchorRef={sourcesRef}
        />
      )}
    </div>
    </ResultContextMenuProvider>
    </CreditsContext.Provider>
  );
};

/** Listen to the shared viewport once, outside all virtualised card groups.
 * An initially short list or a filter change alone must never spend a batch. */
function SearchTail({ loading, unasked, rows, onExtend }: {
  loading: boolean;
  /** Providers nobody has asked yet; a running search can still take them. */
  unasked: number;
  /** Result count: the list grew, so the tail moved and may ask again. */
  rows: number;
  onExtend: NonNullable<SearchViewProps['onExtend']>;
}) {
  const tail = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const requested = useRef(false);
  // A running search takes more providers too, so the next group is already
  // answering when the viewer reaches the end.
  const canFetch = !loading || unasked > 0;
  useEffect(() => { requested.current = false; }, [rows]);
  useLayoutEffect(() => {
    const anchor = tail.current;
    const viewport = anchor?.closest<HTMLElement>('.view-viewport');
    if (!anchor || !viewport) return;
    let previous = viewport.scrollTop;
    const check = () => {
      if (!pending.current || requested.current || !canFetch || !viewport.clientHeight) return;
      const distance = anchor.getBoundingClientRect().top - viewport.getBoundingClientRect().bottom;
      // Ask once about the last quarter of the list is left (dpn, Dec 18), or
      // three quarters of a screen on a short list, so the next results have
      // landed by the time the viewer gets there.
      if (distance > Math.max(viewport.clientHeight * 0.75, viewport.scrollHeight * 0.25)) return;
      requested.current = true;
      onExtend('scroll');
    };
    const scroll = () => {
      pending.current = viewport.scrollTop > previous;
      previous = viewport.scrollTop;
      check();
    };
    // A wheel gesture at the end of an underfilled page emits no scroll event.
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || !event.deltaY) return;
      pending.current = event.deltaY > 0;
      check();
    };
    viewport.addEventListener('scroll', scroll, { passive: true });
    viewport.addEventListener('wheel', wheel, { passive: true });
    check();
    return () => {
      viewport.removeEventListener('scroll', scroll);
      viewport.removeEventListener('wheel', wheel);
    };
  }, [canFetch, onExtend]);
  const loadMore = () => {
    if (requested.current || loading) return;
    requested.current = true;
    onExtend('scroll');
  };
  return (
    <div
      ref={tail}
      className="search-progress__line"
      role="status"
      style={{ justifyContent: 'center' }}
    >
      {loading ? (
        <><Loader2 size={12} className="spin" /> Checking more providers…</>
      ) : (
        <Button size="compact" variant="ambient" icon={ChevronDown} onClick={loadMore}>
          Load more results
        </Button>
      )}
    </div>
  );
}

/**
 * The three groups, each with its own disclosure.
 *
 * `openGroups` is lifted to the parent rather than held here so that leaving for
 * a title and coming back does not silently re-collapse what the viewer opened.
 */
const ResultGrid: React.FC<{
  groups: ResultGroup[];
  openGroups: Record<string, boolean>;
  onToggleGroup: (id: ResultGroupId) => void;
  showDead: boolean;
  onShowDead: () => void;
  onSelectMedia: (item: SearchResponse) => void;
  onPlayDirectly?: (item: SearchResponse) => void;
  /** Infinite-scroll sentinel rendered at the end of matching results, before `other`. */
  tail?: React.ReactNode;
}> = ({ groups, openGroups, onToggleGroup, showDead, onShowDead, onSelectMedia, onPlayDirectly, tail }) => {
  // One matching group and nothing to separate it from: a heading over the only
  // thing on screen is a label for the obvious. Non-matching (`other`) results
  // never take this shortcut, so filtering to a noise-only source still keeps
  // unrelated items collapsed instead of dumping them into the grid.
  if (isBareGroup(groups)) {
    return (
      <>
        <Grid
          items={groups[0].items}
          showDead={showDead}
          onShowDead={onShowDead}
          onSelectMedia={onSelectMedia}
          onPlayDirectly={onPlayDirectly}
        />
        {tail}
      </>
    );
  }

  const hasOther = groups.some((group) => isFoldedGroup(group.id));
  /** The infinite-scroll tail goes above the first folded group, so matches stay together. */
  const tailBefore = groups.find((group) => isFoldedGroup(group.id))?.id;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
      {groups.map((group) => {
        const open = openGroups[group.id] ?? group.defaultOpen;
        return (
          <React.Fragment key={group.id}>
            {group.id === tailBefore && tail}
            <section
              className={isFoldedGroup(group.id) && !open ? 'search-other' : undefined}
              style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}
            >
            <div className="search-section">
              <button
                className="search-group__toggle"
                onClick={() => onToggleGroup(group.id)}
                aria-expanded={open}
                aria-controls={`group-${group.id}`}
              >
                {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                {group.id === 'chosen' ? (
                  <CheckCircle2 size={16} style={{ color: 'var(--accent-light)' }} />
                ) : (
                  <Search size={15} style={{ color: 'var(--text-subtle)' }} />
                )}
                <h3 className={isFoldedGroup(group.id) && open ? 'search-section__muted' : undefined}>
                  {group.label}
                </h3>
                <span className="search-group__count">{group.items.length}</span>
              </button>

              {group.id === 'chosen' && (
                <span className="chip search-section__chip">Chosen from suggestions</span>
              )}
              {group.id === 'chosen' && onlyCatalogueRow(group) && (
                <span className="search-group__note">
                  No provider has confirmed this release yet. Opening it looks for sources by title and year.
                </span>
              )}
              {group.id === 'possible' && (
                <span className="search-group__note">
                  These sources don&apos;t say which year, so some may be another title with this name.
                </span>
              )}
              {group.id === 'otherWorks' && open && (
                <span className="search-group__note">
                  Other titles with this name, not the one you picked.
                </span>
              )}
              {group.id === 'other' && open && (
                <span className="search-group__note">
                  These sources returned this without matching what you typed.
                </span>
              )}
            </div>

            {/*
              Folded by default, but not out of sight. A bare collapsed heading
              read as the end of the results, and most viewers never opened it:
              a preview of what is inside and a plain "Show all" is what makes
              these rows (often the same work under another name) reachable.
            */}
            {isFoldedGroup(group.id) && !open && (
              <div className="search-other__body">
                <p className="search-other__note">
                  {group.id === 'otherWorks'
                    ? 'Other titles with this name, from a different year than the one you picked.'
                    : <>These sources answered with titles that don&apos;t match what you typed. Often the
                  same film or show under another name, a translation or a related release.</>}
                </p>
                <div className="search-other__preview" aria-label="Preview">
                  {[...group.items.filter((i) => i.posterUrl), ...group.items.filter((i) => !i.posterUrl)]
                    .slice(0, 6)
                    .map((item) => (
                    <button
                      key={item.url}
                      type="button"
                      className="search-other__thumb"
                      title={`${item.name}${item.apiName ? ` · ${item.apiName}` : ''}`}
                      onClick={() => onSelectMedia(item)}
                    >
                      <Poster src={item.posterUrl} title={item.name} sensitive={item.adult} itemKey={item.url} />
                    </button>
                  ))}
                </div>
                <Button onClick={() => onToggleGroup(group.id)} icon={ChevronDown}>
                  Show all {group.items.length}
                </Button>
              </div>
            )}

            {open && (
              <div id={`group-${group.id}`}>
                <Grid
                  items={group.items}
                  showDead={showDead}
                  onShowDead={onShowDead}
                  onSelectMedia={onSelectMedia}
                  onPlayDirectly={onPlayDirectly}
                />
              </div>
            )}
          </section>
          </React.Fragment>
        );
      })}
      {!hasOther && tail}
    </div>
  );
};

/**
 * Last-time outcomes for every title, fetched once per mount.
 *
 * Per-card lookups would be one IPC round trip per poster on screen; the whole
 * map is small and the grid needs most of it anyway.
 */
function useTitleOutcomes(): Record<string, { kind: 'played' | 'no-sources' | 'app-error'; reason?: string }> {
  const [outcomes, setOutcomes] = useState<
    Record<string, { kind: 'played' | 'no-sources' | 'app-error'; reason?: string }>
  >({});
  useEffect(() => {
    window.cloudstream?.getTitleOutcomes?.().then((value) => setOutcomes(value ?? {}));
  }, []);
  return outcomes;
}

/**
 * "With John Cena": the credited work of the person or company the query names.
 *
 * Title search finds what is *called* the name, so a person's own films rarely
 * reach the grid below ("John Cena" gave 30 titles named after him and none he
 * is in). This row is where they are, each card saying which credit, and Show
 * all opens the whole filmography with its role filters.
 */
const CreditedRow: React.FC<{
  entity: EntitySuggestion;
  credits: Filmography;
  tab: string;
  onSelectMedia: (item: SearchResponse) => void;
  onPlayDirectly?: (item: SearchResponse) => void;
  onSearch?: (query: string) => void;
  onOpenEntity?: (entity: EntitySuggestion) => void;
}> = ({ entity, credits, tab, onSelectMedia, onPlayDirectly, onSearch, onOpenEntity }) => {
  const cards = useMemo(
    () =>
      credits.works
        .map((work) => {
          const reason = reasonFor(credits.name, work);
          // The heading names them, so each card names only the credit.
          return { item: workAsItem(work), reason: reason ? { ...reason, label: reason.role } : undefined };
        })
        .filter(({ item }) => matchesTab(item, tab)),
    [credits, tab]
  );
  if (cards.length === 0) return null;
  // A work with no IMDb id has no page to open; searching its title is the next best thing.
  const open = (item: SearchResponse) =>
    item.url.startsWith('search://') ? onSearch?.(item.name) : onSelectMedia(item);
  return (
    <HomeRow
      title={`With ${credits.name}`}
      subtitle={entity.kind === 'company' ? 'Produced films and series' : 'Credited films and series'}
      items={cards.map(({ item }) => item)}
      hasMore={false}
      onShowAll={() => onOpenEntity?.(entity)}
      renderCard={(item, index) => (
        <PosterCard
          key={`${item.url}-${index}`}
          item={item}
          onSelectMedia={open}
          onPlayDirectly={item.url.startsWith('search://') ? undefined : onPlayDirectly}
          matchReason={cards[index].reason}
        />
      )}
    />
  );
};

/**
 * Renders the visible window of cards based on container scroll and responsive column metrics.
 * Isolating scroll state here ensures that scroll events re-render ONLY this component,
 * without re-running dead-row partitioning or title interaction summaries in Grid.
 */
interface VirtualCardGridProps {
  items: SearchResponse[];
  interactionFor: (item: { url?: string } | null | undefined) => import('../types/interactions').TitleInteraction | undefined;
  onSelectMedia: (item: SearchResponse) => void;
  onPlayDirectly?: (item: SearchResponse) => void;
}

const VirtualCardGrid: React.FC<VirtualCardGridProps> = ({
  items,
  interactionFor,
  onSelectMedia,
  onPlayDirectly,
}) => {
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const [gridTop, setGridTop] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [focusedUrl, setFocusedUrl] = useState<string | null>(null);
  const openMenu = useOpenResultMenu();
  const credits = React.useContext(CreditsContext);
  const reasons = useMemo(() => (credits ? matchReasons(items, credits) : null), [items, credits]);

  // Layout effect measures container metrics and grid offset once on mount,
  // and updates when container resizes or item count changes.
  // Scrolling updates scrollTop passively without layout thrashing.
  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const found = el.closest<HTMLElement>('.view-viewport');
    setScroller(found);

    const updateGeometry = () => {
      if (!el) return;
      const w = el.clientWidth;
      if (w > 0) setWidth(w);
      if (found) {
        setScrollTop(found.scrollTop);
        setViewportHeight(found.clientHeight);
        const scrollerRect = found.getBoundingClientRect();
        const gridRect = el.getBoundingClientRect();
        const top = Math.round(gridRect.top - scrollerRect.top + found.scrollTop);
        setGridTop((prev) => (Math.abs(prev - top) >= 2 ? top : prev));
      } else {
        setScrollTop(window.scrollY);
        setViewportHeight(window.innerHeight);
        const gridRect = el.getBoundingClientRect();
        const top = Math.round(gridRect.top + window.scrollY);
        setGridTop((prev) => (Math.abs(prev - top) >= 2 ? top : prev));
      }
    };

    updateGeometry();
    const observer = new ResizeObserver(updateGeometry);
    observer.observe(el);
    if (found) observer.observe(found);
    return () => observer.disconnect();
  }, [items.length]);

  // Bound to the scroller that was found, and rebound if it changes. Passive,
  // and coalesced to one read per frame.
  useEffect(() => {
    const target: HTMLElement | Window = scroller ?? window;
    let frame: number | null = null;
    const read = () => {
      frame = null;
      // Content above the grid (progress strip, summaries) can change height
      // without resizing the grid, so its offset is re-read here, once per
      // scroll frame, rather than on every render.
      const el = gridRef.current;
      if (scroller) {
        setScrollTop(scroller.scrollTop);
        setViewportHeight(scroller.clientHeight);
        if (el) {
          const top = Math.round(
            el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop
          );
          setGridTop((prev) => (Math.abs(prev - top) >= 2 ? top : prev));
        }
      } else {
        setScrollTop(window.scrollY);
        setViewportHeight(window.innerHeight);
      }
    };
    const onScroll = () => {
      if (frame === null) frame = requestAnimationFrame(read);
    };
    target.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      target.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [scroller]);

  const columns = gridColumns(width);
  const focusedIndex = focusedUrl ? items.findIndex((item) => item.url === focusedUrl) : -1;

  const windowResult = calculateVirtualWindow({
    itemCount: items.length,
    columns,
    rowHeight: rowPitch(width, columns),
    viewportHeight,
    scrollTop,
    gridTop,
    focusedIndex: focusedIndex >= 0 ? focusedIndex : undefined,
  });

  const windowedItems = windowResult.shouldVirtualize
    ? items.slice(windowResult.startIndex, windowResult.endIndex)
    : items;

  return (
    <div
      ref={gridRef}
      role="grid"
      aria-label="Search results"
      aria-rowcount={windowResult.totalRows}
      aria-colcount={columns}
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        gap: '1.25rem',
        paddingTop: windowResult.paddingTop > 0 ? `${windowResult.paddingTop}px` : undefined,
        paddingBottom: windowResult.paddingBottom > 0 ? `${windowResult.paddingBottom}px` : undefined,
        overflowAnchor: 'none',
      }}
      onFocusCapture={(e) => {
        const card = (e.target as HTMLElement)?.closest<HTMLElement>('.poster-card');
        if (card?.dataset.url) setFocusedUrl(card.dataset.url);
      }}
      onBlurCapture={() => setFocusedUrl(null)}
    >
      {windowedItems.map((item, localIdx) => {
        const globalIdx = windowResult.startIndex + localIdx;
        const rowIndex = Math.floor(globalIdx / columns) + 1;
        const colIndex = (globalIdx % columns) + 1;
        return (
          <div
            key={cardKeyOf(item, globalIdx)}
            role="row"
            aria-rowindex={rowIndex}
            style={{ display: 'contents' }}
          >
            <div
              role="gridcell"
              aria-colindex={colIndex}
              aria-posinset={globalIdx + 1}
              aria-setsize={items.length}
              style={{ height: '100%' }}
              onContextMenu={openMenu ? (event) => openMenu(item, event) : undefined}
            >
              <PosterCard
                item={item}
                onSelectMedia={onSelectMedia}
                onPlayDirectly={onPlayDirectly}
                interaction={interactionFor(item)}
                matchReason={item.url ? reasons?.get(item.url) : undefined}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

const Grid: React.FC<{
  items: SearchResponse[];
  showDead: boolean;
  onShowDead: () => void;
  onSelectMedia: (item: SearchResponse) => void;
  onPlayDirectly?: (item: SearchResponse) => void;
}> = ({ items, showDead, onShowDead, onSelectMedia, onPlayDirectly }) => {
  const outcomes = useTitleOutcomes();
  /**
   * Card states for every row on screen.
   *
   * `outcomes` above is still read, because `partitionDeadRows` needs the raw
   * verdict to decide what to *hide* — a different question from what to badge,
   * and one that has to be answered before this list exists.
   */
  const { interactionFor } = useTitleInteractions(items);
  const { visible, hidden } = useMemo(
    () => partitionDeadRows(items, outcomes, { hideDeadRows: !showDead }),
    [items, outcomes, showDead]
  );

  return (
    <>
      <VirtualCardGrid
        items={visible}
        interactionFor={interactionFor}
        onSelectMedia={onSelectMedia}
        onPlayDirectly={onPlayDirectly}
      />

      {/*
        Says what is being held back, and offers it.

        A results page quietly shorter than the search found is
        indistinguishable from a search that found less — which is the same
        complaint this filter exists to answer, arriving from the other
        direction. So the count is stated and the rows are one click away.
      */}
      {hidden.length > 0 && (
        <button type="button" className="search-dead-rows" onClick={onShowDead}>
          {hidden.length} result{hidden.length === 1 ? '' : 's'} hidden —{' '}
          {hidden.length === 1 ? 'it had' : 'they had'} no playable source last time. Show{' '}
          {hidden.length === 1 ? 'it' : 'them'} anyway
        </button>
      )}
    </>
  );
};

/**
 * What each source actually contributed, once the search is over.
 *
 * Collapsed by default: it is the answer to "why is my provider not in here",
 * which is worth being able to reach and not worth spending a screen on.
 */
const SourceSummary: React.FC<{
  snapshot: SearchSnapshot;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  anchorRef: React.RefObject<HTMLDetailsElement | null>;
}> = ({ snapshot, open, onOpenChange, anchorRef }) => {
  const ordered = [...snapshot.outcomes].sort((a, b) => b.count - a.count);
  const failed = ordered.filter((outcome) => outcome.state === 'failed').length;
  const answered = ordered.filter((outcome) => outcome.count > 0).length;
  /**
   * Counted, but never as failures.
   *
   * A catalogue-only provider answering "does not implement that operation" is
   * working exactly as designed. It used to be tallied beside a timed-out
   * scraper, so a search that found what it was looking for reported "4 failed"
   * and read as broken.
   */
  const unsupported = ordered.filter((outcome) => outcome.state === 'unsupported').length;

  return (
    <details
      ref={anchorRef}
      className="search-sources"
      open={open}
      onToggle={(e) => onOpenChange(e.currentTarget.open)}
    >
      {/* A labelled band rather than a line of grey text: this is where the
          viewer finds out which providers had the title, and as a bare
          `<summary>` under the grid it was read as a footer and skipped. */}
      <summary className="search-sources__summary">
        <Server size={13} className="search-sources__icon" aria-hidden />
        <span className="search-sources__label">Sources</span>
        <span className="search-sources__stat">
          {snapshot.settled} checked
        </span>
        <span className="search-sources__stat search-sources__stat--ok">
          {answered} with results
        </span>
        {failed > 0 && (
          <span className="search-sources__stat search-sources__stat--failed">{failed} failed</span>
        )}
        {unsupported > 0 && <span className="search-sources__stat">{unsupported} browse only</span>}
        <span className="search-sources__toggle">
          {open ? 'Hide' : 'Show'} details
          <ChevronDown size={13} className={open ? 'search-sources__chevron--open' : undefined} />
        </span>
      </summary>
      {failed > 0 && (
        <div className="search-sources__copy">
          <CopyErrorButton
            compact
            label="Copy these failures"
            context={{
              query: snapshot.query,
              message: ordered
                .filter((outcome) => outcome.state === 'failed')
                .map((outcome) => `${outcome.name}: ${outcome.error ?? 'failed'}`)
                .join(' · '),
            }}
          />
        </div>
      )}
      <ul>
        {ordered.map((outcome) => (
          <SourceRow key={`${outcome.kind}:${outcome.id}`} outcome={outcome} />
        ))}
      </ul>
    </details>
  );
};

const SourceRow: React.FC<{ outcome: SearchSourceOutcome }> = ({ outcome }) => (
  <li className={`search-sources__row search-sources__row--${outcome.state}`}>
    <span className="search-sources__name">{outcome.name}</span>
    <span className="search-sources__kind">{outcome.kind}</span>
    <span className="search-sources__detail">
      {outcome.state === 'failed'
        ? (outcome.error ?? 'failed')
        : outcome.state === 'unsupported'
          ? // Its own sentence, not the provider's exception text. "This
            // provider does not implement that operation" is a stack-trace
            // phrase for a browse-only catalogue, which is an ordinary thing
            // to be.
            'Browse only — this source has no search'
          : outcome.state === 'pending'
            ? 'not asked'
            : `${outcome.count} result${outcome.count === 1 ? '' : 's'}`}
    </span>
    {outcome.cached ? 'Reused' : outcome.latencyMs !== undefined && (
      <span className="search-sources__latency">{Math.round(outcome.latencyMs / 100) / 10}s</span>
    )}
  </li>
);
