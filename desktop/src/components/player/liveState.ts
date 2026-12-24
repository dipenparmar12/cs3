/**
 * What a broadcast that never ends lets the viewer do.
 *
 * Whether a stream is live is the stream's own answer (its HLS playlist or DASH
 * manifest). The page's word counts only where the stream says nothing, and a
 * missing length alone is never proof (issue #95 §4).
 */
export function isLiveStream(streamSays: boolean | null, pageSays: boolean, lengthSeconds?: number): boolean {
  return streamSays ?? (pageSays && !(lengthSeconds && lengthSeconds > 0));
}

/** The part of a broadcast that can still be played, on the player's own clock. */
export interface LiveWindow {
  start: number;
  /** The newest moment that plays without waiting. */
  edge: number;
}

/** Less than this is the player's own buffer, not something to rewind in. */
const MIN_REWIND_SECONDS = 30;
/** Below this the viewer is at the live edge as far as anyone can tell. */
const BEHIND_SECONDS = 15;

/** The window worth a timeline, or null. */
export function rewindable(window: LiveWindow | null): LiveWindow | null {
  return window && window.edge - window.start >= MIN_REWIND_SECONDS ? window : null;
}

/** Whole seconds behind the broadcast; 0 at the live edge. `pausedSeconds` answers where there is no window. */
export function secondsBehind(window: LiveWindow | null, at: number, pausedSeconds: number): number {
  const behind = Math.round(window ? window.edge - at : pausedSeconds);
  return behind >= BEHIND_SECONDS ? behind : 0;
}

/** The waits before one stream is opened again; after the last, the channel's next stream is tried. Together they outlast a short outage. */
const RECONNECT_WAITS_MS = [0, 5_000, 15_000];
/** Breaks further apart than this are separate troubles. */
const TROUBLE_WINDOW_MS = 2 * 60_000;

/** How long to wait before opening the same stream again, given when it broke before; null to give it up. */
export function reconnects(earlier: readonly number[], now: number): { waitMs: number | null; breaks: number[] } {
  const recent = earlier.filter((at) => now - at < TROUBLE_WINDOW_MS);
  return { waitMs: RECONNECT_WAITS_MS[recent.length] ?? null, breaks: [...recent, now] };
}
