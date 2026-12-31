/**
 * Each operating system gets its own helper binaries.
 *
 *   node --experimental-strip-types electron/platform/binarySources.test.mts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  aria2Mirrors,
  aria2Source,
  extraSearchDirs,
  ffmpegSources,
  installHint,
  mpvMacMirrors,
  mpvWindowsMirrors,
  parseGithubReleaseMirrors,
  windowsTar,
  ytDlpAsset,
  ytDlpMirrors,
} from './binarySources.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('yt-dlp is the standalone build for each platform and architecture', () => {
  assert.equal(ytDlpAsset('win32', 'x64'), 'yt-dlp.exe');
  assert.equal(ytDlpAsset('darwin', 'arm64'), 'yt-dlp_macos');
  assert.equal(ytDlpAsset('darwin', 'x64'), 'yt-dlp_macos');
  assert.equal(ytDlpAsset('linux', 'x64'), 'yt-dlp_linux');
  assert.equal(ytDlpAsset('linux', 'arm64'), 'yt-dlp_linux_aarch64');
  assert.equal(ytDlpAsset('freebsd', 'x64'), null);
});

test('no non-Windows platform is ever handed a Windows executable it cannot run', () => {
  for (const [platform, arch] of [
    ['darwin', 'arm64'],
    ['darwin', 'x64'],
    ['linux', 'x64'],
    ['linux', 'arm64'],
  ]) {
    assert.ok(
      ytDlpMirrors(platform, arch).every((m) => !(typeof m === 'string' ? m : m.url).endsWith('.exe')),
      `yt-dlp ${platform}-${arch}`
    );
    const aria2 = aria2Source(platform, arch);
    assert.ok(aria2 && aria2.mirrors.length > 0, `aria2 ${platform}-${arch}`);
    assert.ok(
      aria2.mirrors.every((m) => !/win-64bit|\.exe$/i.test(typeof m === 'string' ? m : m.url)),
      `aria2 non-win ${platform}-${arch}`
    );
    const ffmpeg = ffmpegSources(platform, arch);
    assert.ok(ffmpeg.length > 0, `ffmpeg ${platform}-${arch}`);
    assert.ok(
      ffmpeg.every((item) => item.mirrors.every((m) => !/win64|gyan\.dev/i.test(typeof m === 'string' ? m : m.url))),
      `ffmpeg non-win ${platform}-${arch}`
    );
  }
  assert.ok(aria2Mirrors('win32', 'x64').length > 0);
  assert.equal(aria2Source('freebsd', 'x64'), null);
  assert.deepEqual(ffmpegSources('freebsd', 'x64'), []);
});

test('aria2 selects architecture-matched static builds with archive kinds', () => {
  const macArm = aria2Source('darwin', 'arm64');
  assert.equal(macArm?.archive, 'raw');
  assert.match(typeof macArm!.mirrors[0] === 'string' ? macArm!.mirrors[0] : macArm!.mirrors[0].url, /darwin\/arm64/);

  const macX64 = aria2Source('darwin', 'x64');
  assert.equal(macX64?.archive, 'raw');
  assert.match(typeof macX64!.mirrors[0] === 'string' ? macX64!.mirrors[0] : macX64!.mirrors[0].url, /darwin\/x64/);

  const linuxX64 = aria2Source('linux', 'x64');
  assert.equal(linuxX64?.archive, 'zip');
  assert.match(typeof linuxX64!.mirrors[0] === 'string' ? linuxX64!.mirrors[0] : linuxX64!.mirrors[0].url, /x86_64-linux-musl/);

  const linuxArm = aria2Source('linux', 'arm64');
  assert.equal(linuxArm?.archive, 'zip');
  assert.match(typeof linuxArm!.mirrors[0] === 'string' ? linuxArm!.mirrors[0] : linuxArm!.mirrors[0].url, /aarch64-linux-musl/);
});

test('ffmpeg sources provide native builds for Apple silicon, Intel Mac, Linux x64/arm64, and Windows', () => {
  const macArm = ffmpegSources('darwin', 'arm64');
  assert.equal(macArm.length, 2);
  assert.deepEqual(macArm.map((x) => x.tools), [['ffmpeg'], ['ffprobe']]);
  assert.match(String(macArm[0].mirrors[0]), /macos\/arm64\/release\/ffmpeg\.zip$/);
  assert.match(String(macArm[1].mirrors[0]), /macos\/arm64\/release\/ffprobe\.zip$/);

  const macX64 = ffmpegSources('darwin', 'x64');
  assert.equal(macX64.length, 2);
  assert.match(String(macX64[0].mirrors[0]), /macos\/amd64\/release\/ffmpeg\.zip$/);

  const linuxArm = ffmpegSources('linux', 'arm64');
  assert.equal(linuxArm.length, 1);
  assert.equal(linuxArm[0].archive, 'tar.xz');
  assert.match(String(linuxArm[0].mirrors[0]), /linuxarm64-gpl\.tar\.xz$/);

  const linuxX64 = ffmpegSources('linux', 'x64');
  assert.equal(linuxX64.length, 1);
  assert.equal(linuxX64[0].archive, 'tar.xz');
  assert.match(String(linuxX64[0].mirrors[0]), /linux64-gpl\.tar\.xz$/);
});

test('mpv macOS mirrors return arch-matched stolendata bundles', () => {
  assert.match(String(mpvMacMirrors('arm64')[0]), /mpv-arm64-latest\.tar\.gz$/);
  assert.match(String(mpvMacMirrors('x64')[0]), /mpv-latest\.tar\.gz$/);
  assert.deepEqual(mpvMacMirrors('ia32'), []);
});

/*
 * The installs that ended in "Installation incomplete": a rolling daily build
 * that did not start on an older graphics driver, and a backup address its
 * publisher had already deleted, in the app and in the packager alike.
 */
test('the Windows player is one pinned release of mpv itself, the same in the app and the installer', () => {
  const [first] = mpvWindowsMirrors();
  const url = typeof first === 'string' ? first : first.url;
  assert.match(url, /^https:\/\/github\.com\/mpv-player\/mpv\/releases\/download\/v\d+\.\d+\.\d+\/.*mingw32-full\.zip$/);
  const packager = fs.readFileSync(new URL('../../../tools/package/build-media-runtime.mjs', import.meta.url), 'utf8');
  assert.ok(packager.includes(`'${url}'`), 'build-media-runtime.mjs packages the same build');
  assert.ok(!/releases\/latest|winbuild/.test(packager), 'no rolling mpv build');
});

test('a third-party mirror is only listed with the digest that verifies it (SEC-03)', () => {
  for (const mirrors of [
    mpvWindowsMirrors(),
    ytDlpMirrors('win32', 'x64'),
    ytDlpMirrors('darwin', 'arm64'),
    ytDlpMirrors('linux', 'arm64'),
    aria2Mirrors('win32', 'x64'),
    aria2Mirrors('darwin', 'arm64'),
    aria2Mirrors('darwin', 'x64'),
    aria2Mirrors('linux', 'x64'),
    aria2Mirrors('linux', 'arm64'),
  ]) {
    for (const mirror of mirrors) {
      const url = typeof mirror === 'string' ? mirror : mirror.url;
      if (!/^https:\/\/(github\.com|[a-z.]*githubusercontent\.com)\//.test(url)) {
        assert.ok(typeof mirror !== 'string' && /^[0-9a-f]{64}$/.test(mirror.sha256), url);
      }
    }
  }
});

test('parseGithubReleaseMirrors picks newest stable matching asset and obeys SEC-03 for proxy', () => {
  const pattern = /^mpv-v[\d.]+-x86_64-w64-mingw32-full\.zip$/i;
  const sha = 'a'.repeat(64);
  const releases = [
    { draft: true, prerelease: false, assets: [{ name: 'mpv-v0.44.0-x86_64-w64-mingw32-full.zip', browser_download_url: 'https://github.com/mpv-player/mpv/releases/download/v0.44.0/mpv-v0.44.0-x86_64-w64-mingw32-full.zip', digest: `sha256:${sha}` }] },
    { draft: false, prerelease: true, assets: [{ name: 'mpv-v0.43.1-x86_64-w64-mingw32-full.zip', browser_download_url: 'https://github.com/mpv-player/mpv/releases/download/v0.43.1/mpv-v0.43.1-x86_64-w64-mingw32-full.zip', digest: `sha256:${sha}` }] },
    { draft: false, prerelease: false, assets: [{ name: 'mpv-v0.43.0-source.tar.gz', browser_download_url: 'https://github.com/mpv-player/mpv/releases/download/v0.43.0/mpv-v0.43.0-source.tar.gz' }] },
    { draft: false, prerelease: false, assets: [{ name: 'mpv-v0.42.0-x86_64-w64-mingw32-full.zip', browser_download_url: 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip', digest: `sha256:${sha}` }] },
  ];
  assert.deepEqual(parseGithubReleaseMirrors(releases, pattern, 'https://ghproxy.net/'), [
    { url: 'https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip', sha256: sha },
    { url: 'https://ghproxy.net/https://github.com/mpv-player/mpv/releases/download/v0.42.0/mpv-v0.42.0-x86_64-w64-mingw32-full.zip', sha256: sha },
  ]);

  // Without a digest, a third-party proxy mirror must not be emitted (SEC-03).
  const noDigest = [
    { draft: false, prerelease: false, assets: [{ name: 'mpv-v0.43.0-x86_64-w64-mingw32-full.zip', browser_download_url: 'https://github.com/mpv-player/mpv/releases/download/v0.43.0/mpv-v0.43.0-x86_64-w64-mingw32-full.zip', digest: null }] },
  ];
  assert.deepEqual(parseGithubReleaseMirrors(noDigest, pattern, 'https://ghproxy.net/'), [
    'https://github.com/mpv-player/mpv/releases/download/v0.43.0/mpv-v0.43.0-x86_64-w64-mingw32-full.zip',
  ]);

  assert.deepEqual(parseGithubReleaseMirrors([], pattern, 'https://ghproxy.net/'), []);
  assert.deepEqual(parseGithubReleaseMirrors(null, pattern, 'https://ghproxy.net/'), []);
});

test('Homebrew and common Linux locations are searched', () => {
  assert.ok(extraSearchDirs('darwin', '/Users/a').includes('/opt/homebrew/bin'));
  assert.ok(extraSearchDirs('linux', '/home/a').includes('/usr/bin'));
  assert.deepEqual(extraSearchDirs('win32', 'C:/Users/a'), []);
});

test('the mpv.app bundle a Mac user is told to install is searched inside the bundle', () => {
  const dirs = extraSearchDirs('darwin', '/Users/a');
  assert.ok(dirs.includes('/Applications/mpv.app/Contents/MacOS'));
  assert.ok(dirs.includes('/Users/a/Applications/mpv.app/Contents/MacOS'));
  assert.ok(!extraSearchDirs('linux', '/home/a').some((d) => d.includes('.app')));
});

test("Windows' own tar is named by path, never left to PATH", () => {
  const seen: string[] = [];
  const exists = (file: string) => (seen.push(file), true);
  assert.equal(windowsTar({ SystemRoot: 'D:\\Win' }, 'win32', exists), 'D:\\Win\\System32\\tar.exe');
  assert.equal(windowsTar({}, 'win32', exists), 'C:\\Windows\\System32\\tar.exe');
  assert.equal(windowsTar({ SystemRoot: 'C:\\Windows' }, 'win32', () => false), null);
  assert.equal(windowsTar({ SystemRoot: 'C:\\Windows' }, 'linux', exists), null);
  assert.equal(windowsTar({ SystemRoot: 'C:\\Windows' }, 'darwin', exists), null);
  assert.equal(seen.length, 2, 'off Windows nothing is even looked up');
});

test('install hints name the right package manager and package', () => {
  assert.match(installHint('aria2c', 'darwin'), /brew install aria2/);
  assert.match(installHint('mpv', 'linux'), /apt install mpv/);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
