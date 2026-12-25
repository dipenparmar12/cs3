import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useFlash } from '../../utils/useFlash';
import { Button, Chip } from '../ui';
import { CheckCircle2, ChevronDown, ChevronRight, ChevronsDownUp, ChevronsUpDown,
  X, Play, RefreshCw, Loader2, Users, HardDrive, Check, AlertTriangle, Download, Filter,
  Square, Link2, Search,
} from 'lucide-react';
import type { TorrentResult } from '../../types/torrent';
import { SourceFilterBar } from '../SourceFilterBar';
import { SearchPaused, SourceExpansionMenu, providerCoverage, type SourceExpansionProps } from '../SourceExpansionMenu';
import { SourceExportButton } from '../SourceExportButton';
import { useSourceProvenance } from '../useSourceProvenance';
import {
  providerLabel,
  provenanceChain,
  sourceAddress,
  sourceHost,
  type SourceReportMediaContext,
} from '../../utils/sourceExport';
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
import { formatReleaseSize, resolveSourceSize } from '../../utils/format';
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
import { verdictLabel, type SourceVerdict } from '../../utils/sourceVerdict';
import { StaleSourceList } from '../StaleSourceList';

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

/**
 * The tags that decide whether a release is the one you want, in one line.
 *
 * `technical` adds the two that only mean something to a reader who knows what
 * this machine can decode — the video codec and the audio codec. Resolution,
 * HDR, language and dual-audio stay in both modes: those are what the film will
 * look and sound like, which is the question anyone choosing a source is
 * actually asking.
 */
function describe(source: TorrentResult, technical: boolean): string {
  const p = source.parsed;
  const parts: string[] = [];
  if (p.source && p.source !== 'Unknown') parts.push(p.source);
  if (technical && p.videoCodec && p.videoCodec !== 'Unknown') parts.push(p.videoCodec);
  if (p.hdr.length > 0) parts.push(p.hdr.join('/'));
  if (technical && p.audioCodecs.length > 0) parts.push(p.audioCodecs.join('/'));
  if (p.isDualAudio) parts.push('Dual audio');
  else if (p.isMultiAudio) parts.push('Multi audio');
  if (p.languages.length > 0) parts.push(p.languages.join(', ').toUpperCase());
  if (p.hasHardcodedSubs) parts.push('Hardsubs');
  return parts.join(' · ');
}

export const SourcePanel: React.FC<SourcePanelProps> = ({
  open,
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

  const panelRef = React.useRef<HTMLElement | null>(null);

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

  useEffect(() => {
    if (!scrollRequest) return;
    const root = panelRef.current;
    if (!root) return;
    const target =
      scrollRequest.kind === 'playing'
        ? root.querySelector('.player-panel__source-row--current')
        : root.querySelector(`#panel-group-${CSS.escape(originSlug(scrollRequest.origin))}`);
    target?.scrollIntoView({
      block: scrollRequest.kind === 'playing' ? 'center' : 'start',
      behavior: 'smooth',
    });
  }, [scrollRequest]);

  /** Opens the playing source's group and brings its row into view, wherever the panel was scrolled. */
  const jumpToPlaying = () => {
    if (playingOrigin) {
      updateFoldState((now) => expandOriginFold(now, playingOrigin));
    }
    setScrollRequest((prev) => ({ kind: 'playing', seq: (prev?.seq ?? 0) + 1 }));
  };

  /** Opens a source group (if folded) and scrolls its header to the top of the list. */
  const jumpToGroup = (origin: string) => {
    updateFoldState((now) => expandOriginFold(now, origin));
    setScrollRequest((prev) => ({ kind: 'group', origin, seq: (prev?.seq ?? 0) + 1 }));
  };

  const toggleGroup = (origin: string, currentlyCollapsed: boolean) => {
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

  const renderSourceRow = (source: TorrentResult, rowIndex: number) => {
    /**
     * Exactly one row may be marked as playing — the invariant, enforced
     * where it is actually visible rather than assumed upstream.
     *
     * `infoHash` is a *synthetic* identity for a provider stream: the
     * SHA-1 of its URL. Two extensions that scrape the same file host hand
     * back the same URL and therefore the same identity, so a plain
     * equality test lit up every copy at once — the reported
     * "[x] Source A [x] Source B". Matching the first occurrence keeps the
     * display truthful about the one stream that is really open, and the
     * key below is disambiguated so React does not collapse the duplicates
     * into one row either.
     */
    const isActive =
      Boolean(activeInfoHash) &&
      source.infoHash === activeInfoHash &&
      displayedSources.findIndex((candidate) => candidate.infoHash === activeInfoHash) ===
        rowIndex;
    const isSwitching = switchingTo === source.infoHash;
    const chain = isDeveloper
      ? provenanceChain(source, provenanceFor(source))
      : providerLabel(source, provenanceFor(source));
    const host = sourceHost(source);
    const address = sourceAddress(source);
    /*
     * What this source has done, said quietly: a small ✓ for one that
     * played (this session, or last time), a small ⚠ with the reason for
     * one that was tried and failed. A source the viewer simply chose
     * — or that was never tried — carries nothing.
     */
    const outcome = source.infoHash ? sourceStates?.[source.infoHash] : undefined;
    const playedBefore = !outcome && rememberedHash !== undefined && source.infoHash === rememberedHash;

    const isTorrent = !source.directUrl && Boolean(source.magnet);
    const resolutionText = source.parsed.resolution ? `${source.parsed.resolution}p` : '';
    const metaDesc = describe(source, isDeveloper);
    const effectiveSize = resolveSourceSize(source);
    const sizeText = effectiveSize > 0 ? formatReleaseSize(effectiveSize) : '';
    const hostLabel = host ?? source.indexerName;
    const showOrigin = Boolean(chain && chain !== hostLabel);

    return (
      <li
        key={`${source.infoHash}-${rowIndex}`}
        className={`player-panel__source-row${
          isActive ? ' player-panel__source-row--current' : ''
        }${outcome?.state === 'failed' && !isActive ? ' player-panel__source-row--failed' : ''}`}
      >
        <button
          className="player-panel__source-play"
          onClick={() => onSelect(source)}
          disabled={isSwitching}
          aria-current={isActive || undefined}
          title={isActive ? 'Playing — restart this source' : 'Play this source'}
          aria-label={`Play ${source.title}`}
        >
          {isSwitching ? (
            <Loader2 className="spin" size={13} />
          ) : isActive ? (
            <Check size={13} />
          ) : (
            <Play size={13} fill="currentColor" />
          )}
        </button>

        {/* The body selects too, so the whole row remains a play target —
            just not one that overlaps download. */}
        <button
          className="player-panel__source-body"
          onClick={() => onSelect(source)}
          disabled={isSwitching}
          title={[source.title, metaDesc, hostLabel, showOrigin ? chain : null].filter(Boolean).join('\n')}
        >
          <div className="player-panel__source-head">
            {outcome?.state === 'failed' && (
              <AlertTriangle
                size={12}
                className="source-outcome source-outcome--failed"
                aria-label={verdictLabel(outcome.verdict)}
              >
                <title>{`${verdictLabel(outcome.verdict)}${outcome.reason ? ` — ${outcome.reason}` : ''}`}</title>
              </AlertTriangle>
            )}
            {(outcome?.state === 'played' || playedBefore) && (
              <CheckCircle2
                size={12}
                className={`source-outcome source-outcome--ok${playedBefore ? ' source-outcome--before' : ''}`}
                aria-label={playedBefore ? 'Played last time' : 'Played'}
              >
                <title>{playedBefore ? 'Played last time' : 'Played in this session'}</title>
              </CheckCircle2>
            )}
            <strong className="player-panel__source-title">{source.title}</strong>
            {isActive && <span className="player-panel__now">Playing</span>}
          </div>

          <div className="player-panel__source-meta">
            {resolutionText && (
              <span className="player-panel__source-highlight" title="Quality">
                {resolutionText}
              </span>
            )}
            {sizeText && (
              <span className="player-panel__source-highlight" title="Size">
                <HardDrive size={10} /> {sizeText}
              </span>
            )}
            {isTorrent && (
              <span title="Seeders">
                <Users size={10} /> {source.seeders}
              </span>
            )}
            {isDeveloper && showOrigin && (
              <span className="player-panel__source-chain" title={chain}>
                {chain}
              </span>
            )}
            {outcome?.state === 'failed' && outcome.verdict && outcome.verdict !== 'unplayable' && (
              <span className="source-outcome-label">{verdictLabel(outcome.verdict)}</span>
            )}
          </div>
        </button>

        <div className="player-panel__source-actions">
          {address && (
            <button
              className="player-panel__source-link"
              onClick={() => void copyLink(source)}
              title={`Copy link — ${address.slice(0, 120)}`}
              aria-label={`Copy the link for ${source.title}`}
            >
              {copiedLink === source.infoHash ? <Check size={13} /> : <Link2 size={13} />}
            </button>
          )}

          {onDownload && (
            <Button variant="ambient" iconOnly icon={Download} className="player-panel__source-download" onClick={() => onDownload(source)} title="Download this release" aria-label={`Download ${source.title}`} />
          )}
        </div>
      </li>
    );
  };

  if (!open) return null;

  const progress = searchProgress({ searched, total: totalIndexers, found: sources.length, goal });
  const pause = searching ? null : searchPause(walk, sources);

  const allCollapsed = groups.length > 0 && collapsedCount >= groups.length;

  // A mouse wheel over the provider chips scrolls them sideways; the strip has no
  // visible scrollbar on most systems, so the wheel is the only mouse way along it.
  const scrollChipsWithWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    const strip = event.currentTarget;
    if (strip.scrollWidth <= strip.clientWidth) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (delta === 0) return;
    strip.scrollLeft += delta;
    event.preventDefault();
  };

  return (
    <aside ref={panelRef} className="player-panel player-panel--sources" aria-label="Stream sources">
      <header className="player-panel__head player-panel__head--sticky">
        <div>
          <h3>Sources</h3>
          <div className="player-panel__facts">
            <span>
              {displayedSources.length === sources.length
                ? `${sources.length}`
                : `${displayedSources.length} of ${sources.length}`}
              {groups.length > 1 && ` · ${groups.length} providers`}
              {cancelled && !searching && !pause && ' · stopped'}
            </span>
          </div>
        </div>
        <div className="player-panel__head-actions">
          <SourceExportButton
            sources={displayedSources}
            allSources={sources}
            sourceStates={sourceStates}
            provenanceFor={provenanceFor}
            mediaContext={mediaContext}
            heading={mediaContext?.title || 'Sources'}
            compact
          />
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
          <Button variant="ambient" iconOnly icon={X} onClick={onClose} aria-label="Close source list" />
        </div>
      </header>

      {(groups.length > 1 || playingOrigin) && (
        <nav className="player-panel__group-bar" aria-label="Jump to a provider">
          {playingOrigin && (
            <button
              type="button"
              className="player-panel__jump-playing"
              onClick={jumpToPlaying}
              title={`Jump to playing source in ${playingOrigin}`}
            >
              <Play size={10} fill="currentColor" />
              Playing
            </button>
          )}
          {groups.length > 1 && (
            <div className="player-panel__group-chips" onWheel={scrollChipsWithWheel}>
              {groups.map((group) => {
                const isPlayingGroup = group.origin === playingOrigin;
                return (
                  <Chip
                    key={group.origin}
                    size="compact"
                    className={`source-picker__group-chip player-panel__group-chip${
                      isPlayingGroup ? ' player-panel__group-chip--playing' : ''
                    }`}
                    onClick={() => jumpToGroup(group.origin)}
                    title={`Jump to ${group.origin} (${group.sources.length})`}
                  >
                    {isPlayingGroup && <span className="player-panel__group-dot" aria-hidden="true" />}
                    {group.origin} <span>{group.total}</span>
                  </Chip>
                );
              })}
            </div>
          )}
          {groups.length > 1 && (
            <button
              type="button"
              className="icon-button player-panel__fold-toggle"
              onClick={() =>
                updateFoldState(() => (allCollapsed ? expandAllOrigins() : collapseAllOrigins()))
              }
              title={allCollapsed ? 'Expand all groups' : 'Collapse all groups'}
              aria-label={allCollapsed ? 'Expand all groups' : 'Collapse all groups'}
            >
              {allCollapsed ? <ChevronsUpDown size={14} /> : <ChevronsDownUp size={14} />}
            </button>
          )}
        </nav>
      )}

      <div className="player-panel__scroll">
        <div className="player-panel__search-state">
          {searching ? (
            <>
              <div className="player-panel__search-line">
                <Loader2 className="spin" size={13} />
                <span>{progress.label}</span>
                <strong>{progress.count}</strong>
                {onCancelSearch && (
                  <Button
                    size="compact"
                    icon={Square}
                    onClick={onCancelSearch}
                    title="Stop searching and keep sources already found"
                  >
                    Stop
                  </Button>
                )}
              </div>
              {totalIndexers > 0 && (
                <div
                  className="player-panel__search-track"
                  role="progressbar"
                  aria-label="Source search progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress.percent}
                >
                  <div
                    className="player-panel__search-fill"
                    style={{ width: `${progress.percent}%` }}
                  />
                </div>
              )}
            </>
          ) : (
            <>
            <SearchPaused pause={pause} onWiden={onWiden} />
            <div className="player-panel__search-row">
              <Button
                size="compact"
                icon={cancelled && !pause ? Search : RefreshCw}
                onClick={onRefresh}
                title={
                  cancelled && !pause
                    ? 'Search again (keeps the sources found)'
                    : "Re-check this title's providers (keeps existing sources)"
                }
              >
                {cancelled && !pause ? 'Search again' : 'Refresh'}
              </Button>
              <SourceExpansionMenu onWiden={onWiden} canWiden={canWiden} walk={walk} />
              {walk && !pause && <span className="player-panel__search-badge">{providerCoverage(walk)}</span>}
            </div>
            </>
          )}
        </div>

        {showFilterBar && (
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

        {/*
          Play and download are separate, non-overlapping targets.

          Download used to be absolutely positioned over the bottom-right of the
          row — exactly where the play affordance sat — so aiming at play
          regularly started a download instead. Play is now a distinct button at
          the head of the row and download is a distinct button at its tail, with
          the text block between them.
        */}
        {groups.length > 0 && (
          <div className="player-panel__group-list">
            {groups.map((group, groupIndex) => {
              const folded = isOriginCollapsed(
                foldState,
                group.origin,
                groupIndex,
                displayedSources.length,
                playingOrigin
              );
              const isPlayingGroup = group.origin === playingOrigin;
              const isRefreshing =
                Boolean(refreshingOrigin) &&
                refreshingOrigin!.toLowerCase() === group.origin.toLowerCase();
              return (
                <section
                  key={group.origin}
                  id={`panel-group-${originSlug(group.origin)}`}
                  className={`source-group${isPlayingGroup ? ' source-group--playing' : ''}`}
                >
                  <div className="source-group__bar">
                    <button
                      type="button"
                      className={`source-group__head${isPlayingGroup ? ' source-group__head--playing' : ''}`}
                      aria-expanded={!folded}
                      onClick={() => toggleGroup(group.origin, folded)}
                    >
                      {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                      <span className="source-group__name">{group.origin}</span>
                      {isPlayingGroup && <span className="player-panel__now">Playing</span>}
                      <span className="source-group__count">{group.total}</span>
                    </button>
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
                  {!folded && (
                    <>
                      <ul className="player-panel__sources">
                        {group.sources.map((source) => renderSourceRow(source, rankOf.get(source) ?? 0))}
                      </ul>
                      {group.hidden > 0 && (
                        <button
                          type="button"
                          className="link-button player-panel__more"
                          onClick={() =>
                            setExpandedTorrentOrigins((prev) => {
                              const next = new Set(prev);
                              next.add(group.origin);
                              return next;
                            })
                          }
                        >
                          Show {group.hidden} more torrent{group.hidden === 1 ? '' : 's'}
                        </button>
                      )}
                    </>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {sources.length === 0 && (
          <p className="player-panel__empty">
            {searching
              ? 'Searching for sources…'
              : cancelled
                ? 'Search stopped before any source answered. Search again to retry.'
                : 'No sources found.'}
          </p>
        )}

        <StaleSourceList
          className="player-panel__stale"
          sources={staleSources ?? []}
          onRefreshOrigin={onRefreshOrigin}
          refreshingOrigin={refreshingOrigin}
        />
      </div>
    </aside>
  );
};
