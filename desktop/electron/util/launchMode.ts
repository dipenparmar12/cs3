/**
 * Launch-mode classification and one-shot lazy streaming activation.
 *
 * When CloudStream Desktop is opened directly on a local video, audio file,
 * playlist, or media folder (e.g. via Windows "Open with", Explorer's "Play
 * with CloudStream 3 Desktop", or CLI arguments), the process boots in
 * `'standalone-media'` mode:
 *
 * - Media playback essentials (window, MediaProxy, ffprobe/mpv probes) run
 *   immediately for minimal time-to-first-frame.
 * - Streaming-ecosystem services (JVM sidecar warm-up, extension bootstrap &
 *   updater, WebTorrent/DHT, repository listings, download queue startup, and
 *   Home screen catalogue fetches) remain dormant until the viewer actually
 *   leaves local playback or requests a streaming feature.
 * - Calling {@link LaunchModeController.promoteToStreaming} activates every
 *   deferred service exactly once, seamlessly promoting the session to full
 *   streaming mode with zero restart.
 */
import { SHARE_SCHEME } from '../../src/utils/shareLink.ts';

export type LaunchMode = 'streaming' | 'standalone-media';

const SHARE_RE = new RegExp(`^${SHARE_SCHEME}://`, 'i');

/**
 * True when a launch argument represents local standalone media (a video,
 * audio file, playlist, or media folder) rather than a torrent, magnet, or
 * streaming share link.
 */
export function isStandaloneMediaTarget(target: string): boolean {
  const trimmed = target.trim();
  if (!trimmed) return false;
  if (/^magnet:\?/i.test(trimmed)) return false;
  if (SHARE_RE.test(trimmed)) return false;
  if (/\.torrent$/i.test(trimmed)) return false;
  return true;
}

/**
 * Decides initial launch mode from openable launch targets.
 *
 * Empty launch args (normal app icon launch) or any torrent/magnet/share link
 * start in `'streaming'` mode. One or more local media files/folders/playlists
 * start in `'standalone-media'` mode for fastest possible startup.
 */
export function classifyLaunchMode(targets: readonly string[], forceStreaming = false): LaunchMode {
  if (forceStreaming || targets.length === 0) return 'streaming';
  return targets.every(isStandaloneMediaTarget) ? 'standalone-media' : 'streaming';
}

export class LaunchModeController {
  private currentMode: LaunchMode;
  private activated: boolean;
  private readonly activators: Array<() => void> = [];
  private readonly onError?: (error: unknown) => void;

  constructor(initialMode: LaunchMode, onError?: (error: unknown) => void) {
    this.currentMode = initialMode;
    this.activated = initialMode === 'streaming';
    this.onError = onError;
  }

  public get mode(): LaunchMode {
    return this.currentMode;
  }

  public get isStandalone(): boolean {
    return this.currentMode === 'standalone-media';
  }

  public get streamingActivated(): boolean {
    return this.activated;
  }

  public get deferredCount(): number {
    return this.activators.length;
  }

  /**
   * Registers work that belongs to the streaming ecosystem.
   *
   * Runs immediately if the app is already in streaming mode; otherwise queued
   * and executed once when {@link promoteToStreaming} is called.
   */
  public registerStreamingActivator(activator: () => void): void {
    if (this.activated) {
      this.runSafe(activator);
      return;
    }
    this.activators.push(activator);
  }

  /**
   * Promotes a `'standalone-media'` launch into full `'streaming'` mode.
   * Idempotent: returns `true` only on the first transition that runs deferred work.
   */
  public promoteToStreaming(): boolean {
    if (this.activated) return false;
    this.currentMode = 'streaming';
    this.activated = true;
    const pending = this.activators.splice(0, this.activators.length);
    for (const activator of pending) {
      this.runSafe(activator);
    }
    return true;
  }

  private runSafe(fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.onError?.(error);
    }
  }
}
