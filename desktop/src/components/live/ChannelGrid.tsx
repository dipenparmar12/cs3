import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LiveChannel } from '../../types/live';
import { useGridWindow } from '../../utils/useGridWindow';
import { calculateVirtualWindow } from '../../views/searchVirtualGrid';
import { ChannelCard, ChannelPlace } from './ChannelCard';
import type { GuideWindow } from './programmes';
import { columnsIn, GAP, LINE, moveTo, rowHeight } from './channelGridModel';

/** Rows above what stands in the middle of a list. */
const LEAD_ROWS = 3;
const LEAD_LINES = 8;

interface ChannelGridProps {
  label: string;
  /** One channel to a line instead of cards. Left and Right are then the screen's, to go to its groups. */
  lines?: boolean;
  /** With `lines`: the hours of the programme guide to draw on each. */
  hours?: GuideWindow;
  isPlaying: (channel: LiveChannel) => boolean;
  /** Places in the list, also those whose channel is not here yet. */
  places: number;
  channelAt: (index: number) => LiveChannel | undefined;
  detailOf: (channel: LiveChannel) => string;
  now: number;
  isFavourite: (channel: LiveChannel) => boolean;
  onPlay: (index: number, channel: LiveChannel) => void;
  onToggleFavourite: (channel: LiveChannel) => void;
  onView: (from: number, to: number, atStart: boolean) => void;
  /** Drawn after the first rows, with the rest of the list going on under it. */
  between?: React.ReactNode;
}

/**
 * A grid of any length: only the rows near the view are in the page. It is one
 * list to the keyboard also where `between` stands in it.
 */
export const ChannelGrid: React.FC<ChannelGridProps> = ({
  label, lines = false, hours, isPlaying, places, channelAt, detailOf, now, isFavourite, onPlay, onToggleFavourite, onView, between,
}) => {
  const root = useRef<HTMLDivElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const long = useRef<HTMLDivElement>(null);
  const { width, scrollTop, viewportHeight, gridTop, scroller } = useGridWindow(long, places);
  const columns = lines ? 1 : columnsIn(width);
  const pitch = lines ? LINE : rowHeight(width, columns);
  const lead = between ? Math.min(places, lines ? LEAD_LINES : LEAD_ROWS * columns) : 0;
  const shown = calculateVirtualWindow({ itemCount: places - lead, columns, rowHeight: pitch, viewportHeight, scrollTop, gridTop });
  const from = lead + shown.startIndex;
  const to = lead + shown.endIndex;
  const atStart = scrollTop < gridTop;

  useEffect(() => {
    if (width > 0) onView(atStart ? 0 : from, to, atStart);
  }, [onView, width, from, to, atStart, places]);

  /** The Tab stop. It follows the view when somebody scrolls away from it. */
  const [active, setActive] = useState(0);
  const stop = (active >= from && active < to) || (active < lead && atStart) ? active : atStart ? 0 : from;
  /** Set by a key press: the card to focus once it is in the page. */
  const wanted = useRef<number | null>(null);
  const held = useRef(false);

  useLayoutEffect(() => {
    if (!held.current) wanted.current = null;
    const card = wanted.current !== null && root.current?.querySelector<HTMLElement>(`[data-place="${wanted.current}"] .channel-card__play`);
    if (card) {
      wanted.current = null;
      card.focus({ preventScroll: true });
    } else if (held.current && document.activeElement === document.body) {
      // The focused card was scrolled out of the page; the keys still work from here.
      long.current?.focus({ preventScroll: true });
    }
  });

  const reveal = (index: number) => {
    const ahead = index < lead;
    const start = ahead ? first.current!.getBoundingClientRect().top - long.current!.getBoundingClientRect().top + gridTop : gridTop;
    const top = start + Math.floor((ahead ? index : index - lead) / columns) * pitch;
    const bottom = top + pitch - (lines ? 0 : GAP);
    const edge = 24;
    const target = top - edge < scrollTop ? top - edge : bottom + edge > scrollTop + viewportHeight ? bottom + edge - viewportHeight : null;
    if (target !== null) (scroller ?? document.scrollingElement)?.scrollTo({ top: Math.max(0, target) });
    setActive(index);
    wanted.current = index;
  };

  const inGrid = (target: EventTarget) => (target as HTMLElement).closest('.channel-grid') !== null;

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.altKey || event.metaKey || !inGrid(event.target)) return;
    if (event.key.toLowerCase() === 'f' && !event.ctrlKey) {
      const channel = channelAt(stop);
      if (!channel) return;
      event.preventDefault();
      onToggleFavourite(channel);
      return;
    }
    if (lines && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;
    const next = moveTo(event.key, event.ctrlKey, stop, { count: places, columns, rowsInView: Math.floor(viewportHeight / pitch) });
    if (next === null) return;
    event.preventDefault();
    if (next !== stop || document.activeElement === long.current) reveal(next);
  };

  /** The rows that hold `[start, end)`; `start` begins one. */
  const rows = (start: number, end: number) =>
    Array.from({ length: Math.ceil((end - start) / columns) }, (_, i) => start + i * columns).map((begin) => (
      <div key={begin} role="row" aria-rowindex={begin / columns + 1} className="channel-grid__row">
        {Array.from({ length: Math.min(columns, end - begin) }, (_, i) => begin + i).map((index) => {
          const channel = channelAt(index);
          return (
            <div key={index} role="gridcell" aria-colindex={index - begin + 1} data-place={index}>
              {channel ? (
                <ChannelCard
                  channel={channel}
                  line={lines}
                  hours={hours}
                  playing={isPlaying(channel)}
                  now={now}
                  detail={detailOf(channel)}
                  favourite={isFavourite(channel)}
                  tabIndex={index === stop ? 0 : -1}
                  onPlay={() => onPlay(index, channel)}
                  onToggleFavourite={() => onToggleFavourite(channel)}
                />
              ) : (
                <ChannelPlace line={lines} />
              )}
            </div>
          );
        })}
      </div>
    ));

  const grid = {
    role: 'grid',
    'aria-label': label,
    'aria-rowcount': Math.ceil(places / columns),
    'aria-colcount': columns,
    className: lines ? 'channel-grid channel-grid--lines' : 'channel-grid',
  };
  const gridTemplateColumns = `repeat(${columns}, minmax(0, 1fr))`;
  return (
    <div
      ref={root}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        held.current = inGrid(event.target);
        const place = (event.target as HTMLElement).closest<HTMLElement>('[data-place]')?.dataset.place;
        if (place !== undefined) setActive(Number(place));
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !root.current?.contains(event.relatedTarget)) held.current = false;
      }}
    >
      {between && (
        <>
          <div {...grid} ref={first} style={{ gridTemplateColumns }}>{rows(0, lead)}</div>
          {between}
        </>
      )}
      <div
        {...grid}
        ref={long}
        tabIndex={-1}
        style={{ gridTemplateColumns, paddingTop: shown.paddingTop || undefined, paddingBottom: shown.paddingBottom || undefined }}
      >
        {rows(from, to)}
      </div>
    </div>
  );
};
