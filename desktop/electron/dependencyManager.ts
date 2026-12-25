/**
 * Centralized background dependency manager & smart reminder persistence.
 *
 * Lives in the Electron main process independent of every renderer screen so
 * users can finish onboarding, browse, search, or watch while the helper tools
 * (`aria2c`, `yt-dlp`, `ffmpeg`/`ffprobe`, `mpv`) download, extract, verify,
 * and configure themselves asynchronously.
 *
 * Delegates every download, integrity check, extraction, and binary probe to
 * `BinaryDownloader` — never introduces a second download stack.
 */

import type { BinaryDownloader, BinarySetupDetail } from './binaryDownloader.ts';
import { aria2Source, ffmpegSources, installHint, mpvMacMirrors, ytDlpMirrors } from './platform/binarySources.ts';
import {
  applyReminderAction,
  computeOverallPercent,
  isActiveState,
  normalizeReminderPrefs,
  reconcileInterruptedDependencies,
} from './platform/dependencyReminders.ts';
import { scopedLogger } from './logging/logger.ts';
import { describeError } from '../src/utils/errors.ts';
import type {
  DependencyItemSnapshot,
  DependencyManagerSnapshot,
  DependencyReminderAction,
  DependencyReminderPrefs,
  OptionalDependencyId,
} from '../src/types/dependencies.ts';

const log = scopedLogger('runtime');

const MAX_CONCURRENT_INSTALLS = 2;
const PROGRESS_BROADCAST_MS = 220;
const PREFS_KEY = 'dep_reminder_prefs';
const IN_FLIGHT_KEY = 'dep_in_flight_ids';

const ORDERED_IDS: readonly OptionalDependencyId[] = ['aria2c', 'yt-dlp', 'ffmpeg', 'mpv'];

interface DependencyMeta {
  id: OptionalDependencyId;
  title: string;
  technicalName: string;
  benefit: string;
}

const META: Record<OptionalDependencyId, DependencyMeta> = {
  aria2c: {
    id: 'aria2c',
    title: 'Faster downloads',
    technicalName: 'aria2c',
    benefit: 'Accelerates movie and episode downloads with multiple simultaneous connections.',
  },
  'yt-dlp': {
    id: 'yt-dlp',
    title: 'Stream downloads',
    technicalName: 'yt-dlp',
    benefit: 'Downloads streaming playlists (HLS/DASH) and extracts tricky web video links.',
  },
  ffmpeg: {
    id: 'ffmpeg',
    title: 'Audio & video converter',
    technicalName: 'FFmpeg & FFprobe',
    benefit: 'Plays surround sound (AC-3, E-AC-3, DTS) and inspects unusual video files.',
  },
  mpv: {
    id: 'mpv',
    title: 'High-performance player',
    technicalName: 'mpv',
    benefit: 'Plays 4K, HDR and surround sound at full quality, using your graphics card (66 MB).',
  },
};

export interface DependencyStore {
  getObject<T>(key: string, defaultValue?: T): T | undefined;
  setObject(key: string, value: unknown): void;
}

export interface DependencyManagerDeps {
  binaryDownloader: BinaryDownloader;
  store: DependencyStore;
  onConfigured: (id: OptionalDependencyId) => Promise<void>;
  onSnapshot?: (snapshot: DependencyManagerSnapshot) => void;
  onUnexpectedError?: (id: OptionalDependencyId, error: unknown) => void;
  platform?: NodeJS.Platform;
  arch?: string;
}

export class DependencyManager {
  private readonly binaryDownloader: BinaryDownloader;
  private readonly store: DependencyStore;
  private readonly onConfigured: (id: OptionalDependencyId) => Promise<void>;
  private readonly onSnapshot?: (snapshot: DependencyManagerSnapshot) => void;
  private readonly onUnexpectedError?: (id: OptionalDependencyId, error: unknown) => void;
  private readonly platform: NodeJS.Platform;
  private readonly arch: string;

  private readonly items = new Map<OptionalDependencyId, DependencyItemSnapshot>();
  private readonly queue: OptionalDependencyId[] = [];
  private readonly activeControllers = new Map<OptionalDependencyId, AbortController>();
  private readonly pauseRequested = new Set<OptionalDependencyId>();
  private readonly cancelRequested = new Set<OptionalDependencyId>();
  private broadcastTimer: NodeJS.Timeout | null = null;
  private disposed = false;

  constructor(deps: DependencyManagerDeps) {
    this.binaryDownloader = deps.binaryDownloader;
    this.store = deps.store;
    this.onConfigured = deps.onConfigured;
    this.onSnapshot = deps.onSnapshot;
    this.onUnexpectedError = deps.onUnexpectedError;
    this.platform = deps.platform ?? process.platform;
    this.arch = deps.arch ?? process.arch;

    this.reconcileOnStartup();
  }

  private canInstallInApp(id: OptionalDependencyId): boolean {
    switch (id) {
      case 'aria2c':
        return Boolean(aria2Source(this.platform, this.arch));
      case 'yt-dlp':
        return ytDlpMirrors(this.platform, this.arch).length > 0;
      case 'ffmpeg':
        return ffmpegSources(this.platform, this.arch).length > 0;
      case 'mpv':
        return this.platform === 'win32' || (this.platform === 'darwin' && mpvMacMirrors(this.arch).length > 0);
    }
  }

  private hintFor(id: OptionalDependencyId): string | undefined {
    if (this.canInstallInApp(id)) return undefined;
    if (id === 'yt-dlp') return undefined;
    return installHint(id, this.platform);
  }

  /**
   * Reconciles disk state and any interrupted operations from a previous crash
   * or unexpected app exit. Partial files are cleaned and never marked ready.
   */
  private reconcileOnStartup(): void {
    const cleaned = this.binaryDownloader.cleanupTempArtifacts();
    if (cleaned > 0) {
      log.info('dependency_temp_cleaned', { removed: cleaned });
    }

    const persisted = this.store.getObject<OptionalDependencyId[]>(IN_FLIGHT_KEY, []) ?? [];
    this.syncFromDisk();

    const installedMap: Record<OptionalDependencyId, boolean> = {
      aria2c: this.items.get('aria2c')?.state === 'ready',
      'yt-dlp': this.items.get('yt-dlp')?.state === 'ready',
      ffmpeg: this.items.get('ffmpeg')?.state === 'ready',
      mpv: this.items.get('mpv')?.state === 'ready',
    };
    const interrupted = reconcileInterruptedDependencies(persisted, installedMap);
    for (const id of interrupted) {
      const item = this.items.get(id);
      if (item && item.state !== 'ready') {
        item.state = 'failed';
        item.error = 'Installation was interrupted when the app closed. Retry to finish.';
        item.statusMessage = item.error;
      }
    }
    if (persisted.length > 0) {
      this.store.setObject(IN_FLIGHT_KEY, []);
    }

    // Record session bump + firstSeenAt when optional dependencies are missing.
    const prefs = this.getReminderPrefs();
    const now = Date.now();
    const hasMissing = ORDERED_IDS.some((id) => {
      const item = this.items.get(id);
      return item && item.canInstallInApp && item.state !== 'ready';
    });
    if (hasMissing) {
      const next: DependencyReminderPrefs = {
        ...prefs,
        firstSeenAt: prefs.firstSeenAt || now,
        sessionCount: prefs.onboardingSeen ? prefs.sessionCount + 1 : prefs.sessionCount,
      };
      this.saveReminderPrefs(next);
    }
  }

  /** Reads actual binary presence and origins from BinaryDownloader without touching active jobs. */
  public syncFromDisk(): DependencyManagerSnapshot {
    const check = this.binaryDownloader.checkBinaries();
    const origins = check.origins;

    const diskReady: Record<OptionalDependencyId, boolean> = {
      aria2c: check.aria2,
      'yt-dlp': check.ytdlp,
      ffmpeg: check.ffmpeg && check.ffprobe,
      mpv: check.mpv,
    };

    for (const id of ORDERED_IDS) {
      const prev = this.items.get(id);
      const originInfo = origins[id];
      const ready = diskReady[id];
      const meta = META[id];
      const installable = this.canInstallInApp(id);

      // Keep active/paused/failed UI state unless the tool is now present on disk.
      if (prev && !ready && (isActiveState(prev.state) || prev.state === 'paused' || prev.state === 'failed')) {
        prev.origin = originInfo.origin;
        prev.path = originInfo.path ?? undefined;
        prev.version = originInfo.version;
        continue;
      }

      this.items.set(id, {
        ...meta,
        state: ready ? 'ready' : 'not-installed',
        canInstallInApp: installable,
        installHint: this.hintFor(id),
        origin: originInfo.origin,
        version: originInfo.version,
        path: originInfo.path ?? undefined,
        percent: ready ? 100 : 0,
        downloadedBytes: 0,
        totalBytes: 0,
        statusMessage: ready ? undefined : prev?.state === 'failed' ? prev.statusMessage : undefined,
        error: ready ? undefined : prev?.state === 'failed' ? prev.error : undefined,
      });
    }

    return this.getSnapshot();
  }

  public refresh(): DependencyManagerSnapshot {
    const snap = this.syncFromDisk();
    this.emitSnapshotNow();
    return snap;
  }

  public getSnapshot(): DependencyManagerSnapshot {
    const items = ORDERED_IDS.map((id) => ({ ...this.items.get(id)! }));
    const activeCount = items.filter((i) => isActiveState(i.state)).length;
    const pausedCount = items.filter((i) => i.state === 'paused').length;
    const failedCount = items.filter((i) => i.state === 'failed').length;
    const readyCount = items.filter((i) => i.state === 'ready').length;
    return {
      items,
      activeCount,
      pausedCount,
      failedCount,
      readyCount,
      overallPercent: computeOverallPercent(items),
      updatedAt: Date.now(),
    };
  }

  private persistInFlight(): void {
    const running = ORDERED_IDS.filter((id) => {
      const s = this.items.get(id)?.state;
      return s !== undefined && isActiveState(s);
    });
    this.store.setObject(IN_FLIGHT_KEY, running);
  }

  private emitSnapshotNow(): void {
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    this.onSnapshot?.(this.getSnapshot());
  }

  private emitSnapshotThrottled(): void {
    if (this.broadcastTimer) return;
    this.broadcastTimer = setTimeout(() => {
      this.broadcastTimer = null;
      this.onSnapshot?.(this.getSnapshot());
    }, PROGRESS_BROADCAST_MS);
  }

  /**
   * Queues one or more optional dependencies for background installation.
   * Returns immediately with the updated snapshot — never blocks the caller.
   */
  public install(ids: readonly OptionalDependencyId[]): DependencyManagerSnapshot {
    const unique = Array.from(new Set(ids)).filter((id) => this.items.has(id));
    if (unique.length === 0) return this.getSnapshot();

    let queuedAny = false;
    for (const id of unique) {
      const item = this.items.get(id);
      if (!item) continue;
      // Deduplicate: ignore already-active or already-ready tools.
      if (isActiveState(item.state) || item.state === 'ready') continue;

      if (!item.canInstallInApp) {
        item.state = 'failed';
        item.error = item.installHint ?? installHint(id === 'yt-dlp' ? 'aria2c' : id, this.platform);
        item.statusMessage = item.error;
        item.percent = 0;
        continue;
      }

      this.pauseRequested.delete(id);
      this.cancelRequested.delete(id);
      item.state = 'queued';
      item.percent = 0;
      item.downloadedBytes = 0;
      item.totalBytes = 0;
      item.speedFormatted = undefined;
      item.etaFormatted = undefined;
      item.error = undefined;
      item.statusMessage = 'Waiting to start…';
      if (!this.queue.includes(id)) {
        this.queue.push(id);
      }
      queuedAny = true;
    }

    if (queuedAny) {
      this.recordReminderAction('started-install');
      this.persistInFlight();
      this.pump();
    }

    this.emitSnapshotNow();
    return this.getSnapshot();
  }

  public pause(id: OptionalDependencyId): DependencyManagerSnapshot {
    const item = this.items.get(id);
    if (!item) return this.getSnapshot();

    // If queued, dequeue immediately into paused.
    const qIdx = this.queue.indexOf(id);
    if (qIdx >= 0) {
      this.queue.splice(qIdx, 1);
      item.state = 'paused';
      item.statusMessage = 'Paused';
      item.speedFormatted = undefined;
      item.etaFormatted = undefined;
      this.persistInFlight();
      this.emitSnapshotNow();
      return this.getSnapshot();
    }

    // If actively downloading, abort its transfer and mark paused.
    const controller = this.activeControllers.get(id);
    if (controller) {
      this.pauseRequested.add(id);
      item.state = 'paused';
      item.statusMessage = 'Paused';
      item.speedFormatted = undefined;
      item.etaFormatted = undefined;
      controller.abort();
      this.persistInFlight();
      this.emitSnapshotNow();
    }
    return this.getSnapshot();
  }

  public resume(id: OptionalDependencyId): DependencyManagerSnapshot {
    const item = this.items.get(id);
    if (!item) return this.getSnapshot();
    if (item.state === 'paused' || item.state === 'failed' || item.state === 'not-installed') {
      return this.install([id]);
    }
    return this.getSnapshot();
  }

  public retry(id: OptionalDependencyId): DependencyManagerSnapshot {
    return this.resume(id);
  }

  public cancel(id: OptionalDependencyId): DependencyManagerSnapshot {
    const item = this.items.get(id);
    if (!item) return this.getSnapshot();

    const qIdx = this.queue.indexOf(id);
    if (qIdx >= 0) {
      this.queue.splice(qIdx, 1);
    }

    const controller = this.activeControllers.get(id);
    if (controller) {
      this.cancelRequested.add(id);
      this.pauseRequested.delete(id);
      controller.abort();
    }

    item.state = 'not-installed';
    item.percent = 0;
    item.downloadedBytes = 0;
    item.totalBytes = 0;
    item.speedFormatted = undefined;
    item.etaFormatted = undefined;
    item.statusMessage = undefined;
    item.error = undefined;

    this.persistInFlight();
    this.emitSnapshotNow();
    return this.getSnapshot();
  }

  private pump(): void {
    if (this.disposed) return;
    while (this.activeControllers.size < MAX_CONCURRENT_INSTALLS && this.queue.length > 0) {
      const next = this.queue.shift()!;
      const item = this.items.get(next);
      if (!item || item.state !== 'queued') continue;
      void this.runOne(next);
    }
  }

  private async runOne(id: OptionalDependencyId): Promise<void> {
    const item = this.items.get(id);
    if (!item) return;

    const controller = new AbortController();
    this.activeControllers.set(id, controller);
    item.state = 'downloading';
    item.percent = Math.max(2, item.percent);
    item.statusMessage = `Starting ${item.title.toLowerCase()}…`;
    item.error = undefined;
    this.persistInFlight();
    this.emitSnapshotNow();

    let lastStatus = '';

    const onDetail = (detail: BinarySetupDetail) => {
      if (this.pauseRequested.has(id) || this.cancelRequested.has(id)) return;
      lastStatus = detail.status;
      item.state = detail.stage;
      item.percent = Math.max(0, Math.min(99, detail.percent));
      item.statusMessage = detail.status;
      if (typeof detail.downloadedBytes === 'number') item.downloadedBytes = detail.downloadedBytes;
      if (typeof detail.totalBytes === 'number') item.totalBytes = detail.totalBytes;
      if (detail.speedFormatted) item.speedFormatted = detail.speedFormatted;
      if (detail.etaFormatted) item.etaFormatted = detail.etaFormatted;
      this.emitSnapshotThrottled();
    };

    try {
      log.info('dependency_install_started', { id, platform: this.platform, arch: this.arch });
      let ok = false;
      const opts = { signal: controller.signal, onDetail };
      if (id === 'aria2c') ok = await this.binaryDownloader.setupAria2(undefined, opts);
      else if (id === 'yt-dlp') ok = await this.binaryDownloader.setupYtDlp(undefined, opts);
      else if (id === 'ffmpeg') ok = await this.binaryDownloader.setupFfmpeg(undefined, opts);
      else if (id === 'mpv') ok = await this.binaryDownloader.setupMpv(undefined, opts);

      if (this.cancelRequested.has(id)) {
        this.cancelRequested.delete(id);
        this.binaryDownloader.cleanupTempArtifacts();
        item.state = 'not-installed';
        item.percent = 0;
        item.statusMessage = undefined;
        item.error = undefined;
        log.info('dependency_install_cancelled', { id });
        return;
      }

      if (this.pauseRequested.has(id)) {
        this.pauseRequested.delete(id);
        item.state = 'paused';
        item.statusMessage = 'Paused';
        item.speedFormatted = undefined;
        item.etaFormatted = undefined;
        log.info('dependency_install_paused', { id });
        return;
      }

      if (!ok) {
        item.state = 'failed';
        item.percent = 0;
        item.speedFormatted = undefined;
        item.etaFormatted = undefined;
        item.error = lastStatus || `${item.technicalName} installation failed.`;
        item.statusMessage = item.error;
        log.warn('dependency_install_failed', { id, reason: item.error });
        return;
      }

      // Configure dependency immediately so dependent features unlock without restart.
      item.state = 'configuring';
      item.percent = 98;
      item.speedFormatted = undefined;
      item.etaFormatted = undefined;
      item.statusMessage = `Configuring ${item.title.toLowerCase()}…`;
      this.emitSnapshotNow();

      await this.onConfigured(id);

      const fresh = this.binaryDownloader.resolveBinaryWithOrigin(id);
      item.state = 'ready';
      item.percent = 100;
      item.origin = fresh.origin;
      item.path = fresh.path ?? undefined;
      item.version = fresh.version;
      item.error = undefined;
      item.statusMessage = `${item.title} ready`;
      log.info('dependency_install_ready', { id, origin: fresh.origin, version: fresh.version });
    } catch (error) {
      if (this.cancelRequested.has(id) || this.pauseRequested.has(id)) return;
      const reason = describeError(error);
      item.state = 'failed';
      item.percent = 0;
      item.speedFormatted = undefined;
      item.etaFormatted = undefined;
      item.error = reason;
      item.statusMessage = reason;
      log.error('dependency_install_exception', { id, error: reason });
      this.onUnexpectedError?.(id, error);
    } finally {
      this.activeControllers.delete(id);
      this.persistInFlight();
      this.emitSnapshotNow();
      this.pump();
    }
  }

  // ── Smart Reminder Persistence ───────────────────────────────────────────

  public getReminderPrefs(): DependencyReminderPrefs {
    return normalizeReminderPrefs(this.store.getObject(PREFS_KEY));
  }

  private saveReminderPrefs(prefs: DependencyReminderPrefs): DependencyReminderPrefs {
    const clean = normalizeReminderPrefs(prefs);
    this.store.setObject(PREFS_KEY, clean);
    // Turning reminders off also settles the missing-parts badge.
    this.emitSnapshotThrottled();
    return clean;
  }

  public updateReminderPrefs(partial: Partial<DependencyReminderPrefs>): DependencyReminderPrefs {
    const current = this.getReminderPrefs();
    return this.saveReminderPrefs({ ...current, ...partial });
  }

  public recordReminderAction(
    action: DependencyReminderAction,
    suppressedId?: OptionalDependencyId
  ): DependencyReminderPrefs {
    const current = this.getReminderPrefs();
    const updated = applyReminderAction(current, action, Date.now(), suppressedId);
    return this.saveReminderPrefs(updated);
  }

  public recordUsageTick(elapsedMs: number): DependencyReminderPrefs {
    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return this.getReminderPrefs();
    const current = this.getReminderPrefs();
    if (!current.enabled || !current.onboardingSeen) return current;
    // Cap a single tick at 5 minutes so sleep/wake jumps don't skew active usage.
    const clamped = Math.min(elapsedMs, 5 * 60 * 1000);
    return this.saveReminderPrefs({
      ...current,
      activeUsageMs: current.activeUsageMs + clamped,
    });
  }

  /** Aborts any in-flight downloads cleanly on app quit. */
  public dispose(): void {
    this.disposed = true;
    if (this.broadcastTimer) {
      clearTimeout(this.broadcastTimer);
      this.broadcastTimer = null;
    }
    this.queue.length = 0;
    for (const controller of this.activeControllers.values()) {
      controller.abort();
    }
    this.activeControllers.clear();
  }
}
