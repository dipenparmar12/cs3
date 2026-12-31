import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowUp, ListPlus, Plus, Puzzle } from 'lucide-react';
import { Button, Chip, Menu } from '../components/ui';
import { ClearRowActions } from '../components/ClearRowActions';
import { HorizontalRail } from '../components/ui/HorizontalRail';
import { AddLiveDialog } from '../components/live/AddLiveDialog';
import { ChannelCard, ChannelPlace } from '../components/live/ChannelCard';
import { ChannelGrid } from '../components/live/ChannelGrid';
import { GuideTimes } from '../components/live/GuideTimes';
import { LiveFilterBar } from '../components/live/LiveFilterBar';
import { DEFAULT_LOOK, isNarrowed, NO_FILTERS, NOTHING_KEPT, queryOf, readKept, readLook, type KeptFilters, type LiveLook, type PassingFilters } from '../components/live/liveFilters';
import { LiveGroups, type LivePlace } from '../components/live/LiveGroups';
import { countryName, languageBeside } from '../components/live/liveLabels';
import { channelAt, neighbours, placesIn, type LiveResults } from '../components/live/livePages';
import { kindsOf, setLiveSearch } from '../components/live/liveSearch';
import { guideWindow, useMinute, type GuideWindow } from '../components/live/programmes';
import { useLivePages, type LivePages } from '../components/live/useLivePages';
import { useLiveFavourites } from '../components/live/useLiveFavourites';
import { useLiveSearch } from '../components/live/useLiveSearch';
import type { LiveChannel, LiveKind } from '../types/live';
import { isRadioAddress } from '../types/live';
import { useAfter } from '../utils/useAfter';
import { useSessionState } from '../utils/useSessionState';
import './live.css';

/** Cards on the Recent row. */
const RECENT = 20;
/** Up to here a list ends within a screen, and the next one can follow it. Also the places drawn before the first answer. */
const FEW = 24;
/** Stations in the row beside television. */
const SHELF = 20;
const SLOW_MS = 4_000;
const FILTERS_KEY = 'live_filters';
/** What the first version kept: one country. */
const COUNTRY_KEY = 'live_country';

const LOOK_KEY = 'live_view';

const NOUN: Record<LiveKind, string> = { tv: 'channel', radio: 'station' };
const number = (value: number): string => value.toLocaleString();
const counted = (value: number, noun: string): string => `${number(value)} ${noun}${value === 1 ? '' : 's'}`;

interface LiveViewProps {
  /** The player covers the screen; what was watched is read again when it leaves. */
  watching: boolean;
  /** The address of what is on in the player, small or as a bar too. */
  playingUrl?: string;
  /** Plays a channel; `list` is what next and previous move through. */
  onPlay: (channel: LiveChannel, list: LiveChannel[]) => void;
  onOpenExtensions: () => void;
}

export const LiveView: React.FC<LiveViewProps> = ({ watching, playingUrl, onPlay, onOpenExtensions }) => {
  const { text, scope } = useLiveSearch();
  const searching = text.trim() !== '';
  /** Null until the saved choice is read; nothing is asked for before that. */
  const [saved, setSaved] = useSessionState<KeptFilters | null>('live.kept', null);
  const kept = saved ?? NOTHING_KEPT;
  const [savedLook, setLook] = useSessionState<LiveLook | null>('live.look', null);
  const look = savedLook ?? DEFAULT_LOOK;
  const [chosenPlace, setPlace] = useSessionState<LivePlace>('live.place', 'all');
  const [passing, setPassing] = useSessionState<PassingFilters>('live.passing', NO_FILTERS);
  const { favourites, isFavourite, toggleFavourite } = useLiveFavourites();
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
      void api?.getSetting(LOOK_KEY, '').then((look = '') => setLook(readLook(look)));
    }
    // Read once, when the screen opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const readRecent = useCallback(async () => {
    const played = await window.cloudstream?.getRecentChannels?.(RECENT);
    if (!played?.ok) return;
    setRecent(
      played.events.map((event) => ({
        name: event.title,
        url: event.mediaUrl,
        apiName: event.source?.providerName ?? '',
        type: 'Live',
        posterUrl: event.posterUrl,
        country: '',
        language: '',
        categories: [],
      }))
    );
  }, []);
  useEffect(() => {
    if (!watching) void readRecent();
  }, [watching, readRecent]);

  /** The place on the Recent row whose card was just removed: the focus goes to the one that takes it. */
  const emptied = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (emptied.current === null) return;
    const left = screen.current?.querySelectorAll<HTMLElement>('.live-recent .channel-card__remove') ?? [];
    const next = left[Math.min(emptied.current, left.length - 1)] ?? screen.current?.querySelector<HTMLElement>('.live-filters button');
    emptied.current = null;
    next?.focus({ preventScroll: true });
  }, [recent]);

  const asksGuide = look.layout === 'guide' && scope !== 'radio';
  const query = useMemo(
    () => saved && savedLook && { ...queryOf(text, saved, passing, savedLook.order), ...(asksGuide ? { guide: true } : {}) },
    [text, saved, passing, savedLook, asksGuide]
  );
  const lines = look.layout !== 'grid';
  /** Two endless lists do not fit beside one set of groups: radio is one of them then. A search shows both, being short. */
  const kinds = lines && scope === 'both' && (!searching || asksGuide) ? (['tv'] as LiveKind[]) : kindsOf(scope);
  const tv = useLivePages('tv', kinds.includes('tv') ? query : null);
  const radio = useLivePages('radio', kinds.includes('radio') ? query : null);
  const lists: Record<LiveKind, LivePages> = { tv, radio };
  const hasGuide = scope !== 'radio' && Boolean(tv.results?.about.guide);
  const guided = asksGuide && tv.results?.about.guide === 'shown';
  const [step, setStep] = useState(0);
  const wide = useWide();
  const hours = useMemo(() => (guided ? guideWindow(now, step, wide ? 3 : 2) : undefined), [guided, now, step, wide]);

  const changeKept = (next: KeptFilters) => {
    setSaved(next);
    void window.cloudstream?.setSetting(FILTERS_KEY, JSON.stringify(next));
  };
  const changeLook = (next: LiveLook) => {
    setLook(next);
    void window.cloudstream?.setSetting(LOOK_KEY, JSON.stringify(next));
  };
  const reset = () => {
    setPlace('all');
    changeKept(NOTHING_KEPT);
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

  const pages = kinds.map((kind) => lists[kind].results?.about);
  const region = pages.find((page) => page)?.region ?? [];
  /** Not worth saying on every card: the one country that was chosen, or the viewer's own. */
  const obvious = !searching && kept.countries.length === 1 ? kept.countries[0] : region.length === 1 ? region[0] : undefined;
  const detailOf = (channel: LiveChannel): string =>
    [
      languageBeside(channel.name, channel.language),
      channel.from,
      channel.country && channel.country !== obvious && countryName(channel.country),
    ]
      .filter(Boolean)
      .join(' · ');

  const narrowed = isNarrowed(kept, passing);
  const browsing = !lines && !searching && passing.categories.length + passing.sources.length === 0;
  const platforms = (tv.results?.about.options.sources ?? []).filter(({ origin, count }) => origin === 'extension' && count > 0);

  // Read again rather than cut here: the one after the last shown moves up.
  const removeRecent = async (channel: LiveChannel, place: number) => {
    await window.cloudstream?.dismissRecentChannel?.(channel.url);
    emptied.current = place;
    await readRecent();
  };
  const clearRecent = async () => {
    await window.cloudstream?.clearRecentChannels?.(kinds);
    emptied.current = 0;
    await readRecent();
  };

  const inScope = (channels: LiveChannel[]) => channels.filter((channel) => kinds.includes(isRadioAddress(channel.url) ? 'radio' : 'tv'));
  const isPlaying = (channel: LiveChannel) => channel.url === playingUrl;
  const shelf = (title: string, ours: LiveChannel[], removable?: boolean) => {
    const heading = <h3 className="channel-shelf__title">{title}</h3>;
    return (
      ours.length > 0 && (
        <section className={removable ? 'live-recent' : undefined}>
          {removable ? (
            <div className="live-recent__head">
              {heading}
              <ClearRowActions
                row={title}
                kept="They stay in History"
                question={`Clear the row? ${scope === 'radio' ? 'Stations' : 'Channels'} stay in History, and playing one brings it back.`}
                onClear={clearRecent}
              />
            </div>
          ) : heading}
          <HorizontalRail label={title} trackClassName="channel-rail" itemCount={ours.length}>
            {ours.map((channel, place) => (
              <ChannelCard
                key={channel.url}
                channel={channel}
                now={now}
                detail={detailOf(channel)}
                favourite={isFavourite(channel)}
                playing={isPlaying(channel)}
                onPlay={() => onPlay(channel, ours)}
                onToggleFavourite={() => toggleFavourite(channel)}
                onRemove={removable ? () => void removeRecent(channel, place) : undefined}
              />
            ))}
          </HorizontalRail>
        </section>
      )
    );
  };

  const settled = kinds.every((kind) => (lists[kind].results && !lists[kind].old) || lists[kind].error);
  const total = kinds.reduce((sum, kind) => sum + (lists[kind].results?.total ?? 0), 0);
  /** Offline with nothing kept: said once, not for each half. */
  const lost = kinds.every((kind) => lists[kind].error && !lists[kind].results) ? lists[kinds[0]].error : null;
  const nothing = settled && total === 0 && kinds.every((kind) => !lists[kind].error);
  const noSource = kinds.every((kind) => lists[kind].results?.about.options.sources.length === 0);
  /** A half that is known to be empty is left out, and the other then has the screen. */
  const without = (kind: LiveKind) => kinds.length > 1 && !lists[kind].old && lists[kind].results?.total === 0;
  /** Two endless lists cannot follow each other: a long one of television goes on under a row of radio. */
  const shelved = kinds.length > 1 && !without('radio') && (tv.results ? tv.results.total > FEW : !tv.error);
  const other: LiveKind | null = scope === 'both' ? null : scope === 'tv' ? 'radio' : 'tv';

  const card = { onPlay, detailOf, now, isFavourite, isPlaying, onToggleFavourite: toggleFavourite, lines };
  // Kept channels come without their programmes, so the guide has no groups for them.
  const own = guided ? { favourites: [], recent: [] } : { favourites: inScope(favourites), recent: inScope(recent) };
  /** The last favourite can be taken off while they are what is shown. */
  const place: LivePlace = !lines || searching || chosenPlace === 'all' || own[chosenPlace].length === 0 ? 'all' : chosenPlace;
  const homeFirst = look.order === 'region' && !searching && kept.countries.length === 0;
  /** Left goes from the list to its group, Right back into the list. */
  const betweenColumns = (event: React.KeyboardEvent) => {
    if ((event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') || !(event.target instanceof HTMLButtonElement)) return;
    const from = event.target.closest('.live-groups') ? 'groups' : event.target.closest('.channel-grid') ? 'list' : null;
    const to =
      from === 'list' && event.key === 'ArrowLeft'
        ? (event.currentTarget.querySelector<HTMLElement>('.live-groups__group[aria-current]') ?? event.currentTarget.querySelector<HTMLElement>('.live-groups__group'))
        : from === 'groups' && event.key === 'ArrowRight'
          ? event.currentTarget.querySelector<HTMLElement>('.channel-grid .channel-card__play[tabindex="0"]')
          : null;
    if (!to) return;
    event.preventDefault();
    to.focus();
  };

  const answer = lost ? (
    <div className="empty-state empty-state--compact" role="alert">
      <p>{lost}</p>
      <Button onClick={() => kinds.forEach((kind) => lists[kind].retry())}>Try again</Button>
    </div>
  ) : nothing && guided && !searching && !narrowed ? (
    <div className="empty-state empty-state--compact" role="status">
      <p>{tv.results?.about.pending ? 'Reading the programme guide…' : 'The programme guide could not be read, or knows none of your channels.'}</p>
      <div className="live-view__ways"><Button onClick={() => changeLook({ ...look, layout: 'list' })}>Show the list</Button></div>
    </div>
  ) : nothing ? (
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
    kinds.filter((kind) => !without(kind) && !(kind === 'radio' && shelved)).map((kind) => (
      <LiveSection
        key={kind}
        kind={kind}
        list={lists[kind]}
        homeFirst={homeFirst}
        hours={kind === 'tv' ? hours : undefined}
        head={kind === 'tv' && hours && ((title) => <GuideTimes title={title} window={hours} now={now} step={step} onStep={setStep} />)}
        between={kind === 'tv' && shelved && !guided && <LiveShelf kind="radio" list={radio} homeFirst={homeFirst} onAll={() => setLiveSearch({ scope: 'radio' })} {...card} />}
        {...card}
      />
    ))
  );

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
        look={look}
        hasGuide={hasGuide}
        onLook={changeLook}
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
      {browsing && shelf('Favourites', inScope(favourites))}
      {browsing && shelf('Recent', inScope(recent).slice(0, RECENT), true)}

      <p className="sr-only" role="status">{settled && !nothing ? kinds.map((kind) => lists[kind].results && counted(lists[kind].results.total, NOUN[kind])).filter(Boolean).join(', ') : ''}</p>

      {lines && !searching ? (
        <div className="live-list" onKeyDown={betweenColumns}>
          <LiveGroups
            pages={pages}
            place={place}
            onPlace={setPlace}
            favourites={own.favourites.length}
            recent={own.recent.length}
            kept={kept}
            passing={passing}
            onKept={changeKept}
            onPassing={setPassing}
            grouping={look.groups}
            onGrouping={(groups) => changeLook({ ...look, groups })}
            other={
              scope === 'both'
                ? { label: 'Radio stations', onOpen: () => setLiveSearch({ scope: 'radio' }) }
                : scope === 'radio'
                  ? { label: 'TV channels', onOpen: () => setLiveSearch({ scope: 'both' }) }
                  : undefined
            }
          />
          <div className="live-list__rows">{place === 'all' ? answer : <OwnList channels={own[place]} title={place === 'favourites' ? 'Favourites' : 'Recent'} {...card} />}</div>
        </div>
      ) : (
        answer
      )}
    </div>
  );
};

/** Room for three hours of the guide beside the groups. */
const WIDE = '(min-width: 1200px)';
function useWide(): boolean {
  return useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(WIDE);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => window.matchMedia(WIDE).matches
  );
}

interface LiveListProps {
  kind: LiveKind;
  list: LivePages;
  /** The viewer's region comes first in it. */
  homeFirst: boolean;
  lines: boolean;
  isPlaying: (channel: LiveChannel) => boolean;
  onPlay: LiveViewProps['onPlay'];
  detailOf: (channel: LiveChannel) => string;
  now: number;
  isFavourite: (channel: LiveChannel) => boolean;
  onToggleFavourite: (channel: LiveChannel) => void;
}

const PLAIN: Record<LiveKind, string> = { tv: 'TV channels', radio: 'Radio stations' };

function headingOf(kind: LiveKind, results: LiveResults | null, slow: boolean, homeFirst: boolean): string {
  if (!results) return slow ? `${PLAIN[kind]} · getting the list for the first time…` : PLAIN[kind];
  const { more, total, about } = results;
  if (more) return homeFirst && about.region.length > 0 ? 'Radio stations · your region first, by how much they are played' : 'Radio stations · most played first';
  const all = counted(total, kind === 'radio' ? 'radio station' : 'TV channel');
  return homeFirst && about.near && about.near < total ? `${all} · the first ${number(about.near)} from your region` : all;
}

const Failure: React.FC<{ list: LivePages }> = ({ list }) => (
  <div className="live-section__error" role="alert">
    <p>{list.error}</p>
    <Button size="compact" onClick={list.retry}>Try again</Button>
  </div>
);

/** One endless list under its heading. `between` stands after its first rows. */
const LiveSection: React.FC<LiveListProps & { between?: React.ReactNode; head?: false | ((title: string) => React.ReactNode); hours?: GuideWindow }> = ({ kind, list, homeFirst, between, head, onPlay, ...card }) => {
  const { results, old, error, changed } = list;
  const section = useRef<HTMLElement>(null);
  const slow = useAfter(!results && !error, SLOW_MS);
  const more = changed && results ? changed.total - results.total : 0;

  return (
    <section ref={section} className={`live-section${old && results ? ' live-section--old' : ''}`} aria-busy={old || undefined}>
      {head ? head(`${counted(results?.total ?? 0, 'channel')} with a programme guide`) : <h3 className="channel-shelf__title">{headingOf(kind, results, slow, homeFirst)}</h3>}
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
          label={PLAIN[kind]}
          places={results ? placesIn(results) : FEW}
          channelAt={(index) => (results ? channelAt(results, index) : undefined)}
          onPlay={(index, channel) => onPlay(channel, results ? neighbours(results, index) : [channel])}
          onView={list.onView}
          between={between && <>{between}<h3 className="channel-shelf__title">More {PLAIN[kind]}</h3></>}
          {...card}
        />
      )}
      {error && <Failure list={list} />}
      {results?.about.failed?.length ? (
        <p className="live-section__note">{results.about.failed.join(', ')} could not be read just now.</p>
      ) : null}
    </section>
  );
};

/** The first of a list in one row, beside another that is endless. */
const LiveShelf: React.FC<LiveListProps & { onAll: () => void }> = ({ kind, list, homeFirst, onAll, onPlay, detailOf, now, isFavourite, isPlaying, onToggleFavourite }) => {
  const { results, old, error, onView } = list;
  const slow = useAfter(!results && !error, SLOW_MS);
  useEffect(() => onView(0, SHELF, true), [onView]);
  const places = results ? Math.min(SHELF, results.total) : SHELF;
  const channels = Array.from({ length: places }, (_, index) => results && channelAt(results, index));
  const loaded = channels.filter((channel): channel is LiveChannel => Boolean(channel));

  return (
    <section className={`live-shelf${old && results ? ' live-section--old' : ''}`} aria-busy={old || undefined}>
      <div className="live-shelf__head">
        <h3 className="channel-shelf__title">{headingOf(kind, results, slow, homeFirst)}</h3>
        {results && results.total > 0 && <Button size="compact" variant="ambient" onClick={onAll}>All {NOUN[kind]}s</Button>}
      </div>
      {error ? <Failure list={list} /> : (
        <HorizontalRail label={PLAIN[kind]} trackClassName="channel-rail" itemCount={places}>
          {channels.map((channel, index) =>
            channel ? (
              <ChannelCard
                key={channel.url}
                channel={channel}
                now={now}
                detail={detailOf(channel)}
                favourite={isFavourite(channel)}
                playing={isPlaying(channel)}
                onPlay={() => onPlay(channel, loaded)}
                onToggleFavourite={() => onToggleFavourite(channel)}
              />
            ) : (
              <ChannelPlace key={index} />
            )
          )}
        </HorizontalRail>
      )}
    </section>
  );
};

const nothingToAsk = () => undefined;

/** The viewer's favourites or recent ones in the list: they are all here, so nothing is asked for. */
const OwnList: React.FC<Omit<LiveListProps, 'kind' | 'list' | 'homeFirst'> & { title: string; channels: LiveChannel[] }> = ({ title, channels, onPlay, ...card }) => (
  <section className="live-section">
    <h3 className="channel-shelf__title">{title}</h3>
    <ChannelGrid label={title} places={channels.length} channelAt={(index) => channels[index]} onPlay={(_, channel) => onPlay(channel, channels)} onView={nothingToAsk} {...card} />
  </section>
);
