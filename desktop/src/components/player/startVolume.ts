/**
 * The volume a video starts at (issue #52).
 *
 * Two choices, picked in Settings ▸ Player:
 *
 *  - `last` (default): the volume and mute the viewer left the last video on.
 *  - `muted`: every video starts muted, at the last volume, so unmuting brings
 *    back the level they had rather than silence or full blast.
 *
 * Pure so the main process (which sanitises what is stored) and the player
 * (which applies it) read the same rule.
 */

export type StartVolume = 'last' | 'muted';

export const DEFAULT_START_VOLUME: StartVolume = 'last';

/** Unity, which is what a fresh install starts at. */
export const DEFAULT_VOLUME = 1;

export function sanitizeStartVolume(value: unknown): StartVolume {
  return value === 'muted' ? 'muted' : DEFAULT_START_VOLUME;
}

/**
 * A stored 0–1 volume, made safe to hand to `HTMLMediaElement.volume`.
 *
 * Unreadable values fall back to the default level, not to 0. A hand-edited or
 * half-written datastore must not be what makes every video silent: silence
 * looks exactly like the audio failing, which is the bug this file is about.
 * A stored 0 is a real choice and is kept.
 */
export function sanitizeStoredVolume(value: unknown): number {
  const volume = typeof value === 'number' ? value : Number(value);
  if (value === null || value === undefined || value === '' || !Number.isFinite(volume)) {
    return DEFAULT_VOLUME;
  }
  return Math.max(0, Math.min(1, volume));
}

export interface StoredAudio {
  volume: unknown;
  muted: unknown;
  startVolume?: unknown;
}

/** What the player starts at, from what is stored. */
export function startingAudio(stored: StoredAudio): { volume: number; muted: boolean } {
  const volume = sanitizeStoredVolume(stored.volume);
  const muted = stored.muted === true;
  if (sanitizeStartVolume(stored.startVolume) === 'muted') return { volume, muted: true };
  return { volume, muted };
}
