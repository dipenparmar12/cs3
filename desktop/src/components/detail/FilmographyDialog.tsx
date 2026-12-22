import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building2, ExternalLink, Loader2, User } from 'lucide-react';
import { Dialog } from '../ui';
import { Poster } from '../Poster';
import { PosterCard } from '../PosterCard';
import type { SearchResponse } from '../../types/api';
import type { Filmography, FilmographyRequest, FilmographyRole, FilmographyWork } from '../../types/filmography';
import { describeError } from '../../utils/errors';
import { workAsItem as asItem } from '../../utils/matchReasons';

/**
 * "More from …" — a person's or studio's other work, browsable in place.
 *
 * Opened from a cast card, a crew name or a studio on the detail page. Each
 * work is an ordinary catalogue card: opening it navigates like any other
 * title, and Play plays it — nothing here is a second kind of result.
 *
 * The roles filter appears only when there is more than one role to filter
 * by: an actor's page needs no "Acting" chip, a writer-director's does.
 */
const EMPTY_WORKS: FilmographyWork[] = [];

export type FilmographyType = 'all' | 'movie' | 'series';

/** Where the window was when a title was opened from it, so Back can reopen it there. */
export interface FilmographyPlace {
  role: FilmographyRole | 'all';
  type: FilmographyType;
  scrollTop: number;
}

/** Everything needed to open the window, and to open it again as it was left. */
export interface FilmographyView {
  request: FilmographyRequest;
  hint?: { imageUrl?: string; subtitle?: string };
  initialRole?: FilmographyRole;
  /** Set when reopening on Back: the filters and scroll it was left at. */
  place?: FilmographyPlace;
}

export const FilmographyDialog: React.FC<{
  request: FilmographyRequest;
  /** The person's photo and job on the title in view, shown while loading. */
  hint?: { imageUrl?: string; subtitle?: string };
  onClose: () => void;
  onSelectMedia: (item: SearchResponse) => void;
  onPlayDirectly?: (item: SearchResponse) => void;
  onSearch?: (query: string) => void;
  /** The role filter to open on (a Director chip opens on Directing), when they hold it. */
  initialRole?: FilmographyRole;
  /** Reopening after Back: the filters and scroll to restore. */
  place?: FilmographyPlace;
  /**
   * Called just before a title opened from here replaces the page, with where
   * the window was, so Back to the page under it can bring the window back.
   */
  onLeave?: (place: FilmographyPlace) => void;
}> = ({ request, hint, onClose, onSelectMedia, onPlayDirectly, onSearch, initialRole, place, onLeave }) => {
  const [state, setState] = useState<{ status: 'loading' | 'ready' | 'none' | 'error'; data?: Filmography; error?: string }>({
    status: 'loading',
  });
  const [chosenRole, setRole] = useState<FilmographyRole | 'all'>(place?.role ?? initialRole ?? 'all');
  const [type, setType] = useState<FilmographyType>(place?.type ?? 'all');
  // Inside the dialog's scrolling body; used to read and restore its scroll.
  const headRef = useRef<HTMLDivElement>(null);
  const scroller = () => headRef.current?.closest<HTMLElement>('.ui-dialog__body') ?? null;
  const pendingScroll = useRef(place?.scrollTop ?? 0);

  useEffect(() => {
    let active = true;
    setState({ status: 'loading' });
    void window.cloudstream
      ?.getFilmography?.(request)
      .then((response) => {
        if (!active) return;
        if (!response?.ok) setState({ status: 'error', error: response?.error });
        else if (!response.filmography || response.filmography.works.length === 0) {
          setState({ status: 'none', data: response.filmography ?? undefined });
        } else setState({ status: 'ready', data: response.filmography });
      })
      .catch((error) => active && setState({ status: 'error', error: describeError(error) }));
    return () => {
      active = false;
    };
  }, [request]);

  /*
   * The scroll is restored once the works are on screen; before that the
   * body is too short to hold it. After paint, for the same reason.
   */
  useEffect(() => {
    if (state.status !== 'ready' || pendingScroll.current <= 0) return;
    const target = pendingScroll.current;
    pendingScroll.current = 0;
    const frame = requestAnimationFrame(() => {
      const body = scroller();
      if (body) body.scrollTop = target;
    });
    return () => cancelAnimationFrame(frame);
  }, [state.status]);

  const works = state.data?.works ?? EMPTY_WORKS;
  const roles = useMemo(() => {
    const counts = new Map<FilmographyRole, number>();
    for (const work of works) for (const r of work.roles) counts.set(r, (counts.get(r) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [works]);
  // A role they do not hold would show nothing; All then.
  const role = chosenRole === 'all' || roles.some(([name]) => name === chosenRole) ? chosenRole : 'all';
  const hasSeries = works.some((work) => work.type === 'series');
  const hasMovies = works.some((work) => work.type === 'movie');
  const shown = works.filter(
    (work) => (role === 'all' || work.roles.includes(role)) && (type === 'all' || work.type === type)
  );

  const open = (work: FilmographyWork) => {
    if (!work.imdbId && onSearch) {
      onClose();
      onSearch(work.title);
      return;
    }
    // Only a title page is something to come Back from; a search is not.
    onLeave?.({ role, type, scrollTop: scroller()?.scrollTop ?? 0 });
    onClose();
    onSelectMedia(asItem(work));
  };

  const name = state.data?.name ?? request.name;
  const isStudio = request.kind === 'studio';

  return (
    <Dialog
      size="xl"
      icon={isStudio ? <Building2 size={18} /> : <User size={18} />}
      title={`More from ${name}`}
      onClose={onClose}
      className="filmography"
    >
      <div className="filmography__head" ref={headRef}>
        {!isStudio && (
          <Poster
            src={state.data?.imageUrl ?? hint?.imageUrl}
            title={name}
            decorative
            className="filmography__photo"
            fallback={<div className="filmography__photo filmography__photo--empty">{name.charAt(0)}</div>}
          />
        )}
        <div className="filmography__about">
          {(state.data?.description || hint?.subtitle) && (
            <p className="filmography__description">{state.data?.description ?? hint?.subtitle}</p>
          )}
          {state.status === 'ready' && (
            <p className="filmography__count">
              {works.length} title{works.length === 1 ? '' : 's'}
            </p>
          )}
          {state.data?.profileUrl && (
            <a className="filmography__profile" href={state.data.profileUrl} target="_blank" rel="noreferrer noopener">
              {state.data.source === 'tvmaze' ? 'TVmaze' : 'Wikidata'} page <ExternalLink size={11} />
            </a>
          )}
        </div>
      </div>

      {state.status === 'ready' && (roles.length > 1 || (hasMovies && hasSeries)) && (
        <div className="filmography__filters" role="toolbar" aria-label="Filter">
          {roles.length > 1 && (
            <div className="type-tabs">
              <button
                type="button"
                className={`type-tabs__tab${role === 'all' ? ' type-tabs__tab--on' : ''}`}
                onClick={() => setRole('all')}
              >
                All <span>{works.length}</span>
              </button>
              {roles.map(([name, count]) => (
                <button
                  key={name}
                  type="button"
                  className={`type-tabs__tab${role === name ? ' type-tabs__tab--on' : ''}`}
                  onClick={() => setRole(name)}
                >
                  {name} <span>{count}</span>
                </button>
              ))}
            </div>
          )}
          {hasMovies && hasSeries && (
            <div className="type-tabs">
              {(['all', 'movie', 'series'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  className={`type-tabs__tab${type === value ? ' type-tabs__tab--on' : ''}`}
                  onClick={() => setType(value)}
                >
                  {value === 'all' ? 'Films & series' : value === 'movie' ? 'Films' : 'Series'}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {state.status === 'loading' && (
        <p className="metadata-status" role="status">
          <Loader2 size={13} className="spin" /> Looking up {isStudio ? 'what they made' : 'their work'}…
        </p>
      )}
      {state.status === 'none' && (
        <p className="filmography__empty">
          No other work could be found for {name} with certainty.
          {onSearch && (
            <>
              {' '}
              <button type="button" className="metadata-facts__link" onClick={() => { onClose(); onSearch(name); }}>
                Search for “{name}”
              </button>
            </>
          )}
        </p>
      )}
      {state.status === 'error' && (
        <p className="filmography__empty">Could not look this up right now. {state.error}</p>
      )}

      {state.status === 'ready' && (
        <div className="collection-dialog__grid collection-dialog__grid--posters">
          {shown.map((work) => (
            <div key={`${work.imdbId ?? work.title}:${work.year ?? ''}`} className="filmography__work">
              <PosterCard
                item={asItem(work)}
                onSelectMedia={() => open(work)}
                onPlayDirectly={
                  onPlayDirectly && work.imdbId
                    ? () => {
                        onClose();
                        onPlayDirectly(asItem(work));
                      }
                    : undefined
                }
              />
              <p className="filmography__roles">
                {work.character ? `as ${work.character}` : work.roles.join(' · ')}
              </p>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
};
