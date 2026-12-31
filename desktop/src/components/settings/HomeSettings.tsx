import React, { useCallback, useEffect, useState } from 'react';
import { useFlash } from '../../utils/useFlash';
import { AlertTriangle, Check, Loader2, RefreshCw } from 'lucide-react';
import { SettingMore, SettingRow } from './SettingRow';
import { InfoHint } from './InfoHint';
import { useReveal } from '../../utils/ExperienceModeContext';
import { Button, Input, Select, Switch } from '../ui';
import { profileStorage } from '../../utils/profileStorage';
import { HERO_CHANGED_EVENT, readHeroHidden, writeHeroHidden } from '../../utils/homeHero';
import { MetadataSource } from '../../types/metadata';

/**
 * Where the home screen's catalogue comes from, and whether it works.
 *
 * The health numbers are on screen rather than behind a diagnostic, for the
 * same reason the provider ranking shows its own: this panel refuses choices —
 * a provider that is not answering cannot be selected — and a control that says
 * no without saying why is one people learn to distrust the first time it is
 * wrong about their connection rather than about the service.
 */

type Health = {
  status: 'healthy' | 'degraded' | 'unavailable' | 'unchecked';
  latencyMs?: number;
  items?: number;
  withArtwork?: number;
  reason?: string;
  needsKey?: boolean;
  checkedAt: number;
};

type Provider = {
  id: string;
  name: string;
  description: string;
  requiresKey: boolean;
  catalogs: string[];
  genres: number;
  selectable: boolean;
  active: boolean;
  accent?: string;
  category?: 'general' | 'streaming' | 'anime';
  health: Health | null;
};

const STATUS_LABEL: Record<Health['status'], string> = {
  healthy: 'Healthy',
  degraded: 'Slow or incomplete',
  unavailable: 'Unavailable',
  unchecked: 'Not checked',
};

const CATALOG_LABEL: Record<string, string> = {
  'popular-movies': 'Popular films',
  'popular-series': 'Popular series',
  'new-movies': 'New releases',
  'new-series': 'New episodes',
  'top-rated': 'Top rated',
  anime: 'Anime',
};

export const HomeSettings: React.FC = () => {
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const [selected, setSelected] = useState('');
  const [checking, setChecking] = useState(false);
  const { message, flash: setMessage } = useFlash<{ text: string; bad?: boolean }>(5000);

  const [tmdbKey, setTmdbKey] = useState('');
  const [tmdbKeySet, setTmdbKeySet] = useState(false);
  const [customUrl, setCustomUrl] = useState('');

  const [continueWatching, setContinueWatching] = useState(true);
  // Per person, like the hidden rows: read through the active profile.
  const [heroShown, setHeroShown] = useState(() => !readHeroHidden(profileStorage));
  useEffect(() => {
    // Closing the banner on Home, with quick settings open over it, flips this.
    const onChanged = () => setHeroShown(!readHeroHidden(profileStorage));
    window.addEventListener(HERO_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(HERO_CHANGED_EVENT, onChanged);
  }, []);

  const load = useCallback(async (force = false) => {
    setChecking(force);
    const response = await window.cloudstream?.listHomeProviders?.(force);
    if (response?.ok) {
      setProviders(response.providers as Provider[]);
      setSelected(response.selected);
      setTmdbKeySet(response.tmdbKeySet);
      setCustomUrl(response.customUrl);
    } else {
      setProviders([]);
    }
    setChecking(false);
  }, []);

  useEffect(() => {
    void load(false);
    void window.cloudstream?.getContinueWatchingEnabled?.().then((response) => {
      if (response?.ok) setContinueWatching(response.enabled);
    });
  }, [load]);

  const flash = (text: string, bad = false) => {
    setMessage({ text, bad });
  };

  const changeContinueWatching = async (shown: boolean) => {
    const response = await window.cloudstream?.setContinueWatchingEnabled?.(shown);
    if (response?.ok) setContinueWatching(response.enabled);
  };

  const changeHero = (shown: boolean) => {
    setHeroShown(shown);
    writeHeroHidden(profileStorage, !shown);
    window.dispatchEvent(new Event(HERO_CHANGED_EVENT));
  };

  const choose = async (id: string) => {
    const response = await window.cloudstream?.selectHomeProvider?.(id);
    if (response?.ok) {
      setSelected(response.id);
      flash('The home screen will rebuild from that catalogue.');
      void load(false);
    } else {
      // The refusal names the cause. That is the whole reason selecting is
      // gated on a live probe rather than accepted and discovered later.
      flash(response?.error ?? 'That catalogue could not be selected.', true);
    }
  };

  const technical = useReveal('technical');
  const current = providers?.find((provider) => provider.id === selected) ?? null;
  const currentStatus = current?.health?.status ?? 'unchecked';
  const categories = [
    { key: 'streaming' as const, title: 'Streaming platforms' },
    { key: 'general' as const, title: 'General catalogues' },
    { key: 'anime' as const, title: 'Anime' },
  ];

  return (
    <>
      <SettingRow
        label="Continue watching"
        onReset={!continueWatching && (() => void changeContinueWatching(true))}
        description="Top of Home: what you were watching."
        keywords="show continue watching row resume"
        hint={
          <>Off hides the row and stops building it. Nothing is deleted, and turning it back on restores it.</>
        }
      >
        <Switch
          checked={continueWatching}
          onChange={async (checked) => {
              const response = await window.cloudstream?.setContinueWatchingEnabled?.(
                checked
              );
              if (response?.ok) setContinueWatching(response.enabled);
            }}
          label="Continue watching"
        />
      </SettingRow>

      <SettingRow
        label="Trending banner"
        onReset={!heroShown && (() => changeHero(true))}
        description="Top of Home: popular titles in turn, with Surprise me."
        keywords="home banner hero trending now featured carousel surprise random dismiss hide"
        hint={
          <>Closing the banner on Home turns this off. Surprise me stays in the Home toolbar either way.</>
        }
      >
        <Switch
          checked={heroShown}
          onChange={changeHero}
          label="Trending banner"
        />
      </SettingRow>

      {/*
        One menu for one choice. The cards that compare every catalogue are
        still here, under More options; most people pick once and never
        need to read eleven of them.
      */}
      <SettingRow
        label="What Home shows"
        onReset={selected !== '' && selected !== MetadataSource.Cinemeta && (() => void choose(MetadataSource.Cinemeta))}
        description={current?.description ?? 'Which service fills Home.'}
        note={
          providers === null ? (
            <>
              <Loader2 size={12} className="spin" /> Checking catalogues…
            </>
          ) : current && (technical || currentStatus !== 'healthy') ? (
            <span className={`home-settings__status home-settings__status--${currentStatus}`}>
              {STATUS_LABEL[currentStatus]}
              {technical && current.health?.latencyMs !== undefined && currentStatus !== 'unavailable'
                ? ` · ${current.health.latencyMs} ms`
                : ''}
              {current.health?.reason ? ` · ${current.health.reason}` : ''}
            </span>
          ) : undefined
        }
        keywords="home catalogue catalog provider source cinemeta tmdb anilist rows trending"
        hint={
          <>Rows follow what the service publishes. A service that is not answering stays listed but cannot be chosen.</>
        }
      >
        <Select
          size="compact"
          aria-label="What Home shows"
          value={selected}
          disabled={providers === null || providers.length === 0}
          onChange={(event) => void choose(event.target.value)}
        >
          {categories.map(({ key, title }) => {
            const group = (providers ?? []).filter((p) => (p.category ?? 'general') === key);
            if (group.length === 0) return null;
            return (
              <optgroup key={key} label={title}>
                {group.map((provider) => (
                  <option key={provider.id} value={provider.id} disabled={!provider.selectable}>
                    {provider.name}
                    {optionSuffix(provider)}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </Select>
        {(checking || (current && currentStatus !== 'healthy')) && (
          <Button
            size="compact"
            variant="ambient"
            icon={RefreshCw}
            loading={checking}
            onClick={() => void load(true)}
            disabled={checking}
          >
            {checking ? 'Checking…' : 'Check again'}
          </Button>
        )}
      </SettingRow>

      {message && (
        <p className={`home-settings__message${message.bad ? ' home-settings__message--bad' : ''}`}>
          {message.bad ? <AlertTriangle size={13} /> : <Check size={13} />} {message.text}
        </p>
      )}

      {/*
        Reference rather than a setting. It used to print every catalogue as a
        card — eleven cards under three uppercase headings, more than a screen
        tall. One catalogue at a time now, picked from a menu, with the same
        facts and a way to use it (dpn, 2026-12-19).
      */}
      <SettingMore keywords="compare catalogues catalogue list health status">
        <CatalogueCompare
          providers={providers}
          selected={selected}
          categories={categories}
          technical={technical}
          onChoose={(id) => void choose(id)}
        />
      </SettingMore>

      <SettingRow
        label="TMDB API key"
        level="advanced"
        description="Your own free key from themoviedb.org adds TMDB as a home catalogue."
        note={tmdbKeySet ? 'A key is saved.' : undefined}
        hint={
          <>
            TMDB is the best catalogue of the lot and it cannot be shipped with a key:
            one embedded in a distributed app violates their terms and gets revoked,
            which would break the home screen for everyone at once with no way for any
            individual to fix it. A key you create belongs to you and cannot do that.
            <br />
            Free, from themoviedb.org — Settings → API in your account.
          </>
        }
      >
        <div className="home-settings__field">
          <Input
            size="compact"
            type="password"
            value={tmdbKey}
            placeholder={tmdbKeySet ? '••••••••' : 'Paste your key'}
            onChange={(event) => setTmdbKey(event.target.value)}
            aria-label="TMDB API key"
          />
          <Button
            size="compact"
            onClick={async () => {
              const response = await window.cloudstream?.setTmdbKey?.(tmdbKey);
              setTmdbKey('');
              if (response?.ok) {
                flash('Key saved and checked.');
                void load(false);
              } else {
                flash(response?.error ?? 'That key could not be saved.', true);
              }
            }}
          >
            Save
          </Button>
        </div>
      </SettingRow>

      <SettingRow
        label="Custom catalogue addon"
        level="advanced"
        description="The address of a Stremio catalogue addon to use on Home."
        hint={
          <>
            The base URL of any Stremio catalog addon. The protocol is one documented GET
            shape, so an addon that works elsewhere works here without anyone writing an
            adapter — the same bet the indexer layer makes with Torznab.
            <br />
            Example: <code>https://cinemeta-catalogs.strem.io</code>
          </>
        }
      >
        <div className="home-settings__field">
          <Input
            size="compact"
            type="url"
            value={customUrl}
            placeholder="https://…"
            onChange={(event) => setCustomUrl(event.target.value)}
            aria-label="Custom catalogue addon URL"
          />
          <Button
            size="compact"
            onClick={async () => {
              const response = await window.cloudstream?.setCustomCatalogUrl?.(customUrl);
              if (response?.ok) {
                flash(customUrl.trim() ? 'Addon saved and checked.' : 'Addon removed.');
                void load(false);
              } else {
                flash(response?.error ?? 'That addon could not be saved.', true);
              }
            }}
          >
            Save
          </Button>
        </div>
      </SettingRow>
    </>
  );
};

/** What a catalogue's menu entry adds after its name, so a refusal is never silent. */
function optionSuffix(provider: Provider): string {
  const status = provider.health?.status ?? 'unchecked';
  if (status === 'unavailable') return ' (unavailable)';
  if (provider.requiresKey && !provider.selectable) return ' (needs a key)';
  if (status === 'degraded') return ' (slow)';
  return '';
}

/**
 * Every catalogue's facts, one at a time.
 *
 * The menu lists them all, grouped as the "What Home shows" menu is, with the
 * same suffixes; the card under it says what the picked one publishes and
 * whether it is answering, and offers it for Home when it can be chosen.
 */
const CatalogueCompare: React.FC<{
  providers: Provider[] | null;
  selected: string;
  categories: { key: NonNullable<Provider['category']>; title: string }[];
  technical: boolean;
  onChoose: (id: string) => void;
}> = ({ providers, selected, categories, technical, onChoose }) => {
  const [viewing, setViewing] = useState<string | null>(null);
  const shown =
    providers?.find((provider) => provider.id === (viewing ?? selected)) ?? providers?.[0] ?? null;
  const answering = providers?.filter((p) => p.health?.status === 'healthy' || p.health?.status === 'degraded').length ?? 0;

  if (providers === null) {
    return (
      <p className="catalogue-compare__loading">
        <Loader2 size={13} className="spin" /> Checking catalogues…
      </p>
    );
  }
  if (!shown) return null;
  const health = shown.health;
  const status = health?.status ?? 'unchecked';
  const inUse = shown.id === selected;

  return (
    <section className="catalogue-compare" aria-label="Compare catalogues">
      <div className="catalogue-compare__bar">
        <span className="catalogue-compare__title">
          Compare catalogues
          <InfoHint label="About comparing catalogues">
            What each catalogue offers, and whether it is answering right now. Pick one to see
            its rows; a catalogue that is not answering stays listed with its reason.
          </InfoHint>
        </span>
        <span className="catalogue-compare__count">
          {answering} of {providers.length} answering
        </span>
        <Select
          size="compact"
          aria-label="Catalogue to look at"
          value={shown.id}
          onChange={(event) => setViewing(event.target.value)}
        >
          {categories.map(({ key, title }) => {
            const group = providers.filter((p) => (p.category ?? 'general') === key);
            if (group.length === 0) return null;
            return (
              <optgroup key={key} label={title}>
                {group.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                    {provider.id === selected ? ' (in use)' : optionSuffix(provider)}
                  </option>
                ))}
              </optgroup>
            );
          })}
        </Select>
      </div>

      <div
        className={`catalogue-compare__card catalogue-compare__card--${status}${
          inUse ? ' catalogue-compare__card--in-use' : ''
        }`}
      >
        <div className="catalogue-compare__head">
          <span className="catalogue-compare__name">
            {shown.accent && (
              <span
                className="home-settings__accent-dot"
                style={{ backgroundColor: shown.accent }}
                aria-hidden
              />
            )}
            <strong>{shown.name}</strong>
          </span>
          <span className={`home-settings__status home-settings__status--${status}`}>
            {STATUS_LABEL[status]}
            {technical && health?.latencyMs !== undefined && status !== 'unavailable'
              ? ` · ${health.latencyMs} ms`
              : ''}
          </span>
        </div>
        <p className="catalogue-compare__desc">{shown.description}</p>
        {health?.reason && <p className="catalogue-compare__reason">{health.reason}</p>}
        <p className="catalogue-compare__rows">
          {shown.catalogs.map((c) => CATALOG_LABEL[c] ?? c).join(' · ')}
          {shown.genres > 0 ? ` · ${shown.genres} genres` : ''}
          {/* Item and artwork counts are what "healthy" actually means here:
              a 200 with five blank cards is not a working catalogue. */}
          {technical && health?.items !== undefined
            ? ` · ${health.withArtwork ?? 0}/${health.items} with artwork`
            : ''}
        </p>
        <div className="catalogue-compare__actions">
          <Button
            size="compact"
            variant={inUse ? 'ambient' : 'default'}
            icon={inUse ? Check : undefined}
            disabled={inUse || !shown.selectable}
            onClick={() => onChoose(shown.id)}
          >
            {inUse ? 'In use on Home' : 'Use on Home'}
          </Button>
        </div>
      </div>
    </section>
  );
};
