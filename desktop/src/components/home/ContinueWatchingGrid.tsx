import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Loader2 } from 'lucide-react';
import type { WatchProgress } from '../../../electron/cs3/libraryStore';
import { ClearRowActions } from '../ClearRowActions';
import { ContinueWatchingCard, continueWatchingKey } from './ContinueWatchingCard';

/** The id a Continue watching "Show all" uses in `HomeCategoryState`. */
export const CONTINUE_WATCHING_ROW = 'continue-watching';

/** How many rows "Show all" asks for — far more than anyone has in progress. */
const SHOW_ALL_LIMIT = 200;

/** Clearing Continue watching: positions are kept, and the row says so before it asks. */
export const ContinueWatchingActions: React.FC<{
  onClear: () => Promise<void> | void;
}> = ({ onClear }) => (
  <ClearRowActions
    row="Continue watching"
    kept="Your positions are kept"
    question="Clear the row? Anything you open again still resumes where you left off."
    onClear={onClear}
  />
);

/**
 * Continue watching, all of it, as a grid — the row's "Show all".
 *
 * Its own page rather than `CategoryGrid` because the cards are resume
 * targets with progress, not catalogue titles, and the list is local: one read,
 * no paging.
 */
export const ContinueWatchingGrid: React.FC<{
  onBack: () => void;
  onResume: (row: WatchProgress) => void;
  onOpenDetails: (row: WatchProgress) => void;
  /** Whether a row is adult content, and so blurred or left out. */
  isAdult: (row: WatchProgress) => boolean;
  /** Adult rows are hidden unless the viewer allows them. */
  adultAllowed: boolean;
  /** Tells Home its own rail changed, so Back shows the same rows. */
  onRowsChanged: (rows: WatchProgress[]) => void;
}> = ({ onBack, onResume, onOpenDetails, isAdult, adultAllowed, onRowsChanged }) => {
  const [rows, setRows] = useState<WatchProgress[] | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    let live = true;
    void window.cloudstream
      ?.getContinueWatching(SHOW_ALL_LIMIT)
      .then((list) => {
        if (live) setRows(list);
      })
      .catch(() => live && setRows([]));
    return () => {
      live = false;
    };
  }, []);

  // Escape is Back here, as on every other "Show all" page.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')) return;
      if (document.querySelector('[role="dialog"], [role="menu"], .modal-overlay')) return;
      event.preventDefault();
      onBack();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onBack]);

  useEffect(() => {
    const viewport = containerRef.current?.closest<HTMLElement>('.view-viewport');
    if (!viewport) return;
    const onScroll = () => setScrolled(viewport.scrollTop > 30);
    onScroll();
    viewport.addEventListener('scroll', onScroll, { passive: true });
    return () => viewport.removeEventListener('scroll', onScroll);
  }, []);

  const shown = (rows ?? []).filter((row) => adultAllowed || !isAdult(row));

  const dismiss = useCallback(
    (row: WatchProgress) => {
      void window.cloudstream?.dismissContinueWatching(row.key);
      setRows((current) => {
        const next = (current ?? []).filter((entry) => entry.key !== row.key);
        onRowsChanged(next);
        return next;
      });
    },
    [onRowsChanged]
  );

  const clear = useCallback(async () => {
    await window.cloudstream?.clearContinueWatching();
    setRows([]);
    onRowsChanged([]);
  }, [onRowsChanged]);

  return (
    <div className="category-page" ref={containerRef}>
      <header className={`category-page__head${scrolled ? ' category-page__head--scrolled' : ''}`}>
        <div className="category-page__head-start">
          <button type="button" className="category-page__back" onClick={onBack} title="Back to Home">
            <ArrowLeft size={16} aria-hidden />
            <span>Home</span>
          </button>
          <div className="category-page__title">
            <h2>Continue watching</h2>
            <p>Pick up where you left off</p>
          </div>
        </div>
        <div className="category-page__head-end">
          {rows && (
            <span className="category-page__count">
              {shown.length} title{shown.length === 1 ? '' : 's'}
            </span>
          )}
          {shown.length > 0 && <ContinueWatchingActions onClear={clear} />}
        </div>
      </header>

      {rows === null ? (
        <p className="category-page__end" role="status">
          <Loader2 size={16} className="spin" aria-hidden /> Loading…
        </p>
      ) : shown.length === 0 ? (
        <p className="category-page__end">Nothing in progress. Anything you start watching shows up here.</p>
      ) : (
        <div className="poster-grid">
          {shown.map((row) => (
            <ContinueWatchingCard
              key={continueWatchingKey(row)}
              row={row}
              adult={isAdult(row)}
              onResume={onResume}
              onOpenDetails={onOpenDetails}
              onDismiss={dismiss}
            />
          ))}
        </div>
      )}
    </div>
  );
};
