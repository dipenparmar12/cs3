import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ResumeTarget } from '../types/player';
import { providerFromAddress } from '../utils/originName';
import { useTitleInteractions } from '../components/useTitleInteractions';
import type { SearchResponse } from '../types/api';
import { matchesTab, tabsFor } from '../utils/contentTypes';
import { History, Loader2, RefreshCw, Shuffle, ChevronDown, ChevronRight } from 'lucide-react';
import type { WatchProgress } from '../../electron/cs3/libraryStore';
import type { DiscoverySection } from '../../electron/cs3/discovery';
import { TvType } from '../types/api';
import { PosterCard } from '../components/PosterCard';
import { CataloguePicker } from '../components/home/CataloguePicker';
import { CategoryGrid } from '../components/home/CategoryGrid';
import { ContinueWatchingCard, continueWatchingKey } from '../components/home/ContinueWatchingCard';
import {
  CONTINUE_WATCHING_ROW,
  ContinueWatchingActions,
  ContinueWatchingGrid,
} from '../components/home/ContinueWatchingGrid';
import { HomeHero } from '../components/home/HomeHero';
import { HomeRow } from '../components/home/HomeRow';
import { RowPicker } from '../components/home/RowPicker';
import { describeError } from '../utils/errors';
import { filterAdultItems, isAdultMedia } from '../utils/adultContent';
import { isAdultItemBlurred, useAdultMode } from '../utils/useAdultMode';
import {
  RAIL_LIMIT,
  readContinueWatchingCollapsed,
  readHiddenRows,
  writeContinueWatchingCollapsed,
  writeHiddenRows,
} from '../utils/homeRows';
import type { HomeCategoryState } from './homeCategoryState';
import { profileStorage } from '../utils/profileStorage';
import {
  HERO_CHANGED_EVENT,
  heroCandidates,
  pickRandom,
  readHeroHidden,
  writeHeroHidden,
} from '../utils/homeHero';
import { useFlash } from '../utils/useFlash';
import { Button } from '../components/ui';

/** Anime is a row like any other now; this id is also how the old switch is read. */
const ANIME_ROW = 'trending-anime';

/** How many Continue watching titles the home rail draws; "Show all" has the rest. */
const CONTINUE_WATCHING_RAIL = 12;

/** The home layout is a person's, so it is read through the active profile. */
function storage(): typeof profileStorage | null {
  try {
    return window.localStorage ? profileStorage : null;
  } catch {
    return null;
  }
}

/** The app's scroll container, which is not the window. */
function viewportOf(node: HTMLElement | null): HTMLElement | null {
  return node?.closest<HTMLElement>('.view-viewport') ?? null;
}

/**
 * The home screen, built from what is actually popular.
 *
 * It used to run three hardcoded searches — `Spider-Man`, `One Piece`,
 * `Stranger Things` — against every installed extension provider, and label the
 * results "Trending". Two things were wrong with that and the second is worse
 * than the first. The obvious problem is that the front page never changed. The
 * real one is that a site scraper has no opinion about what is popular: asking
 * thirty providers for "Spider-Man" and calling the answer trending was a
 * category error, and it cost the slowest scraper's timeout on every launch.
 *
 * Discovery now comes from catalogue services that do know — and that need no
 * API key, which was the binding constraint. Sources are still resolved by the
 * providers, but only once the user opens something. That separation is what
 * lets this page be instant and current at the same time.
 */

interface HomeViewProps {
  onSelectMedia: (item: SearchResponse) => void;
  /** Quick-play from the card, bypassing the detail page. */
  onPlayDirectly?: (item: SearchResponse) => void;
  /** Resumes a Continue watching row: its episode, its source, its position. */
  onResume?: (target: ResumeTarget) => void;
  /**
   * Runs a search.
   *
   * Needed because not every catalogue item is addressable. AniList's trending
   * anime carry no IMDb id, so their cards are addressed by title and open
   * through search rather than straight into a detail page.
   */
  onSearch?: (query: string) => void;
  /**
   * The row opened with "Show all", held by the caller so a title opened from
   * it comes back to the same grid. See `homeCategoryState.ts`.
   */
  category: HomeCategoryState | null;
  onCategoryChange: (next: HomeCategoryState | null) => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  onSelectMedia,
  onPlayDirectly,
  onResume,
  onSearch,
  category,
  onCategoryChange,
}) => {
  const [sections, setSections] = useState<DiscoverySection[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [continueWatching, setContinueWatching] = useState<WatchProgress[]>([]);
  const adult = useAdultMode();

  const resumeRow = (row: WatchProgress) => {
    (document.activeElement as HTMLElement)?.blur();
    if (!onResume) {
      openRowDetails(row);
      return;
    }
    onResume({
      title: row.title,
      mediaUrl: row.mediaUrl,
      posterUrl: row.posterUrl,
      key: row.key,
      season: row.season,
      episode: row.episode,
      episodeTitle: row.episodeTitle,
      preferRecordedOrigin: true,
    });
  };

  const openRowDetails = (row: WatchProgress) => {
    (document.activeElement as HTMLElement)?.blur();
    onSelectMedia({
      name: row.title,
      url: row.mediaUrl,
      // The provider the address names — never the row's own label, which
      // the detail page would print as if it were a provider.
      apiName: providerFromAddress(row.mediaUrl) ?? 'Continue watching',
      type: row.season != null ? TvType.TvSeries : TvType.Movie,
      posterUrl: row.posterUrl,
    });
  };
  const isAdultRow = (row: WatchProgress) =>
    isAdultMedia({ title: row.title, url: row.mediaUrl }, adult.adultProviders);

  const dismissRow = (row: WatchProgress) => {
    void window.cloudstream?.dismissContinueWatching(row.key);
    setContinueWatching((rows) => rows.filter((r) => r.key !== row.key));
  };

  const [continueWatchingCollapsed, setContinueWatchingCollapsed] = useState<boolean>(() =>
    readContinueWatchingCollapsed(storage())
  );
  const [typeTab, setTypeTab] = useState<string>('all');
  const topRef = useRef<HTMLDivElement>(null);

  const toggleContinueWatchingCollapsed = useCallback(() => {
    setContinueWatchingCollapsed((prev) => {
      const next = !prev;
      writeContinueWatchingCollapsed(storage(), next);
      return next;
    });
  }, []);
  /**
   * The rows switched off in the row picker.
   *
   * Replaces the single "include anime" switch, which is read once so that
   * choice carries over. Held in `localStorage`: it describes how one person
   * likes their front page, not how the app behaves — see `homeRows.ts`.
   */
  const [hidden, setHidden] = useState<string[]>(() => readHiddenRows(storage()));
  const includeAnime = !hidden.includes(ANIME_ROW);

  /** Whether the viewer closed the banner; Settings → Home screen turns it back on. */
  const [heroHidden, setHeroHidden] = useState<boolean>(() => readHeroHidden(storage()));
  const { message: heroNote, flash: flashHeroNote, dismiss: dismissHeroNote } = useFlash<string>(8000);

  useEffect(() => {
    const onChanged = () => setHeroHidden(readHeroHidden(storage()));
    window.addEventListener(HERO_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(HERO_CHANGED_EVENT, onChanged);
  }, []);

  const changeHeroHidden = useCallback(
    (next: boolean) => {
      setHeroHidden(next);
      writeHeroHidden(storage(), next);
      window.dispatchEvent(new Event(HERO_CHANGED_EVENT));
      if (next) flashHeroNote('Banner hidden. Turn it back on in Settings → General → Home screen.');
      else dismissHeroNote();
    },
    [flashHeroNote, dismissHeroNote]
  );

  const loadSections = useCallback(async () => {
    if (!window.cloudstream?.getDiscoverySections) {
      setLoading(false);
      return;
    }
    try {
      const response = await window.cloudstream.getDiscoverySections({ includeAnime, hidden });
      if (response?.ok) {
        setSections(response.sections ?? []);
        setError(null);
      } else {
        setError(response?.error ?? 'Could not load the catalogue.');
      }
    } catch (err) {
      setError(describeError(err));
    } finally {
      setLoading(false);
    }
  }, [includeAnime, hidden]);

  useEffect(() => {
    void loadSections();
  }, [loadSections]);

  /**
   * Re-ask once a row that was refreshing in the background has landed.
   *
   * A row past its six hours is served from the cache while the main process
   * fetches it again, and it says so (`refreshing`). Nothing asked a second
   * time, so the new copy reached the screen only on the next visit to Home:
   * the rows showed their spinner and then kept the old titles. A handful of
   * tries, because a host that never answers must not have Home asking forever.
   */
  const reasks = useRef(0);
  useEffect(() => {
    if (!sections.some((section) => section.refreshing)) {
      reasks.current = 0;
      return;
    }
    if (reasks.current >= 6) return;
    const timer = window.setTimeout(() => {
      reasks.current += 1;
      void loadSections();
    }, 5_000);
    return () => window.clearTimeout(timer);
  }, [sections, loadSections]);

  /**
   * The catalogue behind these rows changed, so re-ask for them.
   *
   * The main process has emitted `discover:invalidated` after a provider switch
   * since the feature was written, and nothing listened. Its own comment says
   * why it exists: the cache is keyed by provider, so the rows on screen are not
   * *wrong*, they are someone else's — and without this they stayed up until
   * each one aged out six hours later. Switching the catalogue in Settings
   * appeared to do nothing.
   */
  useEffect(() => {
    return window.cloudstream?.onDiscoveryInvalidated?.(() => {
      void loadSections();
    });
  }, [loadSections]);

  /**
   * Continue watching is local and lands first.
   *
   * Loaded separately rather than as another discovery section, because it
   * needs no network at all — putting it behind the same await would make the
   * one row that is instantly available wait for the ones that are not.
   */
  useEffect(() => {
    let mounted = true;
    window.cloudstream?.getContinueWatching(CONTINUE_WATCHING_RAIL).then((rows) => {
      if (mounted) setContinueWatching(rows);
    });
    return () => {
      mounted = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await window.cloudstream?.refreshDiscovery?.();
    await loadSections();
    setRefreshing(false);
  }, [loadSections]);

  /** Opens a card, or searches for it when it has no addressable id. */
  const open = useCallback(
    (item: SearchResponse) => {
      if (item.url.startsWith('search://')) {
        onSearch?.(decodeURIComponent(item.url.slice('search://'.length)));
        return;
      }
      onSelectMedia(item);
    },
    [onSelectMedia, onSearch]
  );

  const filteredSections = useMemo(
    () =>
      sections
        .map((section) => ({
          ...section,
          items: filterAdultItems(section.items, adult.allowed, adult.adultProviders),
        }))
        .filter((section) => section.items.length > 0),
    [sections, adult.allowed, adult.adultProviders]
  );

  const visibleContinueWatching = useMemo(
    () =>
      adult.allowed
        ? continueWatching
        : continueWatching.filter(
            (row) =>
              !isAdultMedia(
                { title: row.title, url: row.mediaUrl },
                adult.adultProviders
              )
          ),
    [continueWatching, adult.allowed, adult.adultProviders]
  );

  const allItems = useMemo(
    () => filteredSections.flatMap((section) => section.items),
    [filteredSections]
  );

  const typeTabs = useMemo(() => tabsFor(allItems), [allItems]);
  const activeTab = typeTabs.some((tab) => tab.id === typeTab) ? typeTab : 'all';

  const visibleSections = useMemo(
    () =>
      filteredSections
        .map((section) => ({
          ...section,
          // A live row on Home is one the viewer chose to show; All keeps it.
          items: section.items.filter((item) => matchesTab(item, activeTab, { ownTabRowsInAll: true })),
        }))
        .filter((section) => section.items.length > 0),
    [filteredSections, activeTab]
  );

  /**
   * Card states for what the rails draw, in one call — not for every item the
   * catalogues returned, most of which sits behind "Show all".
   */
  const railItems = useMemo(
    () => visibleSections.flatMap((section) => section.items.slice(0, RAIL_LIMIT)),
    [visibleSections]
  );
  const { interactionFor } = useTitleInteractions(railItems);

  const changeHidden = useCallback((next: string[]) => {
    setHidden(next);
    writeHiddenRows(storage(), next);
  }, []);

  const showAll = useCallback(
    (section: DiscoverySection) => {
      onCategoryChange({
        id: section.id,
        title: section.title,
        subtitle: section.subtitle,
        items: section.items,
        skip: section.items.length,
        page: 1,
        done: !section.pageable,
        returnScroll: viewportOf(topRef.current)?.scrollTop ?? 0,
      });
      requestAnimationFrame(() => {
        const viewport = viewportOf(topRef.current);
        if (viewport) viewport.scrollTop = 0;
      });
    },
    [onCategoryChange]
  );

  const closeCategory = useCallback(() => {
    const target = category?.returnScroll ?? 0;
    onCategoryChange(null);
    // After two frames, for `handleBackToResults`' reason: the rows are not
    // laid out yet at the moment the grid goes, and an early scroll clamps.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const viewport = viewportOf(topRef.current);
        if (viewport) viewport.scrollTop = target;
      })
    );
  }, [category?.returnScroll, onCategoryChange]);

  /** Continue watching's "Show all": the whole list as a grid, held like any other row's. */
  const showAllContinueWatching = useCallback(() => {
    onCategoryChange({
      id: CONTINUE_WATCHING_ROW,
      title: 'Continue watching',
      items: [],
      skip: 0,
      page: 1,
      done: true,
      returnScroll: viewportOf(topRef.current)?.scrollTop ?? 0,
    });
    requestAnimationFrame(() => {
      const viewport = viewportOf(topRef.current);
      if (viewport) viewport.scrollTop = 0;
    });
  }, [onCategoryChange]);

  const heroSection = visibleSections[0];
  const heroItems = useMemo(() => heroCandidates(heroSection?.items ?? []), [heroSection]);
  const heroBlurred = useCallback(
    (item: SearchResponse) =>
      isAdultMedia(item, adult.adultProviders) && isAdultItemBlurred(adult, item.url || item.name),
    [adult]
  );
  const showHero = !heroHidden && heroItems.length > 0;

  /** One title at random from everything Home is showing under the current tab. */
  const surprise = useCallback(
    (current?: SearchResponse) => {
      const pick = pickRandom(
        visibleSections.flatMap((section) => section.items),
        Math.random,
        current?.url
      );
      if (pick) open(pick);
    },
    [visibleSections, open]
  );
  const hasAnything = filteredSections.length > 0 || visibleContinueWatching.length > 0;

  if (category?.id === CONTINUE_WATCHING_ROW) {
    return (
      <div className="home" ref={topRef}>
        <ContinueWatchingGrid
          onBack={closeCategory}
          onResume={resumeRow}
          onOpenDetails={openRowDetails}
          isAdult={isAdultRow}
          adultAllowed={adult.allowed}
          onRowsChanged={(rows) => setContinueWatching(rows.slice(0, CONTINUE_WATCHING_RAIL))}
        />
      </div>
    );
  }

  if (category) {
    return (
      <div className="home" ref={topRef}>
        <CategoryGrid
          category={category}
          onChange={onCategoryChange}
          onBack={closeCategory}
          onOpen={open}
          onPlayDirectly={onPlayDirectly}
        />
      </div>
    );
  }

  if (loading && !hasAnything) {
    return (
      <div className="home-loading">
        <Loader2 size={28} className="spin" />
        <h3>Loading what’s popular right now</h3>
        <p>Trending films and series, refreshed a few times a day.</p>
      </div>
    );
  }

  return (
    <div className="home" ref={topRef}>
      {/*
        The hero is the head of the first section rather than a separate fetch,
        rotated (`homeHero.ts`): it was the first item alone, and one film held
        the top of Home for weeks while it stayed first in the catalogue.

        It used to describe itself as "Featured Live Title" with a sentence
        about multi-provider community repositories — copy about the app's
        architecture, on the largest element of its front page.
      */}
      {showHero && heroSection && (
        <HomeHero
          items={heroItems}
          label={heroSection.title}
          isBlurred={heroBlurred}
          onOpen={open}
          onSurprise={surprise}
          onDismiss={() => changeHeroHidden(true)}
        />
      )}

      <div className="home-toolbar">
        {typeTabs.length > 1 && (
          <div className="type-tabs" role="tablist" aria-label="Filter by content type">
            <button
              role="tab"
              aria-selected={activeTab === 'all'}
              className={`type-tabs__tab${activeTab === 'all' ? ' type-tabs__tab--on' : ''}`}
              onClick={() => setTypeTab('all')}
            >
              All <span>{allItems.length}</span>
            </button>
            {typeTabs.map((tab) => (
              <button
                key={tab.id}
                role="tab"
                aria-selected={activeTab === tab.id}
                className={`type-tabs__tab${activeTab === tab.id ? ' type-tabs__tab--on' : ''}`}
                onClick={() => setTypeTab(tab.id)}
              >
                {tab.label} <span>{tab.count}</span>
              </button>
            ))}
          </div>
        )}

        <CataloguePicker onChanged={() => void loadSections()} />
        <RowPicker hidden={hidden} onChange={changeHidden} />

        <div className="home-toolbar__actions">
          {/* On the banner while it is up; here once it is closed or empty. */}
          {!showHero && allItems.length > 0 && (
            <Button
              size="compact"
              icon={Shuffle}
              onClick={() => surprise()}
              title="Open a random title from Home"
            >
              Surprise me
            </Button>
          )}
          <Button
            size="compact"
            icon={RefreshCw}
            loading={refreshing}
            onClick={() => void refresh()}
            title="Fetch the catalogues again now"
          >
            {refreshing ? 'Refreshing…' : 'Refresh'}
          </Button>
        </div>
      </div>

      {heroNote && (
        <p className="home-note" role="status">
          <span>{heroNote}</span>
          <Button size="compact" variant="ambient" onClick={() => changeHeroHidden(false)}>
            Undo
          </Button>
        </p>
      )}

      {error && sections.length === 0 && (
        <p className="home-error">
          {error} — showing nothing rather than something stale. The rest of the app is
          unaffected; search still works.
        </p>
      )}

      {/* Local, so it lands before anything from the network. */}
      {visibleContinueWatching.length > 0 && (
        <section className="home-row home-row--continue">
          {/*
            Laid out like every other row: the heading on the left, "Show all"
            on the right. Clearing the row used to sit where "Show all" sits
            everywhere else, one slip from emptying it; it is now in the ⋯ menu
            beside the heading and asks once before it does anything.
          */}
          <header>
            <History size={17} />
            <h3>Continue watching</h3>
            <span className="home-row__count">{visibleContinueWatching.length}</span>
            <button
              type="button"
              className="home-row__toggle"
              onClick={toggleContinueWatchingCollapsed}
              title={continueWatchingCollapsed ? 'Expand Continue watching' : 'Collapse Continue watching'}
              aria-label={continueWatchingCollapsed ? 'Expand Continue watching' : 'Collapse Continue watching'}
              aria-expanded={!continueWatchingCollapsed}
            >
              {continueWatchingCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>
            <ContinueWatchingActions
              onClear={async () => {
                await window.cloudstream?.clearContinueWatching();
                setContinueWatching([]);
              }}
            />
            <button type="button" className="home-row__more" onClick={showAllContinueWatching}>
              Show all <ChevronRight size={14} aria-hidden />
            </button>
          </header>
          {!continueWatchingCollapsed && (
            <div className="home-rail">
              {visibleContinueWatching.map((row) => (
                <ContinueWatchingCard
                  key={continueWatchingKey(row)}
                  row={row}
                  adult={isAdultRow(row)}
                  onResume={resumeRow}
                  onOpenDetails={openRowDetails}
                  onDismiss={dismissRow}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/*
        A rail per row rather than a grid. A grid of six rows each thirty items
        long is a wall; a rail keeps every row's first few items visible so the
        page can be scanned vertically before anything is scrolled sideways,
        and "Show all" opens the whole row.
      */}
      {visibleSections.map((section) => (
        <HomeRow
          key={section.id}
          title={section.title}
          subtitle={section.subtitle}
          refreshing={section.refreshing}
          items={section.items}
          hasMore={section.pageable}
          onShowAll={() => {
            // The whole row, not the part the type filter left showing.
            const full = filteredSections.find((entry) => entry.id === section.id) ?? section;
            showAll(full);
          }}
          renderCard={(item, index) => (
            <PosterCard
              key={`${item.url}-${index}`}
              item={item}
              onSelectMedia={open}
              onPlayDirectly={item.url.startsWith('search://') ? undefined : onPlayDirectly}
              interaction={interactionFor(item)}
            />
          )}
        />
      ))}

      {sections.length === 0 && hidden.length > 0 && !loading && !error && (
        <p className="home-error">
          Every row is switched off. Choose some under <strong>Rows</strong> above.
        </p>
      )}
    </div>
  );
};
