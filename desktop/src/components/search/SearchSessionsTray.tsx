import React, { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Maximize2,
  PanelBottomClose,
  Pause,
  PictureInPicture2,
  RotateCw,
  Square,
  X,
} from 'lucide-react';
import type { SearchSnapshot } from '../../../electron/searchSession';
import type { SearchResponse } from '../../types/api';
import { Poster } from '../Poster';
import { Button, FloatingTray, type FloatingTrayView } from '../ui';
import {
  MAX_FLOATING_SEARCHES,
  previewResults,
  sessionLine,
  sessionPercent,
  sessionTone,
  trayState,
  type KeptSearch,
} from './searchSessions';
import type { SearchSessions } from './useSearchSessions';

const DOCK_POSITION_KEY = 'cs3.searchTray.position';
/** Above the bulk downloads window's corner, so the windows do not start stacked. */
const DOCK_OFFSET = { right: 20, bottom: 112 };
/** Popped-out windows open beside the dock, to its left, each a step up and left of the last. */
const floatingOffset = (slot: number) => ({ right: 472 + slot * 28, bottom: 16 + slot * 28 });
/** How many results a row or window previews before "Open" is the way to see more. */
const ROW_PREVIEW = 6;
const WINDOW_PREVIEW = 12;

/** The search on the full screen, listed while the viewer is on another one. */
export interface OnScreenSearch {
  snapshot: SearchSnapshot;
  query: string;
}

/**
 * The Searches window (concurrent search sessions PRD, dpn, Dec 19).
 *
 * Built on `FloatingTray`, the app's one frame for work that keeps going in
 * the background, so it moves, folds and shrinks to a count exactly as the
 * extension jobs and bulk downloads windows do. Searches the viewer moved past
 * are docked here as one row each: status, query, what it found, and the few
 * buttons that matter (open on the full screen, pop out, stop or resume,
 * close). A row opens to a strip of its results, each one a click from its
 * page. Popped out, a search gets its own window of the same kind, resizable,
 * with a larger preview; Dock puts it back.
 *
 * Shown only when there is a search off screen, so one search at a time looks
 * exactly as it always did. Held while the player is in front.
 */
export const SearchSessionsTray: React.FC<{
  sessions: SearchSessions;
  /** The full screen's search, listed here only while another screen is showing. */
  onScreen: OnScreenSearch | null;
  held?: boolean;
  onOpen: (key: string) => void;
  onOpenOnScreen: () => void;
  onStopOnScreen: () => void;
  onSelectMedia: (item: SearchResponse) => void;
}> = ({ sessions, onScreen, held, onOpen, onOpenOnScreen, onStopOnScreen, onSelectMedia }) => {
  const { kept } = sessions;
  const [view, setView] = useState<FloatingTrayView>('collapsed');
  const [peek, setPeek] = useState<string | null>(null);
  const docked = kept.filter((entry) => entry.place === 'docked');
  const floating = kept.filter((entry) => entry.place === 'floating');
  const canFloat = floating.length < MAX_FLOATING_SEARCHES;

  // The search on the full screen joins the list only beside others docked here.
  const listed = docked.length > 0
    ? [...(onScreen ? [onScreen.snapshot] : []), ...docked.map((entry) => entry.snapshot)]
    : [];
  const state = trayState(listed);
  if (held || kept.length === 0) return null;

  return (
    <>
      {listed.length > 0 ? (
        <FloatingTray
          label="Searches"
          className="search-tray"
          summary={state.summary}
          tone={state.tone}
          count={state.count}
          view={view}
          onViewChange={setView}
          onClose={() => {
            // Close means "I am done with these": every docked search goes.
            for (const entry of docked) sessions.close(entry.key);
            setView('collapsed');
          }}
          closeTitle="Close these searches. Any still running stop; the one on the search screen stays."
          positionKey={DOCK_POSITION_KEY}
          defaultOffset={DOCK_OFFSET}
          footer={<span className="ui-tray__hint">Searches keep running while you use the app</span>}
        >
          <ul className="ui-tray__list">
            {onScreen ? (
              <SessionRow
                snapshot={onScreen.snapshot}
                query={onScreen.query}
                note="On the search screen"
                expanded={peek === ':screen'}
                onToggle={() => setPeek((key) => (key === ':screen' ? null : ':screen'))}
                onOpen={onOpenOnScreen}
                onStop={onStopOnScreen}
                onSelectMedia={onSelectMedia}
              />
            ) : null}
            {docked.map((entry) => (
              <SessionRow
                key={entry.key}
                snapshot={entry.snapshot}
                query={entry.query}
                hidden={entry.ui.hiddenProviders}
                error={entry.error}
                expanded={peek === entry.key}
                onToggle={() => setPeek((key) => (key === entry.key ? null : entry.key))}
                onOpen={() => onOpen(entry.key)}
                onStop={() => void sessions.stop(entry.key)}
                onResume={() => void sessions.resume(entry.key)}
                onSearchAgain={() => void sessions.searchAgain(entry.key)}
                onFloat={canFloat ? () => sessions.float(entry.key) : undefined}
                onClose={() => sessions.close(entry.key)}
                onSelectMedia={onSelectMedia}
              />
            ))}
          </ul>
        </FloatingTray>
      ) : null}
      {floating.map((entry) => (
        <SessionWindow
          key={entry.key}
          entry={entry}
          sessions={sessions}
          onOpen={() => onOpen(entry.key)}
          onSelectMedia={onSelectMedia}
        />
      ))}
    </>
  );
};

const StatusIcon: React.FC<{ snapshot: SearchSnapshot }> = ({ snapshot }) => {
  const tone = sessionTone(snapshot);
  if (tone === 'busy') return <Loader2 size={13} className="spin" />;
  if (tone === 'paused') return <Pause size={13} />;
  if (tone === 'failed') return <AlertCircle size={13} />;
  return <CheckCircle2 size={13} />;
};

/** Stop while running; Resume after a stop; Search again once finished. */
const RunButton: React.FC<{
  snapshot: SearchSnapshot;
  query: string;
  onStop?: () => void;
  onResume?: () => void;
  onSearchAgain?: () => void;
  labelled?: boolean;
}> = ({ snapshot, query, onStop, onResume, onSearchAgain, labelled }) => {
  const action = !snapshot.done
    ? onStop && { icon: Square, label: 'Stop', name: `Stop searching for ${query}`, title: 'Stop. What it found stays.', run: onStop }
    : snapshot.cancelled && onResume
      ? { icon: RotateCw, label: 'Resume', name: `Resume searching for ${query}`, title: 'Resume from where it stopped', run: onResume }
      : onSearchAgain && { icon: RotateCw, label: 'Search again', name: `Search again for ${query}`, title: 'Search again', run: onSearchAgain };
  if (!action) return null;
  return labelled ? (
    <Button variant="ambient" size="compact" icon={action.icon} title={action.title} onClick={action.run}>
      {action.label}
    </Button>
  ) : (
    <Button variant="ambient" iconOnly size="compact" icon={action.icon} aria-label={action.name} title={action.title} onClick={action.run} />
  );
};

const Preview: React.FC<{
  results: readonly SearchResponse[];
  hidden?: readonly string[];
  limit: number;
  className?: string;
  onSelectMedia: (item: SearchResponse) => void;
}> = ({ results, hidden = [], limit, className, onSelectMedia }) => {
  const items = previewResults(results, hidden, limit);
  if (items.length === 0) return null;
  return (
    <div className={`search-tray-preview${className ? ` ${className}` : ''}`}>
      {items.map((item) => (
        <button
          key={item.url}
          type="button"
          className="search-tray-preview__thumb"
          title={`${item.name}${item.year ? ` (${item.year})` : ''}${item.apiName ? ` · ${item.apiName}` : ''}`}
          aria-label={`Open ${item.name}`}
          onClick={() => onSelectMedia(item)}
        >
          <Poster src={item.posterUrl} title={item.name} sensitive={item.adult} itemKey={item.url} />
        </button>
      ))}
    </div>
  );
};

const SessionRow: React.FC<{
  snapshot: SearchSnapshot;
  query: string;
  note?: string;
  hidden?: readonly string[];
  error?: string | null;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onStop?: () => void;
  onResume?: () => void;
  onSearchAgain?: () => void;
  onFloat?: () => void;
  onClose?: () => void;
  onSelectMedia: (item: SearchResponse) => void;
}> = ({ snapshot, query, note, hidden, error, expanded, onToggle, onOpen, onStop, onResume, onSearchAgain, onFloat, onClose, onSelectMedia }) => {
  const tone = sessionTone(snapshot);
  const line = error ?? (note ? `${note} · ${sessionLine(snapshot)}` : sessionLine(snapshot));
  const percent = sessionPercent(snapshot);
  const canPeek = snapshot.results.length > 0;
  return (
    <li className={`search-tray-row search-tray-row--${tone}${expanded && canPeek ? ' search-tray-row--expanded' : ''}`}>
      <div className="search-tray-row__top">
        <span className="search-tray-row__icon" aria-hidden><StatusIcon snapshot={snapshot} /></span>
        <button
          type="button"
          className="search-tray-row__main"
          aria-expanded={canPeek ? expanded : undefined}
          disabled={!canPeek}
          title={canPeek ? (expanded ? 'Hide the results' : 'Show the first results') : undefined}
          onClick={onToggle}
        >
          <span className="search-tray-row__title">{query}</span>
          <span className={`search-tray-row__line${error ? ' search-tray-row__line--error' : ''}`} title={line}>{line}</span>
          {!snapshot.done ? (
            <span
              className="batch-card__bar"
              role="progressbar"
              aria-valuenow={percent}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${query}: ${snapshot.settled} of ${snapshot.total} sources checked`}
            >
              <div style={{ width: `${percent}%` }} />
            </span>
          ) : null}
        </button>
        <span className="search-tray-row__actions">
          <Button variant="ambient" iconOnly size="compact" icon={Maximize2} aria-label={`Open ${query} on the search screen`} title="Open on the search screen" onClick={onOpen} />
          {onFloat ? (
            <Button variant="ambient" iconOnly size="compact" icon={PictureInPicture2} aria-label={`Pop out ${query}`} title="Pop out into its own window" onClick={onFloat} />
          ) : null}
          <RunButton snapshot={snapshot} query={query} onStop={onStop} onResume={onResume} onSearchAgain={onSearchAgain} />
          {onClose ? (
            <Button
              variant="ambient"
              iconOnly
              size="compact"
              icon={X}
              aria-label={`Close ${query}`}
              title={snapshot.done ? 'Close' : 'Stop and close'}
              onClick={onClose}
            />
          ) : null}
        </span>
      </div>
      {expanded && canPeek ? (
        <Preview results={snapshot.results} hidden={hidden} limit={ROW_PREVIEW} onSelectMedia={onSelectMedia} />
      ) : null}
    </li>
  );
};

/** One search popped out into its own window. */
const SessionWindow: React.FC<{
  entry: KeptSearch;
  sessions: SearchSessions;
  onOpen: () => void;
  onSelectMedia: (item: SearchResponse) => void;
}> = ({ entry, sessions, onOpen, onSelectMedia }) => {
  const { snapshot, query, key } = entry;
  const tone = sessionTone(snapshot);
  const line = entry.error ?? sessionLine(snapshot);
  const more = snapshot.results.length - Math.min(snapshot.results.length, WINDOW_PREVIEW);
  return (
    <FloatingTray
      label={`Search: ${query}`}
      className="search-window"
      summary={trayState([snapshot]).summary}
      tone={tone === 'failed' ? 'failed' : tone}
      count={snapshot.results.length}
      view={entry.view}
      onViewChange={(view) => sessions.setView(key, view)}
      onClose={() => sessions.close(key)}
      closeTitle={snapshot.done ? 'Close' : 'Stop and close'}
      positionKey={`cs3.searchWindow.${entry.slot ?? 0}.position`}
      defaultOffset={floatingOffset(entry.slot ?? 0)}
      resizable
      tools={
        <>
          <Button variant="ambient" iconOnly size="compact" icon={Maximize2} aria-label={`Open ${query} on the search screen`} title="Open on the search screen" onClick={onOpen} />
          <Button variant="ambient" iconOnly size="compact" icon={PanelBottomClose} aria-label={`Dock ${query}`} title="Put back in the Searches window" onClick={() => sessions.dock(key)} />
        </>
      }
      footer={
        <>
          <span className="ui-tray__hint">{more > 0 ? `${more} more on the search screen` : 'Click a title to open it'}</span>
          <RunButton
            snapshot={snapshot}
            query={query}
            labelled
            onStop={() => void sessions.stop(key)}
            onResume={() => void sessions.resume(key)}
            onSearchAgain={() => void sessions.searchAgain(key)}
          />
        </>
      }
    >
      <div className="search-window__status">
        <span className={`search-tray-row__line${entry.error ? ' search-tray-row__line--error' : ''}`}>{line}</span>
        {!snapshot.done ? (
          <span className="batch-card__bar" role="progressbar" aria-valuenow={sessionPercent(snapshot)} aria-valuemin={0} aria-valuemax={100} aria-label={`${query}: ${snapshot.settled} of ${snapshot.total} sources checked`}>
            <div style={{ width: `${sessionPercent(snapshot)}%` }} />
          </span>
        ) : null}
      </div>
      {snapshot.results.length > 0 ? (
        <Preview results={snapshot.results} hidden={entry.ui.hiddenProviders} limit={WINDOW_PREVIEW} className="search-tray-preview--grid" onSelectMedia={onSelectMedia} />
      ) : (
        <p className="search-window__empty">{snapshot.done ? 'Nothing found.' : 'Results show here as sources answer.'}</p>
      )}
    </FloatingTray>
  );
};
