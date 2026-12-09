#!/usr/bin/env node
/**
 * Builds cs3-sandbox.exe, the launcher that runs the extension runtime inside
 * a Windows AppContainer (sidecar/sandbox/Cs3Sandbox.cs), beside the sidecar
 * jar in sidecar/target/. From there the packager copies it into sidecar/dist
 * and the app copies it into its runtime folder with the jar.
 *
 * Compiled with csc.exe from the .NET Framework that ships with Windows, so it
 * needs no toolchain of its own. Windows only: elsewhere there is nothing to
 * build and the app reports extensions as not sandboxed.
 *
 *   node tools/package/build-sandbox.mjs           build when missing or older than its source
 *   node tools/package/build-sandbox.mjs --check   say whether it is current; build nothing
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SANDBOX_SOURCE = path.join(root, 'sidecar', 'sandbox', 'Cs3Sandbox.cs');
export const SANDBOX_EXE = path.join(root, 'sidecar', 'target', 'cs3-sandbox.exe');

/** The .NET Framework C# compiler, or null. 64-bit first. */
export function findCsc() {
  const windir = process.env.WINDIR ?? process.env.SystemRoot ?? 'C:\\Windows';
  for (const framework of ['Framework64', 'Framework']) {
    const csc = path.join(windir, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(csc)) return csc;
  }
  return null;
}

/** Whether the launcher exists and is newer than its source. */
export function sandboxIsCurrent() {
  if (!fs.existsSync(SANDBOX_EXE)) return false;
  return fs.statSync(SANDBOX_EXE).mtimeMs >= fs.statSync(SANDBOX_SOURCE).mtimeMs;
}

/** Compiles the launcher. Throws with the compiler's output on failure. */
export function buildSandbox() {
  const csc = findCsc();
  if (!csc) throw new Error('csc.exe (.NET Framework 4) was not found under %WINDIR%\\Microsoft.NET');
  fs.mkdirSync(path.dirname(SANDBOX_EXE), { recursive: true });
  const result = spawnSync(
    csc,
    ['-nologo', '-optimize', '-platform:x64', `-out:${SANDBOX_EXE}`, SANDBOX_SOURCE],
    { encoding: 'utf8' },
  );
  if (result.status !== 0) {
    throw new Error(`csc failed:\n${result.stdout ?? ''}${result.stderr ?? ''}`.trim());
  }
  return SANDBOX_EXE;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.platform !== 'win32') {
    console.log('cs3-sandbox.exe is Windows-only; nothing to build here.');
    process.exit(0);
  }
  if (process.argv.includes('--check')) {
    console.log(sandboxIsCurrent() ? 'cs3-sandbox.exe is current' : 'cs3-sandbox.exe is missing or stale');
    process.exit(sandboxIsCurrent() ? 0 : 1);
  }
  if (sandboxIsCurrent()) {
    console.log(`cs3-sandbox.exe is current (${path.relative(root, SANDBOX_EXE)})`);
  } else {
    try {
      console.log(`built ${path.relative(root, buildSandbox())}`);
    } catch (error) {
      console.error(String(error instanceof Error ? error.message : error));
      process.exit(1);
    }
  }
}
