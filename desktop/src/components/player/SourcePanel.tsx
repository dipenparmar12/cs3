import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useFlash } from '../../utils/useFlash';
import { CheckCircle2, ChevronDown, ChevronRight,
  X, Play, RefreshCw, Loader2, Users, HardDrive, Radio, Check, AlertTriangle, Download, Filter,
  Square, Globe, Link2, Package,
} from 'lucide-react';
import type { TorrentResult } from '../../types/torrent';
import { SourceFilterBar } from '../SourceFilterBar';
import { SourceExportButton } from '../SourceExportButton';
import { useSourceProvenance } from '../useSourceProvenance';
import { providerLabel, provenanceChain, sourceAddress, sourceHost } from '../../utils/sourceExport';
import { useIsDeveloper } from '../../utils/ExperienceModeContext';
import {
  DEFAULT_FILTER_STATE,
  filterAndSortSources,
  foldTorrents,
  groupSourcesByOrigin,
  originSlug,
  type SourceFilterState,
} from '../../utils/sourceFilter';
import { formatReleaseSize } from '../../utils/format';
import { foldNewGroups } from './sourceGroupFold';
import { verdictLabel, type SourceVerdict } from '../../utils/sourceVerdict';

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

interface SourcePanelProps {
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
  /**
   * Look beyond the providers this title was found on.
   *
   * Absent, or present with `canWiden` false, when there is nothing wider to
   * ask — a title opened from the home screen was never bound to a provider, so
   * its first search already looked everywhere.
   */
  onWiden?: () => void;
  /** True when widening would reach providers and indexers not yet asked. */
  canWiden?: boolean;
  /**
   * The app widened on its own, because the providers this title came from had
   * nothing. Stated on the list too, not only while searching: it is why these
   * rows are from extensions the viewer never saw in the search result.
   */
  widened?: boolean;
  /** Stops waiting for the rest; the sources already found stay on the list. */
  onCancelSearch?: () => void;
  /** Offered per source, so a viewer can grab the release they are watching. */
  onDownload?: (source: TorrentResult) => void;
  /** Played / failed per source in this session. */
  sourceStates?: Record<string, { state: 'played' | 'failed'; reason?: string; verdict?: SourceVerdict }>;
  /** The row that is the release that played last time. */
  rememberedHash?: string;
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
  if (p.resolution) parts.push(`${p.resolution}p`);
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
  widened,
  onCancelSearch,
  onDownload,
  sourceStates,
  rememberedHash,
}) => {
  const isDeveloper = useIsDeveloper();
  const [filterState, setFilterState] = useState<SourceFilterState>(DEFAULT_FILTER_STATE);
  const [showFilterBar, setShowFilterBar] = useState(true);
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

  const [showAllTorrents, setShowAllTorrents] = useState(false);
  const { shown: displayedSources, hidden: foldedTorrents } = useMemo(() => {
    const filtered = filterAndSortSources(sources, filterState);
    return showAllTorrents
      ? { shown: filtered, hidden: 0 }
      : foldTorrents(filtered, filterState, (source) => source.infoHash === activeInfoHash);
  }, [sources, filterState, showAllTorrents, activeInfoHash]);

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
   * foldable, with jump chips. With more than 30 rows only the best group and
   * the one playing start open.
   */
  const groups = useMemo(() => groupSourcesByOrigin(displayedSources), [displayedSources]);
  const rankOf = useMemo(() => new Map(displayedSources.map((source, index) => [source, index])), [displayedSources]);
  const [collapsedOrigins, setCollapsedOrigins] = useState<Set<string>>(() => new Set());
  const [scrollRequest, setScrollRequest] = useState<
    { kind: 'playing'; seq: number } | { kind: 'group'; origin: string; seq: number } | null
  >(null);
  const playingOrigin = activeInfoHash
    ? groups.find((g) => g.sources.some((s) => s.infoHash === activeInfoHash))?.origin
    : undefined;
  const seenOrigins = React.useRef<Set<string>>(new Set());
  useEffect(() => {
    if (sources.length === 0) {
      seenOrigins.current.clear();
      setCollapsedOrigins(new Set());
      return;
    }
    const origins = groups.map((g) => g.origin);
    if (origins.every((origin) => seenOrigins.current.has(origin))) return;
    setCollapsedOrigins((now) =>
      foldNewGroups(now, seenOrigins.current, origins, displayedSources.length, playingOrigin)
    );
    origins.forEach((origin) => seenOrigins.current.add(origin));
  }, [sources.length, groups, displayedSources.length, playingOrigin]);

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
      setCollapsedOrigins((now) => {
        if (!now.has(playingOrigin)) return now;
        const next = new Set(now);
        next.delete(playingOrigin);
        return next;
      });
    }
    setScrollRequest((prev) => ({ kind: 'playing', seq: (prev?.seq ?? 0) + 1 }));
  };

  /** Opens a source group (if folded) and scrolls its header to the top of the list. */
  const jumpToGroup = (origin: string) => {
    setCollapsedOrigins((now) => {
      if (!now.has(origin)) return now;
      const next = new Set(now);
      next.delete(origin);
      return next;
    });
    setScrollRequest((prev) => ({ kind: 'group', origin, seq: (prev?.seq ?? 0) + 1 }));
  };

  const toggleGroup = (origin: string) => {
    setCollapsedOrigins((now) => {
      const next = new Set(now);
      if (next.has(origin)) next.delete(origin);
      else next.add(origin);
      return next;
    });
  };

  const collapsedCount = useMemo(
    () => groups.reduce((count, g) => count + (collapsedOrigins.has(g.origin) ? 1 : 0), 0),
    [groups, collapsedOrigins]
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
            <Loader2 className="spin" size={16} />
          ) : isActive ? (
            <Check size={16} />
          ) : (
            <Play size={16} fill="currentColor" />
          )}
        </button>

        {/* The body selects too, so the whole row remains a play target —
            just not one that overlaps download. */}
        <button
          className="player-panel__source-body"
          onClick={() => onSelect(source)}
          disabled={isSwitching}
        >
          <strong>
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
            {source.title}
          </strong>
          <span>{describe(source, isDeveloper)}</span>
          {outcome?.state === 'failed' && outcome.verdict && outcome.verdict !== 'unplayable' && (
            <span className="source-outcome-label">{verdictLabel(outcome.verdict)}</span>
          )}
          <div className="player-panel__source-facts">
            <span title="Seeders">
              <Users size={12} /> {source.seeders}
            </span>
            <span title="Size">
              <HardDrive size={12} /> {formatReleaseSize(source.sizeBytes)}
            </span>
            <span title="Host or extractor this link points at">
              <Radio size={12} /> {host ?? source.indexerName}
            </span>
            {isActive && <span className="player-panel__now">Playing</span>}
          </div>

          {/*
            Where this actually came from.

            `indexerName` above is the *extractor* for an extension link —
            a file host the provider chose, like "Voe" or "Server 3". It
            is not the provider, and showing only it means a source that
            starts failing cannot be traced to whose code or whose
            repository to turn off. The chain answers that.
          */}
          {chain && (
            <div className="player-panel__source-origin" title={chain}>
              <Package size={11} />
              <span>{chain}</span>
            </div>
          )}
        </button>

        {address && (
          <button
            className="player-panel__source-link"
            onClick={() => void copyLink(source)}
            title={`Copy this link — ${address.slice(0, 120)}`}
            aria-label={`Copy the link for ${source.title}`}
          >
            {copiedLink === source.infoHash ? <Check size={14} /> : <Link2 size={14} />}
          </button>
        )}

        {onDownload && (
          <button
            className="player-panel__source-download"
            onClick={() => onDownload(source)}
            title="Download this release"
            aria-label={`Download ${source.title}`}
          >
            <Download size={15} />
          </button>
        )}
      </li>
    );
  };

  if (!open) return null;

  return (
    <aside ref={panelRef} className="player-panel player-panel--sources" aria-label="Stream sources">
      <header className="player-panel__head player-panel__head--sticky">
        <div>
          <h3>Select a source</h3>
          <div className="player-panel__facts">
            <span>
              {displayedSources.length} showing (of {sources.length} total)
              {groups.length > 1 && ` · ${groups.length} sources`}
              {cancelled && !searching && ' · search stopped'}
            </span>
          </div>
        </div>
        <div className="player-panel__head-actions">
          {/* Every source, with its provider, extension, repository and link —
              for feeding a downloader, or for saying which provider is broken. */}
          <SourceExportButton
            sources={displayedSources}
            provenanceFor={provenanceFor}
            heading={`Sources (${displayedSources.length})`}
            compact
          />
          <button
            className={`icon-button${showFilterBar ? ' active' : ''}`}
            onClick={() => setShowFilterBar((v) => !v)}
            title="Filter and sort sources"
            aria-label="Filter sources"
          >
            <Filter size={18} />
          </button>
          <button className="icon-button" onClick={onClose} aria-label="Close source list">
            <X size={18} />
          </button>
        </div>
      </header>

      {(groups.length > 1 || playingOrigin) && (
        <nav className="player-panel__group-bar" aria-label="Jump to a source">
          {playingOrigin && (
            <button
              type="button"
              className="player-panel__jump-playing"
              onClick={jumpToPlaying}
              title={`Jump to currently playing source in ${playingOrigin}`}
            >
              <Play size={11} fill="currentColor" />
              Playing
            </button>
          )}
          {groups.length > 1 && (
            <div className="player-panel__group-chips">
              {groups.map((group) => {
                const isPlayingGroup = group.origin === playingOrigin;
                return (
                  <button
                    key={group.origin}
                    type="button"
                    className={`chip source-picker__group-chip player-panel__group-chip${
                      isPlayingGroup ? ' player-panel__group-chip--playing' : ''
                    }`}
                    onClick={() => jumpToGroup(group.origin)}
                    title={`Jump to ${group.origin} (${group.sources.length})`}
                  >
                    {isPlayingGroup && <span className="player-panel__group-dot" aria-hidden="true" />}
                    {group.origin} <span>{group.sources.length}</span>
                  </button>
                );
              })}
            </div>
          )}
          {groups.length > 1 && (
            <div className="player-panel__group-fold-actions">
              {collapsedCount > 0 && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => setCollapsedOrigins(new Set())}
                >
                  Expand all
                </button>
              )}
              {collapsedCount < groups.length && (
                <button
                  type="button"
                  className="link-button"
                  onClick={() => setCollapsedOrigins(new Set(groups.map((g) => g.origin)))}
                >
                  Collapse all
                </button>
              )}
            </div>
          )}
        </nav>
      )}

      <div className="player-panel__scroll">
        {/*
          Search state and the action on it, spelled out.

          This was an unlabelled circular-arrow icon in the header, which is the
          same glyph the app uses for "retry a download" and reads as "redraw this
          list" rather than "go and look again" — so the one control that fixes an
          expired link was the one nobody would find. It is now a labelled action
          with the count beside it, and while a search is running the same slot
          becomes the way to stop it.
        */}
        <div className="player-panel__search-state">
          {searching ? (
            <>
              <div className="player-panel__search-line">
                <Loader2 className="spin" size={14} />
                <span>
                  {totalIndexers > 0
                    ? `Searching sources… ${searched} / ${totalIndexers}`
                    : 'Searching sources…'}
                </span>
                <strong>
                  {sources.length} found
                </strong>
              </div>
              {widened && (
                <div className="player-panel__search-note">
                  <Globe size={12} />
                  No sources where this title was found — asking every provider and
                  indexer.
                </div>
              )}
              {totalIndexers > 0 && (
                <div
                  className="player-panel__search-track"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={totalIndexers}
                  aria-valuenow={searched}
                >
                  <div
                    className="player-panel__search-fill"
                    style={{
                      width: `${Math.min(100, Math.round((searched / totalIndexers) * 100))}%`,
                    }}
                  />
                </div>
              )}
              {onCancelSearch && (
                <button className="player-panel__search-action" onClick={onCancelSearch}>
                  <Square size={12} />
                  Stop searching
                  <span className="muted">keeps what has been found</span>
                </button>
              )}
            </>
          ) : (
            <>
              <button className="player-panel__search-action" onClick={onRefresh}>
                <RefreshCw size={13} />
                Search again
                <span className="muted">re-checks this title&apos;s providers</span>
              </button>
              {/*
                Offered only when it would ask something new.

                The default search asks the providers this title was actually
                found on, which is what the Android app does. This is the step
                beyond that — every other installed provider, plus the torrent
                indexers — and it is a separate button because it is a different
                question, not a harder version of the same one.
              */}
              {widened && (
                <div className="player-panel__search-note">
                  <Globe size={12} />
                  Widened automatically: the providers this title came from had no
                  links for it.
                </div>
              )}
              {onWiden && canWiden && (
                <button className="player-panel__search-action" onClick={onWiden}>
                  <Globe size={13} />
                  Search all sources
                  <span className="muted">
                    {isDeveloper ? 'every provider and torrent indexer' : 'look everywhere else'}
                  </span>
                </button>
              )}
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
            {groups.map((group) => {
              const folded = collapsedOrigins.has(group.origin);
              const isPlayingGroup = group.origin === playingOrigin;
              return (
                <section
                  key={group.origin}
                  id={`panel-group-${originSlug(group.origin)}`}
                  className={`source-group${isPlayingGroup ? ' source-group--playing' : ''}`}
                >
                  <button
                    type="button"
                    className={`source-group__head${isPlayingGroup ? ' source-group__head--playing' : ''}`}
                    aria-expanded={!folded}
                    onClick={() => toggleGroup(group.origin)}
                  >
                    {folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                    <span className="source-group__name">{group.origin}</span>
                    {isPlayingGroup && <span className="player-panel__now">Playing</span>}
                    <span className="source-group__count">{group.sources.length}</span>
                  </button>
                  {!folded && (
                    <ul className="player-panel__sources">
                      {group.sources.map((source) => renderSourceRow(source, rankOf.get(source) ?? 0))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}

        {foldedTorrents > 0 && (
          <button type="button" className="link-button player-panel__more" onClick={() => setShowAllTorrents(true)}>
            Show {foldedTorrents} more torrent{foldedTorrents === 1 ? '' : 's'}
          </button>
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
      </div>
    </aside>
  );
};
