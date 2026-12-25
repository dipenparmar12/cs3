/**
 * Whether this computer is keeping up with the film, judged from dropped frames.
 *
 * mpv's default scaling and HDR analysis are chosen for a real graphics card.
 * Measured on 4K 10-bit HEVC with drawing done without one: 6.5 fps with the
 * defaults, 30 (HDR) and 44 (SDR) with mpv's own `fast` values, while decoding
 * ran at 80. So a stuttering 4K film is usually the drawing, and drawing less
 * carefully is what fixes it.
 *
 * Judged from what happened rather than from the graphics card's name: a table
 * of cards is out of date the day it is written.
 */

/** Long enough that one busy moment is not a verdict, short enough to act before it annoys. */
const WINDOW_MS = 2000;
/** Opening, seeking and resuming always drop a few. */
const SETTLE_MS = 1500;
/** One frame in twelve is visible as stutter on a pan. */
const TOO_MANY = 1 / 12;
/** Consecutive bad windows before anything changes. */
const BAD_WINDOWS = 2;

export interface PlaybackSample {
  /** A clock in milliseconds. */
  now: number;
  playing: boolean;
  /** mpv's running count for this file. */
  dropped: number;
  /** Frames a second the film asks for, speed included; 0 when unknown. */
  fps: number;
}

export class DropWatch {
  private quietUntil = -1;
  private window: { since: number; dropped: number } | null = null;
  private bad = 0;
  private good = 0;

  /** The film was opened, sought, paused or changed: what came before says nothing about what follows. */
  public restart(now: number): void {
    this.quietUntil = now + SETTLE_MS;
    this.window = null;
    this.bad = 0;
    this.good = 0;
  }

  public sample({ now, playing, dropped, fps }: PlaybackSample): 'falling-behind' | 'smooth' | null {
    if (!playing || fps <= 0) {
      this.restart(now);
      return null;
    }
    if (now < this.quietUntil) return null;
    // A lower count is a new count: mpv starts again when it reopens its output.
    if (!this.window || dropped < this.window.dropped) {
      this.window = { since: now, dropped };
      return null;
    }
    const elapsed = now - this.window.since;
    if (elapsed < WINDOW_MS) return null;

    const share = (dropped - this.window.dropped) / ((fps * elapsed) / 1000);
    this.window = { since: now, dropped };
    this.bad = share > TOO_MANY ? this.bad + 1 : 0;
    this.good = share > TOO_MANY ? 0 : this.good + 1;
    if (this.bad >= BAD_WINDOWS) return 'falling-behind';
    return this.good >= BAD_WINDOWS ? 'smooth' : null;
  }
}
