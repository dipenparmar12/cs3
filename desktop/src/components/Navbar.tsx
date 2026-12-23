import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, Loader2, Paperclip, Eye, EyeOff, X, Square, Trash2, VenetianMask, Code2, SlidersHorizontal } from 'lucide-react';
import { usePrivacy } from '../utils/usePrivacy';
import { isAdultMedia, isSensitiveTitle } from '../utils/adultContent';
import { EMERGENCY_BLUR_KEY_LABEL } from '../utils/emergencyBlur';
import { setAdultVisualBlurred, useAdultMode } from '../utils/useAdultMode';
import { useIsDeveloper } from '../utils/ExperienceModeContext';
import { SearchScopePicker } from './SearchScopePicker';
import { LiveScopeChoice, LiveSearchBar } from './live/LiveSearchBar';
import { LIVE_CHIPS, livePlaceholder, scopeOf, type LiveScope } from './live/liveSearch';
import { useLiveSuggestions } from './live/useLiveSuggestions';
import { useLiveBeta } from '../utils/useLiveBeta';
import type { LiveChannel, LiveKind } from '../types/live';
import { useSessionPick } from './search/useSessionPick';
import { describePick, setSessionPick } from './search/sessionSources';
import type {
  EntitySuggestion,
  ExactMedia,
  SearchCategory,
  SearchHistoryEntry,
  SearchOptions,
  SearchSuggestion,
} from '../types/api';
import { SearchSuggestions } from './SearchSuggestions';
import { blockOrder, suggestionRows, type SuggestionRow, type SuggestionRowKind } from '../utils/suggestionLayout';
import { categoryPlaceholder, categoryScope, SEARCH_CATEGORIES, wantsEntities, wantsTitles, wantsTrailers } from '../utils/searchCategories';
import { useSessionState } from '../utils/useSessionState';
import type { SavedSearchSummary } from '../../electron/savedSearches';
import { mergeHistoryAndSaved } from '../utils/searchHistoryMerge';
import { ProfileMenu } from './profiles/ProfileMenu';
import { exactFromSuggestion, pickedQueryText } from '../utils/pickedTitle';
import { Button } from './ui';

interface NavbarProps {
  onSearch: (query: string, options?: SearchOptions) => void;
  /** Stops the active search fan-out. */
  onCancelSearch?: () => void;
  /** Fired when the query is cleared via the clear button or Esc. */
  onClearSearch?: () => void;
  /** Clears active search results from screen. */
  onClearResults?: () => void;
  /** Whether search results are currently active on screen. */
  hasSearchResults?: boolean;
  /**
   * A torrent was picked from disk, so the app can open its page.
   *
   * The Navbar runs the dialog rather than the parent, because the control
   * lives here and a press that has to travel up before it can open a file
   * would show its spinner in the wrong place.
   */
  onTorrentPicked?: (infoHash: string) => void;
  /** A picked file that could not be read, said where the press happened. */
  onTorrentPickFailed?: (message: string) => void;
  isSearching?: boolean;
  /** Fired when the scope picker closes having changed the scope. */
  onScopeChange?: () => void;
  onOpenInspector?: () => void;
  /** Opens quick settings over the current screen (Ctrl+Shift+,). */
  onOpenQuickSettings?: () => void;
  /**
   * The query the app believes is running, when it was not typed here.
   *
   * The box used to hold its own text and nothing else, so a search started
   * anywhere else left it showing the previous one: pressing "Search title" on
   * *Avengers: Age of Ultron* ran the right search and the bar still read
   * "Avengers". The results were right and the one visible statement of what
   * had been asked was wrong — which is worse than either alone, because it is
   * the thing a user checks when the results surprise them.
   *
   * Not fully controlled: typing must stay local so every keystroke does not
   * re-render the app. This is the app *telling* the box what it just ran.
   */
  externalQuery?: string;
  /** Reopens a search kept with Save results. */
  onOpenSavedSearch?: (id: string) => void;
  /** Whether the current screen is a content-browsing context where the adult blur toggle is relevant. */
  contentContext?: boolean;
  /** A person or company picked from the dropdown: show their films and series (in the selected roles). */
  onOpenEntity?: (entity: EntitySuggestion, categories: SearchCategory[]) => void;
  /**
   * Enter with only people or studio categories selected. Not a title search:
   * a category never falls back to one.
   */
  onSearchPeople?: (query: string, categories: SearchCategory[]) => void;
  /**
   * Enter with the Trailers chip selected. Not a title search:
   * discovers promotional videos directly.
   */
  onSearchTrailers?: (query: string, categories: SearchCategory[]) => void;
  /** The Live screen is open: the box and the scope are that screen's. */
  live?: boolean;
  /** Enter with the TV channels or Radio chip: opens the Live screen on that search. */
  onSearchLive: (text: string, scope: LiveScope) => void;
  /** A channel picked from the dropdown; `list` is what next and previous move through. */
  onPlayChannel: (channel: LiveChannel, list: LiveChannel[]) => void;
}

/**
 * Long enough to coalesce a burst of keystrokes, short enough to feel live.
 *
 * Was 250 ms, chosen when the main process answered a whole fan-out per call
 * and every request was worth suppressing. Two things changed underneath it:
 * the reply is now answered from cache with no I/O, and a superseded fan-out is
 * aborted rather than run to completion. So the debounce no longer has to pay
 * for itself in avoided requests, and 250 ms of deliberate stillness at the
 * front of a 300–900 ms round trip is a third of the delay this work exists to
 * remove.
 */
const SUGGEST_DEBOUNCE_MS = 110;

/**
 * Below this the box shows history rather than titles.
 *
 * One character is enough to ask — the brief asks for rows after the first one
 * or two — and the main process narrows a single-character query to Cinemeta
 * alone rather than fanning out three ways for a list nothing can rank.
 */
const SUGGEST_MIN_LENGTH = 1;

export const Navbar: React.FC<NavbarProps> = ({
  onSearch,
  onCancelSearch,
  onClearSearch,
  onClearResults,
  hasSearchResults = false,
  onTorrentPicked,
  onTorrentPickFailed,
  isSearching = false,
  onScopeChange,
  onOpenInspector,
  onOpenQuickSettings,
  externalQuery,
  onOpenSavedSearch,
  contentContext = true,
  onOpenEntity,
  onSearchPeople,
  onSearchTrailers,
  live = false,
  onSearchLive,
  onPlayChannel,
}) => {
  const isDeveloper = useIsDeveloper();
  const [query, setQuery] = useState('');
  const { active: incognito, setActive: setIncognito } = usePrivacy();
  const adult = useAdultMode();
  const sessionPick = useSessionPick();
  const [showTorrentAttachment, setShowTorrentAttachment] = useState(false);

  useEffect(() => {
    const update = () => {
      window.cloudstream
        ?.getSetting('show_torrent_attachment', 'false')
        .then((val) => setShowTorrentAttachment(val === 'true'));
    };
    update();
    const handleSettingsChanged = (e: Event) => {
      const custom = e as CustomEvent<{ key?: string; value?: unknown }>;
      if (!custom.detail || custom.detail.key === 'show_torrent_attachment') {
        update();
      }
    };
    window.addEventListener('cs3:settings-changed', handleSettingsChanged);
    return () => window.removeEventListener('cs3:settings-changed', handleSettingsChanged);
  }, []);

  /**
   * Adopts a query the app started elsewhere.
   *
   * Guarded on the previous *external* value rather than on `query`, so a user
   * who edits the box after such a search keeps their edit — re-syncing on
   * every render would fight their typing.
   */
  const lastExternal = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (externalQuery === undefined) return;
    if (externalQuery === lastExternal.current) return;
    lastExternal.current = externalQuery;
    setQuery(externalQuery);
  }, [externalQuery]);

  const [suggestions, setSuggestions] = useState<SearchSuggestion[]>([]);
  const [entities, setEntities] = useState<EntitySuggestion[]>([]);
  const [history, setHistory] = useState<SearchHistoryEntry[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestLoading, setSuggestLoading] = useState(false);
  /**
   * The highlighted row by identity, not position: people land above titles
   * a moment after them, and an index would then point at another row.
   */
  const [highlightedKey, setHighlightedKey] = useState<string | null>(null);
  /** The category chips. Kept for the session, so a search for directors stays one until changed. */
  const [categories, setCategories] = useSessionState<SearchCategory[]>('navbar.searchCategories', []);
  const inputRef = useRef<HTMLInputElement | null>(null);
  /** TV channels and Radio: with one of them on, the box searches those and no titles. */
  const [liveOn] = useLiveBeta();
  const [chosenKinds, setLiveKinds] = useSessionState<LiveKind[]>('navbar.liveKinds', []);
  const liveKinds = useMemo(() => (liveOn ? chosenKinds : []), [liveOn, chosenKinds]);
  const forLive = liveKinds.length > 0;
  const liveRows = useLiveSuggestions(live ? '' : query, liveKinds);

  const [saved, setSaved] = useState<SavedSearchSummary[]>([]);

  const refreshHistory = useCallback(() => {
    window.cloudstream?.getSearchHistory().then(setHistory);
    window.cloudstream?.listSavedSearches?.().then((list) => setSaved(list ?? []));
  }, []);

  useEffect(() => refreshHistory(), [refreshHistory]);

  useEffect(() => {
    const handleFocusSearch = () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    };
    window.addEventListener('cs3:focus-navbar-search', handleFocusSearch);
    return () => window.removeEventListener('cs3:focus-navbar-search', handleFocusSearch);
  }, []);

  const mergedHistory = useMemo(() => {
    const list = mergeHistoryAndSaved(history, saved);
    if (adult.allowed) return list;
    return list.filter((entry) => !isSensitiveTitle(entry.query));
  }, [history, saved, adult.allowed]);

  const trimmedQuery = query.trim();
  const displayHistory = useMemo(() => {
    if (!trimmedQuery) {
      return mergedHistory.slice(0, 15);
    }
    const lower = trimmedQuery.toLowerCase();
    return mergedHistory
      .filter((entry) => entry.query.toLowerCase().includes(lower))
      .slice(0, 8);
  }, [mergedHistory, trimmedQuery]);

  const visibleSuggestions = useMemo(() => {
    if (!wantsTitles(categories)) return [];
    if (adult.allowed) return suggestions;
    return suggestions.filter(
      (s) =>
        !isAdultMedia(
          {
            adult: s.adult,
            title: s.title,
            originalTitle: s.originalTitle,
            type: s.type,
            genres: s.genres,
            plot: s.plot,
            sources: s.sources,
          },
          adult.adultProviders
        )
    );
  }, [suggestions, adult.allowed, adult.adultProviders, categories]);

  /**
   * Fetches suggestions for the current query, debounced.
   *
   * The request counter is what keeps the dropdown honest: catalogues answer
   * out of order, and a slow reply for "spid" landing after a fast one for
   * "spider man" would otherwise replace the right list with a stale one.
   */
  const requestId = useRef(0);
  /**
   * The query the rows on screen belong to.
   *
   * A ref rather than state because the push listener below is mounted once and
   * must read the *current* query without being torn down and rebuilt on every
   * keystroke — the same arrangement `DetailView` uses for late metadata.
   */
  const activeQuery = useRef('');
  /** The chips the rows on screen were asked for, for the same reason. */
  const activeScope = useRef('');

  useEffect(() => {
    const trimmed = forLive ? '' : query.trim();
    activeQuery.current = trimmed;
    activeScope.current = categoryScope(categories);

    if (trimmed.length < SUGGEST_MIN_LENGTH) {
      setSuggestions([]);
      setEntities([]);
      setSuggestLoading(false);
      return;
    }

    const id = ++requestId.current;

    const timer = window.setTimeout(async () => {
      const response = await window.cloudstream?.suggestTitles(trimmed, categories);
      if (id !== requestId.current) return;

      /**
       * Rows are only ever *replaced*, never blanked while more are coming.
       *
       * The reply is the instant answer — this query's cached rows, or a
       * shorter query's re-filtered — and for a query nothing has seen before
       * it is legitimately empty. Clearing the list on that would make the
       * dropdown flash empty between every word, so the previous rows stay put
       * until the catalogues answer with better ones.
       */
      if (response?.suggestions?.length) setSuggestions(response.suggestions);
      // People are replaced outright: a name that stopped matching must go.
      setEntities(response?.entities ?? []);
      // Only claim to be finished when the main process says it is. An empty
      // instant answer with `done: false` is work in progress, not a result.
      setSuggestLoading(!response?.done);
    }, SUGGEST_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [query, categories, forLive]);

  /**
   * Catalogues landing behind the instant answer.
   *
   * Mounted once. The guard is on the query rather than on a request id because
   * the fan-out lives in the main process and outlives this effect's closure —
   * exactly the guard `metadata:extendedUpdate` needs, for the same reason.
   */
  useEffect(() => {
    const dispose = window.cloudstream?.onSuggestionUpdate?.((update) => {
      if (update.query !== activeQuery.current || (update.scope ?? '') !== activeScope.current) return;
      setSuggestions(update.suggestions);
      setEntities(update.entities ?? []);
      if (update.done) setSuggestLoading(false);
    });
    return () => dispose?.();
  }, []);

  // A fresh query means the previous highlight points at a different row.
  useEffect(() => setHighlightedKey(null), [query, categories, liveKinds]);

  const runSearch = useCallback(
    (text: string, exact?: ExactMedia) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      // A pinned search keeps its year on show: the box reads "Dashavatar 2008",
      // not the bare title, while providers are still asked for the title.
      setQuery(exact ? pickedQueryText(trimmed, exact.year) : trimmed);
      setSuggestOpen(false);
      setHighlightedKey(null);
      inputRef.current?.blur();
      onSearch(trimmed, exact ? { exact } : undefined);
      /**
       * Re-read on the next tick, not after a guessed delay.
       *
       * This used to wait 300 ms and hope the main process had recorded the
       * query by then. Once searches became streaming that stopped being true —
       * recording happened on completion, seconds later — so the list the user
       * opened was always missing the search they had just run, which looks
       * exactly like the order being wrong. The query is now recorded when the
       * search opens, so this only has to outlast the IPC round trip.
       */
      window.setTimeout(refreshHistory, 0);
    },
    [onSearch, refreshHistory]
  );

  // The result counts arrive when each search finishes.
  useEffect(() => {
    const dispose = window.cloudstream?.onSearchUpdate?.((snapshot) => {
      if (snapshot.done) refreshHistory();
    });
    return () => dispose?.();
  }, [refreshHistory]);

  /**
   * Picking a row is a choice of *work*, not a shortcut for typing its name.
   *
   * Searching the suggestion's title text put the franchise straight back:
   * choosing "Spider-Man: No Way Home" returned every Spider-Man film, so the
   * pick achieved nothing beyond fixing a typo. The identity travels with the
   * query instead, and the results honour it.
   */
  const pickSuggestion = useCallback(
    (suggestion: SearchSuggestion) => {
      // Every row the catalogues returned, hidden ones included: a namesake the
      // viewer cannot see still makes a year-less provider row ambiguous.
      runSearch(suggestion.title, exactFromSuggestion(suggestion, suggestions));
    },
    [runSearch, suggestions]
  );

  const pickEntity = useCallback(
    (entity: EntitySuggestion) => {
      setSuggestOpen(false);
      setHighlightedKey(null);
      inputRef.current?.blur();
      onOpenEntity?.(entity, categories);
    },
    [onOpenEntity, categories]
  );

  /**
   * Enter or the Search button. With only people or studio chips selected it
   * looks those up instead of searching titles: a category never quietly
   * becomes a title search.
   */
  const submit = useCallback(
    (text: string) => {
      const trimmed = text.trim();
      if (!trimmed) return;
      if (forLive) {
        setSuggestOpen(false);
        setHighlightedKey(null);
        onSearchLive(trimmed, scopeOf(liveKinds));
        return;
      }
      if (wantsTrailers(categories) && onSearchTrailers) {
        setSuggestOpen(false);
        setHighlightedKey(null);
        inputRef.current?.blur();
        onSearchTrailers(trimmed, categories);
        return;
      }
      if (wantsTitles(categories) || !onSearchPeople) {
        runSearch(trimmed);
        return;
      }
      setSuggestOpen(false);
      setHighlightedKey(null);
      inputRef.current?.blur();
      onSearchPeople(trimmed, categories);
    },
    [categories, forLive, liveKinds, onSearchLive, onSearchPeople, onSearchTrailers, runSearch]
  );

  const pickChannel = (channel: LiveChannel) => {
    setSuggestOpen(false);
    setHighlightedKey(null);
    inputRef.current?.blur();
    onPlayChannel(channel, liveRows.channels);
  };

  // Without a handler there is nowhere to open a person, so none are offered.
  const visibleEntities = onOpenEntity && wantsEntities(categories) ? entities : [];
  const historyFirst = trimmedQuery.length < SUGGEST_MIN_LENGTH;
  const order = useMemo<SuggestionRowKind[]>(() => (forLive ? ['channel'] : blockOrder(historyFirst)), [forLive, historyFirst]);
  const orderedRows = suggestionRows(order, {
    history: displayHistory.length,
    entity: visibleEntities.length,
    suggestion: visibleSuggestions.length,
    channel: liveRows.channels.length,
  });
  const keyOf = (row: SuggestionRow): string =>
    row.kind === 'channel'
      ? `c:${liveRows.channels[row.index]?.url}`
      : row.kind === 'entity'
      ? `e:${visibleEntities[row.index]?.id}`
      : row.kind === 'suggestion'
        ? `s:${visibleSuggestions[row.index]?.url}|${visibleSuggestions[row.index]?.title}`
        : `h:${displayHistory[row.index]?.query}`;
  const rowKeys = orderedRows.map(keyOf);
  const highlightedIndex = highlightedKey ? rowKeys.indexOf(highlightedKey) : -1;
  const setHighlightedIndex = (index: number) => setHighlightedKey(rowKeys[index] ?? null);

  const handleClear = useCallback(() => {
    setQuery('');
    lastExternal.current = '';
    setSuggestOpen(false);
    setHighlightedKey(null);
    inputRef.current?.focus();
    onClearSearch?.();
    if (isSearching) {
      onCancelSearch?.();
    }
  }, [isSearching, onClearSearch, onCancelSearch]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (suggestOpen) {
        setSuggestOpen(false);
        setHighlightedKey(null);
      } else if (query) {
        handleClear();
      } else if (isSearching) {
        onCancelSearch?.();
      }
      return;
    }

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (orderedRows.length === 0) return;
      e.preventDefault();
      setSuggestOpen(true);
      const step = e.key === 'ArrowDown' ? 1 : -1;
      const next = highlightedIndex + step;
      setHighlightedIndex(next < -1 ? orderedRows.length - 1 : next >= orderedRows.length ? -1 : next);
      return;
    }

    if (e.key === 'Enter') {
      const row = orderedRows[highlightedIndex];
      if (row) {
        // Enter on a highlighted row is the same commitment as clicking it, so
        // it carries the same identity rather than degrading to a text search.
        if (row.kind === 'channel') {
          pickChannel(liveRows.channels[row.index]);
        } else if (row.kind === 'suggestion') {
          pickSuggestion(visibleSuggestions[row.index]);
        } else if (row.kind === 'entity') {
          pickEntity(visibleEntities[row.index]);
        } else {
          const entry = displayHistory[row.index];
          if (entry?.isSaved && entry.savedId && onOpenSavedSearch) {
            setSuggestOpen(false);
            onOpenSavedSearch(entry.savedId);
          } else if (entry) {
            runSearch(entry.query);
          }
        }
        return;
      }
      submit(query);
    }
  };

  const [picking, setPicking] = useState(false);

  const pickTorrent = useCallback(async () => {
    setPicking(true);
    try {
      const result = await window.cloudstream?.pickTorrentFiles?.();
      // A cancelled dialog is not a failure and must not report one.
      if (result?.cancelled) return;
      if (!result?.ok) {
        onTorrentPickFailed?.(result?.error ?? 'That file could not be opened.');
        return;
      }
      const opened = (result.results ?? []).filter((row) => row.ok && row.infoHash);
      if (opened.length === 0) {
        onTorrentPickFailed?.(
          (result.results ?? [])[0]?.error ?? 'That was not a readable .torrent file.'
        );
        return;
      }
      // The last one opened wins the page; the rest are imported and reachable.
      onTorrentPicked?.(opened[opened.length - 1].infoHash!);
    } finally {
      setPicking(false);
    }
  }, [onTorrentPicked, onTorrentPickFailed]);

  const showAdultBlurControl =
    adult.allowed &&
    contentContext &&
    (adult.visibleAdultCount > 0 || !adult.blurred || adult.adultProviders.size > 0);

  return (
    <header className={`navbar${incognito ? ' navbar--incognito' : ''}`}>
      {/* Search Input Bar */}
      {live ? <LiveSearchBar /> : <div className="search-bar">
        {isSearching ? (
          <Loader2 size={18} className="search-icon spin" style={{ color: 'var(--accent-light)' }} />
        ) : (
          <Search size={18} className="search-icon" />
        )}
        <input
          ref={inputRef}
          type="text"
          className="search-input"
          placeholder={
            (forLive ? livePlaceholder(scopeOf(liveKinds)) : categoryPlaceholder(categories)) ??
            (incognito ? "Search — incognito, searches aren't saved" : 'Search titles, people, or paste a link')
          }
          aria-label="Search movies, shows and anime"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          onFocus={() => {
            setSuggestOpen(true);
            refreshHistory();
          }}
          onBlur={() => setSuggestOpen(false)}
          role="combobox"
          aria-expanded={suggestOpen}
          aria-autocomplete="list"
        />

        {/* The chips in force, said where the search is typed, so a filter is never invisible. */}
        {forLive && (
          <button
            type="button"
            className="search-bar__scope"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setLiveKinds([])}
            title="Searching live channels. Click to search titles."
            aria-label={`Searching ${LIVE_CHIPS.filter((c) => liveKinds.includes(c.kind)).map((c) => c.label).join(', ')}. Clear`}
          >
            {LIVE_CHIPS.filter((c) => liveKinds.includes(c.kind)).map((c) => c.label).join(' · ')}
            <X size={12} aria-hidden />
          </button>
        )}
        {categories.length > 0 && (
          <button
            type="button"
            className="search-bar__scope"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setCategories([])}
            title="Searching only these. Click to search everything."
            aria-label={`Searching ${SEARCH_CATEGORIES.filter((c) => categories.includes(c.id)).map((c) => c.label).join(', ')}. Clear`}
          >
            {SEARCH_CATEGORIES.filter((c) => categories.includes(c.id)).map((c) => c.label).join(' · ')}
            <X size={12} aria-hidden />
          </button>
        )}

        {query.length > 0 && (
          <Button
            variant="ambient"
            iconOnly
            icon={X}
            className="search-bar__clear"
            onMouseDown={(e) => {
              // Keep focus on the input so typing or clearing feels instant
              e.preventDefault();
            }}
            onClick={handleClear}
            title="Clear search (Esc)"
            aria-label="Clear search"
          />
        )}

        {showTorrentAttachment && !query.trim() && !isSearching && (
          <button
            type="button"
            onClick={() => void pickTorrent()}
            disabled={picking}
            className="search-bar__attach"
            title="Open a .torrent file"
            aria-label="Open a torrent file"
          >
            {picking ? <Loader2 size={16} className="spin" /> : <Paperclip size={16} />}
          </button>
        )}

        {hasSearchResults && onClearResults && !isSearching && (
          <Button
            size="compact"
            variant="ambient"
            icon={Trash2}
            onClick={onClearResults}
              className="search-bar__clear-results-btn"
            title="Clear these results"
          >
            Clear
          </Button>
        )}

        {isSearching ? (
          <button
            type="button"
            onClick={onCancelSearch}
            className="btn search-bar__stop-btn"
            title="Stop searching"
            aria-label="Stop search"
          >
            <Square size={11} fill="currentColor" />
            <span>Stop</span>
          </button>
        ) : (
          <Button size="compact" variant="prominent" icon={Search} onClick={() => submit(query)}>
            Search
          </Button>
        )}

        <SearchSuggestions
          open={suggestOpen}
          suggestions={visibleSuggestions}
          entities={visibleEntities}
          history={displayHistory}
          order={order}
          categories={categories}
          onCategoriesChange={setCategories}
          chipsEnabled={Boolean(onOpenEntity)}
          loading={forLive ? liveRows.loading : suggestLoading}
          liveKinds={liveOn ? liveKinds : null}
          onLiveKindsChange={setLiveKinds}
          channels={liveRows.channels}
          onPickChannel={pickChannel}
          highlightedIndex={highlightedIndex}
          onHighlight={setHighlightedIndex}
          onPickSuggestion={pickSuggestion}
          onPickEntity={pickEntity}
          onPickHistory={(entry) => {
            if (entry.isSaved && entry.savedId && onOpenSavedSearch) {
              setSuggestOpen(false);
              onOpenSavedSearch(entry.savedId);
            } else {
              runSearch(entry.query);
            }
          }}
          onRunFreshSearch={(text) => runSearch(text)}
          onRemoveHistory={async (entry) => {
            if (entry.savedId) {
              await window.cloudstream?.removeSavedSearch?.(entry.savedId);
            }
            const nextHistory = await window.cloudstream?.removeSearchHistory(entry.query);
            setHistory(nextHistory ?? []);
            const nextSaved = await window.cloudstream?.listSavedSearches?.();
            setSaved(nextSaved ?? []);
          }}
          onClearHistory={async () => {
            await window.cloudstream?.clearSearchHistory();
            const savedList = await window.cloudstream?.listSavedSearches?.();
            if (savedList && savedList.length > 0) {
              for (const item of savedList) {
                await window.cloudstream?.removeSavedSearch?.(item.id);
              }
            }
            setHistory([]);
            setSaved([]);
          }}
        />
      </div>}

      {/* Right-side navigation controls */}
      <div className="navbar__actions">
        {/* Sources picked with "Search with" for this run of the app only.
            Shown here so the saved scope's label never hides a narrower search. */}
        {sessionPick && !live && (
          <span className="session-pick" title={`Searches use only: ${sessionPick.join(', ')}. Resets when CS3 restarts.`}>
            <span className="session-pick__label">Searching {describePick(sessionPick)}</span>
            <button
              type="button"
              className="session-pick__clear"
              aria-label="Stop searching only these sources"
              onClick={() => setSessionPick(null)}
            >
              <X size={12} />
            </button>
          </span>
        )}

        {/* Source Scope Selector */}
        {live ? <LiveScopeChoice /> : <SearchScopePicker onScopeChange={onScopeChange} />}

        {/* Subtle divider between search-scoping and session/profile controls */}
        <div className="navbar__divider" aria-hidden="true" />

        {/* Contextual Adult Content Blur / Privacy toggle */}
        {showAdultBlurControl && (
          <button
            type="button"
            onClick={() => void setAdultVisualBlurred(!adult.blurred)}
            className={`btn navbar-adult-blur-btn${
              adult.blurred ? ' navbar-adult-blur-btn--blurred' : ' navbar-adult-blur-btn--revealed'
            }`}
            aria-pressed={!adult.blurred}
            title={
              adult.blurred
                ? `Adult content posters are blurred for privacy. Click to unblur for this session (or press ${EMERGENCY_BLUR_KEY_LABEL} anywhere).`
                : `Adult content posters are visible for this session. Click to blur them immediately (or press ${EMERGENCY_BLUR_KEY_LABEL} anywhere).`
            }
          >
            {adult.blurred ? <Eye size={14} /> : <EyeOff size={14} />}
            <span>{adult.blurred ? 'Unblur' : 'Blur'}</span>
          </button>
        )}

        {/* Incognito mode toggle */}
        <button
          type="button"
          onClick={() => setIncognito(!incognito)}
          className={`btn navbar__incognito${incognito ? ' navbar__incognito--on' : ' btn-secondary'}`}
          aria-pressed={incognito}
          title={
            incognito
              ? 'Incognito is active (Ctrl+Shift+N) — history, progress and searches aren’t saved. Click to exit'
              : 'Incognito mode (Ctrl+Shift+N) — browse without saving history or searches'
          }
          aria-label={incognito ? 'Leave incognito' : 'Go incognito'}
        >
          <VenetianMask size={16} className="navbar__incognito-icon" />
          {incognito && <span className="navbar__incognito-dot" aria-hidden />}
          <span className="navbar__incognito-label">Incognito</span>
        </button>

        {/* Developer UI Inspector trigger (developer mode only) */}
        {isDeveloper && onOpenInspector && (
          <Button
            variant="ambient"
            iconOnly
            icon={Code2}
              className="navbar-control-btn navbar-inspector-btn"
            onClick={onOpenInspector}
            title="Open Developer Inspector Drawer"
            aria-label="Open Developer Inspector"
          />
        )}

        {/* Subtitles, playback, appearance and privacy without leaving the screen. */}
        {onOpenQuickSettings && (
          <Button
            variant="ambient"
            iconOnly
            icon={SlidersHorizontal}
            className="navbar-control-btn navbar-quick-settings-btn"
            onClick={onOpenQuickSettings}
            title="Quick settings (Ctrl+Shift+,)"
            aria-label="Quick settings"
          />
        )}

        {/* Viewer Profile switcher & settings */}
        <ProfileMenu />
      </div>
    </header>
  );
};
