import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LiveChannel } from '../../types/live';
import { useGridWindow } from '../../utils/useGridWindow';
import { calculateVirtualWindow } from '../../views/searchVirtualGrid';
import { ChannelCard, ChannelPlace } from './ChannelCard';
import { columnsIn, GAP, moveTo, rowHeight } from './channelGridModel';

interface ChannelGridProps {
  label: string;
  /** Places in the list, also those whose channel is not here yet. */
  places: number;
  /** Rows to draw at most, for a list that is only the start of one. */
  rows?: number;
  channelAt: (index: number) => LiveChannel | undefined;
  detailOf: (channel: LiveChannel) => string;
  now: number;
  isFavourite: (channel: LiveChannel) => boolean;
  onPlay: (index: number, channel: LiveChannel) => void;
  onToggleFavourite: (channel: LiveChannel) => void;
  onView?: (from: number, to: number, atStart: boolean) => void;
  /** Leads to the whole list when `rows` cuts it short. */
  whole?: React.ReactNode;
}

/** A grid of any length: only the rows near the view are in the page. */
export const ChannelGrid: React.FC<ChannelGridProps> = ({
  label, places, rows, channelAt, detailOf, now, isFavourite, onPlay, onToggleFavourite, onView, whole,
}) => {
  const grid = useRef<HTMLDivElement>(null);
  const { width, scrollTop, viewportHeight, gridTop, scroller } = useGridWindow(grid, places);
  const columns = columnsIn(width);
  const pitch = rowHeight(width, columns);
  const count = rows ? Math.min(places, rows * columns) : places;
  const shown = calculateVirtualWindow({ itemCount: count, columns, rowHeight: pitch, viewportHeight, scrollTop, gridTop });
  const { startIndex, endIndex } = shown;
  const atStart = scrollTop < gridTop;

  useEffect(() => {
    if (width > 0) onView?.(startIndex, endIndex, atStart);
  }, [onView, width, startIndex, endIndex, atStart, places]);

  /** The Tab stop. It follows the view when somebody scrolls away from it. */
  const [active, setActive] = useState(0);
  const stop = active >= startIndex && active < endIndex ? active : startIndex;
  /** Set by a key press: the card to focus once it is in the page. */
  const wanted = useRef<number | null>(null);
  const held = useRef(false);

  useLayoutEffect(() => {
    const el = grid.current;
    if (!el) return;
    if (!held.current) wanted.current = null;
    const card = wanted.current !== null && el.querySelector<HTMLElement>(`[data-place="${wanted.current}"] .channel-card__play`);
    if (card) {
      wanted.current = null;
      card.focus({ preventScroll: true });
    } else if (held.current && document.activeElement === document.body) {
      // The focused card was scrolled out of the page; the keys still work from here.
      el.focus({ preventScroll: true });
    }
  });

  const reveal = (index: number) => {
    const row = Math.floor(index / columns);
    const top = gridTop + row * pitch;
    const bottom = top + pitch - GAP;
    const edge = 24;
    const target = top - edge < scrollTop ? top - edge : bottom + edge > scrollTop + viewportHeight ? bottom + edge - viewportHeight : null;
    if (target !== null) (scroller ?? document.scrollingElement)?.scrollTo({ top: Math.max(0, target) });
    setActive(index);
    wanted.current = index;
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.altKey || event.metaKey) return;
    if (event.key.toLowerCase() === 'f' && !event.ctrlKey) {
      const channel = channelAt(stop);
      if (!channel) return;
      event.preventDefault();
      onToggleFavourite(channel);
      return;
    }
    const next = moveTo(event.key, event.ctrlKey, stop, { count, columns, rowsInView: Math.floor(viewportHeight / pitch) });
    if (next === null) return;
    event.preventDefault();
    if (next !== stop || document.activeElement === grid.current) reveal(next);
  };

  const span = (from: number, to: number) => Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);
  const rowsShown = span(startIndex / columns, Math.ceil(endIndex / columns));
  return (
    <>
    <div
      ref={grid}
      role="grid"
      aria-label={label}
      aria-rowcount={shown.totalRows}
      aria-colcount={columns}
      tabIndex={-1}
      className="channel-grid"
      style={{
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        paddingTop: shown.paddingTop || undefined,
        paddingBottom: shown.paddingBottom || undefined,
      }}
      onKeyDown={onKeyDown}
      onFocus={(event) => {
        held.current = true;
        const place = (event.target as HTMLElement).closest<HTMLElement>('[data-place]')?.dataset.place;
        if (place !== undefined) setActive(Number(place));
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !grid.current?.contains(event.relatedTarget)) held.current = false;
      }}
    >
      {rowsShown.map((row) => (
        <div key={row} role="row" aria-rowindex={row + 1} className="channel-grid__row">
          {span(row * columns, Math.min((row + 1) * columns, count)).map((index) => {
            const channel = channelAt(index);
            return (
              <div key={index} role="gridcell" aria-colindex={(index % columns) + 1} data-place={index}>
                {channel ? (
                  <ChannelCard
                    channel={channel}
                    now={now}
                    detail={detailOf(channel)}
                    favourite={isFavourite(channel)}
                    tabIndex={index === stop ? 0 : -1}
                    onPlay={() => onPlay(index, channel)}
                    onToggleFavourite={() => onToggleFavourite(channel)}
                  />
                ) : (
                  <ChannelPlace />
                )}
              </div>
            );
          })}
        </div>
      ))}
    </div>
    {count < places && whole}
    </>
  );
};
