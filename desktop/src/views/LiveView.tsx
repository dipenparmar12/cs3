import React, { useEffect, useMemo, useState } from 'react';
import { Loader2, Plus, RadioTower, Tv } from 'lucide-react';
import { Button, Chip, SearchInput, Select } from '../components/ui';
import { AddLiveDialog } from '../components/live/AddLiveDialog';
import { ChannelCard } from '../components/live/ChannelCard';
import { countryName, categoryLabel, LEADING_CATEGORIES } from '../components/live/liveLabels';
import { useMinute } from '../components/live/programmes';
import type { LiveChannel, LiveKind, LivePage } from '../types/live';
import { isRadioAddress } from '../types/live';
import { useSessionState } from '../utils/useSessionState';
import './live.css';

const PAGE = 120;
const RECENT = 12;
const COUNTRY_KEY = 'live_country';
const FAVOURITES_KEY = 'live_favourites';

interface LiveListProps extends LiveViewProps {
  kind: LiveKind;
  onKind: (kind: LiveKind) => void;
}

interface LiveViewProps {
  /** The player covers the screen; what was watched is read again when it leaves. */
  watching: boolean;
  /** Plays a channel; `list` is what next and previous move through. */
  onPlay: (channel: LiveChannel, list: LiveChannel[]) => void;
}

export const LiveView: React.FC<LiveViewProps> = (props) => {
  const [kind, setKind] = useSessionState<LiveKind>('live.kind', 'tv');
  // Keyed: television and radio keep their own filters.
  return <LiveList key={kind} kind={kind} onKind={setKind} {...props} />;
};

const LiveList: React.FC<LiveListProps> = ({ kind, onKind, watching, onPlay }) => {
  const [text, setText] = useSessionState(`live.${kind}.text`, '');
  const [language, setLanguage] = useSessionState(`live.${kind}.language`, '');
  const [category, setCategory] = useSessionState(`live.${kind}.category`, '');
  const [source, setSource] = useSessionState(`live.${kind}.source`, '');
  const [adding, setAdding] = useState(false);
  const now = useMinute();
  const [limit, setLimit] = useSessionState(`live.${kind}.limit`, PAGE);
  /** `undefined` until the saved choice is read; `null` when there is none, which asks for the viewer's own. */
  const [country, setCountry] = useState<string | null | undefined>(undefined);
  const [page, setPage] = useSessionState<LivePage | null>(`live.${kind}.page`, null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [favourites, setFavourites] = useState<LiveChannel[]>([]);
  const [recent, setRecent] = useState<LiveChannel[]>([]);

  useEffect(() => {
    const api = window.cloudstream;
    void api?.getSetting(COUNTRY_KEY, '-').then((saved) => setCountry(saved === '-' ? null : saved));
    void api?.getSetting(FAVOURITES_KEY, '[]').then((saved) => {
      try {
        setFavourites(JSON.parse(saved) as LiveChannel[]);
      } catch {
        setFavourites([]);
      }
    });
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
      setRecent([...seen.values()]);
    });
  }, [watching]);

  useEffect(() => {
    if (country === undefined) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      const answer = await window.cloudstream?.getLiveChannels({
        kind,
        text,
        country: country ?? undefined,
        language,
        category,
        source,
        limit,
      });
      if (cancelled) return;
      setError(answer?.page ? null : (answer?.error ?? 'The channel list could not be read.'));
      if (answer?.page) setPage(answer.page);
    }, text ? 200 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [kind, text, country, language, category, source, limit, attempt, setPage]);

  useEffect(() => {
    if (!page?.guidePending) return;
    const timer = window.setTimeout(() => setAttempt((n) => n + 1), 4_000);
    return () => window.clearTimeout(timer);
  }, [page]);

  const narrow = (change: () => void) => {
    change();
    setLimit(PAGE);
  };

  const chooseCountry = (next: string) =>
    narrow(() => {
      setCountry(next);
      setLanguage('');
      void window.cloudstream?.setSetting(COUNTRY_KEY, next);
    });

  const chooseSource = (next: string) =>
    narrow(() => {
      setSource(next);
      setLanguage('');
      setCategory('');
    });

  const isFavourite = (channel: LiveChannel) => favourites.some((f) => f.url === channel.url);
  const toggleFavourite = (channel: LiveChannel) => {
    const next = isFavourite(channel)
      ? favourites.filter((f) => f.url !== channel.url)
      : [...favourites, { ...channel, programmes: undefined }];
    setFavourites(next);
    void window.cloudstream?.setSetting(FAVOURITES_KEY, JSON.stringify(next));
  };

  const countries = useMemo(
    () =>
      (page?.countries ?? [])
        .map((option) => ({
          value: option.value,
          label: `${countryName(option.value)} (${option.count.toLocaleString()})`,
        }))
        .sort((a, b) => a.label.localeCompare(b.label)),
    [page?.countries]
  );

  const ours = (channel: LiveChannel) => isRadioAddress(channel.url) === (kind === 'radio');
  const filtered = Boolean(text || language || category);
  const offered = page?.categories ?? [];
  const leading = LEADING_CATEGORIES[kind].filter(
    (id) => id === category || offered.some((option) => option.value === id)
  );
  const others = offered.filter((option) => !LEADING_CATEGORIES[kind].includes(option.value));
  const what = kind === 'radio' ? 'station' : 'channel';

  const grid = (channels: LiveChannel[]) => (
    <div className="channel-grid">
      {channels.map((channel) => (
        <ChannelCard
          key={channel.url}
          channel={channel}
          now={now}
          favourite={isFavourite(channel)}
          onPlay={() => onPlay(channel, channels)}
          onToggleFavourite={() => toggleFavourite(channel)}
        />
      ))}
    </div>
  );
  const shelf = (title: string, channels: LiveChannel[]) =>
    channels.length > 0 && (
      <section>
        <h3 className="channel-shelf__title">{title}</h3>
        {grid(channels)}
      </section>
    );

  return (
    <div className="live-view">
      <div className="screen-head">
        <div className="screen-head__titles">
          <h2 className="screen-head__title">Live</h2>
          <div className="live-kinds" role="group" aria-label="What to show">
            <Chip icon={Tv} selected={kind === 'tv'} onClick={() => onKind('tv')}>TV</Chip>
            <Chip icon={RadioTower} selected={kind === 'radio'} onClick={() => onKind('radio')}>Radio</Chip>
          </div>
        </div>
        <div className="screen-head__actions">
          <SearchInput
            value={text}
            onChange={(value) => narrow(() => setText(value))}
            label={`Find a ${what}`}
          />
          <Button icon={Plus} onClick={() => setAdding(true)}>Add</Button>
        </div>
      </div>

      {adding && (
        <AddLiveDialog
          onClose={() => setAdding(false)}
          onAdded={({ playlist, channel }) => {
            setAdding(false);
            if (channel) onPlay(channel, [channel]);
            if (playlist) {
              if (kind !== 'tv') onKind('tv');
              else chooseSource(playlist.id);
            }
          }}
        />
      )}

      <div className="live-filters">
        {(page?.sources?.length ?? 0) > 0 && (
          <Select
            aria-label="Source"
            value={page?.source ?? ''}
            onChange={(e) => chooseSource(e.target.value)}
            options={[
              { value: '', label: 'Every source' },
              ...page!.sources!.map(({ id, name }) => ({ value: id, label: name })),
            ]}
          />
        )}
        {(countries.length > 0 || !page) && <Select
          aria-label="Country"
          value={text ? '' : (country ?? page?.country ?? '')}
          disabled={Boolean(text)}
          title={text ? 'A name is looked for in every country' : undefined}
          onChange={(e) => chooseCountry(e.target.value)}
          options={[{ value: '', label: 'Every country' }, ...countries]}
        />}
        <Select
          aria-label="Language"
          value={language}
          onChange={(e) => narrow(() => setLanguage(e.target.value))}
          options={[
            { value: '', label: 'Any language' },
            ...(language && !page?.languages.some((o) => o.value === language)
              ? [{ value: language, label: language }]
              : []),
            ...(page?.languages ?? []).map((o) => ({ value: o.value, label: `${o.value} (${o.count.toLocaleString()})` })),
          ]}
        />
        <div className="live-filters__chips" role="group" aria-label="Category">
          <Chip selected={!category} onClick={() => narrow(() => setCategory(''))}>All</Chip>
          {leading.map((id) => (
            <Chip key={id} selected={category === id} onClick={() => narrow(() => setCategory(id))}>
              {categoryLabel(id)}
            </Chip>
          ))}
          {others.length > 0 && (
            <Select
              size="compact"
              aria-label="More categories"
              value={others.some((o) => o.value === category) ? category : ''}
              onChange={(e) => narrow(() => setCategory(e.target.value))}
              options={[
                { value: '', label: 'More' },
                ...others.map((o) => ({ value: o.value, label: `${categoryLabel(o.value)} (${o.count.toLocaleString()})` })),
              ]}
            />
          )}
        </div>
      </div>

      {!filtered && shelf('Favourites', favourites.filter(ours))}
      {!filtered && shelf('Recent', recent.filter(ours).slice(0, RECENT))}

      {error ? (
        <div className="empty-state empty-state--compact" role="alert">
          <p>{error}</p>
          <Button onClick={() => setAttempt((n) => n + 1)}>Try again</Button>
        </div>
      ) : !page ? (
        <div className="empty-state empty-state--compact" role="status">
          <Loader2 className="spin" size={24} aria-hidden />
          <p>Getting the {what} list…</p>
        </div>
      ) : page.total === 0 ? (
        <div className="empty-state empty-state--compact">
          <p>
            {filtered
              ? `No ${what} matches.`
              : `No ${what} source is turned on. They are under Extensions, Built-in sources.`}
          </p>
        </div>
      ) : (
        <section>
          <h3 className="channel-shelf__title">
            {page.mostPlayed
              ? `The ${page.total.toLocaleString()} most played ${what}s`
              : `${page.total.toLocaleString()} ${what}${page.total === 1 ? '' : 's'}`}
          </h3>
          {grid(page.channels)}
          {page.channels.length < page.total && (
            <div className="live-view__more">
              <Button onClick={() => setLimit(limit + PAGE)}>Show more</Button>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
