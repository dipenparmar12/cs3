import type { DatastoreManager } from '../datastore';
import { findOfficialRepository, type PluginManager } from '../pluginManager';
import { pickStarterPlugins, rankStarterCandidates, isAdultPlugin } from './starterPlugins';
import {
  REGIONS,
  affectedByRemoval,
  normaliseLanguage,
  normaliseSelection,
  planRegionalSetup,
  speaksAny,
  suggestRegions,
  wantedLanguages,
  type Region,
  type RegionalPlanEntry,
  type RegionId,
} from './regions';
import type { RepositoryFetchResult } from '../pluginManager';
import type { SitePlugin } from '../../src/types/plugin';
import {
  allowedExtensionKey,
  defaultOffPlatform,
  extensionHeldOff,
  isDefaultOffExtension,
  type AllowedKeys,
  type DefaultOffPlatform,
} from '../../src/utils/defaultOff.ts';
import { OFFICIAL_REPOSITORIES, type OfficialRepository } from '../officialRepositories';
import { canonicalRepoAddress, repositoryIdentity } from './newRepositories.ts';
import { worthTrying } from './extensionFailures.ts';
import { describeError } from '../../src/utils/errors.ts';
import { evaluateAdultSessionState } from '../../src/utils/adultContent.ts';
import { currentProfileId } from '../profiles/profileContext.ts';
import {
  isPicked,
  planEverything,
  previewOf,
  type EverythingOptions,
  type EverythingPlan,
  type EverythingPreview,
} from './everythingPlan.ts';

/**
 * Makes a fresh install work without the user configuring anything.
 *
 * The people this app is for have used Netflix. They have not used a plugin
 * manager, and they should not have to: an app that installs and then shows an
 * empty home screen until you find the extensions tab, add a repository, pick
 * plugins out of a list of eighty and install them one at a time has not
 * shipped a product, it has shipped a construction kit.
 *
 * So the repositories that were verified end-to-end (`tools/e2e/provider-e2e.mjs`)
 * are installed on first launch, in the background, with progress — once the
 * viewer has said which regions their content is from (PRD-54, `regions.ts`),
 * which decides the repositories added and the extensions installed. Every
 * provider they register is enabled by default — the enable list is a
 * *disable* list, so registering is enough.
 *
 * Three rules this obeys, and none of them are negotiable:
 *
 *  - **Adult repositories are never bootstrapped.** They are not installed, not
 *    fetched, and not shown until the user turns adult content on themselves.
 *    See {@link isAdultAllowed}.
 *  - **It runs once.** A user who removes a bundled repository has made a
 *    decision, and re-adding it on next launch would be the app arguing.
 *  - **It never blocks.** Failure means fewer providers, not a broken app;
 *    every outcome is recorded and surfaced rather than thrown.
 */

const KEY_BOOTSTRAP_DONE = 'cs3_bootstrap_completed_version';
const KEY_ADULT_ENABLED = 'cs3_adult_content_enabled';
const KEY_ADULT_MODE = 'cs3_adult_content_mode';
const KEY_ADULT_DO_NOT_ASK = 'cs3_adult_do_not_ask_again';
/** The viewer's content regions (PRD-54), a JSON array. A datastore key, so backups carry it. */
const KEY_REGIONS = 'cs3_content_regions';
/** Also look in other regions' repositories for extensions in the viewer's languages. Default on. */
const KEY_CROSS_REGION = 'cs3_content_regions_cross';

/**
 * Complete snapshot of adult content availability, visual privacy, and startup
 * confirmation preferences.
 */
export interface AdultStateSnapshot {
  mode: 'off' | 'ask' | 'on';
  /** Whether adult content is permitted in the current session right now. */
  allowed: boolean;
  /** Persistent preference: whether adult content is enabled by default. */
  savedEnabled: boolean;
  /** Persistent preference: whether the startup confirmation prompt is suppressed. */
  doNotAskAgain: boolean;
  /** True when the startup confirmation prompt is awaiting a user decision in this session. */
  promptPending: boolean;
  /** Session-only visual privacy state: true when adult visual assets are blurred/protected. */
  blurred: boolean;
  /** Names of installed adult-only providers, so the renderer can classify items by source. */
  adultProviders: string[];
}

/**
 * Bumped when the bundled set changes, so an existing install gets the addition.
 *
 * Safe to bump because `run()` filters targets on
 * `!already.has(repo.rawRepoUrl)`: a repository the user already has is skipped
 * entirely, so a re-run installs only what is new and re-downloads nothing — and
 * one the user has since removed is not re-added unless it is new to the set.
 *
 * Version 2 adds **CloudStream X (CSX)**. It was catalogued and unbundled; the
 * flag was set after `tools/e2e/provider-e2e.mjs --repo CSX` drove it end to end
 * — 11 providers loaded, 9 answering, 8 links resolved, 7 streams delivering
 * bytes — which is what `bundled` is a claim about. Two shim gaps it exposed
 * (`CloudStreamApp.setKey` and `AccountManager.simklApi`) were fixed first; see
 * §5 and `RUNTIME_GENERATION`.
 *
 * Version 3 adds every verified catalogue repository (available, nothing
 * installed from it) and the regional-language extensions of the shared global
 * packs. Still only additive: every repository already installed is skipped.
 */
const BOOTSTRAP_VERSION = 3;

/**
 * How many plugins are installed per repository on first run.
 *
 * Not all of them. phisher98 alone publishes 80, and installing ~170 archives
 * means ~170 DEX translations before the first search — minutes of CPU on a
 * cold start, for providers the user may never ask about. The rest of every
 * repository stays one click away in the extensions screen. Sixteen rather
 * than the twelve it was, because the slots now go only to providers in the
 * viewer's languages instead of to whatever each index listed first.
 */
const PLUGINS_PER_REPOSITORY = 64;

/**
 * And this many from any one language, so a repository's English list cannot
 * take the slots of the viewer's Tamil, Telugu or Gujarati ones. Sixteen, the
 * old per-repository allowance, so a single-language viewer starts as before.
 */
const PLUGINS_PER_LANGUAGE = 16;

/** From another region's repository, found through cross-region (PRD-54 §5). */
const PLUGINS_IN_PASSING = 6;

/** Installs run in series per repository; this is how many repositories overlap. */
const REPOSITORY_CONCURRENCY = 2;

/** Repository documents read at once: small JSON files, many hosts. */
const READ_CONCURRENCY = 6;

/** A listing read this recently is good enough for the onboarding review. */
const PREVIEW_LISTING_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * "Install everything" shows what it has once no repository has answered for
 * this long. A dead host is tried at several addresses and can take a minute;
 * the seventy that answered are not held up for it.
 */
const PREVIEW_STALL_MS = 10_000;

/** The choices of an "Install everything" that has not finished, so it can go on after a restart. */
const KEY_EVERYTHING = 'cs3_install_everything';

export interface BootstrapProgress {
  /** `needs-regions`: nothing is installed until the viewer has said where their content is from. */
  phase: 'idle' | 'needs-regions' | 'running' | 'done';
  /** Repository currently being worked on. */
  repository?: string;
  installed: number;
  failed: number;
  /** Total plugins this run intends to install, known once lists are fetched. */
  total: number;
  message?: string;
  /**
   * While repository lists are being read (every catalogue repository is added,
   * and "download everything" reads them all), how far that has got.
   */
  repositoriesRead?: number;
  repositoriesTotal?: number;
  /** Extensions "download everything" queued on the extensions screen's queue. */
  queued?: number;
}

/** What onboarding's review lists for one extension. */
export interface RegionalPreviewExtension {
  internalName: string;
  name: string;
  /** ISO 639-1 code, or `null` for multilingual and undeclared. */
  language: string | null;
  repositoryName: string;
  repositoryUrl: string;
  /** Ticked: in the plan as it stands. */
  selected: boolean;
  /** A video platform, off by default (`src/utils/defaultOff.ts`). */
  defaultOff: DefaultOffPlatform | null;
  /** The maintainer marks it as working (1), beta (3) or slow (2). */
  status?: number;
}

export interface RegionalPreview {
  extensions: RegionalPreviewExtension[];
  /** Repositories the selection installs from. */
  installFrom: number;
  /** Every repository that will be added (available, one click away). */
  repositories: number;
  /** Repositories that could not be read just now; their extensions are missing from the list. */
  unread: string[];
}

/**
 * The viewer's adjustments to the plan, from onboarding's review.
 * `include` adds extensions the plan did not pick (a video platform among
 * them is the viewer turning it on); `exclude` drops ones it did, and is
 * remembered like any extension left out of a bulk install.
 */
export interface RegionalCustomisation {
  include?: string[];
  exclude?: string[];
}

/** One download of "Install everything", as it goes on the queue. */
export interface EverythingInstall {
  plugin: SitePlugin;
  repositoryUrl: string;
  /** The viewer included it although it was held back: switched on once it has arrived. */
  switchOn: boolean;
  /** Skipped if adult content has been turned off by the time it starts. */
  adult: boolean;
}

/** What "Install everything" can be asked for right now. */
export interface EverythingOffer extends EverythingPreview {
  repositories: number;
  /** Repositories the viewer turned off or removed, which including them brings back. */
  excludedRepositories: number;
  /** Repositories that could not be read just now; their extensions are missing from the counts. */
  unread: string[];
  /** Setup is still installing the first extensions, so nothing else can start. */
  settingUp: boolean;
  /** Installed ones with an update, which the same press brings up to date (`main.ts` counts them). */
  updates?: number;
}

export interface EverythingStarted {
  queued: number;
  /** Installed already and switched on again. */
  switchedOn: number;
}

/** How bootstrap reaches the stored listings and the install queue (`main.ts`). */
export interface BootstrapServices {
  peekListing(url: string): { value: RepositoryFetchResult; fetchedAt: number } | null;
  putListing(url: string, value: RepositoryFetchResult): void;
  /** Queues installs on the extensions screen's background queue (`extensionJobs.ts`). */
  enqueueInstalls(items: EverythingInstall[]): void;
  /** Every repository the Extensions screen offers, the community directory's included. */
  catalogue?(): OfficialRepository[];
  /** Download size as the repository gives it. */
  sizeOf?(plugin: SitePlugin): number | undefined;
}

type ReadTarget = Pick<OfficialRepository, 'name' | 'rawRepoUrl' | 'adult'>;
type Lists = Map<string, RepositoryFetchResult | Error>;

export interface RegionState {
  selected: RegionId[];
  /** No selection stored yet: the renderer asks before anything is installed. */
  needsSelection: boolean;
  /** Offered pre-ticked, from the system locale. */
  suggested: RegionId[];
  regions: Region[];
  /** Other regions' repositories are searched for extensions in the selection's languages. */
  crossRegion: boolean;
}

/** An installed catalogue repository that matched only through a region just removed. */
export interface RegionAffectedRepository {
  /** The installed (resolved) URL — the id `setRepositoriesEnabled` takes. */
  url: string;
  name: string;
}

/** The languages these regions cover, or null for all of them. */
function wantedLanguageSet(regions: RegionId[]): Set<string> | null {
  const wanted = wantedLanguages(regions);
  return wanted && new Set(wanted.map((code) => normaliseLanguage(code) ?? code));
}

export class BootstrapService {
  private datastore: DatastoreManager;
  /**
   * Session-only confirmation state, never persisted to disk.
   * Starts `'pending'` on every application launch so confirmation is requested
   * unless the user has explicitly selected Do Not Ask Again (§129.1).
   */
  private sessionDecisions = new Map<string, 'pending' | 'enabled' | 'disabled'>();

  /**
   * Session-only visual privacy state, never persisted to disk.
   * Starts `true` (blurred/protected) on every application launch regardless of
   * previous session unblurring or saved availability preferences (§129.3).
   */
  private sessionBlurs = new Map<string, boolean>();

  /** Per viewer profile: one person unlocking or unblurring is not another doing so. */
  private get sessionDecision(): 'pending' | 'enabled' | 'disabled' {
    return this.sessionDecisions.get(currentProfileId()) ?? 'pending';
  }

  private set sessionDecision(next: 'pending' | 'enabled' | 'disabled') {
    this.sessionDecisions.set(currentProfileId(), next);
  }

  private get sessionBlurred(): boolean {
    return this.sessionBlurs.get(currentProfileId()) ?? true;
  }

  private set sessionBlurred(next: boolean) {
    this.sessionBlurs.set(currentProfileId(), next);
  }

  /**
   * Everything that shows or hides adult content must hear about a change the
   * moment it happens, from whichever surface made it — otherwise each screen
   * holds its own copy of one decision and they drift apart.
   */
  private adultListeners = new Set<() => void>();
  private plugins: PluginManager;
  private notifier: ((progress: BootstrapProgress) => void) | null = null;
  private progress: BootstrapProgress = { phase: 'idle', installed: 0, failed: 0, total: 0 };
  private running: Promise<void> | null = null;
  private locale: string | undefined;
  private services: BootstrapServices | null = null;
  /** The viewer's review, applied by the next run (and only that one). */
  private pendingCustomisation: RegionalCustomisation | null = null;
  /** Set by onboarding's "download everything"; runs after the regional set-up. */
  private pendingDownloadAll = false;

  constructor(datastore: DatastoreManager, plugins: PluginManager) {
    this.datastore = datastore;
    this.plugins = plugins;
    if (typeof (plugins as { setAdultGate?: unknown })?.setAdultGate === 'function') {
      plugins.setAdultGate(() => this.isAdultAllowed());
    }
  }

  public setNotifier(notifier: (progress: BootstrapProgress) => void): void {
    this.notifier = notifier;
  }

  public setServices(services: BootstrapServices): void {
    this.services = services;
  }

  public getProgress(): BootstrapProgress {
    return this.progress;
  }

  // --- adult content -------------------------------------------------------

  /**
   * Adult repositories are opt-in, and the opt-in is the only thing that
   * reveals them. Default false, and read fresh every time rather than cached:
   * turning it off must take effect immediately, everywhere.
   */
  public onAdultChange(listener: () => void): () => void {
    this.adultListeners.add(listener);
    return () => this.adultListeners.delete(listener);
  }

  public notifyAdultChange(): void {
    for (const listener of this.adultListeners) {
      try {
        listener();
      } catch {
        // One broken subscriber must not stop the others hearing about it.
      }
    }
  }

  /** Persistent user preference: whether adult content is enabled by default. */
  public savedAdultEnabled(): boolean {
    const rawEnabled = this.datastore.getString(KEY_ADULT_ENABLED, '');
    if (rawEnabled === 'true') return true;
    if (rawEnabled === 'false') return false;
    return this.datastore.getString(KEY_ADULT_MODE, '') === 'on';
  }

  /** Persistent user preference: whether the startup confirmation prompt is suppressed. */
  public doNotAskAgain(): boolean {
    return this.datastore.getBool(KEY_ADULT_DO_NOT_ASK, false);
  }

  /** True when the startup confirmation prompt should be shown in the current session. */
  public isPromptPending(): boolean {
    return evaluateAdultSessionState({
      savedEnabled: this.savedAdultEnabled(),
      doNotAskAgain: this.doNotAskAgain(),
      sessionDecision: this.sessionDecision,
      sessionBlurred: this.sessionBlurred,
    }).promptPending;
  }

  /**
   * Whether adult content is permitted in the current session right now.
   *
   * While startup confirmation is pending (`!doNotAskAgain && sessionDecision === 'pending'`),
   * adult content remains unavailable (`false`) even if the user's saved preference is enabled,
   * until the user explicitly confirms for the current session (§129.1, §129.8).
   */
  public isAdultAllowed(): boolean {
    return evaluateAdultSessionState({
      savedEnabled: this.savedAdultEnabled(),
      doNotAskAgain: this.doNotAskAgain(),
      sessionDecision: this.sessionDecision,
      sessionBlurred: this.sessionBlurred,
    }).allowed;
  }

  /**
   * Whether adult visual assets should be blurred/protected in the current session.
   * Always `true` on startup and whenever adult content is disabled.
   */
  public isAdultBlurred(): boolean {
    if (!this.isAdultAllowed()) return true;
    return this.sessionBlurred;
  }

  /**
   * Changes only the current session's visual privacy state (Blur / Unblur)
   * without modifying persistent adult content or startup prompt preferences (§129.5).
   */
  public setAdultVisualBlurred(blurred: boolean): boolean {
    if (!this.isAdultAllowed()) {
      this.sessionBlurred = true;
      return true;
    }
    const next = Boolean(blurred);
    if (this.sessionBlurred !== next) {
      this.sessionBlurred = next;
      this.notifyAdultChange();
    }
    return this.sessionBlurred;
  }

  /**
   * Updates the persistent "Do Not Ask Again" startup confirmation preference
   * without altering visual protection state (§129.1, §129.2, §129.7).
   */
  public setDoNotAskAgain(suppress: boolean): boolean {
    const next = Boolean(suppress);
    const saved = this.savedAdultEnabled();
    // If startup confirmation was previously suppressed and is being restored
    // from Settings during an active session, keep the current session's
    // availability decision intact so the startup prompt appears on the next launch.
    if (!next && this.sessionDecision === 'pending' && this.doNotAskAgain()) {
      this.sessionDecision = saved ? 'enabled' : 'disabled';
    }
    this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, next);
    this.datastore.setString(KEY_ADULT_MODE, next ? (saved ? 'on' : 'off') : 'ask');
    this.notifyAdultChange();
    return next;
  }

  /**
   * Three-state summary for backward compatibility and backup/restore (`off` | `ask` | `on`).
   */
  public adultMode(): 'off' | 'ask' | 'on' {
    if (this.doNotAskAgain()) {
      return this.savedAdultEnabled() ? 'on' : 'off';
    }
    const stored = this.datastore.getString(KEY_ADULT_MODE, '');
    if (stored === 'ask') return 'ask';
    if (this.datastore.getString(KEY_ADULT_DO_NOT_ASK, '') === 'false') return 'ask';
    if (stored === 'off' || stored === 'on') return stored;
    return this.savedAdultEnabled() ? 'on' : 'off';
  }

  public setAdultMode(
    mode: 'off' | 'ask' | 'on',
    options?: { blurred?: boolean; doNotAskAgain?: boolean }
  ): 'off' | 'ask' | 'on' {
    this.datastore.setString(KEY_ADULT_MODE, mode);
    if (mode === 'on') {
      const suppress = Boolean(options?.doNotAskAgain);
      this.datastore.setBool(KEY_ADULT_ENABLED, true);
      this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, suppress);
      this.sessionDecision = 'enabled';
    } else if (mode === 'off') {
      const suppress = Boolean(options?.doNotAskAgain);
      this.datastore.setBool(KEY_ADULT_ENABLED, false);
      this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, suppress);
      this.sessionDecision = 'disabled';
    } else {
      this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, false);
      if (this.datastore.getString(KEY_ADULT_ENABLED, '') === '') {
        this.datastore.setBool(KEY_ADULT_ENABLED, false);
      }
      this.sessionDecision = 'pending';
    }
    // Visual protection always resets to true on mode transitions unless explicitly specified while allowed.
    this.sessionBlurred =
      this.isAdultAllowed() && options?.blurred !== undefined ? Boolean(options.blurred) : true;
    this.notifyAdultChange();
    return mode;
  }

  /**
   * Sets the visual presentation for adult content in the current session (Blur vs Unblur).
   * Does NOT alter the underlying adult content enablement setting.
   */
  public unlockAdultForSession(options?: { doNotAskAgain?: boolean; blurred?: boolean }): boolean {
    this.sessionDecision = 'enabled';
    this.sessionBlurred = options?.blurred !== undefined ? Boolean(options.blurred) : false;
    if (options?.doNotAskAgain !== undefined) {
      const suppress = Boolean(options.doNotAskAgain);
      this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, suppress);
      this.datastore.setString(KEY_ADULT_MODE, suppress ? 'on' : 'ask');
    }
    this.notifyAdultChange();
    return true;
  }

  /**
   * Keeps visual protection (blur) active for the current session.
   * Does NOT disable adult content if it was already enabled.
   */
  public lockAdultForSession(options?: { doNotAskAgain?: boolean; blurred?: boolean }): void {
    this.sessionDecision = 'disabled';
    this.sessionBlurred = true;
    if (options?.doNotAskAgain !== undefined) {
      const suppress = Boolean(options.doNotAskAgain);
      this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, suppress);
      this.datastore.setString(KEY_ADULT_MODE, suppress ? 'off' : 'ask');
    }
    this.notifyAdultChange();
  }

  /**
   * Updates adult content availability for both the persistent preference and
   * the current session, without automatically disabling visual protection (§129.2).
   */
  public setAdultAllowed(
    enabled: boolean,
    options?: { doNotAskAgain?: boolean; blurred?: boolean }
  ): boolean {
    const nextEnabled = Boolean(enabled);
    this.datastore.setBool(KEY_ADULT_ENABLED, nextEnabled);
    const suppress =
      options?.doNotAskAgain !== undefined ? Boolean(options.doNotAskAgain) : this.doNotAskAgain();
    this.datastore.setBool(KEY_ADULT_DO_NOT_ASK, suppress);
    this.datastore.setString(
      KEY_ADULT_MODE,
      suppress ? (nextEnabled ? 'on' : 'off') : 'ask'
    );
    this.sessionDecision = nextEnabled ? 'enabled' : 'disabled';
    if (!nextEnabled) {
      this.sessionBlurred = true;
    } else if (options?.blurred !== undefined) {
      this.sessionBlurred = Boolean(options.blurred);
    } else {
      this.sessionBlurred = true;
    }
    this.notifyAdultChange();
    return nextEnabled;
  }

  /** Full snapshot of adult content state for IPC and renderer synchronization. */
  public adultState(): AdultStateSnapshot {
    const adultProviders =
      typeof (this.plugins as { listAdultOnlyProviderNames?: unknown })
        ?.listAdultOnlyProviderNames === 'function'
        ? this.plugins.listAdultOnlyProviderNames()
        : [];
    return {
      mode: this.adultMode(),
      allowed: this.isAdultAllowed(),
      savedEnabled: this.savedAdultEnabled(),
      doNotAskAgain: this.doNotAskAgain(),
      promptPending: this.isPromptPending(),
      blurred: this.isAdultBlurred(),
      adultProviders,
    };
  }

  /** The catalogue as this user should see it. */
  public visibleRepositories(): OfficialRepository[] {
    if (this.isAdultAllowed()) return OFFICIAL_REPOSITORIES;
    return OFFICIAL_REPOSITORIES.filter((repo) => !repo.adult);
  }

  // --- first run -----------------------------------------------------------

  /**
   * Installs the bundled set, once. Returns immediately; watch the notifier.
   *
   * `locale` is the system's (`app.getLocale()`, which only answers once the
   * app is ready), and decides which languages the starting extensions are in.
   */
  public setLocale(locale: string): void {
    this.locale = locale;
  }

  public start(locale?: string): void {
    if (this.running) return;
    if (locale) this.locale = locale;

    // Nothing is installed before the viewer has said where their content is
    // from — existing installs included, for whom the answer is purely
    // additive because `run()` skips every repository already installed.
    if (this.storedRegions() === null) {
      this.progress = { phase: 'needs-regions', installed: 0, failed: 0, total: 0 };
      this.emit();
      return;
    }

    const wanted = wantedLanguageSet(this.storedRegions()!);
    this.plugins.separateLanguageOff((plugin) => !wanted || speaksAny(plugin.language, wanted));

    const completed = this.datastore.getInt(KEY_BOOTSTRAP_DONE, 0);
    if (completed >= BOOTSTRAP_VERSION) {
      this.progress = { phase: 'done', installed: 0, failed: 0, total: 0 };
      return;
    }
    this.launch();
  }

  // --- regions (PRD-54) ----------------------------------------------------

  private storedRegions(): RegionId[] | null {
    const raw = this.datastore.getString(KEY_REGIONS, '');
    if (!raw) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) ? normaliseSelection(parsed.map(String)) : null;
    } catch {
      return null;
    }
  }

  public getRegionState(): RegionState {
    const stored = this.storedRegions();
    const suggested = suggestRegions(this.locale);
    return {
      selected: stored ?? suggested,
      needsSelection: stored === null,
      suggested,
      regions: REGIONS,
      crossRegion: this.datastore.getBool(KEY_CROSS_REGION, true),
    };
  }

  /**
   * Stores a selection and adds what it newly calls for, in the background.
   *
   * Only ever adds: a repository already installed is skipped, so nothing the
   * viewer switched off is switched back on. What a removed region leaves
   * behind is *returned* for review, never disabled here.
   */
  public setRegions(
    selection: readonly string[],
    options: { crossRegion?: boolean; customisation?: RegionalCustomisation; downloadAll?: boolean } = {}
  ): {
    state: RegionState;
    affected: RegionAffectedRepository[];
  } {
    const next = normaliseSelection(selection);
    if (next.length === 0) throw new Error('Choose at least one region.');
    const before = this.storedRegions() ?? [];
    this.datastore.setString(KEY_REGIONS, JSON.stringify(next));
    if (typeof options.crossRegion === 'boolean') this.datastore.setBool(KEY_CROSS_REGION, options.crossRegion);

    const installed = this.plugins.getInstalledRepositories().flatMap((url) => {
      const entry = findOfficialRepository(url);
      return entry ? [{ ...entry, installedUrl: url }] : [];
    });
    const affected = affectedByRemoval(installed, before, next).map((repo) => ({
      url: repo.installedUrl,
      name: repo.name,
    }));

    this.applyCustomisation(options.customisation);
    if (options.downloadAll) this.pendingDownloadAll = true;
    this.launch();
    return { state: this.getRegionState(), affected };
  }

  /** One run at a time; a change made while one is in flight runs after it. */
  private launch(): void {
    const previous = this.running ?? Promise.resolve();
    const current: Promise<void> = previous
      .then(() => this.run())
      .catch((error) => {
        // Bootstrap failing is a degraded first run, never a failed launch.
        this.progress.message = describeError(error);
      })
      .finally(() => {
        /**
         * Only a run that achieved something is remembered.
         *
         * A first launch with no network fails every fetch, and marking the
         * bootstrap complete there would mean the user never gets the bundled
         * repositories at all — the single launch they happened to be offline
         * for would permanently decide it. So: installing nothing *because there
         * was nothing to install* completes; installing nothing because
         * everything failed does not, and the next launch tries again.
         *
         * A partial run does complete. Re-running would re-install what already
         * worked in order to retry what did not, and the extensions screen is
         * the right place to pick up stragglers.
         */
        if (this.progress.installed > 0 || this.progress.total === 0) {
          this.datastore.setInt(KEY_BOOTSTRAP_DONE, BOOTSTRAP_VERSION);
        }
        this.progress.phase = 'done';
        this.emit();
        if (this.running === current) this.running = null;
      });
    this.running = current;
  }

  private emit(): void {
    this.notifier?.({ ...this.progress });
  }

  /**
   * The viewer's review, stored before the run that reads it: excluded
   * extensions join the bulk-install exclusions (so "Install all" later
   * respects them too), and an included video platform is the viewer turning
   * it on.
   */
  private applyCustomisation(customisation: RegionalCustomisation | undefined): void {
    if (!customisation) return;
    const exclude = [...new Set(customisation.exclude ?? [])].filter(Boolean);
    const include = [...new Set(customisation.include ?? [])].filter(Boolean);
    if (exclude.length > 0) this.plugins.addBulkExcluded(exclude);
    this.pendingCustomisation = { include, exclude };
  }

  /** The plan for a selection, against what is installed now. */
  private planFor(regions: RegionId[], crossRegion: boolean): RegionalPlanEntry<OfficialRepository>[] {
    // Installed under a resolved URL, catalogued under the raw one: skip both.
    const already = new Set<string>();
    for (const url of this.plugins.getInstalledRepositories()) {
      already.add(url);
      const entry = findOfficialRepository(url);
      if (entry) already.add(entry.rawRepoUrl);
    }
    for (const repo of OFFICIAL_REPOSITORIES) {
      if (this.plugins.repositoryExclusion(repo.rawRepoUrl)) already.add(repo.rawRepoUrl);
    }
    return planRegionalSetup(OFFICIAL_REPOSITORIES, regions, {
      adultAllowed: this.isAdultAllowed(),
      crossRegion,
      skip: already,
    });
  }

  /** The starter pick for one repository, as the run will make it. */
  private starterOptions(entry: RegionalPlanEntry<OfficialRepository>, allowed: AllowedKeys) {
    // Another region's repository is searched in passing: a smaller share, so
    // the viewer's own region and the shared packs decide most of the first run.
    const inPassing = entry.reason === 'language';
    return {
      languages: entry.languages ?? [],
      anyLanguage: entry.languages === null,
      strictLanguage: entry.strict,
      allowAdult: this.isAdultAllowed(),
      limit: inPassing ? PLUGINS_IN_PASSING : PLUGINS_PER_REPOSITORY,
      perLanguage: inPassing ? PLUGINS_IN_PASSING : PLUGINS_PER_LANGUAGE,
      defaultOffAllowed: allowed,
    };
  }

  /**
   * Reads repository lists a few at a time. `remember` adds each one read to
   * the installed repositories (the run); without it nothing is recorded (the
   * preview, which the viewer may cancel).
   */
  private async readRepositories(
    repos: ReadTarget[],
    options: { remember: boolean; maxAgeMs?: number; onRead?: () => void },
    results: Lists = new Map()
  ): Promise<Lists> {
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < repos.length) {
        const repo = repos[next++];
        const cached = options.maxAgeMs ? this.services?.peekListing(repo.rawRepoUrl) : null;
        if (cached && Date.now() - cached.fetchedAt < (options.maxAgeMs ?? 0)) {
          results.set(repo.rawRepoUrl, cached.value);
        } else {
          try {
            const fetched = await this.plugins.fetchRepository(repo.rawRepoUrl, { remember: options.remember });
            this.services?.putListing(repo.rawRepoUrl, fetched);
            results.set(repo.rawRepoUrl, fetched);
          } catch (error) {
            results.set(repo.rawRepoUrl, error instanceof Error ? error : new Error(describeError(error)));
          }
        }
        options.onRead?.();
      }
    };
    await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, repos.length) }, worker));
    return results;
  }

  /**
   * What a selection would install, for onboarding's review: every extension
   * the starter pick would choose (ticked), the rest of the candidates in the
   * viewer's languages (unticked), and the video platforms (unticked, off by
   * default). Reads lists without adding anything; nothing is stored.
   */
  public async previewRegionalSetup(
    selection: readonly string[],
    options: { crossRegion?: boolean } = {}
  ): Promise<RegionalPreview> {
    const regions = normaliseSelection(selection);
    const plan = this.planFor(regions, options.crossRegion ?? this.datastore.getBool(KEY_CROSS_REGION, true));
    const targets = plan.filter((entry) => entry.install);
    const lists = await this.readRepositories(
      targets.map((entry) => entry.repo),
      { remember: false, maxAgeMs: PREVIEW_LISTING_MAX_AGE_MS }
    );
    const installedNow = new Set(this.plugins.getInstalledPlugins().map((plugin) => plugin.internalName));
    const allowed = new Set(this.plugins.getDefaultOffAllowed());
    // Every video platform listed, so the review can offer them: rank as if allowed.
    const everything = { has: () => true };

    const seen = new Set<string>();
    const extensions: RegionalPreviewExtension[] = [];
    const unread: string[] = [];
    for (const entry of targets) {
      const listed = lists.get(entry.repo.rawRepoUrl);
      if (!listed || listed instanceof Error) {
        unread.push(entry.repo.name);
        continue;
      }
      const picked = new Set(
        pickStarterPlugins(listed.plugins, this.starterOptions(entry, allowed)).map((p) => p.internalName)
      );
      for (const plugin of rankStarterCandidates(listed.plugins, this.starterOptions(entry, everything))) {
        if (seen.has(plugin.internalName) || installedNow.has(plugin.internalName)) continue;
        // Offered all the same: a video platform, and what only a language kept off.
        const why = this.plugins.exclusionOf(plugin, listed.repositoryUrl);
        if (why && why !== 'video-platform' && why !== 'language') continue;
        seen.add(plugin.internalName);
        extensions.push({
          internalName: plugin.internalName,
          name: plugin.name || plugin.internalName,
          language: normaliseLanguage(plugin.language),
          repositoryName: entry.repo.name,
          repositoryUrl: entry.repo.rawRepoUrl,
          selected: picked.has(plugin.internalName),
          defaultOff: extensionHeldOff(plugin, allowed) ? defaultOffPlatform(plugin.internalName, plugin.name) : null,
          status: typeof plugin.status === 'number' ? plugin.status : undefined,
        });
      }
    }
    return { extensions, installFrom: targets.length, repositories: plan.length, unread };
  }

  private async run(): Promise<void> {
    const regions = this.storedRegions();
    if (!regions) return;
    const customisation = this.pendingCustomisation;
    this.pendingCustomisation = null;
    const include = new Set(customisation?.include ?? []);
    const exclude = new Set(customisation?.exclude ?? []);
    const allowAdult = this.isAdultAllowed();
    const allowed = new Set(this.plugins.getDefaultOffAllowed());
    /**
     * PRD-54 §5: every catalogue repository is added, and some are installed
     * from. Adult repositories are added only once adult content is allowed and
     * are never installed from — bootstrapping content nobody asked for is the
     * one thing that must never happen here.
     */
    const plan = this.planFor(regions, this.datastore.getBool(KEY_CROSS_REGION, true));

    this.progress = {
      phase: 'running',
      installed: 0,
      failed: 0,
      total: 0,
      repositoriesRead: 0,
      repositoriesTotal: plan.length,
    };
    this.emit();

    // Lists first — every repository's, which also adds it — so `total` is a
    // real denominator from the first install rather than a number that climbs
    // while the bar is already moving.
    const lists = await this.readRepositories(
      plan.map((entry) => entry.repo),
      {
        remember: true,
        onRead: () => {
          this.progress.repositoriesRead = (this.progress.repositoriesRead ?? 0) + 1;
          this.emit();
        },
      }
    );

    const plans: Array<{
      repo: OfficialRepository;
      /**
       * The URL `fetchRepository` actually resolved to, which is what it
       * registered as installed. Stamping plugins with the *requested* URL
       * instead would file them under a repository the app does not consider
       * installed, and the extensions screen would show an orphaned group.
       */
      repositoryUrl: string;
      plugins: SitePlugin[];
    }> = [];
    const taken = new Set(this.plugins.getInstalledPlugins().map((plugin) => plugin.internalName));

    for (const entry of plan) {
      const listed = lists.get(entry.repo.rawRepoUrl);
      if (!listed || listed instanceof Error) {
        // A repository only being added, or searched in passing, is not a failure of the run.
        if (entry.install && entry.reason === 'regional') {
          this.progress.failed += 1;
          this.progress.message = `${entry.repo.name}: ${describeError(listed)}`;
        }
        continue;
      }
      if (listed.plugins.length === 0 && !entry.install) {
        // Nothing to offer: `addRepository` refuses these, and so does this.
        this.plugins.removeRepository(listed.repositoryUrl, false);
        continue;
      }
      /**
       * The viewer's languages, working ones first, nothing marked down, no
       * video platform they have not turned on — see `starterPlugins.ts` —
       * then their own review on top.
       *
       * Adult plugins are not downloaded at all while adult content is off.
       * `PluginManager` already refuses to *offer* an NSFW provider, so that
       * is not the safety mechanism — that one is central and cannot be
       * bypassed. This is about not fetching, translating and storing
       * archives the user has given no indication of wanting.
       */
      const picked = entry.install ? pickStarterPlugins(listed.plugins, this.starterOptions(entry, allowed)) : [];
      const extra = listed.plugins.filter(
        (plugin) =>
          include.has(plugin.internalName) &&
          Number(plugin.status) !== 0 &&
          (allowAdult || !isAdultPlugin(plugin))
      );
      // An included video platform is the viewer turning it on.
      const platforms = extra.filter((plugin) => isDefaultOffExtension(plugin));
      if (platforms.length > 0) {
        this.plugins.setDefaultOffAllowed(
          platforms.map((plugin) => allowedExtensionKey(plugin.internalName)),
          true
        );
      }
      const usable = [...picked, ...extra].filter((plugin) => {
        if (taken.has(plugin.internalName) || exclude.has(plugin.internalName)) return false;
        const why = this.plugins.exclusionOf(plugin, listed.repositoryUrl);
        if (why && why !== 'language') return false;
        taken.add(plugin.internalName);
        return true;
      });
      if (usable.length === 0) continue;
      plans.push({ repo: entry.repo, repositoryUrl: listed.repositoryUrl, plugins: usable });
      this.progress.total += usable.length;
    }
    // Downloaded earlier and kept off for their language: on, now that it is chosen.
    const wanted = wantedLanguageSet(regions);
    const waiting = new Set(this.plugins.getLanguageOffExtensions());
    const nowWanted = [...this.plugins.getInstalledPluginRecords().map((record) => record.meta), ...plans.flatMap((p) => p.plugins)]
      .filter((plugin) => waiting.has(plugin.internalName) && (!wanted || speaksAny(plugin.language, wanted)))
      .map((plugin) => plugin.internalName);
    if (nowWanted.length > 0) this.plugins.setExtensionsEnabled(nowWanted, true);
    this.emit();

    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < plans.length) {
        const plan = plans[next++];
        this.progress.repository = plan.repo.name;
        this.emit();

        for (const plugin of plan.plugins) {
          try {
            const result = await this.plugins.installPlugin(plugin, plan.repositoryUrl, { newest: true });
            if (result.ok) this.progress.installed += 1;
            else this.progress.failed += 1;
          } catch {
            this.progress.failed += 1;
          }
          this.emit();
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(REPOSITORY_CONCURRENCY, plans.length) }, worker)
    );

    this.progress.repository = undefined;

    if (this.pendingDownloadAll) {
      this.pendingDownloadAll = false;
      await this.downloadEverything().catch((error) => {
        this.progress.message = describeError(error);
      });
    }
  }

  /**
   * Setup's "download everything": every catalogue repository's list is read
   * and stored, and every eligible extension in them is queued on the
   * extensions screen's background queue, as "Install everything" does with
   * nothing extra ticked. Progress of the reading is setup's own.
   *
   * What the viewer excluded is not even read, and adult extensions are never
   * part of it: nobody has asked for them here.
   */
  private async downloadEverything(): Promise<EverythingStarted> {
    const allowAdult = this.isAdultAllowed();
    const repos = OFFICIAL_REPOSITORIES.filter(
      (repo) =>
        repo.verified !== false && (!repo.adult || allowAdult) && !this.plugins.repositoryExclusion(repo.rawRepoUrl)
    ).sort((a, b) => Number(b.bundled === true) - Number(a.bundled === true));

    this.progress = {
      ...this.progress,
      phase: 'running',
      repository: undefined,
      repositoriesRead: 0,
      repositoriesTotal: repos.length,
      message: 'Reading every repository',
    };
    this.emit();

    const lists = await this.readRepositories(repos, {
      remember: true,
      onRead: () => {
        this.progress.repositoriesRead = (this.progress.repositoriesRead ?? 0) + 1;
        this.emit();
      },
    });
    const started = this.queueEverything(this.planFrom(repos, lists, false), {});

    this.progress = {
      ...this.progress,
      repositoriesRead: undefined,
      repositoriesTotal: undefined,
      queued: started.queued,
      message:
        started.queued > 0
          ? `${started.queued} extension${started.queued === 1 ? '' : 's'} queued in Extensions`
          : 'Every repository is up to date',
    };
    this.emit();
    return started;
  }

  // --- install everything ----------------------------------------------------

  /** Being read, and what the dialog last showed the sums of; only the second is ever installed. */
  private everythingLists: Lists = new Map();
  private everythingShown: Lists = new Map();
  private everythingReading: Promise<Lists> | null = null;
  private everythingWaiting = new Set<() => void>();
  private onEverythingRead: ((read: number, total: number) => void) | null = null;
  /** Stopped in this session; one cut short by closing the app is in the datastore. */
  private stoppedEverything: EverythingOptions | null = null;

  /**
   * Every repository on the Extensions screen: the catalogue, and the ones the viewer added.
   *
   * One that was dead when the catalogue was last checked is read as well. The
   * screen lists it once it answers again, and what it holds then stayed "Not
   * installed" however often everything was installed (35 of them, 2026-12-25).
   */
  private everythingTargets(): ReadTarget[] {
    const allowAdult = this.isAdultAllowed();
    const catalogue = (this.services?.catalogue?.() ?? OFFICIAL_REPOSITORIES).filter((repo) => !repo.adult || allowAdult);
    const known = new Set(
      [...OFFICIAL_REPOSITORIES, ...catalogue].flatMap((repo) => [
        canonicalRepoAddress(repo.rawRepoUrl),
        repositoryIdentity(repo.rawRepoUrl),
      ])
    );
    const own = this.plugins
      .getInstalledRepositories()
      .filter((url) => !known.has(canonicalRepoAddress(url)) && !known.has(repositoryIdentity(url)))
      .map((url) => ({ name: url, rawRepoUrl: url }));
    return [...[...catalogue].sort((a, b) => Number(b.bundled === true) - Number(a.bundled === true)), ...own];
  }

  /** The plan for these lists, against what is installed and excluded now. */
  private planFrom(targets: ReadTarget[], lists: Lists, adultAllowed: boolean): EverythingPlan {
    const wanted = wantedLanguageSet(this.storedRegions() ?? suggestRegions(this.locale));
    const allowed = new Set(this.plugins.getDefaultOffAllowed());
    return planEverything({
      repositories: targets.flatMap((target) => {
        const listed = lists.get(target.rawRepoUrl);
        return listed && !(listed instanceof Error)
          ? [{ repositoryUrl: listed.repositoryUrl, adult: target.adult, plugins: listed.plugins }]
          : [];
      }),
      installed: new Map(
        this.plugins
          .getInstalledPluginRecords()
          .map(({ internalName, meta }) => [
            internalName,
            { plugin: meta, repositoryUrl: this.plugins.repositoryIdOf(internalName) },
          ])
      ),
      isRepositoryExcluded: (url) => this.plugins.repositoryExclusion(url) !== null,
      // No repository, so the answer is about the extension alone.
      exclusionOf: (plugin) => this.plugins.exclusionOf(plugin, ''),
      isHeldOff: (plugin) => extensionHeldOff(plugin, allowed),
      isAdult: isAdultPlugin,
      adultAllowed,
      isWanted: (plugin) => !wanted || speaksAny(plugin.language, wanted),
      sizeOf: (plugin) => this.services?.sizeOf?.(plugin),
      hasFailed: (internalName, copies) => !worthTrying(this.plugins.failures?.get(internalName), copies),
    });
  }

  /**
   * What "Install everything" would do, for its dialog. Reads every list that
   * is not fresh and adds nothing. Asked again while it is still reading, it
   * waits for the same reading rather than starting another.
   */
  public async offerEverything(onRead?: (read: number, total: number) => void): Promise<EverythingOffer> {
    const targets = this.everythingTargets();
    this.onEverythingRead = onRead ?? null;
    let stalled: ReturnType<typeof setTimeout> | undefined;
    let giveUp: () => void = () => {};
    const quiet = new Promise<void>((resolve) => (giveUp = resolve));
    const waitOn = () => {
      clearTimeout(stalled);
      stalled = setTimeout(giveUp, PREVIEW_STALL_MS);
    };
    this.everythingWaiting.add(waitOn);
    waitOn();
    if (!this.everythingReading) {
      const lists: Lists = new Map();
      this.everythingLists = lists;
      this.everythingReading = this.readRepositories(
        targets,
        {
          remember: false,
          maxAgeMs: PREVIEW_LISTING_MAX_AGE_MS,
          onRead: () => {
            this.onEverythingRead?.(lists.size, targets.length);
            for (const waiting of this.everythingWaiting) waiting();
          },
        },
        lists
      ).finally(() => {
        this.everythingReading = null;
      });
    }
    await Promise.race([this.everythingReading, quiet]);
    clearTimeout(stalled);
    this.everythingWaiting.delete(waitOn);

    const lists: Lists = new Map(this.everythingLists);
    this.everythingShown = lists;
    const read = targets.filter((target) => isRead(lists.get(target.rawRepoUrl)));
    return {
      ...previewOf(this.planFrom(targets, lists, this.isAdultAllowed())),
      repositories: read.length,
      excludedRepositories: read.filter((target) => this.isTargetExcluded(target, lists)).length,
      unread: targets.filter((target) => !read.includes(target)).map((target) => target.name),
      settingUp: this.running !== null,
    };
  }

  /**
   * Starts it, from the lists the dialog has just shown.
   *
   * An excluded repository is brought back and an installed extension switched
   * on at once. One that has to be downloaded first keeps its exclusion until
   * it has arrived (`installAndSwitchOn`), so stopping halfway leaves the rest
   * exactly as the viewer had it.
   */
  public installEverything(options: EverythingOptions): EverythingStarted {
    if (this.running) throw new Error('Your first extensions are still being installed. Try again when they have finished.');
    const targets = this.everythingTargets();
    const lists = this.everythingShown;
    const plan = this.planFrom(targets, lists, this.isAdultAllowed());

    const back = targets.filter((target) => this.isTargetExcluded(target, lists));
    const kept = options.includeExcluded ? targets : targets.filter((target) => !back.includes(target));
    this.plugins.keepRepositories(
      kept.flatMap((target) => {
        const listed = lists.get(target.rawRepoUrl);
        return isRead(listed) && listed.plugins.length > 0 ? [{ asked: target.rawRepoUrl, url: listed.repositoryUrl }] : [];
      })
    );
    if (options.includeExcluded) {
      const off = new Set(this.plugins.getDisabledRepositories());
      const repositories = [
        ...back.flatMap((target) => {
          const listed = lists.get(target.rawRepoUrl);
          return isRead(listed) ? [target.rawRepoUrl, listed.repositoryUrl] : [target.rawRepoUrl];
        }),
        ...this.plugins
          .getInstalledPluginRecords()
          .map((record) => this.plugins.repositoryIdOf(record.internalName)),
      ].filter((url) => off.has(url));
      if (repositories.length > 0) this.plugins.setRepositoriesEnabled([...new Set(repositories)], true);
    }
    return this.queueEverything(plan, options);
  }

  /** Off before queued, so none of them answers a search in the meantime. */
  private queueEverything(plan: EverythingPlan, options: EverythingOptions): EverythingStarted {
    const switchOn = plan.switchedOff.filter((entry) => isPicked(entry, options));
    const platforms = switchOn.filter((entry) => entry.platform).map((entry) => allowedExtensionKey(entry.internalName));
    const own = switchOn
      .filter((entry) => !entry.platform && this.plugins.exclusionOf(entry, '') === 'off')
      .map((entry) => entry.internalName);
    if (platforms.length > 0) this.plugins.setDefaultOffAllowed(platforms, true);
    if (own.length > 0) this.plugins.setExtensionsEnabled(own, true);

    const entries = plan.entries.filter((entry) => isPicked(entry, options));
    const off = entries.filter((entry) => entry.off).map((entry) => entry.plugin.internalName);
    if (options.includeOtherLanguages) {
      if (plan.languageOff.length > 0) this.plugins.setExtensionsEnabled(plan.languageOff, true);
    } else if (off.length > 0) this.plugins.setOffForLanguage(off);
    this.stoppedEverything = null;
    if (entries.length > 0) {
      this.datastore.setObject(KEY_EVERYTHING, {
        includeExcluded: options.includeExcluded === true,
        includeVideoPlatforms: options.includeVideoPlatforms === true,
        includeOtherLanguages: options.includeOtherLanguages === true,
      });
      this.services?.enqueueInstalls(
        entries.map(({ plugin, repositoryUrl, switchOn: held, adult }) => ({ plugin, repositoryUrl, switchOn: held, adult }))
      );
    }
    return { queued: entries.length, switchedOn: switchOn.length + (options.includeOtherLanguages ? plan.languageOff.length : 0) };
  }

  /**
   * The last job has ended. One that was stopped can be gone on with while the
   * app is open; trying a failed one again afterwards does not change that.
   */
  public everythingEnded(stopped: boolean): void {
    if (stopped) this.stoppedEverything = this.unfinishedEverything();
    this.datastore.setObject(KEY_EVERYTHING, null);
  }

  /** The viewer does not want to go on with it. */
  public forgetEverything(): void {
    this.stoppedEverything = null;
    this.datastore.setObject(KEY_EVERYTHING, null);
  }

  /** The choices of a run that was stopped, or cut short by closing the app. */
  public unfinishedEverything(): EverythingOptions | null {
    return this.stoppedEverything ?? this.datastore.getObject<EverythingOptions | null>(KEY_EVERYTHING, null);
  }

  private isTargetExcluded(target: ReadTarget, lists: Lists): boolean {
    const listed = lists.get(target.rawRepoUrl);
    return (
      this.plugins.repositoryExclusion(target.rawRepoUrl) !== null ||
      (isRead(listed) && this.plugins.repositoryExclusion(listed.repositoryUrl) !== null)
    );
  }
}

const isRead = (listed: RepositoryFetchResult | Error | undefined): listed is RepositoryFetchResult =>
  listed !== undefined && !(listed instanceof Error);
