import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type {
  CommunityContentKind,
  CommunityProviderAggregate,
  CommunityRatingsSnapshot,
  CommunitySettings,
  CommunitySignal,
  CommunityState,
  DownReason,
  FeedbackBatch,
  FeedbackRow,
  ImplicitSignal,
  RateResult,
  ViewerStanding,
  VoteResult,
} from '../../../src/types/community.ts';
import {
  addRow,
  isDownReason,
  makeRow,
  pickRow,
  prunePending,
  rowKey,
  SCHEMA_VERSION,
  takeRows,
  utcDay,
  validBatch,
  validRow,
} from './feedbackModel.ts';
import { findAggregate, type LocalVotes } from './communityScore.ts';
import { MAX_VOTES_PER_PROVIDER, standingOf } from './viewerStanding.ts';
import type { CommunityTransport } from './communityTransport.ts';

/**
 * Community source ratings on this machine (issue #38).
 *
 * Three jobs, kept in one file on disk (`cs3-community.json`, beside the
 * provider analytics and, like it, outside backups):
 *
 * 1. **The viewer's own thumbs.** Recorded whether or not anything is shared,
 *    because they improve this viewer's ranking first. One vote per provider
 *    and work: the control hides once it is used and does not come back for
 *    the same thing. Works are stored as salted hashes, never as titles.
 * 2. **What would be shared.** Day-bucketed counts per provider and signal,
 *    queued only while sharing is on, sent a few times a day, retried with the
 *    same batch id so a retry is never counted twice.
 * 3. **What the community says.** The aggregate, fetched at most once a day,
 *    only while the viewer lets it feed the ranking.
 *
 * Nothing here blocks: every network call is asynchronous, bounded by a
 * timeout, backed off on failure, and a failure is a line in `state()`, never
 * an error in front of the viewer.
 */

const FILE_NAME = 'cs3-community.json';

/** Votes remembered for "already rated"; the oldest are forgotten first. */
const MAX_RATED = 5_000;
/** How often pending counts are sent, at most. */
export const SEND_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** How often the community aggregate is refreshed, at most. */
export const RATINGS_TTL_MS = 24 * 60 * 60 * 1000;
const BACKOFF_START_MS = 60 * 1000;
const BACKOFF_MAX_MS = 12 * 60 * 60 * 1000;

const DEFAULT_SETTINGS: CommunitySettings = { share: false, useCommunity: false, asked: false };

interface StoredState {
  version: 1;
  settings: CommunitySettings;
  install: string;
  salt: string;
  /** work-hash → provider key → vote. */
  rated: Array<[string, 'up' | 'down', number]>;
  /** Kept for builds before `log`; derived from it now. */
  votes: Record<string, LocalVotes>;
  /** provider → [work-hash, vote, at], so thumbs can fade and be taken back. */
  log?: Record<string, Array<[string, 'up' | 'down', number]>>;
  pending: FeedbackRow[];
  inflight?: FeedbackBatch;
  lastSentAt?: number;
  ratings?: CommunityRatingsSnapshot;
  ratingsFetchedAt?: number;
}

export interface CommunityFeedbackOptions {
  directory: string;
  transport: CommunityTransport | null;
  /** Incognito, or the adult-content setting: nothing recorded or sent. */
  isPrivate: () => boolean;
  appVersion: string;
  platform: FeedbackBatch['platform'];
  now?: () => number;
  newId?: () => string;
}

export interface Provenance {
  extension?: string;
  repository?: string;
}

export interface RateInput {
  provider: string;
  /** Anything that identifies the work locally (an IMDb id, a URL). Hashed. */
  work: string;
  vote: 'up' | 'down';
  reason?: DownReason;
  content?: CommunityContentKind;
}

/** One thumb: which provider, a scrambled mark for the title, and when. */
export interface VoteRecord {
  provider: string;
  key: string;
  vote: 'up' | 'down';
  at: number;
}

export class CommunityFeedback {
  private readonly options: CommunityFeedbackOptions;
  private readonly file: string;
  private readonly now: () => number;
  private readonly newId: () => string;
  private settings: CommunitySettings = { ...DEFAULT_SETTINGS };
  private install: string;
  private salt: string;
  private rated = new Map<string, { vote: 'up' | 'down'; at: number }>();
  /**
   * provider → its thumbs, one per title (`key` is the salted work hash), with
   * when each was cast. The source of the counts, the fading and the tier.
   */
  private log = new Map<string, Array<{ key: string; vote: 'up' | 'down'; at: number }>>();
  private pending = new Map<string, FeedbackRow>();
  private inflight: FeedbackBatch | undefined;
  private lastSentAt: number | undefined;
  private lastError: string | undefined;
  private ratings: CommunityRatingsSnapshot | undefined;
  private ratingsFetchedAt: number | undefined;
  private nextAttempt = 0;
  private backoff = BACKOFF_START_MS;
  private sending: Promise<void> | null = null;
  private fetching: Promise<void> | null = null;
  private writeTimer: NodeJS.Timeout | null = null;

  constructor(options: CommunityFeedbackOptions) {
    this.options = options;
    this.file = path.join(options.directory, FILE_NAME);
    this.now = options.now ?? Date.now;
    this.newId = options.newId ?? randomUUID;
    this.install = this.newId();
    this.salt = this.newId();
    this.restore();
  }

  // --- storage -------------------------------------------------------------

  private restore(): void {
    let parsed: Partial<StoredState>;
    try {
      parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return;
    }
    if (parsed.settings) {
      this.settings = {
        share: parsed.settings.share === true,
        useCommunity: parsed.settings.useCommunity === true,
        asked: parsed.settings.asked === true,
      };
    }
    if (typeof parsed.install === 'string' && /^[0-9a-f-]{36}$/.test(parsed.install)) this.install = parsed.install;
    if (typeof parsed.salt === 'string' && parsed.salt.length >= 16) this.salt = parsed.salt;
    for (const entry of Array.isArray(parsed.rated) ? parsed.rated : []) {
      if (Array.isArray(entry) && typeof entry[0] === 'string' && (entry[1] === 'up' || entry[1] === 'down')) {
        this.rated.set(entry[0], { vote: entry[1], at: Number(entry[2]) || 0 });
      }
    }
    for (const [provider, entries] of Object.entries(parsed.log ?? {})) {
      const kept = (Array.isArray(entries) ? entries : [])
        .filter((e) => Array.isArray(e) && typeof e[0] === 'string' && (e[1] === 'up' || e[1] === 'down'))
        .map((e) => ({ key: e[0], vote: e[1], at: Number(e[2]) || 0 }));
      if (kept.length) this.log.set(provider, kept.slice(-MAX_VOTES_PER_PROVIDER));
    }
    // A file from before `log` has counts only. Each becomes a thumb cast now:
    // it has not faded yet, and cannot be taken back per title.
    for (const [provider, value] of Object.entries(parsed.votes ?? {})) {
      if (this.log.has(provider) || !value || !Number.isInteger(value.up) || !Number.isInteger(value.down)) continue;
      const at = this.now();
      const entries = [
        ...Array.from({ length: Math.max(0, value.up) }, () => ({ key: '', vote: 'up' as const, at })),
        ...Array.from({ length: Math.max(0, value.down) }, () => ({ key: '', vote: 'down' as const, at })),
      ];
      if (entries.length) this.log.set(provider, entries.slice(-MAX_VOTES_PER_PROVIDER));
    }
    // Rows another build wrote are checked again: they are about to be sent.
    if (this.settings.share) {
      for (const row of Array.isArray(parsed.pending) ? parsed.pending : []) {
        if (validRow(row)) addRow(this.pending, pickRow(row));
      }
      if (validBatch(parsed.inflight) && parsed.inflight.install === this.install) {
        this.inflight = { ...parsed.inflight, rows: parsed.inflight.rows.map(pickRow) };
      }
    }
    if (typeof parsed.lastSentAt === 'number') this.lastSentAt = parsed.lastSentAt;
    if (parsed.ratings && Array.isArray(parsed.ratings.providers)) {
      this.ratings = parsed.ratings;
      this.ratingsFetchedAt = typeof parsed.ratingsFetchedAt === 'number' ? parsed.ratingsFetchedAt : undefined;
    }
  }

  private scheduleWrite(): void {
    if (this.writeTimer) return;
    this.writeTimer = setTimeout(() => {
      this.writeTimer = null;
      this.writeNow();
    }, 2_000);
    this.writeTimer.unref?.();
  }

  private writeNow(): void {
    const state: StoredState = {
      version: 1,
      settings: this.settings,
      install: this.install,
      salt: this.salt,
      rated: [...this.rated.entries()].map(([key, value]) => [key, value.vote, value.at]),
      votes: Object.fromEntries([...this.log.keys()].map((provider) => [provider, this.viewerVotes(provider)!])),
      log: Object.fromEntries(
        [...this.log.entries()].map(([provider, entries]) => [
          provider,
          entries.map((e) => [e.key, e.vote, e.at] as [string, 'up' | 'down', number]),
        ])
      ),
      pending: [...this.pending.values()],
      inflight: this.inflight,
      lastSentAt: this.lastSentAt,
      ratings: this.ratings,
      ratingsFetchedAt: this.ratingsFetchedAt,
    };
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temp = `${this.file}.tmp`;
      fs.writeFileSync(temp, JSON.stringify(state), 'utf8');
      fs.renameSync(temp, this.file);
    } catch {
      // Losing this costs a re-ask and some unsent counts, nothing else.
    }
  }

  /** Writes now; call on quit. Sends nothing. */
  public flushToDisk(): void {
    if (this.writeTimer) {
      clearTimeout(this.writeTimer);
      this.writeTimer = null;
    }
    this.writeNow();
  }

  // --- reading -------------------------------------------------------------

  public get configured(): boolean {
    return this.options.transport !== null;
  }

  public getSettings(): CommunitySettings {
    return { ...this.settings };
  }

  public state(): CommunityState {
    return {
      settings: this.getSettings(),
      configured: this.configured,
      paused: this.options.isPrivate(),
      pendingRows: this.pending.size + (this.inflight?.rows.length ?? 0),
      lastSentAt: this.lastSentAt,
      lastError: this.lastError,
      ratingsFetchedAt: this.ratingsFetchedAt,
      ratingsProviders: this.ratings?.providers.length ?? 0,
      localVotes: [...this.log.values()].reduce((sum, entries) => sum + entries.length, 0),
    };
  }

  private workKey(provider: string, work: string): string {
    return createHash('sha256').update(`${this.salt}\u0000${provider}\u0000${work}`).digest('hex').slice(0, 32);
  }

  /** Whether this viewer already rated this provider for this work. */
  public hasRated(provider: string, work: string): 'up' | 'down' | null {
    if (!provider || !work) return null;
    return this.rated.get(this.workKey(provider, work))?.vote ?? null;
  }

  /** This viewer's thumbs for a provider, for the local ranking criterion. */
  public viewerVotes(provider: string): LocalVotes | undefined {
    const entries = this.log.get(provider);
    if (!entries?.length) return undefined;
    let up = 0;
    for (const entry of entries) if (entry.vote === 'up') up++;
    return { up, down: entries.length - up };
  }

  /** Where this viewer's thumbs put a provider today (`viewerStanding.ts`). */
  public standing(provider: string): ViewerStanding {
    return standingOf(provider, this.log.get(provider) ?? [], this.now());
  }

  /** Every provider this viewer has rated, for the extension screens. */
  public standings(): ViewerStanding[] {
    return [...this.log.keys()].map((provider) => this.standing(provider));
  }

  /**
   * The community aggregate for a provider, or undefined. Only while the
   * viewer lets the community feed the ranking: switching it off takes effect
   * at the next ranking, without deleting the cached file.
   */
  public community(provider: string, extension?: string): CommunityProviderAggregate | undefined {
    if (!this.settings.useCommunity || !this.ratings) return undefined;
    return findAggregate(this.ratings.providers, provider, extension);
  }

  /** The whole cached aggregate, for the settings screen. */
  public snapshot(): CommunityRatingsSnapshot | undefined {
    return this.ratings;
  }

  // --- recording -----------------------------------------------------------

  /**
   * One thumbs click. Local first: the vote counts in this viewer's ranking at
   * once, shared or not. Queued for the community only while sharing is on.
   */
  public rate(input: RateInput, provenance: Provenance = {}): RateResult {
    if (this.options.isPrivate()) return { ok: false, reason: 'private' };
    const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
    if (!provider || typeof input.work !== 'string' || !input.work || (input.vote !== 'up' && input.vote !== 'down')) {
      return { ok: false, reason: 'invalid' };
    }
    const key = this.workKey(provider, input.work);
    if (this.rated.has(key)) return { ok: false, reason: 'already-rated' };

    this.rated.set(key, { vote: input.vote, at: this.now() });
    if (this.rated.size > MAX_RATED) {
      const oldest = [...this.rated.entries()].sort((a, b) => a[1].at - b[1].at);
      for (const [stale] of oldest.slice(0, this.rated.size - MAX_RATED)) this.rated.delete(stale);
    }
    this.appendVote(provider, key, input.vote);

    const queued = this.queue(provider, input.vote, provenance, {
      reason: input.vote === 'down' && isDownReason(input.reason) ? input.reason : undefined,
      content: input.content,
    });
    this.scheduleWrite();
    return { ok: true, recorded: queued ? 'local-and-queued' : 'local' };
  }

  /**
   * The player's thumbs: set, change or take back this title's vote.
   *
   * A first vote goes through {@link rate}, so it is shared exactly as before.
   * Changing or taking one back is local only: the community already counted
   * the first, and a second row would count one viewer twice.
   */
  public setVote(
    input: { provider: string; work: string; vote: 'up' | 'down' | null; reason?: DownReason; content?: CommunityContentKind },
    provenance: Provenance = {}
  ): VoteResult {
    if (this.options.isPrivate()) return { ok: false, reason: 'private' };
    const provider = typeof input.provider === 'string' ? input.provider.trim() : '';
    const vote = input.vote;
    if (!provider || typeof input.work !== 'string' || !input.work || (vote !== 'up' && vote !== 'down' && vote !== null)) {
      return { ok: false, reason: 'invalid' };
    }
    const key = this.workKey(provider, input.work);
    const existing = this.rated.get(key);
    if (!existing) {
      if (vote === null) return { ok: true, vote: null, standing: this.standing(provider) };
      const result = this.rate({ provider, work: input.work, vote, reason: input.reason, content: input.content }, provenance);
      if (!result.ok) return { ok: false, reason: result.reason === 'private' ? 'private' : 'invalid' };
      return { ok: true, vote, standing: this.standing(provider) };
    }
    const entries = this.log.get(provider) ?? [];
    const index = entries.findIndex((entry) => entry.key === key);
    if (vote === null) {
      this.rated.delete(key);
      if (index >= 0) entries.splice(index, 1);
      if (!entries.length) this.log.delete(provider);
    } else if (existing.vote !== vote) {
      const at = this.now();
      this.rated.set(key, { vote, at });
      if (index >= 0) entries.splice(index, 1);
      this.appendVote(provider, key, vote, at);
    }
    this.scheduleWrite();
    return { ok: true, vote, standing: this.standing(provider) };
  }

  /** Forgets every thumb on one provider: its tier is neutral again. */
  public clearProvider(provider: string): ViewerStanding {
    for (const entry of this.log.get(provider) ?? []) if (entry.key) this.rated.delete(entry.key);
    this.log.delete(provider);
    this.scheduleWrite();
    return this.standing(provider);
  }

  /** Every thumb given to a title, for a backup; one without a title cannot be told apart. */
  public exportVotes(): { salt: string; votes: VoteRecord[] } {
    const votes = [...this.log].flatMap(([provider, entries]) =>
      entries.filter((entry) => entry.key).map((entry) => ({ provider, ...entry }))
    );
    return { salt: this.salt, votes };
  }

  /** The marks a backup's thumbs were made with; taken over only while there are none here. */
  public adoptMarks(salt: string): void {
    if (this.log.size > 0 || typeof salt !== 'string' || salt.length < 16) return;
    this.salt = salt;
    this.scheduleWrite();
  }

  /** Stores the thumbs a backup restore decided on. Nothing is shared by this. */
  public restoreVotes(votes: VoteRecord[]): void {
    for (const [provider, entries] of [...this.log]) {
      const untitled = entries.filter((entry) => !entry.key);
      if (untitled.length) this.log.set(provider, untitled);
      else this.log.delete(provider);
    }
    this.rated.clear();
    for (const { provider, key, vote, at } of [...votes].sort((a, b) => a.at - b.at)) {
      this.appendVote(provider, key, vote, at);
      this.rated.set(key, { vote, at });
    }
    this.scheduleWrite();
  }

  private appendVote(provider: string, key: string, vote: 'up' | 'down', at = this.now()): void {
    const entries = this.log.get(provider) ?? [];
    entries.push({ key, vote, at });
    if (entries.length > MAX_VOTES_PER_PROVIDER) entries.splice(0, entries.length - MAX_VOTES_PER_PROVIDER);
    this.log.set(provider, entries);
  }

  /** An inferred signal from the player (`engaged`, `abandoned`, `clip`). */
  public observeImplicit(provider: string, signal: ImplicitSignal, provenance: Provenance = {}, content?: CommunityContentKind): void {
    if (signal !== 'engaged' && signal !== 'abandoned' && signal !== 'clip') return;
    if (this.queue(provider, signal, provenance, { content })) this.scheduleWrite();
  }

  /**
   * A measured stage outcome, as `ProviderAnalytics` counted it. Only called
   * from its funnel, after its own filters (cancellations, the viewer's own
   * outage, runtime crashes and private sessions never get here).
   */
  public observeOutcome(
    provider: string,
    stage: 'search' | 'detail' | 'links' | 'playback' | 'download',
    outcome: 'success' | 'empty' | 'failure',
    provenance: Provenance = {}
  ): void {
    if (this.queue(provider, `${stage}_${outcome}` as CommunitySignal, provenance, {})) this.scheduleWrite();
  }

  private queue(
    provider: string,
    signal: CommunitySignal,
    provenance: Provenance,
    extra: { reason?: DownReason; content?: CommunityContentKind }
  ): boolean {
    if (!this.settings.share || !this.configured || this.options.isPrivate()) return false;
    const row = makeRow({
      provider,
      extension: provenance.extension,
      repository: provenance.repository,
      signal,
      reason: extra.reason,
      content: extra.content,
      at: this.now(),
    });
    if (!row) return false;
    addRow(this.pending, row);
    prunePending(this.pending, utcDay(this.now()));
    return true;
  }

  // --- settings --------------------------------------------------------------

  /**
   * Changes the viewer's choices. Turning sharing **off** drops everything
   * queued and replaces the installation id, so what was sent before can no
   * longer be joined to anything sent after.
   */
  public setSettings(next: Partial<CommunitySettings>): CommunitySettings {
    const wasSharing = this.settings.share;
    if (typeof next.share === 'boolean') this.settings.share = next.share;
    if (typeof next.useCommunity === 'boolean') this.settings.useCommunity = next.useCommunity;
    if (typeof next.asked === 'boolean') this.settings.asked = next.asked;
    if (next.share === true || next.share === false) this.settings.asked = true;
    if (wasSharing && !this.settings.share) {
      this.pending.clear();
      this.inflight = undefined;
      this.install = this.newId();
    }
    this.flushToDisk();
    return this.getSettings();
  }

  /** A new installation id; queued counts move to it. */
  public resetIdentity(): void {
    this.install = this.newId();
    this.inflight = undefined;
    this.flushToDisk();
  }

  /** Forgets the viewer's own votes and everything queued. Settings survive. */
  public resetLocal(): void {
    this.rated.clear();
    this.log.clear();
    this.pending.clear();
    this.inflight = undefined;
    this.flushToDisk();
  }

  // --- network -------------------------------------------------------------

  /**
   * Sends queued counts when it is time. Safe to call often: it returns at once
   * when there is nothing to do, a send is under way, it is too soon, or a
   * failure is being backed off.
   */
  public async send(force = false): Promise<void> {
    if (this.sending) return this.sending;
    const transport = this.options.transport;
    if (!transport || !this.settings.share || this.options.isPrivate()) return;
    const now = this.now();
    if (now < this.nextAttempt) return;
    if (!force && !this.inflight && this.lastSentAt && now - this.lastSentAt < SEND_INTERVAL_MS) return;
    if (!this.inflight && this.pending.size === 0) return;

    this.sending = (async () => {
      // Two batches at most per call; the rest waits for the next interval.
      for (let round = 0; round < 2; round++) {
        if (!this.inflight) {
          prunePending(this.pending, utcDay(now));
          const rows = takeRows(this.pending);
          if (rows.length === 0) break;
          for (const row of rows) this.pending.delete(rowKey(row));
          this.inflight = {
            schema: SCHEMA_VERSION,
            id: this.newId(),
            install: this.install,
            appVersion: this.options.appVersion,
            platform: this.options.platform,
            rows,
          };
          this.flushToDisk();
        }
        const batch = this.inflight;
        const result = await transport.submit(batch).catch(
          () => ({ ok: false, retry: true, reason: 'network' }) as const
        );
        // The viewer may have switched sharing off while the call was out.
        if (this.inflight !== batch) break;
        if (result.ok || !result.retry) {
          this.inflight = undefined;
          this.lastSentAt = this.now();
          this.lastError = result.ok ? undefined : result.reason;
          this.backoff = BACKOFF_START_MS;
          this.nextAttempt = 0;
          this.flushToDisk();
          if (!result.ok) break;
        } else {
          this.lastError = result.reason;
          this.nextAttempt = this.now() + this.backoff;
          this.backoff = Math.min(BACKOFF_MAX_MS, this.backoff * 2);
          this.scheduleWrite();
          break;
        }
      }
    })().finally(() => {
      this.sending = null;
    });
    return this.sending;
  }

  /** Refreshes the community aggregate when it is stale and wanted. */
  public async refreshRatings(force = false): Promise<void> {
    if (this.fetching) return this.fetching;
    const transport = this.options.transport;
    if (!transport || !this.settings.useCommunity) return;
    if (!force && this.ratingsFetchedAt && this.now() - this.ratingsFetchedAt < RATINGS_TTL_MS) return;
    this.fetching = transport
      .fetchRatings()
      .then((snapshot) => {
        this.ratings = snapshot;
        this.ratingsFetchedAt = this.now();
        this.scheduleWrite();
      })
      .catch((error) => {
        // Keep the last good copy; try again at the next interval.
        this.lastError = error instanceof Error ? error.message.slice(0, 120) : 'ratings unavailable';
        this.ratingsFetchedAt = this.now() - RATINGS_TTL_MS + 60 * 60 * 1000;
      })
      .finally(() => {
        this.fetching = null;
      });
    return this.fetching;
  }
}
