#!/usr/bin/env node
/**
 * Puts the media engine in the box.
 *
 * The sidecar has shipped inside the app since `build-runtime.mjs` existed, for
 * a reason that applies word for word to playback and had never been applied to
 * it: the target user installs one thing and streams. They do not install a JVM
 * — and they should not install FFmpeg or mpv either.
 *
 * Until this script existed `extraResources` carried exactly one entry, the
 * sidecar, so a freshly installed app had **no ffprobe, no ffmpeg and no mpv**.
 * The consequences were not subtle:
 *
 * - no `ffprobe` → nothing can be inspected, so every stream is attached
 *   unclassified and the compatibility engine has nothing to decide from;
 * - no `ffmpeg` → no remux, no transcode, no embedded-subtitle extraction;
 * - no `mpv` → `MpvEngine.isAvailable()` is false, `shouldRouteToNativeEngine`
 *   returns false for every stream, and **the native engine is never used at
 *   all**. Every 4K HEVC file takes the software transcode path, which is the
 *   0.47x-realtime stall the engine exists to avoid.
 *
 * So the default install was the worst configuration the codebase can be in,
 * and the good one was opt-in behind a download the user had to find. This
 * script is the fix, and it is packaging rather than engineering.
 *
 *   node tools/package/build-media-runtime.mjs            # stage for this platform
 *   node tools/package/build-media-runtime.mjs --verify   # ...and run each binary
 *   node tools/package/build-media-runtime.mjs --allow-missing
 *
 * Output is `desktop/media-runtime/`, which `electron-builder` copies to
 * `resources/media/` and `BinaryDownloader.resolveBinary` looks in first.
 *
 * **One platform per run, into one directory.** The script stages whichever
 * platform it is told about and `extraResources` points at a fixed path, so a
 * single build produces a single target. Cross-building all three in one pass
 * would need the output split per platform and the macro support in the builder
 * config to match; nothing does that today and pretending otherwise would ship
 * a Windows mpv inside a Linux package.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildProtectedPlayer, protectedPlayerIsCurrent } from './build-protected-player.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const OUT_DIR = path.join(REPO_ROOT, 'desktop', 'media-runtime');
const WORK_DIR = path.join(os.tmpdir(), 'cs3-media-runtime');
/**
 * Downloaded archives, kept between builds.
 *
 * In the repository rather than in `os.tmpdir()`, and that is the point: the
 * scratch directory was wiped at the start of every component, so a packaging
 * run fetched ffmpeg and mpv again — measured at ~140 MB — however many times
 * it had already fetched exactly those bytes. On a metered or slow connection
 * that is the whole cost of the build.
 *
 * Keyed by URL, so a publisher moving to a new release is a miss rather than a
 * stale hit, and the size is recorded beside it so a truncated download cannot
 * be served as a complete one.
 */
const CACHE_DIR = path.join(REPO_ROOT, '.cache', 'media-runtime');

const args = process.argv.slice(2);
const VERIFY = args.includes('--verify');
const ALLOW_MISSING = args.includes('--allow-missing');
/** Ignore the archive cache and fetch again — for a publisher that reissued a URL. */
const REFRESH = args.includes('--refresh');
const platformArg = readFlag('--platform') ?? process.platform;
const archArg = readFlag('--arch') ?? process.arch;

function readFlag(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
}

/**
 * Where each binary comes from, per platform.
 *
 * `members` maps a name we resolve at runtime to a predicate over the paths
 * inside the archive, because every publisher lays theirs out differently:
 * gyan and BtbN both nest the tools one directory down, under a versioned
 * folder and then `bin`, while mpv's Windows release puts `mpv.exe` at the
 * archive root beside `mpv.com`. Matching on a suffix rather than a full path
 * is what survives the version number changing.
 *
 * `extras` are files that are not themselves executables but without which the
 * executable does not run or does not print anything — mpv's `mpv.com` console
 * front-end being the one that bites: `mpv.exe` is a GUI-subsystem binary whose
 * stdout goes nowhere, so without `mpv.com` every `--version` and `--hwdec=help`
 * probe comes back empty and the engine reports itself as broken.
 */
const SOURCES = {
  'win32-x64': {
    ffmpeg: {
      required: true,
      archive: 'ffmpeg.zip',
      mirrors: [
        'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
        { githubRelease: 'GyanD/codexffmpeg', assetPattern: /^ffmpeg-[\d.]+-essentials_build\.zip$/i },
        'https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip',
        'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
      ],
      members: {
        'ffmpeg.exe': (p) => /(^|\/)bin\/ffmpeg\.exe$/i.test(p),
        'ffprobe.exe': (p) => /(^|\/)bin\/ffprobe\.exe$/i.test(p),
      },
    },
    mpv: {
      required: true,
      archive: 'mpv.zip',
      // Resolves the newest stable official mpv-player/mpv release first, then
      // falls back to the pinned release shared with `binarySources.ts`.
      mirrors: [
        {
          githubRelease: 'mpv-player/mpv',
          assetPattern: /^mpv-v[\d.]+-x86_64-w64-mingw32-full\.zip$/i,
          proxyPrefix: 'https://ghproxy.net/',
        },
        {
          url: 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip',
          sha256: 'c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd',
        },
        {
          url: 'https://ghproxy.net/https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip',
          sha256: 'c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd',
        },
      ],
      members: {
        'mpv.exe': (p) => /(^|\/)mpv\.exe$/i.test(p),
        // Not an executable we resolve; without it mpv prints nothing to stdout.
        'mpv.com': (p) => /(^|\/)mpv\.com$/i.test(p),
      },
      extras: ['mpv.com'],
    },
  },

  'linux-x64': {
    ffmpeg: {
      required: true,
      archive: 'ffmpeg.tar.xz',
      mirrors: [
        'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz',
      ],
      members: {
        ffmpeg: (p) => /(^|\/)bin\/ffmpeg$/.test(p),
        ffprobe: (p) => /(^|\/)bin\/ffprobe$/.test(p),
      },
    },
    /**
     * mpv is packaged by every Linux distribution, and the packaged build is
     * the one with that distribution's VA-API / VDPAU wiring. Shipping a
     * generic binary over it is how you end up with a player that cannot open
     * the GPU — so on Linux the app detects the system mpv rather than carrying
     * its own, and this is `required: false` deliberately rather than by
     * omission. A distribution package should declare `mpv` as a dependency;
     * that is the platform's own answer to "the user installs nothing".
     */
    mpv: { required: false, reason: 'use the distribution package (apt/dnf/pacman install mpv)' },
  },

  'darwin-x64': {
    ffmpeg: {
      required: true,
      archive: 'ffmpeg.zip',
      mirrors: [
        'https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffmpeg.zip',
        'https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1/ffmpeg.zip',
      ],
      members: { ffmpeg: (p) => /(^|\/)ffmpeg$/.test(p) },
    },
    ffprobe: {
      required: true,
      archive: 'ffprobe.zip',
      mirrors: [
        'https://ffmpeg.martin-riedl.de/redirect/latest/macos/amd64/release/ffprobe.zip',
        'https://ffmpeg.martin-riedl.de/download/macos/amd64/1795212433_9.1/ffprobe.zip',
      ],
      members: { ffprobe: (p) => /(^|\/)ffprobe$/.test(p) },
    },
    mpv: { required: false, reason: 'in-app download from mpv.io (stolendata) or `brew install mpv`' },
  },
};

/*
 * Apple silicon: native arm64 static builds from Martin Riedl — signed,
 * notarized, and linked only against Apple system frameworks (including
 * VideoToolbox), so Apple silicon packages carry ffmpeg and ffprobe out of the
 * box just like Intel macOS, Linux and Windows.
 */
SOURCES['darwin-arm64'] = {
  ffmpeg: {
    required: true,
    archive: 'ffmpeg.zip',
    mirrors: [
      'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffmpeg.zip',
      'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffmpeg.zip',
    ],
    members: { ffmpeg: (p) => /(^|\/)ffmpeg$/.test(p) },
  },
  ffprobe: {
    required: true,
    archive: 'ffprobe.zip',
    mirrors: [
      'https://ffmpeg.martin-riedl.de/redirect/latest/macos/arm64/release/ffprobe.zip',
      'https://ffmpeg.martin-riedl.de/download/macos/arm64/1795207104_9.1/ffprobe.zip',
    ],
    members: { ffprobe: (p) => /(^|\/)ffprobe$/.test(p) },
  },
  mpv: SOURCES['darwin-x64'].mpv,
};

/* Linux on ARM: the same builder's aarch64 build — never the x86_64 one. */
SOURCES['linux-arm64'] = {
  ...SOURCES['linux-x64'],
  ffmpeg: {
    ...SOURCES['linux-x64'].ffmpeg,
    mirrors: [
      'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linuxarm64-gpl.tar.xz',
    ],
  },
};

/* Windows on ARM: native aarch64 mpv + BtbN/Gyan FFmpeg (x64 fallback on Windows 11 Prism). */
SOURCES['win32-arm64'] = {
  ffmpeg: {
    ...SOURCES['win32-x64'].ffmpeg,
    mirrors: [
      'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-winarm64-gpl.zip',
      ...SOURCES['win32-x64'].ffmpeg.mirrors,
    ],
  },
  mpv: {
    ...SOURCES['win32-x64'].mpv,
    mirrors: [
      {
        githubRelease: 'mpv-player/mpv',
        assetPattern: /^mpv-v[\d.]+-aarch64-w64-mingw32-full\.zip$/i,
        proxyPrefix: 'https://ghproxy.net/',
      },
      ...SOURCES['win32-x64'].mpv.mirrors,
    ],
  },
};

const key = `${platformArg}-${archArg}`;
const plan = SOURCES[key];
if (!plan) {
  fail(`No media runtime sources are defined for ${key}. Add them to SOURCES first.`);
}

// --- helpers ---------------------------------------------------------------

function fail(message) {
  console.error(`\n  ERROR  ${message}\n`);
  process.exit(1);
}

function log(message) {
  console.log(`  ${message}`);
}

function run(command, commandArgs, options = {}) {
  return spawnSync(command, commandArgs, { encoding: 'utf8', ...options });
}

function has(command) {
  // An absolute path resolved for us (see bsdTar) is not something `where`
  // will find by name - ask the filesystem instead.
  if (path.isAbsolute(command)) return fs.existsSync(command);
  const probe = process.platform === 'win32' ? 'where' : 'which';
  return run(probe, [command]).status === 0;
}

/** A stable file name for a URL, so the cache survives a changed query string. */
function cacheEntry(url, archiveName) {
  const digest = crypto.createHash('sha1').update(url).digest('hex').slice(0, 16);
  return path.join(CACHE_DIR, `${digest}-${archiveName}`);
}

function normalizeMirror(mirror) {
  return typeof mirror === 'string' ? { url: mirror, sha256: null } : mirror;
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function formatError(error) {
  if (!(error instanceof Error)) return String(error);
  const cause = error.cause;
  if (!cause) return error.message;
  const code = typeof cause === 'object' && cause && 'code' in cause ? cause.code : null;
  const detail = cause instanceof Error ? cause.message : String(cause);
  return `${error.message} (${code ? `${code}: ` : ''}${detail})`;
}

const MAX_ATTEMPTS = 3;

/**
 * Resolves the newest stable GitHub release asset matching `assetPattern`.
 *
 * Scans the five most recent releases (skipping drafts and prereleases) so a
 * newly tagged release whose Windows asset is still building does not break the
 * packager. Any third-party proxy mirror is emitted only when GitHub provides a
 * SHA-256 digest for the asset (SEC-03).
 */
async function resolveGithubRelease({ githubRelease, assetPattern, proxyPrefix = null }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), 8_000);
  try {
    const headers = {
      'User-Agent': 'cloudstream-desktop-packager',
      Accept: 'application/vnd.github+json',
    };
    const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(
      `https://api.github.com/repos/${githubRelease}/releases?per_page=5`,
      { headers, signal: controller.signal }
    );
    if (!response.ok) return [];
    const releases = await response.json();
    if (!Array.isArray(releases)) return [];

    for (const release of releases) {
      if (!release || release.draft || release.prerelease) continue;
      const asset = Array.isArray(release.assets)
        ? release.assets.find((a) => typeof a?.name === 'string' && assetPattern.test(a.name))
        : null;
      if (!asset?.browser_download_url) continue;

      const match = typeof asset.digest === 'string'
        ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest.trim())
        : null;
      const sha256 = match ? match[1].toLowerCase() : null;
      const resolved = [{ url: asset.browser_download_url, sha256 }];
      if (proxyPrefix && sha256) {
        resolved.push({ url: `${proxyPrefix}${asset.browser_download_url}`, sha256 });
      }
      return resolved;
    }
  } catch (error) {
    log(`could not query latest release for ${githubRelease}: ${formatError(error)} (using pinned fallback)`);
  } finally {
    clearTimeout(timer);
  }
  return [];
}

async function resolveMirrors(mirrors) {
  const seen = new Set();
  const out = [];
  const push = (entry) => {
    if (!entry?.url || seen.has(entry.url)) return;
    seen.add(entry.url);
    out.push(entry);
  };
  for (const mirror of mirrors) {
    if (mirror && typeof mirror === 'object' && 'githubRelease' in mirror) {
      const resolved = await resolveGithubRelease(mirror);
      for (const item of resolved) push(item);
    } else {
      push(normalizeMirror(mirror));
    }
  }
  return out;
}

/**
 * Fetches to `target`, reusing a cached copy of the same URL when there is one.
 *
 * Two things beyond the cache, both about a build that looked like it had hung:
 *
 * **Progress.** The old version awaited `arrayBuffer()`, so a 100 MB ffmpeg
 * download printed one line, then nothing at all for minutes. There was no way
 * to tell a slow mirror from a dead one, which is exactly the "halts in the
 * middle" this is reported as.
 *
 * **A deadline.** `fetch` with no signal waits forever on a mirror that accepts
 * the connection and then stops sending; the next mirror in the list is never
 * reached. Ten minutes is generous for these sizes and finite, which is the
 * property that matters.
 */
async function download(mirrors, target, archiveName, legacyName = null) {
  const entries = await resolveMirrors(mirrors);
  /**
   * Every mirror is checked against the cache **before** any of them is
   * fetched.
   *
   * Measured, and this is the whole of a 608-second staging step: gyan.dev is
   * first in the list, it accepted the connection and then sent nothing, and
   * the GitHub mirror behind it was already in the cache. Asking the mirrors in
   * order meant waiting out a dead host to reach a file that was on the disk
   * the entire time. A cache hit is not a mirror preference — it is the answer.
   */
  if (!REFRESH) {
    // An exact URL names one platform's build, so an entry cached before
    // names carried the platform (`legacyName`) is still the right file.
    const exact = entries.flatMap(({ url, sha256 }) =>
      [archiveName, legacyName].filter(Boolean).map((name) => ({ url, sha256, cached: cacheEntry(url, name) }))
    );
    for (const { url, sha256, cached } of exact) {
      if (!fs.existsSync(cached) || fs.statSync(cached).size === 0) continue;
      if (sha256 && sha256Hex(fs.readFileSync(cached)) !== sha256.toLowerCase()) {
        log(`ignoring cached archive with digest mismatch — ${path.basename(cached)}`);
        continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(cached, target);
      log(`cached ${(fs.statSync(target).size / 1048576).toFixed(1)} MB — ${url}`);
      return true;
    }
  }

  for (const { url, sha256 } of entries) {
    const cached = cacheEntry(url, archiveName);
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      let watchdog = null;
      try {
        if (attempt === 1) {
          log(`fetching ${url}`);
        } else {
          await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
          log(`  retrying (${attempt}/${MAX_ATTEMPTS}) ${url}`);
        }
        /**
         * Two deadlines, because one cannot express this.
         *
         * A whole-request timeout long enough for 90 MB on a slow line (ten
         * minutes) is also ten minutes of waiting on a host that will never
         * answer — which is exactly what happened above. So: a short deadline to
         * *start* answering, and after that a watchdog that only fires when the
         * transfer has actually stalled. A download that is progressing is never
         * interrupted, and a dead mirror costs 20 seconds instead of ten minutes.
         */
        const controller = new AbortController();
        const headers = setTimeout(() => controller.abort(new Error('no response in 20s')), 20_000);
        const resetWatchdog = () => {
          clearTimeout(watchdog);
          watchdog = setTimeout(
            () => controller.abort(new Error('the transfer stalled for 45s')),
            45_000
          );
        };

        const response = await fetch(url, {
          redirect: 'follow',
          headers: { 'User-Agent': 'cloudstream-desktop-packager' },
          signal: controller.signal,
        }).finally(() => clearTimeout(headers));
        if (!response.ok) {
          log(`  ${response.status} ${response.statusText}`);
          if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
            break;
          }
          continue;
        }

        const total = Number(response.headers.get('content-length') ?? 0);
        const chunks = [];
        let received = 0;
        let announced = Date.now();
        resetWatchdog();
        for await (const chunk of response.body) {
          resetWatchdog();
          chunks.push(chunk);
          received += chunk.length;
          if (Date.now() - announced >= 2000) {
            announced = Date.now();
            const done = (received / 1048576).toFixed(1);
            log(total ? `  ${done} MB of ${(total / 1048576).toFixed(1)} MB` : `  ${done} MB`);
          }
        }

        clearTimeout(watchdog);
        const bytes = Buffer.concat(chunks);
        /*
         * A short body is a failed download that answered 200 — a proxy error
         * page, a connection cut mid-stream. Caching it would make every later
         * build fail identically and instantly, with the cache as the cause.
         */
        if (total && bytes.length !== total) {
          log(`  truncated: ${bytes.length} of ${total} bytes`);
          continue;
        }

        if (sha256) {
          const actual = sha256Hex(bytes);
          if (actual !== sha256.toLowerCase()) {
            log(`  sha256 mismatch: got ${actual}, expected ${sha256}`);
            break;
          }
        }

        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
        fs.mkdirSync(CACHE_DIR, { recursive: true });
        fs.writeFileSync(cached, bytes);
        log(`  ${(bytes.length / 1048576).toFixed(1)} MB (cached for the next build)`);
        return true;
      } catch (error) {
        clearTimeout(watchdog);
        log(`  ${formatError(error)}`);
      }
    }
  }

  // If every mirror failed (network down / mirrors unreachable / rate-limited),
  // fall back to any valid cached archive for this component.
  if (!REFRESH && fs.existsSync(CACHE_DIR)) {
    const cachedFiles = fs.readdirSync(CACHE_DIR)
      .filter((file) => file.endsWith(`-${archiveName}`) && fs.statSync(path.join(CACHE_DIR, file)).size > 0)
      .map((file) => ({
        path: path.join(CACHE_DIR, file),
        mtime: fs.statSync(path.join(CACHE_DIR, file)).mtimeMs,
      }))
      .sort((a, b) => b.mtime - a.mtime);

    if (cachedFiles.length > 0) {
      const fallback = cachedFiles[0];
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(fallback.path, target);
      log(`reusing previously cached ${(fs.statSync(target).size / 1048576).toFixed(1)} MB archive from ${path.basename(fallback.path)} (all mirrors unreachable)`);
      return true;
    }
  }

  return false;
}

/**
 * Unpacks whatever the publisher chose to ship.
 *
 * `tar` is bsdtar on Windows and macOS and reads zip; on Linux it is GNU tar
 * and does not, so `unzip` is tried first there. A build machine that has
 * neither gets told which one to install rather than a confusing extraction
 * error.
 */
/**
 * Windows ships a libarchive `tar` in System32 that reads zip; a Git or MSYS
 * install puts GNU tar - which does not - earlier on PATH. `has('tar')`
 * therefore answers yes for a binary that cannot open the archive. Name the
 * System32 copy explicitly.
 */
function bsdTar() {
  if (process.platform !== 'win32') return 'tar';
  const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  return fs.existsSync(system32) ? system32 : 'tar';
}

function extract(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const attempts = archive.endsWith('.tar.xz')
    ? [[bsdTar(), ['-xJf', archive, '-C', dest]]]
    : [
        ['unzip', ['-qo', archive, '-d', dest]],
        [bsdTar(), ['-xf', archive, '-C', dest]],
      ];

  for (const [command, commandArgs] of attempts) {
    if (!has(command)) continue;
    const result = run(command, commandArgs);
    if (result.status === 0) return true;
  }
  fail(`Could not unpack ${path.basename(archive)}. Install one of: unzip, or bsdtar`);
  return false;
}

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// --- staging ---------------------------------------------------------------

async function stage(name, component) {
  if (!component.required && !component.archive) {
    log(`${name}: not bundled on this platform — ${component.reason}`);
    return { name, staged: [], skipped: true };
  }

  const scratch = path.join(WORK_DIR, name);
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.mkdirSync(scratch, { recursive: true });

  const archive = path.join(scratch, component.archive);
  /*
   * Cached under a name that carries the platform. The "any cached archive for
   * this component" fallbacks in `download` match on the name alone, and with
   * a bare `ffmpeg.tar.xz` a Linux arm64 build on a machine that had built x64
   * picked up the x86-64 ffmpeg — and the macOS and gyan (Windows)
   * zips were both `ffmpeg.zip`.
   */
  const cacheName = `${key}-${component.archive}`;
  if (!(await download(component.mirrors, archive, cacheName, component.archive))) {
    return { name, staged: [], failed: `every mirror for ${name} was unreachable` };
  }

  const unpacked = path.join(scratch, 'x');
  extract(archive, unpacked);

  const files = walk(unpacked).map((full) => ({
    full,
    rel: path.relative(unpacked, full).split(path.sep).join('/'),
  }));

  const staged = [];
  for (const [target, matches] of Object.entries(component.members)) {
    const found = files.find((file) => matches(file.rel));
    if (!found) {
      return { name, staged, failed: `${target} was not found inside ${component.archive}` };
    }
    const destination = path.join(OUT_DIR, target);
    fs.copyFileSync(found.full, destination);
    if (process.platform !== 'win32') fs.chmodSync(destination, 0o755);
    staged.push({ target, bytes: fs.statSync(destination).size });
  }

  fs.rmSync(scratch, { recursive: true, force: true });
  return { name, staged };
}

/**
 * Runs each staged binary.
 *
 * A staged file is not a working one: an archive can unpack, the right name can
 * land in the right place, and the binary can still refuse to start for a
 * missing runtime DLL. `build-runtime.mjs --verify` exists for the same reason
 * on the JVM side, and the jlink module list is the precedent — a bundle that
 * builds is not a bundle that runs.
 */
const REQUIRED_FFMPEG_DECODERS = [
  'h264', 'hevc', 'aac', 'ac3', 'eac3', 'dca', 'truehd', 'flac', 'opus', 'subrip', 'ass', 'pgssub', 'dvdsub',
];
const REQUIRED_FFMPEG_FILTERS = ['zscale', 'bwdif'];

function verify(entries) {
  const versionFlag = { 'mpv.exe': '--version', mpv: '--version' };
  let ok = true;
  for (const { target } of entries) {
    if (path.extname(target) === '.com') continue; // a front-end, not a tool
    const binary = path.join(OUT_DIR, target);
    const flag = versionFlag[target] ?? '-version';
    try {
      const out = execFileSync(binary, [flag], { encoding: 'utf8', timeout: 20_000, windowsHide: true });
      log(`verified ${target}: ${out.split('\n')[0].trim()}`);

      // GPL-3.0 redistribution guard + P0 format parity gate on packaged FFmpeg.
      if (target === 'ffmpeg' || target === 'ffmpeg.exe') {
        if (/--enable-nonfree\b/i.test(out)) {
          ok = false;
          console.error(`  FAILED  ${target} was compiled with --enable-nonfree and cannot be redistributed.`);
        }
        const decodersOut = execFileSync(binary, ['-hide_banner', '-decoders'], {
          encoding: 'utf8',
          timeout: 20_000,
          windowsHide: true,
        });
        const filtersOut = execFileSync(binary, ['-hide_banner', '-filters'], {
          encoding: 'utf8',
          timeout: 20_000,
          windowsHide: true,
        });
        const missingDecoders = REQUIRED_FFMPEG_DECODERS.filter(
          (name) => !new RegExp(`\\s${name}\\s`, 'm').test(decodersOut)
        );
        const missingFilters = REQUIRED_FFMPEG_FILTERS.filter(
          (name) => !new RegExp(`\\s${name}\\s`, 'm').test(filtersOut)
        );
        if (missingDecoders.length > 0 || missingFilters.length > 0) {
          ok = false;
          console.error(
            `  FAILED  ${target} is missing required P0 capabilities: ` +
              [...missingDecoders.map((d) => `decoder:${d}`), ...missingFilters.map((f) => `filter:${f}`)].join(', ')
          );
        }
      }
    } catch (error) {
      ok = false;
      console.error(`  FAILED  ${target} did not run: ${error instanceof Error ? error.message : error}`);
    }
  }
  return ok;
}

// --- main ------------------------------------------------------------------

console.log(`\nStaging the media runtime for ${key} into desktop/media-runtime/\n`);
/*
 * One platform per directory, and the directory is shipped whole: anything a
 * previous run staged for another platform or architecture would go into this
 * package beside the right binaries (a Windows `ffmpeg.exe` in a Linux build,
 * an x86-64 `ffmpeg` in an arm64 one). The stamp is removed up front so a run
 * that fails part-way is never mistaken for a complete one.
 */
const previous = (() => {
  try {
    return JSON.parse(fs.readFileSync(path.join(OUT_DIR, '.staged'), 'utf8')).platform ?? null;
  } catch {
    return null;
  }
})();
if (previous !== key && fs.existsSync(OUT_DIR) && fs.readdirSync(OUT_DIR).length > 0) {
  log(`clearing media-runtime/ (last staged for ${previous ?? 'an unknown platform'})`);
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
}
fs.rmSync(path.join(OUT_DIR, '.staged'), { force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(WORK_DIR, { recursive: true });

const results = [];
for (const [name, component] of Object.entries(plan)) {
  results.push(await stage(name, component));
}

console.log('');
const problems = [];
for (const result of results) {
  if (result.skipped) continue;
  if (result.failed) {
    const required = plan[result.name].required;
    const line = `${result.name}: ${result.failed}`;
    if (required) problems.push(line);
    log(`${required ? 'MISSING ' : 'skipped '}${line}`);
    continue;
  }
  for (const { target, bytes } of result.staged) {
    log(`staged ${target.padEnd(12)} ${(bytes / 1048576).toFixed(1)} MB`);
  }
}

// Widevine and PlayReady streams, on Windows (desktop/native/protected-player/).
if (key === 'win32-x64' && process.platform === 'win32') {
  try {
    if (!protectedPlayerIsCurrent()) await buildProtectedPlayer();
    log('built  cs3-protected-player.exe');
  } catch (error) {
    problems.push(`protected player: ${error instanceof Error ? error.message : error}`);
  }
}

if (VERIFY) {
  console.log('');
  const entries = results.flatMap((result) => result.staged);
  if (!verify(entries)) problems.push('one or more staged binaries did not run');
}

console.log('');
if (problems.length > 0) {
  for (const problem of problems) console.error(`  MISSING  ${problem}`);
  if (!ALLOW_MISSING) {
    fail(
      'The media runtime is incomplete, so this build would ship the app without its ' +
        'playback engine — which is the configuration this script exists to prevent. ' +
        'Pass --allow-missing to build anyway.'
    );
  }
  console.warn('  Continuing anyway because --allow-missing was passed.\n');
} else {
  log('media runtime complete\n');
  const stampFile = path.join(OUT_DIR, '.staged');
  fs.writeFileSync(
    stampFile,
    JSON.stringify(
      {
        stagedAt: new Date().toISOString(),
        platform: key,
        files: results.flatMap((result) => result.staged ?? []),
      },
      null,
      2
    )
  );
}
