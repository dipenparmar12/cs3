import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFlash } from '../../utils/useFlash';
import { Button } from '../ui';
import {
  AlertTriangle, ChevronRight, ChevronsDownUp, ChevronsUpDown, Filter, LocateFixed, Pause, RefreshCw, Search, X,
} from 'lucide-react';
import type { TorrentResult } from '../../types/torrent';
import { FacetMenu } from '../FacetMenu';
import { SourceFilterBar } from '../SourceFilterBar';
import { SourceSearchMenu, providerCoverage, type SourceExpansionProps } from '../SourceExpansionMenu';
import { SourceExportButton } from '../SourceExportButton';
import { useSourceProvenance } from '../useSourceProvenance';
import { providerLabel, provenanceChain, sourceAddress, type SourceReportMediaContext } from '../../utils/sourceExport';
import { searchPause, searchProgress } from '../../utils/searchPause';
import { useIsDeveloper } from '../../utils/ExperienceModeContext';
import {
  DEFAULT_FILTER_STATE,
  TORRENTS_SHOWN_ALONE,
  TORRENTS_SHOWN_BESIDE_STREAMS,
  filterAndSortSources,
  foldTorrents,
  groupSourcesByOrigin,
  originSlug,
  type SourceFilterState,
} from '../../utils/sourceFilter';
import {
  collapseAllOrigins,
  expandAllOrigins,
  expandOriginFold,
  isOriginCollapsed,
  loadFoldState,
  foldStateOnOpen,
  loadShowFilterBar,
  saveFoldState,
  saveShowFilterBar,
  toggleOriginFold,
  type SourceGroupFoldState,
} from './sourceGroupFold';
import type { SourceVerdict } from '../../utils/sourceVerdict';
import { StaleSourceList } from '../StaleSourceList';
import { SourcePanelRow } from './SourcePanelRow';

/**
 * In-player source switcher.
 *
 * Android exposes the release a stream came from and lets you change it without
 * leaving playback, because the top-ranked source is a guess: it may be the
 * wrong audio language, a hardsubbed rip, or a swarm that dies ten minutes in.
 * Sending the viewer back to a detail page to fix that loses their position and
 * their place in the series.
 *
 * "Refresh" re-runs the original query rather than re-using the list, which is
 * what makes it useful for providers whose links expire — a stale list refetched
 * is still stale.
 */

interface SourcePanelProps extends SourceExpansionProps {
  open: boolean;
  /** Set while the panel was opened with its key: it then takes the keyboard. */
  openedByKey?: React.RefObject<boolean>;
  sources: TorrentResult[];
  activeInfoHash?: string;
  /** True while discovery is still running, so the list is known to be partial. */
  searching: boolean;
  searched: number;
  totalIndexers: number;
  /** True when the last search was stopped by the viewer rather than finishing. */
  cancelled?: boolean;
  /** Set while a chosen source is being started. */
  switchingTo?: string | null;
  error?: string;
  onClose: () => void;
  onSelect: (source: TorrentResult) => void;
  onRefresh: () => void;
  /** Stops waiting for the rest; the sources already found stay on the list. */
  onCancelSearch?: () => void;
  /** Offered per source, so a viewer can grab the release they are watching. */
  onDownload?: (source: TorrentResult) => void;
  /** Played / failed per source in this session. */
  sourceStates?: Record<string, { state: 'played' | 'failed'; reason?: string; verdict?: SourceVerdict }>;
  /** Invalidates and re-fetches sources for a single provider/indexer. */
  onRefreshOrigin?: (origin: string) => void;
  /** Removes a single provider/indexer's results from the list and cache. */
  onRemoveOrigin?: (origin: string) => void;
  /** The provider/indexer currently being refreshed, if any. */
  refreshingOrigin?: string;
  /** The row that is the release that played last time. */
  rememberedHash?: string;
  /** The provider the title was opened from; its group is listed first. */
  leadOrigin?: string;
  /** Rows whose links went stale: listed under the live ones, never played as they are. */
  staleSources?: TorrentResult[];
  /** Full current media & playback metadata included in comprehensive Markdown exports. */
  mediaContext?: SourceReportMediaContext;
}

export const SourcePanel: React.FC<SourcePanelProps> = ({
  open,
  openedByKey,
  sources,
  activeInfoHash,
  searching,
  searched,
  totalIndexers,
  cancelled,
  switchingTo,
  error,
  onClose,
  onSelect,
  onRefresh,
  onWiden,
  canWiden,
  walk,
  goal,
  onCancelSearch,
  onDownload,
  onRefreshOrigin,
  onRemoveOrigin,
  refreshingOrigin,
  sourceStates,
  rememberedHash,
  leadOrigin,
  staleSources,
  mediaContext,
}) => {
  const isDeveloper = useIsDeveloper();
  const [filterState, setFilterState] = useState<SourceFilterState>(DEFAULT_FILTER_STATE);
  const [showFilterBar, setShowFilterBar] = useState<boolean>(() => loadShowFilterBar());
  const toggleFilterBar = useCallback(() => {
    setShowFilterBar((prev) => {
      const next = !prev;
      saveShowFilterBar(next);
      return next;
    });
  }, []);
  const { message: copiedLink, flash: setCopiedLink } = useFlash<string>(1800);
  const { provenanceFor } = useSourceProvenance(sources);

  /**
   * One source's address, copied.
   *
   * Offered per row rather than only in bulk because the common need is
   * singular: this release will not play here and the viewer wants to give
   * *this* link to a downloader or a browser. The address copied is the
   * provider's, not the loopback proxy the player is using.
   */
  const copyLink = useCallback(async (source: TorrentResult) => {
    const address = sourceAddress(source);
    if (!address) return;
    try {
      await navigator.clipboard.writeText(address);
      setCopiedLink(source.infoHash);
    } catch {
      // Refused clipboard access loses nothing — the bulk export is still there.
    }
  }, [setCopiedLink]);

  const [expandedTorrentOrigins, setExpandedTorrentOrigins] = useState<Set<string>>(() => new Set());
  const filteredSources = useMemo(
    () => filterAndSortSources(sources, filterState),
    [sources, filterState]
  );

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const scroller = useRef<HTMLDivElement | null>(null);

  /**
   * The same provider groups as the detail page's picker (`groupSourcesByOrigin`):
   * foldable, with jump chips. Extra torrents fold per group so "Show N more
   * torrents" lives inside the expanded group it belongs to rather than floating
   * at the bottom of the panel while groups are collapsed.
   */
  const groups = useMemo(() => {
    const hasDirectOverall = filteredSources.some((source) => Boolean(source.directUrl));
    const perGroupLimit =
      hasDirectOverall && filterState.kind !== 'torrent'
        ? TORRENTS_SHOWN_BESIDE_STREAMS
        : TORRENTS_SHOWN_ALONE;
    return groupSourcesByOrigin(filteredSources, leadOrigin).map((group) => {
      if (expandedTorrentOrigins.has(group.origin)) {
        return { origin: group.origin, sources: group.sources, total: group.sources.length, hidden: 0 };
      }
      const { shown, hidden } = foldTorrents(
        group.sources,
        filterState,
        (source) => source.infoHash === activeInfoHash,
        perGroupLimit
      );
      return { origin: group.origin, sources: shown, total: group.sources.length, hidden };
    });
  }, [filteredSources, filterState, activeInfoHash, expandedTorrentOrigins, leadOrigin]);
  const displayedSources = useMemo(() => groups.flatMap((g) => g.sources), [groups]);
  const rankOf = useMemo(() => new Map(displayedSources.map((source, index) => [source, index])), [displayedSources]);
  const [foldState, setFoldState] = useState<SourceGroupFoldState>(() => foldStateOnOpen(loadFoldState()));
  const updateFoldState = useCallback(
    (updater: (prev: SourceGroupFoldState) => SourceGroupFoldState) => {
      setFoldState((prev) => {
        const next = updater(prev);
        if (next !== prev) saveFoldState(next);
        return next;
      });
    },
    []
  );
  const [scrollRequest, setScrollRequest] = useState<
    { kind: 'playing'; seq: number } | { kind: 'group'; origin: string; seq: number } | null
  >(null);
  const playingOrigin = activeInfoHash
    ? groups.find((g) => g.sources.some((s) => s.infoHash === activeInfoHash))?.origin
    : undefined;

  // Re-sync fold & filter preferences whenever the panel is reopened, so
  // toggles made in DetailView's SourcePicker or another player stay aligned.
  useEffect(() => {
    if (!open) return;
    setFoldState(foldStateOnOpen(loadFoldState()));
    setShowFilterBar(loadShowFilterBar());
  }, [open]);

  const sectionOf = (origin: string) =>
    scroller.current?.querySelector<HTMLElement>(`#panel-group-${CSS.escape(originSlug(origin))}`) ?? null;
  /** Where a group's top is, from the top of the list. Negative while its header is stuck. */
  const offsetOf = (section: HTMLElement) =>
    section.getBoundingClientRect().top - scroller.current!.getBoundingClientRect().top;

  useEffect(() => {
    if (!scrollRequest || !scroller.current) return;
    const target =
      scrollRequest.kind === 'playing'
        ? scroller.current.querySelector('.source-panel__row--current')
        : scrollRequest.origin ? sectionOf(scrollRequest.origin) : scroller.current.firstElementChild;
    target?.scrollIntoView({
      block: scrollRequest.kind === 'playing' ? 'center' : 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    });
  }, [scrollRequest]);

  /** Opens the playing source's group and brings its row into view, wherever the panel was scrolled. */
  const jumpToPlaying = () => {
    if (playingOrigin) updateFoldState((now) => expandOriginFold(now, playingOrigin));
    setScrollRequest((prev) => ({ kind: 'playing', seq: (prev?.seq ?? 0) + 1 }));
  };

  /** Opens a provider's group and scrolls its header to the top; no origin is the top of the list. */
  const jumpToGroup = (origin: string) => {
    if (origin) updateFoldState((now) => expandOriginFold(now, origin));
    setScrollRequest((prev) => ({ kind: 'group', origin, seq: (prev?.seq ?? 0) + 1 }));
  };

  /**
   * The header that was pressed stays under the pointer.
   *
   * Folding a group from its stuck header took thousands of pixels out of the
   * list above the fold, and the list landed in the middle of some later group.
   */
  const heldHeader = useRef<{ origin: string; at: number } | null>(null);
  const holdHeader = (origin: string) => {
    const section = sectionOf(origin);
    heldHeader.current = section ? { origin, at: Math.max(0, offsetOf(section)) } : null;
  };
  useLayoutEffect(() => {
    const held = heldHeader.current;
    heldHeader.current = null;
    const section = held && sectionOf(held.origin);
    if (section) scroller.current!.scrollTop += offsetOf(section) - held.at;
  }, [foldState]);

  const toggleGroup = (origin: string, currentlyCollapsed: boolean) => {
    holdHeader(origin);
    updateFoldState((now) => toggleOriginFold(now, origin, currentlyCollapsed));
  };

  const collapsedCount = useMemo(
    () =>
      groups.reduce(
        (count, g, index) =>
          count +
          (isOriginCollapsed(foldState, g.origin, index, displayedSources.length, playingOrigin)
            ? 1
            : 0),
        0
      ),
    [groups, foldState, displayedSources.length, playingOrigin]
  );

  // Opened with its key: start on what is playing, or on the first provider.
  useEffect(() => {
    if (!open || !openedByKey?.current) return;
    const list = scroller.current;
    const start = list?.querySelector<HTMLElement>('.source-panel__row--current .source-panel__play') ?? list?.querySelector<HTMLElement>('.source-panel__fold');
    start?.focus({ preventScroll: true });
    start?.scrollIntoView({ block: start.matches('.source-panel__fold') ? 'nearest' : 'center' });
  }, [open, openedByKey]);

  /** Arrows move through headers and sources; left and right close and open the provider. */
  const onListKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const at = (event.target as HTMLElement).closest<HTMLElement>('.source-panel__fold, .source-panel__play');
    if (!at || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    const header = at.closest('.source-panel__group')?.querySelector<HTMLElement>('.source-panel__fold');
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      const opening = event.key === 'ArrowRight';
      if (header && header.getAttribute('aria-expanded') !== String(opening)) {
        header.focus({ preventScroll: true });
        header.click();
      }
      return;
    }
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('.source-panel__fold, .source-panel__play:enabled')];
    const next = stops[stops.indexOf(at) + (event.key === 'ArrowDown' ? 1 : -1)];
    next?.focus({ preventScroll: true });
    // Headers stick to the top, so "nearest" could leave a row under one.
    next?.scrollIntoView({ block: 'nearest' });
  };

  if (!open) return null;

  /**
   * Exactly one row is marked as playing. A provider stream's `infoHash` is the
   * hash of its URL, so two extensions that scrape one file host hand back the
   * same one: the first is marked. Row keys carry the index for the same reason.
   */
  const playingIndex = activeInfoHash ? displayedSources.findIndex((row) => row.infoHash === activeInfoHash) : -1;
  const progress = searchProgress({ searched, total: totalIndexers, found: sources.length, goal });
  const pause = searching ? null : searchPause(walk, sources);
  const allCollapsed = groups.length > 0 && collapsedCount >= groups.length;

  const toggleAll = () => {
    const atTop = groups.find((group) => {
      const section = sectionOf(group.origin);
      return section && offsetOf(section) + section.offsetHeight > 0;
    });
    if (atTop) holdHeader(atTop.origin);
    updateFoldState(() => (allCollapsed ? expandAllOrigins() : collapseAllOrigins()));
  };

  return (
    <aside className="player-panel player-panel--sources source-panel" aria-label="Stream sources">
      <header className="source-panel__head">
        <div className="source-panel__title">
          <h3>Sources</h3>
          <span className="source-panel__count">
            {displayedSources.length === sources.length
              ? sources.length.toLocaleString('en')
              : `${displayedSources.length.toLocaleString('en')} of ${sources.length.toLocaleString('en')}`}
          </span>
          {groups.length > 1 && (
            <FacetMenu
              label={`${groups.length} providers`}
              title="Go to a provider"
              allLabel="Top of the list"
              value="all"
              options={groups.map((group) => ({ value: group.origin, label: group.origin, count: group.total }))}
              onChange={(origin) => jumpToGroup(origin === 'all' ? '' : origin)}
            />
          )}
        </div>
        <div className="source-panel__tools">
          {playingOrigin && (
            <Button variant="ambient" iconOnly icon={LocateFixed} onClick={jumpToPlaying} title="Go to what is playing" aria-label="Go to what is playing" />
          )}
          {groups.length > 1 && (
            <Button
              variant="ambient"
              iconOnly
              icon={allCollapsed ? ChevronsUpDown : ChevronsDownUp}
              onClick={toggleAll}
              title={allCollapsed ? 'Expand all providers' : 'Collapse all providers'}
              aria-label={allCollapsed ? 'Expand all providers' : 'Collapse all providers'}
            />
          )}
          {sources.length > 0 && (
            <Button
              variant="ambient"
              iconOnly
              icon={Filter}
              className={showFilterBar ? 'is-active' : undefined}
              onClick={toggleFilterBar}
              title="Filter and sort sources"
              aria-label="Filter sources"
              aria-pressed={showFilterBar}
            />
          )}
          <SourceExportButton
            sources={displayedSources}
            allSources={sources}
            sourceStates={sourceStates}
            provenanceFor={provenanceFor}
            mediaContext={mediaContext}
            heading={mediaContext?.title || 'Sources'}
            compact
          />
          <Button variant="ambient" iconOnly icon={X} onClick={onClose} title="Close (O)" aria-label="Close source list" />
        </div>
      </header>

      {/* One line for the search: where it is, the one likely next step, and the rest behind the dots. */}
      <div className="source-panel__status" role="status">
        {pause && <Pause size={14} aria-hidden />}
        <p>
          <strong>
            {searching ? progress.label : pause ? pause.title : cancelled ? 'Search stopped' : (providerCoverage(walk) ?? 'Search finished')}
          </strong>
          {(searching || pause) && <span>{searching ? progress.count : pause!.detail}</span>}
        </p>
        {searching ? (
          onCancelSearch && (
            <Button size="compact" onClick={onCancelSearch} title="Stop searching and keep the sources already found">Stop</Button>
          )
        ) : (
          <>
            {pause && onWiden ? (
              <Button size="compact" onClick={() => onWiden('more')} title="Ask the providers that have not been asked yet. The list stays.">
                Resume
              </Button>
            ) : (
              <Button
                size="compact"
                icon={cancelled ? Search : RefreshCw}
                onClick={onRefresh}
                title={cancelled ? 'Search again (keeps the sources found)' : "Re-check this title's providers (keeps existing sources)"}
              >
                {cancelled ? 'Search again' : 'Refresh'}
              </Button>
            )}
            <SourceSearchMenu onWiden={onWiden} canWiden={canWiden} walk={walk} onRefresh={pause ? onRefresh : undefined} />
          </>
        )}
        {searching && totalIndexers > 0 && (
          <div
            className="source-panel__progress"
            role="progressbar"
            aria-label="Source search progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress.percent}
            style={{ '--done': progress.percent / 100 } as React.CSSProperties}
          />
        )}
      </div>

      <div className="source-panel__list" ref={scroller} onKeyDown={onListKey}>
        {showFilterBar && sources.length > 0 && (
          <SourceFilterBar
            sources={sources}
            filterState={filterState}
            onChange={setFilterState}
            filteredCount={displayedSources.length}
            compact
          />
        )}

        {error && (
          <p className="player-panel__error">
            <AlertTriangle size={14} /> {error}
          </p>
        )}

        {groups.map((group, groupIndex) => {
          const folded = isOriginCollapsed(foldState, group.origin, groupIndex, displayedSources.length, playingOrigin);
          const isPlayingGroup = group.origin === playingOrigin;
          const isRefreshing = refreshingOrigin?.toLowerCase() === group.origin.toLowerCase();
          return (
            <section key={group.origin} id={`panel-group-${originSlug(group.origin)}`} className="source-panel__group">
              <div className="source-panel__bar">
                <div className={`source-panel__bar-face${isPlayingGroup ? ' source-panel__bar-face--playing' : ''}`}>
                  <button
                    type="button"
                    className="source-panel__fold"
                    aria-expanded={!folded}
                    onClick={() => toggleGroup(group.origin, folded)}
                    title={folded ? `Show ${group.origin}` : `Hide ${group.origin}`}
                  >
                    <ChevronRight size={14} aria-hidden />
                    <span className="source-panel__origin">{group.origin}</span>
                    <span className="source-panel__origin-count">{group.total}</span>
                    {isPlayingGroup && folded && <span className="source-panel__playing">Playing</span>}
                  </button>
                  <div className={`source-panel__bar-tools${isRefreshing ? ' is-busy' : ''}`}>
                    {onRefreshOrigin && (
                      <Button
                        variant="ambient"
                        size="compact"
                        iconOnly
                        icon={RefreshCw}
                        className={isRefreshing ? 'spin' : undefined}
                        onClick={() => onRefreshOrigin(group.origin)}
                        disabled={Boolean(refreshingOrigin)}
                        title={`Refresh ${group.origin} sources (clears cached links)`}
                        aria-label={`Refresh ${group.origin} sources`}
                      />
                    )}
                    {onRemoveOrigin && (
                      <Button
                        variant="ambient"
                        size="compact"
                        iconOnly
                        icon={X}
                        onClick={() => onRemoveOrigin(group.origin)}
                        disabled={Boolean(refreshingOrigin)}
                        title={`Remove ${group.origin} results`}
                        aria-label={`Remove ${group.origin} results`}
                      />
                    )}
                  </div>
                </div>
              </div>
              {!folded && (
                <>
                  <ul className="source-panel__rows">
                    {group.sources.map((source) => {
                      const index = rankOf.get(source) ?? 0;
                      const outcome = source.infoHash ? sourceStates?.[source.infoHash] : undefined;
                      return (
                        <SourcePanelRow
                          key={`${source.infoHash}-${index}`}
                          source={source}
                          origin={group.origin}
                          playing={index === playingIndex}
                          starting={switchingTo === source.infoHash}
                          outcome={outcome}
                          playedBefore={!outcome && rememberedHash !== undefined && source.infoHash === rememberedHash}
                          chain={isDeveloper
                            ? provenanceChain(source, provenanceFor(source))
                            : providerLabel(source, provenanceFor(source))}
                          technical={isDeveloper}
                          copied={copiedLink === source.infoHash}
                          onSelect={onSelect}
                          onCopy={copyLink}
                          onDownload={onDownload}
                        />
                      );
                    })}
                  </ul>
                  {group.hidden > 0 && (
                    <Button
                      variant="ambient"
                      size="compact"
                      className="source-panel__more"
                      onClick={() => setExpandedTorrentOrigins((prev) => new Set(prev).add(group.origin))}
                    >
                      Show {group.hidden} more torrent{group.hidden === 1 ? '' : 's'}
                    </Button>
                  )}
                </>
              )}
            </section>
          );
        })}

        {sources.length === 0 && (
          <p className="source-panel__empty">
            {searching
              ? 'Searching for sources…'
              : cancelled
                ? 'Search stopped before any source answered. Search again to retry.'
                : 'No sources found.'}
          </p>
        )}
        {sources.length > 0 && displayedSources.length === 0 && (
          <div className="source-panel__empty">
            <p>No source matches these filters.</p>
            <Button size="compact" onClick={() => setFilterState(DEFAULT_FILTER_STATE)}>Clear filters</Button>
          </div>
        )}

        <StaleSourceList
          sources={staleSources ?? []}
          onRefreshOrigin={onRefreshOrigin}
          refreshingOrigin={refreshingOrigin}
        />
      </div>
    </aside>
  );
};
