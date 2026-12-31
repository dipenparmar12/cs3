import fs from 'fs';

import { JsonFileStore } from '../util/jsonFileStore.ts';

/**
 * What each installed archive registered, remembered between launches.
 *
 * ## The measurement this exists for
 *
 * Loading every installed plugin into the JVM took **66.8 seconds** on the
 * development machine's real 124-archive install, and it happened on the first
 * search of *every* launch. Where that time goes was measured rather than
 * guessed, and the answer ruled out all the obvious fixes:
 *
 * | Experiment | Result |
 * |---|---|
 * | `inspect` (DEX translate + linkage analysis) across all 124 | **1.4s** — so translation is not the cost, and caching it buys nothing |
 * | Load all 124, unload all, load all again in the same JVM | 57.1s, then **2.4s** — so it is JVM class loading of the shared runtime, not plugin logic and not network |
 * | Load all 124 with 8 concurrent RPCs | 43.5s — a 1.4x saving, and **176 providers attributed to the wrong extension** (see `PluginHost.registrationLock`) |
 *
 * The second row is the important one. The cost is demand-driven loading of the
 * 56-jar runtime classpath — jsoup, ktor, jackson, coroutines — spread across
 * the plugins that first touch each part. It is paid once per JVM process and
 * cannot be made much cheaper; the third row says it cannot safely be made much
 * more parallel either.
 *
 * So the fix is not to make the load faster. It is to **stop doing it before
 * anyone has asked for anything**.
 *
 * ## What this changes
 *
 * Almost everything the app does with providers needs only their *descriptions*
 * — the search scope picker, the extensions tree, the enable/disable cascade,
 * `cs3ext://` addressing, provenance, the adult gate. None of that needs a live
 * JVM object; it needs a name, a language and a list of content types. Those
 * are a deterministic function of the archive, so they are written down here
 * after the first real load and read back instantly on every launch after.
 *
 * A plugin is then only loaded into the JVM when one of its providers is
 * actually *called*, which is a handful per search rather than all 124.
 *
 * ## Why the key is size + mtime rather than a content hash
 *
 * An archive only ever changes by being rewritten: `installPlugin` renames a
 * freshly downloaded temp file over the target, so the mtime moves on every
 * install and every update. Hashing 124 files would be about 6 MB of reads to
 * learn the same thing `stat` already answered — and this runs on the launch
 * path, which is the one thing this module exists to keep short.
 *
 * The runtime generation is part of the key for a different reason: the shim
 * and the bridge decide what a plugin *can* register, so a runtime upgrade can
 * legitimately change the answer for an archive whose bytes never moved. That
 * is the same argument `RuntimeProvisioner` makes for dropping translations
 * when the sidecar changes, and it fails the same way if skipped — a cached
 * claim outliving the thing that produced it.
 *
 * ## What a cached row is, and is not
 *
 * It is a claim that *this archive, under this runtime, registered these
 * providers last time it was loaded*. It is not a claim that loading will
 * succeed now: a site can change, an extension can start throwing in its own
 * `load()`. When activation later fails, the row is withdrawn and the failure
 * is reported through the existing `runtimeReports` path, so a provider that
 * has gone away is explained rather than merely missing —
 * `PluginManager.explainMissingProvider` already handles exactly this case for
 * bookmarks and cached sources that outlive their extension.
 */

/** A provider as the app addresses it, with no live JVM object behind it. */
export interface CachedProvider {
  name: string;
  mainUrl?: string;
  lang?: string;
  hasMainPage: boolean;
  hasQuickSearch: boolean;
  supportedTypes: string[];
}

interface RegistryEntry {
  internalName: string;
  /** `size:mtimeMs:generation` — see the note on why this is not a hash. */
  fingerprint: string;
  providers: CachedProvider[];
  recordedAt: number;
  /**
   * Set when the last load of these exact bytes failed for a reason that was
   * the archive's, not the transport's. See `ProviderRegistryCache.recordFailure`.
   */
  failure?: CachedLoadFailure;
  /** The longest one load of it has taken, answered or not. */
  loadMs?: number;
}

/** Why an archive would not load, last time it was asked to. */
export interface CachedLoadFailure {
  reason: string;
  kind?: string;
  at: number;
}

interface Persisted {
  version: 1;
  generation: number;
  entries: RegistryEntry[];
}

const WRITE_DEBOUNCE_MS = 1_000;

/**
 * How long a recorded load failure stands before the archive is tried again.
 *
 * A failure is mostly deterministic — a missing class, a translation the JVM
 * cannot hold — but an extension's own `load()` can also reach the network and
 * fail on a bad afternoon. A day retries that case without paying for it on
 * every launch.
 */
export const FAILURE_RETRY_MS = 24 * 60 * 60 * 1000;

/**
 * Past this an extension loads after the others. The runtime holds one lock
 * while an extension starts, so a slow one stops everything behind it: on one
 * 1,335-extension install the slowest 8 took 42% of the whole pass.
 */
export const SLOW_LOAD_MS = 10_000;

export class ProviderRegistryCache {
  private readonly entries = new Map<string, RegistryEntry>();
  private readonly generation: number;
  private readonly store: JsonFileStore<Persisted>;

  constructor(options: { file: string; generation: number }) {
    this.generation = options.generation;
    this.store = new JsonFileStore<Persisted>(options.file, WRITE_DEBOUNCE_MS, () => ({
      version: 1,
      generation: this.generation,
      entries: [...this.entries.values()],
    }));

    const loaded = this.store.load();
    // Rows from an earlier runtime are kept: the generation in each fingerprint
    // stops `read` trusting them, and `readPrevious` still describes by them.
    for (const entry of loaded?.entries ?? []) {
      if (entry?.internalName && Array.isArray(entry.providers)) {
        this.entries.set(entry.internalName, entry);
      }
    }
  }

  /**
   * What the archive at `filePath` registered last time, or `null`.
   *
   * `null` covers "never loaded", "the archive has changed" and "the runtime
   * has changed" — the response to all three is the same, a real load.
   */
  public read(internalName: string, filePath: string): CachedProvider[] | null {
    const entry = this.entries.get(internalName);
    if (!entry || entry.failure) return null;
    const fingerprint = this.fingerprint(filePath);
    if (!fingerprint || entry.fingerprint !== fingerprint) return null;
    return entry.providers;
  }

  /**
   * What these same bytes registered under an earlier runtime, or `null`.
   *
   * Not an answer about this runtime, so the archive still has to load. But it
   * is good enough to list, address and search by until it has: without it an
   * app update that moves the runtime left every source missing for the length
   * of a full load.
   */
  public readPrevious(internalName: string, filePath: string): CachedProvider[] | null {
    const entry = this.entries.get(internalName);
    const fingerprint = this.fingerprint(filePath);
    if (!entry || entry.failure || !fingerprint) return null;
    const bytes = (value: string) => value.slice(0, value.lastIndexOf(':'));
    return bytes(entry.fingerprint) === bytes(fingerprint) ? entry.providers : null;
  }

  /**
   * Notes how long a load took, so a slow one waits behind the rest next time.
   * The longest is kept: with its translation cached a slow extension loads
   * quickly, until a runtime upgrade drops the translation.
   */
  public recordLoadTime(internalName: string, loadMs: number): void {
    const entry = this.entries.get(internalName);
    // One that never answered has no row. An empty fingerprint describes no archive.
    this.entries.set(internalName, {
      ...(entry ?? { internalName, fingerprint: '', providers: [], recordedAt: Date.now() }),
      loadMs: Math.max(loadMs, entry?.loadMs ?? 0),
    });
    this.store.schedule();
  }

  public isSlow(internalName: string): boolean {
    return (this.entries.get(internalName)?.loadMs ?? 0) > SLOW_LOAD_MS;
  }

  /**
   * The recorded failure for these exact bytes, while it still stands.
   *
   * `null` once the archive changes (an update is a new chance), once the
   * runtime changes (the generation is in the fingerprint), and once
   * {@link FAILURE_RETRY_MS} has passed.
   */
  public readFailure(internalName: string, filePath: string, now = Date.now()): CachedLoadFailure | null {
    const entry = this.entries.get(internalName);
    if (!entry?.failure) return null;
    const fingerprint = this.fingerprint(filePath);
    if (!fingerprint || entry.fingerprint !== fingerprint) return null;
    if (now - entry.failure.at > FAILURE_RETRY_MS) return null;
    return entry.failure;
  }

  /**
   * Records what a real load found.
   *
   * An archive that registers **nothing** is recorded too, and deliberately.
   * Plenty of installed archives are extractor-only bundles that register no
   * `MainAPI` at all, and treating an empty list as "no record" would make
   * every one of them pay the full JVM load on every launch, forever — the
   * exact cost this module exists to remove, concentrated on the plugins that
   * benefit from it least.
   */
  public write(internalName: string, filePath: string, providers: CachedProvider[]): void {
    const fingerprint = this.fingerprint(filePath);
    if (!fingerprint) return;
    this.entries.set(internalName, {
      internalName,
      fingerprint,
      providers,
      recordedAt: Date.now(),
      loadMs: this.entries.get(internalName)?.loadMs,
    });
    this.store.schedule();
  }

  /**
   * Withdraws a row whose claim turned out to be wrong.
   *
   * Called when activation fails. Leaving it would advertise providers that
   * cannot answer, and — worse — would keep advertising them across restarts,
   * so the app would offer a permanently dead source with no memory of why.
   */
  /**
   * Records that these bytes would not load, so the next launch does not ask.
   *
   * This used to be {@link forget}, and forgetting turned a broken archive into
   * a *cold* one: never loaded as far as the next launch could tell, so it was
   * loaded again — on the path every search waits on. Measured on a 468-archive
   * install, StreamPlay's translation exhausted a 4 GB heap on every launch
   * that way, and the JVM's `OutOfMemoryError` stalled every extension queued
   * behind it for fourteen minutes. A failure written down is a failure paid
   * for once.
   *
   * Only for an answer about the archive. A timeout or a crashed runtime says
   * nothing about these bytes and must not be recorded — see `rpcResult.ts`.
   */
  public recordFailure(internalName: string, filePath: string, failure: Omit<CachedLoadFailure, 'at'>): void {
    const fingerprint = this.fingerprint(filePath);
    if (!fingerprint) return;
    this.entries.set(internalName, {
      internalName,
      fingerprint,
      providers: [],
      recordedAt: Date.now(),
      loadMs: this.entries.get(internalName)?.loadMs,
      failure: { ...failure, at: Date.now() },
    });
    this.store.schedule();
  }

  public forget(internalName: string): void {
    if (this.entries.delete(internalName)) this.store.schedule();
  }

  /** Drops rows for archives that are no longer installed. */
  public prune(installed: Iterable<string>): void {
    const keep = new Set(installed);
    let changed = false;
    for (const name of [...this.entries.keys()]) {
      if (!keep.has(name)) {
        this.entries.delete(name);
        changed = true;
      }
    }
    if (changed) this.store.schedule();
  }

  public clear(): void {
    this.entries.clear();
    this.store.schedule();
  }

  public get size(): number {
    return this.entries.size;
  }

  public flush(): void {
    this.store.flush();
  }

  /**
   * `size:mtime:generation`, or `null` when the archive is not there.
   *
   * `null` rather than a thrown error: a missing archive is an ordinary state
   * with its own handling in `ensureProvidersLoaded` (`ARCHIVE_MISSING`), and
   * this is not the layer that should be reporting it.
   */
  private fingerprint(filePath: string): string | null {
    try {
      const stat = fs.statSync(filePath);
      return `${stat.size}:${Math.floor(stat.mtimeMs)}:${this.generation}`;
    } catch {
      return null;
    }
  }
}
