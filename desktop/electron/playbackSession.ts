import { randomUUID } from 'crypto';
import { PROVIDER_BATCH_OPTIONS } from '../src/types/api.ts';
import type { MeasuredMedia, TorrentResult } from '../src/types/torrent';
import type { ContentService, SourceQuery, SourceResponse, StreamAttempt } from './contentService';
import type { SearchProgress } from './torrent/indexerRegistry.ts';
import type { StreamHandle } from './torrent/torrentEngine';
import type { SourceDiagnosis } from '../src/types/diagnostics';
import type { BufferHealthMetrics } from '../src/types/media';
import { describeError } from '../src/utils/errors.ts';
import type { SourceVerdict } from '../src/utils/sourceVerdict.ts';
import { nextCandidateSources, originOf, selectedProviderOf } from '../src/utils/sourceFilter.ts';
import { pickReplacement } from './cs3/playedSource.ts';
import { autoStartDecision } from './cs3/autoStartPolicy.ts';
import { isPlaybackStable, type ForegroundTier, type PriorityLease, type WorkPriorityCoordinator } from './cs3/workPriority.ts';
import { releaseKeyOf } from './sourceCache.ts';
import type { StoredSource } from '../src/types/library';
import type { PlaybackEnd } from './telemetry/usageReporter.ts';

/**
 * Owns one "the user pressed play" interaction, from the first click to the
 * moment the player is torn down.
 *
 * The problem this solves: source discovery and stream startup used to be a
 * single blocking call, so the viewer stared at a detail page for up to half a
 * minute before anything appeared. That wait is not one slow step — it is the
 * slowest of ~6 independent indexers, and the useful answer usually arrives in
 * the first second. Torrentio typically answers immediately while a DNS-blocked
 * scraper burns its whole 20s timeout contributing nothing.
 *
 * So the session inverts the flow: the player opens first and the session
 * reports into it. Sources accumulate visibly, the viewer may start the best
 * one found so far at any moment, and discovery continues in the background so
 * the in-player source list keeps filling for switching later.
 *
 * The session also retains the {@link SourceQuery} that produced its sources.
 * That is what makes "refresh sources" possible without the viewer navigating
 * back — the query is the durable thing, a resolved link is not.
 */

export type PlaybackPhase = 'searching' | 'starting' | 'playing' | 'error';

/**
 * How many times a failed start may continue on to the rest of the list.
 *
 * The walk has to be bounded by time, not just by termination. `startBestStream`
 * tries four candidates per pass and a dead swarm costs the 12s bail rather than
 * the full 25s readiness budget, so two continuations is at most nine sources
 * and roughly a minute and a half of all-dead swarms before the viewer is told.
 * Unbounded, a title with seventy sources could walk for half an hour.
 *
 * Running out is reported with the count, so "we tried nine of seventy" is
 * visible rather than looking like the list was never walked at all.
 */
const MAX_AUTO_ADVANCES = 2;

// Each recovery widens to every provider once and offers what that finds. A
// run that has found good sources keeps going until the list is used up, so
// the cap only bounds searches that keep coming back empty-handed.
const MAX_AUTO_RECOVERIES = 4;
/** This many plays of something else, and a provider's other links are the last resort. */
const WRONG_TITLES = 2;
/** What counts against a file host, and from where its other links go to the back. */
const HOST_SILENT = 2;
const HOST_REFUSED = 1;
const HOST_LIMIT = 2;
/** Providers with stale rows asked, at most, before a session reports failure. */
const MAX_STALE_RECOVERY_PROVIDERS = 3;

export type SourceExpansion = Exclude<SourceQuery['continuation'], 'auto' | undefined>;
/** `more`: a resumed search, so these are links beyond the ones listed. */
export type SearchGoal = NonNullable<SearchProgress['goal']> & { more?: boolean };
export interface PlaybackSnapshot {
  sessionId: string;
  phase: PlaybackPhase;
  /** Best-ranked sources known so far; grows while `searchDone` is false. */
  sources: TorrentResult[];
  /** Indexers that have answered, and how many will be asked in total. */
  searched: number;
  totalIndexers: number;
  lastIndexerName?: string;
  searchDone: boolean;
  /**
   * The viewer stopped the search rather than it finishing.
   *
   * Distinct from `searchDone` alone, which cannot tell "every provider
   * answered" from "we stopped asking" — and those need different words on
   * screen. Sources found before the cancel are kept: they are the reason
   * someone presses stop.
   */
  searchCancelled: boolean;
  /** Set once a stream is starting or playing. */
  activeInfoHash?: string;
  handle?: StreamHandle;
  /** Sources tried and rejected during failover, so the UI can say what failed. */
  attempts: StreamAttempt[];
  error?: string;
  /** Why zero sources were found, when that is the outcome. */
  emptyReason?: string;
  /** The structured form of `emptyReason`, when the failure produced one. */
  diagnosis?: SourceDiagnosis;
  /** Buffer health monitoring metrics for adaptive playback telemetry. */
  bufferHealth?: BufferHealthMetrics;
  /** More eligible providers remain. */
  canWiden: boolean;
  /**
   * How far the last search got and why it ended. `enough`, `playing` and
   * `cancelled` are pauses: Resume (`refresh` with `more`) goes on from there.
   */
  walk?: SourceResponse['walk'];
  /** While searching: the links found of the number it pauses at (`SearchProgress.goal`). */
  goal?: SearchGoal;
  /**
   * True when the providers this title came from had nothing and the app went
   * and asked everything else on its own.
   *
   * Reported so the wait can be explained while it is happening. A search that
   * silently takes three times as long is indistinguishable from one that is
   * stuck, and this is exactly the moment it does.
   */
  widened: boolean;
  /**
   * True while a persistent session, having found nothing that plays where the
   * title came from, is looking everywhere else on its own.
   */
  retryingElsewhere: boolean;
  /** How many sources this session has ruled out, for "trying 3 of 12". */
  tried: number;
  title: string;
  episodeTitle?: string;
  /** Per source (by infoHash): played or failed in this session. */
  sourceStates?: Record<string, { state: 'played' | 'failed'; reason?: string; verdict?: SourceVerdict }>;
  /** Set while a single provider/indexer group is being invalidated and refreshed. */
  refreshingOrigin?: string;
  /**
   * Rows this title had before whose links went stale (`SourceResponse.stale`).
   * Listed with a badge and never started as they are: choosing one asks its
   * provider for a fresh link to the same release.
   */
  staleSources: TorrentResult[];
  /** The release that played last time is the one being started. */
  restoring?: boolean;
}

interface Session {
  id: string;
  /**
   * Sources ruled out for this session, by infoHash.
   *
   * Deliberately **not** `attempts`. That array belongs to `startBestStream`
   * and is reset and replaced on every `beginStream`, which made it useless as
   * a memory of what had been tried: the set was wiped on each skip, so the
   * second failure saw the first source as untried and failover ping-ponged
   * between two candidates forever instead of walking the list — exactly the
   * 1 → 2 → 1 → 2 loop that was reported.
   *
   * Keyed on infoHash rather than title, because two releases of the same film
   * share a title and are not the same source.
   */
  unplayable: Set<string>;
  /**
   * What failures here say about links not tried yet: how often a provider
   * played something else, and how badly a file host answered. Order only.
   */
  wrongTitles: Map<string, number>;
  hostFaults: Map<string, number>;
  request: SourceQuery;
  title: string;
  episodeTitle?: string;
  phase: PlaybackPhase;
  sources: TorrentResult[];
  searched: number;
  totalIndexers: number;
  lastIndexerName?: string;
  searchDone: boolean;
  searchCancelled: boolean;
  /** Aborts the running discovery when the viewer stops waiting for it. */
  discovery?: AbortController;
  automatic?: boolean;
  activeInfoHash?: string;
  handle?: StreamHandle;
  attempts: StreamAttempt[];
  error?: string;
  emptyReason?: string;
  diagnosis?: SourceDiagnosis;
  bufferHealth?: BufferHealthMetrics;
  canWiden: boolean;
  walk?: SourceResponse['walk'];
  goal?: SearchGoal;
  /** How far the running search has got, for a pause to report. */
  coverage?: SearchProgress['coverage'];
  widened: boolean;
  picked?: boolean;
  startedAt?: number;
  /** When Play was pressed; absent for a list that was only opened to look at. */
  openedAt?: number;
  /** When a picture was first confirmed, and the source it came from. */
  playedAt?: number;
  playedSource?: TorrentResult;
  /**
   * Keep trying without being asked: every source in turn, then everywhere.
   *
   * The Android player moves on to the next link by itself and a viewer there
   * never presses "find more sources"; here a start that ran out used to stop
   * after two passes, and a list that ran out stopped at a button. Standard
   * mode asks for this. Developer mode does not, because there the stop is the
   * information: which sources failed, and why, before anything else is tried.
   */
  persistent: boolean;
  recoveries: number;
  retryingElsewhere: boolean;
  /**
   * Bumped on every start attempt. A start that loses the race — because the
   * viewer picked a different source while the previous one was still
   * negotiating a swarm — must not overwrite the winner's state.
   */
  generation: number;
  /** True once any stream start has been initiated, so auto-start fires once. */
  started: boolean;
  /** Cancels the in-flight start when a newer one supersedes it. */
  inFlight?: AbortController;
  disposed: boolean;
  resume?: ResumePreference;
  /**
   * What happened to each source tried in this session — the source list's
   * quiet ✓ and ⚠. Accumulated, unlike `attempts`, which each start replaces.
   * A source only the viewer *chose* and never failed carries nothing.
   */
  sourceStates: Map<string, SourceState>;
  refreshingOrigin?: string;
  staleSources: TorrentResult[];
  /** Set once the stale rows' providers have been asked as a recovery step. */
  staleRecovered?: boolean;
  /** Releases whose provider was asked again after the viewer's pick of them failed. */
  pickRefreshed?: Set<string>;
  /** The source being started is the release that played last time. */
  restoring?: boolean;
  /** Foreground priority lease for this session (adaptive: waiting → active → stable). */
  priorityLease?: PriorityLease;
}

/** One source's outcome in this session: it played, or it was tried and failed. */
export interface SourceState {
  state: 'played' | 'failed';
  reason?: string;
  /** Why it was left, when the player knew (`sourceVerdict.ts`). */
  verdict?: SourceVerdict;
}

/**
 * What played last time, for a Play that resumes.
 *
 * `start` is the remembered source while its link is still good; `match`
 * picks the same release out of a fresh discovery when it is not. Both come
 * from `cs3/playedSource.ts` via `main.ts`, so this module learns nothing
 * about how a release is recognised.
 */
export interface ResumePreference {
  /** A saved source chosen by the viewer must never start another release. */
  explicit?: boolean;
  origin?: string;
  start?: TorrentResult;
  match?: (candidates: TorrentResult[]) => TorrentResult | null;
  /**
   * `match` finds the very release that played, not a neighbouring episode's
   * choice: it starts the moment discovery finds it (`startResumedRelease`).
   */
  sameRelease?: boolean;
}

/** The file host a direct link names; a torrent has none. */
function hostOf(source: TorrentResult): string | undefined {
  if (!source.directUrl || !URL.canParse(source.directUrl)) return undefined;
  return new URL(source.directUrl).host;
}

/** How much a failure says about the host rather than the one file. A 404 says nothing. */
function hostFault(reason: string | undefined): number {
  if (/could not be reached/i.test(reason ?? '')) return HOST_SILENT;
  return /\bHTTP (?:401|403|429|5\d\d)\b/.test(reason ?? '') ? HOST_REFUSED : 0;
}

export class PlaybackSessionManager {
  private sessions = new Map<string, Session>();
  private content: ContentService;
  private notify: (snapshot: PlaybackSnapshot) => void = () => {};
  private priority: WorkPriorityCoordinator | null = null;

  constructor(content: ContentService) {
    this.content = content;
  }

  public setPriorityCoordinator(priority: WorkPriorityCoordinator | null): void {
    this.priority = priority;
  }

  private setSessionPriority(session: Session, tier: ForegroundTier | null): void {
    if (session.disposed || !tier || !this.priority) {
      session.priorityLease?.release();
      session.priorityLease = undefined;
      return;
    }
    if (session.priorityLease) session.priorityLease.update(tier);
    else session.priorityLease = this.priority.enter(tier, session.title);
  }

  public setNotifier(notify: (snapshot: PlaybackSnapshot) => void): void {
    this.notify = notify;
  }

  /** Told the provider and the verdict when a source is left for a known reason. */
  private verdictListener: (provider: string, verdict: SourceVerdict) => void = () => {};
  public onVerdict(listener: (provider: string, verdict: SourceVerdict) => void): void {
    this.verdictListener = listener;
  }

  /** Told how each session went when it closes: outcomes and counts, no title. */
  private endListener: (end: PlaybackEnd) => void = () => {};
  public onEnd(listener: (end: PlaybackEnd) => void): void {
    this.endListener = listener;
  }

  private snapshot(session: Session): PlaybackSnapshot {
    return {
      sessionId: session.id,
      phase: session.phase,
      sources: session.sources,
      searched: session.searched,
      totalIndexers: session.totalIndexers,
      lastIndexerName: session.lastIndexerName,
      searchDone: session.searchDone,
      searchCancelled: session.searchCancelled,
      activeInfoHash: session.activeInfoHash,
      handle: session.handle,
      attempts: session.attempts,
      error: session.error,
      emptyReason: session.emptyReason,
      diagnosis: session.diagnosis,
      bufferHealth: session.bufferHealth,
      canWiden: session.canWiden,
      walk: session.walk,
      goal: session.goal,
      widened: session.widened,
      retryingElsewhere: session.retryingElsewhere,
      tried: session.unplayable.size,
      title: session.title,
      episodeTitle: session.episodeTitle,
      sourceStates: Object.fromEntries(session.sourceStates),
      refreshingOrigin: session.refreshingOrigin,
      staleSources: session.staleSources,
      restoring: session.phase === 'starting' && Boolean(session.restoring),
    };
  }

  private emit(session: Session): void {
    if (session.disposed) return;
    this.notify(this.snapshot(session));
  }

  // --- lifecycle -----------------------------------------------------------

  /**
   * Opens a session and begins discovery, returning as soon as the session
   * exists rather than when a stream is ready.
   *
   * The caller is expected to show the player immediately on this return and
   * render progress from the emitted snapshots.
   */
  public start(
    request: SourceQuery,
    title: string,
    episodeTitle?: string,
    options: { persistent?: boolean; resume?: ResumePreference } = {}
  ): PlaybackSnapshot {
    const session: Session = {
      id: randomUUID(),
      request,
      title,
      episodeTitle,
      phase: 'searching',
      sources: [],
      searched: 0,
      totalIndexers: 0,
      searchDone: false,
      searchCancelled: false,
      attempts: [],
      // False until discovery answers. The player shows nothing to widen while
      // it is still searching — the offer only means something once a scoped
      // search has finished and come up short.
      canWiden: false,
      widened: false,
      persistent: Boolean(options.persistent),
      recoveries: 0,
      retryingElsewhere: false,
      unplayable: new Set<string>(),
      sourceStates: new Map<string, SourceState>(),
      wrongTitles: new Map<string, number>(),
      hostFaults: new Map<string, number>(),
      staleSources: [],
      generation: 0,
      started: false,
      openedAt: Date.now(),
      disposed: false,
      resume: options.resume,
    };
    this.sessions.set(session.id, session);
    this.setSessionPriority(session, 'playback-waiting');

    /**
     * A resume plays what played last time, now.
     *
     * The stream that carried the viewer to their saved position is the one
     * whose timeline that position belongs to — another release of the same
     * film can be a different cut, a different length, a different dub. While
     * its link is still good it starts immediately; discovery runs alongside
     * and becomes the list to fail over to, exactly as for any other start.
     */
    const pinned = options.resume?.start;
    if (pinned) {
      session.sources = [pinned];
      if (options.resume?.explicit) {
        session.searchDone = true;
        session.canWiden = true;
        void this.beginStream(session, [pinned], { immediate: true, failover: false, userChoice: true });
        return this.snapshot(session);
      }
      void this.beginStream(session, [pinned], { immediate: true });
    }
    void this.discover(session, { autoStartWhenDone: true, automatic: true });
    return this.snapshot(session);
  }

  /**
   * Merges incoming discovery results with sources already found in this session.
   * Incoming (fresher) entries win on identity collisions while earlier findings
   * are preserved so "Search again" and "Search all sources" never wipe prior results.
   */
  private mergeSources(incoming: TorrentResult[], existing: TorrentResult[], append = false): TorrentResult[] {
    if (existing.length === 0) return incoming;
    if (incoming.length === 0) return existing;
    const keyOf = (s: TorrentResult) => s.infoHash || s.directUrl || s.title;
    if (append) {
      // Resuming a paused search adds to the list; it does not reorder what is being read.
      const fresh = new Map(incoming.map((s) => [keyOf(s), s]));
      const listed = existing.map((s) => {
        const newer = fresh.get(keyOf(s));
        fresh.delete(keyOf(s));
        return newer ?? s;
      });
      return [...listed, ...fresh.values()];
    }
    const seen = new Set(incoming.map(keyOf));
    const kept = existing.filter((s) => !seen.has(keyOf(s)));
    return kept.length > 0 ? [...incoming, ...kept] : incoming;
  }

  /**
   * Starts the release a resume played last time the moment discovery finds it
   * again, and says whether it did.
   *
   * A resume whose saved link had passed its deadline waited for every provider
   * to answer (33 to 60 s on a catalogue title with Search mode set to all), and
   * a search that widened started nothing at all, so coming back to a film
   * looked like a new search. The provider that served it is asked first, and
   * `sameRelease` means a strict match of that release (`matchesRelease`), not
   * a title match, so it is safe to start early and after a widening. In a
   * widened search it is the only source started by itself; the rest are
   * offered, as before.
   */
  private startResumedRelease(session: Session, options: { isRecovery?: boolean } = {}): boolean {
    if (!session.resume?.sameRelease || session.disposed) return false;
    const untried = this.nextCandidates(session);
    const match = session.resume.match?.(untried);
    if (!match) return false;
    const strict = session.widened || session.resume.explicit;
    /*
     * Only a saved source the viewer chose (`explicit`) is their choice. After
     * a widening the release is started alone because it is the one that
     * played, but the app chose to start it, so a failure walks on down the
     * list. It used to count as the viewer's pick: one 403 on the remembered
     * link ended the session with every other listed source untried
     * (reported on Home Alone: 1 tried of 143, the rest playable by hand).
     */
    void this.beginStream(
      session,
      strict ? [match] : this.preferResumed(session, untried),
      strict ? { ...options, failover: false, userChoice: Boolean(session.resume.explicit) } : options
    );
    return true;
  }

  /** `list`, with the resumed source kept at the head when discovery did not find it. */
  private keepPinned(session: Session, list: TorrentResult[]): TorrentResult[] {
    const pinned = session.resume?.start;
    if (!pinned || list.some((s) => s.infoHash === pinned.infoHash)) return list;
    return [pinned, ...list];
  }

  /**
   * The release that played last time, first — when its saved link had expired
   * and discovery has just produced a fresh one for it.
   */
  /** The chosen source first, then everything else not yet ruled out, in list order. */
  private preferFirst(session: Session, first: TorrentResult): TorrentResult[] {
    return [first, ...this.nextCandidates(session).filter((s) => s.infoHash !== first.infoHash)];
  }

  private preferResumed(session: Session, list: TorrentResult[]): TorrentResult[] {
    const match = session.resume?.match?.(list);
    if (!match) return list;
    return [match, ...list.filter((s) => s !== match)];
  }

  /**
   * Discovery without playback, for choosing a source before committing to one.
   *
   * The same `discover` the player uses, and deliberately so. The detail screen
   * previously ran its own blocking `getSources` call: one spinner, no progress,
   * no cancel, and results only when the slowest indexer had finished — while
   * the player, asking the identical question, streamed answers in as they
   * landed. Two implementations of one thing, and the worse one was on the
   * screen where people compare sources.
   *
   * Now both report through `playback:update`, so the picker fills progressively
   * and can be stopped, and there is a single place where "how sources are
   * found" is defined.
   */
  public startDiscovery(
    request: SourceQuery,
    title: string,
    episodeTitle?: string,
    options: { bypassCache?: boolean } = {}
  ): PlaybackSnapshot {
    // Only getSources applies current scope, expiry and provider eligibility.
    // peekCachedSources also includes expired rows for the Library.
    const session: Session = {
      id: randomUUID(),
      request,
      title,
      episodeTitle,
      phase: 'searching',
      sources: [],
      searched: 0,
      totalIndexers: 0,
      searchDone: false,
      searchCancelled: false,
      attempts: [],
      // False until discovery answers. The player shows nothing to widen while
      // it is still searching — the offer only means something once a scoped
      // search has finished and come up short.
      canWiden: false,
      widened: false,
      persistent: false,
      recoveries: 0,
      retryingElsewhere: false,
      unplayable: new Set<string>(),
      sourceStates: new Map<string, SourceState>(),
      wrongTitles: new Map<string, number>(),
      hostFaults: new Map<string, number>(),
      staleSources: [],
      generation: 0,
      // Nothing will auto-start, and nothing should: the viewer opened this to
      // look at the list, not to be dropped into whatever ranked first.
      started: true,
      disposed: false,
    };
    this.sessions.set(session.id, session);
    this.setSessionPriority(session, 'detail-discovery');

    void this.discover(session, {
      autoStartWhenDone: false,
      bypassCache: options.bypassCache,
      automatic: !options.bypassCache,
    });
    return this.snapshot(session);
  }

  /**
   * Runs source discovery, streaming partial results into the session.
   *
   * `autoStartWhenDone` is false for an explicit refresh: a viewer refreshing
   * the source list of something already playing wants a fresh list, not to be
   * yanked onto a different release mid-scene.
   */
  private async discover(
    session: Session,
    options: {
      autoStartWhenDone: boolean;
      automatic?: boolean;
      bypassCache?: boolean;
      continuation?: SourceQuery['continuation'];
    }
  ): Promise<void> {
    // A refresh started while one is already running supersedes it, rather than
    // both writing into the same session's source list.
    session.discovery?.abort();
    const controller = new AbortController();
    session.discovery = controller;
    session.automatic = options.automatic;
    const resuming = options.continuation === 'more';

    session.canWiden = false;
    // Stopped again before anybody answered, a resumed search is where it was.
    if (!resuming) session.coverage = undefined;
    session.walk = undefined;
    session.goal = undefined;
    session.searchDone = false;
    session.searchCancelled = false;
    session.searched = 0;
    session.totalIndexers = 0;
    session.lastIndexerName = undefined;
    // Going on with a paused search is the same search, not a wider one.
    if (!resuming) session.widened = Boolean(options.continuation);
    session.emptyReason = undefined;
    session.diagnosis = undefined;
    this.emit(session);

    const saved = options.autoStartWhenDone && session.resume?.explicit;
    const request = options.continuation
      ? {
          ...session.request,
          continuation: options.continuation,
          excludeHashes: [...session.unplayable],
        }
      : saved ? { ...session.request, onlyOrigin: session.resume?.origin } : session.request;
    // Links that are no news: on the list already, or failed here since.
    const ruledOut = [session.unplayable, ...(resuming ? [new Set(session.sources.map((source) => source.infoHash))] : [])];
    let betterLink: NodeJS.Timeout | undefined;
    let betterLinkAt = Infinity;
    let firstTorrentAt: number | undefined;
    // Also after "Stop search", which keeps what was found.
    const startBest = () => {
      if (session.disposed || session.started || session.discovery !== controller) return;
      void this.beginStream(session, this.preferResumed(session, this.nextCandidates(session)));
    };
    try {
      const response = await this.content.getSources(
        request,
        (progress) => {
          if (session.disposed || controller.signal.aborted) return;
          session.sources = this.keepPinned(session, this.mergeSources(progress.results, session.sources, resuming));
          session.goal = progress.goal && { ...progress.goal, more: resuming };
          session.coverage = progress.coverage ?? session.coverage;
          session.searched = progress.settled;
          session.totalIndexers = progress.totalRelevant;
          session.lastIndexerName = progress.lastIndexerName || session.lastIndexerName;
          // Latching, never clearing: the escalation is a fact about this run,
          // and the fan-out behind it emits plain progress the moment it starts
          // reporting indexers of its own.
          if (progress.widened) session.widened = true;
          // What is left of a provider that keeps playing something else waits
          // for the end of the search.
          const untried = this.nextCandidates(session).filter((source) => !this.playsOtherTitles(session, source));
          if (session.retryingElsewhere && untried.length > 0) {
            session.retryingElsewhere = false;
          }
          this.emit(session);
          // Cached rows listed while the opened provider is asked are offered,
          // not started: that provider gets the first attempt (#80).
          if (options.autoStartWhenDone && !session.started && !progress.provisional) {
            if (this.startResumedRelease(session)) return;
            // Start playback as soon as a good candidate arrives instead of
            // waiting for every slower provider to finish; discovery continues
            // in the background so more sources appear live. Torrents wait a
            // brief grace window while direct providers are still answering so
            // faster torrent indexers do not hijack playback from direct streams.
            if (!saved && !session.resume?.sameRelease && untried.length > 0) {
              const best = untried[0];
              const wanted = this.content.getPreferences().preferredResolution;
              const now = Date.now();
              if (!best.directUrl && firstTorrentAt === undefined) firstTorrentAt = now;
              const waitedMs = best.directUrl
                ? now - (progress.firstAt ?? now)
                : now - (firstTorrentAt ?? now);
              const decision = autoStartDecision({
                best,
                wantedResolution: wanted,
                waitedMs,
                hasOtherProvidersPending: !progress.done && progress.totalRelevant > progress.settled,
              });
              if (decision.action === 'start') {
                clearTimeout(betterLink);
                startBest();
              } else if (now + decision.waitMs < betterLinkAt) {
                // Sooner than planned once a sure link follows an unsure one,
                // or a direct stream arrives while waiting on a torrent.
                clearTimeout(betterLink);
                betterLinkAt = now + decision.waitMs;
                betterLink = setTimeout(startBest, decision.waitMs);
              }
            }
          }
        },
        {
          bypassCache: saved || options.bypassCache,
          autoWiden: saved ? false : undefined,
          signal: controller.signal,
          urgent: true,
          ruledOut,
        }
      );

      if (session.disposed) return;
      /**
       * A cancelled run keeps what it found and discards the summary.
       *
       * `response.sources` is the *complete* answer, assembled after every
       * indexer settled — assigning it here would silently undo the cancel and
       * fill the list with the results the viewer just declined to wait for.
       * What they saw at the moment they pressed stop is what they keep.
       */
      if (controller.signal.aborted) return;

      session.sources = this.keepPinned(session, this.mergeSources(response.sources, session.sources, resuming));
      // A refresh of one provider carries no stale list; the full answers do.
      if (!request.onlyOrigin) session.staleSources = response.stale ?? [];
      this.pruneStale(session);
      session.emptyReason = response.emptyReason;
      session.diagnosis = response.diagnosis;
      session.canWiden = saved || response.canWiden;
      session.walk = response.walk;
      const { checked, total, remaining, retryable } = response.walk ?? {};
      if (checked !== undefined && total !== undefined) session.coverage = { checked, total, remaining: remaining ?? 0, retryable: retryable ?? 0 };
      if (response.scopeUsed === 'all') session.request = { ...session.request, scope: 'all' };
      if (response.widenedAutomatically) session.widened = true;
    } catch (error) {
      if (session.disposed || controller.signal.aborted) return;
      session.canWiden = true;
      session.emptyReason = describeError(error);
    } finally {
      if (!session.disposed && !controller.signal.aborted && session.discovery === controller) {
        session.searchDone = true;
        session.goal = undefined;
        // Detail-only discovery (no playback started) releases its priority lease once done.
        if (!session.openedAt && session.phase === 'searching') {
          this.setSessionPriority(session, null);
        }
        this.emit(session);
      }
    }

    /*
     * A start that failed while the search was still running ended in an
     * error before the stale list arrived with the full answer. Now it has,
     * so the recovery step that was skipped runs before the error stands.
     */
    if (
      !session.disposed && !controller.signal.aborted && session.phase === 'error' &&
      session.persistent && !session.picked && options.autoStartWhenDone &&
      this.canRecoverFromStale(session) && (await this.recoverFromStale(session))
    ) {
      if (session.disposed || session.phase !== 'error') return;
      await this.beginStream(session, this.nextCandidates(session, undefined, { requireInfoHash: true }), { failover: true });
      return;
    }
    if (session.disposed || session.started || controller.signal.aborted) return;
    if (saved) {
      if (!this.startResumedRelease(session)) {
        session.phase = 'error';
        session.error = session.emptyReason ?? 'The saved release is unavailable. Choose another source or search again.';
        this.emit(session);
      }
      return;
    }
    if (session.retryingElsewhere) {
      session.retryingElsewhere = false;
      const untried = this.nextCandidates(session);
      if (untried.length === 0) {
        // Only another failed play can extend a run. Never chain two
        // automatic searches merely because the first one returned empty.
        const failedDuringRun = session.unplayable.size > (request.excludeHashes?.length ?? 0);
        if (this.canRecoverFromStale(session) && (await this.recoverFromStale(session))) {
          if (session.disposed) return;
          await this.beginStream(session, this.nextCandidates(session, undefined, { requireInfoHash: true }));
          return;
        }
        if (failedDuringRun && await this.widenAndContinue(session)) return;
        session.phase = 'error';
        session.error = session.emptyReason ?? 'No more sources started.';
        this.emit(session);
        return;
      }
      await this.beginStream(session, this.preferResumed(session, untried));
      return;
    }
    if (this.nextCandidates(session).length === 0) {
      // Nothing live, but providers that had this title before can still be
      // asked for fresh links. That is a recovery step, so it runs before the
      // failure is reported, not after.
      if (options.autoStartWhenDone && this.canRecoverFromStale(session) && (await this.recoverFromStale(session))) {
        if (session.disposed || session.started) return;
        await this.beginStream(session, this.preferResumed(session, this.nextCandidates(session)));
        return;
      }
      if (session.disposed || session.started) return;
      session.phase = 'error';
      session.error = this.withStaleHint(session, session.emptyReason ?? 'No sources were found for this title.');
      this.emit(session);
      return;
    }
    if (!options.autoStartWhenDone) return;
    if (session.widened && this.startResumedRelease(session)) return;
    await this.beginStream(session, this.preferResumed(session, this.nextCandidates(session)));
  }

  /**
   * Starts the best source found so far, without waiting for discovery.
   *
   * Discovery is deliberately left running: the sources that arrive after this
   * point are what the in-player switcher offers, and cancelling them would
   * make "play now" quietly cost the viewer their alternatives.
   */
  public async playNow(sessionId: string): Promise<PlaybackSnapshot | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    // From a failure, "try the others" is the app's walk over what is left:
    // the source that failed was the viewer's pick, the rest are not.
    const fromError = session.phase === 'error';
    if (session.started && !fromError) return this.snapshot(session);
    // After a widened offer the list still holds the sources that already
    // failed here; pressing Play must not start the walk over with them.
    const untried = this.nextCandidates(session, undefined, fromError ? { requireInfoHash: true } : {});
    if (untried.length === 0) return this.snapshot(session);

    await this.beginStream(session, untried, fromError ? { immediate: true } : {});
    return this.snapshot(session);
  }

  /** Switches to a specific source, replacing whatever is playing. */
  public async selectSource(
    sessionId: string,
    infoHash: string,
    options: { failover?: boolean } = {}
  ): Promise<PlaybackSnapshot | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    session.openedAt ??= Date.now();

    const chosen = session.sources.find((s) => s.infoHash === infoHash);
    const staleRow = chosen ? undefined : session.staleSources.find((s) => s.infoHash === infoHash);
    if (staleRow) return this.selectStale(session, staleRow);
    if (!chosen) {
      session.error = 'That source is no longer in the list; refresh sources and try again.';
      this.emit(session);
      return this.snapshot(session);
    }

    // Only this source is attempted, and it starts immediately. The viewer
    // picked it deliberately: failing over to a different release would be a
    // worse answer than saying it did not work, and making them wait out a
    // readiness check before anything happens is what made choosing a source
    // feel like it had been ignored.
    // "Play best" is the app's pick, not the viewer's: it starts first but a
    // failure walks on down the list like any other persistent session.
    if (options.failover) {
      session.persistent = true;
      await this.beginStream(session, this.preferFirst(session, chosen), {
        failover: true,
        immediate: true,
      });
      return this.snapshot(session);
    }
    await this.beginStream(session, [chosen], {
      failover: false,
      immediate: true,
      // And it stays the only one attempted even if it fails — see
      // `userChoice` on `beginStream`, which is what keeps the paragraph above
      // true now that a failed start otherwise walks on to the next source.
      userChoice: true,
    });
    return this.snapshot(session);
  }

  /**
   * Abandons the playing source and starts the next one down.
   *
   * The renderer is the only place this can be triggered from, because the
   * failure it responds to is invisible here: source discovery already fails
   * over when a stream will not *start*, but a source that starts perfectly and
   * then cannot be decoded looks like success from the main process. That is
   * not a rare case — a file downloads at full speed and simply will not play —
   * and it left the viewer on a dead frame with a list of working sources one
   * click away that they had no reason to think would be any different.
   *
   * Already-attempted sources are excluded so a repeated failure walks down the
   * list instead of retrying the same one. Running out is a real outcome and is
   * reported as such rather than silently doing nothing.
   */
  public async skipCurrentSource(
    sessionId: string,
    reason: string,
    verdict?: SourceVerdict,
    failedHash?: string
  ): Promise<PlaybackSnapshot | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;

    /**
     * Rule out the source that just failed, permanently for this session.
     *
     * Recorded in `unplayable` rather than inferred from `attempts`, because
     * `beginStream` clears and replaces that array on every call — so reading
     * it back gave a set containing only the most recent failure, and failover
     * bounced between the first two candidates indefinitely.
     */
    const current = session.activeInfoHash;
    // A late decoder callback must not retire the replacement stream.
    if (failedHash && (failedHash !== current || session.unplayable.has(current))) {
      return this.snapshot(session);
    }
    if (current) {
      session.unplayable.add(current);
      session.sourceStates.set(current, { state: 'failed', reason, verdict });
      const source = session.sources.find((s) => s.infoHash === current);
      if (source) {
        session.attempts.push({
          title: source.title,
          indexerName: source.indexerName,
          error: reason,
        });
        if (verdict && source.providerName) this.verdictListener(source.providerName, verdict);
        this.learnFrom(session, source, reason, verdict);
      }

      /**
       * The cache learns from this too, not just the session.
       *
       * `unplayable` is forgotten when the player closes, so without this the
       * same dead link is served first again on the next play — the cache
       * having no idea it was just rejected. Whether the source is *dropped*
       * or merely counted against is `recordFailure`'s decision: a definitive
       * 404 goes now, an ambiguous failure needs to repeat before it counts,
       * because a passing network fault must not empty the cache.
       */
      // NB: this regex was silently broken. An editor had replaced both `\b`
      // escapes with literal backspace characters and eaten the backslash of
      // `\d`, leaving a pattern that required control characters and the
      // letter "d" — so `status` was *always* undefined and every failure
      // reached `recordFailure` as ambiguous. A definitive 404 was therefore
      // never dropped on sight; it took three strikes like a passing network
      // fault, and the dead link was served first again in between.
      const status = /\b(\d{3})\b/.exec(reason);
      this.content
        .getCache()
        .recordFailure(
          session.request.mediaUrl,
          current,
          { status: status ? Number(status[1]) : undefined, reason },
          session.request.season,
          session.request.episode
        );
    }

    if (session.picked && failedHash) {
      // The viewer chose this release, so another release is not tried for
      // them. The same release under a fresh link is still their choice.
      const pick = session.sources.find((source) => source.infoHash === current);
      // A site that sent something else is not asked again at once: it would send the same.
      if (verdict !== 'confirmed-mismatch' && (await this.retryPickFresh(session, pick))) return this.snapshot(session);
      if (session.disposed) return this.snapshot(session);
      session.phase = 'error';
      session.error = this.withUntriedHint(session, reason);
      this.emit(session);
      return this.snapshot(session);
    }

    const remaining = this.nextCandidates(session, current);
    // All that is left comes from providers that play something else: look
    // further first. They are tried after that, if nothing better turns up.
    if (remaining.length > 0 && remaining.every((source) => this.playsOtherTitles(session, source)) &&
      (await this.widenAndContinue(session))) return this.snapshot(session);

    if (remaining.length === 0) {
      /*
       * A resume's saved link died before discovery answered. The title is not
       * unplayable: the search started beside it is still running, and the same
       * release, freshly resolved, starts when its provider answers
       * (`startResumedRelease`) or the usual start follows when the search ends.
       * Measured: "None of the 1 source(s) could be played" 0.1 s in, with the
       * search for a fresh link of that release still under way.
       */
      if (session.resume && !session.searchDone && session.discovery && !session.discovery.signal.aborted) {
        if (session.resume.start?.infoHash === current) session.resume = { ...session.resume, start: undefined };
        session.started = false;
        session.phase = 'searching';
        session.error = undefined;
        this.emit(session);
        return this.snapshot(session);
      }
      if (await this.widenAndContinue(session)) return this.snapshot(session);
      session.phase = 'error';
      session.error =
        `None of the ${session.sources.length} source(s) could be played. ` +
        `The last one said: ${reason}`;
      this.emit(session);
      return this.snapshot(session);
    }

    // `beginStream` resets `attempts`; keep the history so the player can still
    // say how far through the list it has got.
    const history = [...session.attempts];

    // Failover off: this *is* the failover step. Letting `beginStream` run its
    // own would consume the rest of the list on a single decode failure.
    // Only when the expired pinned resume link itself just died do we jump to
    // the freshly resolved copy of that same release; every other skip walks
    // strictly to the next item in the list.
    const wasPinnedStart = Boolean(current && session.resume?.start?.infoHash === current);
    if (wasPinnedStart) {
      session.resume = { ...session.resume, start: undefined };
    }
    const next = wasPinnedStart ? this.preferResumed(session, remaining)[0] : remaining[0];
    await this.beginStream(session, [next], { failover: false, immediate: true });

    session.attempts = [...history, ...session.attempts];
    this.emit(session);
    return this.snapshot(session);
  }

  /**
   * Re-runs discovery for the same query, keeping the current stream playing.
   *
   * Bypasses the cache, necessarily: a viewer pressing "refresh" is telling us
   * the cached answer is wrong, and serving it back would make the button
   * appear broken.
   */
  public async refresh(
    sessionId: string,
    /**
     * Look beyond the providers this title came from, refresh a single
     * provider/indexer (`origin`), or remove its results (`removeOnly`).
     */
    options: { widen?: boolean | SourceExpansion; origin?: string; removeOnly?: boolean } = {}
  ): Promise<PlaybackSnapshot | null> {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    const origin = options.origin?.trim();
    if (origin) {
      if (options.removeOnly) {
        this.removeOriginFromSession(session, origin);
        return this.snapshot(session);
      }
      await this.refreshOrigin(session, origin);
      return this.snapshot(session);
    }
    const widen = options.widen;
    if (widen !== undefined && ![false, true, ...PROVIDER_BATCH_OPTIONS, 'retry', 'all', 'more'].includes(widen)) {
      throw new Error('Invalid provider search size.');
    }
    if (widen) session.request = { ...session.request, scope: 'all' };
    // Every link so far failed and the viewer said to go on: what comes next
    // starts by itself, as it would have if the search had not paused.
    const playNext = widen === 'more' && session.phase === 'error' && session.persistent;
    if (session.phase === 'error') {
      session.phase = 'searching';
      session.error = undefined;
      session.started = false;
    }
    await this.discover(session, {
      autoStartWhenDone: playNext,
      automatic: playNext,
      bypassCache: true,
      continuation: widen === true ? 'auto' : widen || undefined,
    });
    return this.snapshot(session);
  }

  /** Removes a single provider/indexer's results from this session and invalidates its cache rows. */
  private removeOriginFromSession(
    session: Session,
    origin: string,
    options: { clearCache?: boolean } = { clearCache: true }
  ): TorrentResult[] {
    const target = origin.toLowerCase();
    const removedHashes = new Set<string>();
    const kept: TorrentResult[] = [];
    for (const source of session.sources) {
      if (originOf(source).toLowerCase() === target) {
        if (source.infoHash) removedHashes.add(source.infoHash);
      } else {
        kept.push(source);
      }
    }
    for (const hash of removedHashes) {
      session.unplayable.delete(hash);
      session.sourceStates.delete(hash);
    }
    session.sources = kept;
    // A refresh keeps the cached rows until the provider has answered: clearing
    // first meant a refresh that failed left the provider with nothing.
    if (options.clearCache) this.content.clearCachedOrigin?.(session.request, origin);
    this.emit(session);
    return kept;
  }

  /**
   * Invalidates and re-fetches sources for a single provider/indexer without
   * disturbing other providers' results or the active stream.
   */
  private async refreshOrigin(session: Session, origin: string): Promise<number> {
    const before = session.sources;
    const kept = this.removeOriginFromSession(session, origin, { clearCache: false });
    session.refreshingOrigin = origin;
    this.emit(session);

    try {
      const response = await this.content.getSources(
        { ...session.request, onlyOrigin: origin },
        (progress) => {
          if (session.disposed) return;
          session.sources = this.keepPinned(session, this.mergeSources(progress.results, kept));
          this.emit(session);
        },
        { bypassCache: true, autoWiden: false, urgent: true }
      );
      if (session.disposed) return 0;
      // Nothing came back: that is not the provider withdrawing its sources, so
      // the rows it had stay listed (their links already failed or expired).
      const answer = response.sources.length > 0
        ? response.sources
        : before.filter((source) => !kept.includes(source));
      session.sources = this.keepPinned(session, this.mergeSources(answer, kept));
      // The provider answered, so its old rows are replaced by what it said:
      // a release it offers again is live, and one it no longer offers is gone.
      if (response.sources.length > 0) {
        const target = origin.toLowerCase();
        session.staleSources = session.staleSources.filter((source) => originOf(source).toLowerCase() !== target);
      }
      this.pruneStale(session);
      return response.sources.length;
    } finally {
      if (!session.disposed && session.refreshingOrigin === origin) {
        session.refreshingOrigin = undefined;
        this.emit(session);
      }
    }
  }

  /**
   * Stops waiting for the rest of the providers, keeping what has arrived.
   *
   * The sources already on screen are the reason anyone presses this: they have
   * found what they want and the remaining scrapes are pure cost. So the list is
   * left exactly as it stands and the search is simply declared over.
   *
   * The requests themselves stop a few seconds later, unless the title's page
   * still wants them (`LEAVE_GRACE_MS` in `contentService.ts`).
   */
  public cancelDiscovery(sessionId: string): PlaybackSnapshot | null {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (session.searchDone) return this.snapshot(session);

    this.pauseDiscovery(session, 'cancelled');
    session.searchCancelled = true;
    if (session.phase === 'searching' && this.nextCandidates(session).length === 0) {
      session.phase = 'error';
      session.error = 'Source search stopped.';
    }
    this.emit(session);
    return this.snapshot(session);
  }

  private pauseDiscovery(session: Session, stoppedBy: 'playing' | 'cancelled'): void {
    session.discovery?.abort();
    session.searchDone = true;
    session.retryingElsewhere = false;
    // It had enough and was only waiting for the last ones: that is what it says.
    const why = stoppedBy === 'playing' && session.goal?.finishing !== undefined ? 'enough' : stoppedBy;
    session.goal = undefined;
    // Without a count (one provider was asked) there is nothing to resume from.
    session.walk = session.coverage && { stoppedBy: why, asked: session.searched, ...session.coverage };
    session.canWiden = true;
  }

  /**
   * The viewer's own pick refused its link (an expired or refused provider
   * URL): ask that provider once for the same release under a fresh link and
   * start it as their pick. Once per release per session, so a provider that
   * signs a new dead link on every ask cannot loop.
   */
  private async retryPickFresh(session: Session, failed: TorrentResult | undefined): Promise<boolean> {
    if (!failed?.directUrl || !failed.providerName) return false;
    const failedHash = failed.infoHash;
    const key = releaseKeyOf(failed);
    if (session.pickRefreshed?.has(key)) return false;
    (session.pickRefreshed ??= new Set()).add(key);
    const ruledOut = [...session.unplayable];
    const answered = await this.refreshOrigin(session, failed.providerName).catch(() => 0);
    for (const hash of ruledOut) session.unplayable.add(hash);
    if (session.disposed || answered === 0) return false;
    const target = failed.providerName.toLowerCase();
    const fresh = pickReplacement(
      failed as unknown as StoredSource,
      this.nextCandidates(session, undefined, { requireInfoHash: true })
        .filter((source) => source.infoHash !== failedHash && originOf(source).toLowerCase() === target)
    );
    if (!fresh) return false;
    await this.beginStream(session, [fresh], { failover: false, immediate: true, userChoice: true, isRecovery: true });
    return true;
  }

  /** Whether a row is the release a resume remembers (its saved link or a fresh one). */
  private isResumedRelease(session: Session, row: TorrentResult): boolean {
    const resume = session.resume;
    if (!resume) return false;
    if (resume.start?.infoHash && resume.start.infoHash === row.infoHash) return true;
    if (!resume.sameRelease || !resume.match) return false;
    return resume.match([row])?.infoHash === row.infoHash;
  }

  /** A stop after the viewer's own pick says how much is left untried. */
  private withUntriedHint(session: Session, message: string): string {
    const untried = this.nextCandidates(session, undefined, { requireInfoHash: true }).length;
    if (untried === 0) return this.withStaleHint(session, message);
    return `${message} ${untried} other source${untried === 1 ? ' has' : 's have'} not been tried.`;
  }

  /** Drops stale rows that are live again, by infoHash or as the same release. */
  private pruneStale(session: Session): void {
    if (session.staleSources.length === 0) return;
    const hashes = new Set(session.sources.map((source) => source.infoHash).filter(Boolean));
    const releases = new Set(session.sources.map(releaseKeyOf));
    session.staleSources = session.staleSources.filter(
      (source) => !hashes.has(source.infoHash) && !releases.has(releaseKeyOf(source))
    );
  }

  /** A final failure says that older rows are still listed, when they are. */
  private withStaleHint(session: Session, message: string): string {
    const count = session.staleSources.length;
    if (count === 0) return message;
    return `${message} ${count} older source${count === 1 ? ' is' : 's are'} listed; ` +
      'choosing one asks its provider for a fresh link.';
  }

  /**
   * Whether the stale-provider step has anything to do. Checked before
   * awaiting it, so a session with nothing to ask does not yield mid-failure
   * and let the search finish underneath it. Not done while the list is
   * empty: a start can fail before the full answer, which carries the stale
   * list, has landed.
   */
  private canRecoverFromStale(session: Session): boolean {
    return !session.staleRecovered && !session.disposed && !session.searchCancelled && session.staleSources.length > 0;
  }

  /**
   * The recovery step between walking the list and giving up: ask the
   * providers whose links for this title went stale for fresh ones.
   *
   * Once per session, the providers that played first (the stale list is
   * already in that order), at most {@link MAX_STALE_RECOVERY_PROVIDERS}. True
   * as soon as one of them leaves something to try. What this session already
   * ruled out stays ruled out: a refresh puts a provider's old rows back when
   * it has nothing new, and those already failed here.
   */
  private async recoverFromStale(session: Session): Promise<boolean> {
    if (!this.canRecoverFromStale(session)) return false;
    session.staleRecovered = true;
    const origins = [...new Set(session.staleSources.map(originOf))].slice(0, MAX_STALE_RECOVERY_PROVIDERS);
    for (const origin of origins) {
      const ruledOut = [...session.unplayable];
      const answered = await this.refreshOrigin(session, origin).catch(() => 0);
      if (session.disposed) return false;
      for (const hash of ruledOut) session.unplayable.add(hash);
      if (answered > 0 && this.nextCandidates(session, undefined, { requireInfoHash: true }).length > 0) return true;
    }
    return false;
  }

  /**
   * The viewer chose a row whose link went stale. It is never started as it
   * is: its provider is asked again, and the same release under a fresh link
   * starts as their choice. A magnet does not expire, so a torrent row that
   * was only old starts as itself when its indexer has nothing newer.
   */
  private async selectStale(session: Session, stale: TorrentResult): Promise<PlaybackSnapshot> {
    const origin = originOf(stale);
    session.error = undefined;
    await this.refreshOrigin(session, origin).catch((error) => {
      session.error = describeError(error);
    });
    if (session.disposed) return this.snapshot(session);
    const target = origin.toLowerCase();
    const fromOrigin = this.nextCandidates(session).filter((source) => originOf(source).toLowerCase() === target);
    const replacement = pickReplacement(stale as unknown as StoredSource, fromOrigin);
    if (replacement) return (await this.selectSource(session.id, replacement.infoHash)) ?? this.snapshot(session);
    if (!stale.directUrl && stale.magnet && stale.lifecycle === 'expired') {
      const asIs: TorrentResult = { ...stale };
      delete asIs.lifecycle;
      session.sources = this.mergeSources([asIs], session.sources);
      session.staleSources = session.staleSources.filter((source) => source.infoHash !== stale.infoHash);
      return (await this.selectSource(session.id, asIs.infoHash)) ?? this.snapshot(session);
    }
    session.error = session.error ??
      `${origin} no longer offers that release. Choose another source, or refresh ${origin} to see what it has now.`;
    this.emit(session);
    return this.snapshot(session);
  }

  /**
   * Retires the candidates that were just tried and answers with what is left.
   *
   * The retiring is what makes the walk terminate: `unplayable` only grows, and
   * the next pass is this session's sources minus that set, so each failure
   * strictly shortens the list. It is the same set `skipCurrentSource` keeps,
   * deliberately — a source the viewer skipped by hand and one that failed to
   * start are both "do not offer this again in this session", and two sets
   * would disagree the moment one path forgot to write to the other.
   *
   * Sources with no `infoHash` cannot be retired (nothing identifies them), so
   * they are excluded from what comes back rather than risking a loop that
   * retries the same unidentifiable source forever.
   */
  private nextCandidates(
    session: Session,
    afterInfoHash?: string,
    options: { requireInfoHash?: boolean } = {}
  ): TorrentResult[] {
    // The provider the viewer opened the title from is walked first (issue #80).
    const leadOrigin = selectedProviderOf(session.request.mediaUrl);
    const next = nextCandidateSources(session.sources, session.unplayable, afterInfoHash, { ...options, leadOrigin });
    if (!session.wrongTitles.size && !session.hostFaults.size) return next;
    const doubt = (source: TorrentResult) => {
      if (source.directUrl && session.wrongTitles.has(originOf(source).toLowerCase())) return 2;
      return (session.hostFaults.get(hostOf(source) ?? '') ?? 0) >= HOST_LIMIT ? 1 : 0;
    };
    return next.sort((a, b) => doubt(a) - doubt(b));
  }

  /**
   * One failure is evidence about its neighbours. A provider that opened the
   * wrong page has the wrong film behind every link of it (18 of them were
   * played in a row, 2026-12-25), and a host that does not answer will not
   * answer for the next file either. A torrent says nothing about another.
   */
  private learnFrom(session: Session, source: TorrentResult, reason: string | undefined, verdict?: SourceVerdict): void {
    if (!source.directUrl) return;
    if (verdict === 'confirmed-mismatch') {
      const origin = originOf(source).toLowerCase();
      session.wrongTitles.set(origin, (session.wrongTitles.get(origin) ?? 0) + 1);
      return;
    }
    const host = hostOf(source);
    const fault = hostFault(reason);
    if (host && fault) session.hostFaults.set(host, (session.hostFaults.get(host) ?? 0) + fault);
  }

  private playsOtherTitles(session: Session, source: TorrentResult): boolean {
    return Boolean(source.directUrl) && (session.wrongTitles.get(originOf(source).toLowerCase()) ?? 0) >= WRONG_TITLES;
  }

  private retireAndRemain(session: Session, tried: Iterable<string>): TorrentResult[] {
    let lastTried: string | undefined;
    for (const infoHash of tried) {
      session.unplayable.add(infoHash);
      lastTried = infoHash;
    }
    return this.nextCandidates(session, lastTried, { requireInfoHash: true });
  }

  /** Offer new matches as they arrive. A title match never proves the stream is this work. */
  private async widenAndContinue(session: Session): Promise<boolean> {
    if (!session.persistent || session.disposed || session.searchCancelled) return false;
    const pending = !session.searchDone && !session.canWiden && session.discovery;
    if (!pending && (!session.canWiden || session.recoveries >= MAX_AUTO_RECOVERIES)) return false;

    session.retryingElsewhere = true;
    session.started = false;
    session.phase = 'searching';
    session.error = undefined;
    this.setSessionPriority(session, 'playback-waiting');
    if (pending) {
      // Play now can fail before the rest of the current batch has answered.
      this.emit(session);
      return true;
    }

    session.recoveries++;
    // A paused search is resumed where it was, for as many links again.
    const paused = session.walk?.stoppedBy === 'enough' || session.walk?.stoppedBy === 'playing';
    session.request = { ...session.request, scope: 'all' };
    await this.discover(session, { autoStartWhenDone: true, automatic: true, bypassCache: true, continuation: paused ? 'more' : 'auto' });
    return true;
  }

  /** Called by the renderer's ten-second playback report, never by stream setup. */
  public recordPlayed(sessionId: string, infoHash: string, measured?: MeasuredMedia): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.phase !== 'playing' || session.activeInfoHash !== infoHash) return;
    if (session.sourceStates.get(infoHash)?.state === 'played') return;
    const at = session.sources.findIndex((row) => row.infoHash === infoHash);
    if (at < 0) return;
    if (measured) session.sources = session.sources.with(at, { ...session.sources[at], measured });
    const source = session.sources[at];
    session.sourceStates.set(infoHash, { state: 'played' });
    session.playedAt ??= Date.now();
    session.playedSource ??= source;
    session.hostFaults.delete(hostOf(source) ?? '');
    session.wrongTitles.delete(originOf(source).toLowerCase());
    const { mediaUrl, season, episode } = session.request;
    if (!session.searchDone) {
      // What a search finds is saved when it ends, and the mark below is made on a saved row.
      this.content.getCache().write(mediaUrl, [source], season, episode);
      // Other providers need not be asked any more. The one site this title was
      // opened from is let finish: its other links are what the list offers.
      if (session.automatic && session.totalIndexers > 1) this.pauseDiscovery(session, 'playing');
    }
    this.content.getCache().recordSuccess(mediaUrl, infoHash, season, episode, measured);
    this.content.confirmPlayback(source, session.startedAt ? Date.now() - session.startedAt : 0);
    // Playback is presenting frames reliably: step down from highest waiting priority
    // to active playback so background jobs can resume smoothly while playback stays protected.
    this.setSessionPriority(session, 'playback-active');
    this.emit(session);
  }
  private async beginStream(
    session: Session,
    candidates: TorrentResult[],
    options: {
      failover?: boolean;
      isRecovery?: boolean;
      immediate?: boolean;
      /** How many times this walk has already continued past a failed start. */
      autoAdvances?: number;
      /**
       * The viewer named this source themselves, so it is the only one tried.
       *
       * A failed start otherwise continues down the list, which is right when
       * the app chose the source and wrong when a person did: they picked a
       * particular release — for its language, its size, its audio — and
       * quietly playing a different one answers a question they did not ask.
       * `selectSource` sets this; nothing else should.
       */
      userChoice?: boolean;
    } = {}
  ): Promise<void> {
    const generation = ++session.generation;
    const previousInfoHash = session.activeInfoHash;

    /**
     * Cancel whatever was in flight, for real.
     *
     * Bumping the generation only stops a stale result from *overwriting*
     * state; the work itself carried on. A failover walk can spend four
     * candidates × a 25 s readiness budget, so after picking a different
     * source the app could spend a minute and a half still downloading the
     * release the viewer had just rejected — competing for the same bandwidth
     * as their actual choice. That is the "it just keeps loading" report.
     */
    session.inFlight?.abort();
    const controller = new AbortController();
    session.inFlight = controller;

    /**
     * What to rule out when a failure told us nothing about what it tried.
     *
     * Only reachable if `startBestStream` throws before recording an attempt —
     * an abort, or a list with no usable link. Retiring the head of the list
     * keeps the walk strictly shrinking, which is what stops it recursing for
     * ever on a failure it cannot attribute.
     */
    const firstCandidateHashes = (): string[] =>
      candidates.slice(0, 1).map((c) => c.infoHash).filter((h): h is string => Boolean(h));

    session.started = true;
    session.startedAt = Date.now();
    session.retryingElsewhere = false;
    session.picked = Boolean(options.userChoice);
    // "Restoring previously played source" while the release that played last
    // time is the one being started (recovery spec, section 9).
    session.restoring = Boolean(candidates[0] && this.isResumedRelease(session, candidates[0]));
    session.phase = 'starting';
    session.error = undefined;
    session.attempts = [];
    this.setSessionPriority(session, 'playback-waiting');
    this.emit(session);

    // The superseded stream is dropped now rather than when its own walk
    // eventually notices, so the chosen source gets the bandwidth immediately.
    if (options.immediate && previousInfoHash) {
      await this.content.getEngine().stopStream(previousInfoHash, true);
      session.activeInfoHash = undefined;
      session.handle = undefined;
    }

    try {
      const result = await this.content.startBestStream(
        candidates,
        session.request.season,
        session.request.episode,
        {
          ...(options.failover === false ? { maxAttempts: 1 } : {}),
          signal: controller.signal,
          returnImmediately: options.immediate,
        }
      );

      // A newer start superseded this one while it was negotiating; its stream
      // is the one the viewer is waiting on, so this one is surplus and must be
      // torn down rather than left holding a swarm.
      if (session.disposed || generation !== session.generation) {
        await this.content.getEngine().stopStream(result.handle.infoHash, false);
        return;
      }

      session.handle = result.handle;
      session.activeInfoHash = result.handle.infoHash;
      session.attempts = result.attempts;
      for (const attempt of result.attempts) {
        if (attempt.infoHash && attempt.infoHash !== result.handle.infoHash) {
          session.unplayable.add(attempt.infoHash);
          session.sourceStates.set(attempt.infoHash, { state: 'failed', reason: attempt.error });
        }
      }
      if (session.sourceStates.get(result.handle.infoHash)?.state === 'failed') {
        session.sourceStates.delete(result.handle.infoHash);
      }
      session.unplayable.delete(result.handle.infoHash);
      session.phase = 'playing';
      session.retryingElsewhere = false;
      this.emit(session);

      // Files are kept: the viewer may promote this stream to a download.
      if (previousInfoHash && previousInfoHash !== result.handle.infoHash) {
        await this.content.getEngine().stopStream(previousInfoHash, true);
      }
    } catch (error) {
      // An abort is the expected outcome of the viewer changing their mind,
      // not a failure to report at them.
      if (error instanceof Error && error.name === 'AbortError') return;
      if (session.disposed || generation !== session.generation) return;

      /**
       * A provider link that will not start is usually an expired one, and the
       * fix is mechanical: the query that produced it is still held, so the
       * link can be regenerated without the viewer navigating anywhere. This
       * runs once — a second failure is a real failure, not a stale URL, and
       * retrying forever would just hide it.
       */
      /*
       * The remembered link has just failed, so it stops being pinned to the
       * head of the list — `keepPinned` would otherwise put the dead link back in
       * front of every refreshed answer. Its `match` stays: the same release,
       * freshly resolved, is still what a resume should start.
       */
      const pinned = session.resume?.start;
      if (pinned && candidates.some((c) => c.infoHash === pinned.infoHash)) {
        session.resume = { ...session.resume, start: undefined };
        session.sources = session.sources.filter((s) => s.infoHash !== pinned.infoHash);
      }

      // A direct link that fails startup may have expired. Ask its provider
      // once, without invalidating other cached releases or doing a new search.
      const attempted = (error as { attempts?: StreamAttempt[] })?.attempts ?? [];
      const attemptedHashes = attempted
        .map((attempt) => attempt.infoHash)
        .filter((hash): hash is string => Boolean(hash));
      const failedDirect = candidates.find((row) =>
        row.directUrl && row.providerName && attemptedHashes.includes(row.infoHash)
      );
      let equivalent: TorrentResult | null = null;
      if (failedDirect && !options.userChoice && !options.isRecovery && session.searchDone) {
        options.isRecovery = true;
        await this.refreshOrigin(session, failedDirect.providerName!);
        if (session.disposed || generation !== session.generation) return;
        // The same release from the same provider, freshly signed, goes next:
        // the viewer's quality and language survive an expired link.
        equivalent = pickReplacement(
          failedDirect as unknown as StoredSource,
          session.sources.filter((source) => source.infoHash !== failedDirect.infoHash)
        );
      }
      /**
       * A start that failed walks on to the next source. It used to stop here.
       *
       * `startBestStream` has its own four-candidate walk, but the two paths
       * that reach this method with `failover: false` hand it a **single**
       * candidate — an explicit pick from the source list, and each step of
       * `skipCurrentSource`. For those, one dead source was the end of the
       * session: reported as `Tried 1 source and none started`, with the rest
       * of the list untouched.
       *
       * The branch above already did exactly this walk, but only when the
       * candidate carried a `directUrl` — so a provider link that expired was
       * recovered and a torrent whose swarm was dead was not. That asymmetry
       * was not a decision about torrents; it is what "expired link" recovery
       * happened to be written against. **Measured**: a real session found 70
       * sources for one episode, tried one 120-seeder torrent, and stopped —
       * with a 3,564-seeder release sitting four rows down.
       *
       * Termination is structural rather than a counter: every candidate just
       * tried is recorded `unplayable`, and the next pass is computed by
       * excluding that set, so the list strictly shrinks. `attempts` is carried
       * across passes so the player can still say how far down it has got.
       */
      const advance = (options.autoAdvances ?? 0) + 1;
      // A persistent session walks the whole list: it ends because the list
      // strictly shrinks, and the viewer can stop it by closing the player.
      const mayAdvance =
        !options.userChoice && (session.persistent || advance <= MAX_AUTO_ADVANCES);
      /**
       * What was *attempted*, which is not what was offered.
       *
       * `startBestStream` takes the whole list and tries the first four, so
       * retiring `candidates` would rule out every source it never reached —
       * and the walk would report an empty list after two passes. The attempts
       * ride on the error for exactly this.
       */
      for (const attempt of attempted) {
        if (attempt.infoHash) {
          session.sourceStates.set(attempt.infoHash, { state: 'failed', reason: attempt.error });
          const source = session.sources.find((row) => row.infoHash === attempt.infoHash);
          if (source) this.learnFrom(session, source, attempt.error);
          // The cache learns too, so the next open does not lead with a link
          // that just refused: a refusal counts against it, a 404 retires it.
          const status = /\b(\d{3})\b/.exec(attempt.error ?? '');
          this.content.getCache().recordFailure(
            session.request.mediaUrl,
            attempt.infoHash,
            { status: status ? Number(status[1]) : undefined, reason: attempt.error },
            session.request.season,
            session.request.episode
          );
        }
      }
      let remaining = this.retireAndRemain(
        session,
        attemptedHashes.length > 0 ? attemptedHashes : firstCandidateHashes()
      );
      if (equivalent) {
        const next = equivalent;
        const live = session.sources.find((source) => source.infoHash === next.infoHash);
        if (live && !session.unplayable.has(live.infoHash)) {
          remaining = [live, ...remaining.filter((source) => source.infoHash !== live.infoHash)];
        }
      }
      if (mayAdvance && remaining.length > 0) {
        const history = [...session.attempts];
        await this.beginStream(session, remaining, {
          ...options,
          failover: true,
          autoAdvances: advance,
        });
        session.attempts = [...history, ...session.attempts];
        return;
      }

      // Before widening or giving up: the providers that had this title before
      // and whose links went stale can be asked for fresh ones.
      if (!options.userChoice && session.persistent && this.canRecoverFromStale(session) && (await this.recoverFromStale(session))) {
        if (session.disposed || generation !== session.generation) return;
        const recovered = this.nextCandidates(session, undefined, { requireInfoHash: true });
        if (recovered.length > 0) {
          await this.beginStream(session, recovered, { ...options, failover: true, autoAdvances: advance });
          return;
        }
      }
      if (session.disposed || generation !== session.generation) return;
      if (!options.userChoice && (await this.widenAndContinue(session))) return;
      if (session.disposed || generation !== session.generation) return;
      // The viewer's own pick: the same release under a fresh link is still
      // their choice, so it gets one try before the stop.
      if (options.userChoice && failedDirect && (await this.retryPickFresh(session, failedDirect))) return;
      if (session.disposed || generation !== session.generation) return;

      session.phase = 'error';
      /**
       * The count is the session's, not the last pass's.
       *
       * `startBestStream` reports what *it* tried, which after a walk is the
       * final four rather than everything — "tried 4 sources" under a list of
       * seventy reads as the app never having walked it. `unplayable` is the
       * session's own record, so it can say how far it actually got and how
       * much is left for the viewer to pick from by hand.
       */
      const tried = session.unplayable.size;
      const untried = session.sources.filter(
        (source) => !source.infoHash || !session.unplayable.has(source.infoHash)
      ).length;
      session.error = this.withStaleHint(
        session,
        tried > 1 && untried > 0
          ? `${describeError(error)} ${tried} of ${session.sources.length} sources were tried; ` +
            `${untried} more are listed if you want to choose one.`
          : describeError(error)
      );
      // A failed switch leaves the previous stream alone, so the viewer is
      // returned to something that still plays rather than a dead player.
      session.started = Boolean(previousInfoHash);
      this.emit(session);
    }
  }

  /**
   * Records buffer heartbeat metrics from the player element for adaptive monitoring.
   */
  public recordBufferHeartbeat(
    sessionId: string,
    bufferedSeconds: number,
    currentBitrate?: number
  ): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.disposed) return;

    const underrunDetected = bufferedSeconds < 1.0;
    session.bufferHealth = {
      bufferedSeconds: Math.max(0, bufferedSeconds),
      stallsCount: session.bufferHealth?.stallsCount ?? 0,
      lastStallAt: session.bufferHealth?.lastStallAt,
      underrunDetected,
      currentBitrate,
    };

    if (session.phase === 'playing' && session.playedAt !== undefined) {
      if (underrunDetected) {
        this.setSessionPriority(session, 'playback-active');
      } else if (
        isPlaybackStable({
          playedSinceMs: session.playedAt,
          now: Date.now(),
          stallsCount: session.bufferHealth.stallsCount,
          lastStallAt: session.bufferHealth.lastStallAt,
          bufferedSeconds: session.bufferHealth.bufferedSeconds,
          underrunDetected,
        })
      ) {
        this.setSessionPriority(session, 'playback-stable');
      }
    }
  }

  /**
   * Records a playback stall or buffer underrun event from the player.
   */
  public recordBufferStall(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.disposed) return;

    const stallsCount = (session.bufferHealth?.stallsCount ?? 0) + 1;
    session.bufferHealth = {
      bufferedSeconds: 0,
      stallsCount,
      lastStallAt: Date.now(),
      underrunDetected: true,
      currentBitrate: session.bufferHealth?.currentBitrate,
    };
    // Playback became unstable: immediately raise priority so recovery or buffering is never starved.
    this.setSessionPriority(session, 'playback-waiting');
    this.emit(session);
  }

  public get(sessionId: string): PlaybackSnapshot | null {
    const session = this.sessions.get(sessionId);
    return session ? this.snapshot(session) : null;
  }

  /** Ends a session and stops its stream, keeping downloaded files. */
  public async stop(sessionId: string, keepFiles = true): Promise<void> {
    const session = this.sessions.get(sessionId);
    if (!session) return;

    session.disposed = true;
    this.setSessionPriority(session, null);
    this.reportEnd(session);
    // Closing the player must stop the search too, or a walk keeps running and
    // starting swarms for a session nobody is watching.
    session.inFlight?.abort();
    session.discovery?.abort();
    this.sessions.delete(sessionId);

    if (session.activeInfoHash) {
      await this.content.getEngine().stopStream(session.activeInfoHash, keepFiles);
    }
  }

  private reportEnd(session: Session): void {
    this.endListener({
      openedAt: session.openedAt,
      playedAt: session.playedAt,
      failed: session.phase === 'error',
      sourcesTried: session.sourceStates.size,
      link: session.playedSource ?? session.sources.find((source) => source.infoHash === session.activeInfoHash),
    });
    // Once: quitting reports what is open, and a late `stop` must not say it again.
    session.openedAt = undefined;
  }

  /** The app is closing with these still open; nothing will call `stop` for them. */
  public reportOpen(): void {
    for (const session of this.sessions.values()) this.reportEnd(session);
  }

  public async stopAll(): Promise<void> {
    await Promise.allSettled([...this.sessions.keys()].map((id) => this.stop(id)));
  }
}
