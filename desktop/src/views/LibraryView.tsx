import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Chip } from '../components/ui';
import { useSessionState } from '../utils/useSessionState';
import type { ResumeTarget } from '../types/player';
import { savedPlaybackTarget, savedSourceName } from '../utils/savedPlayback';
import { faceOf, groupSavedTitles, playbacksOf } from '../utils/savedTitles';
import { providerFromAddress } from '../utils/originName';
import { useTitleInteractions } from '../components/useTitleInteractions';
import { badgeLabel, badgeTooltip, cardStateFor, primaryBadge } from '../utils/cardState';
import { EmptyState } from '../components/EmptyState';
import { PlayedSourcePanel } from '../components/library/PlayedSourcePanel';
import { SavedSourcesList } from '../components/library/SavedSourcesList';
import { SavedSearchesList } from '../components/library/SavedSearchesList';
import { ScreenSearch, ScreenSearchNoMatches } from '../components/ScreenSearch';
import { useScreenSearch } from '../utils/useScreenSearch';
import { Button, Dialog, DialogActions, Menu, Select, SelectionToolbar, SelectMark } from '../components/ui';
import { useListSelection } from '../utils/listSelection';
import { useFlash } from '../utils/useFlash';
import { matchesScreenQuery } from '../utils/screenSearch';
import type { PlayedSource, SavedPlayback } from '../types/library';
import type { TorrentResult } from '../types/torrent';
import {
  Trash2,
  X,
  Star,
  Clock,
  Play,
  Library as LibraryIcon,
  BookmarkCheck,
  Search,
  RotateCw,
  Database,
  ExternalLink,
  Check,
  CheckSquare,
} from 'lucide-react';
import type { SearchResponse } from '../types/api';
import { BUCKET_LABELS, BUCKET_ORDER, TvType } from '../types/api';
import type { LibraryEntry, WatchProgress, WatchStatus } from '../../electron/cs3/libraryStore';
import type { Bookmark } from '../../electron/cs3/bookmarkStore';
import { playbackSourceKey } from '../../electron/cs3/bookmarkStore';
import { Poster } from '../components/Poster';
import { useAdultMode } from '../utils/useAdultMode';
import { isAdultMedia } from '../utils/adultContent';

/**
 * The user's own library, built from what they actually watched.
 *
 * This view previously displayed two hardcoded titles with stock photography —
 * the same entries for every user, regardless of what they had ever opened.
 * Everything here now comes from recorded watch state.
 */

interface LibraryViewProps {
  onSelectMedia: (item: SearchResponse) => void;
  /** Plays a library title: its remembered episode, source and position. */
  onResume?: (target: ResumeTarget) => void;
  /**
   * Plays a source the library had saved as working.
   *
   * The panel resolves it — reusing the stored link or re-resolving a dead one —
   * and hands back a live source; playing it is App's job because that is where
   * the player lives.
   */
  onPlaySavedSource?: (source: TorrentResult, record: PlayedSource) => void;
  /** Re-runs the search a saved page was originally found by. */
  onSearch?: (query: string) => void;
  /**
   * Somewhere to go from an empty bucket.
   *
   * A library with nothing in it is the *first* screen a new user reaches here,
   * and reporting emptiness without offering the action that ends it leaves them
   * exactly where they were.
   */
  onBrowse?: () => void;
  /** Reopens a saved search on the search screen. */
  onOpenSavedSearch?: (id: string) => void;
}

/**
 * Two different questions, so two views.
 *
 * The buckets answer "what am I watching" and collapse every provider's copy of
 * a title into one entry — deliberately, since watch progress belongs to the
 * film and not to whoever served it. Saved pages answer "take me back to the
 * exact page I was on", which needs the opposite: the specific address, from
 * the specific provider. Neither can be expressed as a bucket of the other.
 */
type LibraryMode = 'watching' | 'saved' | 'searches';

const BUCKETS: Array<{ status: WatchStatus; label: string }> = BUCKET_ORDER.map((status) => ({
  status,
  label: BUCKET_LABELS[status],
}));

/**
 * Resolves an addressable URL for a shelf entry.
 *
 * Entries collapse every provider URL seen for a title. If `entry.urls` is
 * empty (e.g. non-reopenable links handle), fall back to known source addresses,
 * or construct a synthetic library URI (`cs3ext://<Provider>/<Title>`) so the
 * card click never fails silently.
 */
function resolveEntryUrl(entry: LibraryEntry): string {
  if (entry.urls?.[0]) return entry.urls[0];
  if (entry.sourceAddresses?.[0]) return entry.sourceAddresses[0];
  const provider = entry.metadata?.provider ?? 'Library';
  return `cs3ext://${encodeURIComponent(provider)}/${encodeURIComponent(entry.key || entry.title)}`;
}

/** What a shelf entry is found by: the names it goes by and what it is. */
const entryMatches = (entry: LibraryEntry, query: string) =>
  matchesScreenQuery(query, [
    entry.title,
    entry.originalTitle,
    entry.year,
    entry.type,
    entry.genres,
    BUCKETS.find((bucket) => bucket.status === entry.status)?.label,
  ]);

/** A saved page is also found by where it came from and what found it. */
const bookmarkMatches = (bookmark: Bookmark, query: string) =>
  matchesScreenQuery(query, [
    bookmark.title,
    bookmark.year,
    bookmark.type,
    bookmark.genres,
    bookmark.origin.provider,
    bookmark.origin.extensionName,
    bookmark.origin.repositoryName,
    bookmark.origin.searchQuery,
    bookmark.origin.imdbId,
  ]);

function formatWatched(progress: WatchProgress | undefined): string | null {
  if (!progress || progress.durationSeconds <= 0) return null;
  const percent = Math.round((progress.positionSeconds / progress.durationSeconds) * 100);
  const remaining = Math.max(0, progress.durationSeconds - progress.positionSeconds);
  const minutes = Math.round(remaining / 60);
  return `${percent}% · ${minutes} min left`;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  onSelectMedia,
  onResume,
  onSearch,
  onPlaySavedSource,
  onBrowse,
  onOpenSavedSearch,
}) => {
  /** Every entry in every bucket; the bucket and the find query narrow it on screen. */
  const [allEntries, setAllEntries] = useState<LibraryEntry[]>([]);
  const [query, setQuery] = useScreenSearch('library');
  const searching = query.trim() !== '';
  const adult = useAdultMode();

  const isEntryAdult = useCallback(
    (entry: LibraryEntry) =>
      isAdultMedia(
        {
          title: entry.title,
          type: entry.type,
          apiName: providerFromAddress(entry.urls?.[0] ?? '') ?? entry.metadata?.provider,
          genres: entry.genres,
        },
        adult.adultProviders
      ),
    [adult.adultProviders]
  );

  const isBookmarkAdult = useCallback(
    (bookmark: Bookmark) =>
      isAdultMedia(
        {
          title: bookmark.title,
          type: bookmark.type,
          apiName: bookmark.origin.provider,
          genres: bookmark.genres,
          plot: bookmark.plot,
        },
        adult.adultProviders
      ),
    [adult.adultProviders]
  );

  const [mode, setMode] = useSessionState<LibraryMode>('library.mode', 'watching');
  const [savedSearchCount, setSavedSearchCount] = useState(0);

  useEffect(() => {
    void window.cloudstream?.listSavedSearches?.().then((list) => setSavedSearchCount(list?.length ?? 0));
  }, []);
  const [activeStatus, setActiveStatus] = useSessionState<WatchStatus>('library.status', 'Watching');
  const [savedSearchMatches, setSavedSearchMatches] = useState<number | undefined>(undefined);

  const visibleEntries = useMemo(
    () => (adult.allowed ? allEntries : allEntries.filter((entry) => !isEntryAdult(entry))),
    [allEntries, adult.allowed, isEntryAdult]
  );

  /** Entries the query leaves, across every bucket — what the bucket chips count. */
  const found = useMemo(
    () => (searching ? visibleEntries.filter((entry) => entryMatches(entry, query)) : visibleEntries),
    [visibleEntries, query, searching]
  );
  const entries = useMemo(
    () => found.filter((entry) => entry.status === activeStatus),
    [found, activeStatus]
  );
  const counts = useMemo(() => {
    const tally: Record<string, number> = {};
    for (const entry of found) tally[entry.status] = (tally[entry.status] ?? 0) + 1;
    return tally;
  }, [found]);

  /*
   * Bulk selection (PRD §116), scoped to the bucket and find query on screen:
   * switching bucket or narrowing the query takes hidden titles out of the
   * selection rather than leaving them to be removed unseen.
   */
  const entryKeys = useMemo(() => entries.map((entry) => entry.key), [entries]);
  const selection = useListSelection(entryKeys);
  const { message: bulkStatus, flash: flashBulkStatus } = useFlash<string>(6000);
  const { exit: exitSelection } = selection;
  useEffect(() => {
    if (mode !== 'watching') exitSelection();
  }, [mode, exitSelection]);

  /**
   * Card states for the whole shelf.
   *
   * Queried by each entry's first known provider URL — the aggregator answers
   * the title-keyed halves regardless, and the address-keyed ones for the row
   * that actually has one. Asked for every bucket at once, so neither
   * switching buckets nor typing in the find field asks again.
   */
  const { interactionFor } = useTitleInteractions(
    useMemo(
      () =>
        visibleEntries.map((entry) => ({
          url: entry.urls?.[0] ?? entry.key,
          name: entry.title,
          year: entry.year,
        })),
      [visibleEntries]
    )
  );
  const [progressByKey, setProgressByKey] = useState<Map<string, WatchProgress>>(new Map());
  const [loading, setLoading] = useState(true);

  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  /** Narrows saved pages to one provider — the "only this source" the brief asks for. */
  const [providerFilter, setProviderFilter] = useSessionState<string | null>('library.provider', null);
  const [savedSort, setSavedSort] = useSessionState<'updated' | 'created' | 'title' | 'opened'>(
    'library.savedSort',
    'updated',
  );
  const [bookmarkFacets, setBookmarkFacets] = useState<{ providers: string[] }>({ providers: [] });

  const refreshBookmarks = useCallback(async () => {
    const response = await window.cloudstream?.listBookmarks?.();
    if (!response?.ok) return;
    setBookmarks(response.bookmarks ?? []);
    setBookmarkFacets({ providers: response.facets?.providers ?? [] });
  }, []);

  useEffect(() => {
    void refreshBookmarks();
  }, [refreshBookmarks]);

  /**
   * Reopens a saved page at the exact address it was saved from.
   *
   * `apiName` carries the original provider rather than a placeholder, so the
   * detail page resolves through the same extension it did the first time —
   * which is the whole point of having saved the page rather than the title.
   */
  const openBookmark = (bookmark: Bookmark) => {
    (document.activeElement as HTMLElement)?.blur();
    onSelectMedia({
      name: bookmark.title,
      url: bookmark.mediaUrl,
      apiName: bookmark.origin.provider ?? 'Saved',
      type: (bookmark.type as TvType) ?? TvType.Movie,
      posterUrl: bookmark.posterUrl,
      year: bookmark.year,
    });
  };

  const removeBookmark = async (bookmark: Bookmark) => {
    await window.cloudstream?.removeBookmark?.(bookmark.mediaUrl);
    void refreshBookmarks();
  };

  const removeBookmarkPlayback = async (bookmark: Bookmark, playback: SavedPlayback) => {
    // The last source of a page takes the page with it.
    if (playbacksOf(bookmark).length === 1) return removeBookmark(bookmark);
    const key = playbackSourceKey(playback);
    if (!key) return;
    await window.cloudstream?.removeBookmarkPlayback?.(bookmark.mediaUrl, key);
    void refreshBookmarks();
  };

  const [refreshingKey, setRefreshingKey] = useState<string | null>(null);
  /*
   * Held by key and read from `entries`, so a Refresh inside the dialog shows
   * the refreshed list — holding the entry object kept the pre-refresh copy on
   * screen until the dialog was closed and reopened.
   */
  const [sourcesModalKey, setSourcesModalKey] = useState<string | null>(null);
  const sourcesModalEntry = visibleEntries.find((entry) => entry.key === sourcesModalKey) ?? null;
  const setSourcesModalEntry = (entry: LibraryEntry | null) => setSourcesModalKey(entry?.key ?? null);

  const visibleBookmarks = useMemo(
    () => (adult.allowed ? bookmarks : bookmarks.filter((bookmark) => !isBookmarkAdult(bookmark))),
    [bookmarks, adult.allowed, isBookmarkAdult]
  );

  const shownBookmarks = useMemo(() => {
    const filtered = visibleBookmarks.filter(
      (bookmark) =>
        (!providerFilter || bookmark.origin.provider === providerFilter) &&
        (!searching || bookmarkMatches(bookmark, query)),
    );
    return [...filtered].sort((a, b) => {
      if (savedSort === 'created') return (b.savedAt ?? 0) - (a.savedAt ?? 0);
      if (savedSort === 'title') return a.title.localeCompare(b.title);
      if (savedSort === 'opened') {
        return (b.openCount ?? 0) - (a.openCount ?? 0) || (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0);
      }
      return Math.max(b.updatedAt ?? 0, b.savedAt ?? 0) - Math.max(a.updatedAt ?? 0, a.savedAt ?? 0);
    });
  }, [visibleBookmarks, providerFilter, searching, query, savedSort]);
  const savedGroups = useMemo(() => groupSavedTitles(shownBookmarks), [shownBookmarks]);
  const savedTitleCount = useMemo(() => groupSavedTitles(visibleBookmarks).length, [visibleBookmarks]);

  const refresh = useCallback(async () => {
    if (!window.cloudstream) {
      setLoading(false);
      return;
    }
    setLoading(true);

    setAllEntries(await window.cloudstream.getLibraryEntries());

    // Continue-watching rows are already collapsed to one per title, which is
    // exactly the granularity a poster card needs.
    const resume = await window.cloudstream.getContinueWatching(200);
    setProgressByKey(new Map(resume.map((p) => [p.key, p])));
    setLoading(false);
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const handleRefreshSources = async (entry: LibraryEntry, e?: React.MouseEvent) => {
    e?.stopPropagation();
    if (!window.cloudstream || !entry.urls[0]) return;
    setRefreshingKey(entry.key);
    try {
      await window.cloudstream.refreshLibrarySources?.(
        entry.urls[0],
        entry.title,
        entry.year
      );
      await refresh();
    } finally {
      setRefreshingKey(null);
    }
  };

  const openEntry = (entry: LibraryEntry, e?: React.MouseEvent) => {
    if (e) (e.currentTarget as HTMLElement)?.blur();
    (document.activeElement as HTMLElement)?.blur();
    // Entries collapse every provider URL seen for a title. The first is the one
    // it was originally added from, which is the most likely to still resolve.
    const url = resolveEntryUrl(entry);
    onSelectMedia({
      name: entry.title,
      url,
      // The provider the address names; "Library" is where the viewer found it
      // today, not where it came from.
      apiName: providerFromAddress(url) ?? entry.metadata?.provider ?? 'Library',
      type: entry.type ?? TvType.Movie,
      posterUrl: entry.posterUrl,
      year: entry.year,
    });
  };

  /**
   * Play, not "open": the remembered episode, source and position, straight
   * into the player. The overlay button drew a Play icon and did nothing of
   * its own — the click fell through to the card and opened the page.
   */
  const playEntry = (entry: LibraryEntry, e?: React.MouseEvent) => {
    e?.stopPropagation();
    (document.activeElement as HTMLElement)?.blur();
    const url = resolveEntryUrl(entry);
    if (!onResume) {
      openEntry(entry);
      return;
    }
    onResume({
      title: entry.title,
      year: entry.year,
      mediaUrl: url,
      posterUrl: entry.posterUrl,
      key: entry.key,
      preferRecordedOrigin: true,
    });
  };

  const changeStatus = async (entry: LibraryEntry, status: WatchStatus) => {
    await window.cloudstream?.setLibraryStatus(entry.key, status);
    refresh();
  };

  const remove = async (entry: LibraryEntry) => {
    await window.cloudstream?.removeLibraryEntry(entry.key);
    refresh();
  };

  /**
   * Applies one change to every selected title and says what happened.
   *
   * Each title answers for itself, so one refusal (a private session, a title
   * removed elsewhere) neither stops the rest nor disappears: the ones that
   * failed stay selected and the line says how many.
   */
  const applyToSelected = async (
    run: (key: string) => Promise<unknown> | undefined,
    done: (count: number) => string
  ) => {
    const keys = [...selection.selected];
    if (keys.length === 0) return;
    const outcomes = await Promise.all(keys.map((key) => Promise.resolve(run(key)).then(Boolean, () => false)));
    const failed = keys.filter((_, index) => !outcomes[index]);
    const summary = done(keys.length - failed.length);
    flashBulkStatus(
      failed.length === 0
        ? summary
        : `${summary} · ${failed.length} could not be changed and ${failed.length === 1 ? 'is' : 'are'} still selected`
    );
    selection.keepOnly(failed);
    await refresh();
  };
  const titlesWord = (count: number) => `${count} ${count === 1 ? 'title' : 'titles'}`;
  const removeSelected = () =>
    applyToSelected(
      (key) => window.cloudstream?.removeLibraryEntry(key),
      (count) => `Removed ${titlesWord(count)} from the library`
    );
  const moveSelected = (status: WatchStatus) =>
    applyToSelected(
      (key) => window.cloudstream?.setLibraryStatus(key, status),
      (count) => `Moved ${titlesWord(count)} to ${BUCKETS.find((bucket) => bucket.status === status)?.label ?? status}`
    );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <div className="screen-head">
        <div className="screen-head__titles">
          <h2 className="screen-head__title">Library</h2>
        </div>
        <ScreenSearch
          label={mode === 'searches' ? 'saved searches' : mode === 'saved' ? 'saved pages' : 'library'}
          value={query}
          onChange={setQuery}
          matches={
            mode === 'searches'
              ? savedSearchMatches
              : mode === 'saved'
                ? savedGroups.length
                : loading
                  ? undefined
                  : entries.length
          }
          hint={
            mode === 'searches'
              ? 'queries'
              : mode === 'saved'
                ? 'titles, years, genres and where each page came from'
                : 'titles, original titles, years, types and genres'
          }
        />
      </div>

      <nav className="view-tabs" role="tablist" aria-label="Library sections">
        <button type="button" role="tab" aria-selected={mode === 'watching'} className={'view-tab' + (mode === 'watching' ? ' view-tab--on' : '')} onClick={() => setMode('watching')}>
          <LibraryIcon size={14} /> Watching
        </button>
        <button type="button" role="tab" aria-selected={mode === 'saved'} className={'view-tab' + (mode === 'saved' ? ' view-tab--on' : '')} onClick={() => setMode('saved')}>
          <BookmarkCheck size={14} /> Bookmarks{savedTitleCount ? <span className="view-tab__count">{savedTitleCount}</span> : null}
        </button>
        <button type="button" role="tab" aria-selected={mode === 'searches'} className={'view-tab' + (mode === 'searches' ? ' view-tab--on' : '')} onClick={() => setMode('searches')}>
          <Search size={14} /> Saved searches{savedSearchCount ? <span className="view-tab__count">{savedSearchCount}</span> : null}
        </button>
      </nav>

      {mode === 'searches' ? (
        <SavedSearchesList
          onOpen={(id) => onOpenSavedSearch?.(id)}
          onCount={setSavedSearchCount}
          query={query}
          onMatches={setSavedSearchMatches}
          onClearQuery={() => setQuery('')}
        />
      ) : mode === 'saved' ? (
        <SavedPages
          groups={savedGroups}
          isAdult={isBookmarkAdult}
          query={searching ? query : ''}
          onClearQuery={() => setQuery('')}
          providers={bookmarkFacets.providers}
          providerFilter={providerFilter}
          onProviderFilter={setProviderFilter}
          sortBy={savedSort}
          onSortBy={setSavedSort}
          onOpen={openBookmark}
          onRemove={removeBookmark}
          onRemovePlayback={removeBookmarkPlayback}
          onResumePlayback={
            onResume
              ? (bookmark, chosen) => onResume(savedPlaybackTarget(bookmark, chosen ?? bookmark.playback!))
              : undefined
          }
          onSearch={onSearch}
        />
      ) : (
        <>
      <div className="library-buckets">
        <div className="type-tabs" role="tablist" aria-label="Show">
          {BUCKETS.map(({ status, label }) => (
            <button
              key={status}
              type="button"
              role="tab"
              aria-selected={activeStatus === status}
              className={`type-tabs__tab${activeStatus === status ? ' type-tabs__tab--on' : ''}`}
              onClick={() => setActiveStatus(status)}
            >
              {label} <span>{counts[status] ?? 0}</span>
            </button>
          ))}
        </div>
        {!selection.active && entries.length > 0 && (
          <Button
            size="compact"
            variant="ambient"
            icon={CheckSquare}
            className="library-buckets__select"
            onClick={selection.enter}
            title="Select titles to remove or move"
          >
            Select
          </Button>
        )}
      </div>

      {selection.active && (
        <SelectionToolbar
          count={selection.count}
          total={selection.total}
          noun={['title', 'titles']}
          onSelectAll={selection.selectAll}
          onInvert={selection.invert}
          onSelectNone={selection.selectNone}
          onDone={selection.exit}
          onRemove={removeSelected}
          status={bulkStatus}
        >
          <Select
            size="compact"
            aria-label="Move selected titles to"
            value=""
            disabled={selection.count === 0}
            onChange={(event) => {
              if (event.target.value) void moveSelected(event.target.value as WatchStatus);
            }}
            options={[
              { value: '', label: 'Move to…' },
              ...BUCKETS.filter(({ status }) => status !== activeStatus).map(({ status, label }) => ({
                value: status,
                label,
              })),
            ]}
          />
        </SelectionToolbar>
      )}
      {!selection.active && bulkStatus && (
        <p role="status" className="library-status-note">
          {bulkStatus}
        </p>
      )}

      {loading ? (
        <p className="library-loading">Loading…</p>
      ) : searching && entries.length === 0 ? (
        <ScreenSearchNoMatches
          query={query}
          where={BUCKETS.find((bucket) => bucket.status === activeStatus)?.label ?? activeStatus}
          onClear={() => setQuery('')}
          elsewhere={BUCKETS.filter(({ status }) => counts[status]).map(({ status, label }) => ({
            label: `${label} (${counts[status]})`,
            onClick: () => setActiveStatus(status),
          }))}
        />
      ) : entries.length === 0 ? (
        <EmptyState
          icon={LibraryIcon}
          title={`Nothing in ${activeStatus} yet`}
          description="Titles land here automatically as you watch them, and you can move any of them between buckets from the card."
          action={onBrowse ? { label: 'Browse titles', onClick: onBrowse } : undefined}
        />
      ) : (
        <div className="poster-grid">
          {entries.map((entry) => {
            const progress = progressByKey.get(entry.key);
            const watched = formatWatched(progress);
            const percent =
              progress && progress.durationSeconds > 0
                ? (progress.positionSeconds / progress.durationSeconds) * 100
                : 0;

            /*
             * The same card language as every other grid in the app.
             *
             * This screen draws its own markup rather than `PosterCard` — the
             * rows carry a bucket selector, a rating and a stored-source
             * button that a search result does not — so the states are applied
             * by hand here. They come from the same record and the same rule,
             * which is what stops a title looking different on two screens.
             *
             * Addressed by the first provider URL the entry has seen, because
             * that is what `outcome` and source readiness are keyed on; the
             * watch and download halves are keyed on the title and answer for
             * any of them.
             */
            const interaction = interactionFor({ url: entry.urls?.[0] });
            const cardState = cardStateFor(interaction);
            const stateBadge = primaryBadge(cardState);

            const selected = selection.active && selection.isSelected(entry.key);
            return (
              <div
                key={entry.key}
                className={`poster-card library-card${cardState.visited ? ' poster-card--visited' : ''}${
                  selection.active ? ' is-selectable' : ''
                }${selected ? ' is-selected' : ''}`}
              >
                <div
                  className="poster-container"
                  onClick={(e) => (selection.active ? selection.toggle(entry.key) : openEntry(entry, e))}
                >
                  {selection.active && (
                    <SelectMark
                      overlay
                      state={selected}
                      onToggle={() => selection.toggle(entry.key)}
                      label={`Select ${entry.title}`}
                    />
                  )}
                  <Poster
                    src={entry.posterUrl}
                    title={entry.title}
                    sensitive={isEntryAdult(entry)}
                    itemKey={entry.urls?.[0] ?? entry.key}
                  />
                  {entry.type && <span className="poster-badge">{entry.type}</span>}
                  {stateBadge && (
                    <span
                      className={`poster-state poster-state--${stateBadge}`}
                      title={badgeTooltip(stateBadge, interaction)}
                    >
                      <span className="poster-state__label">{badgeLabel(stateBadge)}</span>
                    </span>
                  )}
                  {/* In selection mode a press on the poster selects; Play would start a film. */}
                  {!selection.active && (
                    <div className="poster-overlay">
                      <Button variant="ambient" iconOnly icon={Play} className="play-button-overlay" aria-label={`Play ${entry.title}`} title={progressByKey.get(entry.key) ? 'Resume' : 'Play'} onClick={(e) => playEntry(entry, e)} />
                    </div>
                  )}
                  {/*
                    Remove without entering selection mode, and the saved sources
                    one press away. Both sit on the poster so every card keeps the
                    same height: the sources line under the title used to push the
                    actions row out through the card's border.
                  */}
                  {!selection.active && (
                    <Button variant="ambient" iconOnly icon={X} className="library-card__remove" aria-label={`Remove ${entry.title} from library`} title="Remove from library" onClick={(e) => { e.stopPropagation(); remove(entry); }} />
                  )}
                  {!selection.active && entry.sources && entry.sources.length > 0 && (
                    <button
                      type="button"
                      className="library-card__sources-chip"
                      aria-label={`${entry.sources.length} saved sources for ${entry.title}`}
                      title="View saved sources"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSourcesModalEntry(entry);
                      }}
                    >
                      <Database size={11} aria-hidden /> {entry.sources.length}
                    </button>
                  )}
                  {percent > 0 && (
                    <div className="poster-progress">
                      <div style={{ width: `${Math.min(100, percent)}%` }} />
                    </div>
                  )}
                </div>

                <div className="poster-info">
                  <div className="library-card__identity">
                    <h4 className="poster-title" title={entry.title} onClick={(e) => openEntry(entry, e)}>
                      {entry.title}
                    </h4>
                    <div className="poster-meta library-card__meta-row">
                      <span className="library-card__meta-info">
                        {entry.year && <span>{entry.year}</span>}
                        {entry.userRating != null && (
                          <span>
                            <Star size={11} /> {entry.userRating}
                          </span>
                        )}
                      </span>
                      <span
                        className="library-card__inline-actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <Menu
                          align="end"
                          label={`List status for ${entry.title}`}
                          trigger={(props) => (
                            <Button
                              {...props}
                              variant="ambient"
                              size="compact"
                              icon={BookmarkCheck}
                              iconOnly
                                className="library-card__icon-btn"
                              aria-label={`List status for ${entry.title}: ${BUCKET_LABELS[entry.status]}`}
                              title={`Status: ${BUCKET_LABELS[entry.status]} — click to move`}
                            />
                          )}
                          items={[
                            ...BUCKETS.map(({ status, label }) => ({
                              label,
                              trailing: entry.status === status ? <Check size={13} aria-hidden="true" /> : undefined,
                              onSelect: () => void changeStatus(entry, status),
                            })),
                            {
                              label: refreshingKey === entry.key ? 'Refreshing sources…' : 'Refresh sources',
                              icon: RotateCw,
                              separatorBefore: true,
                              disabled: refreshingKey === entry.key,
                              onSelect: () => void handleRefreshSources(entry),
                            },
                          ]}
                        />
                      </span>
                    </div>
                    {watched && (
                      <div className="poster-resume">
                        <Clock size={11} /> {watched}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Stored sources for one title. */}
      {sourcesModalEntry && (
        <Dialog
          size="lg"
          icon={<Database size={18} />}
          title={`Saved sources — ${sourcesModalEntry.title}`}
          description={`${sourcesModalEntry.sources?.length ?? 0} kept with this title`}
          onClose={() => setSourcesModalEntry(null)}
          footer={
            <DialogActions
              start={
                <Button
                  size="compact"
                  icon={RotateCw}
                  loading={refreshingKey === sourcesModalEntry.key}
                  onClick={() => handleRefreshSources(sourcesModalEntry)}
                  title="Re-check enabled providers and discover newly available sources"
                >
                  {refreshingKey === sourcesModalEntry.key ? 'Refreshing…' : 'Refresh'}
                </Button>
              }
            >
              <Button onClick={() => setSourcesModalEntry(null)}>Close</Button>
              <Button
                variant="prominent"
                icon={ExternalLink}
                // An entry added before its page address was recorded has none;
                // the button used to close the dialog and open nothing.
                disabled={sourcesModalEntry.urls.length === 0}
                title={sourcesModalEntry.urls.length === 0 ? 'No page address was saved for this title' : undefined}
                onClick={() => {
                  openEntry(sourcesModalEntry);
                  setSourcesModalEntry(null);
                }}
              >
                Open media page
              </Button>
            </DialogActions>
          }
        >
          {/* What actually played comes first: it is the answer to the
              question the list below can only guess at. */}
          <div className="played-source__section">
            <h4>The source that played</h4>
            <PlayedSourcePanel
              libraryKey={sourcesModalEntry.key}
              onPlay={(source, record) => {
                setSourcesModalEntry(null);
                onPlaySavedSource?.(source, record);
              }}
            />
          </div>

          <h4 className="played-source__section-heading">Everything found for it</h4>
          <SavedSourcesList
            entry={sourcesModalEntry}
            onPlay={(source, record) => {
              setSourcesModalEntry(null);
              onPlaySavedSource?.(source, record);
            }}
            onOpenPage={() => {
              openEntry(sourcesModalEntry);
              setSourcesModalEntry(null);
            }}
          />
        </Dialog>
      )}
    </div>
  );
};

/**
 * The saved pages list.
 *
 * A list rather than a poster grid: what distinguishes two saved pages is often
 * *where they came from* rather than their artwork — the same film saved from
 * two providers is two entries, and a grid of identical posters would make that
 * look like a bug. The origin chain is therefore on the row, not behind a hover.
 */
/** "Resume S1 · E3" / "Resume 1:02:10" — what a saved playback will do. */
function savedPlaybackLabel(bookmark: Bookmark): string {
  const playback = bookmark.playback;
  if (!playback) return 'Play';
  if (playback.season !== undefined || playback.episode !== undefined) {
    return `Resume S${playback.season ?? 1} · E${playback.episode ?? 1}`;
  }
  const at = Math.floor(playback.positionSeconds ?? 0);
  if (at <= 0) return 'Play';
  const h = Math.floor(at / 3600);
  const m = Math.floor((at % 3600) / 60);
  const s = at % 60;
  return `Resume ${h > 0 ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s).padStart(2, '0')}`;
}

function formatSavedTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function savedPlaybackHint(bookmark: Bookmark): string {
  const source = bookmark.playback?.source;
  const parts = [
    source?.title,
    source?.providerName ?? source?.indexerName,
    source?.resolution ? `${source.resolution}p` : undefined,
    bookmark.playback?.preferences?.audioLabel ?? bookmark.playback?.preferences?.audioLanguage,
    bookmark.playback?.preferences?.subtitleLabel ? `subtitles: ${bookmark.playback.preferences.subtitleLabel}` : undefined,
  ].filter(Boolean);
  return `Plays the saved playback${parts.length ? ` — ${parts.join(' · ')}` : ''}`;
}

const SavedPages: React.FC<{
  /** One title each: its saves from every provider, the last one used first. */
  groups: Bookmark[][];
  isAdult: (bookmark: Bookmark) => boolean;
  /** The find query already applied to `groups`, or empty. */
  query: string;
  onClearQuery: () => void;
  providers: string[];
  providerFilter: string | null;
  onProviderFilter: (provider: string | null) => void;
  sortBy: 'updated' | 'created' | 'title' | 'opened';
  onSortBy: (sort: 'updated' | 'created' | 'title' | 'opened') => void;
  onOpen: (bookmark: Bookmark) => void;
  onRemove: (bookmark: Bookmark) => void;
  onRemovePlayback?: (bookmark: Bookmark, playback: SavedPlayback) => void;
  onSearch?: (query: string) => void;
  /** Plays a saved playback back exactly: episode, place, source, tracks. */
  /** `playback` picks one of `previousPlaybacks`; omitted means the latest save. */
  onResumePlayback?: (bookmark: Bookmark, playback?: SavedPlayback) => void;
}> = ({
  groups,
  isAdult,
  query,
  onClearQuery,
  providers,
  providerFilter,
  onProviderFilter,
  sortBy,
  onSortBy,
  onOpen,
  onRemove,
  onRemovePlayback,
  onSearch,
  onResumePlayback,
}) => {
  if (groups.length === 0 && !providerFilter && !query) {
    return (
      <div className="library-empty">
        <BookmarkCheck size={30} />
        <p>No saved pages yet</p>
        <span>
          Press <strong>Save</strong> on any title’s page or in the player and it will appear here —
          with the provider, saved sources, and position so you can come back without searching again.
        </span>
      </div>
    );
  }

  return (
    <>
      <div className="saved-toolbar">
        {providers.length > 6 ? (
          <div className="saved-filters" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
            <Select
              size="compact"
              aria-label="Filter saved pages by source"
              value={providerFilter ?? ''}
              onChange={(event) => onProviderFilter(event.target.value || null)}
              options={[
                { value: '', label: `All sources (${providers.length})` },
                ...providers.map((provider) => ({ value: provider, label: provider })),
              ]}
            />
            {providerFilter && (
              <Chip size="compact" selected={true} onClick={() => onProviderFilter(null)} title="Clear source filter">
                {providerFilter} ×
              </Chip>
            )}
          </div>
        ) : providers.length > 1 ? (
          <div className="saved-filters">
            <Chip size="compact" selected={providerFilter === null} onClick={() => onProviderFilter(null)}>
              All sources
            </Chip>
            {providers.map((provider) => (
              <Chip size="compact" selected={providerFilter === provider} key={provider} onClick={() => onProviderFilter(provider === providerFilter ? null : provider)}>
                {provider}
              </Chip>
            ))}
          </div>
        ) : (
          <span />
        )}
        <Select
          size="compact"
          aria-label="Sort saved pages"
          value={sortBy}
          onChange={(event) =>
            onSortBy(event.target.value as 'updated' | 'created' | 'title' | 'opened')
          }
          options={[
            { value: 'updated', label: 'Recently updated' },
            { value: 'created', label: 'Recently created' },
            { value: 'title', label: 'Title (A–Z)' },
            { value: 'opened', label: 'Most opened' },
          ]}
        />
      </div>

      {groups.length === 0 && query ? (
        <ScreenSearchNoMatches
          query={query}
          where={providerFilter ? `saved pages from ${providerFilter}` : 'saved pages'}
          onClear={onClearQuery}
        />
      ) : groups.length === 0 ? (
        <p className="muted">Nothing saved from {providerFilter}.</p>
      ) : (
        <ul className="saved-list">
          {groups.map((group) => {
            const bookmark = group[0]!;
            const others = group.slice(1);
            const face = faceOf(group);
            const otherSources = group
              .flatMap((page) => playbacksOf(page).map((playback) => ({ page, playback })))
              .filter(({ playback }) => playback !== bookmark.playback);
            const chain = [
              bookmark.origin.repositoryName,
              bookmark.origin.extensionName,
              bookmark.origin.provider,
            ].filter(Boolean) as string[];
            const updatedAt = bookmark.updatedAt && bookmark.updatedAt > bookmark.savedAt ? bookmark.updatedAt : null;
            const timeLabel = updatedAt
              ? `Updated ${formatSavedTime(updatedAt)}`
              : `Saved ${formatSavedTime(bookmark.savedAt)}`;
            const timeTooltip = updatedAt
              ? `Saved ${new Date(bookmark.savedAt).toLocaleString()} · Updated ${new Date(updatedAt).toLocaleString()}`
              : `Saved ${new Date(bookmark.savedAt).toLocaleString()}`;
            const savedCount = (bookmark.playback ? 1 : 0) + otherSources.length;
            const providerCount = new Set(group.map((page) => page.origin.provider ?? page.mediaUrl)).size;

            return (
              <li key={bookmark.id} className="saved-row">
                <button
                  className="saved-row__art"
                  onClick={() => onOpen(bookmark)}
                  aria-label={`Open ${face.title}`}
                >
                  <Poster
                    src={face.posterUrl}
                    title={face.title}
                    sensitive={isAdult(bookmark)}
                    itemKey={bookmark.mediaUrl}
                    allowIndividualReveal={false}
                  />
                </button>

                <div className="saved-row__body">
                  <div className="saved-row__head">
                    <button className="saved-row__title" onClick={() => onOpen(bookmark)}>
                      {face.title}
                      {face.year ? <span className="muted"> ({face.year})</span> : null}
                    </button>
                    <span className="saved-row__time" title={timeTooltip}>
                      {timeLabel}
                      {savedCount > 1 ? ` · ${savedCount} sources` : ''}
                      {providerCount > 1 ? ` from ${providerCount} providers` : ''}
                    </span>
                  </div>

                  <p className="saved-row__origin">
                    {chain.length > 0 ? chain.join(' ▸ ') : 'Origin not recorded'}
                    {otherSources.length > 0 && bookmark.playback ? ` · resumes ${savedSourceName(bookmark.playback)}` : ''}
                    {bookmark.origin.metadataSource && ` · metadata: ${bookmark.origin.metadataSource}`}
                    {bookmark.origin.imdbId && ` · ${bookmark.origin.imdbId}`}
                  </p>

                  {bookmark.plot && <p className="saved-row__plot">{bookmark.plot}</p>}

                  {bookmark.genres && bookmark.genres.length > 0 && (
                    <div className="saved-row__tags">
                      {bookmark.genres.slice(0, 5).map((genre) => (
                        <span key={genre} className="badge badge--muted">
                          {genre}
                        </span>
                      ))}
                    </div>
                  )}

                  {(otherSources.length > 0 || others.length > 0) && onResumePlayback ? (
                    <div className="saved-row__tags" aria-label="Other saved sources">
                      {otherSources.map(({ page, playback }) => (
                        <span
                          key={`${page.id}-${playback.savedAt}-${playback.source?.id ?? ''}`}
                          className="saved-source-pill"
                        >
                          <Button
                            size="compact"
                            variant="ambient"
                            onClick={() => onResumePlayback(page, playback)}
                            title={savedPlaybackHint({ ...page, playback })}
                          >
                            <Play size={11} /> {savedSourceName(playback)}
                          </Button>
                          {onRemovePlayback && (
                            <Button variant="ambient" iconOnly icon={X} className="saved-source-pill__remove" onClick={() => onRemovePlayback(page, playback)} title="Remove this saved source" aria-label={`Remove ${savedSourceName(playback)}`} />
                          )}
                        </span>
                      ))}
                      {others.filter((page) => !page.playback).map((page) => (
                        <span key={page.id} className="saved-source-pill">
                          <Button size="compact" variant="ambient" onClick={() => onOpen(page)} title="Open this page again">
                            {page.origin.provider ?? page.title}
                          </Button>
                          <Button variant="ambient" iconOnly icon={X} className="saved-source-pill__remove" onClick={() => onRemove(page)} title="Remove from saved pages" aria-label={`Remove ${page.title} from ${page.origin.provider ?? 'this page'}`} />
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                <div className="saved-row__actions">
                  {bookmark.playback && onResumePlayback ? (
                    <Button variant="prominent" size="compact" icon={Play} className="saved-row__resume" onClick={() => onResumePlayback(bookmark)} title={savedPlaybackHint(bookmark)}>{savedPlaybackLabel(bookmark)}</Button>
                  ) : (
                    <Button variant="ambient" iconOnly icon={Play} className="icon-button" onClick={() => onOpen(bookmark)} title="Open this page again" aria-label={`Open ${bookmark.title}`} />
                  )}
                  {onSearch && bookmark.origin.searchQuery && (
                    <Button variant="ambient" iconOnly icon={Search} className="icon-button" onClick={() => onSearch(bookmark.origin.searchQuery!)} title={`Search “${bookmark.origin.searchQuery}” again`} aria-label="Run the original search again" />
                  )}
                  <Button variant="ambient" iconOnly icon={Trash2} className="icon-button" onClick={() => onRemove(bookmark)} title={others.length > 0 ? `Remove the save from ${bookmark.origin.provider ?? 'this page'}; the others stay` : 'Remove from saved pages'} aria-label={`Remove ${bookmark.title}`} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
};
