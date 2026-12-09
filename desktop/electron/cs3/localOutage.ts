import type { FailureKind } from '../../src/types/analytics';

/**
 * Whether a `network` failure is the viewer's connection rather than the
 * provider's (AUDIT-0029).
 *
 * Offline, every provider fails with `ENOTFOUND` or `ERR_INTERNET_DISCONNECTED`.
 * Scored, that moved the persisted ranking against every one of them, and two
 * searches with the Wi-Fi down put every provider on a cooldown, so the first
 * searches after reconnecting came back thin with nothing to say why.
 *
 * Two signals, because neither is enough alone:
 * - the system says it is offline (`net.isOnline()` false is a strong signal;
 *   true proves nothing: a captive portal or a dead router is "online");
 * - several providers failed on the network within a few seconds of each
 *   other, which one dead site cannot cause.
 *
 * The first failures of a burst are still counted before it is recognised; a
 * provider needs more than one before anything (cooldown, ranking) moves.
 * Pure but for the injected checks; tested in `localOutage.test.mts`.
 */

const BURST_WINDOW_MS = 15_000;
const BURST_PROVIDERS = 3;

export class LocalOutage {
  private online: () => boolean;
  private readonly now: () => number;
  /** Provider → when it last failed on the network. */
  private readonly recent = new Map<string, number>();

  constructor(online: () => boolean = () => true, now: () => number = Date.now) {
    this.online = online;
    this.now = now;
  }

  /** The system's own view; set once Electron's `net` is ready. */
  setOnlineCheck(online: () => boolean): void {
    this.online = online;
  }

  /** Notes a failure; true when it must not count against the provider. */
  excuses(provider: string, kind: FailureKind): boolean {
    if (kind !== 'network') return false;
    let online = true;
    try {
      online = this.online();
    } catch {
      // No answer is not evidence of being offline.
    }
    if (!online) return true;
    const at = this.now();
    this.recent.set(provider, at);
    for (const [name, when] of this.recent) {
      if (at - when > BURST_WINDOW_MS) this.recent.delete(name);
    }
    return this.recent.size >= BURST_PROVIDERS;
  }
}

/** The app's one instance: ranking and cooldown must agree on what an outage is. */
export const localOutage = new LocalOutage();
