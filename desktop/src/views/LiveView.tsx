import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUp, ListPlus, Plus, Puzzle } from 'lucide-react';
import { Button, Chip, Menu } from '../components/ui';
import { HorizontalRail } from '../components/ui/HorizontalRail';
import { AddLiveDialog } from '../components/live/AddLiveDialog';
import { ChannelCard } from '../components/live/ChannelCard';
import { ChannelGrid } from '../components/live/ChannelGrid';
import { LiveFilterBar } from '../components/live/LiveFilterBar';
import { isNarrowed, NO_FILTERS, queryOf, readKept, sameChannel, type KeptFilters, type PassingFilters } from '../components/live/liveFilters';
import { countryName, languageBeside } from '../components/live/liveLabels';
import { channelAt, neighbours, placesIn } from '../components/live/livePages';
import { kindsOf, setLiveSearch } from '../components/live/liveSearch';
import { useMinute } from '../components/live/programmes';
import { useLivePages, type LivePages } from '../components/live/useLivePages';
import { useLiveSearch } from '../components/live/useLiveSearch';
import type { LiveChannel, LiveKind } from '../types/live';
import { isRadioAddress } from '../types/live';
import { useAfter } from '../utils/useAfter';
import { useSessionState } from '../utils/useSessionState';
import './live.css';

const RECENT = 20;
/** Television above radio shows its first rows; its heading leads to all of it. */
const ROWS_ABOVE = 3;
const FILTERS_KEY = 'live_filters';
/** What the first version kept: one country. */
const COUNTRY_KEY = 'live_country';
const FAVOURITES_KEY = 'live_favourites';

/** No country and no language chosen: the viewer's region. */
const REGION: KeptFilters = { languages: [] };

const NOUN: Record<LiveKind, string> = { tv: 'channel', radio: 'station' };
const number = (value: number): string => value.toLocaleString();
const counted = (value: number, noun: string): string => `${number(value)} ${noun}${value === 1 ? '' : 's'}`;

interface LiveViewProps {
  /** The player covers the screen; what was watched is read again when it leaves. */
  watching: boolean;
  /** Plays a channel; `list` is what next and previous move through. */
  onPlay: (channel: LiveChannel, list: LiveChannel[]) => void;
  onOpenExtensions: () => void;
}

export const LiveView: React.FC<LiveViewProps> = ({ watching, onPlay, onOpenExtensions }) => {
  const { text, scope } = useLiveSearch();
  const searching = text.trim() !== '';
  /** Null until the saved choice is read; nothing is asked for before that. */
  const [saved, setSaved] = useSessionState<KeptFilters | null>('live.kept', null);
  const kept = saved ?? REGION;
  const [passing, setPassing] = useSessionState<PassingFilters>('live.passing', NO_FILTERS);
  const [favourites, setFavourites] = useState<LiveChannel[]>([]);
  const [recent, setRecent] = useState<LiveChannel[]>([]);
  const [adding, setAdding] = useState(false);
  const now = useMinute();
  const screen = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const api = window.cloudstream;
    if (!saved) {
      void Promise.all([api?.getSetting(FILTERS_KEY, ''), api?.getSetting(COUNTRY_KEY, '-')]).then(([filters = '', country = '-']) =>
        setSaved(readKept(filters, country))
      );
    }
    void api?.getSetting(FAVOURITES_KEY, '[]').then((list) => {
      try {
        setFavourites(JSON.parse(list) as LiveChannel[]);
      } catch {
        setFavourites([]);
      }
    });
    // Read once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (watching) return;
    void window.cloudstream?.listHistory?.({ type: 'live', limit: 100 }).then((history) => {
      const seen = new Map<string, LiveChannel>();
      for (const event of history?.items ?? []) {
        if (!event.mediaUrl || seen.has(event.mediaUrl)) continue;
        seen.set(event.mediaUrl, {
          name: event.title,
          url: event.mediaUrl,
          apiName: event.source?.providerName ?? '',
          type: 'Live',
          posterUrl: event.posterUrl,
          country: '',
          language: '',
          categories: [],
        });
      }
      setRecent([...seen.values()].slice(0, RECENT));
    });
  }, [watching]);

  const query = useMemo(() => saved && queryOf(text, saved, passing), [text, saved, passing]);
  const kinds = kindsOf(scope);
  const tv = useLivePages('tv', kinds.includes('tv') ? query : null);
  const radio = useLivePages('radio', kinds.includes('radio') ? query : null);
  const lists: Record<LiveKind, LivePages> = { tv, radio };

  const changeKept = (next: KeptFilters) => {
    setSaved(next);
    void window.cloudstream?.setSetting(FILTERS_KEY, JSON.stringify(next));
  };
  const reset = () => {
    changeKept(REGION);
    setPassing(NO_FILTERS);
  };
  // The countries of one search are no part of the next.
  useEffect(() => {
    if (!searching) setPassing((last) => (last.searchCountries.length > 0 ? { ...last, searchCountries: [] } : last));
  }, [searching, setPassing]);

  // Another question starts at its top; the same one, come back to, where it was left.
  const question = JSON.stringify([query, scope]);
  const asked = useRef(question);
  const toTop = useCallback(() => screen.current?.closest('.view-viewport')?.scrollTo({ top: 0 }), []);
  useEffect(() => {
    if (asked.current === question) return;
    const first = asked.current.startsWith('[null');
    asked.current = question;
    if (!first) toTop();
  }, [question, toTop]);

  // Enter or the down arrow in the box at the top of the window.
  useEffect(() => {
    const enter = () => screen.current?.querySelector<HTMLElement>('.channel-grid .channel-card__play[tabindex="0"]')?.focus();
    window.addEventListener('cs3:focus-live-list', enter);
    return () => window.removeEventListener('cs3:focus-live-list', enter);
  }, []);

  const isFavourite = (channel: LiveChannel) => favourites.some((f) => sameChannel(f, channel));
  const toggleFavourite = (channel: LiveChannel) => {
    const next = isFavourite(channel)
      ? favourites.filter((f) => !sameChannel(f, channel))
      : [...favourites, { ...channel, programmes: undefined }];
    setFavourites(next);
    void window.cloudstream?.setSetting(FAVOURITES_KEY, JSON.stringify(next));
  };

  const pages = kinds.map((kind) => lists[kind].results?.about);
  const oneCountry = !searching && pages.find((page) => page)?.countries.length === 1;
  const detailOf = (channel: LiveChannel): string =>
    [
      languageBeside(channel.name, channel.language),
      channel.from,
      !oneCountry && channel.country && countryName(channel.country),
    ]
      .filter(Boolean)
      .join(' · ');

  const narrowed = isNarrowed(kept, passing);
  const browsing = !searching && passing.categories.length + passing.sources.length === 0;
  const platforms = (tv.results?.about.options.sources ?? []).filter(({ origin, count }) => origin === 'extension' && count > 0);

  const shelf = (title: string, channels: LiveChannel[]) => {
    const ours = channels.filter((channel) => kinds.includes(isRadioAddress(channel.url) ? 'radio' : 'tv'));
    return (
      ours.length > 0 && (
        <section>
          <h3 className="channel-shelf__title">{title}</h3>
          <HorizontalRail label={title} trackClassName="channel-rail" itemCount={ours.length}>
            {ours.map((channel) => (
              <ChannelCard
                key={channel.url}
                channel={channel}
                now={now}
                detail={detailOf(channel)}
                favourite={isFavourite(channel)}
                onPlay={() => onPlay(channel, ours)}
                onToggleFavourite={() => toggleFavourite(channel)}
              />
            ))}
          </HorizontalRail>
        </section>
      )
    );
  };

  const settled = kinds.every((kind) => (lists[kind].results && !lists[kind].old) || lists[kind].error);
  const total = kinds.reduce((sum, kind) => sum + (lists[kind].results?.total ?? 0), 0);
  const nothing = settled && total === 0 && kinds.every((kind) => !lists[kind].error);
  const noSource = kinds.every((kind) => lists[kind].results?.about.options.sources.length === 0);
  /** A half that is known to be empty is left out, and the other then has the screen. */
  const without = (kind: LiveKind) => scope === 'both' && !lists[kind].old && lists[kind].results?.total === 0;
  const other: LiveKind | null = scope === 'both' ? null : scope === 'tv' ? 'radio' : 'tv';

  return (
    <div className="live-view" ref={screen}>
      <div className="screen-head">
        <div className="screen-head__titles">
          <h2 className="screen-head__title">{searching ? `“${text.trim()}”` : 'Live TV & radio'}</h2>
        </div>
        <div className="screen-head__actions">
          <Menu
            label="Add channels"
            trigger={(props) => <Button {...props} icon={Plus}>Add</Button>}
            items={[
              { label: 'Playlist or stream address', description: 'An address or a file of channels, or one stream to play.', icon: ListPlus, onSelect: () => setAdding(true) },
              { label: 'Extensions', description: 'Channels of the extensions you install are listed here.', icon: Puzzle, onSelect: onOpenExtensions },
            ]}
          />
        </div>
      </div>

      {adding && (
        <AddLiveDialog
          onClose={() => setAdding(false)}
          onAdded={({ playlist, channel }) => {
            setAdding(false);
            if (channel) onPlay(channel, [channel]);
            if (playlist) {
              setLiveSearch({ text: '', scope: scope === 'radio' ? 'tv' : scope });
              setPassing({ ...NO_FILTERS, sources: [playlist.id] });
            }
          }}
        />
      )}

      <LiveFilterBar
        pages={pages}
        searching={searching}
        kept={kept}
        passing={passing}
        onKept={changeKept}
        onPassing={setPassing}
        onReset={narrowed ? reset : undefined}
      />

      {browsing && platforms.length > 0 && (
        <section>
          <h3 className="channel-shelf__title">From your extensions</h3>
          <HorizontalRail label="your extensions" trackClassName="live-platforms" itemCount={platforms.length}>
            {platforms.map(({ value, name, count }) => (
              <Chip key={value} count={count} onClick={() => setPassing({ ...passing, sources: [value] })}>{name}</Chip>
            ))}
          </HorizontalRail>
        </section>
      )}
      {browsing && shelf('Favourites', favourites)}
      {browsing && shelf('Recent', recent)}

      <p className="sr-only" role="status">{settled && !nothing ? kinds.map((kind) => lists[kind].results && counted(lists[kind].results.total, NOUN[kind])).filter(Boolean).join(', ') : ''}</p>

      {nothing ? (
        <div className="empty-state empty-state--compact">
          <p>
            {noSource
              ? 'No source is turned on. They are under Extensions, Built-in sources.'
              : searching
                ? `No ${other ? NOUN[scope as LiveKind] : 'channel or station'} matches “${text.trim()}”.`
                : `No ${other ? NOUN[scope as LiveKind] : 'channel or station'} matches these filters.`}
          </p>
          <div className="live-view__ways">
            {noSource && <Button onClick={onOpenExtensions}>Open Extensions</Button>}
            {!noSource && narrowed && <Button onClick={reset}>Clear filters</Button>}
            {!noSource && other && <Button onClick={() => setLiveSearch({ scope: 'both' })}>{`${searching ? 'Search' : 'Show'} ${other === 'radio' ? 'radio' : 'TV'} too`}</Button>}
          </div>
        </div>
      ) : (
        kinds.filter((kind) => !without(kind)).map((kind) => (
          <LiveSection
            key={kind}
            kind={kind}
            list={lists[kind]}
            above={scope === 'both' && kind === 'tv' && !without('radio')}
            onAll={() => setLiveSearch({ scope: kind })}
            onPlay={onPlay}
            detailOf={detailOf}
            now={now}
            isFavourite={isFavourite}
            onToggleFavourite={toggleFavourite}
          />
        ))
      )}
    </div>
  );
};

interface LiveSectionProps {
  kind: LiveKind;
  list: LivePages;
  /** Television above radio: its first rows only. */
  above: boolean;
  onAll: () => void;
  onPlay: LiveViewProps['onPlay'];
  detailOf: (channel: LiveChannel) => string;
  now: number;
  isFavourite: (channel: LiveChannel) => boolean;
  onToggleFavourite: (channel: LiveChannel) => void;
}

const LiveSection: React.FC<LiveSectionProps> = ({ kind, list, above, onAll, onPlay, detailOf, now, isFavourite, onToggleFavourite }) => {
  const { results, old, error, changed } = list;
  const section = useRef<HTMLElement>(null);
  const slow = useAfter(!results && !error, 4_000);

  const heading = !results
    ? kind === 'radio' ? 'Radio stations' : 'TV channels'
    : results.more
      ? 'Radio stations · most played first'
      : counted(results.total, kind === 'radio' ? 'radio station' : 'TV channel');
  const more = changed && results ? changed.total - results.total : 0;

  return (
    <section ref={section} className={`live-section${old && results ? ' live-section--old' : ''}`} aria-busy={old || undefined}>
      <h3 className="channel-shelf__title">{heading}</h3>
      {slow && <p className="live-section__note" role="status">Getting the {NOUN[kind]} list for the first time…</p>}
      {changed && (
        <div className="live-section__changed">
          <Button
            size="compact"
            icon={ArrowUp}
            onClick={() => {
              list.showChanged();
              section.current?.scrollIntoView({ block: 'start' });
            }}
          >
            {more > 0 ? counted(more, `more ${NOUN[kind]}`) : 'Show the updated list'}
          </Button>
        </div>
      )}
      {(results || !error) && (
        <ChannelGrid
          label={kind === 'radio' ? 'Radio stations' : 'TV channels'}
          places={results ? placesIn(results) : 24}
          rows={above ? ROWS_ABOVE : undefined}
          channelAt={(index) => (results ? channelAt(results, index) : undefined)}
          detailOf={detailOf}
          now={now}
          isFavourite={isFavourite}
          onPlay={(index, channel) => onPlay(channel, results ? neighbours(results, index) : [channel])}
          onToggleFavourite={onToggleFavourite}
          onView={list.onView}
          whole={
            results && (
              <div className="live-section__all">
                <Button size="compact" onClick={onAll}>All {counted(results.total, NOUN[kind])}</Button>
              </div>
            )
          }
        />
      )}
      {error && (
        <div className="live-section__error" role="alert">
          <p>{error}</p>
          <Button size="compact" onClick={list.retry}>Try again</Button>
        </div>
      )}
      {results?.about.failed?.length ? (
        <p className="live-section__note">{results.about.failed.join(', ')} could not be read just now.</p>
      ) : null}
    </section>
  );
};
