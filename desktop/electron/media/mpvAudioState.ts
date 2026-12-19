/**
 * The volume, mute and speed the native engine reports, as last *known* rather
 * than as last observed.
 *
 * Issue #52: playback started at zero volume, sometimes. The renderer adopts the
 * level on every mpv snapshot (mpv's own window is a second controller), so a
 * snapshot that reports 0 sets the slider to 0, and the debounced preference
 * write then saves 0 as the viewer's chosen level. The next film is launched
 * with `--volume=0`, and from then on it is silent every time.
 *
 * The snapshot reported 0 whenever mpv had not told us the level *in this
 * session*, because `MpvEngine.properties` is cleared on every `loadfile`, on
 * every process exit, and a missing number reads as 0. Three ways that happened:
 *
 *  - **Reused process.** mpv only sends a `property-change` when a value
 *    changes. Volume does not change between files, so after the clear it was
 *    never reported again and the whole next episode said 0.
 *  - **Fresh process.** mpv's first observation of each property arrives a
 *    moment after `observe_property` returns, and `open` clears the map right
 *    after launch. If the observation landed first it was wiped, with the same
 *    result. That race is why it was "sometimes".
 *  - **mpv closed from its own window.** The exit path tears down (clearing the
 *    map) and emits `ended`, carrying 0.
 *
 * Mute had the same hole (reported as unmuted, so a remembered mute was lost)
 * and so did speed (reported as 1×).
 *
 * The fix is to remember the levels independently of the per-session map: every
 * value we ask mpv for, and every value mpv reports, updates this record, and the
 * snapshot reads from it. A clear then loses nothing that is still true.
 */

export interface MpvAudio {
  /** mpv's scale, 0–100. */
  volume: number;
  muted: boolean;
  speed: number;
}

/** What mpv starts with when it is given no `--volume`, `--mute` or `--speed`. */
export const MPV_DEFAULT_AUDIO: Readonly<MpvAudio> = { volume: 100, muted: false, speed: 1 };

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Folds one `property-change` frame in.
 *
 * Anything that is not a usable value is ignored rather than adopted: mpv sends
 * `null` data for a property that is momentarily unavailable, and "unavailable"
 * is not "zero".
 */
export function rememberObserved(known: MpvAudio, name: string, value: unknown): MpvAudio {
  if (name === 'volume' && finiteNumber(value) && value >= 0) return { ...known, volume: value };
  if (name === 'mute' && typeof value === 'boolean') return { ...known, muted: value };
  if (name === 'speed' && finiteNumber(value) && value > 0) return { ...known, speed: value };
  return known;
}

/**
 * Folds in what we just asked mpv for: launch arguments, per-file `loadfile`
 * options, or a setter.
 *
 * Fields left undefined were not asked for and keep their value. mpv reports
 * the change back as an observation, which then confirms (or corrects) it; until
 * it does, the request is the best thing known.
 */
export function rememberRequested(known: MpvAudio, request: Partial<MpvAudio>): MpvAudio {
  const next = { ...known };
  if (finiteNumber(request.volume) && request.volume >= 0) next.volume = request.volume;
  if (typeof request.muted === 'boolean') next.muted = request.muted;
  if (finiteNumber(request.speed) && request.speed > 0) next.speed = request.speed;
  return next;
}

/**
 * Levels a newly launched process starts with.
 *
 * A fresh mpv knows nothing of the old one, so anything not passed on its
 * command line is mpv's own default, not the previous process's level.
 */
export function audioAtLaunch(request: Partial<MpvAudio>): MpvAudio {
  return rememberRequested({ ...MPV_DEFAULT_AUDIO }, request);
}
