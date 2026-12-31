import { isTurnedOff } from './exclusions.ts';
import { planNewExtensions } from './newExtensions.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';
import type { DatastoreManager } from '../datastore.ts';
import type { PluginManager, StagedPluginArtifact } from '../pluginManager.ts';
import { describeError } from '../../src/utils/errors.ts';
import { scopedLogger } from '../logging/logger.ts';
import { automaticCheckDelay } from './updateSchedule.ts';
import { clampJobConcurrency, DEFAULT_JOB_CONCURRENCY } from './extensionJobs.ts';
import { buildOf, isMarkedDown, rankCopies } from './extensionCopies.ts';
import { isLastingFailure, type ExtensionFailure } from './extensionFailures.ts';
import { runWithConcurrency } from './repositoryFetch.ts';
import type { WorkPriorityCoordinator } from './workPriority.ts';

/**
 * The update path, in the per-launch transcript.
 *
 * There was none. Asked to look at the logs after a bulk update that "always
 * fails", a user's 22,841 records contained not a single line from this module
 * — so the one feature that must run unattended in a shipped build was also the
 * only one with no account of what it did.
 */
const logger = scopedLogger('extension');

/**
 * Over-the-air updates for installed extensions.
 *
 * Extensions are maintained by their original Android authors and change on
 * their schedule, not the app's. Shipping a new desktop build every time a
 * provider fixes a scraper would be absurd, so extension updates are decoupled
 * from app updates entirely: the catalogue is re-fetched from each repository,
 * versions are compared, and only changed archives are downloaded — into the
 * user's own data directory, never into the installed program files.
 *
 * The result is that a provider fix published upstream reaches the user without
 * anyone reinstalling anything.
 */

export interface AvailableUpdate {
  internalName: string;
  name: string;
  installedVersion: number;
  availableVersion: number;
  repositoryUrl: string;
  downloadUrl: string;
  fileSize?: number;
  /** Author-supplied notes, when the repository carries them. */
  description?: string;
  fileHash?: string;
  jarUrl?: string;
  jarHash?: string;
  jarFileSize?: number;
  /**
   * Why this counts as an update.
   *
   * `newer` is a version bump. `republished` is the same version number with
   * different published bytes, which this ecosystem does constantly: a
   * maintainer fixes a scraper an hour after a site changes and pushes it
   * without touching the version field. Comparing version numbers alone
   * reported "everything is up to date" while every user of that extension sat
   * on the copy that no longer works — the most common shape of "I pressed
   * update and nothing happened".
   */
  reason: 'newer' | 'republished';
  /** Whether this update is currently ignored (manually or auto-ignored due to provider errors). */
  ignored?: boolean;
  ignoredReason?: string;
  /**
   * It failed for a reason that may have passed (no connection, a site
   * refusing): the next run on many asks for it again. Until then it is under
   * Problems, not Updates.
   */
  tryAgain?: boolean;
  /** It, or its repository, is switched off: updated only when the viewer says so. */
  turnedOff?: boolean;
}

/**
 * An update that is suppressed because it failed persistently (provider error)
 * or was explicitly muted by the user.
 */
export interface IgnoredExtensionUpdate {
  internalName: string;
  name?: string;
  version: number;
  reason: string;
  ignoredAt: number;
  failureCount: number;
  isAutoIgnored?: boolean;
  /** The file that failed (`buildOf`): another one published under the same number is tried. */
  build?: string;
  /** False when the reason may pass by itself. Absent on entries from before 2026-12-25. */
  lasting?: boolean;
}

/**
 * The maintainer's own word on an extension they publish.
 *
 * Every repository index carries a per-plugin `status` — `0` down, `1` ok, `2`
 * slow, `3` beta — which is this ecosystem's entire health mechanism: the
 * person who wrote the scraper marks it down when the site it scrapes changes,
 * often hours before anyone else notices. The update check re-fetches every
 * index anyway, so it has been reading this on every run and discarding it.
 *
 * Surfacing it is the difference between a user debugging a provider that its
 * own author has already declared broken, and being told so. It is deliberately
 * *not* an enable/disable action: a maintainer's status is information, and
 * switching off a source someone chose on the strength of a number in a JSON
 * file is the kind of silently-punitive behaviour the ranking exists to avoid.
 */
export interface ExtensionNotice {
  internalName: string;
  name: string;
  /** The raw value, so an unrecognised one can be reported rather than guessed. */
  status: number;
  repositoryUrl: string;
  message: string;
}

export interface UpdateCheckResult {
  checkedAt: number;
  updates: AvailableUpdate[];
  /** Updates currently ignored due to provider errors or user decision. */
  ignoredUpdates?: IgnoredExtensionUpdate[];
  /**
   * Installed extensions their own maintainer has marked as not working.
   *
   * Separate from `warnings`, which is about repositories this app could not
   * reach. This is the opposite: the repository answered, and what it said was
   * "this one is down".
   */
  notices: ExtensionNotice[];
  /** Repositories that could not be reached; their plugins are simply unchanged. */
  warnings: string[];
  /**
   * Extensions newly published to a repository already in use
   * (`cs3/newExtensions.ts`). Installed by the scheduled check under the same
   * automatic-update setting; a manual check reports them.
   */
  newExtensions?: Array<{ internalName: string; name: string; repositoryUrl: string; plugin: SitePlugin }>;
  /** Community repositories auto-added from the upstream directory during this check. */
  addedRepositories?: Array<{ name: string; url: string; plugins: number }>;
  /** Total dynamically synced community directory repositories currently cached. */
  discoveredRepositories?: number;
  repositoriesChecked: number;
}

/** The maintainer status values upstream defines, and what each one means here. */
const STATUS_DOWN = 0;

/** Per repository, the plugin names seen at the last check (`cs3/newExtensions.ts`). */
const KNOWN_PLUGINS_KEY = 'extension_known_plugins';

export interface UpdateOutcome {
  internalName: string;
  ok: boolean;
  fromVersion?: number;
  toVersion?: number;
  message: string;
}

export type UpdatePolicy = 'manual' | 'daily' | 'startup';

export interface UpdateSettings {
  policy: UpdatePolicy;
  /** Download and install automatically, versus only notifying. */
  autoInstall: boolean;
  /** Automatically install newly published extensions from repositories already in use. */
  autoInstallNewExtensions: boolean;
  /** Dynamically sync the live CloudStream community repository directory into the catalogue. */
  syncCommunityDirectory: boolean;
  /** Automatically add newly discovered community repositories from the directory. */
  autoAddRepositories: boolean;
  /** Update extensions that are turned off too; they stay off. The question's default answer. */
  updateTurnedOff: boolean;
  /** Maximum concurrent extension downloads/updates (default 5, range 1..20). */
  concurrency?: number;
  lastCheckedAt: number;
  /**
   * When the *automatic* check last ran — its own timestamp, so a check the
   * viewer asked for in the morning does not use up the day's automatic one.
   */
  lastAutoCheckAt?: number;
  lastResult?: { updateCount: number; installed: number; failed: number };
  /**
   * How many repositories the last check asked, and how many did not answer.
   * Without it a check made offline read as "everything is up to date".
   */
  lastReach?: { repositories: number; unread: number };
  /**
   * Which of the choices a person actually made.
   *
   * `saveSettings` persisted the whole merged object on every bookkeeping
   * write, so a stored `autoInstall: false` could equally be a decision or a
   * default written back as a side effect of recording `lastCheckedAt`. Only a
   * choice made in Settings is honoured over the default; the rest follow it,
   * which is what lets the default change reach installs that never chose.
   */
  chosen?: {
    policy?: boolean;
    autoInstall?: boolean;
    autoInstallNewExtensions?: boolean;
    syncCommunityDirectory?: boolean;
    autoAddRepositories?: boolean;
    updateTurnedOff?: boolean;
    concurrency?: boolean;
  };
}

export interface DirectorySyncResult {
  discovered: number;
  added: Array<{ name: string; url: string; plugins: number }>;
  stale: boolean;
}

const SETTINGS_KEY = 'extension_update_settings';
const CACHED_UPDATES_KEY = 'extension_available_updates';
const IGNORED_UPDATES_KEY = 'extension_ignored_updates';

/**
 * Android's defaults, verified against the upstream source rather than
 * remembered: `settings_updates.xml` declares "Automatic plugin updates"
 * (`auto_update_plugins`) with `defaultValue="true"`, and `MainActivity` calls
 * `updateAllOnlinePluginsAndLoadThem` on every launch when it is on.
 *
 * This used to be notify-only, on the argument that installed code should not
 * change without the user saying so. That argument is the Android app's to
 * make and it made the other one: a scraper breaks when its site changes, the
 * maintainer publishes a fix within hours, and an extension that waits for
 * someone to open the extensions screen and press Update is an extension that
 * does not work in the meantime. A bad update is still undone — every install
 * is loaded before it is accepted and rolled back if it will not load.
 *
 * One difference, deliberate: Android checks on every launch, and a desktop app
 * restarted five times in an evening fetched every repository five times. The
 * automatic check runs at most once per calendar day (`updateSchedule.ts`); a
 * check the viewer asks for runs whenever they ask.
 */
const DEFAULT_POLICY: UpdatePolicy = 'startup';
const DEFAULT_AUTO_INSTALL = true;
const DEFAULT_AUTO_INSTALL_NEW_EXTENSIONS = true;
const DEFAULT_SYNC_COMMUNITY_DIRECTORY = true;
const DEFAULT_AUTO_ADD_REPOSITORIES = true;

/** How long after launch (or midnight) the daily check runs, so it never competes with first paint. */
const STARTUP_DELAY_MS = 30_000;

/**
 * Whether a repository is now publishing different bytes than are installed.
 *
 * Compared per artifact lane, and **only when both sides carry a hash for the
 * same lane**. A repository that publishes no hashes at all gives nothing to
 * compare and must not read as "changed" — that would re-download the whole
 * catalogue on every check, forever. An installed record that predates hash
 * recording is the same case seen from the other side, and is treated the same
 * way for the same reason.
 *
 * The prefix and case are normalised because `fileHash` is written
 * `sha256-<hex>` in some indexes and bare in others, and one install path
 * strips it while another does not.
 */
function artifactChanged(installed: SitePlugin | undefined, remote: SitePlugin): boolean {
  if (!installed) return false;
  return (
    hashDiffers(installed.fileHash, remote.fileHash) || hashDiffers(installed.jarHash, remote.jarHash)
  );
}

function hashDiffers(a: string | undefined, b: string | undefined): boolean {
  const left = normaliseHash(a);
  const right = normaliseHash(b);
  if (!left || !right) return false;
  return left !== right;
}

function normaliseHash(value: string | undefined): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^sha256-/i, '').toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

/** The entry as published now, all of it: its language and content types are what filters read. */
function takePublished(plugin: SitePlugin, fresh: SitePlugin, update: AvailableUpdate): void {
  const known = { ...plugin };
  Object.assign(plugin, fresh, {
    status: plugin.status,
    version: Number(fresh.version ?? update.availableVersion),
    repositoryUrl: update.repositoryUrl,
  });
  fillDetails(plugin, known);
}

/** Until 2026-12-23 an update dropped these from the installed record. Says whether any came back. */
function fillDetails(meta: SitePlugin, published: SitePlugin): boolean {
  let filled = false;
  for (const key of ['language', 'tvTypes', 'description', 'iconUrl'] as const) {
    if (meta[key] !== undefined || published[key] === undefined) continue;
    Object.assign(meta, { [key]: published[key] });
    filled = true;
  }
  return filled;
}

const buildOfUpdate = (update: AvailableUpdate): string =>
  buildOf({ version: update.availableVersion, url: update.downloadUrl, fileHash: update.fileHash });

/**
 * Whether an ignored entry speaks about this update.
 *
 * A failure is about the file that failed. It used to hold for the extension:
 * one failed download, and every later version was skipped too, in silence.
 */
export function holdsBack(entry: IgnoredExtensionUpdate | undefined, update: AvailableUpdate): boolean {
  if (!entry || entry.version < update.availableVersion) return false;
  return !entry.isAutoIgnored || !entry.build || entry.build === buildOfUpdate(update);
}

export class ExtensionUpdater {
  private datastore: DatastoreManager;
  private plugins: PluginManager;
  private timer: NodeJS.Timeout | null = null;
  private inFlight: Promise<UpdateCheckResult> | null = null;
  private notify: ((event: string, payload: unknown) => void) | null = null;
  /**
   * How an automatic pass installs what it found.
   *
   * `main.ts` points this at the extension job queue, so an automatic update
   * is the same job a press of Update makes: one per extension, three at once,
   * shown in the tray, joined rather than duplicated if the viewer presses
   * Update on the same row, and retryable on its own. Without it (the tests)
   * the pass installs in sequence itself.
   */
  private installer: ((updates: AvailableUpdate[]) => Promise<UpdateOutcome[]>) | null = null;
  private newInstaller:
    | ((extensions: NonNullable<UpdateCheckResult['newExtensions']>) => Promise<UpdateOutcome[]>)
    | null = null;
  private directorySyncer:
    | ((options: { autoAdd: boolean; adultAllowed: boolean; force?: boolean }) => Promise<DirectorySyncResult>)
    | null = null;
  private adultAllowed: () => boolean = () => false;
  private onConcurrencyChange: ((limit: number) => void) | null = null;
  private priority: WorkPriorityCoordinator | null = null;
  private unsubscribePriority: (() => void) | null = null;

  // Independent download queue and staged artifact cache so update downloads
  // begin on discovery and run in parallel without blocking installation.
  private activeDownloads = 0;
  private downloadWaiters: Array<() => void> = [];
  private stagedDownloads = new Map<
    string,
    Promise<{ ok: true; staged: StagedPluginArtifact; plugin: SitePlugin } | { ok: false; message: string }>
  >();
  /** Repositories fetched recently by `doCheck`/`resolveUpdate`, avoiding N× re-fetches during bulk updates while preserving fresh metadata (`takePublished`). */
  private readonly recentlyCheckedRepos = new Map<
    string,
    { checkedAt: number; plugins: Map<string, SitePlugin> }
  >();

  private rememberCheckedRepo(repoUrl: string, plugins: readonly SitePlugin[], checkedAt = Date.now()): void {
    const byName = new Map<string, SitePlugin>();
    for (const plugin of plugins) {
      if (plugin?.internalName) byName.set(plugin.internalName, plugin);
    }
    this.recentlyCheckedRepos.set(repoUrl, { checkedAt, plugins: byName });
  }

  private recentPublishedPlugin(repoUrl: string, internalName: string): SitePlugin | null | undefined {
    const entry = this.recentlyCheckedRepos.get(repoUrl);
    if (!entry || Date.now() - entry.checkedAt >= 60_000) return undefined;
    return entry.plugins.get(internalName) ?? null;
  }

  constructor(datastore: DatastoreManager, plugins: PluginManager) {
    this.datastore = datastore;
    this.plugins = plugins;
  }

  public setOnConcurrencyChange(listener: (limit: number) => void): void {
    this.onConcurrencyChange = listener;
  }

  /** Connects the shared foreground/background priority coordinator. */
  public setPriorityCoordinator(priority: WorkPriorityCoordinator | null): void {
    this.unsubscribePriority?.();
    this.unsubscribePriority = null;
    this.priority = priority;
    if (priority) {
      this.unsubscribePriority = priority.onChange(() => this.pumpDownloads());
    }
    this.pumpDownloads();
  }

  private downloadLimit(): number {
    const configured = clampJobConcurrency(this.getSettings().concurrency);
    return this.priority ? this.priority.effectiveBackgroundConcurrency(configured) : configured;
  }

  private repoCheckConcurrency(): number {
    if (!this.priority) return 8;
    const mode = this.priority.mode();
    if (mode === 'playback-waiting') return 1;
    if (mode === 'foreground-search' || mode === 'detail-discovery') return 2;
    if (mode === 'playback-active') return 4;
    return 8;
  }

  private pumpDownloads(): void {
    const limit = this.downloadLimit();
    while (this.activeDownloads < limit && this.downloadWaiters.length > 0) {
      const next = this.downloadWaiters.shift();
      next?.();
    }
  }

  private async runInDownloadQueue<T>(work: () => Promise<T>): Promise<T> {
    if (this.activeDownloads >= this.downloadLimit()) {
      await new Promise<void>((resolve) => {
        this.downloadWaiters.push(resolve);
      });
    }
    this.activeDownloads++;
    try {
      return await work();
    } finally {
      this.activeDownloads--;
      this.pumpDownloads();
    }
  }

  private stagedKeyFor(update: AvailableUpdate): string {
    return `${update.internalName}@${update.availableVersion}:${update.fileHash ?? update.jarHash ?? update.downloadUrl}`;
  }

  private buildPluginCandidate(update: AvailableUpdate): SitePlugin {
    return {
      // The notice carries no language or content types; what is installed does.
      ...this.plugins.getInstalledPluginRecords().find((record) => record.internalName === update.internalName)?.meta,
      url: update.downloadUrl,
      status: 1,
      version: update.availableVersion,
      name: update.name,
      internalName: update.internalName,
      repositoryUrl: update.repositoryUrl,
      fileSize: update.fileSize,
      description: update.description,
      fileHash: update.fileHash,
      jarUrl: update.jarUrl,
      jarHash: update.jarHash,
      jarFileSize: update.jarFileSize,
    };
  }

  /**
   * Downloads and verifies an update artifact through the independent download
   * queue, deduplicating concurrent or prefetched downloads for the same target.
   */
  private stageUpdateDownload(
    update: AvailableUpdate,
    installRepo: string,
    refreshLiveMetadata: boolean
  ): Promise<{ ok: true; staged: StagedPluginArtifact; plugin: SitePlugin } | { ok: false; message: string }> {
    const key = this.stagedKeyFor(update);
    const existing = this.stagedDownloads.get(key);
    if (existing) return existing;

    const promise = this.runInDownloadQueue(async () => {
      const plugin = this.buildPluginCandidate(update);

      if (refreshLiveMetadata) {
        const recent = this.recentPublishedPlugin(update.repositoryUrl, update.internalName);
        if (recent !== undefined) {
          if (recent) takePublished(plugin, recent, update);
        } else {
          try {
            const repo = await this.plugins.fetchRepository(update.repositoryUrl);
            this.rememberCheckedRepo(update.repositoryUrl, repo.plugins);
            const fresh = repo.plugins.find((p) => p.internalName === update.internalName);
            if (fresh) takePublished(plugin, fresh, update);
          } catch {
            // Proceed with cached update metadata rather than blocking the download.
          }
        }
      }

      const downloaded = await this.plugins.downloadPluginArtifact(plugin, installRepo);
      if (!downloaded.ok) {
        // Evict failed prefetch so an explicit retry can try again.
        this.stagedDownloads.delete(key);
        return downloaded;
      }
      return { ok: true as const, staged: downloaded.staged, plugin };
    });

    this.stagedDownloads.set(key, promise);
    return promise;
  }

  /**
   * Starts non-blocking background downloads for newly discovered updates so
   * archives are ready (or already in flight) before installation begins.
   */
  public prefetchUpdates(updates: AvailableUpdate[]): void {
    if (typeof this.plugins.downloadPluginArtifact !== 'function') return;
    const records = new Map(
      this.plugins.getInstalledPluginRecords().map((record) => [record.internalName, record])
    );
    for (const update of updates) {
      if (update.ignored) continue;
      const installRepo = records.get(update.internalName)?.meta?.repositoryUrl ?? update.repositoryUrl;
      void this.stageUpdateDownload(update, installRepo, false).catch(() => undefined);
    }
  }

  /** Installs newly published extensions (main: the job queue, as for updates). */
  public setNewExtensionInstaller(
    installer: (extensions: NonNullable<UpdateCheckResult['newExtensions']>) => Promise<UpdateOutcome[]>,
    adultAllowed: () => boolean
  ): void {
    this.newInstaller = installer;
    this.adultAllowed = adultAllowed;
  }

  /** Syncs the live community repository directory and optionally auto-adds new repositories. */
  public setDirectorySyncer(
    syncer: (options: { autoAdd: boolean; adultAllowed: boolean; force?: boolean }) => Promise<DirectorySyncResult>
  ): void {
    this.directorySyncer = syncer;
  }

  public setInstaller(installer: (updates: AvailableUpdate[]) => Promise<UpdateOutcome[]>): void {
    this.installer = installer;
  }

  /** Renderer notification sink, so the UI can show progress without polling. */
  public setNotifier(notify: (event: string, payload: unknown) => void): void {
    this.notify = notify;
  }

  private emit(event: string, payload: unknown): void {
    try {
      this.notify?.(event, payload);
    } catch {
      // A dead renderer must not break an update that is otherwise fine.
    }
  }

  // --- settings ------------------------------------------------------------

  public getSettings(): UpdateSettings {
    const stored = this.datastore.getObject<Partial<UpdateSettings>>(SETTINGS_KEY, {});
    const chosen = stored?.chosen ?? {};
    const validPolicies: UpdatePolicy[] = ['manual', 'daily', 'startup'];
    const policy: UpdatePolicy =
      chosen.policy && stored?.policy && validPolicies.includes(stored.policy as UpdatePolicy)
        ? (stored.policy as UpdatePolicy)
        : DEFAULT_POLICY;
    return {
      policy,
      autoInstall:
        chosen.autoInstall && typeof stored?.autoInstall === 'boolean'
          ? stored.autoInstall
          : DEFAULT_AUTO_INSTALL,
      autoInstallNewExtensions:
        chosen.autoInstallNewExtensions && typeof stored?.autoInstallNewExtensions === 'boolean'
          ? stored.autoInstallNewExtensions
          : DEFAULT_AUTO_INSTALL_NEW_EXTENSIONS,
      syncCommunityDirectory:
        chosen.syncCommunityDirectory && typeof stored?.syncCommunityDirectory === 'boolean'
          ? stored.syncCommunityDirectory
          : DEFAULT_SYNC_COMMUNITY_DIRECTORY,
      autoAddRepositories:
        chosen.autoAddRepositories && typeof stored?.autoAddRepositories === 'boolean'
          ? stored.autoAddRepositories
          : DEFAULT_AUTO_ADD_REPOSITORIES,
      updateTurnedOff: Boolean(chosen.updateTurnedOff && stored?.updateTurnedOff),
      concurrency:
        chosen.concurrency && typeof stored?.concurrency === 'number'
          ? clampJobConcurrency(stored.concurrency)
          : DEFAULT_JOB_CONCURRENCY,
      lastCheckedAt: stored?.lastCheckedAt ?? 0,
      lastAutoCheckAt: stored?.lastAutoCheckAt ?? 0,
      lastResult: stored?.lastResult,
      lastReach: stored?.lastReach,
      chosen,
    };
  }

  /**
   * A change made in Settings: recorded as a choice, and re-armed at once.
   *
   * Re-arming belongs here and nowhere else. Every check used to record its
   * own timestamp through this method, and under the `startup` policy that
   * re-armed a thirty-second timer — so the app re-fetched every repository
   * every thirty seconds for as long as it stayed open.
   */
  public saveSettings(patch: Partial<UpdateSettings>): UpdateSettings {
    const current = this.getSettings();
    const clampedConcurrency =
      'concurrency' in patch ? clampJobConcurrency(patch.concurrency) : current.concurrency;
    const next: UpdateSettings = {
      ...current,
      ...patch,
      concurrency: clampedConcurrency,
      chosen: {
        ...current.chosen,
        ...('policy' in patch ? { policy: true } : {}),
        ...('autoInstall' in patch ? { autoInstall: true } : {}),
        ...('autoInstallNewExtensions' in patch ? { autoInstallNewExtensions: true } : {}),
        ...('syncCommunityDirectory' in patch ? { syncCommunityDirectory: true } : {}),
        ...('autoAddRepositories' in patch ? { autoAddRepositories: true } : {}),
        ...('updateTurnedOff' in patch ? { updateTurnedOff: true } : {}),
        ...('concurrency' in patch ? { concurrency: true } : {}),
      },
    };
    this.datastore.setObject(SETTINGS_KEY, next);
    if ('concurrency' in patch && clampedConcurrency !== undefined) {
      this.onConcurrencyChange?.(clampedConcurrency);
      this.pumpDownloads();
    }
    this.schedule();
    return next;
  }

  /** Bookkeeping — when a check ran, what an update pass did. Never re-arms. */
  private record(patch: Pick<Partial<UpdateSettings>, 'lastCheckedAt' | 'lastAutoCheckAt' | 'lastResult' | 'lastReach'>): void {
    const stored = this.datastore.getObject<Partial<UpdateSettings>>(SETTINGS_KEY, {});
    this.datastore.setObject(SETTINGS_KEY, { ...stored, ...patch });
  }

  public getCachedUpdates(): AvailableUpdate[] {
    const cached = this.datastore.getObject<AvailableUpdate[]>(CACHED_UPDATES_KEY, []);
    return Array.isArray(cached) ? this.markTurnedOff(cached) : [];
  }

  /** Read when asked, not when checked: a switch may have moved since. */
  private markTurnedOff(updates: AvailableUpdate[]): AvailableUpdate[] {
    return updates.map((update) => ({ ...update, turnedOff: isTurnedOff(this.plugins.exclusionOf(update)) }));
  }

  public getIgnoredUpdates(): Record<string, IgnoredExtensionUpdate> {
    const raw = this.datastore.getObject<Record<string, IgnoredExtensionUpdate>>(
      IGNORED_UPDATES_KEY,
      {}
    );
    return raw && typeof raw === 'object' ? raw : {};
  }

  /** Updates that failed, as the Problems filter lists them. The viewer's own skips are not failures. */
  public failedUpdates(): ExtensionFailure[] {
    return Object.values(this.getIgnoredUpdates())
      .filter((entry) => entry.isAutoIgnored)
      .map((entry) => ({
        internalName: entry.internalName,
        name: entry.name ?? entry.internalName,
        kind: 'update',
        message: entry.reason,
        at: entry.ignoredAt,
        count: entry.failureCount,
        lasting: entry.lasting ?? isLastingFailure(entry.reason),
        builds: entry.build ? [entry.build] : [],
        version: entry.version,
      }));
  }

  public ignoreUpdate(
    internalName: string,
    reason = 'Ignored by user',
    isAutoIgnored = false,
    failed?: AvailableUpdate
  ): void {
    const ignored = this.getIgnoredUpdates();
    const cached = this.getCachedUpdates();
    const candidate = failed ?? cached.find((u) => u.internalName === internalName);
    const existing = ignored[internalName];
    const failureCount = (existing?.failureCount ?? 0) + (isAutoIgnored ? 1 : 0);

    ignored[internalName] = {
      internalName,
      name: candidate?.name ?? existing?.name ?? internalName,
      version: candidate?.availableVersion ?? existing?.version ?? 0,
      reason: reason || existing?.reason || 'Ignored',
      ignoredAt: Date.now(),
      failureCount,
      isAutoIgnored,
      ...(isAutoIgnored ? { lasting: isLastingFailure(reason), ...(candidate ? { build: buildOfUpdate(candidate) } : {}) } : {}),
    };
    // The stored check says so too, so the list does not offer it until the next one.
    this.datastore.setObject(CACHED_UPDATES_KEY, cached.map((update) => this.withHold(update, ignored)));
    this.datastore.setObject(IGNORED_UPDATES_KEY, ignored);
    logger.info('extension_update_ignored', {
      internalName,
      reason,
      isAutoIgnored,
      failureCount,
    });
    this.emit('extension:ignoredUpdatesChanged', ignored);
  }

  private withHold(update: AvailableUpdate, ignored: Record<string, IgnoredExtensionUpdate>): AvailableUpdate {
    const entry = ignored[update.internalName];
    const held = holdsBack(entry, update);
    return {
      ...update,
      ignored: held,
      ignoredReason: held ? entry?.reason : undefined,
      tryAgain: held && entry?.isAutoIgnored === true && entry.lasting === false,
    };
  }

  public unignoreUpdate(internalName: string): void {
    const ignored = this.getIgnoredUpdates();
    if (internalName in ignored) {
      delete ignored[internalName];
      const cached = this.getCachedUpdates();
      const restored = cached.find(update => update.internalName === internalName);
      if (restored) {
        restored.ignored = false;
        delete restored.ignoredReason;
        delete restored.tryAgain;
        this.datastore.setObject(CACHED_UPDATES_KEY, cached);
      }
      this.datastore.setObject(IGNORED_UPDATES_KEY, ignored);
      logger.info('extension_update_unignored', { internalName });
      this.emit('extension:ignoredUpdatesChanged', ignored);
    }
  }

  // --- scheduling ----------------------------------------------------------

  /**
   * Arms the automatic check according to the current policy.
   *
   * Safe to call repeatedly; each call replaces any existing timer, so changing
   * the policy in Settings takes effect immediately rather than at next launch.
   */
  public schedule(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }

    // Once per calendar day: soon after launch if today's has not run, else
    // just after midnight for an app left open (`updateSchedule.ts`).
    const settings = this.getSettings();
    const delay = automaticCheckDelay({
      policy: settings.policy,
      lastAutoCheckAt: settings.lastAutoCheckAt ?? 0,
      now: Date.now(),
      settleMs: STARTUP_DELAY_MS,
    });
    if (delay === null) return;
    this.timer = setTimeout(() => this.runScheduledCheck(), delay);
    this.timer.unref?.();
  }

  public stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private async runScheduledCheck(): Promise<void> {
    // Recorded first, so a pass that fails half-way is still today's one pass.
    this.record({ lastAutoCheckAt: Date.now() });
    try {
      const result = await this.checkForUpdates();
      const settings = this.getSettings();
      logger.info('extension_scheduled_check', {
        updates: result.updates.length,
        // Recorded because it decides whether anything happens next, and
        // "updates were found and nothing installed them" is otherwise
        // indistinguishable from "the check never ran".
        autoInstall: settings.autoInstall,
      });

      // One the viewer skipped, or whose file cannot work, stays put; one that
      // only could not be reached is asked for again, once a day.
      const wanted = result.updates.filter(
        (u) => (!u.ignored || u.tryAgain) && (!u.turnedOff || settings.updateTurnedOff)
      );
      if (settings.autoInstall && wanted.length > 0) {
        const outcomes = this.installer
          ? await this.installer(wanted)
          : await this.updateAll(wanted.map((u) => u.internalName));
        const installed = outcomes.filter((o) => o.ok).length;
        this.record({
          lastResult: { updateCount: wanted.length, installed, failed: outcomes.length - installed },
        });
        this.emit('extension:autoUpdateCompleted', { result, outcomes });
      } else if (wanted.length > 0) {
        this.emit('extension:updatesAvailable', result);
      }

      const fresh = result.newExtensions ?? [];
      if (settings.autoInstall && settings.autoInstallNewExtensions && fresh.length > 0 && this.newInstaller) {
        const outcomes = await this.newInstaller(fresh);
        logger.info('extension_new_installed', {
          installed: outcomes.filter((o) => o.ok).map((o) => o.internalName),
          failed: outcomes.filter((o) => !o.ok).map((o) => ({ name: o.internalName, reason: o.message })),
        });
        this.emit('extension:newInstalled', { extensions: fresh, outcomes });
      }
    } catch (error) {
      // A failed background check is not worth interrupting the user over; the
      // next tick retries, and a manual check surfaces the error directly. It
      // is worth *recording*, because an automatic update that silently never
      // runs is the hardest kind of failure to notice.
      logger.warn('extension_scheduled_check_failed', { reason: describeError(error) });
    } finally {
      // Re-arm regardless of outcome, or one transient network failure would
      // silently end automatic updates for the rest of the session.
      this.schedule();
    }
  }

  // --- checking ------------------------------------------------------------

  /**
   * Re-fetches every installed repository and reports which installed plugins
   * have a newer version upstream.
   *
   * Concurrent callers share one in-flight check: the scheduled tick and a user
   * pressing "Check for updates" at the same moment should not fetch every
   * repository twice.
   */
  public async checkForUpdates(): Promise<UpdateCheckResult> {
    if (this.inFlight) return this.inFlight;
    this.inFlight = this.doCheck().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async doCheck(): Promise<UpdateCheckResult> {
    const repoUrls = this.plugins.getInstalledRepositories();
    const installed = new Map(
      this.plugins.getInstalledPluginRecords().map((p) => [p.internalName, p])
    );

    const warnings: string[] = [];
    /*
     * Keyed by name so an extension published by two repositories, one of which
     * has marked it down, produces one notice rather than a contradiction.
     * First writer wins, which is the repository listed first — the same
     * first-wins rule the provider registry uses for name clashes.
     */
    const notices = new Map<string, ExtensionNotice>();
    // internalName -> best candidate seen, so a plugin present in two
    // repositories resolves to the highest version rather than to whichever
    // repository happened to be fetched last.
    const candidates = new Map<string, AvailableUpdate>();

    this.emit('extension:updateCheckStarted', { repositories: repoUrls.length });

    const fetched = await runWithConcurrency(repoUrls, this.repoCheckConcurrency(), async (url) => {
      await this.priority?.waitForBackgroundTurn();
      return this.plugins.fetchRepository(url);
    });
    const checkFinishedAt = Date.now();
    fetched.forEach((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        this.rememberCheckedRepo(repoUrls[index], outcome.value.plugins, checkFinishedAt);
        if (outcome.value.repositoryUrl && outcome.value.repositoryUrl !== repoUrls[index]) {
          this.rememberCheckedRepo(outcome.value.repositoryUrl, outcome.value.plugins, checkFinishedAt);
        }
      }
    });

    const ignoredMap = this.getIgnoredUpdates();
    let healed = false;

    fetched.forEach((outcome, index) => {
      const repoUrl = repoUrls[index];
      if (outcome.status === 'rejected') {
        warnings.push(
          `${repoUrl} could not be checked: ${
            describeError(outcome.reason)
          }`
        );
        return;
      }
      warnings.push(...outcome.value.warnings);

      for (const remote of outcome.value.plugins) {
        const local = installed.get(remote.internalName);
        if (!local) continue;

        const isOwnRepository = local.meta?.repositoryUrl === repoUrl;
        if (isOwnRepository && fillDetails(local.meta, remote)) healed = true;

        /**
         * "Marked as not working **by its maintainer**" is a quotation, so it
         * may only be quoted from the maintainer.
         *
         * Same defect as the republish below and found on the same screen:
         * `IdlixProvider is marked as not working by its maintainer` was on
         * display while its own publisher had it at `status: 1`, because a
         * third repository in the user's list carries a stale copy of the entry
         * and any repository could raise the notice. A mirror's `status` field
         * is a copy of somebody else's claim, at whatever age the copy is.
         *
         * An unreachable own-repository therefore produces no notice, which is
         * right: nothing that can be attributed means nothing that can be said.
         */
        if (
          isOwnRepository &&
          Number(remote.status) === STATUS_DOWN &&
          !notices.has(remote.internalName)
        ) {
          notices.set(remote.internalName, {
            internalName: remote.internalName,
            name: remote.name ?? remote.internalName,
            status: STATUS_DOWN,
            repositoryUrl: repoUrl,
            message:
              `${remote.name ?? remote.internalName} is marked as not working by its maintainer. ` +
              'Results from it are expected to be empty until they publish a fix — which this app ' +
              'will pick up on its next update check.',
          });
        }

        const remoteVersion = Number(remote.version ?? 0);
        const localVersion = Number(local.version ?? 0);
        if (!Number.isFinite(remoteVersion)) continue;

        const newer = remoteVersion > localVersion;
        /**
         * A republish is a claim only its own publisher can make.
         *
         * Measured on a real install, 2026-09-19: **61 of 61 failed updates**
         * were same-version "republished" candidates, every one supplied by a
         * repository the extension was *not* installed from, and every one
         * aborted at the SHA-256 check. `xr3ed/xr3ed-Repo` mirrors 195
         * extensions by pointing `url` straight at **phisher98's** artifacts
         * while publishing its own `fileHash` and `fileSize` — measured, its
         * declared sizes run ~2,700 bytes under the files those URLs actually
         * serve. So its hash describes a build that is not at the address
         * beside it.
         *
         * Read across repositories, `artifactChanged` cannot tell "your copy is
         * out of date" from "two publishers built this differently", and it
         * answered the first for every one of those 61. The result was a
         * permanent failure list: the check offers the same updates, the
         * install rejects the same hashes, and nothing about it can ever
         * improve, because the hash is wrong at the publisher.
         *
         * A version *bump* stays cross-repository (see the tie-break below) —
         * that is a claim about the artifact itself and the test for it is the
         * number, not a comparison against our own bytes.
         */
        const republished =
          !newer &&
          isOwnRepository &&
          remoteVersion === localVersion &&
          artifactChanged(local.meta, remote);
        if (!newer && !republished) continue;
        // Tried and gone: what is installed came from another repository instead.
        if (local.meta?.unavailableBuilds?.includes(buildOf(remote))) continue;
        const reason: AvailableUpdate['reason'] = newer ? 'newer' : 'republished';

        /*
         * One plugin can be published by two repositories. The highest version
         * wins; at equal versions a real bump beats a republish, because a
         * republish is only ever offered against the copy that is installed and
         * a bump is evidence about the artifact itself.
         *
         * And at equal standing, the repository the extension was **installed
         * from** wins. That is the publisher the user chose, and `resolveUpdate`
         * has always preferred it on its own fallback path — this check did not,
         * so which repository supplied an update depended on the order the
         * catalogue fetches happened to settle in.
         */
        const existing = candidates.get(remote.internalName);
        if (existing) {
          if (existing.availableVersion > remoteVersion) continue;
          if (existing.availableVersion === remoteVersion) {
            // A real bump beats a republish, whoever published it.
            if (existing.reason === 'newer' && reason !== 'newer') continue;
            // Otherwise the two candidates are equally good, and the tie goes
            // to the repository the extension was installed from.
            if (existing.reason === reason && !isOwnRepository) continue;
          }
        }

        candidates.set(remote.internalName, this.withHold({
          internalName: remote.internalName,
          name: remote.name ?? remote.internalName,
          installedVersion: localVersion,
          availableVersion: remoteVersion,
          repositoryUrl: repoUrl,
          downloadUrl: remote.url,
          fileSize: remote.fileSize,
          description: remote.description,
          fileHash: remote.fileHash,
          jarUrl: remote.jarUrl,
          jarHash: remote.jarHash,
          jarFileSize: remote.jarFileSize,
          reason,
        }, ignoredMap));
      }
    });

    // A failure is over once its extension is gone, is up to date, or has a new file to try.
    const unread = fetched.some((outcome) => outcome.status === 'rejected');
    const over = Object.values(ignoredMap).filter((entry) => {
      if (!entry.isAutoIgnored) return false;
      const candidate = candidates.get(entry.internalName);
      return !installed.has(entry.internalName) || (candidate ? !candidate.ignored : !unread);
    });
    if (over.length > 0) {
      for (const entry of over) delete ignoredMap[entry.internalName];
      this.datastore.setObject(IGNORED_UPDATES_KEY, ignoredMap);
      this.emit('extension:ignoredUpdatesChanged', ignoredMap);
    }

    if (healed) this.plugins.persist();

    const updates = this.markTurnedOff([...candidates.values()].sort((a, b) => a.name.localeCompare(b.name)));

    // Newly published extensions in repositories already in use. Only reached
    // repositories count: one that failed to answer keeps its known list.
    const listings = fetched.flatMap((outcome, index) =>
      outcome.status === 'fulfilled' ? [{ url: repoUrls[index], plugins: outcome.value.plugins }] : []
    );
    const plan = planNewExtensions({
      listings,
      installed: new Set(installed.keys()),
      usedRepositories: new Set(
        [...installed.values()].map((record) => record.meta?.repositoryUrl).filter((url): url is string => Boolean(url))
      ),
      known: this.datastore.getObject<Record<string, string[]>>(KNOWN_PLUGINS_KEY, {}) ?? {},
      adultAllowed: this.adultAllowed(),
      exclusionOf: (plugin, repositoryUrl) => this.plugins.exclusionOf(plugin, repositoryUrl),
    });
    this.datastore.setObject(KNOWN_PLUGINS_KEY, plan.known);
    if (plan.install.length > 0 || plan.skipped.length > 0) {
      logger.info('extension_new_found', {
        install: plan.install.map((entry) => entry.plugin.internalName),
        skipped: plan.skipped,
      });
    }

    let syncOutcome: DirectorySyncResult | null = null;
    const currentSettings = this.getSettings();
    if (currentSettings.syncCommunityDirectory && this.directorySyncer) {
      try {
        syncOutcome = await this.directorySyncer({
          autoAdd: currentSettings.autoAddRepositories,
          adultAllowed: this.adultAllowed(),
        });
        if (syncOutcome.added.length > 0 || syncOutcome.discovered > 0) {
          logger.info('extension_directory_synced', {
            discovered: syncOutcome.discovered,
            added: syncOutcome.added.map((entry) => entry.name),
            stale: syncOutcome.stale,
          });
          this.emit('extension:repositoriesSynced', syncOutcome);
        }
      } catch (error) {
        logger.warn('extension_directory_sync_failed', { reason: describeError(error) });
      }
    }

    const result: UpdateCheckResult = {
      checkedAt: Date.now(),
      updates,
      ignoredUpdates: Object.values(ignoredMap),
      notices: [...notices.values()].sort((a, b) => a.name.localeCompare(b.name)),
      warnings,
      repositoriesChecked: repoUrls.length,
      newExtensions: plan.install.map(({ plugin, repositoryUrl }) => ({
        internalName: plugin.internalName,
        name: plugin.name ?? plugin.internalName,
        repositoryUrl,
        plugin,
      })),
      ...(syncOutcome
        ? {
            addedRepositories: syncOutcome.added,
            discoveredRepositories: syncOutcome.discovered,
          }
        : {}),
    };

    this.datastore.setObject(CACHED_UPDATES_KEY, updates);
    this.record({
      lastCheckedAt: result.checkedAt,
      lastReach: { repositories: repoUrls.length, unread: fetched.filter((outcome) => outcome.status === 'rejected').length },
    });
    logger.info('extension_update_check', {
      repositories: repoUrls.length,
      unreachable: warnings.length,
      updates: updates.length,
      newer: updates.filter((u) => u.reason === 'newer').length,
      republished: updates.filter((u) => u.reason === 'republished').length,
      notices: result.notices.length,
    });
    this.emit('extension:updateCheckFinished', result);
    // Begin downloading eligible updates in the background immediately so
    // installation does not have to wait for sequential fetches.
    const eligible = updates.filter((u) => !u.ignored && (!u.turnedOff || currentSettings.updateTurnedOff));
    if (eligible.length > 0) {
      this.prefetchUpdates(eligible);
    }
    return result;
  }

  // --- applying ------------------------------------------------------------

  /**
   * Finds the update to apply, asking the repository when the cache cannot say.
   *
   * The cache is a snapshot of the last check, and a user pressing Update does
   * not know that. Refusing with "check for updates first" is a dead end
   * produced entirely by our own bookkeeping: the app knows which repository
   * published this extension and can simply ask. It also covers the case where
   * the cache is merely *stale* — checked yesterday, the entry dropped by a
   * successful update since, the extension re-listed at a newer version today.
   *
   * The live answer is authoritative when it disagrees with the cache, because
   * a cached record can name a version the repository has already replaced.
   */
  private async resolveUpdate(internalName: string): Promise<AvailableUpdate | null> {
    const cached = this.getCachedUpdates().find((u) => u.internalName === internalName);
    if (cached) return cached;

    const installed = this.plugins
      .getInstalledPluginRecords()
      .find((record) => record.internalName === internalName);
    if (!installed) return null;

    /*
     * The extension's own repository first, then the rest. A plugin present in
     * two repositories should be re-fetched from the one it was installed from
     * — that is the publisher the user chose — and the fallback exists because
     * records written before repository stamping carry no URL at all.
     */
    const own = installed.meta?.repositoryUrl;
    const repositories = [
      ...(own ? [own] : []),
      ...this.plugins.getInstalledRepositories().filter((url) => url !== own),
    ];

    const localVersion = Number(installed.version ?? 0);

    for (const repositoryUrl of repositories) {
      let plugins: SitePlugin[];
      try {
        const fetchedRepo = await this.plugins.fetchRepository(repositoryUrl);
        this.rememberCheckedRepo(repositoryUrl, fetchedRepo.plugins);
        if (fetchedRepo.repositoryUrl && fetchedRepo.repositoryUrl !== repositoryUrl) {
          this.rememberCheckedRepo(fetchedRepo.repositoryUrl, fetchedRepo.plugins);
        }
        plugins = fetchedRepo.plugins;
      } catch {
        // An unreachable repository is not an answer; try the next one.
        continue;
      }

      const remote = plugins.find((plugin) => plugin.internalName === internalName);
      if (!remote) continue;

      const remoteVersion = Number(remote.version ?? 0);
      if (!Number.isFinite(remoteVersion)) continue;
      const newer = remoteVersion > localVersion;
      /**
       * The same rule `doCheck` states at length: a republish is evidence only
       * from the publisher the extension was installed from. A record carrying
       * no repository stamp has no such publisher, so it takes version bumps
       * only — missing a genuine republish until the version moves is a far
       * smaller loss than an update that can never succeed.
       */
      const republished =
        !newer &&
        Boolean(own) &&
        repositoryUrl === own &&
        remoteVersion === localVersion &&
        artifactChanged(installed.meta, remote);
      if (!newer && !republished) continue;

      return {
        internalName,
        name: remote.name ?? internalName,
        installedVersion: localVersion,
        availableVersion: remoteVersion,
        repositoryUrl,
        downloadUrl: remote.url,
        fileSize: remote.fileSize,
        description: remote.description,
        fileHash: remote.fileHash,
        jarUrl: remote.jarUrl,
        jarHash: remote.jarHash,
        jarFileSize: remote.jarFileSize,
        reason: newer ? 'newer' : 'republished',
      };
    }

    return null;
  }

  /**
   * Updates one extension in place.
   *
   * Delegates to the normal install path, which downloads, verifies the
   * publisher's SHA-256, writes to a temp file and atomically renames. That
   * matters more for an update than for a first install: a half-written archive
   * would replace a working extension with a broken one.
   */
  public async updatePlugin(internalName: string): Promise<UpdateOutcome> {
    const update = await this.resolveUpdate(internalName);
    if (!update) {
      return {
        internalName,
        ok: false,
        message: 'No update is known for this extension. Check for updates first.',
      };
    }

    this.emit('extension:updateStarted', { internalName, name: update.name });

    /**
     * Where the archive lives, as distinct from where the new bytes come from.
     *
     * These are two different questions and conflating them was a real defect.
     * `installPathFor` keys the on-disk directory on the *repository URL
     * string*, and one repository is routinely known by two strings — the
     * curated list stores a project page (`https://github.com/owner/repo`) and
     * `fetchRepository` resolves it to a raw document
     * (`https://raw.githubusercontent.com/owner/repo/builds/repo.json`). An
     * extension installed under the first and updated under the second was:
     *
     *  - **left without a backup**, because `preserveInstalledVersion` looked
     *    at a path that does not exist and returned false — so a bad update
     *    could not be rolled back at all; and
     *  - **installed beside itself**, because `installPlugin` wrote a second
     *    archive into the other directory instead of replacing the first.
     *    Measured on a real install: 311 archives on disk for 219 records.
     *
     * The record knows where the extension is. The update knows where the new
     * bytes are. Download from the second, install into the first.
     */
    const installedRecord = this.plugins
      .getInstalledPluginRecords()
      .find((record) => record.internalName === internalName);
    const installRepo = installedRecord?.meta?.repositoryUrl ?? update.repositoryUrl;

    logger.info('extension_update_started', {
      plugin: internalName,
      fromVersion: update.installedVersion,
      toVersion: update.availableVersion,
      reason: update.reason,
      sourceRepository: update.repositoryUrl,
      installRepository: installRepo,
    });

    const stagedKey = this.stagedKeyFor(update);
    let plugin = this.buildPluginCandidate(update);
    let preserved = false;
    let outcome: { ok: boolean; message: string };

    if (
      typeof this.plugins.downloadPluginArtifact === 'function' &&
      typeof this.plugins.installStagedPlugin === 'function'
    ) {
      // Phase 1: Download & verify via the independent download queue (or reuse
      // the in-flight/completed background prefetch). Download slot is released
      // immediately once verified bytes are ready.
      const downloaded = await this.stageUpdateDownload(update, installRepo, true);
      this.stagedDownloads.delete(stagedKey);
      const elsewhere = downloaded.ok ? null : await this.fromAnotherRepository(update, installRepo, downloaded.message);
      if (elsewhere) {
        plugin = elsewhere.plugin;
        preserved = this.plugins.preserveInstalledVersion(installRepo, internalName);
        outcome = await this.plugins.installStagedPlugin(elsewhere.staged);
      } else if (!downloaded.ok) {
        outcome = downloaded;
      } else {
        plugin = downloaded.plugin;
        // Phase 2: Independent installation phase (backup + atomic swap + JVM load).
        preserved = this.plugins.preserveInstalledVersion(installRepo, internalName);
        outcome = await this.plugins.installStagedPlugin(downloaded.staged);
      }
    } else {
      const recent = this.recentPublishedPlugin(update.repositoryUrl, internalName);
      if (recent !== undefined) {
        if (recent) takePublished(plugin, recent, update);
      } else {
        try {
          const repo = await this.plugins.fetchRepository(update.repositoryUrl);
          this.rememberCheckedRepo(update.repositoryUrl, repo.plugins);
          const fresh = repo.plugins.find((p) => p.internalName === internalName);
          if (fresh) takePublished(plugin, fresh, update);
        } catch {
          // Proceed without a hash rather than blocking the update.
        }
      }
      preserved = this.plugins.preserveInstalledVersion(installRepo, internalName);
      outcome = await this.plugins.installPlugin(plugin, installRepo);
    }

    if (outcome.ok) {
      /**
       * Loaded before the update is called a success.
       *
       * This is the check that turns "the file was written" into "the extension
       * works". A `T4_BLOCKED` verdict means the runtime cannot load it at all;
       * anything else — including `T3_DEGRADED`, which is the normal state of a
       * large part of the corpus — is accepted.
       */
      const verified = await this.plugins.verifyInstalledPlugin(
        internalName,
        this.plugins.archivePathFor(installRepo, internalName)
      );

      if (!verified.ok) {
        logger.warn('extension_update_rejected', {
          plugin: internalName,
          reason: verified.message,
          tier: verified.tier,
          hadBackup: preserved,
        });
        let rollbackMsg = '';
        if (preserved) {
          const restored = await this.plugins.rollbackPlugin(installRepo, internalName);
          rollbackMsg = restored.ok
            ? `v${update.installedVersion} has been restored.`
            : `the previous version could not be restored: ${restored.message}`;
        } else {
          rollbackMsg = 'no previous version backup was available to restore.';
        }
        const result: UpdateOutcome = {
          internalName,
          ok: false,
          fromVersion: update.installedVersion,
          message: `${update.name} v${plugin.version} does not load (${verified.message}); ${rollbackMsg}`,
        };
        this.ignoreUpdate(
          internalName,
          `${update.name} v${plugin.version} does not load (${verified.message})`,
          true,
          update
        );
        this.emit('extension:updateFinished', result);
        return result;
      }

      this.dropCachedUpdate(internalName);
    }

    if (!outcome.ok) {
      logger.warn('extension_update_failed', {
        plugin: internalName,
        reason: outcome.message,
        sourceRepository: update.repositoryUrl,
      });
      this.ignoreUpdate(internalName, outcome.message, true, update);
    } else {
      logger.info('extension_update_installed', {
        plugin: internalName,
        fromVersion: update.installedVersion,
        toVersion: plugin.version,
      });
      this.unignoreUpdate(internalName);
    }

    const result: UpdateOutcome = {
      internalName,
      ok: outcome.ok,
      fromVersion: update.installedVersion,
      toVersion: outcome.ok ? plugin.version : undefined,
      message: !outcome.ok
        ? outcome.message
        : plugin.version === update.installedVersion
          ? // A republish keeps its number, and "updated from v10 to v10" read
            // as an updater that had done nothing.
            `${update.name} v${plugin.version} updated to its maintainer's latest build.`
          : `${update.name} updated from v${update.installedVersion} to v${plugin.version}.`,
    };
    this.emit('extension:updateFinished', result);
    return result;
  }

  /**
   * The same update from another repository, newest first, when the file that
   * was offered cannot be had. Only versions newer than what is installed.
   */
  private async fromAnotherRepository(
    update: AvailableUpdate,
    installRepo: string,
    why: string
  ): Promise<{ staged: StagedPluginArtifact; plugin: SitePlugin } | null> {
    const missed = buildOfUpdate(update);
    const copies = rankCopies(this.plugins.copiesOf?.(update.internalName) ?? [])
      .filter(
        ({ plugin }) =>
          !isMarkedDown(plugin) && Number(plugin.version ?? 0) > update.installedVersion && buildOf(plugin) !== missed
      )
      .slice(0, 3);
    for (const copy of copies) {
      const plugin: SitePlugin = {
        ...this.buildPluginCandidate(update),
        ...copy.plugin,
        repositoryUrl: copy.repositoryUrl,
        // Or the next check finds the missing file again and offers it.
        unavailableBuilds: isLastingFailure(why) ? [missed] : undefined,
      };
      const downloaded = await this.runInDownloadQueue(() => this.plugins.downloadPluginArtifact(plugin, installRepo));
      if (!downloaded.ok) continue;
      logger.info('extension_update_from_another_repository', {
        plugin: update.internalName,
        missing: update.repositoryUrl,
        used: copy.repositoryUrl,
      });
      return { staged: downloaded.staged, plugin };
    }
    return null;
  }

  /**
   * Updates several extensions, one at a time.
   *
   * Sequential on purpose. Parallel downloads would hammer a single repository
   * host, and an update that fails partway through is much easier to reason
   * about when only one archive was in flight.
   */
  public async updateAll(internalNames?: string[]): Promise<UpdateOutcome[]> {
    /*
     * "Update everything" means everything that is out of date now, not
     * everything the last check happened to find. With no cached result — a
     * fresh launch, or a check that has never run — this used to iterate an
     * empty list and report a successful update of nothing, which is
     * indistinguishable from "you are up to date" and was wrong every time.
     */
    let targets = internalNames;
    if (!targets) {
      /*
       * A fresh check, always — not "a fresh check when the cache is empty".
       *
       * The cache is a snapshot of whenever a check last ran and it is
       * *persisted*, so it survives restarts and can be arbitrarily old.
       * Measured on a real install: the stored list held 3 entries while a live
       * check found 94. Pressing "Update all" updated three extensions,
       * reported "Updated all 3 extension(s)", and left 91 out of date — which
       * is indistinguishable from the feature not working, and is exactly the
       * report this fixes.
       *
       * The cost is one catalogue fetch per repository on a button the user
       * presses deliberately, against an operation that is about to download
       * archives anyway.
       */
      const known = (await this.checkForUpdates()).updates.filter(
        (u) => !u.turnedOff || this.getSettings().updateTurnedOff
      );
      // Ignored ones are updated only when named, unless what stopped them may have passed.
      targets = known
        .filter((u) => !u.ignored || u.tryAgain)
        .map((u) => u.internalName);
    }

    logger.info('extension_update_all_started', {
      count: targets.length,
      concurrency: this.downloadLimit(),
    });
    const outcomes: UpdateOutcome[] = new Array(targets.length);
    let completed = 0;

    // Downloads overlap up to the configured concurrency limit in the
    // independent download queue, while installation runs as each download
    // completes (serialised inside PluginManager.oneAtATime for JVM safety).
    await Promise.all(
      targets.map(async (internalName, index) => {
        const outcome = await this.updatePlugin(internalName);
        outcomes[index] = outcome;
        completed++;
        this.emit('extension:updateProgress', {
          current: completed,
          total: targets.length,
          internalName,
        });
      })
    );

    const installed = outcomes.filter((o) => o.ok).length;
    logger.info('extension_update_all_finished', {
      count: targets.length,
      installed,
      failed: targets.length - installed,
      // Named, so a repeated failure is diagnosable from the transcript alone
      // rather than by asking the user to reproduce it.
      failures: outcomes.filter((o) => !o.ok).map((o) => `${o.internalName}: ${o.message}`),
    });
    this.record({
      lastResult: {
        updateCount: targets.length,
        installed,
        failed: targets.length - installed,
      },
    });
    return outcomes;
  }

  private dropCachedUpdate(internalName: string): void {
    this.datastore.setObject(
      CACHED_UPDATES_KEY,
      this.getCachedUpdates().filter((u) => u.internalName !== internalName)
    );
  }
}
