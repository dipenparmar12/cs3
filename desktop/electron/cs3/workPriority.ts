/**
 * Context-aware foreground/background resource prioritisation.
 *
 * Extension updates, repository checks, and background cold-loads share the
 * machine's network sockets, CPU, and JVM sidecar with live user searches and
 * playback source discovery. Without a shared signal, a bulk extension update
 * (5–20 parallel downloads + DEX translations + JVM loads) saturates the same
 * resources a viewer waiting on Search or Play needs right now.
 *
 * This module owns one small, observable state: what the viewer is waiting on
 * right now, and how much background concurrency should run alongside it.
 *
 * - **Playback waiting / recovering (Critical/Highest)**: pause new background
 *   jobs and cold-loads while the viewer stares at a player spinner, bounded by
 *   {@link MAX_BACKGROUND_HOLD_MS} so background work never starves forever.
 * - **Foreground search / detail source discovery (High)**: cap background
 *   concurrency to 1 and pause serial cold-loads, keeping foreground responsive
 *   while letting background updates keep moving.
 * - **Active playback (Elevated → Stable)**: as playback settles and buffers
 *   healthily (30–60 s adaptive), gradually hand concurrency back to background
 *   operations; if playback stalls or fails over, re-escalate immediately.
 * - **Idle**: full configured background concurrency.
 *
 * Pure apart from optional timers so scheduling tests run without Electron.
 */

export type ForegroundTier =
  | 'idle'
  | 'playback-stable'
  | 'playback-active'
  | 'detail-discovery'
  | 'foreground-search'
  | 'playback-waiting';

const TIER_RANK: Record<ForegroundTier, number> = {
  idle: 0,
  'playback-stable': 1,
  'playback-active': 2,
  'detail-discovery': 3,
  'foreground-search': 4,
  'playback-waiting': 5,
};

/**
 * Longest a background queue is held at zero concurrency while the player is
 * waiting. Past this window one trickle slot opens so extension updates never
 * starve indefinitely even if a viewer stays in an extended search or retry.
 */
export const MAX_BACKGROUND_HOLD_MS = 15_000;

/**
 * Longest serial background work (cold-loads, warm-up) waits for foreground
 * searches or playback startup before yielding one step.
 */
export const MAX_SERIAL_YIELD_MS = 12_000;

export interface PriorityLease {
  /** Changes this lease's priority tier (no-op after release). */
  update(tier: ForegroundTier): void;
  /** Releases this lease (idempotent). */
  release(): void;
}

export interface PriorityMetrics {
  mode: ForegroundTier;
  activeLeases: number;
  backgroundHeldMs: number;
  trickleActive: boolean;
  backgroundYields: number;
  totalYieldMs: number;
  lastTransitionAt: number;
}

interface ActiveLease {
  id: number;
  tier: ForegroundTier;
  label?: string;
}

export class WorkPriorityCoordinator {
  private readonly now: () => number;
  private readonly holdMs: number;
  private readonly serialYieldMs: number;

  private nextId = 1;
  private leases = new Map<number, ActiveLease>();
  private listeners = new Set<() => void>();
  private serialWaiters = new Set<() => void>();

  private currentMode: ForegroundTier = 'idle';
  private holdStartedAt: number | null = null;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTransitionAt = 0;
  private backgroundYields = 0;
  private totalYieldMs = 0;

  constructor(options: { now?: () => number; holdMs?: number; serialYieldMs?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.holdMs = options.holdMs ?? MAX_BACKGROUND_HOLD_MS;
    this.serialYieldMs = options.serialYieldMs ?? MAX_SERIAL_YIELD_MS;
    this.lastTransitionAt = this.now();
  }

  /** Claims a foreground priority tier until `release()` is called. */
  public enter(tier: ForegroundTier, label?: string): PriorityLease {
    const id = this.nextId++;
    const entry: ActiveLease = { id, tier, label };
    this.leases.set(id, entry);
    this.recompute();
    let released = false;
    return {
      update: (nextTier: ForegroundTier) => {
        if (released || entry.tier === nextTier) return;
        entry.tier = nextTier;
        this.recompute();
      },
      release: () => {
        if (released) return;
        released = true;
        this.leases.delete(id);
        this.recompute();
      },
    };
  }

  /** Highest currently active foreground tier, or `'idle'`. */
  public mode(): ForegroundTier {
    return this.currentMode;
  }

  /** True when the player is waiting to start/recover or a foreground search is active. */
  public isForegroundBusy(): boolean {
    return TIER_RANK[this.currentMode] >= TIER_RANK['detail-discovery'];
  }

  /**
   * Adaptive background concurrency derived from the user's configured limit.
   * Always returns an integer in `[0, configured]`.
   */
  public effectiveBackgroundConcurrency(configured: number): number {
    const cap = Math.max(1, Math.floor(Number.isFinite(configured) ? configured : 1));
    switch (this.currentMode) {
      case 'idle':
        return cap;
      case 'playback-stable':
        return Math.max(1, Math.ceil(cap * 0.6));
      case 'playback-active':
        return Math.max(1, Math.ceil(cap * 0.4));
      case 'detail-discovery':
      case 'foreground-search':
        return 1;
      case 'playback-waiting':
        return this.isTrickleActive() ? 1 : 0;
    }
  }

  /** True while background queues are completely paused (0 slots) for playback startup. */
  public isBackgroundHeld(): boolean {
    return this.effectiveBackgroundConcurrency(1) === 0;
  }

  /**
   * Subscribes to priority or anti-starvation changes. Background queues call
   * `pump()` here so work resumes the moment foreground demand eases.
   */
  public onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Pauses serial background work (cold-loads, warm-up, background prefetches)
   * while high-priority foreground work is running, bounded by `serialYieldMs`
   * so background progress cannot starve indefinitely.
   */
  public async waitForBackgroundTurn(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted || !this.isForegroundBusy()) return;
    this.backgroundYields += 1;
    const started = this.now();
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
        this.serialWaiters.delete(wakeIfReady);
        this.totalYieldMs += Math.max(0, this.now() - started);
        resolve();
      };
      const wakeIfReady = () => {
        if (!this.isForegroundBusy()) done();
      };
      const timer = setTimeout(done, this.serialYieldMs);
      timer.unref?.();
      this.serialWaiters.add(wakeIfReady);
      signal?.addEventListener('abort', done, { once: true });
    });
  }

  /** Observable counters for diagnostics and verification. */
  public metrics(): PriorityMetrics {
    const heldMs = this.holdStartedAt === null ? 0 : Math.max(0, this.now() - this.holdStartedAt);
    return {
      mode: this.currentMode,
      activeLeases: this.leases.size,
      backgroundHeldMs: heldMs,
      trickleActive: this.isTrickleActive(),
      backgroundYields: this.backgroundYields,
      totalYieldMs: this.totalYieldMs,
      lastTransitionAt: this.lastTransitionAt,
    };
  }

  /** Releases pending timers on shutdown. */
  public dispose(): void {
    if (this.holdTimer) {
      clearTimeout(this.holdTimer);
      this.holdTimer = null;
    }
    this.leases.clear();
    this.currentMode = 'idle';
    this.holdStartedAt = null;
    for (const wake of [...this.serialWaiters]) wake();
  }

  private isTrickleActive(): boolean {
    if (this.currentMode !== 'playback-waiting' || this.holdStartedAt === null) return false;
    return this.now() - this.holdStartedAt >= this.holdMs;
  }

  private recompute(): void {
    let highest: ForegroundTier = 'idle';
    for (const lease of this.leases.values()) {
      if (TIER_RANK[lease.tier] > TIER_RANK[highest]) highest = lease.tier;
    }
    if (highest === this.currentMode) return;

    this.currentMode = highest;
    this.lastTransitionAt = this.now();

    if (highest === 'playback-waiting') {
      if (this.holdStartedAt === null) {
        this.holdStartedAt = this.now();
        this.armHoldTimer();
      }
    } else {
      this.holdStartedAt = null;
      if (this.holdTimer) {
        clearTimeout(this.holdTimer);
        this.holdTimer = null;
      }
    }

    if (!this.isForegroundBusy()) {
      for (const wake of [...this.serialWaiters]) wake();
    }
    this.notify();
  }

  private armHoldTimer(): void {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      if (this.currentMode === 'playback-waiting') this.notify();
    }, this.holdMs);
    this.holdTimer.unref?.();
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch {
        // A failing listener must not prevent other queues from waking.
      }
    }
  }
}

/**
 * Adaptive stability duration (30–60 s) before an actively playing stream is
 * considered stable enough to hand most background capacity back.
 *
 * Clean startup with healthy buffering settles in 30 s; early buffer stalls
 * extend the observation window up to 60 s so playback stays protected until
 * the stream genuinely holds steady.
 */
export const MIN_STABLE_PLAYBACK_MS = 30_000;
export const MAX_STABLE_PLAYBACK_MS = 60_000;

export function stablePlaybackWindowMs(input: {
  stallsCount: number;
  bufferedSeconds?: number;
  underrunDetected?: boolean;
}): number {
  if (input.underrunDetected) return MAX_STABLE_PLAYBACK_MS;
  const stallPenalty = Math.min(30_000, Math.max(0, input.stallsCount) * 10_000);
  const lowBufferPenalty =
    input.bufferedSeconds !== undefined && input.bufferedSeconds < 5 ? 10_000 : 0;
  return Math.min(MAX_STABLE_PLAYBACK_MS, MIN_STABLE_PLAYBACK_MS + stallPenalty + lowBufferPenalty);
}

/**
 * Whether a playing stream with the given health metrics has reached stable
 * playback and may lower additional background discovery / release priority.
 */
export function isPlaybackStable(input: {
  playedSinceMs: number;
  now: number;
  stallsCount: number;
  lastStallAt?: number;
  bufferedSeconds?: number;
  underrunDetected?: boolean;
}): boolean {
  if (input.underrunDetected) return false;
  const windowMs = stablePlaybackWindowMs(input);
  const healthySince = Math.max(input.playedSinceMs, input.lastStallAt ?? 0);
  return input.now - healthySince >= windowMs;
}
