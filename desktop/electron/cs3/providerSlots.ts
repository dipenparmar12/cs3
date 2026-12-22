/**
 * How many requests one provider may have in flight (Content Validation PRD
 * §10.1: per-provider concurrency, no bursts from background work).
 *
 * The global caps (8 searches at once, the JVM's two lanes) say nothing about
 * one host: a streaming-service page asked one provider for 18 catalogue rows
 * at once, and a burst like that is what earns the rate limit the next search
 * then runs into. Background work (search, catalogue rows, prefetched links)
 * waits for a slot, first come first served. Urgent work (a page being opened,
 * a Play press) takes a slot at once even over the limit, so a viewer's press
 * never queues behind the app's own traffic; it still counts, so background
 * work waits until it is done. Pure apart from the promises.
 */
export const DEFAULT_PROVIDER_SLOTS = 4;

interface Waiter {
  start: () => void;
  urgent: boolean;
  /** Ahead of every ordinary waiter: urgent, or `front`. */
  ahead: boolean;
}

export class ProviderSlots {
  private readonly active = new Map<string, number>();
  private readonly waiting = new Map<string, Waiter[]>();
  private readonly limit: () => number;
  private readonly extra: number;

  /**
   * `extra` is how far over the limit urgent work may go. Past that it waits
   * too, ahead of the rest: one title can ask for a dozen browser pages.
   */
  constructor(limit: number | (() => number) = DEFAULT_PROVIDER_SLOTS, extra = Infinity) {
    this.limit = typeof limit === 'number' ? () => limit : limit;
    this.extra = extra;
  }

  private room(urgent: boolean): number {
    return this.limit() + (urgent ? this.extra : 0);
  }

  /**
   * `front` waits like anyone else but ahead of every ordinary waiter: the
   * search the viewer is looking at, while others run in the Searches window.
   * Front waiters keep their own order among themselves.
   */
  async run<T>(provider: string, work: () => Promise<T>, options: { urgent?: boolean; front?: boolean } = {}): Promise<T> {
    const urgent = Boolean(options.urgent);
    if (this.inFlight(provider) < this.room(urgent)) {
      this.active.set(provider, this.inFlight(provider) + 1);
    } else {
      // Resolved by `release`, which has already counted this caller in.
      await new Promise<void>((start) => {
        const queue = this.waiting.get(provider) ?? [];
        const entry = { start, urgent, ahead: urgent || Boolean(options.front) };
        const at = entry.ahead ? queue.findIndex((waiter) => !waiter.ahead) : -1;
        queue.splice(at === -1 ? queue.length : at, 0, entry);
        this.waiting.set(provider, queue);
      });
    }
    try {
      return await work();
    } finally {
      this.release(provider);
    }
  }

  inFlight(provider: string): number {
    return this.active.get(provider) ?? 0;
  }

  queued(provider: string): number {
    return this.waiting.get(provider)?.length ?? 0;
  }

  private release(provider: string): void {
    let count = this.inFlight(provider) - 1;
    const queue = this.waiting.get(provider);
    while (queue?.length && count < this.room(queue[0].urgent)) {
      count++;
      queue.shift()!.start();
    }
    if (!queue?.length) this.waiting.delete(provider);
    if (count > 0) this.active.set(provider, count);
    else this.active.delete(provider);
  }
}
