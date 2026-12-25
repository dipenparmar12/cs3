/**
 * What could not be installed or updated, kept until something changes.
 *
 * A failure used to live in the job queue alone: closing the app, or clearing
 * the list, forgot it, and the extension went back to "Not installed" to be
 * installed, and to fail, again. Reported as "I have installed everything many
 * times and still 78 are not installed".
 *
 * One record per extension. It stands while its repositories offer only the
 * files that failed, and goes when the extension installs, when the viewer
 * uninstalls or excludes it, or when a new file is published. Runs on many try
 * a *temporary* failure again (no connection, a site refusing) and pass by a
 * *lasting* one (a missing file, one that does not run here), which only the
 * viewer's own "Try again" or a new file brings back.
 */
import type { SitePlugin } from '../../src/types/plugin.ts';
import { buildOf, type ExtensionCopy } from './extensionCopies.ts';

export interface ExtensionFailure {
  internalName: string;
  name: string;
  kind: 'install' | 'update';
  /** As the attempt reported it; the screen words it (`plainJobFailure`). */
  message: string;
  at: number;
  /** Attempts in a row. */
  count: number;
  lasting: boolean;
  /** The files tried (`buildOf`). */
  builds: string[];
  version?: number;
  repositoryUrl?: string;
}

/**
 * Whether trying the same file again can end differently by itself.
 * Unknown reasons count as temporary: one attempt too many is cheaper than an
 * extension that never comes.
 */
export function isLastingFailure(message: string): boolean {
  if (/\b(404|410)\b|no longer lists|no download URL/i.test(message)) return true;
  if (/SHA-256|hash mismatch/i.test(message)) return true;
  return /does not load|NoClassDefFound|LinkageError|VerifyError|T4_BLOCKED|not a valid (archive|zip)|no classes\.dex/i.test(message);
}

/** Whether a run on many should ask for it: the reason may have passed, or there is a file not tried yet. */
export function worthTrying(
  failure: ExtensionFailure | undefined,
  offered: ReadonlyArray<Pick<SitePlugin, 'version' | 'url' | 'fileHash'>>
): boolean {
  if (!failure || !failure.lasting) return true;
  return offered.some((plugin) => !failure.builds.includes(buildOf(plugin)));
}

/**
 * Asks for each copy in turn until one arrives.
 *
 * `gone` are the files that are not there, which the updater must not offer
 * afterwards. With several reasons, the one that may pass is reported: it
 * decides whether a later run on many tries again.
 */
export async function firstThatDownloads<T extends { ok: true }>(
  copies: readonly ExtensionCopy[],
  download: (copy: ExtensionCopy) => Promise<T | { ok: false; message: string }>
): Promise<{ found: { copy: ExtensionCopy; result: T } | null; tried: SitePlugin[]; gone: string[]; message: string }> {
  const tried: SitePlugin[] = [];
  const gone: string[] = [];
  let message = '';
  for (const copy of copies) {
    tried.push(copy.plugin);
    const result = await download(copy);
    if (result.ok) return { found: { copy, result }, tried, gone, message: '' };
    const lasting = isLastingFailure(result.message);
    if (lasting) gone.push(buildOf(copy.plugin));
    if (!message || (isLastingFailure(message) && !lasting)) message = result.message;
  }
  return { found: null, tried, gone, message };
}

interface Store {
  getObject<T>(key: string, fallback: T): T | null;
  setObject(key: string, value: unknown): void;
}

export const FAILURES_KEY = 'cs3_extension_failures';

/** More than the catalogue holds; a guard, not a limit anyone meets. */
const MAX_FAILURES = 3000;

export class ExtensionFailures {
  private readonly store: Store;
  private readonly now: () => number;
  private entries: Map<string, ExtensionFailure> | null = null;
  private onChange: (() => void) | null = null;

  constructor(store: Store, now: () => number = Date.now) {
    this.store = store;
    this.now = now;
  }

  public setListener(listener: () => void): void {
    this.onChange = listener;
  }

  private all(): Map<string, ExtensionFailure> {
    if (!this.entries) {
      const stored = this.store.getObject<ExtensionFailure[]>(FAILURES_KEY, []);
      this.entries = new Map(
        (Array.isArray(stored) ? stored : [])
          .filter((entry) => typeof entry?.internalName === 'string' && Array.isArray(entry.builds))
          .map((entry) => [entry.internalName, entry])
      );
    }
    return this.entries;
  }

  private save(): void {
    this.store.setObject(FAILURES_KEY, [...this.all().values()].slice(-MAX_FAILURES));
    this.onChange?.();
  }

  public list(): ExtensionFailure[] {
    return [...this.all().values()];
  }

  public get(internalName: string): ExtensionFailure | undefined {
    return this.all().get(internalName);
  }

  public record(
    kind: ExtensionFailure['kind'],
    plugin: SitePlugin,
    outcome: { message: string; tried: readonly SitePlugin[]; repositoryUrl?: string }
  ): void {
    const before = this.all().get(plugin.internalName);
    const builds = new Set([...(before?.builds ?? []), ...outcome.tried.map(buildOf)]);
    // Newest last, so a full store drops the oldest.
    this.all().delete(plugin.internalName);
    this.all().set(plugin.internalName, {
      internalName: plugin.internalName,
      name: plugin.name || plugin.internalName,
      kind,
      message: outcome.message,
      at: this.now(),
      count: (before?.count ?? 0) + 1,
      lasting: isLastingFailure(outcome.message),
      builds: [...builds].slice(-20),
      ...(plugin.version !== undefined ? { version: plugin.version } : {}),
      ...(outcome.repositoryUrl ? { repositoryUrl: outcome.repositoryUrl } : {}),
    });
    this.save();
  }

  public clear(internalNames: readonly string[]): void {
    let changed = false;
    for (const name of internalNames) changed = this.all().delete(name) || changed;
    if (changed) this.save();
  }

  /**
   * After repositories were read: forgets a lasting failure once a file that
   * was not tried is on offer, so the extension is one to install again.
   */
  public reconsider(offered: ReadonlyMap<string, readonly SitePlugin[]>): void {
    const stale = this.list()
      .filter((entry) => entry.lasting && worthTrying(entry, offered.get(entry.internalName) ?? []))
      .map((entry) => entry.internalName);
    this.clear(stale);
  }
}
