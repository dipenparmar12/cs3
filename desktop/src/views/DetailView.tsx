import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { originNameFor } from '../utils/originName';
import { useSessionState } from '../utils/useSessionState';
import type { PlaybackPreferences, StoredSource } from '../types/library';
import {
  Play, ArrowLeft, Loader2, AlertTriangle, ListVideo, Search, Sparkles, Tv, ChevronsDownUp, ChevronsUpDown,
} from 'lucide-react';
import type { SearchResponse, Episode, ProviderTrailerData } from '../types/api';
import { TvType } from '../types/api';
import type { DownloadRequestResult, DownloadTask } from '../types/download';
import { buildDownloadTask } from '../utils/downloadIdentity';
import { useFlash } from '../utils/useFlash';
import { RECOVERY_SEARCH_MS, sameWorkMatches } from '../utils/sameWork';
import type { TorrentResult } from '../types/torrent';
import type { PlaybackSnapshot } from '../../electron/playbackSession';
import { SourcePicker, type SourcePickerData } from '../components/SourcePicker';
import { nextCandidateSources, originOf } from '../utils/sourceFilter';
import {
  episodeKey,
  loadWatchState,
  type EpisodeWatchState,
  type SeriesContext,
} from '../components/player/seriesContext';
import { pickResumePoint, playLabel, resumeSeconds } from '../utils/resumePoint';
import { SeasonDownloadDialog } from '../components/SeasonDownloadDialog';
import { LibraryBucketSelector } from '../components/LibraryBucketSelector';
import { PosterCard } from '../components/PosterCard';
import { Poster } from '../components/Poster';
import { CopyErrorButton } from '../components/CopyErrorButton';
import { ProviderRecoveryPanel } from '../components/ProviderRecoveryPanel';
import { DetailHero, DetailHeroSkeleton, type DetailHeroProvenance } from '../components/detail/DetailHero';
import { acceptExtendedPush, clearsExtended } from '../utils/extendedRecord';
import {
  TitleCast,
  TitleAbout,
  TitleBehindTheScenes,
  TitleProvenance,
} from '../components/detail/TitleMetadata';
import { TrailerGallery } from '../components/detail/TrailerGallery';
import { TrailerPopup } from '../components/detail/TrailerPopup';
import { ReviewsAndExplanations } from '../components/detail/ReviewsAndExplanations';
import { useTitleInteractions } from '../components/useTitleInteractions';
import { shouldRetryOnOpen } from '../utils/cardState';
import type { ExtendedMetadata, TitleVideo } from '../types/metadata';
import { MetadataSource, TitleVideoKind } from '../types/metadata';
import { formatRuntimeMinutes, formatSeasonCount, parseRuntimeMinutes, plotChoices } from '../utils/metadataDisplay';
import { DetailSection, setSectionsCollapsed } from '../components/detail/DetailSection';
import { CollectionDialog } from '../components/detail/CollectionDialog';
import { FilmographyDialog } from '../components/detail/FilmographyDialog';
import type { FilmographyRequest } from '../types/filmography';
import type { CreditPerson } from '../types/metadata';
import { mergeVideos, youTubeIdFrom, youTubeThumbnail } from '../utils/videoGallery';
import { ShareButton } from '../components/ShareButton';
import type { PrefetchState } from '../../electron/cs3/sourcePrefetcher';
import type { PageSnapshot } from '../../electron/cs3/pageSnapshot';
import { detailFromSnapshot, mergeDetail, savedCopyAge } from '../utils/savedPage';
import { FranchiseRail } from '../components/detail/FranchiseRail';
import { distinctRecommendations } from '../utils/relatedRails';
import { filterAdultItems, isAdultMedia } from '../utils/adultContent';
import { revealAdultForSession, useAdultMode } from '../utils/useAdultMode';

/** Cards the rail is sized for before "Show all" is worth offering. */
const RAIL_PREVIEW = 8;

/**
 * How long what is about to play should run: the length this episode or film
 * measured last time it played, else the provider's or catalogue's runtime.
 * Used only to notice a source that serves a clip instead (`mediaSanity.ts`).
 */
function expectedRuntimeSeconds(
  detail: { duration?: string },
  extended: { runtimeMinutes?: number } | null | undefined,
  episode: { season?: number; episode?: number } | null,
  watchState: Record<string, { durationSeconds: number }>
): number | undefined {
  const measured = watchState[episodeKey(episode?.season, episode?.episode)]?.durationSeconds;
  if (measured && measured > 0) return measured;
  const minutes = parseRuntimeMinutes(detail.duration) ?? extended?.runtimeMinutes;
  return minutes ? minutes * 60 : undefined;
}

export interface PlaybackRequest {
  streamUrl: string;
  mimeType: string;
  title: string;
  episodeTitle?: string;
  infoHash: string;
  subtitles: Array<{ name: string; url: string }>;
  /** Series context, so the player can show episodes and offer next/previous. */
  series?: SeriesContext;
  /** Identity for recording watch progress, and where to resume from. */
  progress?: {
    mediaUrl: string;
    year?: number;
    posterUrl?: string;
    season?: number;
    episode?: number;
    resumeAt?: number;
  };
  /**
   * Switches episode without leaving the player.
   *
   * Supplied by this view because it owns source resolution. The player asks
   * for an episode; resolving a source for it and restarting the stream stays
   * here rather than being duplicated in the player.
   *
   * Rejects when no source could be started, so the shell can tell the viewer
   * instead of leaving the player on a frozen frame.
   */
  onRequestEpisode?: (episode: Episode) => Promise<void>;
  /**
   * The other sources for this item, so a manually chosen one keeps everything
   * a quick-played one gets.
   *
   * Choosing a source explicitly used to hand the player a bare stream URL: no
   * source list, no download button, and no way to move on when it would not
   * play. The instant-play path had all three, so the *more* deliberate action
   * produced the *less* capable player — which is exactly backwards.
   */
  sources?: {
    list: TorrentResult[];
    activeInfoHash: string;
    onSelect: (source: TorrentResult) => void;
    onDownload: (source: TorrentResult) => void;
    /** Called when the chosen source starts but cannot be decoded. */
    onUnplayable: (reason: string) => void;
  };
}

/**
 * Everything the shell needs to render a player for a session it has not
 * resolved yet.
 *
 * Distinct from {@link PlaybackRequest}, which describes a stream that already
 * exists. This is the instant-play path: the player opens on this, and the
 * stream details arrive later through session snapshots.
 */
export interface PlaybackSessionRequest {
  request: {
    mediaUrl: string;
    season?: number;
    episode?: number;
    titleOverride?: string;
  };
  title: string;
  originalTitle?: string;
  providerProvenance?: {
    provider?: string;
    repositoryName?: string;
    extensionName?: string;
    indexerName?: string;
  };
  episodeTitle?: string;
  series?: SeriesContext;
  progress?: {
    mediaUrl: string;
    year?: number;
    posterUrl?: string;
    season?: number;
    episode?: number;
    resumeAt?: number;
    /** How long the title should run, for spotting a source that plays an advert instead. */
    expectedDurationSeconds?: number;
  };
  onRequestEpisode?: (episode: Episode) => Promise<void>;
  /** Fired once a source actually starts, so the choice can be remembered. */
  onStarted?: (source: TorrentResult) => void;
  /** Enqueues a download for a source picked from inside the player. */
  onDownloadSource?: (source: TorrentResult) => void;
  /** Identity for online subtitle search, which is keyed on the IMDb id. */
  subtitleContext?: { imdbId?: string; season?: number; episode?: number };
  /** A source to start from and re-find, outranking the remembered one (a saved playback). */
  preferSource?: StoredSource;
  /** Track choices to apply (a saved playback); otherwise the played-source record's. */
  preferences?: PlaybackPreferences;
  /**
   * The library key whose played source this session should prefer.
   *
   * Defaults to `canonicalKey(title, progress.year)` — the key the player
   * records under — so only a caller that already holds a different, exact key
   * (a library card) needs to set it.
   */
  resumeKey?: string;
}

interface DetailViewProps {
  mediaItem: SearchResponse;
  onBack: () => void;
  onPlay: (request: PlaybackRequest) => void;
  /** Opens the player immediately and resolves a source into it. */
  onStartSession: (context: PlaybackSessionRequest) => void;
  /** Resolves with what the press actually did — see `DownloadRequestResult`. */
  onEnqueueDownload: (task: DownloadTask) => Promise<DownloadRequestResult>;
  onSearch?: (query: string) => void;
  /** Opens another title — a related one from this page's recommendations. */
  onSelectMedia?: (item: SearchResponse) => void;
  /** Plays another title straight away (related titles, a person's work). */
  onPlayDirectly?: (item: SearchResponse) => void;
  /**
   * Plays a trailer in the app shell, where it can be minimised and keep
   * playing after this page is left. Without it the page shows its own popup.
   */
  onPlayTrailer?: (videos: TitleVideo[], startId: string, titleName: string) => void;
  /** The query that produced this item, recorded on a bookmark so it can be re-run. */
  searchQuery?: string;
}

interface DetailData {
  name: string;
  url: string;
  type: TvType;
  posterUrl?: string;
  year?: number;
  plot?: string;
  rating?: number;
  tags?: string[];
  duration?: string;
  episodes?: Episode[];
  imdbId?: string;
  /** A live channel: no duration to seek within and no position worth keeping. */
  isLive?: boolean;
  /**
   * Cast and related titles, both of which the provider already sent.
   *
   * `ProviderBridge` has encoded these since the link-surface work and every
   * layer between it and here carried them; this screen was simply the one that
   * never read them. Scraping them again would have been the expensive way to
   * fix a field that was already arriving.
   */
  actors?: string[];
  recommendations?: SearchResponse[];
  trailers?: ProviderTrailerData[];
}

/** Groups episodes by season so a 200-episode series is navigable. */
function groupBySeason(episodes: Episode[]): Map<number, Episode[]> {
  const map = new Map<number, Episode[]>();
  for (const episode of episodes) {
    const season = episode.season ?? 1;
    const list = map.get(season) ?? [];
    list.push(episode);
    map.set(season, list);
  }
  for (const list of map.values()) {
    list.sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
  }
  return map;
}

/** Extracts the cleanest title available for a media item, falling back through aliases and query params. */
function extractMediaTitle(item: SearchResponse): string {
  if (item.name?.trim()) return item.name.trim();
  if (item.originalTitle?.trim()) return item.originalTitle.trim();
  const rawTitle = (item as unknown as Record<string, unknown>).title;
  if (typeof rawTitle === 'string' && rawTitle.trim()) return rawTitle.trim();
  try {
    if (item.url?.includes('?')) {
      const params = new URLSearchParams(item.url.split('?')[1]);
      const titleParam = params.get('title') || params.get('name');
      if (titleParam?.trim()) return titleParam.trim();
    }
  } catch {
    // Ignore URL parse error
  }
  return '';
}

export const DetailView: React.FC<DetailViewProps> = ({
  mediaItem,
  onBack,
  onPlay,
  onStartSession,
  onEnqueueDownload,
  onSearch,
  onSelectMedia,
  onPlayDirectly,
  onPlayTrailer,
  searchQuery,
}) => {
  const [detail, setDetail] = useState<DetailData | null>(null);
  /**
   * Cast, crew, ratings and production notes. Null until something arrives, and
   * the component draws nothing rather than a skeleton while it is — see
   * `TitleMetadata` for why an empty heading is the wrong placeholder.
   */
  const [extended, setExtended] = useState<ExtendedMetadata | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The title being looked for on other providers after every known route failed. */
  const [recovering, setRecovering] = useState<string | null>(null);
  const [disabledProvider, setDisabledProvider] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  /** Whether this page is in the user's saved list, and where it came from. */
  const [saved, setSaved] = useState(false);
  const [provenance, setProvenance] = useState<DetailHeroProvenance>({});

  /** The catalogues are being asked and have not finished. See the effect. */
  const [metadataPending, setMetadataPending] = useState(false);

  /**
   * Where the viewer is in this title — for the Play label ("Resume S2 · E4")
   * and the progress line on each episode. Read once per page, locally.
   */
  const [watchState, setWatchState] = useState<Record<string, EpisodeWatchState>>({});
  /** A person or studio whose other work is open. */
  const [filmography, setFilmography] = useState<{ request: FilmographyRequest; hint?: { imageUrl?: string; subtitle?: string } } | null>(null);
  /** "View all" for related titles. */
  const [moreLikeThisOpen, setMoreLikeThisOpen] = useState(false);
  /** A trailer goes to the app shell when it can be minimised there. */
  const allVideosRef = useRef<TitleVideo[]>([]);
  const openTrailer = useCallback(
    (id: string, videos?: TitleVideo[]) => {
      if (onPlayTrailer && detail) onPlayTrailer(videos ?? allVideosRef.current, id, detail.name);
      else setTrailerId(id);
    },
    [onPlayTrailer, detail]
  );

  /** Narrows a long episode list. */
  const [episodeQuery, setEpisodeQuery] = useState('');

  /*
   * The top bar floats over the artwork at the top of the page and gains a
   * background once the page has scrolled under it, so headings passing
   * beneath do not show through.
   */
  const topbarRef = useRef<HTMLDivElement | null>(null);
  const [topbarStuck, setTopbarStuck] = useState(false);
  useEffect(() => {
    const scroller = topbarRef.current?.closest('.view-viewport');
    if (!scroller) return;
    const onScroll = () => setTopbarStuck(scroller.scrollTop > 160);
    onScroll();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', onScroll);
  }, [detail?.url]);

  /** Public trailers found on-demand via YouTube fallback. */
  const [discoveredVideos, setDiscoveredVideos] = useState<TitleVideo[]>([]);
  const [searchingTrailers, setSearchingTrailers] = useState(false);

  /**
   * Card states for the "More like this" rail, and for this title itself.
   *
   * The page's own row is included so {@link shouldRetryOnOpen} has something
   * to read: the retry decision is about *this* title, and the rail happens to
   * be the other thing on screen that needs the same lookup.
   */
  const { interactionFor } = useTitleInteractions(
    useMemo(
      () => [
        { url: mediaItem.url, name: mediaItem.name, year: mediaItem.year },
        ...(detail?.recommendations ?? []),
      ],
      [mediaItem.url, mediaItem.name, mediaItem.year, detail?.recommendations]
    )
  );

  /** How the background source search for this page is getting on. */
  const [prefetch, setPrefetch] = useState<PrefetchState | null>(null);

  /**
   * The stored copy of this page, and whether it is all we have.
   *
   * A saved page, a library row or a Continue Watching card carries an address
   * and nothing else, so the page behind it used to be whatever the provider
   * answered at that moment — and when the provider was switched off,
   * uninstalled, rate-limited or had changed its page shape since, that was
   * nothing. The user saw a complete row followed by an empty screen for
   * content the app plainly knew about.
   *
   * The copy is asked for *beside* the live load rather than after it fails, so
   * it does double duty: the page draws immediately instead of behind a
   * spinner, and it is already in hand if every route comes back empty.
   */
  const [snapshot, setSnapshot] = useState<PageSnapshot | null>(null);
  /** Set when the page on screen came from the copy rather than a provider. */
  const [servedFromSnapshot, setServedFromSnapshot] = useState<string | null>(null);

  const [activeSeason, setActiveSeason] = useState<number>(1);
  /*
   * The season the viewer picked on this page, kept for the session: coming
   * back to a series from another screen lands on the season they were
   * reading, not season 1.
   */
  const [chosenSeason, setChosenSeason] = useSessionState<number | null>(`detail.season:${mediaItem.url}`, null);
  const [selectedEpisode, setSelectedEpisode] = useState<Episode | null>(null);

  const [pickerOpen, setPickerOpen] = useState(false);
  const adult = useAdultMode();
  const isAdult = useMemo(
    () =>
      isAdultMedia(
        {
          adult: detail ? (detail as { adult?: boolean }).adult || mediaItem.adult : mediaItem.adult,
          name: detail?.name ?? mediaItem.name,
          originalTitle: mediaItem.originalTitle || extended?.originalTitle,
          type: detail?.type ?? mediaItem.type,
          apiName: mediaItem.apiName,
          url: detail?.url ?? mediaItem.url,
          tags: detail?.tags,
          genres: extended?.genres,
          plot: detail?.plot || extended?.plot,
        },
        adult.adultProviders
      ),
    [detail, mediaItem, extended, adult.adultProviders]
  );

  // One card per address, and nothing the page already shows — the title
  // itself, or the franchise rail's entries (PRD §120.6).
  const recommendations = useMemo(
    () =>
      detail
        ? filterAdultItems(
            distinctRecommendations(detail.recommendations ?? [], {
              current: { name: detail.name, year: detail.year, imdbId: detail.imdbId || extended?.ids?.imdb },
              franchise: extended?.franchise?.entries,
            }),
            adult.allowed,
            adult.adultProviders
          )
        : [],
    [detail, extended?.ids?.imdb, extended?.franchise?.entries, adult.allowed, adult.adultProviders]
  );
  const [pickerData, setPickerData] = useState<SourcePickerData | null>(null);
  const [pickerError, setPickerError] = useState<string | undefined>();
  /** One line under the picker's heading — what clearing the cache did. */
  const [pickerNotice, setPickerNotice] = useState<string | undefined>();

  /**
   * The running cross-provider search behind the picker.
   *
   * The picker used to `await` one blocking `getSources` call: a spinner for as
   * long as the slowest indexer took, no way to see what had already answered,
   * and no way to stop. The player, asking the identical question of the
   * identical providers, streamed its answers in — so the screen whose entire
   * purpose is comparing sources had the worse view of them.
   *
   * It now runs the same discovery session the player does and renders from its
   * snapshots, which is also why there is only one definition of how sources are
   * found rather than two that can disagree.
   */
  const [discovery, setDiscovery] = useState<{
    id: string;
    searched: number;
    total: number;
    done: boolean;
    cancelled: boolean;
    /** Whether asking every provider and indexer would reach anything new. */
    canWiden: boolean;
    /** The app asked everything else on its own; the picker says so. */
    widened: boolean;
    /** Set while one provider/indexer group is being invalidated and refreshed. */
    refreshingOrigin?: string;
  } | null>(null);
  const discoveryRef = useRef<string | null>(null);
  /**
   * The address currently on screen, readable from a subscription registered
   * once.
   *
   * The enrichment listener must not be re-registered per title — an earlier
   * version of `preload.ts` accumulated listeners on every remount, which reads
   * as a handler firing five times rather than as an error — so it is mounted
   * once with an empty dependency array and reads the current URL through this
   * ref instead of closing over a stale one.
   */
  const detailUrlRef = useRef<string | null>(null);
  const [pendingEpisode, setPendingEpisode] = useState<Episode | null>(null);
  const [startingStream, setStartingStream] = useState(false);
  /** A confirmation that clears itself; `useFlash` explains what it replaced. */
  const { message: toast, flash } = useFlash<string>(5000);
  const [seasonDownloadOpen, setSeasonDownloadOpen] = useState(false);
  /**
   * Set when a fallback route answered rather than the row's own.
   *
   * Everything downstream keys off `detail.url`, which is whichever route
   * worked, so nothing else needs to know — but the viewer does, because the
   * episode list they are looking at came from a different site than the row
   * said it would.
   */
  const [fellBackTo, setFellBackTo] = useState<string | null>(null);
  /**
   * Sources ruled out on this page, by infoHash.
   *
   * The manual-play path has no playback session to hold this, so it lives
   * here. Same rule as the session's: keyed on infoHash, because two releases
   * of one film share a title and are not the same source.
   */
  const unplayableSources = useRef<Set<string>>(new Set());
  /**
   * Stable handles to the play and download actions.
   *
   * The player is handed these inside `handlePlaySource`, which is itself one
   * of them — a direct reference would be circular, and capturing the value
   * would freeze it at the first call.
   */
  const playSourceRef = useRef<(source: TorrentResult, options?: { autoAdvance?: boolean }) => void>(
    () => {}
  );
  const downloadSourceRef = useRef<(source: TorrentResult, episode: Episode | null) => void>(
    () => {}
  );

  // --- load detail ---------------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    (async () => {
      /**
       * The previous title's data is cleared; this one's is not blanked.
       *
       * `loadMedia` answers from cache on a revisit, so the fetch is usually
       * instant — but setting `detail` to null first still flashed the loading
       * state on the way through, which is the exact wait the cache exists to
       * remove.
       */
      setIsLoading(true);
      setLoadError(null);
      setRecovering(null);
      setDisabledProvider(null);
      setDetail(null);
      setFellBackTo(null);
      setSnapshot(null);
      setServedFromSnapshot(null);
      setDiscoveredVideos([]);
      setSearchingTrailers(false);

      if (!window.cloudstream) {
        setLoadError('Desktop bridge unavailable.');
        setIsLoading(false);
        return;
      }

      /**
       * The catalogue record already on disk, asked for now rather than after
       * the page draws.
       *
       * The extended-metadata effect below only starts once `detail` exists, so
       * a cached cast list, backdrop and trailers arrived a frame after the
       * page — and every section below the masthead rearranged itself the
       * moment it appeared. Asked in parallel with the page and applied in the
       * same render, a revisit draws once.
       */
      const earlyExtended = Promise.resolve(window.cloudstream.peekExtendedMetadata?.(mediaItem.url)).catch(
        () => null
      );
      const withEarlyExtended = async (url: string) => {
        const peeked = await earlyExtended;
        if (cancelled || !peeked?.metadata || url !== mediaItem.url) return;
        extendedForRef.current = url;
        detailUrlRef.current = url;
        setExtended(peeked.metadata);
        setMetadataPending(Boolean(peeked.stale));
      };

      /**
       * The stored copy, first and without waiting for anyone.
       *
       * Started before the provider is asked and awaited immediately, because
       * it is a disk read on the other side of the bridge and costs a
       * millisecond, while the scrape it precedes costs seconds. Drawing it now
       * turns a spinner into a page for every title the user has opened before
       * — and means that if every route below comes back empty, the answer is
       * already on screen rather than an apology.
       */
      const stored = (
        await window.cloudstream.getPageSnapshot?.({
          url: mediaItem.url,
          title: mediaItem.originalTitle || mediaItem.name,
          year: mediaItem.year,
        })
      )?.snapshot ?? null;
      if (cancelled) return;
      if (stored) {
        const fromSnapshot = detailFromSnapshot(stored, mediaItem.url);
        await withEarlyExtended(fromSnapshot.url);
        if (cancelled) return;
        setSnapshot(stored);
        setDetail(fromSnapshot);
        setServedFromSnapshot('loading');
        // The page is on screen; the load below is now a refresh, not a wait.
        setIsLoading(false);
        const seasons = groupBySeason(stored.episodes ?? []);
        const first = [...seasons.keys()].sort((a, b) => a - b)[0];
        if (chosenSeason !== null && seasons.has(chosenSeason)) setActiveSeason(chosenSeason);
        else if (first !== undefined) setActiveSeason(first);
      }

      /**
       * The winning row is not the only way in.
       *
       * A merged result carries `alternates` — the other providers and
       * catalogues that returned the same work — and the merge picked one to
       * show. When that one cannot open the title, the others are still there
       * and usually still work: a scraper whose page shape changed this morning
       * sits beside two that are fine. Giving up on the first failure threw all
       * of them away and reported "could not load details", which is why so
       * many titles looked dead when only their top route was.
       *
       * Tried in merge order, which puts the routes carrying the strongest
       * identity first.
       */
      const routes = [
        mediaItem.url,
        ...(mediaItem.alternates ?? []).map((a) => a.url),
        /*
         * And the routes the stored copy remembers.
         *
         * A merged row's alternates live only for as long as that row is on
         * screen. A saved page opened three weeks later has one address — the
         * one that has since stopped working — and the two providers that also
         * carried the title are known to the snapshot and to nothing else.
         */
        ...(stored?.routes ?? []),
      ].filter((route, index, all) => route && all.indexOf(route) === index);
      const reasons: string[] = [];

      /** Routes found by the automatic search below, with the provider that offered each. */
      const recoveredNames = new Map<string, string>();
      let searchedElsewhere = false;

      for (let index = 0; index < routes.length; index++) {
        const route = routes[index];
        const response = await window.cloudstream.loadMedia(route);
        if (cancelled) return;

        if (response.ok && response.detail) {
          const data = mergeDetail(response.detail as DetailData, stored);
          // Only the first draw needs it; a live answer replacing the saved
          // copy is a refinement, and the effect below refreshes the record.
          if (!stored) await withEarlyExtended(data.url);
          if (cancelled) return;
          setDetail(data);
          if (recoveredNames.has(route)) {
            void window.cloudstream?.recordDiagnostic?.({
              level: 'warn',
              stage: 'detail',
              source: mediaItem.apiName,
              title: data.name,
              url: mediaItem.url,
              message: `Opened from ${recoveredNames.get(route)} after the original source failed`,
              detail: reasons.join(' · ').slice(0, 1000),
            });
          }
          setServedFromSnapshot(null);
          setDisabledProvider(null);
          window.cloudstream?.recordTitleOutcome?.(mediaItem.url, 'played');

          /*
           * The page opened — which is what "visited" means on a card.
           *
           * Recorded here rather than when the view mounts, deliberately: a
           * mount happens for a row whose every route then fails, and marking
           * that as visited would dim a card the viewer never got to see
           * anything on. Keyed on the title and year, so the same film dims
           * wherever it appears rather than only on the row that was clicked.
           */
          void window.cloudstream?.recordTitleVisit?.(data.name, data.year);

          // Record detail opened event in history (Unchecked until user plays/downloads)
          window.cloudstream?.recordHistoryEvent?.({
            title: data.name,
            year: data.year,
            type: data.type,
            posterUrl: data.posterUrl,
            mediaUrl: route,
            action: 'detail_opened',
            status: 'Unchecked',
            metadata: { imdbId: data.imdbId, provider: mediaItem.apiName },
          });

          /*
           * Only worth saying when it is not the route the row advertised.
           *
           * Named from the alternate that supplied it where one did; a route
           * recovered from the stored copy has no name attached, and inventing
           * one from a positional lookup into a list it did not come from would
           * attribute the page to the wrong provider.
           */
          setFellBackTo(
            index === 0
              ? null
              : ((mediaItem.alternates ?? []).find((alternate) => alternate.url === route)
                  ?.apiName ?? recoveredNames.get(route) ?? 'another source')
          );
          /**
           * How the viewer got here, recorded alongside what they got.
           *
           * The main process captures the page itself; this is the half only
           * this side knows — the query that surfaced the row, and the other
           * providers the merge said also carried it. Both are what make a
           * saved page recoverable a year later: the routes are tried before
           * anything is declared missing, and the query is what "find it again"
           * runs. Marked unverified on the far side, because it is annotation
           * rather than evidence that the page still loads.
           */
          void window.cloudstream?.rememberPage?.({
            url: route,
            title: data.name,
            originalTitle: mediaItem.originalTitle,
            year: data.year,
            routes: routes.filter((candidate) => candidate !== route),
            origin: { searchQuery, provider: mediaItem.apiName },
          });

          const seasons = groupBySeason(data.episodes ?? []);
          const first = [...seasons.keys()].sort((a, b) => a - b)[0];
          if (chosenSeason !== null && seasons.has(chosenSeason)) setActiveSeason(chosenSeason);
          else if (first !== undefined) setActiveSeason(first);
          setIsLoading(false);
          return;
        }

        if (response.error) reasons.push(response.error);

        /*
         * Every known route failed: find the title elsewhere before giving up.
         *
         * A catalogue poster whose provider is down, a saved row holding a dead
         * address, a site that changed shape this morning — in each case the
         * same title is usually one search away on another provider. Asking the
         * viewer to press "Search again" and pick the right row is exactly the
         * friction a streaming app must not have, so the search runs here, once,
         * and only rows that are the same work (title, and year where both know
         * it) are tried. Anything looser would open a different film.
         */
        if (index === routes.length - 1 && !searchedElsewhere) {
          searchedElsewhere = true;
          const wanted = extractMediaTitle(mediaItem) || mediaItem.originalTitle || mediaItem.name;
          if (wanted && window.cloudstream.searchAll) {
            setRecovering(wanted);
            const reply = await Promise.race([
              window.cloudstream.searchAll(wanted).catch(() => null),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), RECOVERY_SEARCH_MS)),
            ]);
            if (cancelled) return;
            setRecovering(null);
            for (const match of sameWorkMatches(reply?.results ?? [], wanted, mediaItem.year, mediaItem.type)) {
              if (routes.includes(match.url)) continue;
              routes.push(match.url);
              recoveredNames.set(match.url, match.apiName);
            }
          }
        }
      }

      // Every route failed. Report what each one said rather than a summary:
      // "Voe returned no links" and "the catalogue is unreachable" call for
      // completely different responses from the user.
      const combined =
        reasons.length > 0 ? [...new Set(reasons)].join(' · ') : 'No source could open this title.';

      // Logged with the exact on-screen text, so "Copy error" finds it without a paste.
      void window.cloudstream?.recordDiagnostic?.({
        level: 'error',
        stage: 'detail',
        source: mediaItem.apiName,
        title: mediaItem.originalTitle || mediaItem.name,
        url: mediaItem.url,
        message: combined,
        detail: `routes tried: ${routes.length}; searched elsewhere: ${searchedElsewhere ? 'yes' : 'no'}`,
      });

      /**
       * Nothing answered — so the stored copy stands, and says so.
       *
       * This is the whole point of holding one. The failure screen below is
       * correct for a title that has never opened here; for one the user saved,
       * added to their library, or watched half of, it throws away everything
       * the app knows and offers to search for a title it is already displaying
       * in three other places. The page stays, the actions stay, and a banner
       * names the reason and its age — which is also what makes it obvious that
       * a re-resolve is worth trying rather than something being broken.
       *
       * `loadError` is deliberately left unset in this branch: it is what
       * selects the failure screen, and the reason travels in
       * `servedFromSnapshot` instead so it can be shown *with* the content.
       */
      if (stored) {
        setDetail(detailFromSnapshot(stored, mediaItem.url));
        setServedFromSnapshot(combined);
        setIsLoading(false);
        window.cloudstream?.recordTitleOutcome?.(
          mediaItem.url,
          'no-sources',
          combined.slice(0, 300)
        );
        return;
      }

      setLoadError(combined);

      /*
       * Whether this failure is one the recovery panel can act on.
       *
       * The previous test matched a single sentence — `extension provider "X"
       * is currently disabled` — and `explainMissingProvider` does not say
       * that. It says "switched off", "is no longer installed", "did not
       * load". So the branch that names the provider explicitly almost never
       * fired, and the broad `/disabled/` fallback beside it fired on messages
       * that have nothing to do with a provider at all.
       *
       * The vocabulary below is `explainMissingProvider`'s own, which is the
       * only thing that produces these. Getting this wrong is cheap in one
       * direction and not the other: too narrow and the panel does not appear
       * for a case it could fix, too broad and it offers to "fix" a dead host.
       * The panel itself plans first and says plainly when there is nothing to
       * do, so a false positive degrades to an explanation rather than to
       * another button that does nothing.
       */
      const recoverable =
        /switched off|currently disabled|no longer installed|did not load|not loaded|no longer registers|turned off in settings|reinstall it/i.test(
          combined
        );
      if (recoverable) {
        const named = combined.match(/extension provider "([^"]+)" is currently disabled/i);
        const fromAddress = mediaItem.url.match(/^cs3ext:\/\/([^/]+)/);
        const provider =
          named?.[1] ??
          (fromAddress?.[1] ? decodeURIComponent(fromAddress[1]) : undefined) ??
          (mediaItem.apiName &&
          mediaItem.apiName !== 'Cinemeta' &&
          mediaItem.apiName !== 'Indexer'
            ? mediaItem.apiName
            : undefined);
        if (provider) setDisabledProvider(provider);
      }

      /**
       * Remembered, and attributed.
       *
       * A message naming a Java or transport failure is our problem, not the
       * title's, and marking the row "unavailable" for it would blame the
       * content for our bug — which is precisely how one broken translation
       * pass came to look like a hundred broken providers.
       */
      const ours = /NoSuchMethodError|NoClassDefFoundError|IncompatibleClassChange|runtime|sidecar/i.test(
        combined
      );
      window.cloudstream?.recordTitleOutcome?.(
        mediaItem.url,
        ours ? 'app-error' : 'no-sources',
        combined.slice(0, 300)
      );
      setIsLoading(false);
    })();

    return () => {
      cancelled = true;
    };
    // `searchQuery` is read only to record provenance; a change to it must not
    // re-run the load, so it is deliberately not a dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mediaItem.url, mediaItem.alternates, reloadToken]);

  /**
   * A background refresh landing while this title is open.
   *
   * Matched on the URL that actually opened rather than the row's, because a
   * fallback route may have answered and that is the address the cache is
   * keyed by. Ignored when it is for something else the user is not looking at.
   */
  useEffect(() => {
    const dispose = window.cloudstream?.onDetailUpdate?.(({ url, detail: fresh }) => {
      // Merged rather than assigned, for the same reason the first load is: a
      // revalidation that came back thinner than what is on screen must not
      // strip the page while the viewer is reading it.
      setDetail((current) =>
        current && current.url === url ? mergeDetail(fresh as DetailData, snapshotRef.current) : current
      );
    });
    return () => dispose?.();
  }, []);

  /**
   * The stored copy, readable from a listener that is subscribed once.
   *
   * Keyed into a ref rather than the effect's dependency list because
   * resubscribing the detail-update listener on every snapshot change would
   * drop refreshes that land in the gap.
   */
  const snapshotRef = useRef<PageSnapshot | null>(null);
  snapshotRef.current = snapshot;

  /**
   * Promotional trailers provided directly by the extension or scraper.
   */
  const providerVideos = useMemo<TitleVideo[]>(() => {
    if (!detail?.trailers?.length) return [];
    const list: TitleVideo[] = [];
    for (const [idx, item] of detail.trailers.entries()) {
      const ytId = youTubeIdFrom(item.extractorUrl);
      if (ytId) {
        list.push({
          id: `youtube:${ytId}`,
          title: `${detail.name} Trailer ${idx > 0 ? idx + 1 : ''}`.trim(),
          url: item.extractorUrl,
          kind: TitleVideoKind.Trailer,
          label: idx === 0 ? 'Official Trailer' : `Trailer ${idx + 1}`,
          host: 'youtube',
          thumbnailUrl: youTubeThumbnail(ytId),
          official: true,
          sources: [MetadataSource.Provider],
        });
      } else if (item.extractorUrl) {
        list.push({
          id: `web:${item.extractorUrl}`,
          title: `${detail.name} Promo`,
          url: item.extractorUrl,
          kind: TitleVideoKind.Trailer,
          label: 'Trailer',
          host: 'web',
          official: true,
          sources: [MetadataSource.Provider],
        });
      }
    }
    return list;
  }, [detail?.trailers, detail?.name]);

  /**
   * Unified list of videos from all sources: catalogues (Cinemeta/AniList),
   * direct extension trailers, and on-demand YouTube searches.
   */
  const allVideos = useMemo<TitleVideo[]>(() => {
    return mergeVideos([extended?.videos, providerVideos, discoveredVideos]);
  }, [extended?.videos, providerVideos, discoveredVideos]);
  allVideosRef.current = allVideos;
  const providerVideosRef = useRef(providerVideos);
  providerVideosRef.current = providerVideos;
  const providerVideosKey = providerVideos.map((video) => video.id).join('|');
  /** The page `extended` belongs to, so a refinement of it is told apart from navigation. */
  const extendedForRef = useRef<string | null>(null);

  /**
   * Cast, crew, ratings and production notes, fetched after the page is drawn.
   *
   * Deliberately *not* part of the `loadMedia` effect above. That one is on the
   * path a Play press waits for; this asks four third-party catalogues, the
   * slowest of which is measured in seconds, and folding it in would make every
   * detail page as slow as Wikidata's worst day for information nobody is
   * blocked on.
   *
   * Keyed on `detail.url` rather than `mediaItem.url`: a fallback route may
   * have answered, and that is the address the enrichment cache is keyed by —
   * the same correction the refresh effect above makes, for the same reason.
   */
  useEffect(() => {
    const url = detail?.url;
    detailUrlRef.current = url ?? null;
    if (!url) {
      extendedForRef.current = null;
      setExtended(null);
      // Cleared here too, or navigating away from a title mid-lookup leaves a
      // spinner running against a request nobody is waiting on — which is the
      // one failure worse than showing no spinner at all.
      setMetadataPending(false);
      return;
    }

    let cancelled = false;

    /**
     * Cleared when the page is a different one — and only then.
     *
     * On navigation, or the previous title's cast rail stays on screen under
     * the new title's name for as long as the fetch takes — which is the kind
     * of wrongness a viewer reads as the app having mixed up two films. But
     * this effect also re-runs when the *same* page is refined: the live load
     * replacing the saved copy, a background refresh, an IMDb id arriving.
     * Clearing then blanked the backdrop, the cast, the genres and the other
     * descriptions and drew them again a moment later — the page flickering
     * every time the provider answered. A refinement asks again and lets the
     * answer replace what is shown; the record is never emptied in between.
     */
    const cleared = clearsExtended(extendedForRef.current, url);
    extendedForRef.current = url;
    if (cleared) {
      setExtended(null);
      /**
       * Set before the first request, not after the first reply.
       *
       * This is the half `ExtendedMetadata.partial` cannot cover. For a page
       * whose provider published no IMDb id the lookup begins by resolving one
       * from the title, and until that returns there is no record at all — so
       * a flag read off the record would leave the longest part of the wait
       * looking exactly like a title nothing has an entry for.
       */
      setMetadataPending(true);
    }

    void (async () => {
      const cached = await window.cloudstream?.peekExtendedMetadata?.(url);
      if (cancelled) return;
      // Drawn at once when it is already known, so revisiting a title has no
      // second paint at all.
      if (cached?.metadata) {
        setExtended(cached.metadata);
        // A fresh hit is the whole answer; only a stale one has a refresh
        // behind it worth announcing.
        if (!cached.stale) setMetadataPending(false);
      }

      const answer = await window.cloudstream?.getExtendedMetadata?.({
        url,
        ids: { imdb: detail?.imdbId },
        type: detail?.type,
        title: detail?.name,
        year: detail?.year,
        providerVideos: providerVideosRef.current.length > 0 ? providerVideosRef.current : undefined,
      });
      if (cancelled) return;
      // Cleared whatever came back, including nothing. The alternative is a
      // spinner that outlives its request, which is worse than no spinner —
      // the same rule `stillLoading` follows for the record's own flag.
      setMetadataPending(false);
      if (!answer?.metadata) return;
      setExtended(answer.metadata);
    })();

    return () => {
      cancelled = true;
    };
    // The trailer list by its contents: `providerVideos` is rebuilt as a new
    // array on every detail update, and keyed on the array this effect re-ran —
    // and re-asked four catalogues — each time a background refresh landed.
  }, [detail?.url, detail?.imdbId, detail?.type, detail?.name, detail?.year, providerVideosKey]);

  /**
   * Fuller records arriving as each catalogue answers.
   *
   * The URL guard is what stops a slow source landing on a title the viewer has
   * already navigated away from — the enrichment runs in the main process and
   * outlives this component's mount.
   */
  useEffect(() => {
    const dispose = window.cloudstream?.onExtendedMetadata?.((metadata) => {
      // A completed record ends the wait even if the awaited call above has not
      // returned yet — the push arrives first for a title that was already
      // being fetched for someone else.
      if (metadata.url === detailUrlRef.current && !metadata.partial) {
        setMetadataPending(false);
      }
      setExtended((current) => acceptExtendedPush(current, metadata, detailUrlRef.current));
    });
    return () => dispose?.();
  }, []);

  const seasons = useMemo(() => groupBySeason(detail?.episodes ?? []), [detail]);
  const seasonNumbers = useMemo(
    () => [...seasons.keys()].sort((a, b) => a - b),
    [seasons]
  );
  const isSeries = (detail?.episodes?.length ?? 0) > 0;

  useEffect(() => {
    if (!detail?.url) return;
    let active = true;
    void loadWatchState(detail.url, { title: detail.name, year: detail.year }).then((state) => {
      if (active) setWatchState(state);
    });
    return () => {
      active = false;
    };
  }, [detail?.url, detail?.name, detail?.year]);

  const heroPlayLabel = useMemo(() => {
    if (!detail) return undefined;
    return playLabel(
      pickResumePoint(detail.episodes ?? [], watchState, { isLive: detail.isLive }),
      watchState,
      { isSeries }
    );
  }, [detail, watchState, isSeries]);

  /** The provider's description first, then each catalogue's that says something else. */
  const heroPlotChoices = useMemo(
    () => plotChoices(detail?.plot || undefined, provenance.provider, extended?.plots),
    [detail?.plot, provenance.provider, extended?.plots]
  );

  /** The person behind a credit, looked up by id where the catalogue gave one. */
  const openPerson = useCallback(
    (person: CreditPerson) =>
      setFilmography({
        request: {
          kind: 'person',
          name: person.name,
          profileUrl: person.profileUrl,
          contextImdbId: detail?.imdbId || extended?.ids?.imdb,
        },
        hint: {
          imageUrl: person.imageUrl,
          subtitle: person.character ? `${person.character} in ${detail?.name ?? 'this title'}` : person.job,
        },
      }),
    [detail?.imdbId, detail?.name, extended?.ids?.imdb]
  );
  const openStudio = useCallback(
    (studio: { name: string; url?: string }) =>
      setFilmography({
        request: {
          kind: 'studio',
          name: studio.name,
          profileUrl: studio.url,
          contextImdbId: detail?.imdbId || extended?.ids?.imdb,
        },
      }),
    [detail?.imdbId, extended?.ids?.imdb]
  );

  // --- sources -------------------------------------------------------------

  /**
   * Ends the running discovery, if any.
   *
   * Closing the picker has to stop the search behind it, or a dozen scrapers
   * keep working for a list nobody is looking at — and the session would go on
   * pushing snapshots into a picker that has moved on to a different episode.
   */
  const stopDiscovery = useCallback(() => {
    const id = discoveryRef.current;
    if (!id) return;
    discoveryRef.current = null;
    void window.cloudstream?.stopPlayback(id, true);
  }, []);

  /**
   * Feeds the picker from the running session.
   *
   * Subscribed for the life of the page, and buffered by session id, because a
   * cache hit answers faster than React can render. `startSourceDiscovery`
   * returns after the session has already emitted its opening snapshot, its
   * cached results and its `searchDone` — all within a millisecond — so a
   * listener attached in an effect keyed on the resulting state misses the
   * entire life of the session and leaves the picker searching forever with
   * nothing in it. That is invisible while every search is slow, and it is the
   * *normal* case for "View sources", which exists to serve what is already
   * found.
   *
   * Snapshots are still matched by id: a session that has just been replaced —
   * the viewer switched episodes, or pressed refresh — can emit once more
   * before it notices, and those results belong to a different question.
   */
  const snapshotsById = useRef(new Map<string, PlaybackSnapshot>());
  const pendingEpisodeRef = useRef<Episode | null>(null);
  pendingEpisodeRef.current = pendingEpisode;

  /**
   * What the picker has already found, per target (PRD-051 §2–10). Reopening
   * the picker draws this at once and merges the new run into it, so a source
   * that answered a minute ago never blinks out while providers are asked
   * again. A refresh keeps it on screen only until its own run finishes —
   * refresh exists because the old answer may be wrong.
   */
  const retainedSources = useRef(new Map<string, PlaybackSnapshot['sources']>());
  const sourceTargetRef = useRef<{ key: string; refresh: boolean } | null>(null);

  const applySnapshot = useCallback((snapshot: PlaybackSnapshot) => {
    setDiscovery((current) =>
      current && current.id === snapshot.sessionId
        ? {
            ...current,
            searched: snapshot.searched,
            total: snapshot.totalIndexers,
            done: snapshot.searchDone,
            cancelled: snapshot.searchCancelled,
            // Only meaningful once the scoped search has finished and come up
            // short; offering it mid-search invites widening a run that was
            // about to answer.
            canWiden: snapshot.canWiden,
            widened: snapshot.widened,
            refreshingOrigin: snapshot.refreshingOrigin,
          }
        : current
    );

    const target = sourceTargetRef.current;
    let sources = snapshot.sources;
    if (target) {
      const previous = retainedSources.current.get(target.key) ?? [];
      if (previous.length > 0) {
        const identity = (s: (typeof sources)[number]) => s.infoHash || s.directUrl || s.title;
        const seen = new Set(sources.map(identity));
        sources = [...sources, ...previous.filter((s) => !seen.has(identity(s)))];
      }
      retainedSources.current.set(target.key, sources);
    }

    setPickerData({
      sources,
      // Neither is reported by the session: `filtered` and `indexerOutcomes`
      // are batch summaries produced after everything settles, and this list
      // is deliberately being shown before that point.
      filtered: [],
      indexerOutcomes: [],
      emptyReason: snapshot.searchDone ? snapshot.emptyReason : undefined,
      diagnosis: snapshot.searchDone ? snapshot.diagnosis : undefined,
      query: {
        title: snapshot.title,
        season: pendingEpisodeRef.current?.season,
        episode: pendingEpisodeRef.current?.episode,
      },
    });
  }, []);


  /**
   * Asks every provider and indexer, not just the ones this title came from.
   *
   * Driven through the *running* session rather than by starting a new one:
   * `refreshSources(widen)` replaces the retained query's scope, so the widened
   * answer is also what a later refresh from this picker asks for. Starting a
   * fresh discovery here would go back to `origin` on the next press and make
   * the button look like it had done nothing.
   */
  const widenSources = useCallback(() => {
    const id = discoveryRef.current;
    if (!id) return;
    setDiscovery((current) => (current ? { ...current, done: false, cancelled: false } : current));
    void window.cloudstream?.playbackRefreshSources?.(id, true);
  }, []);

  const refreshOriginSources = useCallback((origin: string) => {
    const id = discoveryRef.current;
    if (!id) return;
    const target = sourceTargetRef.current;
    if (target) {
      const prev = retainedSources.current.get(target.key) ?? [];
      const norm = origin.toLowerCase();
      retainedSources.current.set(
        target.key,
        prev.filter((s) => originOf(s).toLowerCase() !== norm)
      );
    }
    setDiscovery((current) => (current ? { ...current, refreshingOrigin: origin } : current));
    void window.cloudstream?.playbackRefreshSources?.(id, false, origin);
  }, []);

  const removeOriginSources = useCallback((origin: string) => {
    const id = discoveryRef.current;
    const target = sourceTargetRef.current;
    const norm = origin.toLowerCase();
    if (target) {
      const prev = retainedSources.current.get(target.key) ?? [];
      retainedSources.current.set(
        target.key,
        prev.filter((s) => originOf(s).toLowerCase() !== norm)
      );
    }
    setPickerData((current) =>
      current
        ? { ...current, sources: current.sources.filter((s) => originOf(s).toLowerCase() !== norm) }
        : current
    );
    if (id) void window.cloudstream?.playbackRefreshSources?.(id, false, origin, true);
  }, []);

  const openSources = useCallback(
    async (
      episode: Episode | null,
      /**
       * `cleared`: the cache for this target was just emptied, so nothing held
       * on this page — retained rows or the prefetch's — may be drawn either;
       * they are exactly what the viewer asked to be rid of.
       */
      options: { refresh?: boolean; quiet?: boolean; cleared?: boolean } = {}
    ) => {
      if (!window.cloudstream || !detail) return;

      stopDiscovery();
      if (!options.cleared) setPickerNotice(undefined);

      setPendingEpisode(episode);
      // `quiet` is the automatic retry below: it wants the search, not the
      // dialog. A picker that opens by itself when a page loads is the app
      // taking over the screen to do something nobody asked for.
      if (!options.quiet) setPickerOpen(true);
      setPickerError(undefined);
      const key = `${episode?.url ?? detail.url}|${episode?.season ?? ''}|${episode?.episode ?? ''}`;
      sourceTargetRef.current = { key, refresh: Boolean(options.refresh) };
      if (options.cleared) retainedSources.current.delete(key);
      const prefetchMatch =
        !options.cleared &&
        prefetch?.sources &&
        (episode?.url ?? detail.url) === prefetch.mediaUrl &&
        episode?.season === prefetch.season &&
        episode?.episode === prefetch.episode
          ? prefetch.sources
          : undefined;
      const retained = retainedSources.current.get(key) ?? prefetchMatch;
      if (retained?.length) {
        retainedSources.current.set(key, retained);
      }
      setPickerData(
        retained?.length
          ? {
              sources: retained,
              filtered: [],
              indexerOutcomes: [],
              query: { title: detail.name, season: episode?.season, episode: episode?.episode },
            }
          : null
      );
      setDiscovery(
        retained?.length && !options.refresh
          ? {
              id: 'retained',
              searched: 1,
              total: 1,
              done: prefetch?.status === 'ready',
              cancelled: false,
              canWiden: false,
              widened: false,
            }
          : null
      );

      const response = await window.cloudstream.startSourceDiscovery(
        {
          mediaUrl: episode?.url ?? detail.url,
          season: episode?.season,
          episode: episode?.episode,
        },
        detail.name,
        episode?.name,
        // A refresh is the viewer saying the cached answer is wrong; serving it
        // back is what makes the button look broken.
        { bypassCache: options.refresh }
      );

      if (!response.ok || !response.snapshot) {
        setPickerError(response.error ?? 'Could not start a source search.');
        return;
      }

      const sessionId = response.snapshot.sessionId;
      discoveryRef.current = sessionId;
      setDiscovery({
        id: sessionId,
        searched: response.snapshot.searched,
        total: response.snapshot.totalIndexers,
        done: response.snapshot.searchDone,
        cancelled: response.snapshot.searchCancelled,
        canWiden: response.snapshot.canWiden,
        widened: response.snapshot.widened,
      });

      if (response.snapshot.sources?.length) {
        applySnapshot(response.snapshot);
      }

      // Anything this session emitted while the invoke was in flight. For a
      // cache hit that is the whole answer, already complete.
      const buffered = snapshotsById.current.get(sessionId);
      if (buffered) applySnapshot(buffered);
    },
    [applySnapshot, detail, prefetch, stopDiscovery]
  );

  /**
   * Media Details → Sources → Clear cached.
   *
   * Clears only this title's (or this episode's) cache entries in the main
   * process, drops every copy this page holds, then asks afresh — so what
   * appears next was resolved now, never served from what was just cleared.
   */
  const clearCachedSources = useCallback(async () => {
    if (!window.cloudstream?.clearCachedSourcesFor || !detail) return;
    const episode = pendingEpisode;
    const request = {
      mediaUrl: episode?.url ?? detail.url,
      season: episode?.season,
      episode: episode?.episode,
    };
    stopDiscovery();
    setPickerData(null);
    setDiscovery(null);
    setPrefetch((current) =>
      current &&
      current.mediaUrl === request.mediaUrl &&
      current.season === request.season &&
      current.episode === request.episode
        ? null
        : current
    );
    const result = await window.cloudstream.clearCachedSourcesFor(request);
    if (!result.ok) {
      setPickerNotice(`Could not clear the cached sources: ${result.error ?? 'unknown error'}`);
      return;
    }
    setPickerNotice(
      result.removed > 0
        ? `Cleared ${result.removed} cached source${result.removed === 1 ? '' : 's'}. Looking for fresh ones…`
        : 'Nothing was cached for this. Looking for fresh sources…'
    );
    await openSources(episode, { refresh: true, cleared: true });
  }, [detail, openSources, pendingEpisode, stopDiscovery]);

  useEffect(() => {
    const buffered = snapshotsById.current;
    const dispose = window.cloudstream?.onPlaybackUpdate((snapshot) => {
      /*
       * Kept even when it is not ours yet. The id of the session we started is
       * only known once the invoke resolves, and by then its snapshots have
       * been and gone; one entry per session is enough, because each supersedes
       * the last.
       */
      buffered.set(snapshot.sessionId, snapshot);
      if (buffered.size > 8) buffered.delete(buffered.keys().next().value as string);
      if (snapshot.sessionId === discoveryRef.current) applySnapshot(snapshot);
    });
    return () => {
      dispose?.();
      buffered.clear();
    };
  }, [applySnapshot]);

  // A picker left open when the view goes away would leave its session running.
  useEffect(() => stopDiscovery, [stopDiscovery]);


  /**
   * Saved state and origin, resolved once per item.
   *
   * `apiName` is the provider that served this result and the only ancestry the
   * item itself carries; the extension and repository behind it live in the
   * main process, which is the only side holding that mapping.
   */
  useEffect(() => {
    let cancelled = false;
    const url = mediaItem.url;
    if (!url) return;

    void (async () => {
      // A screen name ("Library", "Continue watching") is not a provider; the
      // address or the saved page says which one it really was.
      const bookmark = await window.cloudstream?.getBookmark?.(url);
      const named =
        originNameFor(mediaItem.apiName, url) ?? bookmark?.bookmark?.origin.provider ?? undefined;
      const origin = named ? await window.cloudstream?.getProviderProvenance?.(named) : undefined;
      if (cancelled) return;

      setSaved(Boolean(bookmark?.bookmark));
      setProvenance({
        provider: origin?.provenance?.provider ?? named,
        extensionName: origin?.provenance?.extensionName ?? bookmark?.bookmark?.origin.extensionName,
        repositoryName: origin?.provenance?.repositoryName ?? bookmark?.bookmark?.origin.repositoryName,
        repositoryId: origin?.provenance?.repositoryId,
        // A catalogue result has no extension behind it; naming the catalogue
        // is what stops the origin line reading as "unknown" for half the app.
        metadataSource: origin?.provenance?.extensionName ? undefined : named,
        searchQuery: searchQuery ?? bookmark?.bookmark?.origin.searchQuery,
      });

      // Reopening from the saved list is what makes "most used" meaningful.
      if (bookmark?.bookmark) void window.cloudstream?.markBookmarkOpened?.(url);
    })();

    return () => {
      cancelled = true;
    };
  }, [mediaItem.url, mediaItem.apiName, searchQuery]);

  /**
   * Saves or unsaves this page.
   *
   * Everything needed to reopen it goes in — the exact address, the provider,
   * the extension, the repository and the query that found it — plus a display
   * copy of the metadata so the saved list can be drawn without asking thirty
   * providers. Resolved links deliberately do not: they expire, and a saved
   * page that opens and cannot play is worse than one that re-resolves.
   */
  const toggleSaved = useCallback(async () => {
    if (!detail) return;
    const response = await window.cloudstream?.toggleBookmark?.({
      mediaUrl: mediaItem.url,
      title: detail.name,
      year: detail.year,
      type: detail.type,
      posterUrl: detail.posterUrl,
      plot: detail.plot,
      genres: detail.tags,
      rating: detail.rating,
      duration: detail.duration,
      origin: {
        provider: provenance.provider,
        extensionName: provenance.extensionName,
        repositoryName: provenance.repositoryName,
        metadataSource: provenance.metadataSource,
        searchQuery,
        imdbId: detail.imdbId,
      },
    });
    if (!response?.ok) return;
    setSaved(response.saved);
    flash(
      response.saved
        ? 'Saved. You can reopen this page from your library without searching again.'
        : 'Removed from your saved pages.'
    );
  }, [detail, mediaItem.url, provenance, searchQuery, flash]);

  /**
   * What pressing Play on this page would ask for.
   *
   * Must match `playEpisodeDirectly` exactly — the same media URL, season and
   * episode — because the whole benefit comes from the cache being keyed on
   * that tuple. Prefetching the show's own URL while Play asks for episode 1
   * would warm an entry nothing ever reads and cost a scrape for nothing.
   */
  const playTarget = useMemo(() => {
    if (!detail) return null;
    if (!isSeries) return { mediaUrl: detail.url };
    const episode = selectedEpisode ?? (seasons.get(activeSeason) ?? [])[0];
    if (!episode) return { mediaUrl: detail.url };
    return { mediaUrl: episode.url, season: episode.season, episode: episode.episode };
  }, [detail, isSeries, selectedEpisode, seasons, activeSeason]);

  /**
   * Looks for sources while the viewer is still reading the page.
   *
   * The window between a detail page opening and Play being pressed is several
   * seconds of doing nothing, and discovery is the slowest thing in the app —
   * so it runs there instead. The main process holds the policy: it waits to
   * see whether the page is actually being read, skips entirely when the cache
   * can already answer, and runs one at a time. Nothing here waits on it.
   *
   * Cancelled on unmount, which is safe: the abort only reaches the underlying
   * run if nobody else has joined it, so leaving the page after pressing Play
   * cannot cancel the discovery the player is now waiting on.
   */
  /*
   * Depended on as primitives, not as the object.
   *
   * `playTarget` is rebuilt whenever any of its inputs change identity —
   * `setSelectedEpisode` on the episode already showing produces an equal but
   * new object — and an effect keyed on the object would then cancel and
   * re-schedule the prefetch for a target that had not actually changed.
   */
  const playMediaUrl = playTarget?.mediaUrl;
  const playSeason = playTarget?.season;
  const playEpisode = playTarget?.episode;

  useEffect(() => {
    if (!playMediaUrl) return;
    void window.cloudstream?.prefetchSources?.({
      mediaUrl: playMediaUrl,
      season: playSeason,
      episode: playEpisode,
    });
    return () => {
      void window.cloudstream?.cancelSourcePrefetch?.();
    };
  }, [playMediaUrl, playSeason, playEpisode]);

  useEffect(() => {
    setPrefetch(null);
    const dispose = window.cloudstream?.onSourcePrefetch?.((state) => {
      // Snapshots for a target this page is no longer showing would make the
      // badge describe something else — a different episode, or the title the
      // viewer just navigated away from.
      if (!playMediaUrl || state.mediaUrl !== playMediaUrl) return;
      if (state.season !== playSeason || state.episode !== playEpisode) return;
      setPrefetch(state);

      if (state.sources && state.sources.length > 0) {
        const key = `${state.mediaUrl}|${state.season ?? ''}|${state.episode ?? ''}`;
        const existing = retainedSources.current.get(key) ?? [];
        const identity = (s: TorrentResult) => s.infoHash || s.directUrl || s.title;
        const seen = new Set(state.sources.map(identity));
        const merged = existing.length > 0
          ? [...state.sources, ...existing.filter((s) => !seen.has(identity(s)))]
          : state.sources;
        retainedSources.current.set(key, merged);
        if (sourceTargetRef.current?.key === key) {
          setPickerData((current) => ({
            sources: merged,
            filtered: current?.filtered ?? [],
            indexerOutcomes: current?.indexerOutcomes ?? [],
            query: current?.query ?? {
              title: detail?.name ?? '',
              season: state.season,
              episode: state.episode,
            },
          }));
        }
      }
    });
    return () => dispose?.();
  }, [detail?.name, playMediaUrl, playSeason, playEpisode]);

  /** Queues one release for download, from either the picker or the player. */
  const downloadSource = useCallback(
    (source: TorrentResult, episode: Episode | null) => {
      if (!detail) return;

      const task = buildDownloadTask(source, {
        title: detail.name,
        parentTitle: detail.name,
        episodeTitle: episode
          ? (episode.name ? episode.name : `Episode ${episode.episode ?? ''}`)
          : undefined,
        mediaUrl: episode?.url || detail.url,
        parentMediaUrl: detail.url,
        providerName:
          mediaItem.apiName || (detail as any).apiName || source.providerName || source.indexerName,
        posterUrl: episode?.posterUrl || detail.posterUrl,
        season: episode?.season,
        episode: episode?.episode,
        mediaType: detail.type,
        year: detail.year,
        originalTitle: mediaItem.originalTitle || (detail as any).originalTitle,
        // A source with no address at all is not downloadable; `infoHash` was
        // used here and is not a URL, so it produced a task that could only
        // fail once it reached an engine.
        fallbackUrl: undefined,
      });
      if (!task) {
        flash('That source carries no address to download from.');
        return;
      }

      /**
       * The answer says what the press did. Every one of these was previously
       * `Added to downloads`, including the presses that added nothing because
       * a different release of the same film was already in the list.
       */
      void onEnqueueDownload(task).then((result) => {
        flash(result?.message ?? `Added “${detail.name}” to downloads.`);
      });
    },
    [detail, onEnqueueDownload, flash]
  );

  /** Series context handed to the player, so it can browse without coming back. */
  const seriesContextFor = useCallback(
    (
      episode: Episode | null,
      watchState: Record<string, EpisodeWatchState>
    ): SeriesContext | undefined => {
      if (!detail || !isSeries) return undefined;
      return {
        title: detail.name,
        posterUrl: detail.posterUrl,
        plot: detail.plot,
        year: detail.year,
        rating: detail.rating,
        tags: detail.tags,
        duration: detail.duration,
        episodes: detail.episodes ?? [],
        currentEpisodeUrl: episode?.url,
        pageUrl: detail.url,
        watchState,
      };
    },
    [detail, isSeries]
  );

  /** Records which release was played, so a later session can prefer it again. */
  const rememberChoice = useCallback(
    async (source: TorrentResult, episode: Episode | null) => {
      if (!window.cloudstream || !detail) return;
      const entry = await window.cloudstream.getLibraryEntryForUrl(detail.url);
      if (!entry) return;

      await window.cloudstream.rememberSource({
        key: entry.key,
        season: episode?.season,
        episode: episode?.episode,
        infoHash: source.infoHash,
        sourceTitle: source.title,
        indexerName: source.indexerName,
        resolution: source.parsed.resolution,
        magnet: source.magnet,
      });
    },
    [detail]
  );

  /**
   * Plays an episode straight from the player, picking a source automatically.
   *
   * Pressing "next episode" should behave like pressing next episode, not like
   * being returned to a source list. `autoPlay` searches, ranks, and then walks
   * the ranked list until one source actually delivers bytes — the top-ranked
   * release is frequently a stale index entry with no live swarm, and stopping
   * at it is what made "next episode" feel unreliable.
   *
   * It throws rather than silently opening the picker: the caller is the player,
   * which is better placed to decide what to show over a running video.
   */
  const playEpisodeDirectly = useCallback(
    async (requested: Episode | null) => {
      if (!window.cloudstream || !detail) return;

      if (requested) setSelectedEpisode(requested);

      // Fire-and-forget: recording the title in the library must not stand
      // between the click and the player appearing.
      window.cloudstream.upsertLibraryEntry({
        title: detail.name,
        year: detail.year,
        type: detail.type,
        posterUrl: detail.posterUrl,
        mediaUrl: detail.url,
        // An episode is searched by its own address; linking it lets the
        // library keep what that search finds.
        sourceQuery: requested
          ? { mediaUrl: requested.url, season: requested.season, episode: requested.episode }
          : undefined,
      });

      // One local datastore read, needed before the player mounts so the
      // episode list and resume point are right from the first frame.
      const watchState = await loadWatchState(detail.url, { title: detail.name, year: detail.year });

      /**
       * A null episode on a series means "Play", not "play the series URL".
       *
       * The hero button used to hand over the first episode of the *displayed*
       * season, so pressing Play on a show someone was midway through restarted
       * it — and switching the season tab changed what Play meant, which is not
       * something anyone would predict from a button labelled Play. Callers with
       * a specific episode (the episode list, next-episode) still get exactly
       * what they asked for; only the unqualified press is resolved from
       * history. See `pickResumePoint`.
       */
      const episode =
        requested ??
        pickResumePoint(detail.episodes ?? [], watchState, { isLive: detail.isLive }).episode;
      if (!requested && episode) setSelectedEpisode(episode);

      onStartSession({
        request: {
          mediaUrl: episode?.url ?? detail.url,
          season: episode?.season,
          episode: episode?.episode,
        },
        title: detail.name,
        originalTitle: mediaItem.originalTitle || (detail as any)?.originalTitle,
        providerProvenance: {
          provider: provenance.provider,
          repositoryName: provenance.repositoryName,
          extensionName: provenance.extensionName,
        },
        episodeTitle: episode?.name,
        series: seriesContextFor(episode, watchState),
        onRequestEpisode: (next) => playEpisodeDirectlyRef.current(next),
        onStarted: (source) => rememberChoice(source, episode),
        onDownloadSource: (source) => downloadSource(source, episode),
        subtitleContext: {
          imdbId: detail.imdbId,
          season: episode?.season,
          episode: episode?.episode,
        },
        progress: {
          /**
           * The **page**, not the episode's playback handle.
           *
           * These two are different addresses and only one of them can be
           * reopened. `episode.url` carries the opaque blob `loadLinks` wants —
           * for a large part of the corpus that is JSON, e.g. VegaMovies'
           * `[{"source":"https://vcloud.fit/…"}]`. Storing it here put it into
           * the library, Continue Watching and any page saved from one of those
           * rows; clicking the row later called `load()` on it, which fetches
           * what it is given, and the detail page came up empty. The user-facing
           * shape was "a title I saved and watched now opens blank", which reads
           * as data rot rather than as the wrong address having been written.
           *
           * Nothing is lost by using the page: watch progress is keyed on
           * title + year + season + episode (`libraryStore.recordProgress`), and
           * the season and episode travel in their own fields right below. The
           * handle that actually plays is still `request.mediaUrl` above.
           */
          mediaUrl: detail.url,
          year: detail.year,
          posterUrl: detail.posterUrl,
          season: episode?.season,
          episode: episode?.episode,
          resumeAt: resumeSeconds(watchState, episode, { isLive: detail.isLive }),
          expectedDurationSeconds: expectedRuntimeSeconds(detail, extended, episode, watchState),
        },
      });
    },
    [detail, extended, onStartSession, rememberChoice, seriesContextFor, downloadSource]
  );

  // The handler is embedded in the request it produces, so it needs a stable
  // reference to itself; a ref keeps that from becoming a circular dependency.
  const playEpisodeDirectlyRef = useRef(playEpisodeDirectly);
  useEffect(() => {
    playEpisodeDirectlyRef.current = playEpisodeDirectly;
  }, [playEpisodeDirectly]);

  /**
   * One-click play from the detail page.
   *
   * The session opens the player immediately and resolves a source into it, so
   * there is nothing to wait for here and no failure to catch: a search that
   * finds nothing surfaces inside the player, next to the source list and the
   * retry, rather than as a toast on a page the viewer has already left.
   */
  const playNow = playEpisodeDirectly;

  /**
   * A title that failed last time gets one fresh look, quietly (PRD-46 §9).
   *
   * The badge on the card says "no playable source found", and the worst thing
   * the app can do next is open the page and repeat last week's verdict from a
   * cache. Discovery does not cache an *empty* answer, so the common case
   * already re-asks — what this covers is the entry full of expired links,
   * which would otherwise be served, fail one at a time, and look like the
   * badge being right.
   *
   * Once per page, and never for a title that worked: re-running a full fan-out
   * across third-party sites every time somebody opens something they like is
   * the version of this that gets an IP blocked.
   */
  const retriedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!detail?.url) return;
    if (retriedFor.current === detail.url) return;
    if (!shouldRetryOnOpen(interactionFor(mediaItem))) return;
    retriedFor.current = detail.url;
    void openSources(null, { refresh: true, quiet: true });
  }, [detail?.url, interactionFor, mediaItem, openSources]);


  /**
   * Which trailer the popup is showing, or null for closed.
   *
   * Pressing a trailer does **not** go through `onPlay`. It used to, and the
   * result was a two-minute teaser taking over the app exactly as a film does —
   * see `TrailerPopup` for why that was correct and still wrong. Resolution,
   * classification and the queue all live in the popup, which is also what lets
   * one trailer roll into the next without the detail page holding any of it.
   */
  const [trailerId, setTrailerId] = useState<string | null>(null);

  /**
   * Primary action to watch a trailer from the hero banner or on demand.
   * Plays existing trailer if present, or dynamically discovers public trailers
   * via YouTube search fallback for titles without catalogue trailer IDs.
   */
  const handleWatchTrailer = useCallback(async () => {
    const firstTrailer =
      allVideos.find((v) => v.kind === TitleVideoKind.Trailer) || allVideos[0];
    if (firstTrailer) {
      openTrailer(firstTrailer.id);
      return;
    }

    if (window.cloudstream?.findTrailers && detail?.name) {
      setSearchingTrailers(true);
      try {
        const response = await window.cloudstream.findTrailers(detail.name, detail.year);
        if (response?.ok && response.videos?.length) {
          setDiscoveredVideos((prev) => mergeVideos([prev, response.videos]));
          openTrailer(response.videos[0].id, mergeVideos([allVideos, response.videos]));
        } else {
          flash('No trailers found for this title.');
        }
      } catch {
        flash('Could not find trailers.');
      } finally {
        setSearchingTrailers(false);
      }
    } else {
      flash('No trailers available.');
    }
  }, [allVideos, detail?.name, detail?.year, flash, openTrailer]);

  /**
   * On-demand search to expand the trailer gallery with more public YouTube trailers.
   */
  const handleFindMoreTrailers = useCallback(async () => {
    if (!window.cloudstream?.findTrailers || !detail?.name) return;
    setSearchingTrailers(true);
    try {
      const response = await window.cloudstream.findTrailers(detail.name, detail.year);
      if (response?.ok && response.videos?.length) {
        setDiscoveredVideos((prev) => mergeVideos([prev, response.videos]));
      } else {
        flash('No additional trailers found.');
      }
    } catch {
      flash('Could not search for trailers.');
    } finally {
      setSearchingTrailers(false);
    }
  }, [detail?.name, detail?.year, flash]);

  const handlePlaySource = useCallback(
    async (source: TorrentResult, options?: { autoAdvance?: boolean }) => {
      if (!window.cloudstream || !detail) return;

      const others = pickerData?.sources ?? [];
      let activeSource = source;
      let response: Awaited<ReturnType<typeof window.cloudstream.startStream>> | undefined;

      setStartingStream(true);
      while (true) {
        response = await window.cloudstream.startStream(
          activeSource,
          pendingEpisode?.season,
          pendingEpisode?.episode
        );
        if (response.ok && response.handle) break;

        if (options?.autoAdvance) {
          unplayableSources.current.add(activeSource.infoHash);
          const next = nextCandidateSources(others, unplayableSources.current, activeSource.infoHash)[0];
          if (next) {
            activeSource = next;
            continue;
          }
        }
        break;
      }
      setStartingStream(false);

      if (!response?.ok || !response.handle) {
        if (!options?.autoAdvance) {
          // The user picked this source deliberately, so it is not silently
          // swapped for another — but the picker is still open behind this
          // message, with the next-best entries one click away.
          setPickerError(
            `${response?.error ?? 'Could not start the stream.'} Try another source from the list.`
          );
        }
        return;
      }

      setPickerOpen(false);
      window.cloudstream.upsertLibraryEntry({
        title: detail.name,
        year: detail.year,
        type: detail.type,
        posterUrl: detail.posterUrl,
        mediaUrl: detail.url,
        sourceQuery: pendingEpisode
          ? {
              mediaUrl: pendingEpisode.url,
              season: pendingEpisode.season,
              episode: pendingEpisode.episode,
            }
          : undefined,
      });
      rememberChoice(activeSource, pendingEpisode);

      const watchState = await loadWatchState(detail.url, { title: detail.name, year: detail.year });

      onPlay({
        streamUrl: response.handle.streamUrl,
        mimeType: response.handle.mimeType,
        title: detail.name,
        episodeTitle: pendingEpisode?.name,
        infoHash: response.handle.infoHash,
        subtitles: response.handle.subtitleUrls,
        series: seriesContextFor(pendingEpisode, watchState),
        onRequestEpisode: (episode) => playEpisodeDirectlyRef.current(episode),
        sources: {
          list: others,
          activeInfoHash: response.handle.infoHash,
          onSelect: (next) => void playSourceRef.current(next),
          onDownload: (next) => downloadSourceRef.current(next, pendingEpisode),
          onUnplayable: () => {
            unplayableSources.current.add(activeSource.infoHash);
            const next = nextCandidateSources(others, unplayableSources.current, activeSource.infoHash)[0];
            if (next) void playSourceRef.current(next, { autoAdvance: true });
          },
        },
        progress: {
          // The page, not `pendingEpisode.url` — see the note on the same field
          // in `playEpisodeDirectly`. An episode URL is the blob `loadLinks`
          // consumes, and a library row addressed by one reopens blank.
          mediaUrl: detail.url,
          year: detail.year,
          posterUrl: detail.posterUrl,
          season: pendingEpisode?.season,
          episode: pendingEpisode?.episode,
          resumeAt: resumeSeconds(watchState, pendingEpisode, { isLive: detail.isLive }),
        },
      });
    },
    [detail, pendingEpisode, onPlay, rememberChoice, seriesContextFor, pickerData]
  );

  // Assigned after definition: `handlePlaySource` hands these to the player and
  // is itself one of them.
  useEffect(() => {
    playSourceRef.current = (source: TorrentResult, options?: { autoAdvance?: boolean }) =>
      void handlePlaySource(source, options);
  }, [handlePlaySource]);

  useEffect(() => {
    downloadSourceRef.current = downloadSource;
  }, [downloadSource]);

  const handleDownloadSource = useCallback(
    (source: TorrentResult) => {
      downloadSource(source, pendingEpisode);
      setPickerOpen(false);
    },
    [downloadSource, pendingEpisode]
  );

  // --- render --------------------------------------------------------------

  if (isAdult && !adult.allowed) {
    return (
      <div className="detail-view detail-view--state">
        <AlertTriangle size={32} />
        <p>Adult content is currently disabled for this session.</p>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.85rem', maxWidth: '480px' }}>
          Sensitive titles, posters, and metadata are hidden while adult content is turned off or awaiting confirmation. You can enable adult content in Settings or Extensions.
        </p>
        <div className="detail-view__actions">
          <button className="btn" onClick={onBack}>
            <ArrowLeft size={16} /> Back
          </button>
          <button
            className="btn btn-primary"
            onClick={async () => {
              await revealAdultForSession(true, { blurred: false });
            }}
          >
            Enable for Session
          </button>
        </div>
      </div>
    );
  }

  if (isLoading) {
    // The page's own frame with what the card already knew, not a spinner in
    // its place: the answer lands where it will stay instead of replacing it.
    return (
      <div className="detail-view">
        <div className="detail-view__topbar">
          <button className="detail-view__back" onClick={onBack} title="Back (Alt+←)">
            <ArrowLeft size={16} /> Back
          </button>
        </div>
        <DetailHeroSkeleton
          title={mediaItem.name}
          posterUrl={mediaItem.posterUrl}
          year={mediaItem.year}
          type={mediaItem.type}
          sensitive={isAdult}
          itemKey={mediaItem.url}
          status={
            recovering ? `That source isn't answering — finding “${recovering}” on another one…` : undefined
          }
        />
      </div>
    );
  }

  if (loadError || !detail) {
    if (disabledProvider) {
      return (
        <div className="detail-view detail-view--state">
          <ProviderRecoveryPanel
            provider={disabledProvider}
            title={mediaItem.originalTitle || mediaItem.name}
            reason={loadError}
            onBack={onBack}
            onSearch={onSearch}
            onRecovered={() => {
              setIsLoading(true);
              setLoadError(null);
              setDisabledProvider(null);
              setReloadToken((t) => t + 1);
            }}
          />
        </div>
      );
    }

    const displayTitle = extractMediaTitle(mediaItem);
    const isPlaybackHandle = Boolean(
      loadError && /playback handle|not a page it can open/i.test(loadError)
    );

    // Every route's own reason, not a summary of them.
    const reason = [
      loadError ?? 'No details available.',
      isPlaybackHandle
        ? "This link can't be opened as a page any more, and no other source answered with the same title. A search may find it under a slightly different name."
        : '',
      (mediaItem.alternates?.length ?? 0) > 0
        ? `Tried ${(mediaItem.alternates?.length ?? 0) + 1} sources for “${displayTitle || mediaItem.name}”.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');

    /**
     * The page keeps what the search card showed.
     *
     * The provider answered the search with this title, so its name, poster,
     * year and genres are known even when its page then fails (a reset
     * connection, a page the site has since removed). Replacing all of that with
     * a bare error lost the poster the viewer had just clicked.
     */
    return (
      <div className="detail-view">
        <div className="detail-view__topbar">
          <button className="detail-view__back" onClick={onBack} title="Back (Alt+←)">
            <ArrowLeft size={16} /> Back
          </button>
        </div>
        <DetailHeroSkeleton
          title={displayTitle || mediaItem.name}
          posterUrl={mediaItem.posterUrl}
          year={mediaItem.year}
          type={mediaItem.type}
          sensitive={isAdult}
          itemKey={mediaItem.url}
          unavailable={{
            reason: `${mediaItem.apiName ? `${mediaItem.apiName}: ` : ''}${reason}`,
            genres: mediaItem.genres,
            quality: mediaItem.quality,
            actions: (
        <>
          {/*
            The way back for a page that can no longer be opened.

            Saved pages, library entries and Continue Watching rows written
            before the address fix carry a playback handle rather than a page,
            and no amount of retrying will make `load()` accept one — the page
            address is not recoverable from it. What *is* recoverable is the
            title, which is stored right alongside, so searching for it again
            produces a fresh, working page. Without this every such row is a
            permanent dead end with a Back button.
          */}
          {onSearch && (
            <button
              className="btn btn-primary"
              onClick={() => onSearch(displayTitle || mediaItem.name)}
            >
              <Search size={16} />{' '}
              {isPlaybackHandle
                ? displayTitle
                  ? `Search “${displayTitle}” globally`
                  : 'Search title globally'
                : displayTitle
                  ? `Find “${displayTitle}” again`
                  : 'Find title again'}
            </button>
          )}
          <button className="btn" onClick={onBack}>
            <ArrowLeft size={16} /> Back
          </button>
          <CopyErrorButton
            context={{
              title: displayTitle || mediaItem.name,
              url: mediaItem.url,
              source: mediaItem.apiName,
              message: loadError ?? undefined,
            }}
          />
        </>
            ),
          }}
        />
      </div>
    );
  }

  const episodesInSeason = seasons.get(activeSeason) ?? [];
  const heroEpisode = isSeries ? (selectedEpisode ?? episodesInSeason[0] ?? null) : null;

  return (
    <div className="detail-view">
      <div className={`detail-view__topbar${topbarStuck ? ' detail-view__topbar--stuck' : ''}`} ref={topbarRef}>
        <button className="detail-view__back" onClick={onBack} title="Back (Alt+←)">
          <ArrowLeft size={16} /> Back
        </button>
        <DetailSectionNav />
        {/*
          The page is the saved copy, and that is said out loud.

          Two states, deliberately distinguished. While the provider is still
          being asked this is a quiet line: the content is real, it is simply
          not yet confirmed, and an alarming banner for a state that resolves in
          two seconds would train people to ignore the one that matters. It sits
          in the top bar because a line inserted above the masthead and removed
          two seconds later moved the whole page twice. Once every route has
          failed it becomes the warning below the masthead — with the reason,
          the age of the copy, and a retry — because the difference between
          "showing you what we saved" and "this title is broken" is the entire
          difference between a recoverable page and a dead one.
        */}
        {servedFromSnapshot === 'loading' && (
          <div className="detail-saved detail-saved--quiet" role="status">
            <Loader2 size={13} className="spin" />
            <span>Showing your saved copy while {mediaItem.apiName || 'the source'} answers…</span>
          </div>
        )}
      </div>

      <DetailHero
        shareControl={
          <ShareButton
            compact
            media={{
              url: mediaItem.url,
              id: detail.imdbId ?? mediaItem.imdbId,
              title: detail.name,
              originalTitle: mediaItem.originalTitle,
              year: detail.year,
              type: detail.type === 'Movie' ? 'movie' : detail.type ? 'series' : undefined,
              poster: detail.posterUrl,
              plot: detail.plot,
              // Provenance as a *preference* for the recipient, never a URL.
              provider: provenance.provider ?? mediaItem.apiName,
              repository: provenance.repositoryId,
            }}
          />
        }
        title={detail.name}
        /*
          The provider's own answer always wins, and the catalogue is the floor
          underneath it.

          That direction is deliberate and it is the opposite of an "enrich
          everything" rule: a scraper that returned artwork returned artwork for
          the *release* being watched, and a scraper that returned a synopsis
          returned the one on the page the viewer is about to play from.
          Replacing either with a canonical catalogue value would quietly change
          what the page is about for dubbed cuts, regional releases and
          re-edits. So enrichment fills gaps and never overwrites.
        */
        originalTitle={mediaItem.originalTitle || (detail as any)?.originalTitle}
        lateOriginalTitle={extended?.originalTitle}
        year={detail.year}
        type={detail.type}
        posterUrl={detail.posterUrl || extended?.posterUrl}
        backdropUrl={extended?.backdropUrl}
        sensitive={isAdult}
        itemKey={detail.url || mediaItem.url}
        plot={detail.plot || extended?.plot}
        plotChoices={heroPlotChoices}
        rating={detail.rating}
        /*
          One spelling for every provider's duration ("136 min", "2h 16m",
          "PT2H16M" all read "2 h 16 min"); the catalogue's runtime fills in
          when the provider had none. A series' runtime is per episode.
        */
        duration={(() => {
          const minutes = parseRuntimeMinutes(detail.duration) ?? extended?.runtimeMinutes;
          const formatted = formatRuntimeMinutes(minutes) ?? detail.duration ?? undefined;
          return formatted && isSeries ? `${formatted} per episode` : formatted;
        })()}
        seriesSummary={
          isSeries
            ? formatSeasonCount(seasonNumbers.length, detail.episodes?.length) ?? undefined
            : undefined
        }
        playLabel={heroPlayLabel}
        tmdbId={extended?.ids?.tmdb || (detail as any)?.tmdbId}
        /*
          Genres from the provider first (it describes the release on screen),
          then whatever the catalogues add, without repeats.
        */
        tags={(() => {
          const seen = new Set<string>();
          const merged: string[] = [];
          for (const tag of [...(detail.tags ?? []), ...(extended?.genres ?? [])]) {
            const key = tag.trim().toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            merged.push(tag.trim());
          }
          return merged;
        })()}
        fallbackNote={
          fellBackTo
            ? `The listed source could not open this, so these details came from ${fellBackTo}.`
            : undefined
        }
        isSeries={isSeries}
        provenance={{ ...provenance, imdbId: detail.imdbId || extended?.ids?.imdb }}
        saved={saved}
        busy={startingStream}
        sourceReadiness={prefetch}
        onPlay={() => playNow(null)}
        onToggleSave={() => void toggleSaved()}
        // Deliberately not a cache bypass: the badge beside it says these were
        // already found, so re-asking every provider would contradict it. An
        // empty answer is not a dead end either — the picker explains it and
        // offers the bypassing search from there.
        onChooseSource={() => openSources(heroEpisode)}
        onDownload={() => openSources(heroEpisode)}
        // "Find more" and "Refresh" are the same search with the cache bypassed,
        // and they stay two entries because they answer two questions people
        // actually ask: "is there anything else?" and "these links are dead".
        onFindMoreSources={() => openSources(heroEpisode, { refresh: true })}
        onRefreshSources={() => openSources(heroEpisode, { refresh: true })}
        onSearchTitle={
          onSearch
            ? // The *full* title, not whatever is still sitting in the search
              // box. Searching "Avengers" from the Age of Ultron page was the
              // reported behaviour, and it came from the box owning its own text.
              () => onSearch(`${detail.name}${detail.year ? ` ${detail.year}` : ''}`)
            : undefined
        }
        onDownloadSeason={isSeries ? () => setSeasonDownloadOpen(true) : undefined}
        onWatchTrailer={handleWatchTrailer}
        libraryControl={
          // The selector keys off a search result; `detail` carries everything
          // except the provider name, which the originating item still has.
          <LibraryBucketSelector
            item={{ ...detail, apiName: mediaItem.apiName }}
            sources={pickerData?.sources || undefined}
            sourceQuery={playTarget ?? undefined}
            variant="icon"
          />
        }
      />

      {servedFromSnapshot && servedFromSnapshot !== 'loading' && (
        <div className="detail-saved" role="alert">
          <AlertTriangle size={14} />
          <div className="detail-saved__body">
            <strong>Showing your saved copy of this page.</strong>
            <span className="detail-saved__why">
              {savedCopyAge(snapshot)} · {servedFromSnapshot}
            </span>
          </div>
          <button
            className="detail-saved__retry"
            onClick={() => {
              setIsLoading(true);
              setReloadToken((token) => token + 1);
            }}
          >
            Try again
          </button>
          {onSearch && (
            <button
              className="detail-saved__retry"
              onClick={() => onSearch(mediaItem.originalTitle || mediaItem.name)}
            >
              Find it again
            </button>
          )}
        </div>
      )}

      {isSeries && (
        <DetailSection
          id="episodes"
          title="Episodes"
          icon={<Tv size={16} />}
          count={detail.episodes?.length}
          className="episode-section"
        >
          <div className="episode-toolbar">
            {seasonNumbers.length > 1 && (
              <div className="season-tabs" role="tablist">
                {seasonNumbers.map((season) => (
                  <button
                    key={season}
                    role="tab"
                    aria-selected={season === activeSeason}
                    className={`season-tab${season === activeSeason ? ' season-tab--active' : ''}`}
                    onClick={() => {
                      setActiveSeason(season);
                      setChosenSeason(season);
                    }}
                  >
                    Season {season}
                  </button>
                ))}
              </div>
            )}
            {/* A long season is found by number or name, not by scrolling. */}
            {episodesInSeason.length > 12 && (
              <input
                type="search"
                className="ui-input ui-input--compact episode-toolbar__find"
                placeholder="Find an episode"
                aria-label="Find an episode"
                value={episodeQuery}
                onChange={(event) => setEpisodeQuery(event.target.value)}
              />
            )}
          </div>

          {/*
            Bounded and scrolled on its own when a season is long, so a
            hundred-episode series does not push the cast, the trailers and
            everything else a page's length below the fold.
          */}
          <ul className={`episode-list${episodesInSeason.length > 8 ? ' episode-list--bounded' : ''}`}>
            {episodesInSeason
              .filter((episode) => {
                const query = episodeQuery.trim().toLowerCase();
                if (!query) return true;
                return (
                  String(episode.episode ?? '') === query.replace(/^e/, '') ||
                  (episode.name ?? '').toLowerCase().includes(query)
                );
              })
              .map((episode) => {
                const state = watchState[episodeKey(episode.season, episode.episode)];
                const percent = state?.completed
                  ? 100
                  : state && state.durationSeconds > 0
                    ? Math.min(100, (state.positionSeconds / state.durationSeconds) * 100)
                    : 0;
                return (
                  <li
                    key={episode.url}
                    className={`episode-row${selectedEpisode?.url === episode.url ? ' episode-row--active' : ''}${state?.completed ? ' episode-row--watched' : ''}`}
                  >
                    {episode.posterUrl && (
                      <Poster
                        src={episode.posterUrl}
                        title={episode.name ?? ''}
                        decorative
                        sensitive={isAdult}
                        itemKey={detail.url || mediaItem.url}
                        className="episode-row__thumb"
                        fallback={null}
                      />
                    )}
                    <div className="episode-row__body">
                      <p className="episode-row__title">
                        {episode.episode !== undefined && <span className="episode-row__number">{episode.episode}</span>}
                        {episode.name}
                      </p>
                      {episode.date && <span className="muted">{episode.date}</span>}
                      {episode.description && (
                        <p className="episode-row__desc">{episode.description}</p>
                      )}
                      {percent > 0 && (
                        <div className="episode-row__progress" title={state?.completed ? 'Watched' : `${Math.round(percent)}% watched`}>
                          <div style={{ width: `${percent}%` }} />
                        </div>
                      )}
                    </div>
                    <div className="episode-row__actions">
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => playNow(episode)}
                      >
                        <Play size={14} />
                        {percent > 0 && percent < 100 ? 'Resume' : 'Play'}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => {
                          setSelectedEpisode(episode);
                          openSources(episode);
                        }}
                        title="Pick a source by hand"
                        aria-label={`Choose a source for ${episode.name ?? 'this episode'}`}
                      >
                        <ListVideo size={14} />
                      </button>
                    </div>
                  </li>
                );
              })}
          </ul>
        </DetailSection>
      )}

      {/*
        Cast, crew, ratings and production notes.

        `detail.actors` is what the provider itself sent — a flat `string[]`,
        which is all upstream's `LoadResponse` can carry and all a site scraper
        could fill in. It is passed as the floor rather than replaced: for a
        title none of the keyless catalogues has an entry for, the page still
        shows the names the scrape already paid for, exactly as it did before.
        Everything above that floor — characters, photographs, the director,
        the debut date, the production notes — comes from `metadata:*`, after
        this page has already drawn.
      */}
      {/*
        Trailers, between the primary action and the reading.

        PRD-45 asks for this "below the metadata and above the source discovery
        area". This app has no inline source area — the picker is a dialog — so
        the equivalent position is after the hero and the episode list, which
        are what somebody came to press, and before the cast and the production
        notes, which are what they came to read. That is also where every
        streaming service puts it.
      */}
      {/* Trailers */}
      <TrailerGallery
        videos={allVideos}
        pending={metadataPending || searchingTrailers}
        onPlay={(video) => openTrailer(video.id)}
        onSearchMore={handleFindMoreTrailers}
        searchingMore={searchingTrailers}
        onClearFound={discoveredVideos.length > 0 ? () => setDiscoveredVideos([]) : undefined}
      />

      {/* On-demand reviews, explanations, recaps and related media */}
      <ReviewsAndExplanations
        title={detail.name}
        originalTitle={mediaItem.originalTitle}
        year={detail.year}
        season={selectedEpisode?.season}
        episode={selectedEpisode?.episode}
        onPlayVideo={(video) => {
          setDiscoveredVideos((prev) => mergeVideos([prev, [video]]));
          openTrailer(video.id);
        }}
      />

      {/* Cast */}
      <TitleCast
        metadata={extended}
        fallbackActors={detail.actors}
        pending={metadataPending}
        onSelectPerson={onSelectMedia ? openPerson : undefined}
      />

      {/* About */}
      <TitleAbout
        metadata={extended}
        providerTags={[...(detail.tags ?? []), ...(extended?.genres ?? [])]}
        pending={metadataPending}
        onSelectPerson={onSelectMedia ? openPerson : undefined}
        onSelectStudio={onSelectMedia ? openStudio : undefined}
      />

      {/* Franchise rail..., in release order */}
      {extended?.franchise && onSelectMedia && (
        <FranchiseRail
          franchise={extended.franchise}
          currentTitle={detail.name}
          onSelectMedia={onSelectMedia}
          onPlayDirectly={onPlayDirectly}
          interactionFor={interactionFor}
        />
      )}

      {/* Behind the scenes */}
      <TitleBehindTheScenes
        metadata={extended}
      />

      {/* Related recommendations */}
      {recommendations.length > 0 && onSelectMedia && (
        <DetailSection
          id="related"
          title="More like this"
          icon={<Sparkles size={16} />}
          count={recommendations.length}
          onViewAll={recommendations.length > RAIL_PREVIEW ? () => setMoreLikeThisOpen(true) : undefined}
        >
          <div className="detail-facts__rail">
            {recommendations.map((item) => (
              <PosterCard
                key={`${item.apiName}:${item.url}`}
                item={item}
                onSelectMedia={onSelectMedia}
                onPlayDirectly={onPlayDirectly}
                // A recommendation is a pointer, not a result the user searched
                // for; the bucket control needs an identity it may not have.
                showBucketButton={false}
                interaction={interactionFor(item)}
              />
            ))}
          </div>
          {moreLikeThisOpen && (
            <CollectionDialog
              title="More like this"
              count={recommendations.length}
              icon={<Sparkles size={18} />}
              onClose={() => setMoreLikeThisOpen(false)}
            >
              {recommendations.map((item) => (
                <PosterCard
                  key={`${item.apiName}:${item.url}`}
                  item={item}
                  onSelectMedia={(chosen) => {
                    setMoreLikeThisOpen(false);
                    onSelectMedia(chosen);
                  }}
                  onPlayDirectly={onPlayDirectly}
                  showBucketButton={false}
                  interaction={interactionFor(item)}
                />
              ))}
            </CollectionDialog>
          )}
        </DetailSection>
      )}

      {/* Metadata Provenance */}
      <TitleProvenance
        metadata={extended}
      />

      <SourcePicker
        isOpen={pickerOpen}
        // Only a stream actually starting is a blocking wait; discovery is not,
        // and conflating them is what hid the results until the search was over.
        isLoading={startingStream}
        data={pickerData}
        error={pickerError}
        contextLabel={
          pendingEpisode
            ? `${detail.name} — ${pendingEpisode.name}`
            : `${detail.name}${detail.year ? ` (${detail.year})` : ''}`
        }
        searching={Boolean(discovery && !discovery.done)}
        searched={discovery?.searched ?? 0}
        totalSources={discovery?.total ?? 0}
        cancelled={discovery?.cancelled ?? false}
        onClose={() => {
          stopDiscovery();
          setPickerOpen(false);
        }}
        onPlay={handlePlaySource}
        onDownload={handleDownloadSource}
        onRetry={() => openSources(pendingEpisode, { refresh: true })}
        onRefreshOrigin={refreshOriginSources}
        onRemoveOrigin={removeOriginSources}
        refreshingOrigin={discovery?.refreshingOrigin}
        onClearCache={() => void clearCachedSources()}
        notice={pickerNotice}
        onWiden={widenSources}
        canWiden={discovery?.canWiden ?? false}
        widened={discovery?.widened ?? false}
        onCancelSearch={() => {
          if (discoveryRef.current) {
            void window.cloudstream?.playbackCancelSourceSearch(discoveryRef.current);
          }
        }}
      />

      {isSeries && (
        <SeasonDownloadDialog
          open={seasonDownloadOpen}
          title={detail.name}
          parentUrl={detail.url}
          posterUrl={detail.posterUrl}
          providerName={mediaItem.apiName || (detail as any).apiName}
          mediaType={detail.type}
          year={detail.year}
          episodes={detail.episodes ?? []}
          activeSeason={activeSeason}
          onClose={() => setSeasonDownloadOpen(false)}
        />
      )}

      {/*
        Over the page rather than instead of it. The detail page stays mounted
        and scrolled where it was, which is the whole difference between
        glancing at a trailer and committing to watch something.
      */}
      {trailerId && !onPlayTrailer && (
        <TrailerPopup
          videos={allVideos}
          startId={trailerId}
          titleName={detail.name}
          onClose={() => setTrailerId(null)}
        />
      )}

      {filmography && onSelectMedia && (
        <FilmographyDialog
          request={filmography.request}
          hint={filmography.hint}
          onClose={() => setFilmography(null)}
          onSelectMedia={onSelectMedia}
          onPlayDirectly={onPlayDirectly}
          onSearch={onSearch}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
};

/**
 * Jump links to the page's sections, and fold or unfold them all.
 *
 * Built from the sections actually on the page (they mark themselves with
 * `data-section`), so a title with no trailers offers no "Trailers" link. It
 * matters most on a long series, where the cast is otherwise a hundred
 * episodes down.
 */
const SECTION_LABELS: Record<string, string> = {
  episodes: 'Episodes',
  trailers: 'Trailers',
  reviews: 'Reviews',
  cast: 'Cast',
  about: 'About',
  franchise: 'Collection',
  behind: 'Behind the scenes',
  related: 'More like this',
};

const DetailSectionNav: React.FC = () => {
  const [present, setPresent] = useState<string[]>([]);
  useEffect(() => {
    const read = () => {
      const ids = [...document.querySelectorAll<HTMLElement>('.detail-view [data-section]')]
        .map((node) => node.dataset.section ?? '')
        .filter((id) => id in SECTION_LABELS);
      setPresent((current) => (current.join() === ids.join() ? current : ids));
    };
    read();
    const root = document.querySelector('.detail-view');
    if (!root) return;
    const observer = new MutationObserver(read);
    observer.observe(root, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  if (present.length < 3) return null;
  return (
    <nav className="detail-nav" aria-label="Sections on this page">
      {present.map((id) => (
        <button
          key={id}
          type="button"
          className="detail-nav__link"
          onClick={() =>
            document.getElementById(`section-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
        >
          {SECTION_LABELS[id]}
        </button>
      ))}
      <span className="detail-nav__sep" aria-hidden />
      <button
        type="button"
        className="detail-nav__link detail-nav__link--icon"
        title="Collapse every section"
        aria-label="Collapse every section"
        onClick={() => setSectionsCollapsed(present, true)}
      >
        <ChevronsDownUp size={14} />
      </button>
      <button
        type="button"
        className="detail-nav__link detail-nav__link--icon"
        title="Expand every section"
        aria-label="Expand every section"
        onClick={() => setSectionsCollapsed(present, false)}
      >
        <ChevronsUpDown size={14} />
      </button>
    </nav>
  );
};
