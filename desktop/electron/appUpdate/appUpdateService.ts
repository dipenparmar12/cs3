import {
  checksumsAsset,
  parseChecksums,
  selectUpdate,
  type GithubRelease,
  type Platform,
  type UpdateChannel,
  type UpdateOffer,
} from './releaseSelection.ts';
import { describeError } from '../../src/utils/errors.ts';

/** Check each launch and daily thereafter. Downloads never initiate installation. */

export const RELEASES_URL = 'https://api.github.com/repos/dipenparmar12/cs3/releases?per_page=20';
const SETTLE_MS = 15_000;
const DAY_MS = 24 * 60 * 60 * 1000;

const KEY = {
  channel: 'app_update_channel',
  autoDownload: 'app_update_auto_download',
  autoCheck: 'app_update_auto_check',
  skipped: 'app_update_skipped_version',
  state: 'app_update_last_check',
  etag: 'app_update_etag',
  releases: 'app_update_releases',
} as const;

export type CheckResult =
  | { kind: 'up-to-date' }
  | { kind: 'available'; version: string }
  | { kind: 'error'; message: string }
  | { kind: 'unavailable'; message: string };

export interface AppUpdateState {
  current: string;
  channel: UpdateChannel;
  autoCheck: boolean;
  autoDownload: boolean;
  restartSupported: boolean;
  /** False in a development build or smoke run: nothing is ever checked. */
  enabled: boolean;
  checking: boolean;
  lastCheckedAt?: number;
  lastResult?: CheckResult;
  available?: UpdateOffer;
  skipped?: string;
  /** Phase 3: the in-app download of `available`, verified before it can run. */
  download?: {
    version: string;
    phase: 'downloading' | 'verified' | 'failed';
    received: number;
    total: number;
    /** Only once verified: the file that may be run. */
    path?: string;
    message?: string;
  };
}

interface Stored {
  lastCheckedAt?: number;
  lastAutoCheckAt?: number;
  lastResult?: CheckResult;
  backoffUntil?: number;
  /** Set by a 404: automatic checks stop until the running version changes. */
  stoppedForVersion?: string;
}

export interface AppUpdateDeps {
  store: {
    getString(key: string, fallback?: string): string | undefined;
    setString(key: string, value: string): void;
    getBool(key: string, fallback?: boolean): boolean;
    setBool(key: string, value: boolean): void;
    getObject<T>(key: string, fallback: T): T | null;
    setObject(key: string, value: unknown): void;
  };
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  currentVersion: string;
  platform: Platform;
  /** False for a development build or a smoke run. */
  enabled: boolean;
  openExternal: (url: string) => Promise<void> | void;
  /**
   * Downloads `url` to `targetPath` and checks its SHA-256 (main:
   * `FastChunkDownloader`, which deletes a file that does not match). True
   * only for a verified file (AGENTS §12, SEC-03).
   */
  downloadVerified?: (input: {
    url: string;
    sha256: string;
    signal: AbortSignal;
    targetPath: string;
    onProgress: (received: number, total: number) => void;
  }) => Promise<boolean>;
  /** Where an update is saved (the viewer's Downloads folder). */
  downloadDir?: () => string;
  /** Runs a verified installer (and, where the installer replaces the app, quits). */
  launchInstaller?: (path: string, sha256: string) => Promise<void> | void;
  log: (event: string, data?: Record<string, unknown>) => void;
  now?: () => number;
}

export class AppUpdateService {
  private readonly deps: AppUpdateDeps;
  private readonly now: () => number;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private checking = false;
  private listeners = new Set<(state: AppUpdateState) => void>();
  private download: AppUpdateState['download'];

  private transfer?: AbortController;
  private background = false;
  private digest?: string;
  private installing = false;
  private disposed = false;
  private checkedThisLaunch = false;

  private cancelTransfer(): void {
    this.transfer?.abort();
    this.download = undefined;
    this.digest = undefined;
  }

  constructor(deps: AppUpdateDeps) {
    this.deps = deps;
    this.now = deps.now ?? Date.now;
  }

  onChange(listener: (state: AppUpdateState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const state = this.getState();
    for (const listener of this.listeners) listener(state);
  }

  private stored(): Stored {
    return this.deps.store.getObject<Stored>(KEY.state, {}) ?? {};
  }

  private record(patch: Partial<Stored>): void {
    this.deps.store.setObject(KEY.state, { ...this.stored(), ...patch });
  }

  private channel(): UpdateChannel {
    return this.deps.store.getString(KEY.channel, 'stable') === 'beta' ? 'beta' : 'stable';
  }

  private autoCheck(): boolean {
    return this.deps.store.getBool(KEY.autoCheck, true);
  }

  /** The offer from the releases last fetched, under today's settings. No network. */
  private offer(): UpdateOffer | undefined {
    const releases = this.deps.store.getObject<GithubRelease[]>(KEY.releases, []) ?? [];
    const { offer } = selectUpdate({
      releases,
      current: this.deps.currentVersion,
      channel: this.channel(),
      platform: this.deps.platform,
      skipped: this.deps.store.getString(KEY.skipped, '') || undefined,
    });
    return offer ?? undefined;
  }

  getState(): AppUpdateState {
    const stored = this.stored();
    const skipped = this.deps.store.getString(KEY.skipped, '') || undefined;
    return {
      current: this.deps.currentVersion,
      channel: this.channel(),
      autoCheck: this.autoCheck(),
      autoDownload: this.deps.store.getBool(KEY.autoDownload, true),
      restartSupported: this.deps.platform.os === 'win32' && this.deps.platform.kind === 'installed'
        && Boolean(this.offer()?.asset.name.endsWith('-installer.exe')),
      enabled: this.deps.enabled,
      checking: this.checking,
      lastCheckedAt: stored.lastCheckedAt,
      lastResult: stored.lastResult,
      available: this.deps.enabled ? this.offer() : undefined,
      skipped,
      download: this.download,
    };
  }

  /** Arms the next automatic check. Idempotent; re-armed after every run and settings change. */
  schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.deps.enabled) return;
    const stored = this.stored();
    if (stored.stoppedForVersion === this.deps.currentVersion) return;
    if (this.disposed || !this.autoCheck()) return;
    const delay = this.checkedThisLaunch ? DAY_MS : SETTLE_MS;
    const wait = Math.min(2_147_483_647, Math.max(delay, (stored.backoffUntil ?? 0) - this.now()));
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.check({ automatic: true }).finally(() => this.schedule());
    }, wait);
    this.timer.unref?.();
  }

  async check(options: { automatic?: boolean } = {}): Promise<AppUpdateState> {
    if (this.disposed || !this.deps.enabled || this.checking || (options.automatic && !this.autoCheck())) return this.getState();
    const now = this.now();
    if (options.automatic) this.checkedThisLaunch = true;
    if (options.automatic) this.record({ lastAutoCheckAt: now });
    this.checking = true;
    this.emit();
    try {
      const etag = this.deps.store.getString(KEY.etag, '') || undefined;
      const response = await this.deps.fetch(RELEASES_URL, {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(etag ? { 'If-None-Match': etag } : {}),
        },
      });
      if (response.status === 304) {
        this.finish(now, this.resultForOffer());
      } else if (response.status === 404) {
        const message = 'Updates cannot be checked for this build: its release page is not public.';
        this.record({ stoppedForVersion: this.deps.currentVersion });
        this.finish(now, { kind: 'unavailable', message });
      } else if (response.status === 403 || response.status === 429) {
        const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
        const retryAfter = Number(response.headers.get('retry-after')) * 1000;
        const until = retryAfter > 0 ? now + retryAfter : reset > now ? reset : now + DAY_MS;
        this.record({ backoffUntil: until });
        this.finish(now, { kind: 'error', message: 'GitHub asked to slow down; checking again later.' });
      } else if (!response.ok) {
        this.finish(now, { kind: 'error', message: `GitHub answered HTTP ${response.status}.` });
      } else {
        const body = (await response.json()) as unknown;
        if (!Array.isArray(body)) throw new Error('GitHub did not answer with a release list.');
        const releases = (body as GithubRelease[]).map(trimRelease);
        this.deps.store.setObject(KEY.releases, releases);
        const tag = response.headers.get('etag');
        if (tag) this.deps.store.setString(KEY.etag, tag);
        this.record({ backoffUntil: undefined });
        const { ignored } = selectUpdate({
          releases,
          current: this.deps.currentVersion,
          channel: this.channel(),
          platform: this.deps.platform,
        });
        if (ignored.length > 0) this.deps.log('app_update_ignored_release', { tags: ignored });
        this.finish(now, this.resultForOffer());
      }
    } catch (error) {
      this.finish(now, { kind: 'error', message: describeError(error) });
    } finally {
      this.checking = false;
      const state = this.getState();
      if (this.download && state.available?.version !== this.download.version) this.cancelTransfer();
      if (options.automatic && state.autoCheck && state.autoDownload && state.lastResult?.kind === 'available') {
        void this.downloadUpdate(true).catch(() => this.deps.log('app_update_download_failed'));
      }
      this.emit();
    }
    return this.getState();
  }

  private resultForOffer(): CheckResult {
    const offer = this.offer();
    return offer ? { kind: 'available', version: offer.version } : { kind: 'up-to-date' };
  }

  private finish(at: number, result: CheckResult): void {
    this.record({ lastCheckedAt: at, lastResult: result });
    this.deps.log('app_update_check', { result: result.kind, ...(result.kind === 'available' ? { version: result.version } : {}) });
  }

  setSettings(patch: { channel?: UpdateChannel; autoCheck?: boolean; autoDownload?: boolean }): AppUpdateState {
    if (patch.channel === 'stable' || patch.channel === 'beta') this.deps.store.setString(KEY.channel, patch.channel);
    if (typeof patch.autoCheck === 'boolean') this.deps.store.setBool(KEY.autoCheck, patch.autoCheck);
    if (typeof patch.autoDownload === 'boolean') this.deps.store.setBool(KEY.autoDownload, patch.autoDownload);
    if (this.download && (this.download.version !== this.offer()?.version ||
      (this.background && this.transfer && (!this.autoCheck() || !this.getState().autoDownload)))) this.cancelTransfer();
    this.checkedThisLaunch = false;
    this.schedule();
    this.emit();
    return this.getState();
  }

  skip(version: string): AppUpdateState {
    if (this.download?.version === version.replace(/^v/, '')) this.cancelTransfer();
    this.deps.store.setString(KEY.skipped, version.replace(/^v/, ''));
    this.emit();
    return this.getState();
  }

  unskip(): AppUpdateState {
    this.deps.store.setString(KEY.skipped, '');
    this.emit();
    return this.getState();
  }

  async openDownload(): Promise<boolean> {
    const offer = this.offer();
    const url = offer?.asset.url || offer?.pageUrl;
    if (!url || !/^https:\/\//.test(url)) return false;
    await this.deps.openExternal(url);
    return true;
  }

  /**
   * Downloads the offered file and verifies it against the release's
   * `SHA256SUMS.txt` (decided 2026-10-23). No checksum for the file, or a
   * mismatch: nothing is kept, and the release page opens instead.
   */
  async downloadUpdate(automatic = false): Promise<AppUpdateState> {
    if (this.disposed || !this.deps.enabled || this.transfer || this.installing) return this.getState();
    const offer = this.offer();
    if (!offer || !this.deps.downloadVerified || !this.deps.downloadDir ||
        (this.download?.phase === 'verified' && this.download.version === offer.version)) return this.getState();
    const controller = new AbortController();
    this.transfer = controller;
    this.background = automatic;
    this.download = { version: offer.version, phase: 'downloading', received: 0, total: offer.asset.size };
    this.emit();
    try {
      return await this.fetchUpdate(automatic, controller.signal);
    } finally {
      this.transfer = undefined;
    }
  }

  private async fetchUpdate(automatic: boolean, signal: AbortSignal): Promise<AppUpdateState> {
    const offer = this.offer();
    if (!offer || !this.deps.downloadVerified || !this.deps.downloadDir) return this.getState();
    const fail = async (message: string) => {
      if (signal.aborted) return this.getState();
      this.download = { version: offer.version, phase: 'failed', received: 0, total: offer.asset.size, message };
      this.deps.log('app_update_download_failed', { version: offer.version, reason: message });
      this.emit();
      if (!automatic && offer.pageUrl) await this.deps.openExternal(offer.pageUrl);
      return this.getState();
    };

    const releases = this.deps.store.getObject<GithubRelease[]>(KEY.releases, []) ?? [];
    const sumsAsset = checksumsAsset(releases, offer.version);
    if (!sumsAsset) return fail('This release publishes no checksums, so it cannot be verified.');
    let expected: string | undefined;
    try {
      const response = await this.deps.fetch(sumsAsset.browser_download_url, { signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      expected = parseChecksums(await response.text()).get(offer.asset.name);
    } catch (error) {
      return fail(`The checksums could not be read (${describeError(error)}).`);
    }
    if (signal.aborted) return this.getState();
    if (!expected) return fail('This release lists no checksum for this file, so it cannot be verified.');

    const targetPath = `${this.deps.downloadDir()}/${offer.asset.name}`;
    this.download = { version: offer.version, phase: 'downloading', received: 0, total: offer.asset.size };
    this.emit();
    let lastEmit = 0;
    const ok = await this.deps.downloadVerified({
      url: offer.asset.url,
      sha256: expected,
      signal,
      targetPath,
      onProgress: (received, total) => {
        if (signal.aborted) return;
        this.download = { version: offer.version, phase: 'downloading', received, total: total || offer.asset.size };
        if (this.now() - lastEmit > 500) {
          lastEmit = this.now();
          this.emit();
        }
      },
    }).catch(() => false);
    if (signal.aborted) return this.getState();
    if (!ok) return fail('The download did not match its published checksum, so it was deleted.');
    this.digest = expected;
    this.download = { version: offer.version, phase: 'verified', received: offer.asset.size, total: offer.asset.size, path: targetPath };
    this.deps.log('app_update_downloaded', { version: offer.version, file: offer.asset.name });
    this.emit();
    return this.getState();
  }

  /** Runs only a file this launch downloaded and verified. */
  async installUpdate(): Promise<boolean> {
    if (this.download?.phase !== 'verified' || !this.download.path || !this.deps.launchInstaller) return false;
    if (this.installing || !this.digest || this.download.version !== this.offer()?.version) return false;
    this.installing = true;
    const current = this.download;
    try {
      await this.deps.launchInstaller(this.download.path, this.digest);
      return true;
    } catch {
      if (this.download === current) {
        this.download = { ...current, phase: 'failed', message: 'Could not install the update. Download it again.' };
        this.emit();
      }
      return false;
    } finally {
      this.installing = false;
    }
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTransfer();
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}

/** Only what selection needs is kept (the list is stored between checks). */
function trimRelease(release: GithubRelease): GithubRelease {
  return {
    tag_name: String(release.tag_name ?? ''),
    name: release.name ?? null,
    body: typeof release.body === 'string' ? release.body.slice(0, 8000) : null,
    draft: Boolean(release.draft),
    prerelease: Boolean(release.prerelease),
    published_at: release.published_at ?? null,
    html_url: release.html_url,
    assets: (release.assets ?? []).map((a) => ({
      name: String(a.name),
      size: Number(a.size) || 0,
      browser_download_url: String(a.browser_download_url),
    })),
  };
}
