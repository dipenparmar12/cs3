/**
 * Where each helper binary comes from on each operating system, and where a
 * system-installed copy may live.
 *
 * The downloader was written for Windows and fetched `yt-dlp.exe` and a Windows
 * aria2 zip everywhere: on macOS and Linux that wrote a Windows executable
 * under the Unix name, never marked it executable, and reported the tool as
 * "installed" until the first download failed. Pure, so the table is tested
 * rather than discovered on a user's machine.
 *
 * Platform and architecture are Node's spellings (`win32`, `darwin`, `linux`;
 * `x64`, `arm64`).
 */

import fs from 'node:fs';
import path from 'node:path';

const YTDLP_RELEASE = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download';
const YTDLP_PINNED = 'https://github.com/yt-dlp/yt-dlp/releases/download/2025.02.19';
const PROXY = 'https://ghproxy.net/';

/**
 * SHA-256 of the pinned artifacts, which is what lets a third-party mirror be
 * used at all (`fastDownloader.usableMirrors`, audit SEC-03). yt-dlp's are the
 * release's own `SHA2-256SUMS`; aria2's were computed from the official GitHub
 * release / immutable tag assets (`aria2/aria2` 1.37.0 for Windows,
 * `abcfy2/aria2-static-build` 1.37.0 musl static for Linux, and
 * `agalwood/Motrix@v1.8.19` self-contained Mach-O static builds for macOS —
 * verified to link only Apple system frameworks, no Homebrew dylibs). A
 * "latest" URL has no digest, so it is fetched only from the publisher itself.
 */
const YTDLP_PINNED_SHA256: Record<string, string> = {
  'yt-dlp': 'a18843c75b04756ed1d8e261b54de8b7ddf918f73134175d5acab745455dcbc8',
  'yt-dlp.exe': 'b9fac42a19e118e1b0a5c98832928a1c25782d805a9905476bb55d479212621a',
  'yt-dlp_linux': 'a3e45133e1960a2ecc3c575b8470ab0d48a52bd92eb1ee3b4b82698fb9a2fc48',
  'yt-dlp_linux_aarch64': '7b804899b2bd3e7c1c8ca0cfb69a51c83151ab6464d27b7def7514d13b882719',
  'yt-dlp_macos': 'fc92f4bc4b5bc4bb0406f47c52b1617e7d4b7e34ef4b6af992e80e338d5cda31',
};

const ARIA2_WIN_ZIP = 'https://github.com/aria2/aria2/releases/download/release-1.37.0/aria2-1.37.0-win-64bit-build1.zip';
const ARIA2_WIN_ZIP_SHA256 = '67d015301eef0b612191212d564c5bb0a14b5b9c4796b76454276a4d28d9b288';

const ARIA2_LINUX_X64_ZIP =
  'https://github.com/abcfy2/aria2-static-build/releases/download/1.37.0/aria2-x86_64-linux-musl_static.zip';
const ARIA2_LINUX_X64_ZIP_SHA256 = 'e0a09b12ef67f35f8a8e4fdddbec851d235b7c31da549d0578bff459032b499a';

const ARIA2_LINUX_ARM64_ZIP =
  'https://github.com/abcfy2/aria2-static-build/releases/download/1.37.0/aria2-aarch64-linux-musl_static.zip';
const ARIA2_LINUX_ARM64_ZIP_SHA256 = '0c681a89a40e0f82d1f5137608e86257eb0af201459c002941ea098f2b8c26b6';

const ARIA2_DARWIN_ARM64_BIN =
  'https://raw.githubusercontent.com/agalwood/Motrix/v1.8.19/extra/darwin/arm64/engine/aria2c';
const ARIA2_DARWIN_ARM64_SHA256 = '1527c4d071c16c1266880e93750e385cdd4e9d2a950d7f56cb5a21125e3bd311';

const ARIA2_DARWIN_X64_BIN =
  'https://raw.githubusercontent.com/agalwood/Motrix/v1.8.19/extra/darwin/x64/engine/aria2c';
const ARIA2_DARWIN_X64_SHA256 = 'be98b2260162b4b75c6a271a496c3fc96080e37561719381d9d883fbf7d25455';

export type BinaryMirror = string | { url: string; sha256: string };

export interface Aria2DownloadPlan {
  archive: 'zip' | 'raw';
  mirrors: BinaryMirror[];
}

export interface FfmpegArchiveItem {
  archive: 'zip' | 'tar.xz';
  tools: Array<'ffmpeg' | 'ffprobe'>;
  mirrors: BinaryMirror[];
}

/** yt-dlp's own standalone builds — no Python needed on any of them. */
export function ytDlpAsset(platform: string, arch: string): string | null {
  if (platform === 'win32') return 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos'; // universal: Intel and Apple silicon
  if (platform === 'linux') return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
  return null;
}

export function ytDlpMirrors(platform: string, arch: string): BinaryMirror[] {
  const asset = ytDlpAsset(platform, arch);
  if (!asset) return [];
  const sha256 = YTDLP_PINNED_SHA256[asset];
  return [
    // Newest first, from GitHub only: there is no digest to check a mirror's copy against.
    `${YTDLP_RELEASE}/${asset}`,
    { url: `${YTDLP_PINNED}/${asset}`, sha256 },
    { url: `${PROXY}${YTDLP_PINNED}/${asset}`, sha256 },
  ];
}

/**
 * Self-contained aria2c builds per OS and architecture, all SHA-256 pinned
 * (SEC-03). macOS uses raw static Mach-O binaries linking only Apple system
 * frameworks (no Homebrew dylibs); Linux uses static musl ELF zips that run on
 * any distro regardless of glibc version.
 */
export function aria2Source(platform: string, arch: string = process.arch): Aria2DownloadPlan | null {
  if (platform === 'win32') {
    return {
      archive: 'zip',
      mirrors: [
        { url: ARIA2_WIN_ZIP, sha256: ARIA2_WIN_ZIP_SHA256 },
        { url: `${PROXY}${ARIA2_WIN_ZIP}`, sha256: ARIA2_WIN_ZIP_SHA256 },
      ],
    };
  }
  if (platform === 'darwin') {
    if (arch === 'arm64') {
      return {
        archive: 'raw',
        mirrors: [
          { url: ARIA2_DARWIN_ARM64_BIN, sha256: ARIA2_DARWIN_ARM64_SHA256 },
          { url: `${PROXY}${ARIA2_DARWIN_ARM64_BIN}`, sha256: ARIA2_DARWIN_ARM64_SHA256 },
        ],
      };
    }
    if (arch === 'x64') {
      return {
        archive: 'raw',
        mirrors: [
          { url: ARIA2_DARWIN_X64_BIN, sha256: ARIA2_DARWIN_X64_SHA256 },
          { url: `${PROXY}${ARIA2_DARWIN_X64_BIN}`, sha256: ARIA2_DARWIN_X64_SHA256 },
        ],
      };
    }
    return null;
  }
  if (platform === 'linux') {
    if (arch === 'arm64') {
      return {
        archive: 'zip',
        mirrors: [
          { url: ARIA2_LINUX_ARM64_ZIP, sha256: ARIA2_LINUX_ARM64_ZIP_SHA256 },
          { url: `${PROXY}${ARIA2_LINUX_ARM64_ZIP}`, sha256: ARIA2_LINUX_ARM64_ZIP_SHA256 },
        ],
      };
    }
    if (arch === 'x64') {
      return {
        archive: 'zip',
        mirrors: [
          { url: ARIA2_LINUX_X64_ZIP, sha256: ARIA2_LINUX_X64_ZIP_SHA256 },
          { url: `${PROXY}${ARIA2_LINUX_X64_ZIP}`, sha256: ARIA2_LINUX_X64_ZIP_SHA256 },
        ],
      };
    }
    return null;
  }
  return null;
}

export function aria2Mirrors(platform: string, arch: string = process.arch): BinaryMirror[] {
  return aria2Source(platform, arch)?.mirrors ?? [];
}

/**
 * Static FFmpeg + FFprobe download plan per OS and architecture.
 *
 * - Windows: Gyan Essentials / BtbN / GyanD zip (both tools in one archive).
 * - macOS (arm64 & x64): Martin Riedl signed & notarized static builds (one zip
 *   per tool, linking only Apple system frameworks including VideoToolbox).
 * - Linux (x64 & arm64): BtbN GPL static `.tar.xz` (both tools in one archive).
 */
export function ffmpegSources(platform: string, arch: string = process.arch): FfmpegArchiveItem[] {
  if (platform === 'win32') {
    return [
      {
        archive: 'zip',
        tools: ['ffmpeg', 'ffprobe'],
        mirrors: [
          'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip',
          'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip',
          'https://github.com/GyanD/codexffmpeg/releases/download/7.1/ffmpeg-7.1-essentials_build.zip',
        ],
      },
    ];
  }
  if (platform === 'darwin' && (arch === 'arm64' || arch === 'x64')) {
    const macArch = arch === 'arm64' ? 'arm64' : 'amd64';
    return [
      {
        archive: 'zip',
        tools: ['ffmpeg'],
        mirrors: [`https://ffmpeg.martin-riedl.de/redirect/latest/macos/${macArch}/release/ffmpeg.zip`],
      },
      {
        archive: 'zip',
        tools: ['ffprobe'],
        mirrors: [`https://ffmpeg.martin-riedl.de/redirect/latest/macos/${macArch}/release/ffprobe.zip`],
      },
    ];
  }
  if (platform === 'linux' && (arch === 'x64' || arch === 'arm64')) {
    const linuxTarget = arch === 'arm64' ? 'linuxarm64' : 'linux64';
    return [
      {
        archive: 'tar.xz',
        tools: ['ffmpeg', 'ffprobe'],
        mirrors: [
          `https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-${linuxTarget}-gpl.tar.xz`,
        ],
      },
    ];
  }
  return [];
}

/**
 * Standalone `mpv.app` bundle builds for macOS (referenced by mpv.io).
 * Linux uses the distribution's package so VA-API / VDPAU / Wayland stay wired.
 */
export function mpvMacMirrors(arch: string): BinaryMirror[] {
  if (arch === 'arm64') {
    return ['https://laboratory.stolendata.net/~djinn/mpv_osx/mpv-arm64-latest.tar.gz'];
  }
  if (arch === 'x64') {
    return ['https://laboratory.stolendata.net/~djinn/mpv_osx/mpv-latest.tar.gz'];
  }
  return [];
}

/**
 * mpv's own Windows release, pinned: one 160 MB program that needs only what
 * Windows has. The daily builds used before import a `vulkan-1.dll` function an
 * older graphics driver lacks (GT 730, 2017 driver: exit 0xC0000139), so they
 * downloaded and never started, and their pages are deleted after about a month.
 * The digest is GitHub's own for the asset. `tools/package/build-media-runtime.mjs`
 * packages the same build.
 */
const MPV_WIN_ZIP = 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip';
const MPV_WIN_ZIP_SHA256 = 'c7d4ff6a67dd33659f71d81efa56335fea2213c7522fd67235f3abf0d9ea1dbd';
const MPV_WIN_ASSET_PATTERN = /^mpv-v[\d.]+-x86_64-w64-mingw32-full\.zip$/i;

export interface GithubReleaseLike {
  draft?: boolean;
  prerelease?: boolean;
  assets?: Array<{
    name?: string;
    browser_download_url?: string;
    digest?: string | null;
  }>;
}

/**
 * Extracts download mirrors for the newest stable GitHub release whose assets
 * match `assetPattern`. A third-party proxy mirror is included only when GitHub
 * supplies a SHA-256 digest for the asset (SEC-03).
 */
export function parseGithubReleaseMirrors(
  releases: unknown,
  assetPattern: RegExp,
  proxyPrefix?: string
): BinaryMirror[] {
  if (!Array.isArray(releases)) return [];
  for (const release of releases as GithubReleaseLike[]) {
    if (!release || release.draft || release.prerelease || !Array.isArray(release.assets)) continue;
    const asset = release.assets.find(
      (a) => typeof a?.name === 'string' && assetPattern.test(a.name) && typeof a?.browser_download_url === 'string'
    );
    if (!asset?.browser_download_url) continue;

    const match =
      typeof asset.digest === 'string' ? /^sha256:([0-9a-f]{64})$/i.exec(asset.digest.trim()) : null;
    const sha256 = match ? match[1].toLowerCase() : null;
    if (sha256) {
      const mirrors: BinaryMirror[] = [{ url: asset.browser_download_url, sha256 }];
      if (proxyPrefix) mirrors.push({ url: `${proxyPrefix}${asset.browser_download_url}`, sha256 });
      return mirrors;
    }
    return [asset.browser_download_url];
  }
  return [];
}

export function mpvWindowsMirrors(): BinaryMirror[] {
  return [
    { url: MPV_WIN_ZIP, sha256: MPV_WIN_ZIP_SHA256 },
    { url: `${PROXY}${MPV_WIN_ZIP}`, sha256: MPV_WIN_ZIP_SHA256 },
  ];
}

/**
 * Resolves the newest stable official `mpv-player/mpv` Windows release and
 * appends the pinned `mpvWindowsMirrors()` as fallback when offline or rate-limited.
 */
export async function resolveMpvWindowsMirrors(signal?: AbortSignal): Promise<BinaryMirror[]> {
  const fallback = mpvWindowsMirrors();
  const controller = new AbortController();
  const onAbort = () => controller.abort(signal?.reason);
  if (signal) {
    if (signal.aborted) return fallback;
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(new Error('timeout')), 8_000);
  try {
    const response = await fetch('https://api.github.com/repos/mpv-player/mpv/releases?per_page=5', {
      headers: {
        'User-Agent': 'cloudstream-desktop',
        Accept: 'application/vnd.github+json',
      },
      signal: controller.signal,
    });
    if (!response.ok) return fallback;
    const dynamic = parseGithubReleaseMirrors(await response.json(), MPV_WIN_ASSET_PATTERN, PROXY);
    if (dynamic.length === 0) return fallback;

    const seen = new Set<string>();
    const combined: BinaryMirror[] = [];
    for (const mirror of [...dynamic, ...fallback]) {
      const url = typeof mirror === 'string' ? mirror : mirror.url;
      if (seen.has(url)) continue;
      seen.add(url);
      combined.push(mirror);
    }
    return combined;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

/** What to tell someone whose platform installs this through its package manager. */
export function installHint(tool: 'mpv' | 'ffmpeg' | 'aria2c', platform: string): string {
  const pkg = tool === 'aria2c' ? 'aria2' : tool;
  if (platform === 'darwin') return `Install ${pkg} with Homebrew (\`brew install ${pkg}\`), then reopen this panel.`;
  return `Install ${pkg} with your package manager (for example \`sudo apt install ${pkg}\`), then reopen this panel.`;
}

/**
 * Directories a system-installed tool may be in that a GUI app's PATH lacks.
 *
 * An app started from Finder or a desktop launcher does not inherit the shell's
 * PATH: on macOS that is `/usr/bin:/bin:/usr/sbin:/sbin`, which misses every
 * Homebrew install — so `brew install mpv` looked like it had done nothing.
 */
export function extraSearchDirs(platform: string, home: string): string[] {
  if (platform === 'darwin') {
    return [
      '/opt/homebrew/bin',
      '/usr/local/bin',
      '/opt/local/bin',
      `${home}/.local/bin`,
      // The mpv.app bundle from mpv.io, which is what the media runtime tells a
      // Mac user to install: its binary is inside the bundle, on no PATH at all.
      '/Applications/mpv.app/Contents/MacOS',
      `${home}/Applications/mpv.app/Contents/MacOS`,
    ];
  }
  if (platform === 'linux') {
    return ['/usr/local/bin', '/usr/bin', '/bin', '/snap/bin', `${home}/.local/bin`, '/var/lib/flatpak/exports/bin'];
  }
  return [];
}

/**
 * Windows' own `tar.exe` (libarchive: reads zip and 7z), named by path.
 *
 * Asked for as plain `tar.exe` it resolves through PATH, where a Git or MSYS
 * install puts a GNU tar that reads neither — and an extraction then fails on
 * a machine that has had a capable extractor all along. `null` off Windows,
 * or where System32 has none (before Windows 10 1803).
 */
export function windowsTar(
  env: NodeJS.ProcessEnv = process.env,
  platform: string = process.platform,
  exists: (file: string) => boolean = fs.existsSync
): string | null {
  if (platform !== 'win32') return null;
  const candidate = path.win32.join(env.SystemRoot ?? env.windir ?? 'C:\\Windows', 'System32', 'tar.exe');
  return exists(candidate) ? candidate : null;
}
