/**
 * Pure seek state machine and burst coalescer for responsive timeline navigation.
 *
 * Why this exists:
 *  - A single click or ±10s keypress on direct/HLS/DASH/mpv streams must
 *    dispatch immediately (0 ms) rather than waiting behind a blanket debounce.
 *  - Rapid consecutive keypresses (`→ → →`) and continuous scrubbing must
 *    accumulate deltas from the latest requested target and coalesce redundant
 *    backend dispatches so only the newest position is executed.
 *  - Live FFmpeg transcodes (`isConverted`) restart a child process on every
 *    seek, so those keep a short debounce to avoid spawning throwaway processes.
 *  - While a seek is in flight, stale pre-seek `timeupdate` / `time-pos`
 *    reports must not snap the timeline backward; once the engine reports a
 *    position near the target (or finishes seeking), tracking resumes at once.
 */

export type SeekMode = 'fast' | 'exact';

export const BURST_COALESCE_MS = 50;
export const TRANSCODE_DEBOUNCE_MS = 100;
export const SEEK_SETTLE_TIMEOUT_MS = 1500;
export const FAST_SEEK_DELTA_THRESHOLD = 5;

export interface SeekRequest {
  target: number;
  mode: SeekMode;
}

export interface SeekDispatchOptions {
  /** True when seeking restarts a live FFmpeg transcode (`?t=`). */
  isConverted: boolean;
  /** True during continuous slider drag (coalesced, keyframe-fast). */
  scrubbing?: boolean;
  /** Explicit precision override; defaults to `'fast'` for scrubbing/large jumps, `'exact'` otherwise. */
  mode?: SeekMode;
  /** Current known duration (0 or NaN if unknown). */
  duration: number;
  /** Current playback position when no pending seek is active. */
  currentPosition: number;
  /** Monotonic timestamp in ms (injectable for deterministic tests). */
  now?: number;
}

export interface SeekControllerCallbacks {
  onDisplayPosition: (target: number) => void;
  onCommit: (request: SeekRequest) => void;
}

export interface SeekDecision {
  target: number;
  mode: SeekMode;
  /** Delay in ms before committing (0 = dispatch synchronously now). */
  delayMs: number;
}

/**
 * Pure helper: decides whether an incoming engine position report should update
 * the visible timeline or be suppressed as a stale pre-seek frame.
 */
export function shouldAcceptEnginePosition(
  pendingTarget: number | null,
  pendingMode: SeekMode,
  pendingSinceMs: number,
  reportedPosition: number,
  nowMs: number,
  hasQueuedCommit: boolean
): { accept: boolean; clearPending: boolean } {
  if (pendingTarget === null) {
    return { accept: true, clearPending: false };
  }
  // Never snap back while a newer seek hasn't even been dispatched yet.
  if (hasQueuedCommit) {
    return { accept: false, clearPending: false };
  }
  const tolerance = pendingMode === 'fast' ? 2.5 : 0.75;
  if (Math.abs(reportedPosition - pendingTarget) <= tolerance) {
    return { accept: true, clearPending: true };
  }
  if (nowMs - pendingSinceMs >= SEEK_SETTLE_TIMEOUT_MS) {
    return { accept: true, clearPending: true };
  }
  return { accept: false, clearPending: false };
}

export class SeekController {
  private pendingTarget: number | null = null;
  private pendingMode: SeekMode = 'exact';
  private pendingSinceMs = 0;
  private lastDispatchMs = -Infinity;
  private queued: SeekRequest | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly callbacks: SeekControllerCallbacks;

  constructor(callbacks: SeekControllerCallbacks) {
    this.callbacks = callbacks;
  }

  public getPendingTarget(): number | null {
    return this.pendingTarget;
  }

  public hasQueuedCommit(): boolean {
    return this.queued !== null;
  }

  private clamp(time: number, duration: number): number {
    const maxDur = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
    return Math.max(0, Math.min(time, maxDur));
  }

  public seekTo(time: number, options: SeekDispatchOptions): SeekDecision {
    const now = options.now ?? Date.now();
    const target = this.clamp(time, options.duration);
    const mode: SeekMode = options.mode ?? (options.scrubbing ? 'fast' : 'exact');
    return this.schedule(target, mode, options.isConverted, Boolean(options.scrubbing), now);
  }

  public seekBy(delta: number, options: SeekDispatchOptions): SeekDecision {
    const now = options.now ?? Date.now();
    const base = this.pendingTarget ?? options.currentPosition;
    const target = this.clamp(base + delta, options.duration);
    const mode: SeekMode =
      options.mode ?? (Math.abs(delta) >= FAST_SEEK_DELTA_THRESHOLD ? 'fast' : 'exact');
    return this.schedule(target, mode, options.isConverted, Boolean(options.scrubbing), now);
  }

  private schedule(
    target: number,
    mode: SeekMode,
    isConverted: boolean,
    scrubbing: boolean,
    now: number
  ): SeekDecision {
    this.pendingTarget = target;
    this.pendingMode = mode;
    this.pendingSinceMs = now;
    this.callbacks.onDisplayPosition(target);

    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    let delayMs = 0;
    if (isConverted) {
      delayMs = TRANSCODE_DEBOUNCE_MS;
    } else if (scrubbing) {
      const elapsed = now - this.lastDispatchMs;
      delayMs = elapsed >= BURST_COALESCE_MS ? 0 : BURST_COALESCE_MS - elapsed;
    } else {
      const elapsed = now - this.lastDispatchMs;
      delayMs = elapsed >= BURST_COALESCE_MS ? 0 : BURST_COALESCE_MS - elapsed;
    }

    if (delayMs === 0) {
      this.queued = null;
      this.lastDispatchMs = now;
      this.pendingSinceMs = now;
      this.callbacks.onCommit({ target, mode });
      return { target, mode, delayMs: 0 };
    }

    this.queued = { target, mode };
    this.timer = setTimeout(() => {
      this.flush();
    }, delayMs);
    return { target, mode, delayMs };
  }

  /** Forces any queued seek to dispatch immediately (e.g. on slider pointer-up). */
  public flush(now = Date.now()): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.queued) return;
    const req = this.queued;
    this.queued = null;
    this.lastDispatchMs = now;
    this.pendingSinceMs = now;
    this.callbacks.onCommit(req);
  }

  /**
   * Called on incoming `timeupdate` / `mpv:update` positions.
   * Returns true if the caller should update displayed `currentTime` to `reportedPosition`.
   */
  public acceptEnginePosition(reportedPosition: number, now = Date.now()): boolean {
    const decision = shouldAcceptEnginePosition(
      this.pendingTarget,
      this.pendingMode,
      this.pendingSinceMs,
      reportedPosition,
      now,
      this.queued !== null
    );
    if (decision.clearPending) {
      this.pendingTarget = null;
    }
    return decision.accept;
  }

  /**
   * Called when the backend confirms a seek finished (`<video>` `seeked` event).
   * Ignored if a newer seek is still queued.
   */
  public onSeekSettled(actualPosition: number): boolean {
    if (this.queued !== null) return false;
    this.pendingTarget = null;
    this.callbacks.onDisplayPosition(actualPosition);
    return true;
  }

  /** Clears all pending timers and target state (on source switch or unmount). */
  public reset(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.queued = null;
    this.pendingTarget = null;
    this.lastDispatchMs = -Infinity;
  }
}
