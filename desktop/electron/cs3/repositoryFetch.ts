/**
 * Fast repository resolution, in-flight request deduplication, short-lived
 * response caching, and bounded-concurrency batch execution.
 *
 * Pure and Electron-free so every policy is directly unit-tested.
 */

export interface ProbeOptions {
  /** Maximum candidate URLs probed in parallel per wave. Default 6. */
  concurrency?: number;
}

/**
 * Probes candidate repository document URLs in bounded parallel waves and
 * aborts the remaining probes in a wave as soon as a valid document lands.
 *
 * Returns the first valid `{ url, document }` found, or `null` if every
 * candidate failed or returned null.
 */
export async function probeRepositoryCandidates<T>(
  candidates: readonly string[],
  probe: (url: string, signal: AbortSignal) => Promise<T | null>,
  options: ProbeOptions = {}
): Promise<{ url: string; document: T } | null> {
  if (candidates.length === 0) return null;
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? 6));

  for (let offset = 0; offset < candidates.length; offset += concurrency) {
    const wave = candidates.slice(offset, offset + concurrency);
    const controller = new AbortController();
    const winner = await new Promise<{ url: string; document: T } | null>((resolve) => {
      let settled = false;
      let remaining = wave.length;

      const finish = (hit: { url: string; document: T } | null) => {
        if (settled) return;
        settled = true;
        if (hit) controller.abort();
        resolve(hit);
      };

      for (const candidate of wave) {
        void Promise.resolve()
          .then(() => probe(candidate, controller.signal))
          .then(
            (document) => {
              if (!settled && document !== null) {
                finish({ url: candidate, document });
                return;
              }
              remaining -= 1;
              if (remaining === 0) finish(null);
            },
            () => {
              remaining -= 1;
              if (remaining === 0) finish(null);
            }
          );
      }
    });

    if (winner) return winner;
  }

  return null;
}

/**
 * Runs an async worker across `items` with at most `concurrency` executions in
 * flight, preserving input order in the returned `PromiseSettledResult` array.
 */
export async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<Array<PromiseSettledResult<R>>> {
  const results: Array<PromiseSettledResult<R>> = new Array(items.length);
  if (items.length === 0) return results;

  const limit = Math.max(1, Math.min(Math.floor(concurrency), items.length));
  let cursor = 0;

  const runners = Array.from({ length: limit }, async () => {
    while (cursor < items.length) {
      const index = cursor++;
      try {
        const value = await worker(items[index], index);
        results[index] = { status: 'fulfilled', value };
      } catch (reason) {
        results[index] = { status: 'rejected', reason };
      }
    }
  });

  await Promise.all(runners);
  return results;
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Deduplicates concurrent repository fetches and serves fresh responses from
 * memory for a short window so update checks, directory syncs, and bulk
 * installs never re-download the same `repo.json` and `pluginLists` N times.
 */
export class RepositoryFetchCache<T> {
  private readonly ttlMs: number;
  private readonly now: () => number;
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly inFlight = new Map<string, Promise<T>>();
  private readonly resolvedUrls = new Map<string, string>();

  constructor(options: { ttlMs?: number; now?: () => number } = {}) {
    this.ttlMs = options.ttlMs ?? 30_000;
    this.now = options.now ?? Date.now;
  }

  /** Returns the previously resolved raw URL for a project page, or the input URL. */
  public resolveAlias(url: string): string {
    return this.resolvedUrls.get(url) ?? url;
  }

  public rememberAlias(requestedUrl: string, resolvedUrl: string): void {
    if (requestedUrl && resolvedUrl && requestedUrl !== resolvedUrl) {
      this.resolvedUrls.set(requestedUrl, resolvedUrl);
    }
  }

  public forgetAlias(requestedUrl: string): void {
    this.resolvedUrls.delete(requestedUrl);
  }

  /**
   * Returns a cached fresh listing, joins an in-flight fetch for the same URL,
   * or executes `loader` and caches its successful result under both the
   * requested URL and its resolved repository URL.
   */
  public getOrFetch(
    url: string,
    loader: () => Promise<T>,
    resolvedUrlOf: (value: T) => string,
    options: { fresh?: boolean } = {}
  ): Promise<T> {
    const key = url.trim();
    const alias = this.resolvedUrls.get(key);

    if (!options.fresh) {
      const cached = this.peekFresh(key) ?? (alias ? this.peekFresh(alias) : null);
      if (cached !== null) return Promise.resolve(cached);
    }

    const pending = this.inFlight.get(key) ?? (alias ? this.inFlight.get(alias) : undefined);
    if (pending) return pending;

    const promise = loader().then((value) => {
      const resolvedUrl = resolvedUrlOf(value);
      const entry: CacheEntry<T> = { value, expiresAt: this.now() + this.ttlMs };
      this.entries.set(key, entry);
      if (resolvedUrl && resolvedUrl !== key) {
        this.entries.set(resolvedUrl, entry);
        this.resolvedUrls.set(key, resolvedUrl);
      }
      return value;
    });

    this.inFlight.set(key, promise);
    void promise.then(
      () => {
        this.inFlight.delete(key);
      },
      () => {
        this.inFlight.delete(key);
      }
    );
    return promise;
  }

  public clear(): void {
    this.entries.clear();
    this.resolvedUrls.clear();
  }

  private peekFresh(key: string): T | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() >= entry.expiresAt) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }
}
