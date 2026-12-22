import fs from 'fs';
import os from 'node:os';
import {
  aria2Source,
  extraSearchDirs,
  ffmpegSources,
  installHint,
  mpvMacMirrors,
  windowsTar,
  ytDlpMirrors,
} from './platform/binarySources.ts';
import {
  getSharedProbeCache,
  isPreferBundled,
  orderBinaryCandidates,
  probeManagedBinaryAsync,
  probeManagedBinarySync,
  resolveBinaryCandidate,
  systemSearchDirs,
  type ManagedToolName,
  type ToolResolution,
} from './platform/toolResolver.ts';
import path from 'path';
import { app } from 'electron';
import child_process from 'child_process';
import { FastChunkDownloader, type DownloadMirror, type DownloadProgress } from './fastDownloader';
import { fetchJson } from './torrent/http';
import { formatSetupSize } from '../src/utils/format.ts';

export interface BinaryTestResult {
  ok: boolean;
  version?: string;
  path?: string;
  error?: string;
}

export interface BinarySetupDetail {
  stage: 'downloading' | 'installing' | 'verifying';
  status: string;
  percent: number;
  downloadedBytes?: number;
  totalBytes?: number;
  speedFormatted?: string;
  etaFormatted?: string;
}

export interface BinarySetupOptions {
  signal?: AbortSignal;
  onDetail?: (detail: BinarySetupDetail) => void;
}

const MANAGED_TOOLS = new Set<string>(['aria2c', 'yt-dlp', 'ffmpeg', 'ffprobe', 'mpv']);

/** Per-platform sources live in `platform/binarySources.ts`; these are this machine's. */
const MIRRORS_YTDLP = ytDlpMirrors(process.platform, process.arch);

export class BinaryDownloader {
  private binDir: string;
  private inFlightAria2: Promise<boolean> | null = null;
  private inFlightYtDlp: Promise<boolean> | null = null;
  private inFlightFfmpeg: Promise<boolean> | null = null;
  private inFlightAll: Promise<{ ok: boolean; message: string }> | null = null;

  constructor() {
    this.binDir = app ? path.join(app.getPath('userData'), 'bin') : path.join(process.cwd(), 'bin');
    if (!fs.existsSync(this.binDir)) {
      try {
        fs.mkdirSync(this.binDir, { recursive: true });
      } catch {
        /* best effort */
      }
    }
  }

  public getBinDir(): string {
    return this.binDir;
  }

  /**
   * Where the bundled media runtime lives.
   *
   * `tools/package/build-media-runtime.mjs` stages ffmpeg, ffprobe and mpv into
   * `desktop/media-runtime/`, and `extraResources` copies that to
   * `resources/media/`. Both are listed so a dev checkout resolves the same
   * binaries the packaged app will.
   */
  private bundledDirs(): string[] {
    return [
      ...(app?.isPackaged ? [path.join(process.resourcesPath, 'media')] : []),
      path.join(process.cwd(), 'media-runtime'),
    ];
  }

  /**
   * Resolves a managed helper tool with System-First, App-Fallback precedence
   * (PRD-57), gated by cached compatibility criteria.
   *
   * When a compatible system-wide tool exists (`PATH` or `extraSearchDirs`),
   * it is used directly without duplicating or shadowing it. Otherwise the
   * bundled (`resources/media` / `desktop/media-runtime`) and app-managed
   * (`userData/bin`) copies serve as fallback.
   *
   * Set `CS3_PREFER_BUNDLED=1` or enable "Prefer bundled runtimes" in Settings
   * to invert back to bundled-first (also used by release smoke tests).
   */
  public resolveBinaryWithOrigin(name: ManagedToolName): ToolResolution {
    const preferBundled = isPreferBundled();
    // Pair `ffprobe` with the directory of a verified system `ffmpeg` so both
    // tools come from the same FFmpeg build whenever possible.
    let pairedSystemDir: string | null = null;
    if (name === 'ffprobe' && !preferBundled) {
      const ffmpegRes = this.resolveBinaryWithOrigin('ffmpeg');
      if (ffmpegRes.origin === 'system' && ffmpegRes.path) {
        pairedSystemDir = path.dirname(ffmpegRes.path);
      }
    }

    const candidates = orderBinaryCandidates({
      name,
      preferBundled,
      bundledDirs: this.bundledDirs(),
      binDir: this.binDir,
      cwdBinDir: path.join(process.cwd(), 'bin'),
      systemDirs: systemSearchDirs(),
      pairedSystemDir,
    });

    return resolveBinaryCandidate(
      candidates,
      (file) => fs.existsSync(file),
      (candidate) => probeManagedBinarySync(name, candidate.exePath, getSharedProbeCache())
    );
  }

  public resolveBinary(name: string): string | null {
    if (MANAGED_TOOLS.has(name)) {
      return this.resolveBinaryWithOrigin(name as ManagedToolName).path;
    }

    const exe = process.platform === 'win32' ? `${name}.exe` : name;
    const systemDirs = [
      ...(process.env.PATH || '').split(path.delimiter),
      ...extraSearchDirs(process.platform, os.homedir()),
    ];
    const fallbackDirs = [...this.bundledDirs(), this.binDir, path.join(process.cwd(), 'bin')];
    const orderedDirs = isPreferBundled() ? [...fallbackDirs, ...systemDirs] : [...systemDirs, ...fallbackDirs];

    for (const dir of orderedDirs) {
      if (!dir) continue;
      const candidate = path.join(dir, exe);
      if (fs.existsSync(candidate)) return candidate;
    }
    return null;
  }

  /**
   * Pre-warms fingerprinted system binary probes off the main thread during
   * background startup so cold launches do not block Electron's event loop.
   */
  public async warmSystemProbes(): Promise<void> {
    if (isPreferBundled()) return;
    const tools: ManagedToolName[] = ['ffmpeg', 'ffprobe', 'mpv', 'yt-dlp', 'aria2c'];
    const sysDirs = systemSearchDirs();
    await Promise.all(
      tools.map(async (name) => {
        const exe = process.platform === 'win32' ? `${name}.exe` : name;
        for (const dir of sysDirs) {
          if (!dir) continue;
          const candidate = path.join(dir, exe);
          if (!fs.existsSync(candidate)) continue;
          const outcome = await probeManagedBinaryAsync(name, candidate, getSharedProbeCache());
          if (outcome.ok) break;
        }
      })
    );
  }

  /** True when this tool came out of the box rather than from the system or a download. */
  public isBundled(name: string): boolean {
    if (MANAGED_TOOLS.has(name)) {
      return this.resolveBinaryWithOrigin(name as ManagedToolName).origin === 'bundled';
    }
    const resolved = this.resolveBinary(name);
    if (!resolved) return false;
    return this.bundledDirs().some((dir) => resolved.startsWith(dir + path.sep));
  }

  public checkBinaries(): {
    aria2: boolean;
    ytdlp: boolean;
    ffmpeg: boolean;
    ffprobe: boolean;
    mpv: boolean;
    /**
     * Which of these came out of the box.
     *
     * Carried separately so the UI can say "included" rather than "installed".
     */
    bundled: { ffmpeg: boolean; ffprobe: boolean; mpv: boolean };
    /** Per-tool origin, resolved path, version, and skipped-system diagnostics (PRD-57). */
    origins: Record<ManagedToolName, ToolResolution>;
  } {
    const aria2Res = this.resolveBinaryWithOrigin('aria2c');
    const ytdlpRes = this.resolveBinaryWithOrigin('yt-dlp');
    const ffmpegRes = this.resolveBinaryWithOrigin('ffmpeg');
    const ffprobeRes = this.resolveBinaryWithOrigin('ffprobe');
    const mpvRes = this.resolveBinaryWithOrigin('mpv');

    return {
      aria2: aria2Res.path !== null,
      ytdlp: ytdlpRes.path !== null,
      ffmpeg: ffmpegRes.path !== null,
      ffprobe: ffprobeRes.path !== null,
      mpv: mpvRes.path !== null,
      bundled: {
        ffmpeg: ffmpegRes.origin === 'bundled',
        ffprobe: ffprobeRes.origin === 'bundled',
        mpv: mpvRes.origin === 'bundled',
      },
      origins: {
        aria2c: aria2Res,
        'yt-dlp': ytdlpRes,
        ffmpeg: ffmpegRes,
        ffprobe: ffprobeRes,
        mpv: mpvRes,
      },
    };
  }

  /**
   * Tests an existing binary by executing it with a version flag.
   */
  public async testBinary(
    name: 'aria2c' | 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'mpv'
  ): Promise<BinaryTestResult> {
    const binPath = this.resolveBinary(name);
    if (!binPath) {
      return { ok: false, error: `${name} is not installed` };
    }

    // Refresh the cached probe verdict on explicit test.
    getSharedProbeCache().delete(`bin:${name}:${binPath}`);

    const flag =
      name === 'yt-dlp' || name === 'mpv' ? '--version' : name === 'aria2c' ? '-v' : '-version';
    // On Windows, `mpv.com` beside `mpv.exe` prints stdout where `mpv.exe` does not.
    let probePath = binPath;
    if (process.platform === 'win32' && name === 'mpv' && binPath.toLowerCase().endsWith('.exe')) {
      const comPath = binPath.slice(0, -4) + '.com';
      if (fs.existsSync(comPath)) probePath = comPath;
    }

    // The first start of a new 125 MB mpv has run past 10 s.
    const timeout = name === 'mpv' ? 30_000 : name === 'yt-dlp' ? 20_000 : 10_000;
    return new Promise((resolve) => {
      child_process.execFile(probePath, [flag], { timeout, windowsHide: true }, (err, stdout, stderr) => {
        if (err && !stdout && !stderr) {
          resolve({ ok: false, path: binPath, error: err.message });
          return;
        }

        const out = (stdout || stderr || '').trim();
        const firstLine = out.split('\n')[0]?.trim() || `${name} executable ready`;
        resolve({ ok: true, version: firstLine, path: binPath });
      });
    });
  }

  /** An mpv just put in place: the first start is the slow one, so a failure is checked once more. */
  private async testNewMpv(): Promise<BinaryTestResult> {
    const first = await this.testBinary('mpv');
    return first.ok ? first : this.testBinary('mpv');
  }

  /**
   * Tests all 4 tools in parallel.
   */
  public async testAllBinaries(): Promise<{
    aria2: BinaryTestResult;
    ytdlp: BinaryTestResult;
    ffmpeg: BinaryTestResult;
    ffprobe: BinaryTestResult;
  }> {
    const [aria2, ytdlp, ffmpeg, ffprobe] = await Promise.all([
      this.testBinary('aria2c'),
      this.testBinary('yt-dlp'),
      this.testBinary('ffmpeg'),
      this.testBinary('ffprobe'),
    ]);
    return { aria2, ytdlp, ffmpeg, ffprobe };
  }

  /**
   * Removes installed binaries so the user can perform a fresh install.
   */
  public removeBinary(
    name: 'aria2c' | 'yt-dlp' | 'ffmpeg' | 'ffprobe' | 'mpv' | 'media' | 'downloads' | 'all'
  ): boolean {
    const targets: string[] = [];
    if (name === 'aria2c' || name === 'downloads' || name === 'all') {
      targets.push('aria2c.exe', 'aria2c');
    }
    if (name === 'yt-dlp' || name === 'downloads' || name === 'all') {
      targets.push('yt-dlp.exe', 'yt-dlp');
    }
    if (name === 'ffmpeg' || name === 'media' || name === 'all') {
      targets.push('ffmpeg.exe', 'ffmpeg');
    }
    if (name === 'ffprobe' || name === 'media' || name === 'all') {
      targets.push('ffprobe.exe', 'ffprobe');
    }
    /**
     * `media` deliberately does not include mpv. Removing the ffmpeg pair is how
     * a user repairs a broken probe; taking the native engine with it would
     * silently undo a 32 MB download they made on purpose.
     */
    if (name === 'mpv' || name === 'all') {
      targets.push('mpv.exe', 'mpv.com', 'mpv');
    }

    let anyRemoved = false;
    for (const exe of targets) {
      const file = path.join(this.binDir, exe);
      if (fs.existsSync(file)) {
        try {
          fs.unlinkSync(file);
          anyRemoved = true;
        } catch (e) {
          console.warn(`Could not remove ${file}:`, e);
        }
      }
    }
    if (name === 'mpv' || name === 'all') {
      const mpvApp = path.join(this.binDir, 'mpv.app');
      if (fs.existsSync(mpvApp)) {
        try {
          fs.rmSync(mpvApp, { recursive: true, force: true });
          anyRemoved = true;
        } catch (e) {
          console.warn(`Could not remove ${mpvApp}:`, e);
        }
      }
    }
    return anyRemoved;
  }

  /**
   * Removes orphaned `.part` files and `*-tmp*` extraction folders left behind
   * after a cancelled download or an unexpected app exit.
   */
  public cleanupTempArtifacts(): number {
    let removed = 0;
    try {
      if (!fs.existsSync(this.binDir)) return 0;
      for (const entry of fs.readdirSync(this.binDir)) {
        const isTemp =
          entry.endsWith('.part') ||
          /^ffmpeg-\d+\./.test(entry) ||
          /^ffmpeg-tmp/.test(entry) ||
          entry === 'aria2.zip' ||
          entry === 'aria2-tmp' ||
          entry === 'mpv.7z' ||
          entry === 'mpv-macos.tar.gz' ||
          entry === 'mpv-tmp';
        if (!isTemp) continue;
        try {
          fs.rmSync(path.join(this.binDir, entry), { recursive: true, force: true });
          removed++;
        } catch {
          /* best effort */
        }
      }
    } catch {
      /* best effort */
    }
    return removed;
  }

  /**
   * Makes a downloaded Unix executable runnable on macOS and Linux.
   *
   * On Apple silicon macOS, the kernel refuses to run an arm64 Mach-O binary
   * without a valid code signature (killing it with SIGKILL / exit 137). Valid
   * Developer ID signatures (e.g. Martin Riedl's notarized ffmpeg) are kept
   * untouched; only unsigned or invalidated binaries receive an ad-hoc
   * signature. Any `com.apple.quarantine` attribute is stripped best-effort.
   */
  private prepareUnixBinary(targetPath: string, bundleDir?: string): void {
    if (process.platform === 'win32') return;
    if (fs.existsSync(targetPath)) {
      try {
        fs.chmodSync(targetPath, 0o755);
      } catch {
        /* reported by the verification probe */
      }
    }
    if (process.platform !== 'darwin') return;

    const xattrTarget = bundleDir ?? targetPath;
    if (fs.existsSync(xattrTarget)) {
      try {
        child_process.execFileSync(
          'xattr',
          bundleDir ? ['-dr', 'com.apple.quarantine', xattrTarget] : ['-d', 'com.apple.quarantine', xattrTarget],
          { timeout: 10_000, stdio: 'pipe' }
        );
      } catch {
        /* attribute absent or xattr unavailable — fine */
      }
    }

    if (fs.existsSync(targetPath)) {
      const verified = child_process.spawnSync('codesign', ['-v', targetPath], {
        timeout: 10_000,
        stdio: 'pipe',
      });
      if (verified.status !== 0) {
        try {
          child_process.execFileSync('codesign', ['--force', '--sign', '-', targetPath], {
            timeout: 15_000,
            stdio: 'pipe',
          });
        } catch {
          /* verification probe below reports if execution still fails */
        }
      }
    }
  }

  /**
   * Fast native archive extraction (zip, 7z, tar.gz, tar.xz) with cross-platform fallbacks.
   */
  private extractArchive(archivePath: string, destinationDir: string): { ok: boolean; error?: string } {
    try {
      fs.mkdirSync(destinationDir, { recursive: true });
    } catch {
      /* ignore */
    }

    /*
     * Arguments, never a command string (audit SEC-04, CWE-78): the paths come
     * from the user profile, and on macOS/Linux `unzip "…"` ran through
     * /bin/sh, where a `$(…)` or backtick in the path is executed. PowerShell
     * reads the paths from its environment, so they are never parsed as script.
     */
    const runAttempt = (cmd: string, args: string[], timeout = 60_000, env?: NodeJS.ProcessEnv): string | null => {
      const res = child_process.spawnSync(cmd, args, {
        windowsHide: true,
        timeout,
        stdio: 'pipe',
        ...(env ? { env } : {}),
      });
      if (res.status === 0) return null;
      return res.error?.message || res.stderr?.toString().trim() || `${cmd} exited with code ${res.status}`;
    };

    const errors: string[] = [];

    if (process.platform === 'win32') {
      // System32's libarchive tar by path: a GNU tar earlier on PATH reads
      // neither zip nor mpv's 7z, and Expand-Archive below cannot read 7z.
      const tar = windowsTar() ?? 'tar.exe';
      const tarErr = runAttempt(tar, ['-xf', archivePath, '-C', destinationDir]);
      if (tarErr === null) return { ok: true };
      errors.push(`tar: ${tarErr}`);

      if (archivePath.toLowerCase().endsWith('.zip')) {
        const psErr = runAttempt(
          'powershell',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Expand-Archive -LiteralPath $env:CS3_ARCHIVE -DestinationPath $env:CS3_DESTINATION -Force',
          ],
          60_000,
          { ...process.env, CS3_ARCHIVE: archivePath, CS3_DESTINATION: destinationDir }
        );
        if (psErr === null) return { ok: true };
        errors.push(`powershell: ${psErr}`);
      }
      return { ok: false, error: errors.join('; ') };
    }

    const lower = archivePath.toLowerCase();
    const attempts: Array<[string, string[]]> = lower.endsWith('.tar.xz')
      ? [['tar', ['-xJf', archivePath, '-C', destinationDir]]]
      : lower.endsWith('.tar.gz') || lower.endsWith('.tgz')
        ? [['tar', ['-xzf', archivePath, '-C', destinationDir]]]
        : [
            // macOS `/usr/bin/tar` is bsdtar and unpacks zip without needing unzip;
            // on Linux try unzip first, then bsdtar/tar, then python3's zipfile module.
            ...(process.platform === 'darwin'
              ? ([
                  ['tar', ['-xf', archivePath, '-C', destinationDir]],
                  ['unzip', ['-o', '-q', archivePath, '-d', destinationDir]],
                ] as Array<[string, string[]]>)
              : ([
                  ['unzip', ['-o', '-q', archivePath, '-d', destinationDir]],
                  ['bsdtar', ['-xf', archivePath, '-C', destinationDir]],
                  ['python3', ['-m', 'zipfile', '-e', archivePath, destinationDir]],
                ] as Array<[string, string[]]>)),
          ];

    for (const [cmd, args] of attempts) {
      const err = runAttempt(cmd, args);
      if (err === null) return { ok: true };
      errors.push(`${cmd}: ${err}`);
    }
    return { ok: false, error: errors.join('; ') };
  }

  /**
   * High-speed parallel download & configuration for FFmpeg and FFprobe.
   */
  public async setupFfmpeg(
    onStatus?: (status: string, percent: number) => void,
    options?: BinarySetupOptions
  ): Promise<boolean> {
    if (this.inFlightFfmpeg) return this.inFlightFfmpeg;

    const emit = (
      stage: BinarySetupDetail['stage'],
      status: string,
      percent: number,
      p?: DownloadProgress
    ) => {
      onStatus?.(status, percent);
      options?.onDetail?.({
        stage,
        status,
        percent,
        downloadedBytes: p?.downloadedBytes,
        totalBytes: p?.totalBytes,
        speedFormatted: p?.speedFormatted,
        etaFormatted: p?.etaFormatted,
      });
    };

    this.inFlightFfmpeg = (async () => {
      // Test before downloading if binaries already exist (system-native or bundled/managed)
      const ffmpegOrigin = this.resolveBinaryWithOrigin('ffmpeg').origin;
      const ffprobeOrigin = this.resolveBinaryWithOrigin('ffprobe').origin;
      const test = await this.testBinary('ffmpeg');
      const testProbe = await this.testBinary('ffprobe');
      if (test.ok && testProbe.ok) {
        const msg =
          ffmpegOrigin === 'system' && ffprobeOrigin === 'system'
            ? `Using system-installed FFmpeg & FFprobe (${test.version || 'verified'}).`
            : 'Media components verified and ready.';
        emit('verifying', msg, 100);
        return true;
      }

      const plan = ffmpegSources(process.platform, process.arch);
      if (plan.length === 0) {
        emit('downloading', installHint('ffmpeg', process.platform), 0);
        return false;
      }

      emit('downloading', 'Connecting to high-speed media mirrors...', 5);

      const ext = process.platform === 'win32' ? '.exe' : '';
      const totalItems = plan.length;

      for (let i = 0; i < totalItems; i++) {
        if (options?.signal?.aborted) return false;
        const item = plan[i];
        const label = item.tools.join(' & ');
        const archivePath = path.join(this.binDir, `ffmpeg-${i}.${item.archive}`);
        const extractDir = path.join(this.binDir, `ffmpeg-tmp-${i}`);
        const bandStart = Math.floor(5 + (i / totalItems) * 80);
        const bandSpan = Math.floor(80 / totalItems);

        try {
          await FastChunkDownloader.download({
            mirrors: item.mirrors,
            targetPath: archivePath,
            maxConnections: 8,
            signal: options?.signal,
            onProgress: (_p: DownloadProgress, statusText: string) => {
              const mappedPercent = Math.min(bandStart + bandSpan, Math.floor(bandStart + (_p.percent / 100) * bandSpan));
              emit('downloading', `${label}: ${statusText}`, mappedPercent, _p);
            },
          });
        } catch (err: any) {
          if (options?.signal?.aborted) {
            try { fs.rmSync(archivePath, { force: true }); } catch {}
            try { fs.rmSync(`${archivePath}.part`, { force: true }); } catch {}
            return false;
          }
          console.error(`[BinaryDownloader] FFmpeg (${label}) download failed:`, err);
          emit('downloading', `Download failed (${label}): ${err?.message || 'Network error'}`, 0);
          return false;
        }

        if (options?.signal?.aborted) {
          try { fs.rmSync(archivePath, { force: true }); } catch {}
          return false;
        }

        if (!fs.existsSync(archivePath)) {
          emit('downloading', 'Download failed. Please check your internet connection.', 0);
          return false;
        }

        emit('installing', `Extracting media components (${label})...`, Math.min(92, bandStart + bandSpan + 2));
        try {
          const extracted = this.extractArchive(archivePath, extractDir);
          if (!extracted.ok) {
            emit('installing', `Could not extract ${label}: ${extracted.error || 'archive tool missing'}`, 0);
            return false;
          }
          for (const tool of item.tools) {
            const binaryName = `${tool}${ext}`;
            const found = this.findFile(extractDir, binaryName);
            if (!found) {
              emit('installing', `Archive did not contain ${binaryName}.`, 0);
              return false;
            }
            const dest = path.join(this.binDir, binaryName);
            try { if (fs.existsSync(dest)) fs.unlinkSync(dest); } catch {}
            fs.copyFileSync(found, dest);
            this.prepareUnixBinary(dest);
          }
        } catch (error: any) {
          console.warn('ffmpeg extraction failed:', error);
          emit('installing', `Could not extract media components: ${error?.message || 'error'}`, 0);
          return false;
        } finally {
          try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
          try { fs.unlinkSync(archivePath); } catch {}
        }
      }

      emit('verifying', 'Verifying FFmpeg & FFprobe...', 95);
      // Verify installed tools
      const verifyFfmpeg = await this.testBinary('ffmpeg');
      const verifyFfprobe = await this.testBinary('ffprobe');
      const installed = Boolean(verifyFfmpeg.ok && verifyFfprobe.ok);

      const failReason = !verifyFfmpeg.ok
        ? `ffmpeg verification failed: ${verifyFfmpeg.error || 'could not run'}`
        : `ffprobe verification failed: ${verifyFfprobe.error || 'could not run'}`;
      emit(
        'verifying',
        installed
          ? `Media components ready (${verifyFfmpeg.version || 'FFmpeg Active'})`
          : failReason,
        installed ? 100 : 0
      );
      return installed;
    })().finally(() => {
      this.inFlightFfmpeg = null;
    });

    return this.inFlightFfmpeg;
  }

  /**
   * High-speed parallel download & configuration for aria2c.
   */
  public async setupAria2(
    onStatus?: (status: string, percent: number) => void,
    options?: BinarySetupOptions
  ): Promise<boolean> {
    if (this.inFlightAria2) return this.inFlightAria2;

    const emit = (
      stage: BinarySetupDetail['stage'],
      status: string,
      percent: number,
      p?: DownloadProgress
    ) => {
      onStatus?.(status, percent);
      options?.onDetail?.({
        stage,
        status,
        percent,
        downloadedBytes: p?.downloadedBytes,
        totalBytes: p?.totalBytes,
        speedFormatted: p?.speedFormatted,
        etaFormatted: p?.etaFormatted,
      });
    };

    this.inFlightAria2 = (async () => {
      const origin = this.resolveBinaryWithOrigin('aria2c').origin;
      const test = await this.testBinary('aria2c');
      if (test.ok) {
        emit(
          'verifying',
          origin === 'system'
            ? `Using system-installed aria2c (${test.version || 'verified'}).`
            : 'aria2c verified and ready.',
          100
        );
        return true;
      }

      const plan = aria2Source(process.platform, process.arch);
      if (!plan || plan.mirrors.length === 0) {
        emit('downloading', installHint('aria2c', process.platform), 0);
        return false;
      }

      const binaryName = process.platform === 'win32' ? 'aria2c.exe' : 'aria2c';
      const targetBinaryPath = path.join(this.binDir, binaryName);

      emit('downloading', 'Connecting to high-speed aria2c mirrors...', 10);

      if (plan.archive === 'raw') {
        try {
          await FastChunkDownloader.download({
            mirrors: plan.mirrors,
            targetPath: targetBinaryPath,
            maxConnections: 4,
            signal: options?.signal,
            onProgress: (_p: DownloadProgress, statusText: string) => {
              const mappedPercent = Math.min(90, Math.floor(10 + _p.percent * 0.8));
              emit('downloading', statusText, mappedPercent, _p);
            },
          });
        } catch (err: any) {
          if (options?.signal?.aborted) {
            try { fs.rmSync(`${targetBinaryPath}.part`, { force: true }); } catch {}
            return false;
          }
          console.error('[BinaryDownloader] aria2c download failed:', err);
          emit('downloading', `aria2c download failed: ${err?.message || 'Network error'}`, 0);
          return false;
        }
        emit('installing', 'Preparing aria2c executable...', 92);
        this.prepareUnixBinary(targetBinaryPath);
      } else {
        const zipPath = path.join(this.binDir, 'aria2.zip');
        let downloadErr: string | null = null;
        try {
          await FastChunkDownloader.download({
            mirrors: plan.mirrors,
            targetPath: zipPath,
            maxConnections: 4,
            signal: options?.signal,
            onProgress: (_p: DownloadProgress, statusText: string) => {
              const mappedPercent = Math.min(85, Math.floor(10 + _p.percent * 0.75));
              emit('downloading', statusText, mappedPercent, _p);
            },
          });
        } catch (err: any) {
          if (options?.signal?.aborted) {
            try { fs.rmSync(zipPath, { force: true }); } catch {}
            try { fs.rmSync(`${zipPath}.part`, { force: true }); } catch {}
            return false;
          }
          downloadErr = err?.message || 'Network error';
          console.warn('[BinaryDownloader] aria2 zip download error:', err);
        }

        if (options?.signal?.aborted) return false;

        if (fs.existsSync(zipPath)) {
          const extractDir = path.join(this.binDir, 'aria2-tmp');
          try {
            emit('installing', 'Extracting aria2c engine...', 90);
            const extracted = this.extractArchive(zipPath, extractDir);
            if (extracted.ok) {
              const found = this.findFile(extractDir, binaryName);
              if (found) {
                try { if (fs.existsSync(targetBinaryPath)) fs.unlinkSync(targetBinaryPath); } catch {}
                fs.copyFileSync(found, targetBinaryPath);
                this.prepareUnixBinary(targetBinaryPath);
              } else {
                downloadErr = `Archive did not contain ${binaryName}`;
              }
            } else {
              downloadErr = `Could not extract aria2c archive: ${extracted.error || 'extractor missing'}`;
            }
          } catch (e: any) {
            downloadErr = e?.message || 'Extraction error';
            console.warn('aria2c extraction error:', e);
          } finally {
            try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
            try { fs.unlinkSync(zipPath); } catch {}
          }
        }

        // Windows-only legacy fallback to bare executable in repository
        if (process.platform === 'win32' && !fs.existsSync(targetBinaryPath) && !options?.signal?.aborted) {
          try {
            emit('downloading', 'Downloading aria2c direct binary...', 50);
            await FastChunkDownloader.download({
              mirrors: ['https://raw.githubusercontent.com/dipenparmar12/cs3/main/bin/aria2c.exe'],
              targetPath: targetBinaryPath,
              maxConnections: 2,
              signal: options?.signal,
              onProgress: (_p: DownloadProgress, statusText: string) => {
                emit('downloading', statusText, Math.min(90, Math.floor(50 + _p.percent * 0.4)), _p);
              },
            });
          } catch {
            /* best effort */
          }
        }

        if (options?.signal?.aborted) return false;

        if (!fs.existsSync(targetBinaryPath)) {
          emit('downloading', `aria2c setup failed: ${downloadErr || 'Download failed'}`, 0);
          return false;
        }
      }

      emit('verifying', 'Verifying aria2c...', 95);
      const verify = await this.testBinary('aria2c');
      const installed = Boolean(verify.ok && fs.existsSync(targetBinaryPath));
      emit(
        'verifying',
        installed
          ? `aria2c engine configured successfully (${verify.version || 'Operational'})`
          : `aria2c verification failed: ${verify.error || 'could not execute binary'}`,
        installed ? 100 : 0
      );
      return installed;
    })().finally(() => {
      this.inFlightAria2 = null;
    });

    return this.inFlightAria2;
  }

  /**
   * High-speed parallel download & configuration for yt-dlp.
   */
  public async setupYtDlp(
    onStatus?: (status: string, percent: number) => void,
    options?: BinarySetupOptions
  ): Promise<boolean> {
    if (this.inFlightYtDlp) return this.inFlightYtDlp;

    const emit = (
      stage: BinarySetupDetail['stage'],
      status: string,
      percent: number,
      p?: DownloadProgress
    ) => {
      onStatus?.(status, percent);
      options?.onDetail?.({
        stage,
        status,
        percent,
        downloadedBytes: p?.downloadedBytes,
        totalBytes: p?.totalBytes,
        speedFormatted: p?.speedFormatted,
        etaFormatted: p?.etaFormatted,
      });
    };

    this.inFlightYtDlp = (async () => {
      const origin = this.resolveBinaryWithOrigin('yt-dlp').origin;
      const test = await this.testBinary('yt-dlp');
      if (test.ok) {
        emit(
          'verifying',
          origin === 'system'
            ? `Using system-installed yt-dlp (${test.version || 'verified'}).`
            : 'yt-dlp verified and ready.',
          100
        );
        return true;
      }

      const binaryName = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
      const targetBinaryPath = path.join(this.binDir, binaryName);

      emit('downloading', 'Connecting to high-speed yt-dlp mirrors...', 10);

      try {
        await FastChunkDownloader.download({
          mirrors: MIRRORS_YTDLP,
          targetPath: targetBinaryPath,
          maxConnections: 6,
          signal: options?.signal,
          onProgress: (_p: DownloadProgress, statusText: string) => {
            const mappedPercent = Math.min(92, Math.floor(10 + _p.percent * 0.82));
            emit('downloading', statusText, mappedPercent, _p);
          },
        });
      } catch (err: any) {
        if (options?.signal?.aborted) {
          try { fs.rmSync(`${targetBinaryPath}.part`, { force: true }); } catch {}
          return false;
        }
        console.error('[BinaryDownloader] yt-dlp download failed:', err);
        emit('downloading', `yt-dlp download failed: ${err?.message || 'Network error'}`, 0);
        return false;
      }

      if (options?.signal?.aborted) return false;

      emit('installing', 'Preparing yt-dlp executable...', 93);
      // Mark executable and satisfy Apple silicon code-signing / quarantine checks.
      this.prepareUnixBinary(targetBinaryPath);

      emit('verifying', 'Verifying yt-dlp...', 96);
      const verify = await this.testBinary('yt-dlp');
      const installed = Boolean(verify.ok && fs.existsSync(targetBinaryPath));
      emit(
        'verifying',
        installed
          ? `yt-dlp configured successfully (v${verify.version || 'Active'})`
          : `yt-dlp verification failed: ${verify.error || 'could not execute binary'}`,
        installed ? 100 : 0
      );
      return installed;
    })().finally(() => {
      this.inFlightYtDlp = null;
    });

    return this.inFlightYtDlp;
  }

  /**
   * Sets up all missing binaries concurrently with status updates.
   */
  /**
   * Where to get mpv, and why this list is resolved rather than hardcoded.
   *
   * mpv publishes no "latest" URL for Windows. Every official-adjacent build is
   * tagged by date and commit — `mpv-x86_64-20260818-git-e7191f2a65.7z` — so a
   * constant would rot into a 404 on a schedule nobody is watching. The release
   * API is asked for the current asset first, and these remain as the answer for
   * a machine that cannot reach api.github.com but can reach the CDN.
   */
  private static readonly MPV_RELEASE_API =
    'https://api.github.com/repos/zhongfly/mpv-winbuild/releases/latest';
  private static readonly MIRRORS_MPV_FALLBACK: DownloadMirror[] = [
    'https://github.com/zhongfly/mpv-winbuild/releases/download/2026-08-18-e7191f2a65/mpv-x86_64-20260818-git-e7191f2a65.7z',
  ];

  private inFlightMpv: Promise<boolean> | null = null;

  /**
   * Asks the release feed which archive is current.
   *
   * `x86_64` rather than `x86_64-v3`: the v3 build requires AVX2 and simply
   * crashes on anything older, which is a failure mode with no diagnostic — the
   * process dies before it can say why. A few percent of decode throughput is
   * not worth an app that will not start on a 2013 laptop.
   */
  private async resolveMpvMirrors(): Promise<DownloadMirror[]> {
    try {
      // Through the shared client so this honours the DNS-over-HTTPS setting
      // and the system proxy; a release feed the network cannot reach is
      // exactly the case the fallback mirrors below exist for.
      const release = await fetchJson<{
        assets?: Array<{ name?: string; browser_download_url?: string; digest?: string | null }>;
      }>(BinaryDownloader.MPV_RELEASE_API, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'cloudstream-desktop' },
        timeoutMs: 10_000,
      });
      const asset = (release.assets ?? []).find(
        (candidate) =>
          /^mpv-x86_64-\d/.test(candidate.name ?? '') && !/debug|dev/.test(candidate.name ?? '')
      );
      if (asset?.browser_download_url) {
        /*
         * GitHub states each new asset's SHA-256 in the release feed. With it,
         * the download is verified whichever mirror serves it, and the
         * ghproxy.net copy becomes usable; without it, GitHub only (SEC-03).
         */
        const sha256 = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest ?? '')?.[1];
        const url = asset.browser_download_url;
        return sha256 ? [{ url, sha256 }, { url: `https://ghproxy.net/${url}`, sha256 }] : [url];
      }
    } catch {
      /* the fallbacks below are exactly for this */
    }
    return BinaryDownloader.MIRRORS_MPV_FALLBACK;
  }

  /**
   * Installs the native playback engine.
   *
   * One 119 MB statically-linked executable, and no DLLs beside it — which is
   * why this can be a single file copy where ffmpeg needed a directory. It is
   * the largest thing the app fetches, so it is deliberately **not** part of
   * `setupAll`: someone who only ever watches H.264 web releases never needs it,
   * and spending 32 MB of their bandwidth to prove that would be rude.
   *
   * The archive is 7-Zip, which is not a passing detail. Windows' own `tar.exe`
   * is bsdtar/libarchive and reads 7z fine; PowerShell's `Expand-Archive` does
   * not, so the fallback path in {@link extractZip} cannot rescue this one. On a
   * system where bsdtar is missing the honest outcome is a named failure rather
   * than a half-extracted directory.
   */
  public async setupMpv(
    onStatus?: (status: string, percent: number) => void,
    options?: BinarySetupOptions
  ): Promise<boolean> {
    if (this.inFlightMpv) return this.inFlightMpv;

    const emit = (
      stage: BinarySetupDetail['stage'],
      status: string,
      percent: number,
      p?: DownloadProgress
    ) => {
      onStatus?.(status, percent);
      options?.onDetail?.({
        stage,
        status,
        percent,
        downloadedBytes: p?.downloadedBytes,
        totalBytes: p?.totalBytes,
        speedFormatted: p?.speedFormatted,
        etaFormatted: p?.etaFormatted,
      });
    };

    this.inFlightMpv = (async () => {
      const origin = this.resolveBinaryWithOrigin('mpv').origin;
      const existing = await this.testBinary('mpv');
      if (existing.ok) {
        emit(
          'verifying',
          origin === 'system'
            ? `Using system-installed mpv (${existing.version || 'mpv'}).`
            : `Native engine ready (${existing.version || 'mpv'}).`,
          100
        );
        return true;
      }

      if (process.platform === 'darwin') {
        const macMirrors = mpvMacMirrors(process.arch);
        if (macMirrors.length === 0) {
          emit('downloading', installHint('mpv', process.platform), 0);
          return false;
        }
        const archivePath = path.join(this.binDir, 'mpv-macos.tar.gz');
        emit('downloading', 'Downloading the native playback engine for macOS (~22 MB)...', 8);
        try {
          await FastChunkDownloader.download({
            mirrors: macMirrors,
            targetPath: archivePath,
            maxConnections: 6,
            signal: options?.signal,
            onProgress: (progress: DownloadProgress, statusText: string) => {
              emit('downloading', statusText, Math.min(85, Math.floor(8 + progress.percent * 0.77)), progress);
            },
          });
        } catch (error: any) {
          if (options?.signal?.aborted) {
            try { fs.rmSync(archivePath, { force: true }); } catch {}
            try { fs.rmSync(`${archivePath}.part`, { force: true }); } catch {}
            return false;
          }
          console.error('[BinaryDownloader] macOS mpv download failed:', error);
          emit('downloading', `Download failed: ${error?.message || 'Network error'}`, 0);
          return false;
        }

        if (options?.signal?.aborted) return false;

        emit('installing', 'Extracting mpv.app bundle...', 88);
        const extractDir = path.join(this.binDir, 'mpv-tmp');
        try {
          const extracted = this.extractArchive(archivePath, extractDir);
          if (!extracted.ok) {
            emit('installing', `Could not extract mpv: ${extracted.error || 'tar failed'}`, 0);
            return false;
          }
          const foundBundle = this.findDir(extractDir, 'mpv.app');
          if (!foundBundle) {
            emit('installing', 'Downloaded archive did not contain mpv.app.', 0);
            return false;
          }
          const destBundle = path.join(this.binDir, 'mpv.app');
          fs.rmSync(destBundle, { recursive: true, force: true });
          // Rename preserves symlinks and bundled dylibs inside mpv.app.
          fs.renameSync(foundBundle, destBundle);
          const mpvExe = path.join(destBundle, 'Contents', 'MacOS', 'mpv');
          this.prepareUnixBinary(mpvExe, destBundle);
        } catch (error: any) {
          console.warn('[BinaryDownloader] macOS mpv extraction failed:', error);
          emit('installing', `Could not extract mpv: ${error?.message || 'error'}`, 0);
          return false;
        } finally {
          try { fs.rmSync(extractDir, { recursive: true, force: true }); } catch {}
          try { fs.unlinkSync(archivePath); } catch {}
        }

        emit('verifying', 'Verifying mpv...', 95);
        const verified = await this.testNewMpv();
        emit(
          'verifying',
          verified.ok
            ? `Native engine ready (${verified.version || 'mpv'}).`
            : `mpv verification failed: ${verified.error || installHint('mpv', process.platform)}`,
          verified.ok ? 100 : 0
        );
        return verified.ok;
      }

      /**
       * On Linux mpv comes from the distribution so VA-API / VDPAU / Wayland
       * wiring matches the system libraries. Report the real install command.
       */
      if (process.platform !== 'win32') {
        emit('downloading', installHint('mpv', process.platform), 0);
        return false;
      }

      emit('downloading', 'Locating the current native engine build...', 4);
      const mirrors = await this.resolveMpvMirrors();
      if (options?.signal?.aborted) return false;

      const archivePath = path.join(this.binDir, 'mpv.7z');
      emit('downloading', 'Downloading the native playback engine (~32 MB)...', 8);

      try {
        await FastChunkDownloader.download({
          mirrors,
          targetPath: archivePath,
          maxConnections: 8,
          signal: options?.signal,
          onProgress: (progress: DownloadProgress, statusText: string) => {
            emit('downloading', statusText, Math.min(85, Math.floor(8 + progress.percent * 0.77)), progress);
          },
        });
      } catch (error: any) {
        if (options?.signal?.aborted) {
          try { fs.rmSync(archivePath, { force: true }); } catch {}
          try { fs.rmSync(`${archivePath}.part`, { force: true }); } catch {}
          return false;
        }
        console.error('[BinaryDownloader] mpv download failed:', error);
        emit('downloading', `Download failed: ${error?.message || 'Network error'}`, 0);
        return false;
      }

      if (options?.signal?.aborted) return false;

      if (!fs.existsSync(archivePath)) {
        emit('downloading', 'Download failed. Please check your internet connection.', 0);
        return false;
      }

      emit('installing', 'Extracting the native playback engine...', 88);
      const extractDir = path.join(this.binDir, 'mpv-tmp');
      try {
        const extracted = this.extractArchive(archivePath, extractDir);
        if (!extracted.ok) {
          emit('installing', 'Could not extract the engine: this system has no 7-Zip-capable tar.', 0);
          return false;
        }
        /**
         * `mpv.com` is copied alongside `mpv.exe` deliberately. It is the
         * console front-end, and it is what makes `--version` and `--hwdec=help`
         * answer on stdout at all — `mpv.exe` is a GUI subsystem binary whose
         * output goes nowhere. Without it the engine works and every diagnostic
         * about it comes back empty.
         */
        for (const tool of ['mpv.exe', 'mpv.com']) {
          const found = this.findFile(extractDir, tool);
          if (!found) continue;
          const destination = path.join(this.binDir, tool);
          try {
            if (fs.existsSync(destination)) fs.unlinkSync(destination);
          } catch {
            /* replaced below regardless */
          }
          fs.copyFileSync(found, destination);
        }
      } catch (error) {
        console.warn('[BinaryDownloader] mpv extraction failed:', error);
        emit('installing', 'Could not extract the native playback engine.', 0);
        return false;
      } finally {
        try {
          fs.rmSync(extractDir, { recursive: true, force: true });
        } catch {
          /* best effort */
        }
        try {
          fs.unlinkSync(archivePath);
        } catch {
          /* best effort */
        }
      }

      emit('verifying', 'Verifying mpv...', 95);
      const verified = await this.testNewMpv();
      emit(
        'verifying',
        verified.ok
          ? `Native engine ready (${verified.version || 'mpv'}).`
          : 'Installation incomplete.',
        verified.ok ? 100 : 0
      );
      return verified.ok;
    })().finally(() => {
      this.inFlightMpv = null;
    });

    return this.inFlightMpv;
  }

  public async setupAll(
    onProgress?: (component: string, status: string, percent: number) => void
  ): Promise<{ ok: boolean; message: string }> {
    if (this.inFlightAll) return this.inFlightAll;

    this.inFlightAll = (async () => {
      const results: string[] = [];

      // Run download engines (aria2c + yt-dlp) and media components (ffmpeg)
      let lastAria2 = '';
      onProgress?.('aria2c', 'Configuring aria2c...', 5);
      const aria2Ok = await this.setupAria2((status, p) => {
        lastAria2 = status;
        onProgress?.('aria2c', status, p);
      });
      results.push(aria2Ok ? 'aria2c ready' : `aria2c failed (${lastAria2 || 'unknown error'})`);

      let lastYtDlp = '';
      onProgress?.('yt-dlp', 'Configuring yt-dlp...', 5);
      const ytdlpOk = await this.setupYtDlp((status, p) => {
        lastYtDlp = status;
        onProgress?.('yt-dlp', status, p);
      });
      results.push(ytdlpOk ? 'yt-dlp ready' : `yt-dlp failed (${lastYtDlp || 'unknown error'})`);

      let lastFfmpeg = '';
      onProgress?.('ffmpeg', 'Configuring media components...', 5);
      const ffmpegOk = await this.setupFfmpeg((status, p) => {
        lastFfmpeg = status;
        onProgress?.('ffmpeg', status, p);
      });
      results.push(ffmpegOk ? 'ffmpeg/ffprobe ready' : `ffmpeg/ffprobe failed (${lastFfmpeg || 'unknown error'})`);

      const allOk = aria2Ok && ytdlpOk && ffmpegOk;
      return {
        ok: allOk,
        message: results.join('; '),
      };
    })().finally(() => {
      this.inFlightAll = null;
    });

    return this.inFlightAll;
  }

  private findDir(root: string, dirName: string): string | null {
    if (!fs.existsSync(root)) return null;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(root, entry.name);
      if (entry.name.toLowerCase() === dirName.toLowerCase()) return full;
      const nested = this.findDir(full, dirName);
      if (nested) return nested;
    }
    return null;
  }

  private findFile(root: string, fileName: string): string | null {
    if (!fs.existsSync(root)) return null;
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      const full = path.join(root, entry.name);
      if (entry.isDirectory()) {
        const nested = this.findFile(full, fileName);
        if (nested) return nested;
      } else if (entry.name.toLowerCase() === fileName.toLowerCase()) {
        return full;
      }
    }
    return null;
  }

  public formatBytes(bytes: number): string {
    return formatSetupSize(bytes);
  }

  /**
   * Legacy single-url download method preserved for backward compatibility,
   * powered by FastChunkDownloader.
   */
  public async downloadFile(
    url: string,
    targetPath: string,
    onProgress?: (downloadedBytes: number, totalBytes: number, percent: number) => void
  ): Promise<boolean> {
    try {
      return await FastChunkDownloader.download({
        mirrors: [url],
        targetPath,
        onProgress: (p) => {
          if (onProgress) onProgress(p.downloadedBytes, p.totalBytes, p.percent);
        },
      });
    } catch {
      return false;
    }
  }
}
