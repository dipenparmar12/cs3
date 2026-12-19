/**
 * Community source ratings (issue #38): what one installation may share about
 * provider quality, and what the community aggregate looks like when it comes
 * back.
 *
 * Imported by both sides of the IPC boundary, like `analytics.ts`.
 *
 * Everything here is about **providers**, never about what a viewer watched.
 * A row names a provider, the extension and repository it came from, a signal
 * and a count for one UTC day. No title, query, URL, file name or work id is
 * part of any shape in this file, and `feedbackModel.ts` refuses a row that
 * tries to carry one.
 */

/**
 * The viewer said so: thumbs up or down on what a provider played.
 *
 * `down` may carry a reason. The reasons exist because "it played" and "it was
 * the film" are different findings: a link that technically plays a
 * subscription advert passes every check the player can run, and only the
 * viewer can tell us otherwise.
 */
export type ExplicitSignal = 'up' | 'down';

export type DownReason = 'wrong_title' | 'advert' | 'wrong_language' | 'poor_quality' | 'broken';

export const DOWN_REASONS: readonly DownReason[] = [
  'wrong_title',
  'advert',
  'wrong_language',
  'poor_quality',
  'broken',
];

/**
 * What the viewer did, inferred. Never counted as a thumbs-up.
 *
 * - `engaged`: real playback of 5 minutes or more on one source.
 * - `abandoned`: under a minute, then another source of the same work.
 * - `clip`: the player's wrong-media check skipped the source (an advert, a
 *   notice or a trailer where a film was expected).
 */
export type ImplicitSignal = 'engaged' | 'abandoned' | 'clip';

/**
 * A measured stage outcome, as `ProviderAnalytics` already counts it locally:
 * `search_success`, `links_empty`, `playback_failure` and so on. Only scored
 * outcomes arrive here: cancellations, the viewer's own outage and runtime
 * crashes are filtered out before they are counted at all.
 */
export type MeasuredSignal =
  | 'search_success' | 'search_empty' | 'search_failure'
  | 'detail_success' | 'detail_empty' | 'detail_failure'
  | 'links_success' | 'links_empty' | 'links_failure'
  | 'playback_success' | 'playback_empty' | 'playback_failure'
  | 'download_success' | 'download_empty' | 'download_failure';

export type CommunitySignal = ExplicitSignal | ImplicitSignal | MeasuredSignal;

/** Coarse content kind, so a provider can be judged per category. */
export type CommunityContentKind = 'movie' | 'series' | 'anime' | 'live' | 'other';

/** One day's count of one signal for one provider, as one installation saw it. */
export interface FeedbackRow {
  /** UTC date, `YYYY-MM-DD`. Never a time of day. */
  day: string;
  provider: string;
  /** Extension internal name. */
  extension?: string;
  /** Repository as `host/path` of its public URL; never a local path. */
  repository?: string;
  signal: CommunitySignal;
  /** Only with `signal: 'down'`. */
  reason?: DownReason;
  content?: CommunityContentKind;
  count: number;
}

/**
 * What one installation sends, at most a few times a day.
 *
 * `id` makes a retry harmless: the server accepts each batch id once, so a
 * batch that timed out after it was stored is not counted twice.
 */
export interface FeedbackBatch {
  schema: 1;
  id: string;
  /**
   * Random per installation, generated for this purpose only (not the
   * analytics id), replaced when the viewer resets it or turns sharing off.
   * The server needs it to count distinct installations rather than events.
   */
  install: string;
  appVersion: string;
  platform: 'win32' | 'darwin' | 'linux' | 'other';
  rows: FeedbackRow[];
}

/** Per-stage outcome sums in the aggregate. */
export interface CommunityStageCounts {
  success: number;
  empty: number;
  failure: number;
}

/**
 * One provider as the community sees it, over the server's window (90 days).
 *
 * `up` and `down` count **installations**, not clicks: each installation's net
 * verdict on the provider counts once. That is what keeps one person (or one
 * script) from outvoting many.
 */
export interface CommunityProviderAggregate {
  provider: string;
  extension?: string;
  repository?: string;
  /** Distinct installations that reported anything about this provider. */
  installs: number;
  up: number;
  down: number;
  reasons: Partial<Record<DownReason, number>>;
  engaged: number;
  abandoned: number;
  clip: number;
  stages: Partial<Record<'search' | 'detail' | 'links' | 'playback' | 'download', CommunityStageCounts>>;
  /** Latest UTC day with data. */
  lastDay?: string;
}

export interface CommunityRatingsSnapshot {
  generatedAt: string;
  windowDays: number;
  providers: CommunityProviderAggregate[];
}

export interface CommunitySettings {
  /**
   * Share this installation's provider signals. Off until the viewer says yes:
   * it is a new kind of data leaving the machine, however anonymous.
   */
  share: boolean;
  /**
   * Let the community aggregate feed the ranking. Off by default: the issue
   * asks for community data to be developer-facing first, and to reorder
   * searches only once its quality has been checked.
   */
  useCommunity: boolean;
  /** Whether the viewer has been asked once about sharing (first rating). */
  asked: boolean;
}

export interface CommunityState {
  settings: CommunitySettings;
  /** False when this build has no community endpoint configured. */
  configured: boolean;
  /** Paused by Incognito or the adult-content setting. */
  paused: boolean;
  pendingRows: number;
  lastSentAt?: number;
  lastError?: string;
  ratingsFetchedAt?: number;
  ratingsProviders: number;
  localVotes: number;
}

/** The answer to one thumbs click. */
export type RateResult =
  | { ok: true; recorded: 'local' | 'local-and-queued' }
  | { ok: false; reason: 'already-rated' | 'invalid' | 'private' };

/**
 * Where the viewer's own thumbs put a provider (dpn, Dec 19).
 *
 * `penalised` is asked after every neutral provider and `liked` before them,
 * in every search order (scored, unscored and shuffled), behind the viewer's
 * pins and ahead of their blocks. `null` is neutral: one thumbs-down on its
 * own is a warning, not a demotion. See `cs3/community/viewerStanding.ts`.
 */
export type ViewerTier = 'liked' | 'penalised';

/** One provider's standing from this viewer's thumbs, after fading. */
export interface ViewerStanding {
  provider: string;
  tier: ViewerTier | null;
  /** Faded thumbs-down minus faded thumbs-up. Positive is a penalty. */
  points: number;
  /** Faded counts, as the ranking criterion scores them. */
  fadedUp: number;
  fadedDown: number;
  /** Thumbs still remembered, unfaded, for wording ("down on 3 titles"). */
  up: number;
  down: number;
  lastVoteAt?: number;
  /** With no new thumbs, when the tier lapses back to neutral. */
  lapsesAt?: number;
}

/** The answer to setting, changing or clearing one title's thumbs. */
export type VoteResult =
  | { ok: true; vote: 'up' | 'down' | null; standing: ViewerStanding }
  | { ok: false; reason: 'invalid' | 'private' };
