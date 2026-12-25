import React, { useEffect, useState } from 'react';
import { ChevronDown, Minus, Plus } from 'lucide-react';
import {
  DEFAULT_DISCOVERY_MODE, DEFAULT_MIX, DEFAULT_PAUSE_AFTER_LINKS, DEFAULT_PROVIDER_LIMIT, DEFAULT_PROVIDER_ORDER, DISCOVERY_MODE_KEY,
  discoveryModeOf, INITIAL_PROVIDER_LIMIT, initialProviderLimit, MAX_MIX_PLACES, mixOf,
  PAUSE_AFTER_LINKS_KEY, PAUSE_AFTER_LINKS_OPTIONS, pauseAfterLinks, PROVIDER_MIX_KEY,
  PROVIDER_ORDER_KEY, providerOrderOf, REUSE_SOURCES_KEY, SOURCE_FALLBACK_KEY, type ProviderMix,
} from '../../types/api';
import { Button, RadioGroup, Select, Switch } from '../ui';
import { SettingGroup, SettingRow } from './SettingRow';
import { ExtensionUpdateSettings } from './ExtensionUpdateSettings';
import {
  mixShares, numberChoices, SCORE_SETTINGS_CHANGED, settingsFor, strategyOf, type SearchStrategy, type StrategySettings,
} from './sourceSearchModel';

const STRATEGIES: Array<{ value: SearchStrategy; label: string; description: string }> = [
  { value: 'balanced', label: 'Balanced', description: 'Reliable sources, random ones and new ones, mixed' },
  { value: 'reliable', label: 'Reliable first', description: 'Those that played best for you' },
  { value: 'shuffle', label: 'Random', description: 'A new order every time' },
  { value: 'everything', label: 'Everything', description: 'Asks every source you have on. Slower' },
];
const YOUR_ORDER = { value: 'configured' as const, label: 'Your order', description: 'The order of your extensions' };

const KINDS: Array<{ kind: keyof ProviderMix; label: string }> = [
  { kind: 'reliable', label: 'Reliable' },
  { kind: 'random', label: 'Random' },
  { kind: 'fits', label: 'Fits you' },
  { kind: 'recent', label: 'Worked lately' },
  { kind: 'fresh', label: 'New to you' },
];

const save = (key: string, value: unknown) => void window.cloudstream?.setSetting(key, value);

/** Settings → Sources → Finding videos: who is asked, how many, and what happens when one has nothing. */
export const SourceSearchSettings: React.FC = () => {
  const [search, setSearch] = useState<StrategySettings>({ order: DEFAULT_PROVIDER_ORDER, limit: DEFAULT_PROVIDER_LIMIT, scored: false });
  const [keepsScore, setKeepsScore] = useState(true);
  // Offered to whoever has it, and still there after trying another choice.
  const [hadOwnOrder, setHadOwnOrder] = useState(false);
  const [atOnce, setAtOnce] = useState<{ value: number; min: number; max: number; def: number } | null>(null);
  const [fallback, setFallback] = useState(true);
  const [keepLooking, setKeepLooking] = useState(true);
  const [pauseAfter, setPauseAfter] = useState(DEFAULT_PAUSE_AFTER_LINKS);
  const [reuse, setReuse] = useState(true);
  const [inAdvance, setInAdvance] = useState(true);
  const [mix, setMix] = useState<ProviderMix>(DEFAULT_MIX);
  const [mixOpen, setMixOpen] = useState(false);

  useEffect(() => {
    const api = window.cloudstream;
    if (!api) return;
    const readScores = async () => {
      const response = await api.getAnalyticsSettings();
      if (!response.ok) return;
      setKeepsScore(response.settings.enabled);
      setSearch((now) => ({ ...now, scored: response.settings.applyToRanking }));
    };
    void (async () => {
      const order = providerOrderOf(await api.getSetting(PROVIDER_ORDER_KEY, DEFAULT_PROVIDER_ORDER));
      const limit = initialProviderLimit(await api.getSetting(INITIAL_PROVIDER_LIMIT, ''));
      setHadOwnOrder(order === 'configured');
      setSearch((now) => ({ ...now, order, limit }));
      setKeepLooking(discoveryModeOf(await api.getSetting(DISCOVERY_MODE_KEY, DEFAULT_DISCOVERY_MODE)) === 'all');
      setPauseAfter(pauseAfterLinks(await api.getSetting(PAUSE_AFTER_LINKS_KEY, '')));
      setFallback((await api.getSetting(SOURCE_FALLBACK_KEY, 'true')) !== 'false');
      setReuse((await api.getSetting(REUSE_SOURCES_KEY, 'true')) !== 'false');
      setMix(mixOf(await api.getSetting(PROVIDER_MIX_KEY, '')));
    })();
    void readScores();
    void api.getSearchConcurrency().then(setAtOnce);
    void api.getSourcePrefetchSetting().then((response) => response.ok && setInAdvance(response.enabled));
    // The switch for keeping score is further down this page.
    window.addEventListener(SCORE_SETTINGS_CHANGED, readScores);
    return () => window.removeEventListener(SCORE_SETTINGS_CHANGED, readScores);
  }, []);

  const strategy = strategyOf(search);
  const choose = (next: SearchStrategy) => {
    const settings = settingsFor(next, search);
    setSearch(settings);
    save(PROVIDER_ORDER_KEY, settings.order);
    save(INITIAL_PROVIDER_LIMIT, String(settings.limit));
    if (settings.scored !== search.scored) void window.cloudstream?.setAnalyticsSettings({ applyToRanking: settings.scored });
  };
  const changeMix = (next: ProviderMix) => {
    setMix(next);
    save(PROVIDER_MIX_KEY, JSON.stringify(next));
  };
  const changeLimit = (limit: number) => { setSearch({ ...search, limit }); save(INITIAL_PROVIDER_LIMIT, String(limit)); };
  const changeAtOnce = (count: number) => void window.cloudstream?.setSearchConcurrency(count).then(setAtOnce);
  const changeFallback = (on: boolean) => { setFallback(on); save(SOURCE_FALLBACK_KEY, String(on)); };
  const changeKeepLooking = (on: boolean) => { setKeepLooking(on); save(DISCOVERY_MODE_KEY, on ? 'all' : 'ranked'); };
  const changePauseAfter = (links: number) => { setPauseAfter(links); save(PAUSE_AFTER_LINKS_KEY, String(links)); };
  const changeReuse = (on: boolean) => { setReuse(on); save(REUSE_SOURCES_KEY, String(on)); };
  const changeInAdvance = (on: boolean) =>
    void window.cloudstream?.setSourcePrefetchSetting(on).then((response) => response.ok && setInAdvance(response.enabled));
  const shares = mixShares(mix);
  const places = Object.values(mix).reduce((sum, count) => sum + count, 0);

  return (
    <SettingGroup title="Finding videos" keywords="search mode discovery fallback prefetch preload providers sources">
      <SettingRow
        stacked
        label="How to search"
        onReset={strategy !== 'balanced' && (() => choose('balanced'))}
        description="Which sources are asked first when you look for a title or something to play."
        note={strategy === 'reliable' && !keepsScore ? 'Works like Balanced until “Keep score of sources” is on.' : undefined}
        keywords="strategy balanced reliable random shuffle everything maximum coverage provider order put the best sources first"
        hint="Sources you always prefer still go first and never-use ones last, whatever you choose here."
      >
        <RadioGroup
          legend={<span className="sr-only">How to search</span>}
          value={strategy}
          options={hadOwnOrder ? [...STRATEGIES, YOUR_ORDER] : STRATEGIES}
          onChange={choose}
        />
      </SettingRow>

      {search.limit !== 'all' && (
        <SettingRow
          label="Sources asked per search"
          onReset={search.limit !== DEFAULT_PROVIDER_LIMIT && (() => changeLimit(DEFAULT_PROVIDER_LIMIT))}
          description="A search asks this many. When none of them has the title it goes on by itself."
          keywords="initial provider limit number how many scroll"
        >
          <Select
            size="compact"
            aria-label="Sources asked per search"
            value={String(search.limit)}
            options={numberChoices([15, 30, 50, 100], search.limit).map((n) => ({ value: String(n), label: String(n) }))}
            onChange={(event) => changeLimit(Number(event.target.value))}
          />
        </SettingRow>
      )}

      {atOnce && (
        <SettingRow
          label="Asked at the same time"
          onReset={atOnce.value !== atOnce.def && (() => changeAtOnce(atOnce.def))}
          description="How many sources are asked at once, across the whole app."
          keywords="concurrent provider searches sources searched at once concurrency parallel"
          hint={`More is faster until your computer or connection is busy; fewer helps on a slow connection. ${atOnce.def} is the default.`}
        >
          <Select
            size="compact"
            aria-label="Asked at the same time"
            value={String(atOnce.value)}
            options={numberChoices([4, 8, 15, 24], atOnce.value).map((n) => ({ value: String(n), label: String(n) }))}
            onChange={(event) => changeAtOnce(Number(event.target.value))}
          />
        </SettingRow>
      )}

      <SettingRow
        label="Try other sources when one has nothing"
        onReset={!fallback && (() => changeFallback(true))}
        description="Asks others that showed the title, and a few more, when the one you opened has nothing or does not answer."
        keywords="automatic provider fallback alternative copies"
      >
        <Switch
          checked={fallback}
          label="Try other sources when one has nothing"
          onChange={changeFallback}
        />
      </SettingRow>

      <SettingRow
        label="Keep looking after the first good source"
        onReset={!keepLooking && (() => changeKeepLooking(true))}
        description="Goes on finding more to choose from while the first one plays."
        keywords="find other copies continue discovery background every source"
        hint="Off, it stops as soon as one fits; you can always look for more yourself."
      >
        <Switch
          checked={keepLooking}
          label="Keep looking after the first good source"
          onChange={changeKeepLooking}
        />
      </SettingRow>

      {keepLooking && (
        <SettingRow
          label="Pause when there are enough links"
          onReset={pauseAfter !== DEFAULT_PAUSE_AFTER_LINKS && (() => changePauseAfter(DEFAULT_PAUSE_AFTER_LINKS))}
          description="Stops asking more sources for a title once this many links are found. Resume goes on with the rest."
          keywords="limit maximum number of links stop resume search every provider torrents"
          hint="Torrents do not count. It goes on a little longer when too few links are in your quality or language."
        >
          <Select
            size="compact"
            aria-label="Pause when there are enough links"
            value={String(pauseAfter)}
            options={[
              ...numberChoices([...PAUSE_AFTER_LINKS_OPTIONS], pauseAfter).filter(Boolean).map((n) => ({ value: String(n), label: `${n} links` })),
              { value: '0', label: 'Never' },
            ]}
            onChange={(event) => changePauseAfter(Number(event.target.value))}
          />
        </SettingRow>
      )}

      <SettingRow
        label="Use links found before"
        onReset={!reuse && (() => changeReuse(true))}
        description="Shows what was already found for a title at once, until it expires."
        keywords="reuse cache previously discovered sources"
        hint="Off, every play asks the sources again, which is slower and asks more of the sites."
      >
        <Switch
          checked={reuse}
          label="Use links found before"
          onChange={changeReuse}
        />
      </SettingRow>

      <SettingRow
        label="Get ready to play in advance"
        onReset={!inAdvance && (() => changeInAdvance(true))}
        description="Looks for sources while you read a title’s page, so Play starts sooner."
        keywords="load sources while you read prefetch preload metered data"
        hint="Pressing Play joins the search that is running. Turn it off on a metered connection; Play then starts the search itself."
      >
        <Switch
          checked={inAdvance}
          label="Get ready to play in advance"
          onChange={changeInAdvance}
        />
      </SettingRow>

      {(strategy === 'balanced' || strategy === 'everything') && (
        <>
          <SettingRow
            label="The mix"
            onReset={KINDS.some(({ kind }) => mix[kind] !== DEFAULT_MIX[kind]) && (() => changeMix(DEFAULT_MIX))}
            description={`Of every ${places} sources asked, how many are asked for which reason.`}
            keywords="advanced provider distribution reliable random fits worked lately new underexplored percent"
            hint="Reliable: scored well here. Fits you: in your languages, or made for this kind of title. Worked lately: gave links or played this week. New to you: hardly tried yet."
          >
            <Button size="compact" variant="ambient" aria-expanded={mixOpen} aria-label={`Change the mix, now ${KINDS.map(({ kind, label }) => `${label} ${mix[kind]}`).join(', ')}`} onClick={() => setMixOpen(!mixOpen)}>
              {KINDS.map(({ kind }) => mix[kind]).join(' · ')}
              <ChevronDown size={15} aria-hidden className={`setting-group__chevron${mixOpen ? ' setting-group__chevron--open' : ''}`} />
            </Button>
          </SettingRow>
          {mixOpen && (
            <div className="source-mix">
              {KINDS.map(({ kind, label }) => (
                <div key={kind} className="source-mix__row" role="group" aria-label={label}>
                  <span>{label}</span>
                  <span className="source-mix__bar" aria-hidden><span style={{ width: `${shares[kind]}%` }} /></span>
                  <span className="source-mix__share">{shares[kind]}%</span>
                  <Button
                    size="compact" variant="ambient" iconOnly icon={Minus} aria-label={`Fewer: ${label}`}
                    disabled={mix[kind] === 0 || places === 1}
                    onClick={() => changeMix({ ...mix, [kind]: mix[kind] - 1 })}
                  />
                  <span className="source-mix__places" aria-live="polite">{mix[kind]}</span>
                  <Button
                    size="compact" variant="ambient" iconOnly icon={Plus} aria-label={`More: ${label}`}
                    disabled={mix[kind] >= MAX_MIX_PLACES}
                    onClick={() => changeMix({ ...mix, [kind]: mix[kind] + 1 })}
                  />
                </div>
              ))}
              <Button size="compact" onClick={() => changeMix(DEFAULT_MIX)}>Restore defaults</Button>
            </div>
          )}
        </>
      )}
      <ExtensionUpdateSettings />
    </SettingGroup>
  );
};
