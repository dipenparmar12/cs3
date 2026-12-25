#!/usr/bin/env node
/**
 * Builds cs3-protected-player.exe, the window that plays Widevine and PlayReady
 * streams in the Microsoft Edge WebView2 already on Windows
 * (desktop/native/protected-player/Cs3ProtectedPlayer.cs), into
 * desktop/media-runtime/protected/. The packager and `bun run dev` both use it
 * from there.
 *
 * Needs no toolchain: csc.exe comes with Windows, and Microsoft's WebView2 SDK
 * (two small libraries, BSD-style licence) is fetched once, by exact version and
 * checksum. No DRM module is in it or in anything this app ships.
 *
 *   node tools/package/build-protected-player.mjs            build when missing or stale
 *   node tools/package/build-protected-player.mjs --check    say whether it is current; build nothing
 */
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { findCsc } from './build-sandbox.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SOURCE = path.join(root, 'desktop', 'native', 'protected-player', 'Cs3ProtectedPlayer.cs');
export const PROTECTED_DIR = path.join(root, 'desktop', 'media-runtime', 'protected');
export const PROTECTED_EXE = path.join(PROTECTED_DIR, 'cs3-protected-player.exe');

const SDK = {
  version: '1.0.4443.33',
  sha512: '88d0ce91b8921cd79f29564649972cea032ec8220077cef84cbfce223910574061e345590ded3c78117f0cd0350c05a7be742aa55c876e3d8b19d3f834aa7039',
  // What is taken from the package, and the name it gets here.
  files: {
    'lib/net462/Microsoft.Web.WebView2.Core.dll': 'Microsoft.Web.WebView2.Core.dll',
    'runtimes/win-x64/native/WebView2Loader.dll': 'WebView2Loader.dll',
    'LICENSE.txt': 'WebView2-SDK-LICENSE.txt',
  },
};
const SDK_URL = `https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/${SDK.version}/microsoft.web.webview2.${SDK.version}.nupkg`;
const STAMP = path.join(PROTECTED_DIR, 'build.json');

export const PROTECTED_FILES = ['cs3-protected-player.exe', ...Object.values(SDK.files)];

const fingerprint = () => `${SDK.version} ${crypto.createHash('sha256').update(fs.readFileSync(SOURCE)).digest('hex')}`;

export function protectedPlayerIsCurrent() {
  try {
    return PROTECTED_FILES.every((name) => fs.existsSync(path.join(PROTECTED_DIR, name)))
      && JSON.parse(fs.readFileSync(STAMP, 'utf8')).built === fingerprint();
  } catch {
    return false;
  }
}

/** One stored or deflated entry of a zip, by name. A package is a zip, and nothing more is needed of it. */
export function readZipEntry(zip, name) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error('not a zip archive');
  let at = zip.readUInt32LE(end + 16);
  for (let left = zip.readUInt16LE(end + 10); left > 0; left--) {
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const header = zip.readUInt32LE(at + 42);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) === name) {
      const start = header + 30 + zip.readUInt16LE(header + 26) + zip.readUInt16LE(header + 28);
      const data = zip.subarray(start, start + size);
      return method === 0 ? Buffer.from(data) : zlib.inflateRawSync(data);
    }
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
  }
  throw new Error(`${name} is not in the package`);
}

async function sdkPackage() {
  const cached = path.join(root, '.cache', 'webview2-sdk', `${SDK.version}.nupkg`);
  const matches = (bytes) => crypto.createHash('sha512').update(bytes).digest('hex') === SDK.sha512;
  if (fs.existsSync(cached)) {
    const bytes = fs.readFileSync(cached);
    if (matches(bytes)) return bytes;
  }
  const response = await fetch(SDK_URL, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`the WebView2 SDK answered HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!matches(bytes)) throw new Error('the WebView2 SDK download does not match its checksum');
  fs.mkdirSync(path.dirname(cached), { recursive: true });
  fs.writeFileSync(cached, bytes);
  return bytes;
}

/** Builds it. Throws with the reason on failure. Windows only. */
export async function buildProtectedPlayer() {
  const csc = findCsc();
  if (!csc) throw new Error('csc.exe (.NET Framework 4) was not found under %WINDIR%\\Microsoft.NET');
  const sdk = await sdkPackage();
  fs.mkdirSync(PROTECTED_DIR, { recursive: true });
  for (const [entry, name] of Object.entries(SDK.files)) {
    fs.writeFileSync(path.join(PROTECTED_DIR, name), readZipEntry(sdk, entry));
  }
  const result = spawnSync(csc, [
    '-nologo', '-optimize', '-platform:x64', '-target:exe', `-out:${PROTECTED_EXE}`,
    `-r:${path.join(PROTECTED_DIR, 'Microsoft.Web.WebView2.Core.dll')}`,
    '-r:System.Windows.Forms.dll', '-r:System.Drawing.dll', SOURCE,
  ], { encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(`csc failed:\n${result.stdout ?? ''}${result.stderr ?? ''}`.trim());
  fs.writeFileSync(STAMP, JSON.stringify({ built: fingerprint() }));
  return PROTECTED_EXE;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.platform !== 'win32') {
    console.log('cs3-protected-player.exe is Windows-only; nothing to build here.');
  } else if (process.argv.includes('--check')) {
    const current = protectedPlayerIsCurrent();
    console.log(current ? 'cs3-protected-player.exe is current' : 'cs3-protected-player.exe is missing or stale');
    process.exitCode = current ? 0 : 1;
  } else if (protectedPlayerIsCurrent()) {
    console.log('cs3-protected-player.exe is current');
  } else {
    try {
      console.log(`built ${path.relative(root, await buildProtectedPlayer())}`);
    } catch (error) {
      console.error(String(error instanceof Error ? error.message : error));
      process.exitCode = 1;
    }
  }
}
