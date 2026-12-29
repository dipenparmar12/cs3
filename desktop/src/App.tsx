import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FileDown, WifiOff, Link2,
} from 'lucide-react';
import type { PlayedSource } from './types/library';
import { Sidebar } from './components/Sidebar';
import type { ActiveTab } from './components/Sidebar';
import { Navbar } from './components/Navbar';
import { MiniPlayerBar } from './components/player/MiniPlayerBar';
import { PendingStart } from './components/player/pendingStart';
import { ResumeLastMediaToast } from './components/player/ResumeLastMediaToast';
import { ResumePlaceNotice } from './components/ResumePlaceNotice';
import { pickStartupResumeCandidate } from './components/player/resumePrompt';
import { pickedQueryText } from './utils/pickedTitle';
import { useAdultMode } from './utils/useAdultMode';
import type { OttCategoryState, OttPlatformSummary } from './views/OttPlatformView';
import type { TorrentPlayRequest } from './views/TorrentView';
import { useIsDeveloper } from './utils/ExperienceModeContext';
import { BinarySetupModal } from './components/BinarySetupModal';
import { DependencyProgressIndicator } from './components/DependencyProgressIndicator';
import { DependencyReminderNotice } from './components/DependencyReminderNotice';
import {
  DownloadConfirmDialog,
  type DownloadConfirmPreference,
  type DownloadPreview,
} from './components/DownloadConfirmDialog';
import { HomeView } from './views/HomeView';
import { EMPTY_SEARCH_UI, type SearchUiState } from './views/searchUiState';
import type { HomeCategoryState } from './views/homeCategoryState';
import type { PlaybackRequest, PlaybackSessionRequest } from './views/DetailView';

import { ErrorBoundary } from './components/ErrorBoundary';
import { ViewSkeleton } from './components/ViewSkeleton';
import { FixSources } from './components/search/FixSources';
import { FirstRunBanner } from './components/FirstRunBanner';
import { RegionOnboarding } from './components/regions/RegionOnboarding';
import { SharingNotice } from './components/sharing/SharingLine';
import { AdultSessionPrompt } from './components/AdultSessionPrompt';
import { ExtensionUpdateNotice } from './components/extensions/ExtensionUpdateNotice';
import { BatchTray } from './components/downloads/BatchTray';
import { SearchSessionsTray } from './components/search/SearchSessionsTray';
import { useSearchSessions } from './components/search/useSearchSessions';
import { findSameSearch, keptNotice, sameQuery, shouldKeep } from './components/search/searchSessions';
import { isAdultMedia } from './utils/adultContent';
import { AppUpdateNotice } from './components/AppUpdateNotice';
import type { ExtensionsTab } from './components/extensions/ExtensionsScreen';

import { getSessionPick, ranOnPick, setSessionPick, withSessionPick } from './components/search/sessionSources';
import type { LiveChannel } from './types/live';
import { isRadioAddress } from './types/live';
import { setLiveSearch, type LiveScope } from './components/live/liveSearch';
import { TvType, type EntitySuggestion, type Episode, type ProviderDrm, type SearchCategory, type TitleSearchExpansion, type SearchOptions, type SearchResponse } from './types/api';
import { filmographyRoles } from './utils/searchCategories';
import type { HistoryEvent } from './types/history';
import type { DownloadRequestResult, DownloadTask } from './types/download';
import { buildDownloadTask } from './utils/downloadIdentity';
import { QuickSourcesProvider } from './components/search/QuickSources';
import type { TorrentResult } from './types/torrent';
import type { ResumeTarget } from './types/player';
import type { TitleVideo } from './types/metadata';
import type { PlaybackSnapshot, SourceExpansion } from '../electron/playbackSession';
import type { SearchSnapshot } from '../electron/searchSession';
import { describeError } from './utils/errors';
import { pickResumePoint, resumeSeconds } from './utils/resumePoint';
import { historyEventForTask } from './utils/historyEvent';
import { decodeShareLink, SHARE_SCHEME } from './utils/shareLink';
import { episodeKey, loadWatchState } from './components/player/seriesContext';
import { usePrivacy } from './utils/usePrivacy';
import { ScrollToTop } from './components/ScrollToTop';
import { durableAddress } from './utils/durableAddress';
import type { SourceVerdict } from './utils/sourceVerdict';
import { parseTorrentAddress, torrentAddress } from './utils/torrentAddress';
import { canonicalKey, type WatchProgress } from '../electron/cs3/libraryStore';
import { SCREEN_SEARCH_FOCUS_EVENT, screenSearchAvailable } from './utils/screenSearch';
import { BESIDE_FILE } from './components/player/addNativeSubtitle';
import { classifyDroppedPaths, droppedLinkKind, isSupportedDrag } from './utils/dropSupport';
import { useFlash } from './utils/useFlash';
import {
  initialQuickSettingsPage,
  isQuickSettingsShortcut,
  QUICK_SETTINGS_LAST_PAGE_KEY,
  type QuickSettingsPageId,
} from './components/settings/quickSettings';
import type { SettingsTabId } from './views/SettingsView';
import { isWindowFullScreen, setWindowFullScreen, useWindowFullScreen } from './utils/useWindowFullScreen';
import {
  advance,
  decline,
  depthOf,
  emptyNavigation,
  isSameNavigationItem,
  leftPage,
  pop,
  push,
  reachable,
  reset,
  resume,
  scrollKey,
  topOf,
  toRoot,
  type TabNavigationState,
} from './utils/tabNavigation';
import { restoreScroll } from './utils/restoreScroll';
import { overlayAnchor, pruneOverlays, takeOverlay, type OverlayAnchor } from './utils/returnOverlays';
import type { FilmographyPlace, FilmographyView } from './components/detail/FilmographyDialog';

/**
 * Every screen except Home, loaded when it is opened.
 *
 * The renderer was a single 2.1 MB chunk, and the window is shown on
 * `ready-to-show` — so the first frame waited on the parse and evaluation of
 * the whole app: two media libraries, the 4,152 line player with `hls.js`
 * behind it, `shaka-player`, the extensions manager, the settings screen. None
 * of that is on screen when the app opens.
 *
 * Home stays static. It is what the window shows, so lazy-loading it would add
 * a round trip to the one route that cannot afford one.
 *
 * Named exports, so each needs the `default` shape `lazy` takes. The type-only
 * imports above stay static and cost nothing — types are erased, and a
 * `import type` does not pull the module in.
 */
/** A person or company picked in the search box: their films and series. */
const FilmographyDialog = lazy(() =>
  import('./components/detail/FilmographyDialog').then((m) => ({ default: m.FilmographyDialog }))
);
/** A search for people or studios only: who matches, and their work in that credit. */
const PeopleResults = lazy(() =>
  import('./components/search/PeopleResults').then((m) => ({ default: m.PeopleResults }))
);
/** A search for trailers and clips only: discovers promotional videos across public platforms. */
const TrailerResults = lazy(() =>
  import('./components/search/TrailerResults').then((m) => ({ default: m.TrailerResults }))
);
const TrailerPopup = lazy(() =>
  import('./components/detail/TrailerPopup').then((m) => ({ default: m.TrailerPopup }))
);
/** Developer mode only, and its own chunk: standard mode never loads it. */
const UiInspector = lazy(() => import('./components/devtools/UiInspector'));
const VideoPlayer = lazy(() =>
  import('./components/VideoPlayer').then((m) => ({ default: m.VideoPlayer }))
);
const DetailView = lazy(() =>
  import('./views/DetailView').then((m) => ({ default: m.DetailView }))
);
const SearchView = lazy(() =>
  import('./views/SearchView').then((m) => ({ default: m.SearchView }))
);
const LiveView = lazy(() => import('./views/LiveView').then((m) => ({ default: m.LiveView })));
const LibraryView = lazy(() =>
  import('./views/LibraryView').then((m) => ({ default: m.LibraryView }))
);
const HistoryView = lazy(() =>
  import('./views/HistoryView').then((m) => ({ default: m.HistoryView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView }))
);
const QuickSettingsDialog = lazy(() =>
  import('./components/settings/QuickSettingsDialog').then((m) => ({
    default: m.QuickSettingsDialog,
  }))
);
const ExtensionsScreen = lazy(() =>
  import('./components/extensions/ExtensionsScreen').then((m) => ({
    default: m.ExtensionsScreen,
  }))
);
const TorrentView = lazy(() =>
  import('./views/TorrentView').then((m) => ({ default: m.TorrentView }))
);
const OttPlatformView = lazy(() =>
  import('./views/OttPlatformView').then((m) => ({ default: m.OttPlatformView }))
);
const DownloadCenter = lazy(() =>
  import('./components/DownloadCenter').then((m) => ({ default: m.DownloadCenter }))
);


/** The year `canonicalKey` appended, for rows (Continue watching) that carry only the key. */
/** How long a resume waits for the provider page before starting without it. */
const RESUME_DETAIL_WAIT_MS = 4000;

/** Which codecs this computer's graphics chip decodes at 4K, as Chromium sees it. A codec it cannot say is left out. */
async function measureUhdDecoding(): Promise<Record<string, boolean>> {
  const types = {
    h264: 'video/mp4; codecs="avc1.640033"',
    hevc: 'video/mp4; codecs="hvc1.1.6.L153.B0"',
    vp9: 'video/webm; codecs="vp09.00.51.08"',
    av1: 'video/mp4; codecs="av01.0.12M.08"',
  };
  const result: Record<string, boolean> = {};
  await Promise.all(
    Object.entries(types).map(async ([codec, contentType]) => {
      const video = { contentType, width: 3840, height: 2160, bitrate: 20_000_000, framerate: 24 };
      const answer = await navigator.mediaCapabilities?.decodingInfo({ type: 'file', video }).catch(() => undefined);
      if (answer?.supported) result[codec] = answer.powerEfficient;
    })
  );
  return result;
}

/** Subtitles read from beside a local file, as the player takes them. */
function subtitlesBeside(
  served: { subtitles?: Array<{ name: string; vtt?: string; url?: string; bitmap?: boolean }> }
): Array<{ name: string; url: string; detail: string }> {
  return (served.subtitles ?? [])
    .filter((entry) => Boolean(entry.url || entry.vtt))
    .map(({ name, vtt, url }) => ({
      name,
      detail: BESIDE_FILE,
      url: url ?? URL.createObjectURL(new Blob([vtt!], { type: 'text/vtt' })),
    }));
}

function yearFromKey(key: string | undefined): number | undefined {
  const match = key?.match(/:(\d{4})$/);
  return match ? Number(match[1]) : undefined;
}

/** One live playback session: its id, what asked for it, and its latest state. */
interface ActiveSession {
  id: string;
  context: PlaybackSessionRequest;
  snapshot: PlaybackSnapshot;
}

export const DEFAULT_OTT_PLATFORMS: OttPlatformSummary[] = [
  {
    id: 'netflix',
    name: 'Netflix',
    tagline: 'Films and series from Netflix catalogues, through installed extensions.',
    accent: '#e50914',
    availability: 'missing',
    providers: [],
    disabledProviders: [],
    suggestedRepositories: ['netmirror', 'cncverse'],
  },
  {
    id: 'primevideo',
    name: 'Prime Video',
    tagline: 'Amazon Prime Video catalogues, through installed extensions.',
    accent: '#00a8e1',
    availability: 'missing',
    providers: [],
    disabledProviders: [],
    suggestedRepositories: ['netmirror', 'cncverse'],
  },
  {
    id: 'disney',
    name: 'Disney+',
    tagline: 'The Disney+ catalogue, through installed extensions.',
    accent: '#113ccf',
    availability: 'missing',
    providers: [],
    disabledProviders: [],
    suggestedRepositories: ['netmirror', 'cncverse'],
  },
];

/** What the sidebar closed on a screen besides its pages. `scroll` is the grid's. */
interface ParkedPlace {
  category?: HomeCategoryState | OttCategoryState;
  scroll?: number;
  torrent?: string;
}

export const App: React.FC = () => {
  const { active: incognito } = usePrivacy();
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
    };
  }, []);

  /*
   * The window's fullscreen, and a moment's word on how to leave it. Without
   * it, fullscreen entered by F11 or the View menu had no visible exit at all.
   */
  const [windowFullScreen] = useWindowFullScreen();
  const { message: fullScreenHint, flash: flashFullScreenHint } = useFlash<string>(2600);
  const wasFullScreen = useRef(false);
  useEffect(() => {
    if (windowFullScreen && !wasFullScreen.current) flashFullScreenHint('Full screen · press Esc or F11 to exit');
    wasFullScreen.current = windowFullScreen;
  }, [windowFullScreen, flashFullScreenHint]);

  const [activeTab, setActiveTab] = useState<ActiveTab>('home');
  /**
   * True when launched directly on a local media file/folder (`?standalone=1`).
   * Avoids mounting HomeView or hydrating streaming catalogues, OTT lists, and
   * download queues underneath local playback until the viewer exits the player
   * or navigates into the streaming app.
   */
  const [standaloneMode, setStandaloneMode] = useState<boolean>(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('standalone') === '1'
  );
  const standaloneModeRef = useRef(standaloneMode);
  standaloneModeRef.current = standaloneMode;

  const activateStreamingMode = useCallback(() => {
    if (!standaloneModeRef.current) return;
    standaloneModeRef.current = false;
    setStandaloneMode(false);
    void window.cloudstream?.activateStreaming?.();
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  /**
   * The live search, or null before the first one.
   *
   * Results, per-source progress and the resolved scope all live in here and
   * arrive as snapshots, so the grid fills in while the slow providers are still
   * scraping instead of after they finish.
   */
  const [search, setSearch] = useState<SearchSnapshot | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  /** Set while the search screen shows a saved search rather than a live one. */
  const [savedView, setSavedView] = useState<{ id: string; savedAt: number } | null>(null);
  /** The last query and options, so a scope change can re-run them. */
  const lastQuery = useRef<{ query: string; options?: SearchOptions } | null>(null);
  /**
   * The search view's filters and open groups, kept here because the view is
   * unmounted while a title is open — the detail page replaces it inside the
   * same scroll container.
   */
  const [searchUi, setSearchUi] = useState<SearchUiState>(EMPTY_SEARCH_UI);
  /**
   * Searches the viewer moved past, still running in the Searches window
   * (concurrent search sessions, Dec 19). The search screen shows one search,
   * the one in `search`; starting another sets that one aside here rather than
   * stopping it, and opening one from the window swaps the two.
   */
  const sessions = useSearchSessions();
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  /** The search on the full screen as last drawn, read when it is set aside. */
  const onScreenSearch = useRef({ search, searchQuery, searchUi, searchError, startedAt: 0 });
  onScreenSearch.current = { ...onScreenSearch.current, search, searchQuery, searchUi, searchError };
  // The home row opened with "Show all" — held here for `searchUi`'s reason.
  const [homeCategory, setHomeCategory] = useState<HomeCategoryState | null>(null);
  /** A platform row opened with "Show all" — held here so Back from a title returns to it. */
  const [ottCategory, setOttCategory] = useState<OttCategoryState | null>(null);
  /**
   * The imported torrent being browsed, or null.
   *
   * Held beside the tab rather than inside it: opening a torrent is a
   * navigation that can start from anywhere — a drop on the home screen, a
   * paste in search, a file association at launch — and routing it through a
   * tab would mean every one of those first switching to that tab.
   */
  const [openTorrent, setOpenTorrent] = useState<string | null>(null);
  /** What the sidebar closed on a screen besides its pages, for Resume. */
  const [parked, setParked] = useState<Record<string, ParkedPlace>>({});
  const nested = useRef({ homeCategory, ottCategory, openTorrent, parked });
  nested.current = { homeCategory, ottCategory, openTorrent, parked };
  /** The main scroller, so returning from a title lands where you left. */
  const viewportRef = useRef<HTMLElement | null>(null);

  /**
   * Each screen's own place: its stack of opened pages and a scroll position
   * per level (`utils/tabNavigation.ts`). One global `selectedMedia` that
   * every sidebar click cleared is how a page opened from Search was gone
   * after a glance at History.
   */
  const [navigation, setNavigation] = useState<TabNavigationState<SearchResponse>>(emptyNavigation);
  const navigationRef = useRef(navigation);
  navigationRef.current = navigation;
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const scrollMemory = useRef(new Map<string, number>());
  /**
   * "More from …": a person's or studio's work, opened from a title's cast and
   * crew or picked in the search box. Held here rather than by the page it
   * opens over so that Back from a title opened in it can bring it back
   * (`utils/returnOverlays.ts`): the window is kept against the page under it
   * when a title is opened from it, and reopened, filters and scroll as they
   * were, when Back returns to that page.
   */
  const [filmography, setFilmography] = useState<FilmographyView | null>(null);
  const filmographyRef = useRef(filmography);
  filmographyRef.current = filmography;
  const returnOverlays = useRef(new Map<OverlayAnchor, FilmographyView>());
  const rememberFilmography = useCallback((view: FilmographyView, place: FilmographyPlace) => {
    const tab = activeTabRef.current;
    returnOverlays.current.set(overlayAnchor(topOf(navigationRef.current, tab), tab), { ...view, place });
  }, []);
  const selectedMedia = topOf(navigation, activeTab);
  const selectedMediaRef = useRef(selectedMedia);
  selectedMediaRef.current = selectedMedia;

  /** Scrolls the screen being opened. A later call replaces one still waiting for its page to fill. */
  const cancelScroll = useRef<() => void>(() => {});
  const scrollAfterPaint = useCallback((target: number) => {
    cancelScroll.current();
    cancelScroll.current = restoreScroll(() => viewportRef.current, target);
  }, []);
  const rememberScroll = useCallback((tab: string) => {
    scrollMemory.current.set(
      scrollKey(tab, depthOf(navigationRef.current, tab)),
      viewportRef.current?.scrollTop ?? 0
    );
  }, []);

  const unpark = useCallback((tab: string) => {
    setParked((current) => (current[tab] ? { ...current, [tab]: {} } : current));
  }, []);

  /** Opens a title's page on the current screen, keeping the place under it. */
  const openDetail = useCallback(
    (item: SearchResponse) => {
      const tab = activeTabRef.current;
      const currentTop = topOf(navigationRef.current, tab);
      if (currentTop && isSameNavigationItem(currentTop, item)) {
        setOpenTorrent(null);
        return;
      }
      const next = push(navigationRef.current, tab, item, 30, isSameNavigationItem);
      const returnDepth = Math.max(0, depthOf(next, tab) - 1);
      scrollMemory.current.set(scrollKey(tab, returnDepth), viewportRef.current?.scrollTop ?? 0);
      pruneOverlays(returnOverlays.current, reachable(next));
      setNavigation((current) => push(current, tab, item, 30, isSameNavigationItem));
      setOpenTorrent(null);
      unpark(tab);
      scrollAfterPaint(0);
    },
    [scrollAfterPaint, unpark]
  );

  /** One step back on the current screen, to the scroll that level had. */
  const goBack = useCallback(() => {
    // A window open over the page is the top layer: Back closes it first.
    if (filmographyRef.current) {
      setFilmography(null);
      return;
    }
    // A torrent is drawn over whatever page was open when it arrived.
    if (nested.current.openTorrent) {
      setOpenTorrent(null);
      return;
    }
    const tab = activeTabRef.current;
    const depth = depthOf(navigationRef.current, tab);
    if (depth === 0) return;
    // For Forward, which comes back to this page.
    rememberScroll(tab);
    const next = pop(navigationRef.current, tab);
    pruneOverlays(returnOverlays.current, reachable(next));
    // The cast window this page was left through, if any, opens again.
    const overlay = takeOverlay(returnOverlays.current, overlayAnchor(topOf(next, tab), tab));
    setNavigation((current) => pop(current, tab));
    if (overlay) setFilmography(overlay);
    scrollAfterPaint(scrollMemory.current.get(scrollKey(tab, depth - 1)) ?? 0);
  }, [rememberScroll, scrollAfterPaint]);

  /** Back to a screen's root, forgetting the pages opened on it. */
  const resetScreen = useCallback((tab: string) => {
    setFilmography(null);
    pruneOverlays(returnOverlays.current, reachable(reset(navigationRef.current, tab)), [tab]);
    setNavigation((current) => reset(current, tab));
    unpark(tab);
    for (const key of [...scrollMemory.current.keys()]) {
      if (key.startsWith(`${tab}:`)) scrollMemory.current.delete(key);
    }
  }, [unpark]);

  /** The "Show all" grid open on a screen, which only Home and the services have. */
  const categoryOf = useCallback((tab: string): ParkedPlace['category'] => {
    if (tab === 'home') return nested.current.homeCategory ?? undefined;
    return tab.startsWith('ott:') ? nested.current.ottCategory ?? undefined : undefined;
  }, []);
  const setCategory = useCallback((tab: string, category: ParkedPlace['category'] | null) => {
    if (tab === 'home') setHomeCategory(category ?? null);
    else if (tab.startsWith('ott:')) setOttCategory((category as OttCategoryState | undefined) ?? null);
  }, []);

  const changeHomeCategory = useCallback((next: HomeCategoryState | null) => {
    setHomeCategory(next);
    if (next) unpark('home');
  }, [unpark]);
  const changeOttCategory = useCallback((next: OttCategoryState | null) => {
    setOttCategory(next);
    if (next) unpark(activeTabRef.current);
  }, [unpark]);

  /**
   * A screen itself: its rows, its grid, where they were scrolled to. What was
   * open on it waits for {@link resumePlace} or Forward (issue #109).
   */
  const showRoot = useCallback(
    (tab: string, torrent?: string | null) => {
      const depth = depthOf(navigationRef.current, tab);
      const category = categoryOf(tab);
      const rootScroll = scrollMemory.current.get(scrollKey(tab, 0)) ?? 0;
      if (depth > 0 || category || torrent) {
        setParked((current) => ({
          ...current,
          [tab]: { ...(category ? { category, scroll: rootScroll } : current[tab]), torrent: torrent ?? undefined },
        }));
        setNavigation((current) => toRoot(current, tab));
      }
      if (category) {
        // Until now the screen's own scroll was the grid's.
        scrollMemory.current.set(scrollKey(tab, 0), category.returnScroll);
        setCategory(tab, null);
      }
      scrollAfterPaint(tab === 'settings' ? 0 : category ? category.returnScroll : rootScroll);
    },
    [categoryOf, scrollAfterPaint, setCategory]
  );

  /** Another screen, at its root. Settings alone always opens at its top. */
  const switchTab = useCallback(
    (next: ActiveTab) => {
      activateStreamingMode();
      const current = activeTabRef.current;
      const torrent = nested.current.openTorrent;
      setOpenTorrent(null);
      if (next === current) return;
      if (torrent) setParked((places) => ({ ...places, [current]: { ...places[current], torrent } }));
      else rememberScroll(current);
      // The window belongs to the screen it was opened on.
      setFilmography(null);
      setActiveTab(next);
      showRoot(next, nested.current.parked[next]?.torrent);
    },
    [activateStreamingMode, rememberScroll, showRoot]
  );

  /** What the sidebar does: a press on the screen already showing goes to its root too. */
  const openScreen = useCallback(
    (tab: ActiveTab) => {
      if (tab !== activeTabRef.current) {
        switchTab(tab);
        return;
      }
      const torrent = nested.current.openTorrent;
      if (torrent || categoryOf(tab) || depthOf(navigationRef.current, tab) > 0) {
        if (!torrent) rememberScroll(tab);
        setFilmography(null);
        setOpenTorrent(null);
        showRoot(tab, torrent);
      } else {
        scrollAfterPaint(0);
      }
    },
    [categoryOf, rememberScroll, scrollAfterPaint, showRoot, switchTab]
  );

  /** Everything the sidebar closed on the current screen, as it was. */
  const resumePlace = useCallback(() => {
    const tab = activeTabRef.current;
    const place = nested.current.parked[tab];
    rememberScroll(tab);
    if (place?.category) {
      setCategory(tab, place.category);
      scrollMemory.current.set(scrollKey(tab, 0), place.scroll ?? 0);
    }
    if (place?.torrent) setOpenTorrent(place.torrent);
    const next = resume(navigationRef.current, tab);
    setNavigation((current) => resume(current, tab));
    unpark(tab);
    scrollAfterPaint(scrollMemory.current.get(scrollKey(tab, depthOf(next, tab))) ?? 0);
  }, [rememberScroll, scrollAfterPaint, setCategory, unpark]);

  /** The offer to resume was closed or ran out. The pages stay reachable with Forward. */
  const declinePlace = useCallback(() => {
    const tab = activeTabRef.current;
    setNavigation((current) => decline(current, tab));
    unpark(tab);
  }, [unpark]);

  /** Undoes one Back; straight after a sidebar press it is the same as Resume. */
  const goForward = useCallback(() => {
    const tab = activeTabRef.current;
    const place = nested.current.parked[tab];
    if (place?.category || place?.torrent) {
      resumePlace();
      return;
    }
    const next = advance(navigationRef.current, tab);
    if (next === navigationRef.current) return;
    rememberScroll(tab);
    setFilmography(null);
    setNavigation((current) => advance(current, tab));
    scrollAfterPaint(scrollMemory.current.get(scrollKey(tab, depthOf(next, tab))) ?? 0);
  }, [rememberScroll, resumePlace, scrollAfterPaint]);
  /**
   * Why a shared link did not open, if it did not.
   *
   * Its own banner rather than a thrown error: the app is working, one link is
   * not, and the person holding it can do something about it once told which
   * kind of wrong it is — resend, or update.
   */
  const [shareProblem, setShareProblem] = useState<string | null>(null);
  /**
   * A trailer, owned here rather than by the detail page so it can be
   * minimised and keep playing while the viewer goes elsewhere. Ended when
   * real playback starts — two soundtracks at once is never what was meant.
   */
  const [trailer, setTrailer] = useState<{ videos: TitleVideo[]; startId: string; titleName: string; key: number } | null>(null);
  const [trailerMini, setTrailerMini] = useState(false);
  const [playback, setPlayback] = useState<PlaybackRequest | null>(null);
  const [switchingTo, setSwitchingTo] = useState<Episode | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);
  /**
   * A failure that has no screen of its own yet.
   *
   * Opening a downloaded file can fail before any player exists — the file was
   * moved or deleted since it finished — and the alternative to saying so is a
   * button that does nothing when clicked.
   */
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!actionNotice) return;
    const timer = window.setTimeout(() => {
      setActionNotice(null);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [actionNotice]);
  /** Whether something is being dragged over the window, for the overlay. */
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  /** `handleSearch` is declared below the drop handler that needs it. */
  const handleSearchRef = useRef<((query: string) => void) | null>(null);

  /**
   * The instant-play path: the player opens on this state before any stream
   * exists, and `snapshot` is what fills it in as discovery progresses.
   */
  const [session, setSession] = useState<ActiveSession | null>(null);

  /** Holds the player open between a quick-play click and the session existing. */
  const [preparing, setPreparing] = useState<{ title: string; posterUrl?: string; mediaUrl?: string } | null>(null);
  const pendingStart = useRef(new PendingStart());

  /**
   * The player is out of the way but still playing.
   *
   * Distinct from having no player at all, which is what closing it produces.
   * Everything the session owns — the stream, its position, the source list,
   * whatever is downloading — survives, because none of it is state the overlay
   * holds. Only the overlay stops rendering.
   */
  const [playerHidden, setPlayerHidden] = useState(false);

  /**
   * Shrunk to a floating window rather than hidden.
   *
   * The two are different answers to the same situation and the app needs
   * both. `hidden` is for a viewer who wants the app back and does not need to
   * see the video; `mini` is for one who wants to keep watching *while* they
   * search, browse the library or check a download. Only the second is what
   * people mean by "minimise", and the app previously offered only the first —
   * a bar saying "still playing" over a player they could not see.
   */
  const [playerMini, setPlayerMini] = useState(false);
  /** The player is the audio bar along the bottom: nothing of the app is covered. */
  const [listening, setListening] = useState(false);
  const [barHost, setBarHost] = useState<HTMLDivElement | null>(null);
  const [missingComponents, setMissingComponents] = useState(0);

  const refreshMissingComponents = useCallback(async () => {
    try {
      const res = await window.cloudstream?.getComponentStatus?.();
      if (res && typeof res.missingCount === 'number') {
        setMissingComponents(res.missingCount);
      }
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    if (standaloneMode) return;
    void refreshMissingComponents();
    const unsubRuntime = window.cloudstream?.onSystemRuntimeProgress?.(() => {
      void refreshMissingComponents();
    });
    const unsubBinary = window.cloudstream?.onBinarySetupProgress?.(() => {
      void refreshMissingComponents();
    });
    // A running install reports several times a second; the count only moves when a tool becomes ready.
    let ready: number | undefined;
    const unsubTools = window.cloudstream?.onDependenciesChanged?.(({ activeCount, readyCount }) => {
      if (activeCount === 0 || readyCount !== ready) void refreshMissingComponents();
      ready = readyCount;
    });
    return () => {
      unsubRuntime?.();
      unsubBinary?.();
      unsubTools?.();
    };
  }, [refreshMissingComponents, standaloneMode]);

  // `startSession` is handed down into the detail view and must not close over
  /** Whether the viewer has asked to see how the app is built. */
  const isDeveloper = useIsDeveloper();

  // `session`, or it would go stale between episode switches.
  const sessionRef = useRef<ActiveSession | null>(null);
  const startingSession = useRef<Map<string, PlaybackSnapshot> | null>(null);
  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const [downloadQueue, setDownloadQueue] = useState<DownloadTask[]>([]);
  useEffect(() => {
    if (activeTab !== 'downloads') return;
    const check = () => { if (!document.hidden) void window.cloudstream?.getDownloadQueue(true); };
    check();
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 30_000);
    return () => { window.removeEventListener('focus', check); window.clearInterval(timer); };
  }, [activeTab]);
  /**
   * The streaming-service destinations, held here rather than in the sidebar.
   *
   * Two consumers need the same answer — the sidebar draws the rows and the
   * platform page renders from one of them — and a second fetch would let the
   * two disagree about whether Netflix is installed, which is precisely the
   * kind of split the extensions screen already had once between `enabled` and
   * `effectivelyEnabled`.
   */
  const [ottPlatforms, setOttPlatforms] = useState<OttPlatformSummary[]>(DEFAULT_OTT_PLATFORMS);

  /**
   * Re-reads the streaming-service inventory.
   *
   * Called at launch and again after anything that can change it — installing a
   * repository from a platform page, or toggling a provider on the extensions
   * screen. Without the second call the sidebar keeps the state it saw at
   * launch, so installing NetMirror appears to do nothing until a restart.
   */
  const refreshOttPlatforms = useCallback(async () => {
    const response = await window.cloudstream?.listOttPlatforms();
    if (response?.ok && Array.isArray(response.platforms)) {
      setOttPlatforms(response.platforms as OttPlatformSummary[]);
    } else if (response?.platforms && response.platforms.length > 0) {
      setOttPlatforms(response.platforms as OttPlatformSummary[]);
    }
  }, []);

  /** A person or studio picked from the search box, with the chips in force when it was picked. */
  const openEntity = useCallback(
    (entity: EntitySuggestion, categories: SearchCategory[]) =>
      setFilmography({
        request: {
          kind: entity.kind === 'company' ? 'studio' : 'person',
          name: entity.name,
          profileUrl: entity.profileUrl,
        },
        hint: { imageUrl: entity.imageUrl, subtitle: entity.description },
        initialRole: filmographyRoles(categories)?.[0],
      }),
    []
  );
  /** The last search was for people or studios only (no Titles chip): shown by PeopleResults, not SearchView. */
  const [peopleSearch, setPeopleSearch] = useState<{ query: string; categories: SearchCategory[] } | null>(null);
  /** The last search was for trailers only (Trailers chip): shown by TrailerResults, not SearchView. */
  const [trailerSearch, setTrailerSearch] = useState<{ query: string; categories: SearchCategory[] } | null>(null);
  /** Which Settings tab opens next: everything, unless something deep-links to one. */
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>('all');
  // A deep link is for one visit; the next plain visit opens on everything again.
  useEffect(() => {
    if (activeTab !== 'settings') setSettingsTab('all');
  }, [activeTab]);
  /**
   * Bumped to reopen the Settings screen on `settingsTab` when it is already
   * showing: the screen reads its page once, when it mounts.
   */
  const [settingsVisit, setSettingsVisit] = useState(0);
  /** Opens Settings on one tab, from its top, also when Settings is already showing. */
  const openSettingsTab = useCallback(
    (tab: SettingsTabId) => {
      setSettingsTab(tab);
      setSettingsVisit((visit) => visit + 1);
      switchTab('settings');
      scrollAfterPaint(0);
    },
    [scrollAfterPaint, switchTab]
  );
  /** The quick settings dialog's page while it is open (`quickSettings.ts`). */
  const [quickSettings, setQuickSettings] = useState<QuickSettingsPageId | null>(null);
  /** Which Extensions tab opens next — Updates when the update notice is followed. */
  const [extensionsTab, setExtensionsTab] = useState<ExtensionsTab | undefined>(undefined);
  useEffect(() => {
    if (activeTab !== 'extensions') setExtensionsTab(undefined);
  }, [activeTab]);

  /**
   * Whether the machine has a network at all.
   *
   * Offline, every provider fails on its own and the app filled with thirty
   * separate honest errors instead of one true sentence — and the home screen,
   * which can render entirely from cache, showed a spinner. `navigator.onLine`
   * is a weak signal (it reports the link, not reachability) and that is exactly
   * why it is used only to *add* a banner, never to stop the app trying.
   */
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  useEffect(() => {
    const online = () => setIsOffline(false);
    const offline = () => setIsOffline(true);
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    return () => {
      window.removeEventListener('online', online);
      window.removeEventListener('offline', offline);
    };
  }, []);

  /** Update document title contextually for views, media details, and active playback. */
  useEffect(() => {
    if (session?.context?.title) {
      const ep = session.context.episodeTitle ? ` — ${session.context.episodeTitle}` : '';
      document.title = `${session.context.title}${ep}`;
    } else if (playback?.title) {
      const ep = playback.episodeTitle ? ` — ${playback.episodeTitle}` : '';
      document.title = `${playback.title}${ep}`;
    } else if (selectedMedia?.name) {
      document.title = selectedMedia.name;
    } else {
      switch (activeTab) {
        case 'home':
          document.title = 'CloudStream 3 Desktop';
          break;
        case 'search':
          document.title = searchQuery.trim() ? `Search: ${searchQuery.trim()}` : 'Search';
          break;
        case 'library':
          document.title = 'Library';
          break;
        case 'history':
          document.title = 'History';
          break;
        case 'extensions':
          document.title = 'Extensions';
          break;
        case 'settings':
          document.title = 'Settings';
          break;
        case 'downloads':
          document.title = 'Downloads';
          break;
        default:
          document.title = 'CloudStream 3 Desktop';
      }
    }
  }, [activeTab, searchQuery, selectedMedia, playback, session]);

  /**
   * Note the visit and re-read the inventory when a streaming-service page is
   * opened.
   *
   * Availability changes on the extensions screen — a provider switched off, a
   * repository removed — and nothing pushes that back here. Without this, a
   * platform disabled two screens ago still renders its catalogue rows and only
   * fails when something is clicked.
   */
  useEffect(() => {
    if (!activeTab.startsWith('ott:')) return;
    void window.cloudstream?.noteOttOpened(activeTab.slice('ott:'.length)).finally(refreshOttPlatforms);
  }, [activeTab, refreshOttPlatforms]);
  const [isBinaryModalOpen, setIsBinaryModalOpen] = useState(false);
  const [hasBinaries, setHasBinaries] = useState(true);

  useEffect(() => {
    if (!standaloneMode) return;
    let cancelled = false;
    void window.cloudstream?.getLaunchMode?.().then((info) => {
      if (!cancelled && info && info.mode !== 'standalone-media') {
        standaloneModeRef.current = false;
        setStandaloneMode(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [standaloneMode]);

  /**
   * Returning users who already completed region onboarding before background
   * dependency reminders existed should have `onboardingSeen` recorded so the
   * calm reminder schedule applies without popping up a blocking modal.
   */
  useEffect(() => {
    if (standaloneMode) return;
    let cancelled = false;
    void window.cloudstream?.getRegions?.().then((regionState) => {
      if (cancelled || !regionState || regionState.needsSelection) return;
      void window.cloudstream?.getDependencyReminderPrefs?.().then((prefs) => {
        if (cancelled || !prefs || prefs.onboardingSeen) return;
        void window.cloudstream?.updateDependencyReminderPrefs?.({
          onboardingSeen: true,
          firstSeenAt: prefs.firstSeenAt || Date.now(),
        });
      });
    });
    return () => {
      cancelled = true;
    };
  }, [standaloneMode]);

  // Streaming ecosystem hydration (downloads, OTT inventory, provider progress).
  // Deferred in standalone local-media mode until the viewer leaves local playback.
  useEffect(() => {
    if (standaloneMode || !window.cloudstream) return;
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    window.cloudstream.getDownloadQueue().then(setDownloadQueue);
    // The listener now returns a disposer; previously listeners accumulated
    // on every remount and fired the setter N times per tick.
    const disposeProgress = window.cloudstream.onDownloadProgress(setDownloadQueue);
    window.cloudstream.checkBinaries().then((status) => setHasBinaries(status.aria2));
    const disposeDepsChanged = window.cloudstream.onDependenciesChanged?.((snapshot) => {
      const aria2Item = snapshot.items.find((i) => i.id === 'aria2c');
      if (aria2Item) setHasBinaries(aria2Item.state === 'ready');
    });
    void refreshOttPlatforms();

    const debouncedRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void refreshOttPlatforms();
      }, 300);
    };

    const disposeProviderLoad = window.cloudstream.onProviderLoadProgress?.((progress) => {
      if (!progress.running || progress.providers > 0) {
        debouncedRefresh();
      }
    });
    const disposeDiscovery = window.cloudstream.onDiscoveryInvalidated?.(() => {
      debouncedRefresh();
    });
    const disposeExtensionUpdate = window.cloudstream.onExtensionUpdateEvent?.((event) => {
      if (
        event === 'extension:updateFinished' ||
        event === 'extension:autoUpdateCompleted' ||
        event === 'extension:newInstalled' ||
        event === 'extension:repositoriesSynced'
      ) {
        debouncedRefresh();
      }
    });
    const disposeBootstrap = window.cloudstream.onBootstrapProgress?.((progress) => {
      if (progress.phase === 'done') {
        debouncedRefresh();
      }
    });
    const disposeInstallProgress = window.cloudstream.onExtensionInstallProgress?.((progress) => {
      if (progress.step === 'complete') {
        debouncedRefresh();
      }
    });
    const disposeAdultChanged = window.cloudstream.onAdultChanged?.(() => {
      debouncedRefresh();
    });

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      disposeProgress?.();
      disposeProviderLoad?.();
      disposeDiscovery?.();
      disposeExtensionUpdate?.();
      disposeBootstrap?.();
      disposeInstallProgress?.();
      disposeAdultChanged?.();
      disposeDepsChanged?.();
    };
  }, [standaloneMode, refreshOttPlatforms]);

  useEffect(() => {

    /**
     * Tells the main process what this build can actually decode.
     *
     * Chromium's HEVC support depends on the build and on platform decoders
     * being present, so a table of "unsupported codecs" compiled in the main
     * process is a guess about someone else's machine. `canPlayType` here is a
     * measurement of this one, and the transcoder believes it over its own
     * table — in both directions, so a build that *can* decode HEVC is not made
     * to re-encode it for nothing.
     */
    void (async () => {
      const probes = await window.cloudstream?.getCodecProbes?.();
      if (!probes) return;
      const element = document.createElement('video');
      const video: Record<string, boolean> = {};
      for (const [codec, type] of Object.entries(probes)) {
        video[codec] = element.canPlayType(type) !== '';
      }
      // Registered before the slower questions below: a film opened right after
      // start-up is decided on what is known by then (INV-RACE-4).
      await window.cloudstream?.setMediaCapabilities?.({ video });
      const uhdInHardware = await measureUhdDecoding();
      const eme: Partial<Record<'clearkey' | 'widevine' | 'playready', boolean>> = {};
      if (typeof navigator.requestMediaKeySystemAccess === 'function') {
        const emeConfig: MediaKeySystemConfiguration[] = [
          {
            initDataTypes: ['cenc'],
            videoCapabilities: [
              { contentType: 'video/mp4; codecs="avc1.42E01E"', encryptionScheme: 'cenc' },
              { contentType: 'video/mp4; codecs="avc1.42E01E"', encryptionScheme: 'cbcs' },
            ],
            audioCapabilities: [
              { contentType: 'audio/mp4; codecs="mp4a.40.2"', encryptionScheme: 'cenc' },
              { contentType: 'audio/mp4; codecs="mp4a.40.2"', encryptionScheme: 'cbcs' },
            ],
          },
        ];
        const checkKeySystem = async (ids: readonly string[]): Promise<boolean> => {
          for (const id of ids) {
            try {
              await navigator.requestMediaKeySystemAccess(id, emeConfig);
              return true;
            } catch {
              // Next candidate key system.
            }
          }
          return false;
        };
        const [clearkey, widevine, playready] = await Promise.all([
          checkKeySystem(['org.w3.clearkey']),
          checkKeySystem(['com.widevine.alpha']),
          checkKeySystem(['com.microsoft.playready.recommendation', 'com.microsoft.playready']),
        ]);
        eme.clearkey = clearkey;
        eme.widevine = widevine;
        eme.playready = playready;
      }
      await window.cloudstream?.setMediaCapabilities?.({ video, uhdInHardware, eme });
    })();

    // Subscribed once, filtered by session id: the player is driven entirely by
    // these snapshots from the moment it opens until the session ends.
    const disposePlayback = window.cloudstream?.onPlaybackUpdate((snapshot) => {
      // A cache hit or a pinned source may answer before startPlayback returns.
      startingSession.current?.set(snapshot.sessionId, snapshot);
      setSession((current) =>
        current && current.id === snapshot.sessionId ? { ...current, snapshot } : current
      );
    });

    // Same shape for search. Snapshots from an abandoned search are dropped by
    // id: a cancelled provider can still answer after the user has moved on, and
    // its results belong to a query that is no longer on screen.
    const disposeSearch = window.cloudstream?.onSearchUpdate((snapshot) => {
      // A search set aside in the Searches window takes its own snapshots.
      if (sessionsRef.current.route(snapshot)) return;
      setSearch((current) => (current && current.id === snapshot.id ? snapshot : current));
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      // Ctrl+Shift+, opens quick settings over the current screen.
      if (isQuickSettingsShortcut(e)) {
        e.preventDefault();
        openQuickSettingsRef.current();
        return;
      }

      // Cmd+, or Ctrl+, opens Settings and focuses settings search
      if ((e.ctrlKey || e.metaKey) && e.key === ',') {
        e.preventDefault();
        switchTab('settings');
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('cs3:focus-settings-search'));
        }, 50);
        return;
      }

      // Ctrl+F finds on the current screen where it has a find control
      // (Library, History, Settings) and is the media search elsewhere. Ctrl+K
      // is always the media search, so that one is never out of reach.
      if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'f' || e.key.toLowerCase() === 'k')) {
        const find = e.key.toLowerCase() === 'f';
        if (activeTab === 'settings') {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('cs3:focus-settings-search'));
        } else if (find && screenSearchAvailable() && !document.fullscreenElement) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent(SCREEN_SEARCH_FOCUS_EVENT));
        } else if (!document.fullscreenElement) {
          e.preventDefault();
          window.dispatchEvent(new CustomEvent('cs3:focus-navbar-search'));
        }
        return;
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const disposeSettings = window.cloudstream?.onOpenSettings?.(() => {
      switchTab('settings');
      setTimeout(() => {
        window.dispatchEvent(new CustomEvent('cs3:focus-settings-search'));
      }, 50);
    });

    // Help → Licences. A menu item that does nothing is worse than no menu item.
    const disposeLicences = window.cloudstream?.onShowLicences?.(() => {
      openSettingsTab('about');
    });

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      disposePlayback?.();
      disposeSearch?.();
      disposeSettings?.();
      disposeLicences?.();
    };
  }, [refreshOttPlatforms, activeTab, switchTab]);

  /**
   * Play a file the user already has on disk.
   *
   * The engine could always do this — `MediaProxy` serves local files and the
   * inspect→decide→play path does not care where a stream came from — and there
   * was no way to ask for it. So the app could finish a download and then not
   * play it from disk, and a user's own 10-bit HEVC MKV, the exact file this
   * engine exists for, could not be opened at all.
   *
   * The loopback URL rather than the path is the important half: it goes through
   * `media:prepare` like every other source, so a local file gets the same
   * codec routing — including out to mpv — that a provider link does.
   */
  const playLocalQueueItem = useCallback(
    async (
      queueLabel: string,
      items: Array<{
        target: string;
        isRemote: boolean;
        title: string;
        artist?: string;
        startSeconds?: number;
        drm?: ProviderDrm;
      }>,
      index: number
    ) => {
      const item = items[index];
      if (!item) return;

      let streamUrl: string;
      let subtitles: PlaybackRequest['subtitles'] = [];
      let title = item.title;
      let startSeconds = item.startSeconds;
      let drm = item.drm;

      if (item.isRemote) {
        streamUrl = item.target;
      } else {
        const served = await window.cloudstream?.getPlayableDownloadUrl(item.target);
        if (!served?.ok || !served.url) {
          setActionNotice(served?.error ?? 'That file could not be opened.');
          return;
        }
        streamUrl = served.url;
        subtitles = subtitlesBeside(served);
        title = item.title || served.title || (item.target.split(/[\\/]/).pop() ?? 'Local file').replace(/\.[^.]+$/, '');
        startSeconds = startSeconds ?? served.startSeconds;
        drm = drm ?? served.drm;
      }

      const episodes: Episode[] = items.map((entry, idx) => ({
        name: entry.title,
        episode: idx + 1,
        url: `local-queue:${idx}:${entry.target}`,
      }));
      const isQueue = items.length > 1;
      const currentKey = episodes[index].url;

      setPlayerHidden(false);
      setPlayerMini(false);
      setPlayback({
        streamUrl,
        mimeType: 'video/mp4',
        title: isQueue ? queueLabel : title,
        episodeTitle: isQueue ? title : undefined,
        infoHash: item.isRemote ? `stream:${item.target}` : `local:${item.target}`,
        subtitles,
        drm,
        ...(isQueue
          ? {
              series: {
                title: queueLabel,
                episodes,
                currentEpisodeUrl: currentKey,
              },
              onRequestEpisode: async (episode) => {
                const nextIdx = (episode.episode ?? 1) - 1;
                if (Number.isInteger(nextIdx) && nextIdx >= 0 && nextIdx < items.length) {
                  await playLocalQueueItem(queueLabel, items, nextIdx);
                }
              },
            }
          : {}),
        ...(startSeconds
          ? { progress: { mediaUrl: `local:${item.target}`, resumeAt: startSeconds } }
          : {}),
      });
    },
    []
  );

  const handleOpenLocalFiles = useCallback(
    async (filePaths: string[], silentEmpty = false): Promise<boolean> => {
      if (filePaths.length === 0) return false;
      const expanded = await window.cloudstream?.expandLocalMediaTargets?.(filePaths);
      if (expanded?.ok && expanded.items && expanded.items.length > 0) {
        const label = expanded.label ?? 'Local playlist';
        if (expanded.truncated) {
          setActionNotice(`Loaded the first ${expanded.items.length} media files from ${label}.`);
        }
        await playLocalQueueItem(label, expanded.items, 0);
        return true;
      }
      // Fallback for single file when expand API is unavailable.
      if (!expanded && filePaths.length === 1) {
        const filePath = filePaths[0];
        const served = await window.cloudstream?.getPlayableDownloadUrl(filePath);
        if (!served?.ok || !served.url) {
          if (!silentEmpty) setActionNotice(served?.error ?? 'That file could not be opened.');
          return false;
        }
        const name = filePath.split(/[\\/]/).pop() ?? 'Local file';
        setPlayerHidden(false);
        setPlayback({
          streamUrl: served.url,
          mimeType: 'video/mp4',
          title: served.title || name.replace(/\.[^.]+$/, ''),
          infoHash: `local:${filePath}`,
          subtitles: subtitlesBeside(served),
          drm: served.drm,
          ...(served.startSeconds
            ? { progress: { mediaUrl: `local:${filePath}`, resumeAt: served.startSeconds } }
            : {}),
        });
        return true;
      }
      if (!silentEmpty) {
        const name = filePaths[0]?.split(/[\\/]/).pop() ?? 'Selection';
        setActionNotice(
          expanded?.error ?? `No playable video, audio, or playlist files found in ${name}.`
        );
      }
      return false;
    },
    [playLocalQueueItem]
  );

  const handleOpenLocalFile = useCallback(
    async (filePath: string) => {
      await handleOpenLocalFiles([filePath]);
    },
    [handleOpenLocalFiles]
  );

  /**
   * Opens a `.torrent`: browse first, download never implied.
   *
   * Several may be dropped at once. The last one that imported wins the page,
   * and the rest are still imported and reachable — dropping five and being
   * shown one is expected; dropping five and keeping one would not be.
   */
  const handleOpenTorrentFiles = useCallback(async (filePaths: string[]) => {
    const result = await window.cloudstream?.importTorrentFiles?.(filePaths);
    if (!result?.ok) {
      setActionNotice(result?.error ?? 'That file could not be read as a torrent.');
      return;
    }
    const opened = (result.results ?? []).filter((row) => row.ok && row.infoHash);
    const failed = (result.results ?? []).filter((row) => !row.ok);
    if (opened.length === 0) {
      setActionNotice(failed[0]?.error ?? 'None of those could be read as torrents.');
      return;
    }
    if (failed.length > 0) {
      setActionNotice(
        `${failed.length} of ${result.results?.length} could not be read as torrents.`
      );
    }
    setPlayerHidden(true);
    setOpenTorrent(opened[opened.length - 1].infoHash!);
  }, []);

  /**
   * Plays one file from an imported torrent.
   *
   * Goes to the engine rather than through discovery: the source is already
   * known exactly, so there is nothing to search, rank or wait on. The player
   * receives the loopback URL the engine serves, which is the same shape every
   * other source arrives in.
   */
  const handlePlayTorrentFile = useCallback(async (request: TorrentPlayRequest) => {
    setActionNotice(null);
    const result = await window.cloudstream?.playTorrentFile?.(
      request.infoHash,
      request.fileIndex
    );
    if (!result?.ok || !result.handle?.streamUrl) {
      setActionNotice(result?.error ?? 'That file could not be streamed.');
      return;
    }
    const handle = result.handle;
    // Resumed from what this file last reached (Torrent PRD §2.6): progress is
    // kept under the file's torrent address, whichever screen opened it.
    const address = torrentAddress(request.infoHash, request.fileIndex);
    const watchState = await loadWatchState(address, { title: request.title }).catch(() => undefined);
    const knowsEpisode = request.season !== undefined && request.episode !== undefined;
    const resumeAt = resumeSeconds(
      watchState,
      knowsEpisode
        ? ({ season: request.season, episode: request.episode, name: request.fileName, url: '' } as Episode)
        : null
    );
    setPlayerHidden(false);
    setPlayback({
      streamUrl: handle.streamUrl,
      mimeType: handle.mimeType,
      title: request.title,
      episodeTitle:
        request.season !== undefined && request.episode !== undefined
          ? `S${String(request.season).padStart(2, '0')}E${String(request.episode).padStart(2, '0')}`
          : request.fileName,
      infoHash: handle.infoHash,
      // Subtitles bundled in the torrent, served from the same loopback origin
      // the video is. Nothing else could supply them for a file with no IMDb id.
      subtitles: handle.subtitleUrls ?? [],
      progress: {
        /*
         * Addressed by infohash and file index rather than by the loopback URL.
         * The port and token are minted per session, so a URL-keyed progress
         * record would miss on every restart while looking as though it should
         * hit — the same trap the probe cache was keyed into.
         */
        mediaUrl: address,
        season: request.season,
        episode: request.episode,
        resumeAt,
      },
    });
  }, []);

  const handleDownloadTorrentFile = useCallback(
    async (request: TorrentPlayRequest & { totalSize: number }) => {
      const result = await window.cloudstream?.downloadTorrentFile?.(request);
      if (!result?.ok) setActionNotice(result?.message ?? 'That file could not be queued.');
    },
    []
  );

  const handleOpenMagnet = useCallback(async (uri: string) => {
    const result = await window.cloudstream?.importMagnet?.(uri);
    if (!result?.ok || !result.infoHash) {
      setActionNotice(result?.error ?? 'That magnet link could not be opened.');
      return;
    }
    setPlayerHidden(true);
    setOpenTorrent(result.infoHash);
  }, []);

  /**
   * A `cloudstream://` link somebody was sent.
   *
   * The whole promise of the feature is that the recipient does nothing: the
   * page opens, the app resolves fresh sources with *their* providers, and the
   * sender's expired links are never involved. So this maps the payload onto
   * the same `SearchResponse` the search results produce and hands it to the
   * same `handleSelectMedia` a click would — one entry point, so a shared link
   * and a search result cannot drift into behaving differently.
   *
   * The sender's provider becomes `apiName`, which is a *preference*: the
   * detail page resolves against whatever the recipient has, and a provider
   * they do not own degrades to the ordinary search rather than an error. That
   * is the "missing provider" case, and it is handled by not being special.
   */
  const handleShareLink = useCallback((link: string) => {
    const result = decodeShareLink(link);
    if (!result.ok) {
      setShareProblem(result.reason);
      return;
    }
    const { payload } = result;
    setShareProblem(null);
    openDetail({
      name: payload.title,
      originalTitle: payload.originalTitle,
      url: payload.url,
      apiName: payload.provider ?? payload.repository ?? 'Shared link',
      type: payload.type === 'movie' ? ('Movie' as TvType) : undefined,
      posterUrl: payload.poster,
      year: payload.year,
      imdbId: payload.id,
    });
  }, [openDetail]);

  useEffect(() => {
    return window.cloudstream?.onOpenShareLink?.(handleShareLink);
  }, [handleShareLink]);

  useEffect(() => {
    return window.cloudstream?.onOpenLocalFile?.((incoming) => {
      const paths = Array.isArray(incoming) ? incoming : [incoming];
      const magnets = paths.filter((p) => /^magnet:\?/i.test(p));
      if (magnets.length > 0) {
        activateStreamingMode();
        void handleOpenMagnet(magnets[0]);
        return;
      }
      const torrents = paths.filter((p) => p.toLowerCase().endsWith('.torrent'));
      if (torrents.length > 0) {
        activateStreamingMode();
        void handleOpenTorrentFiles(torrents);
        return;
      }
      void handleOpenLocalFiles(paths).then((opened) => {
        if (!opened) activateStreamingMode();
      });
    });
  }, [activateStreamingMode, handleOpenLocalFiles, handleOpenTorrentFiles, handleOpenMagnet]);

  /**
   * A file dropped on the window plays; it does not navigate.
   *
   * Electron's default for a top-level drop is to navigate to the file, which
   * replaced the whole app with the raw video and — with no menu at the time —
   * left no way back short of relaunching. The main process refuses the
   * navigation now; this turns the gesture into the thing the user meant.
   */
  useEffect(() => {
    /*
     * Decided per drag, from what the drag announces (`utils/dropSupport.ts`):
     * the overlay only appears for something CS3 can open, and anything else
     * — an image, a document, text selected in the app — gets no overlay, no
     * drop cursor and no message. Drags that begin inside this window are the
     * app's own (reordering the sidebar) and never count.
     */
    let startedInApp = false;
    const supported = (event: DragEvent) => {
      const transfer = event.dataTransfer;
      if (!transfer) return false;
      const items = [...(transfer.items ?? [])].map((item) => ({ kind: item.kind, type: item.type }));
      return isSupportedDrag([...transfer.types], items, startedInApp);
    };

    const onDragStart = () => {
      startedInApp = true;
    };
    const allow = (event: DragEvent) => {
      // Only a supported drag gets a drop target; the rest keep the default
      // "no drop" cursor and never reach `onDrop`.
      if (supported(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      setDragging(false);
      dragDepth.current = 0;
      if (!supported(event)) return;
      event.preventDefault();

      /*
       * Dragged *text* is checked first, because a magnet dragged out of a
       * browser arrives as text and carries no file at all. Checking files
       * first would silently drop it.
       */
      const transfer = event.dataTransfer;
      const files = [...(transfer?.files ?? [])];
      if (files.length === 0) {
        const uri = transfer
          ?.getData('text/uri-list')
          ?.split(/\r?\n/)
          .find((line) => line.trim() && !line.startsWith('#'));
        const link = uri?.trim() || transfer?.getData('text/plain')?.trim();
        const kind = droppedLinkKind(link);
        if (kind === 'magnet') void handleOpenMagnet(link!);
        else if (kind === 'stream' && link) {
          setPlayerHidden(false);
          setPlayback({
            streamUrl: link,
            mimeType: 'video/mp4',
            title: link.replace(/^[a-z0-9+.-]+:\/\//i, '').split(/[/?#]/)[0] || 'Live stream',
            infoHash: `stream:${link}`,
            subtitles: [],
            progress: { mediaUrl: link, isLive: true },
          });
        }
        // A page address becomes its own search row, the same as pasting it.
        else if (kind === 'page') handleSearchRef.current?.(link!);
        return;
      }

      /*
       * `File.path` was removed in Electron 32 and this app is on 43.
       *
       * That is the whole bug: the old code read `file.path`, got `undefined`
       * for every file, filtered the list down to nothing and returned without
       * a word. Drag-and-drop looked like a listener that never fired; it fired
       * every time and found nothing to act on. `webUtils.getPathForFile` is
       * the replacement, and it has to be called in the preload because
       * `webUtils` is a main-world module the renderer cannot reach under
       * `contextIsolation`.
       */
      const paths = files
        .map((file) => window.cloudstream?.getPathForFile?.(file) ?? null)
        .filter((filePath): filePath is string => Boolean(filePath));

      if (paths.length === 0) {
        setActionNotice('That could not be read from disk. Try the paperclip beside the search box.');
        return;
      }

      const { torrents, media, other } = classifyDroppedPaths(paths);
      if (torrents.length > 0) {
        void handleOpenTorrentFiles(torrents);
        return;
      }
      if (media.length > 0) {
        void handleOpenLocalFiles(media);
        return;
      }
      // Dropped folders arrive in `other` (no file extension): let the main
      // process check whether they are media folders before rejecting the drop.
      if (other.length > 0) {
        void handleOpenLocalFiles(other, true).then((opened) => {
          if (!opened) {
            const name = other[0]?.split(/[\\/]/).pop() ?? 'That file';
            setActionNotice(`${name} is not a torrent or a playable video, audio, playlist, or media folder.`);
          }
        });
        return;
      }
    };

    /*
     * `dragenter`/`dragleave` fire for every element the pointer crosses, so a
     * naive pair flickers the overlay across the whole window. Counting the
     * enters and leaves is what makes it stable.
     */
    const onDragEnter = (event: DragEvent) => {
      if (!supported(event)) return;
      event.preventDefault();
      dragDepth.current += 1;
      setDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (!supported(event)) return;
      dragDepth.current = Math.max(0, dragDepth.current - 1);
      if (dragDepth.current === 0) setDragging(false);
    };
    const onDragEnd = () => {
      startedInApp = false;
      dragDepth.current = 0;
      setDragging(false);
    };

    window.addEventListener('dragstart', onDragStart);
    window.addEventListener('dragover', allow);
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('dragend', onDragEnd);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragstart', onDragStart);
      window.removeEventListener('dragover', allow);
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('dragend', onDragEnd);
      window.removeEventListener('drop', onDrop);
    };
  }, [handleOpenLocalFile, handleOpenLocalFiles, handleOpenTorrentFiles, handleOpenMagnet]);

  /**
   * Takes the search off the full screen before something else goes there.
   *
   * Kept running in the Searches window when it is worth coming back to
   * (`shouldKeep`), stopped otherwise: the main process no longer stops the
   * previous search by itself, so a search that is not kept must be stopped
   * here. `nextQuery` is what replaces it; null for a swap the viewer asked
   * for, which keeps anything with results or still running.
   */
  const setAsideSearch = useCallback((nextQuery: string | null) => {
    const current = onScreenSearch.current;
    const snapshot = current.search;
    if (!snapshot) return;
    const keep = nextQuery === null
      ? shouldKeep({ snapshot, startedAt: 0 }, '\u0000', Number.POSITIVE_INFINITY)
      : shouldKeep({ snapshot, startedAt: current.startedAt }, nextQuery, Date.now());
    if (keep) {
      sessionsRef.current.keep({
        key: snapshot.id,
        snapshot,
        query: current.searchQuery || snapshot.query,
        options: lastQuery.current?.options,
        ui: current.searchUi,
        error: current.searchError,
        startedAt: current.startedAt,
      });
      // A new search moved it; say where it went. A swap the viewer asked for needs no notice.
      if (nextQuery !== null) setActionNotice(keptNotice(snapshot, current.searchQuery));
    } else if (!snapshot.done && !snapshot.id.startsWith('saved:')) {
      void window.cloudstream?.cancelSearch(snapshot.id);
    }
    // Set aside: a snapshot arriving before the next search's must not land on screen.
    onScreenSearch.current = { ...current, search: null };
  }, []);

  /**
   * Brings a search from the Searches window to the full screen, with its
   * results, filters and progress as it had them. The search that was there
   * takes its place in the window.
   */
  const openKeptSearch = useCallback((key: string) => {
    const entry = sessionsRef.current.take(key);
    if (!entry) return;
    setAsideSearch(null);
    lastQuery.current = { query: entry.snapshot.query, options: entry.options };
    onScreenSearch.current.startedAt = entry.startedAt;
    setPeopleSearch(null);
    setTrailerSearch(null);
    setSavedView(null);
    setSearchQuery(entry.query);
    setSearch(entry.snapshot);
    setSearchUi(entry.ui);
    setSearchError(entry.error);
    resetScreen('search');
    switchTab('search');
    scrollAfterPaint(0);
  }, [setAsideSearch, resetScreen, switchTab, scrollAfterPaint]);

  /**
   * Opens a search. Returns as soon as it has started, not when it has finished.
   *
   * The awaited call only carries the opening snapshot — which sources are being
   * asked and under what scope. Everything after that arrives through
   * `onSearchUpdate`, which is what puts the first provider's results on screen
   * seconds before the slowest one has answered.
   */
  const handleSearch = useCallback(async (query: string, options?: SearchOptions) => {
    // A pasted share link opens its page rather than being searched for as
    // text (PRD-051 §23–27). Only our own media prefix is routed; any other
    // URL stays a search, and a damaged link is reported by the decoder.
    if (query.trim().toLowerCase().startsWith(`${SHARE_SCHEME}://media/`)) {
      handleShareLink(query);
      return;
    }
    // Providers picked with "Search with" ride on the request, never on the saved scope.
    options = withSessionPick(options, getSessionPick());
    // The same question as a search still running in the Searches window:
    // bring that one back rather than asking every source twice.
    const onScreen = onScreenSearch.current.search;
    const same = findSameSearch(sessionsRef.current.kept, query, options);
    if (same && !(onScreen && sameQuery(onScreen.query, query))) {
      openKeptSearch(same.key);
      return;
    }
    // The search on screen keeps running in the Searches window, unless it is
    // this one asked again, found nothing, or was corrected before it found anything.
    setAsideSearch(query);
    onScreenSearch.current.startedAt = Date.now();
    lastQuery.current = { query, options };
    setPeopleSearch(null);
    setTrailerSearch(null);
    setSavedView(null);
    // A picked suggestion is searched by title but shown with its year, so the
    // box keeps saying which work was asked for ("Dashavatar 2008").
    setSearchQuery(options?.exact ? pickedQueryText(query, options.exact.year) : query);
    setSearch(null); // Instantly clear old search results
    // A new query is a new question, so the previous answer's filters,
    // disclosure state and opened pages say nothing about it.
    setSearchUi(EMPTY_SEARCH_UI);
    resetScreen('search');
    switchTab('search');
    scrollAfterPaint(0);
    setSearchError(null);

    if (!window.cloudstream) return;
    try {
      // `concurrent`: the search set aside above keeps running; one that was
      // not kept was stopped there.
      const response = await window.cloudstream.startSearch(query, { ...options, concurrent: true });
      if (response.snapshot) {
        setSearch(response.snapshot);
        // An IMDb link comes back searched as the title it names; say so.
        if (response.snapshot.query !== query) setSearchQuery(response.snapshot.query);
      }
      if (!response.ok && response.error) setSearchError(response.error);
    } catch (err) {
      setSearchError(describeError(err));
    }
  }, [handleShareLink, resetScreen, switchTab, scrollAfterPaint, setAsideSearch, openKeptSearch]);
  handleSearchRef.current = (query) => void handleSearch(query);

  /**
   * Abandons the running search, keeping whatever it has already found.
   *
   * The point of a cancel here is not to undo anything — it is to stop paying
   * for answers the viewer no longer needs once they have spotted the row they
   * came for.
   */
  const handleCancelSearch = useCallback(async () => {
    const id = search?.id;
    if (!id) return;
    const response = await window.cloudstream?.cancelSearch(id);
    if (response?.snapshot) setSearch((current) => current?.id === id ? response.snapshot : current);
  }, [search?.id]);

  const extending = useRef<string | null>(null);
  const handleExtendSearch = useCallback(async (count: TitleSearchExpansion) => {
    if (!search || search.cancelled || !window.cloudstream) return;
    // A running search takes more providers as it goes; a finished one starts
    // a continuation. Either way, one request per click.
    const key = search.done ? search.id : `${search.id}:running`;
    if (extending.current === key) return;
    extending.current = key;
    setSearchError(null);
    try {
      const { snapshot, error } = await window.cloudstream.startSearch(search.query, {
        extend: { id: search.id, count },
        concurrent: true,
      });
      if (snapshot?.id === search.id) {
        // Joined the running search: only the counts move.
        extending.current = null;
        setSearch((current) => current?.id === snapshot.id
          ? { ...current, total: snapshot.total, remainingProviders: snapshot.remainingProviders, outcomes: snapshot.outcomes }
          : current);
      } else if (snapshot) {
        // Keep filters, scroll and cards in place while the next group starts.
        setSearch((current) => current?.id === search.id
          ? { ...current, id: snapshot.id, done: false, cancelled: false, emptyReason: undefined }
          : current);
      } else {
        extending.current = null;
        if (error) setSearchError(error);
      }
    } catch (error) {
      extending.current = null;
      setSearchError(describeError(error));
    }
  }, [search]);

  /**
   * Resets active search results, query, and UI filters to empty state without
   * clearing persistent search history or saved searches.
   */
  const handleClearSearchResults = useCallback(async () => {
    if (search && !search.done) {
      await window.cloudstream?.cancelSearch(search.id);
    }
    setSearch(null);
    setSearchQuery('');
    setSavedView(null);
    setSearchError(null);
    setSearchUi(EMPTY_SEARCH_UI);
    setPeopleSearch(null);
    setTrailerSearch(null);
  }, [search]);

  /** Enter with only people or studio chips: no provider search runs, only the lookup. */
  const handleSearchPeople = useCallback(
    async (query: string, categories: SearchCategory[]) => {
      setAsideSearch(query);
      setSearch(null);
      setSavedView(null);
      setSearchError(null);
      setSearchQuery(query);
      setPeopleSearch({ query, categories });
      setTrailerSearch(null);
      resetScreen('search');
      switchTab('search');
      scrollAfterPaint(0);
    },
    [setAsideSearch, resetScreen, switchTab, scrollAfterPaint]
  );

  /** Enter with only the Trailers chip: no provider search runs, only trailer discovery across public platforms. */
  const handleSearchTrailers = useCallback(
    async (query: string, categories: SearchCategory[]) => {
      setAsideSearch(query);
      setSearch(null);
      setSavedView(null);
      setSearchError(null);
      setSearchQuery(query);
      setPeopleSearch(null);
      setTrailerSearch({ query, categories });
      resetScreen('search');
      switchTab('search');
      scrollAfterPaint(0);
    },
    [setAsideSearch, resetScreen, switchTab, scrollAfterPaint]
  );

  /** Enter with the TV channels or Radio chip: the Live screen, on that search. */
  const handleSearchLive = useCallback(
    (text: string, scope: LiveScope) => {
      setLiveSearch({ text, scope });
      resetScreen('live');
      switchTab('live');
      scrollAfterPaint(0);
    },
    [resetScreen, switchTab, scrollAfterPaint]
  );

  const hasSearchResults = Boolean(
    (search && (search.results.length > 0 || !search.done)) || peopleSearch || trailerSearch
  );

  /**
   * Opens a saved search as it was saved.
   *
   * Drawn through the same screen as a live search, from a finished snapshot,
   * with `savedView` set so the screen says these are saved results and when —
   * a saved list that looked live would be the stale-results failure that
   * search history exists to avoid. Search again re-runs it under the scope it
   * was saved with.
   */
  const handleOpenSavedSearch = useCallback(async (id: string) => {
    const saved = await window.cloudstream?.getSavedSearch?.(id);
    if (!saved) return;
    setAsideSearch(saved.query);
    lastQuery.current = {
      query: saved.query,
      options: saved.providers.length > 0 ? { providers: saved.providers } : undefined,
    };
    resetScreen('search');
    setSearchError(null);
    setSearchUi(EMPTY_SEARCH_UI);
    setPeopleSearch(null);
    setTrailerSearch(null);
    setSearchQuery(saved.query);
    setSearch({
      id: `saved:${saved.id}`,
      query: saved.query,
      results: saved.results,
      // Recorded per-source answers, so the saved copy still says who had it.
      settled: saved.checked ?? saved.sources?.length ?? 0,
      total: saved.checked ?? saved.sources?.length ?? 0,
      outcomes: (saved.sources ?? []).map((source) => ({
        id: source.name,
        name: source.name,
        kind: source.kind,
        state: source.state,
        count: source.count,
      })),
      scope: {
        active: saved.providers.length > 0 || saved.indexers.length > 0,
        providers: saved.providers,
        indexers: saved.indexers,
        missingProviders: [],
        missingIndexers: [],
      },
      done: true,
      cancelled: false,
    });
    setSavedView({ id: saved.id, savedAt: saved.savedAt });
    switchTab('search');
    scrollAfterPaint(0);
  }, [resetScreen, switchTab, scrollAfterPaint, setAsideSearch]);

  /**
   * The search on screen asks its sources first while others run in the
   * Searches window. Only while it is on screen: off it, they share alike.
   */
  const focusedSearch = activeTab === 'search' && search && !search.done && !search.id.startsWith('saved:') ? search.id : null;
  useEffect(() => {
    void window.cloudstream?.focusSearch?.(focusedSearch);
  }, [focusedSearch]);

  // Searches set aside under one privacy mode do not carry into the other.
  const privacyAtMount = useRef(incognito);
  useEffect(() => {
    if (privacyAtMount.current === incognito) return;
    privacyAtMount.current = incognito;
    sessionsRef.current.clear();
  }, [incognito]);

  /** Keeps the live search's results to reopen later. */
  const handleSaveSearch = useCallback(async (): Promise<boolean> => {
    if (!search || search.results.length === 0) return false;
    const response = await window.cloudstream?.saveSearchResults?.({
      query: search.query,
      results: search.results,
      providers: search.scope.active ? search.scope.providers : [],
      indexers: search.scope.active ? search.scope.indexers : [],
      // Who answered and with how many rows, as the screen shows it now.
      sources: search.outcomes
        .filter((outcome) => outcome.state === 'failed' || (outcome.state === 'ok' && outcome.count > 0))
        .map((outcome) => ({
          name: outcome.name,
          kind: outcome.kind,
          count: outcome.count,
          state: outcome.state === 'failed' ? ('failed' as const) : ('ok' as const),
        })),
      checked: search.outcomes.filter((outcome) => outcome.state !== 'pending').length,
      picked: ranOnPick(search.scope, getSessionPick()),
    });
    if (!response?.ok) {
      setActionNotice(response?.error ?? 'Those results could not be saved.');
      return false;
    }
    return true;
  }, [search]);

  /**
   * Scope changed by the user in the search sources dialog.
   *
   * PRD 2.4: Separated from search execution. Changing or confirming the
   * source selection commits the scope without automatically re-triggering search.
   * The updated selection is used when the user next explicitly submits a query.
   */
  const handleScopeChange = useCallback(() => {
    // Intentionally no-op on auto-search. The committed scope is used on next explicit search.
  }, []);

  /**
   * Re-run the last query with no scope at all.
   *
   * The empty-results screen is the one place this is genuinely the next step:
   * the sentence on it has just said the selected providers had nothing, and
   * "search everywhere" was reachable only by finding the scope picker in the
   * toolbar and clearing it by hand.
   */
  /**
   * Re-runs the last query with the scope untouched.
   *
   * Distinct from `handleSearchAllSources`, which *clears* the scope: this is
   * for when the sources the user chose have just been switched back on and the
   * warning naming them is stale. Widening there would silently discard the
   * selection they were trying to repair.
   */
  const handleRetrySearch = useCallback(() => {
    const previous = lastQuery.current;
    if (!previous?.query) return;
    void handleSearch(previous.query, { ...previous.options, refresh: true });
  }, [handleSearch]);

  const handleSearchAllSources = useCallback(() => {
    const previous = lastQuery.current;
    if (!previous?.query) return;
    void (async () => {
      // The scope is stored in the main process, not carried on the query — an
      // empty selection *is* "every enabled source", so clearing it is the whole
      // widening. Saved rather than applied for one run, deliberately: a viewer
      // who asks to search everything has changed their mind about the scope,
      // and silently restoring it afterwards would make the next search narrow
      // again for reasons nothing on screen explains.
      await window.cloudstream?.setSearchScope?.({ providers: [], indexers: [] });
      // "Globally" includes a one-session pick, or the next search would narrow again.
      setSessionPick(null);
      void handleSearch(previous.query, { exact: previous.options?.exact });
    })();
  }, [handleSearch]);

  /**
   * "Search with": run the current query on these providers, and keep them for
   * searches until the app restarts. Null goes back to the saved sources.
   *
   * The saved scope is not touched in either direction — that is the point of
   * the feature (`sessionSources.ts`). The query re-runs because pressing
   * "Search N sources" is an explicit search, unlike editing the saved scope.
   */
  const handleSearchWith = useCallback((providers: string[] | null) => {
    setSessionPick(providers);
    const previous = lastQuery.current;
    if (!previous?.query) return;
    void handleSearch(previous.query, previous.options?.exact ? { exact: previous.options.exact } : undefined);
  }, [handleSearch]);

  /**
   * Plays the exact source the library saved as working.
   *
   * The panel has already done the hard half — reused the stored link or
   * re-resolved the same release through its provider — so this is the ordinary
   * "start a stream from this source" path, the same one the detail screen uses
   * when the viewer picks from a list. Going straight to a known-good source is
   * the whole point: no discovery, no ranking, no waiting on fifteen scrapers.
   */
  const handlePlaySavedSource = useCallback(
    async (source: TorrentResult, record: PlayedSource) => {
      const response = await window.cloudstream?.startStream(
        source,
        record.season,
        record.episode
      );
      if (!response?.handle?.streamUrl) return;

      setPlayback({
        streamUrl: response.handle.streamUrl,
        mimeType: response.handle.mimeType,
        title: record.origin.title,
        episodeTitle: record.origin.episodeTitle,
        infoHash: response.handle.infoHash,
        subtitles: response.handle.subtitleUrls ?? [],
        progress: {
          mediaUrl: record.origin.mediaUrl,
          year: record.origin.year,
          season: record.season,
          episode: record.episode,
          // Straight back to where they stopped, which is the other half of
          // "take me back to what was working".
          resumeAt: record.positionSeconds,
        },
      });
      setPlayerHidden(false);
    },
    []
  );

  /**
   * Search from inside the player.
   *
   * Closes the player first. Leaving the film running behind the results is a
   * second thing happening that nobody asked for, and the audio underneath a
   * search screen reads as a bug rather than a feature.
   */
  const handleSearchFromPlayer = useCallback(
    (query: string) => {
      void handleClosePlayer();
      setSearchQuery(query);
      void handleSearch(query);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [handleSearch]
  );

  /**
   * Opens the detail page of what is playing, from wherever it was started.
   *
   * History, Downloads and Continue watching start playback without ever
   * passing through the title's page, so there is nothing to go "back" to. The
   * page address is the one progress is recorded against, so it is always at
   * hand. The player shrinks rather than closes, as in `handleLeavePlayer`: the
   * viewer asked to look at the title, not to stop watching it.
   */
  const handleOpenDetailFromPlayer = useCallback(() => {
    const context = session?.context;
    const title = context?.title ?? playback?.title ?? preparing?.title;
    const progress = context?.progress ?? playback?.progress;
    if (!title || !progress?.mediaUrl) return;
    setPlayerMini(true);
    setPlayerHidden(false);
    openDetail({
      name: title,
      url: progress.mediaUrl,
      apiName: context?.providerProvenance?.provider ?? 'Library',
      posterUrl: progress.posterUrl,
      year: progress.year,
      imdbId: context?.subtitleContext?.imdbId,
    } as SearchResponse);
  }, [session, playback, preparing, openDetail]);


  const handleSearchFromDetail = useCallback(
    (query: string) => {
      setSearchQuery(query);
      void handleSearch(query);
    },
    [handleSearch]
  );

  const handleSelectMedia = openDetail;

  /** Back one page on this screen — to the list, or the title before this one. */
  const handleBackToResults = goBack;

  /**
   * Tears down the stream that was playing before the current one.
   *
   * Streaming torrents keep sockets and disk cache alive, so moving through a
   * season would otherwise leave one live swarm per episode watched. Doing it
   * here — reactively, once the *next* stream exists — rather than before
   * resolving the next episode is what keeps a failed switch recoverable: the
   * old stream stays playable until a replacement is actually ready.
   */
  const previousInfoHash = useRef<string | undefined>(undefined);
  useEffect(() => {
    const previous = previousInfoHash.current;
    previousInfoHash.current = playback?.infoHash;

    if (previous && previous !== playback?.infoHash) {
      // Files are kept: the user may have promoted this stream to a download.
      window.cloudstream?.stopStream(previous, true);
    }
  }, [playback?.infoHash]);

  /**
   * Opens the player first and resolves a source into it.
   *
   * The session is started before anything is known about whether a source
   * exists, which is the whole point: the viewer sees the player and watches
   * discovery happen rather than a detail page that appears to have ignored the
   * click. Any previous session is ended first so two never hold streams at once.
   */
  const startSession = useCallback(async (context: PlaybackSessionRequest, existing?: PlaybackSnapshot) => {
    if (!window.cloudstream) return;
    pendingStart.current.clear();
    setTrailer(null);

    setPlayback(null);
    setSwitchError(null);
    setPlayerHidden(false);

    const previous = sessionRef.current;
    if (existing) {
      startingSession.current = null;
      // The detail picker has already started this source. Adopt its partial
      // results and future updates before releasing any previous session.
      setPlayerMini(false);
      setSession({ id: existing.sessionId, context, snapshot: existing });
      if (previous && previous.id !== existing.sessionId) void window.cloudstream.stopPlayback(previous.id, true);
      return;
    }
    const pending = new Map<string, PlaybackSnapshot>();
    startingSession.current = pending;
    if (previous) await window.cloudstream.stopPlayback(previous.id, true);
    if (startingSession.current !== pending) return;

    const response = await window.cloudstream.startPlayback(
      context.request,
      context.title,
      context.episodeTitle,
      // Every Play recovers on its own: when the sources found so far all
      // fail, the session asks the providers it has not asked yet instead of
      // stopping. Developer mode used to stop there "for someone to look at",
      // which left a dead link on screen with 765 of 766 providers unasked
      // (dpn, The Odyssey, Dec 19). What failed is still in the source panel
      // and the attempt list; nobody has to stop to read it.
      {
        persistent: true,
        // Every Play asks for the source that played last time, not only a
        // resume with a position: gating this on `resumeAt > 0` is what made a
        // second Play of a short watch, a finished film or the next episode
        // start whatever ranked first. No record → the main process answers
        // undefined and discovery orders the list as usual.
        resumeKey: context.resumeKey ?? canonicalKey(context.title, context.progress?.year),
        preferSource: context.preferSource,
      }
    );
    if (startingSession.current !== pending) {
      if (response.snapshot) void window.cloudstream.stopPlayback(response.snapshot.sessionId, true);
      return;
    }
    startingSession.current = null;
    if (!response.ok || !response.snapshot) {
      setSwitchError(response.error ?? 'Could not start playback.');
      return;
    }
    const id = response.snapshot.sessionId;
    setSession({ id, context, snapshot: pending.get(id) ?? response.snapshot });
  }, []);

  /**
   * Switches episode from inside the player.
   *
   * Resolution runs through the detail view (which owns source lookup) and can
   * take tens of seconds once failover is involved, so the player is told what
   * is being loaded and told again if it fails.
   */
  const handleSwitchEpisode = async (episode: Episode) => {
    const request = session ? session.context : playback;
    if (!request?.onRequestEpisode) return;

    setSwitchError(null);
    setSwitchingTo(episode);
    try {
      await request.onRequestEpisode(episode);
    } catch (error) {
      setSwitchError(describeError(error));
    } finally {
      setSwitchingTo(null);
    }
  };

  const handleClosePlayer = () => {
    activateStreamingMode();
    startingSession.current = null;
    pendingStart.current.clear();
    // The teardown effect above stops the stream once `playback` clears; a
    // session owns its own stream, so it is ended explicitly instead.
    if (session) window.cloudstream?.stopPlayback(session.id, true);
    void window.cloudstream?.mpvStop?.();
    void window.cloudstream?.closeFloatingPlayer?.({ restoreMain: false });
    setSession(null);
    setPreparing(null);
    setPlayback(null);
    setSwitchingTo(null);
    setSwitchError(null);
    setPlayerHidden(false);
    setPlayerMini(false);
  };

  /**
   * Shrinks the player and hands the app back, still playing.
   *
   * Nothing about the session changes — this is a geometry change to an element
   * that stays mounted, so there is no stream to restart and no position to
   * restore. That is the whole reason it is safe to offer.
   */
  const handleMinimizePlayer = () => {
    if (!session && !playback && !preparing) return;
    activateStreamingMode();
    setPlayerMini(true);
    setPlayerHidden(false);
  };

  const handleExpandPlayer = () => {
    setPlayerMini(false);
    setPlayerHidden(false);
  };

  /**
   * Hides the in-app overlay completely while a Windows-level floating window
   * owns playback, so the user never sees both a Windows floating window and
   * an app-level `.player--mini` card at the same time.
   */
  const handleHideForFloating = useCallback(() => {
    setPlayerMini(false);
    setPlayerHidden(true);
  }, []);

  /**
   * Steps out of the player without ending it.
   *
   * The player is an overlay over the tab views, and closing it stops the
   * stream — so "open the Downloads screen" could not be spelled as a close
   * followed by a navigation without throwing away exactly the thing the viewer
   * was watching. Hiding the overlay leaves the session, the stream and every
   * running download untouched; the bar below is the way back in.
   */
  const handleLeavePlayer = (tab: ActiveTab) => {
    if (!session && !playback && !preparing) return;
    // Shrunk rather than hidden. Stepping out to Downloads used to blank the
    // video and leave a bar saying it was still playing, which is a strange
    // thing to tell someone about a film they were watching a second ago.
    setPlayerMini(true);
    setPlayerHidden(false);
    switchTab(tab);
  };

  /**
   * Play or Resume from anywhere that is not the detail page — one path.
   *
   * Cards, Continue watching, Library and History each had their own copy of
   * this, and they disagreed: the Continue watching and Library cards drew a
   * Play button wired to nothing, so the press fell through to the card and
   * opened the detail page (labelled "Continue watching" / "Library" as if
   * those were providers); History resumed the position but never asked for
   * the source; Home asked for the source only when a position existed. That
   * is the whole of "Resume sometimes works".
   *
   * The player is shown on the click, before anything is known, because a card
   * that appears to do nothing for half a second reads as broken. What plays:
   *
   *  1. which episode — the caller's when it knows (a Continue watching row),
   *     otherwise the viewer's history over the title's episode list
   *     (`pickResumePoint`), never "the first one";
   *  2. which source — the one recorded as having played this exact
   *     title/season/episode (`playedSource`), started at once while its link
   *     holds and re-found by release identity when it has expired; for a
   *     never-played episode, the provider/resolution/dub of the last one;
   *  3. where — the stored position.
   *
   * The source list is only shown when none of that can be recovered.
   */
  const handleResume = useCallback(
    async (target: ResumeTarget) => {
      setPlayerHidden(false);
      setPlayerMini(false);
      setPreparing({ title: target.title, posterUrl: target.posterUrl, mediaUrl: target.mediaUrl });
      const start = pendingStart.current.begin();

      try {
        const knowsEpisode = target.season !== undefined || target.episode !== undefined || !!target.preferSource;

        // The detail is needed only to choose an episode, and costs a provider
        // round trip — a row that already names its episode skips it.
        // Bounded: a provider resetting connections held a film's resume for as
        // long as it took to fail, and without the page the resume still works
        // (the episode comes from history, the source from the played record).
        const response = knowsEpisode
          ? null
          : await Promise.race([
              window.cloudstream?.loadMedia(target.mediaUrl),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), RESUME_DETAIL_WAIT_MS)),
            ]);
        const detail = response?.ok ? response.detail : null;
        const title = detail?.name ?? target.title;
        const year = detail?.year ?? target.year ?? yearFromKey(target.key);
        const key = target.key ?? canonicalKey(title, year);

        const watchState = await loadWatchState(target.mediaUrl, { title, year, key });
        let episode: Episode | null;
        let resumeAt: number | undefined;
        if (knowsEpisode && target.resumeAt !== undefined) {
          // A saved playback carries its own place.
          episode = {
            season: target.season,
            episode: target.episode,
            name: target.episodeTitle,
            url: '',
          } as Episode;
          resumeAt = target.resumeAt;
        } else if (knowsEpisode) {
          episode = {
            season: target.season,
            episode: target.episode,
            name: target.episodeTitle,
            url: '',
          } as Episode;
          resumeAt = resumeSeconds(watchState, episode);
        } else {
          ({ episode, resumeAt } = pickResumePoint(detail?.episodes ?? [], watchState, {
            isLive: detail?.isLive,
          }));
        }

        /*
         * What played here last time also says where it came from. A resume
         * surface (Continue watching, Library, History) replays the page that
         * source was found on, so the same provider is asked again; a search
         * card keeps the provider the viewer just clicked.
         */
        const played = target.preferSource ? undefined : (
          await window.cloudstream?.getPlayedSource?.(key, episode?.season, episode?.episode)
        )?.record;
        const pageUrl =
          target.preferRecordedOrigin && played?.origin.mediaUrl ? played.origin.mediaUrl : target.mediaUrl;
        const provider =
          played?.origin.provider ??
          played?.source.providerName ??
          played?.source.indexerName ??
          target.provenance?.provider;
        let provenance: NonNullable<PlaybackSessionRequest['providerProvenance']> = {
          ...target.provenance,
          ...(played?.origin.extensionName ? { extensionName: played.origin.extensionName } : {}),
          ...(played?.origin.repositoryName ? { repositoryName: played.origin.repositoryName } : {}),
          provider,
        };
        if (provider && !provenance.extensionName) {
          const chain = (await window.cloudstream?.getProviderProvenanceMap?.([provider]))?.provenance?.[
            provider
          ];
          if (chain) provenance = { ...provenance, ...chain };
        }

        // Closed, or something else was played, while this was being read.
        if (!pendingStart.current.wants(start)) return;
        await startSession({
          request: {
            // An episode's own links handle when the list gave one; otherwise
            // the page plus season/episode, which the provider resolves itself.
            mediaUrl: episode?.url || pageUrl,
            season: episode?.season,
            episode: episode?.episode,
            titleOverride: title,
          },
          title,
          originalTitle:
            target.originalTitle || (detail as { originalTitle?: string } | null)?.originalTitle,
          providerProvenance: provenance.provider ? provenance : undefined,
          episodeTitle: episode?.name ?? played?.origin.episodeTitle,
          resumeKey: key,
          preferSource: target.preferSource,
          preferences: target.preferences,
          progress: {
            // The **page**, never the episode's playback handle — the same rule
            // `DetailView.playEpisodeDirectly` documents at length. A links
            // handle written here reopens as a blank page.
            mediaUrl: pageUrl,
            year,
            posterUrl: detail?.posterUrl ?? target.posterUrl,
            season: episode?.season,
            episode: episode?.episode,
            resumeAt,
            isLive: detail?.isLive ?? target.isLive,
            // What this release measured last time, else what the title should run.
            expectedDurationSeconds:
              played?.durationSeconds ??
              watchState[episodeKey(episode?.season, episode?.episode)]?.durationSeconds ??
              undefined,
          },
          subtitleContext: {
            imdbId: (detail as { imdbId?: string } | null)?.imdbId,
            season: episode?.season,
            episode: episode?.episode,
          },
        });
      } finally {
        if (!pendingStart.current.replaced(start)) setPreparing(null);
      }
    },
    [startSession]
  );

  /** The Play button on any search or catalogue card. */
  const handleQuickPlay = useCallback(
    (item: SearchResponse) =>
      handleResume({
        title: item.name,
        year: item.year,
        mediaUrl: item.url,
        posterUrl: item.posterUrl,
        originalTitle: item.originalTitle,
        isLive: item.type === TvType.Live,
        provenance: item.apiName ? { provider: item.apiName } : undefined,
      }),
    [handleResume]
  );

  /** The list a channel was opened from, for next and previous in the player. */
  const [channelList, setChannelList] = useState<LiveChannel[]>([]);
  /** The channel that is on and the one before it, each with its list. */
  const [channelsPlayed, setChannelsPlayed] = useState<Array<{ channel: LiveChannel; list: LiveChannel[] }>>([]);
  const handlePlayChannel = useCallback(
    (channel: LiveChannel, list: LiveChannel[]) => {
      setChannelList(list);
      setChannelsPlayed((played) => [{ channel, list }, ...played.filter((each) => each.channel.url !== channel.url)].slice(0, 2));
      void handleQuickPlay(channel);
    },
    [handleQuickPlay]
  );

  const handlePlayFromHistory = useCallback(
    (item: HistoryEvent) => {
      // A file inside an imported torrent is reopened as that file (Torrent
      // PRD §2.6): searching for its name would start some other release. The
      // player resumes it from the progress kept under the same address.
      const torrent = parseTorrentAddress(item.mediaUrl);
      if (torrent) {
        void (async () => {
          // A torrent removed from the import list since is imported again
          // from its magnet (a bare infohash finds it through the DHT), rather
          // than answering "not imported" (Torrent PRD §2.6).
          const imports = await window.cloudstream?.listTorrentImports?.();
          const known = imports?.records?.some((record) => record.infoHash === torrent.infoHash);
          if (imports?.ok && !known) {
            await window.cloudstream?.importMagnet?.(
              item.source?.magnet || `magnet:?xt=urn:btih:${torrent.infoHash}`
            );
          }
          await handlePlayTorrentFile({
          ...torrent,
          fileName: item.episodeTitle || item.title,
          title: item.parentTitle || item.title,
          season: item.season,
          episode: item.episode,
          });
        })();
        return;
      }
      handleResume({
        // Rows written before loopback addresses were refused still carry
        // one; the parent page is the durable route back.
        mediaUrl: durableAddress(item.mediaUrl, item.parentMediaUrl) || item.mediaUrl,
        title: item.parentTitle || item.title,
        year: item.year,
        // The key the played source was saved under; rebuilt from the provider's
        // page title it could miss the record and start a fresh search.
        key: item.mediaKey,
        posterUrl: item.posterUrl,
        originalTitle: item.originalTitle,
        season: item.season,
        episode: item.episode,
        episodeTitle: item.episodeTitle,
        isLive: item.type === TvType.Live,
        preferRecordedOrigin: true,
        provenance: {
          provider: item.source?.providerName,
          repositoryName: item.source?.repository,
          extensionName: item.source?.extension,
          indexerName: item.source?.indexerName,
        },
      });
    },
    [handleResume, handlePlayTorrentFile]
  );

  /**
   * Tells the originating view which release actually started.
   *
   * Which source won is only known once failover has settled, and it is what a
   * later session prefers for this title — so it is reported on the transition
   * into `playing`, not at the moment the user pressed play.
   */
  const reportedSource = useRef<string | undefined>(undefined);
  useEffect(() => {
    const active = session?.snapshot.activeInfoHash;
    if (!session || !active || session.snapshot.sourceStates?.[active]?.state !== 'played') return;

    // Keyed by session as well as hash: consecutive episodes are often served
    // by the same season pack, and each still needs its own remembered choice.
    const key = `${session.id}:${active}`;
    if (reportedSource.current === key) return;

    reportedSource.current = key;
    const source = session.snapshot.sources.find((s) => s.infoHash === active);
    if (source) session.context.onStarted?.(source);
  }, [session]);

  const handleSelectSource = useCallback(
    (source: TorrentResult) => {
      if (!sessionRef.current) return;
      window.cloudstream?.playbackSelectSource(sessionRef.current.id, source.infoHash);
    },
    []
  );

  // Bind the failure to the stream that produced it. A late callback from
  // an old decoder must not skip another episode or a replacement source.
  const activeSessionId = session?.id;
  const activeHash = session?.snapshot.activeInfoHash;
  const handleSourceUnplayable = useCallback(
    (reason: string, verdict?: SourceVerdict) => {
      if (activeSessionId && activeHash) {
        void window.cloudstream?.skipPlaybackSource(activeSessionId, reason, verdict, activeHash);
      }
    },
    [activeSessionId, activeHash]
  );
  const handleRefreshSources = useCallback(() => {
    if (!sessionRef.current) return;
    window.cloudstream?.playbackRefreshSources(sessionRef.current.id);
  }, []);

  const handleRefreshOrigin = useCallback((origin: string) => {
    if (!sessionRef.current) return;
    window.cloudstream?.playbackRefreshSources(sessionRef.current.id, false, origin);
  }, []);

  const handleRemoveOrigin = useCallback((origin: string) => {
    if (!sessionRef.current) return;
    window.cloudstream?.playbackRefreshSources(sessionRef.current.id, false, origin, true);
  }, []);

  const handleWidenSources = useCallback((count?: SourceExpansion) => {
    if (!sessionRef.current) return;
    void window.cloudstream?.playbackRefreshSources(sessionRef.current.id, count ?? true);
  }, []);
  const handleCancelSourceSearch = useCallback(() => {
    if (!sessionRef.current) return;
    window.cloudstream?.playbackCancelSourceSearch(sessionRef.current.id);
  }, []);

  /**
   * Whether pressing Download asks first, and the pending question if it does.
   *
   * The preference is mirrored into a ref because `handleEnqueueDownload` is
   * not a `useCallback` and is handed to children that keep it across renders —
   * reading state there would read whatever the closure captured, which is the
   * value at mount for the whole life of a detail page.
   *
   * The question itself is a promise resolved by the dialog. That inversion is
   * what let the gate go in front of the existing funnel without touching a
   * single caller: `onEnqueueDownload(task)` already returned a promise every
   * caller awaited, so a press that now waits for a human looks exactly like a
   * press that waits for the queue.
   */
  const [confirmPreference, setConfirmPreference] =
    useState<DownloadConfirmPreference>('immediate');
  const confirmPreferenceRef = useRef<DownloadConfirmPreference>('immediate');
  const [pendingDownload, setPendingDownload] = useState<{
    task: DownloadTask;
    preview: DownloadPreview | null;
    decide: (confirmed: boolean, remember: boolean) => void;
  } | null>(null);

  useEffect(() => {
    confirmPreferenceRef.current = confirmPreference;
  }, [confirmPreference]);

  useEffect(() => {
    void window.cloudstream?.getDownloadConfirmPreference?.().then((response) => {
      if (response?.ok && response.preference) setConfirmPreference(response.preference);
    });
  }, []);

  /**
   * Puts the dialog up and waits for an answer.
   *
   * The destination comes from `download:preview` and is fetched *after* the
   * dialog is on screen, not before: a round trip to the main process before
   * anything appears reads as a dead button, and the dialog is perfectly
   * legible with one row still resolving.
   */
  const askBeforeDownloading = (task: DownloadTask): Promise<boolean> =>
    new Promise<boolean>((resolve) => {
      setPendingDownload({
        task,
        preview: null,
        decide: (confirmed, remember) => {
          setPendingDownload(null);
          if (remember) {
            setConfirmPreference('immediate');
            confirmPreferenceRef.current = 'immediate';
            void window.cloudstream?.setDownloadConfirmPreference?.('immediate');
          }
          resolve(confirmed);
        },
      });

      void window.cloudstream?.previewDownload?.(task).then((response) => {
        if (!response?.ok) return;
        setPendingDownload((current) =>
          // Only if this is still the same question. A second press while the
          // first dialog was open would otherwise stamp one task's destination
          // onto another task's dialog.
          current && current.task.id === task.id
            ? {
                ...current,
                preview: {
                  targetPath: response.targetPath,
                  directory: response.directory,
                  existingState: response.existingState,
                },
              }
            : current
        );
      });
    });

  const handlePlayNow = useCallback(() => {
    if (!sessionRef.current) return;
    window.cloudstream?.playbackPlayNow(sessionRef.current.id);
  }, []);

  /**
   * The one place a user-initiated download goes.
   *
   * `requestDownload` rather than `enqueueDownload` because a press is a
   * request for the file to make progress, not a command to create a task: it
   * resumes a paused transfer and recovers a failed one where enqueue would
   * have silently created a second task pointing at the same bytes. The result
   * is returned so the caller can say which of those happened.
   */
  const handleEnqueueDownload = async (task: DownloadTask): Promise<DownloadRequestResult> => {
    if (!window.cloudstream) {
      return { ok: false, action: 'started', message: 'Desktop bridge unavailable.' };
    }

    /**
     * The confirmation gate, in front of the one funnel every press reaches.
     *
     * Deliberately here and not in each button. There are four places that can
     * start a download — the detail page's source list, the in-player source
     * panel, the player's own Download action and the season batch dialog — and
     * a preference implemented per-button is a preference that holds in three
     * places out of four. It is also why this is a promise the callers already
     * await: nothing had to change on their side for the press to become
     * askable.
     */
    if (confirmPreferenceRef.current === 'ask') {
      const confirmed = await askBeforeDownloading(task);
      if (!confirmed) {
        return { ok: true, action: 'cancelled', message: 'Download cancelled' };
      }
    }

    const result = await window.cloudstream.requestDownload(task);

    try {
      await window.cloudstream.recordHistoryEvent?.(
        historyEventForTask(task, 'download_started', 'Attempted')
      );
    } catch {}

    const queue = await window.cloudstream.getDownloadQueue();
    setDownloadQueue(queue);
    return result;
  };

  const handlePauseDownload = async (id: string) => {
    if (window.cloudstream) await window.cloudstream.pauseDownload(id);
  };

  const handleResumeDownload = async (id: string) => {
    if (window.cloudstream) await window.cloudstream.resumeDownload(id);
  };

  const handleRemoveDownload = async (id: string, deleteFile?: boolean) => {
    if (window.cloudstream) await window.cloudstream.removeDownload(id, deleteFile);
  };

  const handleBinarySetupSuccess = () => {
    // Background installs update `hasBinaries` live via `onDependenciesChanged`
    // once verified and configured; refresh once in case tools were already present.
    void window.cloudstream?.checkBinaries?.().then((status) => setHasBinaries(status.aria2));
  };

  const openComponentsSettings = () => openSettingsTab('help');


  /*
   * Back like a browser: the mouse's back button and Alt+←, one page on the
   * current screen — and Escape on a details page. Not while the player is in
   * front — there, Back belongs to the player.
   */
  const playerInFront = Boolean((session || playback || preparing) && !playerHidden && !playerMini && !listening);

  /**
   * Quick settings: a few settings pages over whatever is on screen, the
   * player included, so nothing behind them stops or is lost.
   *
   * On the Settings screen itself the same pages are already there, so it
   * opens that page on the screen instead of stacking a second copy over it
   * that the screen would not see change.
   */
  const openQuickSettings = useCallback(() => {
    let last: string | null = null;
    try {
      last = localStorage.getItem(QUICK_SETTINGS_LAST_PAGE_KEY);
    } catch {
      // Storage unavailable: open on the default page.
    }
    const page = initialQuickSettingsPage({ playerOnScreen: playerInFront, last });
    if (activeTabRef.current === 'settings' && !openTorrent && !playerInFront) {
      openSettingsTab(page);
      return;
    }
    // A trailer in the browser's own fullscreen would hide the dialog.
    if (document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
    setQuickSettings(page);
  }, [playerInFront, openTorrent, openSettingsTab]);
  const openQuickSettingsRef = useRef(openQuickSettings);
  openQuickSettingsRef.current = openQuickSettings;

  /** "All settings" in the dialog: the full screen, on the tab of that name. */
  const openAllSettingsFromQuick = () => {
    setQuickSettings(null);
    // The player shrinks rather than closes, as when a title is opened from it.
    if (playerInFront) {
      setPlayerMini(true);
      setPlayerHidden(false);
    }
    setOpenTorrent(null);
    openSettingsTab('all');
  };
  useEffect(() => {
    const screen = playerInFront ? 'player' : selectedMedia ? 'details' :
      activeTab.startsWith('ott:') ? 'catalogue' : activeTab as Exclude<ActiveTab, `ott:${string}`>;
    void window.cloudstream?.recordTelemetryScreen(screen).catch(() => undefined);
  }, [activeTab, Boolean(selectedMedia), playerInFront]);
  useEffect(() => {
    const canGoBack = () =>
      !playerInFront &&
      (Boolean(filmographyRef.current) || Boolean(nested.current.openTorrent) ||
        depthOf(navigationRef.current, activeTabRef.current) > 0);
    const onMouse = (event: MouseEvent) => {
      if (event.button === 4 && !playerInFront) {
        event.preventDefault();
        goForward();
        return;
      }
      if (event.button !== 3 || !canGoBack()) return;
      event.preventDefault();
      goBack();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey && event.key === 'ArrowRight' && !playerInFront) {
        event.preventDefault();
        goForward();
        return;
      }
      if (event.altKey && event.key === 'ArrowLeft' && canGoBack()) {
        event.preventDefault();
        goBack();
        return;
      }
      /*
       * Escape on a details page is Back. Last in line: anything that consumed
       * the key (a dialog, a menu, the trailer, a search box clearing itself)
       * stopped it or marked it handled before it got here, and a key aimed at
       * a field or a modal still open is theirs.
       */
      /*
       * In fullscreen, an Escape nothing else wanted means "leave fullscreen",
       * as everywhere else on the desktop — and before it means Back. The
       * window's fullscreen has no visible way out otherwise, which is how
       * someone ends up stuck in F11 mode. The player handles its own.
       */
      if (
        event.key === 'Escape' &&
        !event.defaultPrevented &&
        !playerInFront &&
        isWindowFullScreen() &&
        !document.querySelector('[aria-modal="true"], .modal-overlay')
      ) {
        const field = event.target as HTMLElement | null;
        if (!field?.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(field?.tagName ?? '')) {
          event.preventDefault();
          setWindowFullScreen(false);
          return;
        }
      }
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !selectedMediaRef.current ||
        !canGoBack() ||
        document.fullscreenElement
      ) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target?.tagName ?? '')) return;
      if (document.querySelector('[aria-modal="true"], .modal-overlay')) return;
      event.preventDefault();
      goBack();
    };
    window.addEventListener('mouseup', onMouse);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mouseup', onMouse);
      window.removeEventListener('keydown', onKey);
    };
  }, [goBack, goForward, playerInFront]);

  const [startupResumeRows, setStartupResumeRows] = useState<WatchProgress[]>([]);
  const [startupResumeDismissed, setStartupResumeDismissed] = useState(false);
  const adult = useAdultMode();
  const hideAdultBatch = useCallback(
    (batch: { title: string; providerName?: string }) =>
      !adult.allowed && isAdultMedia({ title: batch.title, apiName: batch.providerName }, adult.adultProviders),
    [adult.allowed, adult.adultProviders]
  );

  // Fetch recent continue-watching rows once on launch (no reactive deps that
  // would cancel the in-flight IPC before it resolves).
  useEffect(() => {
    let active = true;
    void window.cloudstream?.getContinueWatching?.(5).then((rows) => {
      if (active && Array.isArray(rows) && rows.length > 0) {
        setStartupResumeRows(rows);
      }
    }).catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  // Dismiss the startup resume prompt as soon as any playback or trailer opens.
  useEffect(() => {
    if (session || playback || preparing || trailer) {
      setStartupResumeDismissed(true);
    }
  }, [session, playback, preparing, trailer]);

  const startupResumeItem = useMemo(() => {
    if (startupResumeDismissed || incognito || session || playback || preparing || trailer) {
      return null;
    }
    return pickStartupResumeCandidate(startupResumeRows, {
      adultAllowed: adult.allowed,
      adultProviders: adult.adultProviders,
    });
  }, [
    startupResumeDismissed,
    incognito,
    session,
    playback,
    preparing,
    trailer,
    startupResumeRows,
    adult.allowed,
    adult.adultProviders,
  ]);

  const place = parked[activeTab];
  const leftHere = playerInFront || openTorrent || selectedMedia || categoryOf(activeTab)
    ? undefined
    : place?.torrent ? 'your torrent' : leftPage(navigation, activeTab)?.name ?? place?.category?.title;

  const isIncognitoBorderActive = incognito && !isFullscreen && !windowFullScreen;

  return (
    <div className={`app-container${isIncognitoBorderActive ? ' app-container--incognito' : ''}`}>
      {fullScreenHint && (
        <div className="fullscreen-hint" role="status">
          {fullScreenHint}
        </div>
      )}
      {/* Sidebar Navigation */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={openScreen}
        downloadCount={downloadQueue.filter((t) => t.state === 'Downloading' || t.state === 'Queued').length}
        missingComponentCount={missingComponents}
        hasSearchResults={hasSearchResults}
        onClearResults={handleClearSearchResults}
        services={ottPlatforms}
        onServicesChanged={refreshOttPlatforms}
      />

      {/* Main App View Area */}
      <div className="main-content">
        <Navbar
          onTorrentPicked={(infoHash) => {
            setPlayerHidden(true);
            setOpenTorrent(infoHash);
          }}
          onTorrentPickFailed={(message) => setActionNotice(message)}
          onSearch={handleSearch}
          onCancelSearch={handleCancelSearch}
          onClearSearch={() => {
            if (search && !search.done) {
              void handleCancelSearch();
            }
          }}
          onClearResults={handleClearSearchResults}
          hasSearchResults={hasSearchResults}
          onOpenSavedSearch={handleOpenSavedSearch}
          isSearching={Boolean(search && !search.done)}
          onScopeChange={handleScopeChange}
          onOpenQuickSettings={openQuickSettings}
          onOpenEntity={openEntity}
          onSearchPeople={(query, categories) => void handleSearchPeople(query, categories)}
          onSearchTrailers={(query, categories) => void handleSearchTrailers(query, categories)}
          live={activeTab === 'live' && !openTorrent}
          onSearchLive={handleSearchLive}
          onPlayChannel={handlePlayChannel}
          // So a search started from the details page shows in the bar that
          // claims to say what is being searched.
          externalQuery={searchQuery}
          contentContext={
            Boolean(selectedMedia) || (activeTab !== 'settings' && activeTab !== 'extensions')
          }
        />

        {/*
          Visible feedback for a drop, which the gesture had none of.

          Not decoration: a drop with no acknowledgement is indistinguishable
          from an app that ignores dropped files, and that is precisely how this
          read while `File.path` was returning undefined. The overlay says what
          the window will accept *before* anything is released.
        */}
        {dragging && (
          <div className="drop-overlay" aria-hidden>
            <div className="drop-overlay__card">
              <FileDown size={26} />
              <strong>Drop to open</strong>
              <span>A .torrent file, a video, or a magnet link</span>
            </div>
          </div>
        )}

        {shareProblem && (
          <div className="offline-banner" role="status">
            <Link2 size={15} aria-hidden />
            <span>
              <strong>That shared link could not be opened.</strong> {shareProblem}
            </span>
            <button type="button" className="btn btn-ghost" onClick={() => setShareProblem(null)}>
              Dismiss
            </button>
          </div>
        )}

        {isOffline && (
          <div className="offline-banner" role="status">
            <WifiOff size={15} aria-hidden />
            <span>
              <strong>You are offline.</strong> Bookmarks and downloaded files still work;
              searching and streaming need a connection.
            </span>
          </div>
        )}

        {/* First launch only, and never blocking: the app works while the
            bundled repositories install behind it. */}
        <FirstRunBanner />
        {/* Search's "Fix sources", which stays while the viewer goes elsewhere. */}
        <FixSources />
        {/* Asked once, before anything installs (PRD-54). */}
        <RegionOnboarding />
        {/* Once, for people whose update switched sharing on. */}
        <SharingNotice />
        {/* "Ask every time" asks, once per launch, after onboarding. */}
        <AdultSessionPrompt />

        {/*
          One boundary for every route, placed inside `main` rather than around
          it. The sidebar, the navbar and the banners are outside it and stay
          live while a chunk loads — navigation that blanks itself on the way to
          the next screen is the failure this split would otherwise introduce.
        */}
        {/* A card's Ready mark opens its sources over whichever screen it is on. */}
        <QuickSourcesProvider onStartSession={startSession} onEnqueueDownload={handleEnqueueDownload}>
        <main className="view-viewport" ref={viewportRef}>
          {/*
            The player's own boundary, never the routes'.

            They used to share one. The first visit to a screen whose code had
            not loaded yet — Settings, Home, anything — suspended that boundary,
            and a suspended boundary hides everything inside it and tears down
            its effects. The player was inside it: its stream was detached, then
            re-attached from 0:00 when the screen arrived, so stepping from a
            mini player to another screen restarted the film. Loading a screen
            must never reach the thing playing above it.
          */}
          <Suspense fallback={null}>
          {/* Active Fullscreen Video Player Overlay.
              A session takes precedence: it renders the player from the first
              click, before a stream exists, and fills it in as one resolves. */}
          {session ? (
            <VideoPlayer
              onPlaySaved={handleResume}
              streamUrl={session.snapshot.handle?.streamUrl ?? ''}
              mimeType={session.snapshot.handle?.mimeType ?? ''}
              title={session.context.title}
              originalTitle={session.context.originalTitle}
              episodeTitle={session.context.episodeTitle}
              providerProvenance={session.context.providerProvenance}
              infoHash={session.snapshot.activeInfoHash}
              subtitles={session.snapshot.handle?.subtitleUrls ?? []}
              onBack={handleClosePlayer}
              onSearchTitle={handleSearchFromPlayer}
              onOpenDetail={handleOpenDetailFromPlayer}
              hidden={playerHidden}
              mini={playerMini}
              barHost={barHost}
              expectsSound={isRadioAddress(session.context.progress?.mediaUrl ?? '')}
              onListeningChange={setListening}
              silenced={Boolean(trailer)}
              onMinimize={handleMinimizePlayer}
              onExpand={handleExpandPlayer}
              onHideForFloating={handleHideForFloating}
              onOpenDownloads={() => handleLeavePlayer('downloads')}
              series={session.context.series}
              progress={session.context.progress}
              channels={channelList}
              onSelectChannel={(channel) => handlePlayChannel(channel, channelList)}
              onLastChannel={
                // Only from a channel: over a film the key would throw the film away.
                channelsPlayed[1] && channelsPlayed[0]!.channel.url === session.context.progress?.mediaUrl
                  ? () => handlePlayChannel(channelsPlayed[1]!.channel, channelsPlayed[1]!.list)
                  : undefined
              }
              playbackPreferences={session.context.preferences}
              switchingTo={switchingTo}
              switchError={switchError}
              subtitleContext={session.context.subtitleContext}
              onDownloadCurrent={() => {
                const active =
                  session.snapshot.sources.find(
                    (s) => s.infoHash === session.snapshot.activeInfoHash
                  ) ?? session.snapshot.sources[0];

                if (session.context.onDownloadSource && active) {
                  session.context.onDownloadSource(active);
                  return;
                }

                const task = buildDownloadTask(active, {
                  title: session.context.title,
                  episodeTitle: session.context.episodeTitle,
                  mediaUrl: session.context.progress?.mediaUrl,
                  posterUrl: session.context.progress?.posterUrl,
                  season: session.context.subtitleContext?.season,
                  episode: session.context.subtitleContext?.episode,
                  fallbackUrl: session.snapshot.handle?.streamUrl,
                });
                if (task) void handleEnqueueDownload(task);
              }}
              onSelectEpisode={
                session.context.onRequestEpisode
                  ? (episode) => handleSwitchEpisode(episode)
                  : undefined
              }
              sourceSession={{
                id: session.id,
                phase: session.snapshot.phase,
                sources: session.snapshot.sources,
                activeInfoHash: session.snapshot.activeInfoHash,
                searched: session.snapshot.searched,
                totalIndexers: session.snapshot.totalIndexers,
                lastIndexerName: session.snapshot.lastIndexerName,
                searchDone: session.snapshot.searchDone,
                searchCancelled: session.snapshot.searchCancelled,
                error: session.snapshot.error,
                attempts: session.snapshot.attempts,
                onPlayNow: handlePlayNow,
                onSelectSource: handleSelectSource,
                onRefresh: handleRefreshSources,
                onRefreshOrigin: handleRefreshOrigin,
                onRemoveOrigin: handleRemoveOrigin,
                refreshingOrigin: session.snapshot.refreshingOrigin,
                restoring: session.snapshot.restoring,
                staleSources: session.snapshot.staleSources,
                onWiden: handleWidenSources,
                canWiden: session.snapshot.canWiden,
                walk: session.snapshot.walk,
                goal: session.snapshot.goal,
                widened: session.snapshot.widened,
                retryingElsewhere: session.snapshot.retryingElsewhere,
                tried: session.snapshot.tried,
                sourceStates: session.snapshot.sourceStates,
                onRestart: () => void startSession(session.context),
                onCancelSearch: handleCancelSourceSearch,
                onSourceUnplayable: handleSourceUnplayable,
                onDownloadSource: session.context.onDownloadSource,
              }}
            />
          ) : preparing ? (
            /* The click already happened; this is the gap before the session
               exists. Same player, same resolving overlay, no flicker when the
               real session replaces it. */
            <VideoPlayer
              streamUrl=""
              mimeType=""
              title={preparing.title}
              posterUrl={preparing.posterUrl}
              subtitles={[]}
              onBack={handleClosePlayer}
              onSearchTitle={handleSearchFromPlayer}
              onOpenDetail={handleOpenDetailFromPlayer}
              hidden={playerHidden}
              mini={playerMini}
              barHost={barHost}
              expectsSound={isRadioAddress(preparing.mediaUrl ?? '')}
              onListeningChange={setListening}
              silenced={Boolean(trailer)}
              onMinimize={handleMinimizePlayer}
              onExpand={handleExpandPlayer}
              onHideForFloating={handleHideForFloating}
              onOpenDownloads={() => handleLeavePlayer('downloads')}
              sourceSession={{
                phase: 'searching',
                sources: [],
                searched: 0,
                totalIndexers: 0,
                searchDone: false,
                attempts: [],
                onPlayNow: () => {},
                onSelectSource: () => {},
                onRefresh: () => {},
              }}
            />
          ) : playback ? (
            <VideoPlayer
              onPlaySaved={handleResume}
              streamUrl={playback.streamUrl}
              mimeType={playback.mimeType}
              title={playback.title}
              episodeTitle={playback.episodeTitle}
              infoHash={playback.infoHash}
              subtitles={playback.subtitles}
              drm={playback.drm}
              onBack={handleClosePlayer}
              onSearchTitle={handleSearchFromPlayer}
              onOpenDetail={handleOpenDetailFromPlayer}
              hidden={playerHidden}
              mini={playerMini}
              barHost={barHost}
              expectsSound={isRadioAddress(playback.progress?.mediaUrl ?? '')}
              onListeningChange={setListening}
              silenced={Boolean(trailer)}
              onMinimize={handleMinimizePlayer}
              onExpand={handleExpandPlayer}
              onHideForFloating={handleHideForFloating}
              onOpenDownloads={() => handleLeavePlayer('downloads')}
              series={playback.series}
              progress={playback.progress}
              switchingTo={switchingTo}
              switchError={switchError}
              onSelectEpisode={
                playback.onRequestEpisode
                  ? (episode) => handleSwitchEpisode(episode)
                  : undefined
              }
              onDownloadCurrent={() => {
                const task = buildDownloadTask(null, {
                  title: playback.title,
                  episodeTitle: playback.episodeTitle,
                  mediaUrl: playback.progress?.mediaUrl,
                  posterUrl: playback.progress?.posterUrl,
                  season: playback.progress?.season,
                  episode: playback.progress?.episode,
                  fallbackUrl: playback.streamUrl,
                });
                if (task) void handleEnqueueDownload(task);
              }}
            />
          ) : null}

          {/*
            The fallback marker for a player that is running out of sight.

            Now reached only when something is `hidden` rather than minimised —
            minimising shows the video itself, which is a better answer to the
            same problem and is what every path in this app now takes. The bar
            stays because a session with nothing on screen pointing at it is the
            failure it exists to prevent, and `hidden` is still a state the
            player supports.
          */}
          {playerHidden && !playerMini && !listening && (session || playback || preparing) && (
            <MiniPlayerBar
              title={session?.context.title ?? playback?.title ?? preparing?.title ?? 'Playing'}
              episodeTitle={session?.context.episodeTitle ?? playback?.episodeTitle}
              onReturn={handleExpandPlayer}
              onStop={handleClosePlayer}
            />
          )}

          {leftHere && (
            <ResumePlaceNotice key={`${activeTab}:${leftHere}`} title={leftHere} onResume={resumePlace} onDismiss={declinePlace} />
          )}

          {startupResumeItem && (
            <ResumeLastMediaToast
              item={startupResumeItem}
              onResume={(row) => {
                setStartupResumeDismissed(true);
                handleResume({
                  title: row.title,
                  mediaUrl: row.mediaUrl,
                  posterUrl: row.posterUrl,
                  key: row.key,
                  season: row.season,
                  episode: row.episode,
                  episodeTitle: row.episodeTitle,
                  preferRecordedOrigin: true,
                });
              }}
              onDismiss={() => setStartupResumeDismissed(true)}
            />
          )}

          </Suspense>

          <Suspense fallback={<ViewSkeleton />}>
          {/* Media Details View Overlay */}
          {selectedMedia && !openTorrent ? (
            <DetailView
              key={`${activeTab}:${depthOf(navigation, activeTab)}:${selectedMedia.url}`}
              mediaItem={selectedMedia}
              onBack={handleBackToResults}
              onStartSession={startSession}
              onEnqueueDownload={handleEnqueueDownload}
              onSearch={handleSearchFromDetail}
              // Opening a related title is the same navigation as opening a
              // search result, so it reuses the same handler and the same
              // scroll-restore behaviour.
              onSelectMedia={handleSelectMedia}
              onPlayDirectly={handleQuickPlay}
              onOpenFilmography={setFilmography}
              onPlayTrailer={(videos, startId, titleName) => {
                setTrailerMini(false);
                setTrailer({ videos, startId, titleName, key: Date.now() });
              }}
              // Recorded on a bookmark, so a saved page remembers the search
              // that found it and can be reached that way again.
              searchQuery={searchQuery}
            />
          ) : (
            <>
              {openTorrent ? (
                <ErrorBoundary>
                  <TorrentView
                    infoHash={openTorrent}
                    onPlay={(request) => void handlePlayTorrentFile(request)}
                    onDownload={(request) => void handleDownloadTorrentFile(request)}
                    onBack={() => setOpenTorrent(null)}
                  />
                </ErrorBoundary>
              ) : null}

              {!openTorrent && !standaloneMode && activeTab === 'home' && (
                <ErrorBoundary>
                  <HomeView
                    onSelectMedia={handleSelectMedia}
                    onPlayDirectly={handleQuickPlay}
                    onResume={handleResume}
                    // Trending anime carries no IMDb id, so those cards open
                    // through a search rather than straight into a detail page.
                    onSearch={handleSearchFromDetail}
                    category={homeCategory}
                    onCategoryChange={changeHomeCategory}
                  />
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab.startsWith('ott:') && (
                <ErrorBoundary>
                  {(() => {
                    const platform = ottPlatforms.find(
                      (entry) => `ott:${entry.id}` === activeTab
                    );
                    /*
                      A platform id that is not in the inventory is the window
                      between launch and the first `listOttPlatforms` reply, and
                      also what a stale deep link looks like. Rendering nothing
                      would be a blank page with a selected sidebar row, so the
                      row is held until the answer arrives.
                    */
                    if (!platform) return null;
                    return (
                      <OttPlatformView
                        platform={platform}
                        onSelectMedia={handleSelectMedia}
                        onPlayDirectly={handleQuickPlay}
                        onScopedSearch={(query, providers) =>
                          void handleSearch(query, { providers })
                        }
                        onOpenExtensions={() => switchTab('extensions')}
                        onInventoryChanged={() => void refreshOttPlatforms()}
                        category={ottCategory}
                        onCategoryChange={changeOttCategory}
                        onLeave={() => switchTab('home')}
                      />
                    );
                  })()}
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'search' && peopleSearch && (
                <ErrorBoundary>
                  <Suspense fallback={null}>
                    <PeopleResults
                      key={`${peopleSearch.query}|${peopleSearch.categories.join(',')}`}
                      query={peopleSearch.query}
                      categories={peopleSearch.categories}
                      onSelectMedia={handleSelectMedia}
                      onPlayDirectly={handleQuickPlay}
                      onSearchTitles={(query) => void handleSearch(query)}
                    />
                  </Suspense>
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'search' && trailerSearch && (
                <ErrorBoundary>
                  <Suspense fallback={null}>
                    <TrailerResults
                      key={`${trailerSearch.query}|${trailerSearch.categories.join(',')}`}
                      query={trailerSearch.query}
                      categories={trailerSearch.categories}
                      onPlayTrailer={(videos, startId, titleName) => {
                        setTrailerMini(false);
                        setTrailer({ videos, startId, titleName, key: Date.now() });
                      }}
                      onSelectMedia={handleSelectMedia}
                      onSearchTitles={(query) => void handleSearch(query)}
                    />
                  </Suspense>
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'search' && !peopleSearch && !trailerSearch && (
                <ErrorBoundary>
                  <SearchView
                    query={searchQuery}
                    search={search}
                    onSelectMedia={handleSelectMedia}
                    onPlayDirectly={handleQuickPlay}
                    onCancel={handleCancelSearch}
                    onExtend={handleExtendSearch}
                    error={searchError}
                    ui={searchUi}
                    onUiChange={setSearchUi}
                    onSearchAllSources={handleSearchAllSources}
                    onSearchWith={handleSearchWith}
                    onRetry={handleRetrySearch}
                    savedView={savedView}
                    onSaveResults={handleSaveSearch}
                    onClearResults={handleClearSearchResults}
                    onSearch={(query) => void handleSearch(query)}
                    onOpenEntity={(entity) => openEntity(entity, [])}
                  />
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'live' && (
                <ErrorBoundary>
                  <LiveView watching={playerInFront} playingUrl={session?.context.progress?.mediaUrl} onPlay={handlePlayChannel} onOpenExtensions={() => switchTab('extensions')} />
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'library' && (
                <ErrorBoundary>
                  <LibraryView
                    onSelectMedia={handleSelectMedia}
                    onResume={handleResume}
                    onSearch={handleSearchFromDetail}
                    onPlaySavedSource={handlePlaySavedSource}
                    onBrowse={() => switchTab('home')}
                    onOpenSavedSearch={handleOpenSavedSearch}
                  />
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'history' && (
                <ErrorBoundary>
                  <HistoryView
                    onSelectMedia={handleSelectMedia}
                    onPlayDirect={handlePlayFromHistory}
                  />
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'downloads' && (
                <DownloadCenter
                  tasks={downloadQueue}
                  hasBinaries={hasBinaries}
                  onPause={handlePauseDownload}
                  onResume={handleResumeDownload}
                  onRemove={handleRemoveDownload}
                  onRestart={async (id, keepBoth) => window.cloudstream?.restartDownload(id, keepBoth)}
                  onReveal={(filePath) => window.cloudstream?.revealInFolder(filePath)}
                  onOpenBinarySetup={() => setIsBinaryModalOpen(true)}
                  /* The download carries where it came from; this is the way back
                     to episodes, other sources and playback for that title. */
                  onOpenTitle={(task) => {
                    const targetUrl = task.parentMediaUrl || task.mediaUrl;
                    if (!targetUrl) return;
                    handleSelectMedia({
                      name:
                        task.parentTitle ||
                        task.title.replace(/\s*-\s*(S\d+\s*E\d+|Episode\s*\d+).*$/i, '').trim(),
                      url: targetUrl,
                      apiName: task.providerName ?? 'Downloads',
                      posterUrl: task.posterUrl,
                      year: task.year,
                      type:
                        (task.mediaType as TvType) ||
                        (task.seasonNumber !== undefined || task.episodeNumber !== undefined
                          ? TvType.TvSeries
                          : TvType.Movie),
                    });
                  }}
                  /* Plays the file we already have, in our own player.

                     The stream URL is a loopback address rather than the path,
                     so the file is inspected and classified by `media:prepare`
                     exactly like a provider link — a downloaded 10-bit HEVC
                     file needs the same routing decision a streamed one does.
                     Subtitles recorded alongside the download come with it. */
                  onPlayFile={(task) => {
                    void (async () => {
                      const served = await window.cloudstream?.getPlayableDownloadUrl(
                        task.targetFilePath
                      );
                      if (!served?.ok || !served.url) {
                        setActionNotice(
                          served?.error ?? 'That file could not be opened. It may have been moved.'
                        );
                        return;
                      }
                      setPlayerHidden(false);
                      setPlayerMini(false);
                      setPlayback({
                        streamUrl: served.url,
                        mimeType: 'video/mp4',
                        // The series, as everywhere else; `task.title` has the episode in it.
                        title: task.parentTitle ?? task.title,
                        episodeTitle:
                          task.episodeTitle ??
                          (task.episodeNumber !== undefined ? `Episode ${task.episodeNumber}` : undefined),
                        infoHash: `download:${task.id}`,
                        // `SubtitleFile` carries a language, not a display
                        // name, and the player's list is labelled by name.
                        subtitles: served.subtitles?.length
                          ? subtitlesBeside(served)
                          : (task.subtitles ?? []).map((sub) => ({ name: sub.lang, url: sub.url })),
                        progress: task.mediaUrl
                          ? {
                              mediaUrl: task.mediaUrl,
                              year: task.year,
                              posterUrl: task.posterUrl,
                              season: task.seasonNumber,
                              episode: task.episodeNumber,
                            }
                          : undefined,
                      });
                    })();
                  }}
                />
              )}
              {!openTorrent && activeTab === 'extensions' && (
                <ErrorBoundary fallbackTitle="Error loading Extensions Manager">
                  <ExtensionsScreen key={extensionsTab ?? 'default'} initialTab={extensionsTab} />
                </ErrorBoundary>
              )}
              {!openTorrent && activeTab === 'settings' && (
                <ErrorBoundary>
                  <SettingsView
                    key={settingsVisit}
                    hasBinaries={hasBinaries}
                    onOpenBinarySetup={() => setIsBinaryModalOpen(true)}
                    missingComponentCount={missingComponents}
                    initialTab={settingsTab}
                  />
                </ErrorBoundary>
              )}
            </>
          )}
          </Suspense>
        </main>
        </QuickSourcesProvider>
        {/* Hidden while the player is on screen in any form: full-screen it has
            nothing to scroll, and the mini window parks in the same corner. */}
        <div className="audio-bar-host" ref={setBarHost} />
        <ScrollToTop target={viewportRef} hidden={!!session && !playerHidden && !listening} />
      </div>

      {quickSettings && (
        <Suspense fallback={null}>
          <QuickSettingsDialog
            initialPage={quickSettings}
            onClose={() => setQuickSettings(null)}
            onOpenAllSettings={openAllSettingsFromQuick}
          />
        </Suspense>
      )}

      {/* 1-Click Binary Setup Modal */}
      <BinarySetupModal
        isOpen={isBinaryModalOpen}
        onClose={() => setIsBinaryModalOpen(false)}
        onSuccess={handleBinarySetupSuccess}
      />

      {/*
        The download confirmation, mounted here rather than in any of the four
        places that can start a download — the gate is in `handleEnqueueDownload`
        and this is that function's surface. The player renders over everything,
        so a dialog owned by the detail page would be invisible for presses made
        from inside playback.
      */}
      {pendingDownload && (
        <DownloadConfirmDialog
          task={pendingDownload.task}
          preview={pendingDownload.preview}
          onConfirm={(remember) => pendingDownload.decide(true, remember)}
          onCancel={() => pendingDownload.decide(false, false)}
        />
      )}

      <AppUpdateNotice held={playerInFront} />

      <DependencyProgressIndicator
        held={playerInFront}
        onOpenSettings={openComponentsSettings}
      />

      <DependencyReminderNotice
        held={playerInFront || isBinaryModalOpen || Boolean(pendingDownload)}
        isOffline={isOffline}
        onViewDetails={openComponentsSettings}
      />

      {/* Bulk episode downloads keep going on every screen; the Downloads
          screen shows the same runs as cards, so the window steps aside there. */}
      <BatchTray
        held={playerInFront || activeTab === 'downloads'}
        hide={hideAdultBatch}
        onOpenDownloads={() => switchTab('downloads')}
      />

      {/* Searches set aside keep running here, on every screen; the one on the
          search screen joins the list while another screen is showing. */}
      <SearchSessionsTray
        sessions={sessions}
        onScreen={activeTab !== 'search' && search && !savedView ? { snapshot: search, query: searchQuery || search.query } : null}
        held={playerInFront}
        onOpen={openKeptSearch}
        onOpenOnScreen={() => switchTab('search')}
        onStopOnScreen={() => void handleCancelSearch()}
        onSelectMedia={handleSelectMedia}
      />

      {/* Dismissed by clicking it, because it reports something the viewer
          asked for and may want to read twice — not a status that ages out. */}
      <ExtensionUpdateNotice
        onReview={() => {
          setExtensionsTab('updates');
          switchTab('extensions');
        }}
      />

      {actionNotice && (
        <div
          className="toast"
          role="status"
          onClick={() => setActionNotice(null)}
          style={{ cursor: 'pointer' }}
        >
          {actionNotice}
        </div>
      )}

      {filmography && (
        <Suspense fallback={null}>
          <FilmographyDialog
            key={`${filmography.request.kind}:${filmography.request.name}:${filmography.request.profileUrl ?? ''}`}
            request={filmography.request}
            hint={filmography.hint}
            initialRole={filmography.initialRole}
            place={filmography.place}
            onLeave={(place) => rememberFilmography(filmography, place)}
            onClose={() => setFilmography(null)}
            onSelectMedia={handleSelectMedia}
            onPlayDirectly={handleQuickPlay}
            onSearch={handleSearchFromDetail}
          />
        </Suspense>
      )}

      {trailer && (
        <Suspense fallback={null}>
          <TrailerPopup
            key={trailer.key}
            videos={trailer.videos}
            startId={trailer.startId}
            titleName={trailer.titleName}
            mini={trailerMini}
            onMinimize={() => setTrailerMini(true)}
            onExpand={() => setTrailerMini(false)}
            onClose={() => {
              setTrailer(null);
              setTrailerMini(false);
            }}
          />
        </Suspense>
      )}

      {/* Point at any UI and learn which component draws it (Ctrl+Shift+C). */}
      {isDeveloper && (
        <Suspense fallback={null}>
          <UiInspector />
        </Suspense>
      )}
    </div>
  );
};

export default App;
