#!/usr/bin/env node
/**
 * Is this machine ready to run, build or package CS3 — and if not, what exactly
 * is missing and how is it fixed?
 *
 * The two messages a fresh checkout produced most were
 *
 *   Extension sidecar (cs3-sidecar.jar) is missing.
 *   The extension runtime is not provisioned. Click "Install Required Components" …
 *
 * and the second was advice that could not work: that button downloads a Java
 * runtime and copies build outputs, but it cannot *build* the sidecar jar —
 * Maven does, and nothing ran Maven before `bun run dev`. This script is the
 * thing that does, in the order AGENTS.md §3 says is load-bearing, and it says
 * what it could not do in a sentence with the command that does it.
 *
 *   node tools/package/doctor.mjs          # report only
 *   node tools/package/doctor.mjs --fix    # fix what can be fixed (bun run setup)
 *   node tools/package/doctor.mjs --dev    # before `bun run dev` (predev)
 *   node tools/package/doctor.mjs --build  # before `bun run build` (prebuild)
 *   node tools/package/doctor.mjs --dist   # before packaging (preelectron:build)
 *
 * What it will change on its own: `desktop/node_modules` (an install), the
 * Electron binary inside it, and the jars under `sidecar/` (a Maven build) —
 * all inside this checkout, all re-creatable. What it asks first: downloading a
 * JDK (~190 MB) or Maven (~10 MB) into `tools/toolchain/`, which is gitignored
 * and is where the app, the sidecar supervisor and the packager already look
 * before anything else. It never installs anything system-wide, never needs
 * administrator rights and never edits PATH or JAVA_HOME; for those it prints
 * the command.
 *
 * `build-installer.mjs` imports `runDoctor` as its preflight, so the checks are
 * the same whichever way a build starts.
 */

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildSandbox, sandboxIsCurrent, SANDBOX_EXE } from './build-sandbox.mjs';
import { buildProtectedPlayer, protectedPlayerIsCurrent } from './build-protected-player.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, '..', '..');
const APP = path.join(ROOT, 'desktop');
const SIDECAR = path.join(ROOT, 'sidecar');
const TOOLCHAIN = path.join(ROOT, 'tools', 'toolchain');
const isWindows = process.platform === 'win32';
const isMac = process.platform === 'darwin';

const REQUIRED_NODE = 20;
const REQUIRED_JAVA = 21;
const REQUIRED_MAVEN_MINOR = 8; // Maven 3.8+
/** Pinned, and verified against Apache's published SHA-512 before unpacking. */
const MAVEN_VERSION = '3.9.9';
const REQUIRED_JAVA_MODULES = [
  'java.base',
  'java.desktop',
  'java.net.http',
  'java.sql',
  'java.scripting',
  'java.naming',
  'jdk.crypto.ec',
  'jdk.localedata',
  'jdk.unsupported',
  'jdk.zipfs',
];

// ── small helpers ────────────────────────────────────────────────────────────

const color = (code) => (text) => (process.stdout.isTTY ? `\x1b[${code}m${text}\x1b[0m` : text);
const green = color(32);
const red = color(31);
const yellow = color(33);
const bold = color(1);
const dim = color(2);

/** `shell` only for a .cmd/.bat shim — cmd.exe splits an unquoted path on spaces. */
function exec(command, args, options = {}) {
  const shell = isWindows && /\.(cmd|bat)$/i.test(command);
  return spawnSync(shell && /\s/.test(command) ? `"${command}"` : command, args, {
    cwd: options.cwd ?? ROOT,
    stdio: options.stdio ?? 'pipe',
    encoding: 'utf8',
    shell: shell || options.shell,
    env: options.env ?? process.env,
    timeout: options.timeout,
  });
}

function onPath(command) {
  const probe = isWindows ? exec('where', [command]) : exec('sh', ['-c', `command -v ${command}`]);
  if (probe.status !== 0) return null;
  return (probe.stdout ?? '').split(/\r?\n/).find(Boolean)?.trim() ?? null;
}

function newestMtime(entry) {
  let stat;
  try {
    stat = fs.statSync(entry);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  for (const child of fs.readdirSync(entry, { withFileTypes: true })) {
    if (child.isDirectory() && ['node_modules', 'target', 'dist', '.git'].includes(child.name)) continue;
    newest = Math.max(newest, newestMtime(path.join(entry, child.name)));
  }
  return newest;
}

function toolchainDirs(prefix) {
  if (!fs.existsSync(TOOLCHAIN)) return [];
  return fs
    .readdirSync(TOOLCHAIN)
    .filter((entry) => entry.toLowerCase().startsWith(prefix))
    .sort()
    .reverse()
    .map((entry) => path.join(TOOLCHAIN, entry));
}

// ── Java, Maven & utility resolution (System-First, Local-Fallback — PRD-57) ─

function javaVersionOf(javaExe) {
  const probe = exec(javaExe, ['-version']);
  const banner = `${probe.stdout ?? ''}${probe.stderr ?? ''}`;
  const match = /version "(\d+)(?:\.(\d+))?/.exec(banner);
  if (!match) return null;
  // Java 8 and older report "1.8"; anything that old is simply too old.
  return Number(match[1]) === 1 ? Number(match[2]) : Number(match[1]);
}

function javaHomeOf(javaExe) {
  const probe = exec(javaExe, ['-XshowSettings:properties', '-version']);
  const home = /java\.home = (.+)/.exec(`${probe.stdout ?? ''}${probe.stderr ?? ''}`)?.[1]?.trim();
  return home || null;
}

function missingJavaModulesOf(javaExe) {
  const probe = exec(javaExe, ['--list-modules']);
  if (probe.status !== 0) return [];
  const present = new Set(
    `${probe.stdout ?? ''}`
      .split(/\r?\n/)
      .map((line) => line.trim().split('@')[0]?.trim())
      .filter(Boolean)
  );
  return REQUIRED_JAVA_MODULES.filter((mod) => !present.has(mod));
}

function mavenVersionOf(mvnExe) {
  const probe = exec(mvnExe, ['-v']);
  const out = `${probe.stdout ?? ''}${probe.stderr ?? ''}`;
  const match = /Apache Maven\s+(\d+)\.(\d+)(?:\.(\d+))?/i.exec(out);
  if (!match) return null;
  return {
    text: `${match[1]}.${match[2]}${match[3] ? `.${match[3]}` : ''}`,
    major: Number(match[1]),
    minor: Number(match[2]),
  };
}

/**
 * System-First JDK resolution (PRD-57):
 *   1. CS3_JAVA_HOME (explicit override)
 *   2. System JAVA_HOME
 *   3. System PATH (`java` → real `java.home`)
 *   4. Local fallback `tools/toolchain/jdk-*`
 *
 * A system JDK is accepted only when it passes every required criterion
 * (Java 21+, `javac`, required JPMS modules, and `jlink` when packaging).
 * Incompatible system installs (e.g. JAVA_HOME=17) are recorded in `seen`
 * with the rejection reason and cleanly fall through without failing silently.
 */
export function findJdk({ requireJlink = false } = {}) {
  const exe = isWindows ? 'java.exe' : 'java';
  const javacName = isWindows ? 'javac.exe' : 'javac';
  const jlinkName = isWindows ? 'jlink.exe' : 'jlink';

  const systemCandidates = [];
  if (process.env.CS3_JAVA_HOME) {
    systemCandidates.push({ home: process.env.CS3_JAVA_HOME, source: 'system: CS3_JAVA_HOME', origin: 'system' });
  }
  if (process.env.JAVA_HOME) {
    systemCandidates.push({ home: process.env.JAVA_HOME, source: 'system: JAVA_HOME', origin: 'system' });
  }
  const onPathJava = onPath('java');
  if (onPathJava) {
    const resolvedHome = javaHomeOf(onPathJava);
    systemCandidates.push({
      home: resolvedHome,
      javaOverride: onPathJava,
      source: 'system: PATH',
      origin: 'system',
    });
  }

  const localToolchain = toolchainDirs('jdk');
  const candidates = [
    ...systemCandidates,
    ...localToolchain.map((home) => ({ home, source: path.relative(ROOT, home), origin: 'toolchain' })),
  ];

  const seen = [];
  const checkedHomes = new Set();

  for (const candidate of candidates) {
    const java = candidate.home ? path.join(candidate.home, 'bin', exe) : candidate.javaOverride;
    if (!java || !fs.existsSync(java)) continue;
    const normKey = isWindows ? path.normalize(java).toLowerCase() : path.normalize(java);
    if (checkedHomes.has(normKey)) continue;
    checkedHomes.add(normKey);

    const version = javaVersionOf(java);
    const javac = candidate.home ? path.join(candidate.home, 'bin', javacName) : onPath('javac');
    const jlink = candidate.home ? path.join(candidate.home, 'bin', jlinkName) : onPath('jlink');
    const hasJavac = Boolean(javac && fs.existsSync(javac));
    const hasJlink = Boolean(jlink && fs.existsSync(jlink));

    let rejectReason = null;
    if (!version || version < REQUIRED_JAVA) {
      rejectReason = version ? `Java ${version} (requires ${REQUIRED_JAVA}+)` : 'unreadable Java version';
    } else if (!hasJavac) {
      rejectReason = 'JRE only (missing javac — JDK required to compile sidecar)';
    } else if (requireJlink && !hasJlink) {
      rejectReason = 'missing jlink (required for packaging)';
    } else if (candidate.origin === 'system') {
      const missingMods = missingJavaModulesOf(java);
      if (missingMods.length > 0) {
        rejectReason = `missing required modules: ${missingMods.join(', ')}`;
      }
    }

    seen.push({ ...candidate, version, java, rejectReason });
    if (!rejectReason) {
      const activeNorm = candidate.home
        ? (isWindows ? path.normalize(candidate.home).toLowerCase() : path.normalize(candidate.home))
        : null;
      const unusedLocal =
        candidate.origin === 'system'
          ? localToolchain.filter(
              (dir) => (isWindows ? path.normalize(dir).toLowerCase() : path.normalize(dir)) !== activeNorm
            )
          : [];
      return {
        javaHome: candidate.home,
        java,
        jlink: hasJlink ? jlink : null,
        version,
        source: candidate.source,
        origin: candidate.origin,
        seen,
        duplicates: unusedLocal,
      };
    }
  }

  return {
    javaHome: null,
    java: null,
    jlink: null,
    version: null,
    source: null,
    origin: null,
    seen,
    duplicates: [],
  };
}

/**
 * System-First Maven resolution (PRD-57):
 *   1. MAVEN_HOME / M2_HOME
 *   2. System PATH (`mvn.cmd`/`mvn.bat` on Windows, `mvn` on Unix)
 *   3. Local fallback `tools/toolchain/apache-maven-*`
 */
export function findMaven() {
  const names = isWindows ? ['mvn.cmd', 'mvn.bat', 'mvn'] : ['mvn'];
  const pathNames = isWindows ? ['mvn.cmd', 'mvn.bat'] : ['mvn'];
  const localToolchain = toolchainDirs('apache-maven');

  const candidates = [];
  for (const envVar of ['MAVEN_HOME', 'M2_HOME']) {
    const home = process.env[envVar];
    if (!home) continue;
    for (const name of names) {
      const candidate = path.join(home, 'bin', name);
      if (fs.existsSync(candidate)) {
        candidates.push({ mvn: candidate, source: `system: ${envVar}`, origin: 'system' });
        break;
      }
    }
  }
  // Asked for by its full name: on Windows `where mvn` can answer with Maven's
  // extensionless shell script, which cannot be spawned there.
  for (const name of pathNames) {
    const found = onPath(name);
    if (found) {
      candidates.push({ mvn: found, source: 'system: PATH', origin: 'system' });
      break;
    }
  }
  for (const dir of localToolchain) {
    for (const name of names) {
      const candidate = path.join(dir, 'bin', name);
      if (fs.existsSync(candidate)) {
        candidates.push({ mvn: candidate, source: path.relative(ROOT, dir), origin: 'toolchain' });
        break;
      }
    }
  }

  const seen = [];
  for (const candidate of candidates) {
    const ver = mavenVersionOf(candidate.mvn);
    const ok = !ver || ver.major > 3 || (ver.major === 3 && ver.minor >= REQUIRED_MAVEN_MINOR);
    seen.push({ ...candidate, version: ver?.text ?? null, ok });
    if (ok) {
      const activeMvnNorm = isWindows
        ? path.normalize(candidate.mvn).toLowerCase()
        : path.normalize(candidate.mvn);
      const unusedLocal =
        candidate.origin === 'system'
          ? localToolchain.filter((dir) => {
              const normDir = isWindows ? path.normalize(dir).toLowerCase() : path.normalize(dir);
              return !activeMvnNorm.startsWith(normDir + path.sep);
            })
          : [];
      return {
        mvn: candidate.mvn,
        version: ver?.text ?? null,
        source: candidate.source,
        origin: candidate.origin,
        seen,
        duplicates: unusedLocal,
      };
    }
  }

  return { mvn: null, version: null, source: null, origin: null, seen, duplicates: [] };
}

function findUtilityTool(name) {
  const exe = isWindows ? `${name}.exe` : name;
  const foundOnPath = onPath(name);
  if (foundOnPath) {
    return { path: foundOnPath, origin: 'system', source: `system: ${foundOnPath}` };
  }
  const extraDirs = isMac
    ? ['/opt/homebrew/bin', '/usr/local/bin', '/Applications/mpv.app/Contents/MacOS']
    : process.platform === 'linux'
      ? ['/usr/local/bin', '/usr/bin', '/snap/bin']
      : [];
  for (const dir of extraDirs) {
    const candidate = path.join(dir, exe);
    if (fs.existsSync(candidate)) {
      return { path: candidate, origin: 'system', source: `system: ${candidate}` };
    }
  }
  const staged = path.join(APP, 'media-runtime', exe);
  if (fs.existsSync(staged)) {
    return { path: staged, origin: 'local', source: 'local: desktop/media-runtime' };
  }
  return { path: null, origin: 'missing', source: null };
}

function mavenEnv(jdk) {
  return { ...process.env, ...(jdk?.javaHome ? { JAVA_HOME: jdk.javaHome } : {}) };
}

// ── downloads into tools/toolchain ───────────────────────────────────────────

function platformKey() {
  const arch = process.arch === 'arm64' ? 'aarch64' : process.arch === 'x64' ? 'x64' : null;
  const osName = isWindows ? 'windows' : isMac ? 'macos' : process.platform === 'linux' ? 'linux' : null;
  return arch && osName ? { arch, osName } : null;
}

/**
 * curl first: it honours HTTPS_PROXY and the system's certificate store, both
 * of which Node's own fetch ignores, and it ships with Windows 10+, macOS and
 * almost every Linux. fetch is the fallback for the machine without it.
 */
async function download(url, target, log) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (onPath('curl')) {
    log(dim(`downloading ${url}`));
    const result = spawnSync('curl', ['-fL', '--retry', '2', '--connect-timeout', '20', '--progress-bar', '-o', target, url], {
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    if (result.status === 0) return;
    throw new Error(`curl could not download ${url} (exit ${result.status})`);
  }
  log(dim(`downloading ${url}`));
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(15 * 60_000) });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${url}`);
  fs.writeFileSync(target, Buffer.from(await response.arrayBuffer()));
}

async function fetchText(url) {
  if (onPath('curl')) {
    const result = exec('curl', ['-fsSL', '--connect-timeout', '20', url]);
    if (result.status === 0) return result.stdout;
    throw new Error(`could not read ${url}`);
  }
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  return response.text();
}

function hashFile(file, algorithm) {
  return crypto.createHash(algorithm).update(fs.readFileSync(file)).digest('hex');
}

function unpack(archive, dest) {
  fs.mkdirSync(dest, { recursive: true });
  // Windows 10+ ships a libarchive `tar` in System32 that reads zip; a Git
  // Bash GNU tar earlier on PATH does not, so it is named explicitly.
  const tar = isWindows
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : 'tar';
  const result = exec(tar, ['-xf', archive, '-C', dest]);
  if (result.status !== 0) throw new Error(`could not unpack ${path.basename(archive)}: ${result.stderr || result.status}`);
}

/**
 * A scratch directory *inside* tools/toolchain, so the final move is a rename
 * on one filesystem rather than a copy across from the OS temp directory.
 */
function stagingDir() {
  fs.mkdirSync(TOOLCHAIN, { recursive: true });
  return fs.mkdtempSync(path.join(TOOLCHAIN, '.download-'));
}

/** Moves the one directory an archive unpacked into to `tools/toolchain/<name>`. */
function settle(staging, finalName) {
  const [top] = fs.readdirSync(staging);
  if (!top) throw new Error('the archive was empty');
  let home = path.join(staging, top);
  // macOS JDKs are bundles: the JDK itself is Contents/Home.
  if (fs.existsSync(path.join(home, 'Contents', 'Home', 'bin'))) home = path.join(home, 'Contents', 'Home');
  const target = path.join(TOOLCHAIN, finalName ?? top);
  if (fs.existsSync(target)) fs.rmSync(target, { recursive: true, force: true });
  fs.renameSync(home, target);
  return target;
}

/** Amazon Corretto 21 — the same vendor the app downloads its runtime from. */
async function installJdk(log) {
  const key = platformKey();
  if (!key) throw new Error(`no JDK download is known for ${process.platform}/${process.arch}`);
  const ext = isWindows ? 'zip' : 'tar.gz';
  const name = `amazon-corretto-${REQUIRED_JAVA}-${key.arch}-${key.osName}-jdk.${ext}`;
  const work = stagingDir();
  try {
    const archive = path.join(work, name);
    const expected = (await fetchText(`https://corretto.aws/downloads/latest_sha256/${name}`)).trim().split(/\s+/)[0];
    await download(`https://corretto.aws/downloads/latest/${name}`, archive, log);
    const actual = hashFile(archive, 'sha256');
    if (!/^[0-9a-f]{64}$/i.test(expected) || actual.toLowerCase() !== expected.toLowerCase()) {
      throw new Error(`the JDK download did not match its published SHA-256 (got ${actual})`);
    }
    const staging = path.join(work, 'unpacked');
    unpack(archive, staging);
    // Named jdk-* so every resolver in the repo finds it.
    const settled = settle(staging, `jdk-${REQUIRED_JAVA}-corretto`);
    log(green(`installed ${path.relative(ROOT, settled)}`));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

async function installMaven(log) {
  const name = `apache-maven-${MAVEN_VERSION}-bin.${isWindows ? 'zip' : 'tar.gz'}`;
  const base = `https://archive.apache.org/dist/maven/maven-3/${MAVEN_VERSION}/binaries/${name}`;
  const work = stagingDir();
  try {
    const archive = path.join(work, name);
    const expected = (await fetchText(`${base}.sha512`)).trim().split(/\s+/)[0];
    await download(base, archive, log);
    const actual = hashFile(archive, 'sha512');
    if (!/^[0-9a-f]{128}$/i.test(expected) || actual.toLowerCase() !== expected.toLowerCase()) {
      throw new Error('the Maven download did not match its published SHA-512');
    }
    const staging = path.join(work, 'unpacked');
    unpack(archive, staging);
    const settled = settle(staging);
    if (!isWindows) fs.chmodSync(path.join(settled, 'bin', 'mvn'), 0o755);
    log(green(`installed ${path.relative(ROOT, settled)}`));
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

// ── the checks ───────────────────────────────────────────────────────────────

const JDK_HINT = isWindows
  ? 'winget install Amazon.Corretto.21.JDK   (or any JDK 21+, then set JAVA_HOME to it)'
  : isMac
    ? 'brew install --cask corretto@21   (or any JDK 21+)'
    : 'sudo apt install openjdk-21-jdk   (or your distribution\'s JDK 21+ package)';
const MAVEN_HINT = isWindows
  ? 'winget install Apache.Maven   (or unpack Maven into tools/toolchain/apache-maven-*)'
  : isMac
    ? 'brew install maven'
    : 'sudo apt install maven   (or unpack Maven into tools/toolchain/apache-maven-*)';

function missingDependencies() {
  const pkg = JSON.parse(fs.readFileSync(path.join(APP, 'package.json'), 'utf8'));
  const wanted = [...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})];
  return wanted.filter((name) => !fs.existsSync(path.join(APP, 'node_modules', name, 'package.json')));
}

function electronBinaryPresent() {
  const dir = path.join(APP, 'node_modules', 'electron');
  const pathTxt = path.join(dir, 'path.txt');
  if (!fs.existsSync(pathTxt)) return false;
  const relative = fs.readFileSync(pathTxt, 'utf8').trim();
  return Boolean(relative) && fs.existsSync(path.join(dir, 'dist', relative));
}

const sidecarJar = path.join(SIDECAR, 'target', 'cs3-sidecar.jar');
const runtimeDir = path.join(SIDECAR, 'runtime');

function runtimeJars() {
  const files = fs.existsSync(runtimeDir) ? fs.readdirSync(runtimeDir) : [];
  return {
    libraryJvm: files.some((f) => f.startsWith('library-jvm') && f.endsWith('.jar')),
    bridge: files.includes('cs3-provider-bridge.jar'),
  };
}

/**
 * Each check says what it found, whether that blocks the current mode, and —
 * when it can — how to fix it: `safe` fixes stay inside this checkout and run
 * on their own when fixing; `confirm` fixes download a toolchain and are asked
 * about first.
 */
function buildChecks(ctx) {
  return [
    {
      id: 'node',
      label: `Node.js ${REQUIRED_NODE}+`,
      modes: ['check', 'setup', 'dev', 'build', 'dist'],
      inspect() {
        const major = Number(process.versions.node.split('.')[0]);
        return major >= REQUIRED_NODE
          ? { ok: true, detail: `Node ${process.versions.node}` }
          : { ok: false, detail: `Node ${process.versions.node} is too old` };
      },
      hint: isWindows ? 'winget install OpenJS.NodeJS.LTS' : 'Install Node 20 or newer from https://nodejs.org',
    },
    {
      id: 'deps',
      label: 'App dependencies (desktop/node_modules)',
      modes: ['check', 'setup', 'dev', 'build', 'dist'],
      inspect() {
        if (!fs.existsSync(path.join(APP, 'node_modules'))) return { ok: false, detail: 'not installed' };
        const missing = missingDependencies();
        return missing.length === 0
          ? { ok: true, detail: 'installed' }
          : { ok: false, detail: `missing ${missing.slice(0, 4).join(', ')}${missing.length > 4 ? ` and ${missing.length - 4} more` : ''}` };
      },
      fix: {
        kind: 'safe',
        describe: () => (onPath('bun') ? 'bun install' : 'npm install --no-package-lock'),
        run() {
          // bun.lock is the lockfile. Without Bun, npm installs without
          // writing a package-lock.json beside it.
          const [command, args] = onPath('bun')
            ? ['bun', ['install']]
            : [isWindows ? 'npm.cmd' : 'npm', ['install', '--no-package-lock']];
          const result = exec(command, args, { cwd: APP, stdio: 'inherit' });
          if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed`);
        },
      },
      hint: 'cd desktop && bun install   (Bun: https://bun.sh — npm install also works)',
    },
    {
      id: 'electron',
      label: 'Electron binary',
      modes: ['check', 'setup', 'dev'],
      inspect() {
        if (!fs.existsSync(path.join(APP, 'node_modules', 'electron'))) return { ok: false, detail: 'electron is not installed' };
        return electronBinaryPresent()
          ? { ok: true, detail: 'downloaded' }
          : { ok: false, detail: 'the package is installed but its binary was never downloaded' };
      },
      fix: {
        kind: 'safe',
        describe: () => 'node node_modules/electron/install.js',
        run() {
          const result = exec(process.execPath, ['--experimental-require-module', 'node_modules/electron/install.js'], {
            cwd: APP,
            stdio: 'inherit',
          });
          if (result.status !== 0) throw new Error('the Electron download failed');
        },
      },
      hint: 'cd desktop && node node_modules/electron/install.js',
    },
    {
      id: 'java',
      label: `Java ${REQUIRED_JAVA}+ JDK`,
      modes: ['check', 'setup', 'dev', 'dist'],
      needsJvm: true,
      inspect() {
        const jdk = findJdk({ requireJlink: ctx.mode === 'dist' && !ctx.slim });
        ctx.jdk = jdk;
        if (jdk.java) {
          const skipped = jdk.seen.find((s) => s.origin === 'system' && s.rejectReason);
          const skipNote = skipped ? `; skipped ${skipped.source} (${skipped.rejectReason})` : '';
          return { ok: true, detail: `Java ${jdk.version} (${jdk.source}${skipNote})` };
        }
        const firstRejected = jdk.seen.find((s) => s.rejectReason);
        return {
          ok: false,
          detail: firstRejected
            ? `${firstRejected.source}: ${firstRejected.rejectReason}`
            : 'no JDK 21+ found in JAVA_HOME, PATH or tools/toolchain',
        };
      },
      fix: {
        kind: 'confirm',
        describe: () => `download Amazon Corretto ${REQUIRED_JAVA} (~190 MB) into tools/toolchain/`,
        run: (log) => installJdk(log),
      },
      hint: JDK_HINT,
    },
    {
      id: 'maven',
      label: 'Maven',
      modes: ['check', 'setup', 'dev', 'dist'],
      needsJvm: true,
      inspect() {
        const maven = findMaven();
        ctx.maven = maven;
        if (maven.mvn) {
          const ver = maven.version ? `Maven ${maven.version} ` : '';
          return { ok: true, detail: `${ver}(${maven.source})` };
        }
        const tooOld = maven.seen.find((s) => !s.ok && s.version);
        return {
          ok: false,
          detail: tooOld
            ? `found Maven ${tooOld.version} at ${tooOld.source}; need 3.${REQUIRED_MAVEN_MINOR}+`
            : 'mvn not found in MAVEN_HOME, PATH or tools/toolchain',
        };
      },
      fix: {
        kind: 'confirm',
        describe: () => `download Apache Maven ${MAVEN_VERSION} (~10 MB) into tools/toolchain/`,
        run: (log) => installMaven(log),
      },
      hint: MAVEN_HINT,
    },
    {
      id: 'sidecar',
      label: 'Extension sidecar (sidecar/target/cs3-sidecar.jar)',
      modes: ['check', 'setup', 'dev'],
      needsJvm: true,
      inspect() {
        const shimRuntimeJar = path.join(runtimeDir, 'cs3-sidecar-android-shim.jar');
        if (!fs.existsSync(sidecarJar) || !fs.existsSync(shimRuntimeJar)) {
          return { ok: false, detail: 'not built — extensions cannot run without it' };
        }
        const built = Math.min(fs.statSync(sidecarJar).mtimeMs, fs.statSync(shimRuntimeJar).mtimeMs);
        const stale = [path.join(SIDECAR, 'src'), path.join(SIDECAR, 'pom.xml')].some((input) => newestMtime(input) > built);
        return stale ? { ok: false, detail: 'older than its sources — rebuild it' } : { ok: true, detail: 'built and current' };
      },
      fix: {
        kind: 'safe',
        requires: ['java', 'maven'],
        describe: () => 'mvn -f sidecar/pom.xml package -DskipTests',
        run() {
          const result = exec(ctx.maven.mvn, ['-q', '-f', path.join(SIDECAR, 'pom.xml'), 'package', '-DskipTests'], {
            stdio: 'inherit',
            env: mavenEnv(ctx.jdk),
          });
          if (result.status !== 0) throw new Error('the sidecar build failed (see the Maven output above)');
        },
      },
      hint: 'cd desktop && bun run setup   (builds it with Maven)',
    },
    {
      // Extensions run in an AppContainer through this launcher, and the app
      // refuses to run them without it (desktop/electron/cs3/extensionSandbox.ts).
      id: 'sandbox',
      label: 'Extension sandbox (sidecar/target/cs3-sandbox.exe)',
      modes: ['check', 'setup', 'dev', 'dist'],
      needsJvm: true,
      platforms: ['win32'],
      inspect() {
        if (!fs.existsSync(SANDBOX_EXE)) return { ok: false, detail: 'not built — extensions will not start without it' };
        return sandboxIsCurrent() ? { ok: true, detail: 'built and current' } : { ok: false, detail: 'older than its source — rebuild it' };
      },
      fix: {
        kind: 'safe',
        describe: () => 'compile sidecar/sandbox/Cs3Sandbox.cs with the .NET Framework csc.exe',
        run() {
          buildSandbox();
        },
      },
      hint: 'node tools/package/build-sandbox.mjs',
    },
    {
      // Widevine and PlayReady streams (desktop/electron/media/protectedEngine.ts).
      // Everything else plays without it, so it never stops anything.
      id: 'protected-player',
      label: 'Protected player (desktop/media-runtime/protected)',
      modes: ['check', 'setup', 'dev'],
      platforms: ['win32'],
      advisory: true,
      inspect() {
        return protectedPlayerIsCurrent()
          ? { ok: true, detail: 'built and current' }
          : { ok: false, detail: 'not built — Widevine and PlayReady streams will not play' };
      },
      fix: {
        kind: 'safe',
        describe: () => 'fetch the WebView2 SDK (2 MB) and compile Cs3ProtectedPlayer.cs with the .NET Framework csc.exe',
        run: () => buildProtectedPlayer(),
      },
      hint: 'node tools/package/build-protected-player.mjs',
    },
    {
      id: 'runtime',
      label: 'Provider runtime (sidecar/runtime: library-jvm + bridge)',
      modes: ['check', 'setup', 'dev'],
      needsJvm: true,
      inspect() {
        const { libraryJvm, bridge } = runtimeJars();
        if (!libraryJvm) return { ok: false, detail: 'library-jvm is missing' };
        if (!bridge) return { ok: false, detail: 'cs3-provider-bridge.jar is missing' };
        // Both are vendored. Only the bridge's own sources make it stale here;
        // the packager also rebuilds it after a sidecar change.
        const bridgeBuilt = fs.statSync(path.join(runtimeDir, 'cs3-provider-bridge.jar')).mtimeMs;
        const stale = [path.join(SIDECAR, 'bridge', 'src'), path.join(SIDECAR, 'bridge', 'pom.xml')].some(
          (input) => newestMtime(input) > bridgeBuilt,
        );
        return stale ? { ok: false, detail: 'the bridge is older than its sources' } : { ok: true, detail: 'present' };
      },
      fix: {
        kind: 'safe',
        requires: ['java', 'maven', 'sidecar'],
        describe: () => 'mvn runtime-deps (if needed), then the bridge',
        run(log) {
          const env = mavenEnv(ctx.jdk);
          if (!runtimeJars().libraryJvm) {
            const deps = exec(ctx.maven.mvn, ['-q', '-f', path.join(SIDECAR, 'runtime-deps', 'pom.xml'), 'package'], { stdio: 'inherit', env });
            if (deps.status !== 0) throw new Error('resolving library-jvm failed (it comes from jitpack.io, which some networks block)');
          }
          const bridge = exec(ctx.maven.mvn, ['-q', '-f', path.join(SIDECAR, 'bridge', 'pom.xml'), 'package'], { stdio: 'inherit', env });
          if (bridge.status !== 0) {
            log('the Maven build of the bridge failed; compiling it against sidecar/runtime instead');
            const fallback = exec(process.execPath, [path.join(here, 'build-bridge.mjs')], { stdio: 'inherit', env });
            if (fallback.status !== 0) throw new Error('the provider bridge could not be built');
          }
        },
      },
      hint: 'node tools/package/build-bridge.mjs   (or mvn -f sidecar/bridge/pom.xml package)',
    },
    {
      id: 'tar',
      label: 'Archive extractor (System32\\tar.exe)',
      modes: ['dist'],
      needsMedia: true,
      platforms: ['win32'],
      inspect() {
        const tar = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
        return fs.existsSync(tar) ? { ok: true, detail: 'present' } : { ok: false, detail: 'missing — ffmpeg and mpv ship as .zip' };
      },
      hint: 'Windows 10 1803+ includes it; otherwise put unzip on PATH',
    },
    // Advisory system-utility visibility (PRD-57): never blocks dev/setup, never downloads duplicates.
    {
      id: 'ffmpeg',
      label: 'FFmpeg & FFprobe (media playback)',
      modes: ['check', 'setup'],
      advisory: true,
      inspect() {
        const ffmpeg = findUtilityTool('ffmpeg');
        const ffprobe = findUtilityTool('ffprobe');
        if (ffmpeg.origin === 'system' && ffprobe.origin === 'system') {
          return { ok: true, detail: `${ffmpeg.source}` };
        }
        if (ffmpeg.path && ffprobe.path) {
          return { ok: true, detail: `${ffmpeg.source}` };
        }
        return { ok: false, detail: 'not installed system-wide (app uses bundled/on-demand fallback)' };
      },
      hint: isWindows
        ? 'winget install Gyan.FFmpeg   (optional — app falls back to bundled/on-demand copy)'
        : isMac
          ? 'brew install ffmpeg'
          : 'sudo apt install ffmpeg',
    },
    {
      id: 'mpv',
      label: 'mpv (native playback engine)',
      modes: ['check', 'setup'],
      advisory: true,
      inspect() {
        const mpv = findUtilityTool('mpv');
        return mpv.path
          ? { ok: true, detail: `${mpv.source}` }
          : { ok: false, detail: 'not installed system-wide (optional; app uses bundled/on-demand fallback)' };
      },
      hint: isWindows
        ? 'winget install mpv.net   (or let the app use its bundled mpv)'
        : isMac
          ? 'brew install mpv'
          : 'sudo apt install mpv',
    },
    {
      id: 'download-tools',
      label: 'Download helpers (yt-dlp, aria2c)',
      modes: ['check', 'setup'],
      advisory: true,
      inspect() {
        const ytdlp = findUtilityTool('yt-dlp');
        const aria2 = findUtilityTool('aria2c');
        const parts = [
          `yt-dlp: ${ytdlp.path ? ytdlp.origin : 'missing'}`,
          `aria2c: ${aria2.path ? aria2.origin : 'missing'}`,
        ];
        return ytdlp.path && aria2.path
          ? { ok: true, detail: parts.join(', ') }
          : { ok: false, detail: `${parts.join(', ')} (optional; app fetches on demand if needed)` };
      },
      hint: isWindows
        ? 'winget install yt-dlp.yt-dlp aria2.aria2   (optional)'
        : isMac
          ? 'brew install yt-dlp aria2'
          : 'sudo apt install yt-dlp aria2',
    },
  ];
}

// ── running them ─────────────────────────────────────────────────────────────

async function ask(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await new Promise((resolve) => rl.question(`${question} [y/N] `, resolve));
    return /^y(es)?$/i.test(String(answer).trim());
  } finally {
    rl.close();
  }
}

/**
 * @param {object} options
 * @param {'check'|'setup'|'dev'|'build'|'dist'} options.mode
 * @param {boolean} [options.assumeYes]  answer yes to toolchain downloads
 * @param {boolean} [options.skipJvm]    packaging without extensions: no Java/Maven needed
 * @param {boolean} [options.skipMedia]
 * @param {(line: string, meta?: { routine?: boolean }) => void} [options.log]
 * @returns {Promise<{ ok: boolean, javaHome: string|null, mvn: string|null, problems: string[] }>}
 */
export async function runDoctor({
  mode = 'check',
  assumeYes = false,
  skipJvm = false,
  skipMedia = false,
  slim = false,
  pruneDuplicates = false,
  log = (line) => console.log(`    ${line}`),
} = {}) {
  const ctx = { jdk: null, maven: null, mode, slim };
  const fixing = mode !== 'check';
  // `dev` never stops for a question: it runs on every `bun run dev`, and a
  // prompt there is a prompt every time someone says no.
  const interactive = mode !== 'dev' && process.stdin.isTTY && process.stdout.isTTY;
  // Advisory checks never fail the run; in dev, JVM gaps warn rather than block.
  const blocking = (check) => !check.advisory && !(mode === 'dev' && check.needsJvm);

  let checks = buildChecks(ctx).filter(
    (check) =>
      check.modes.includes(mode) &&
      (!check.platforms || check.platforms.includes(process.platform)) &&
      !(skipJvm && check.needsJvm) &&
      !(skipMedia && check.needsMedia),
  );

  // In dev, a JDK and Maven are only needed to *build* the jars — the app
  // provisions its own Java to run them — so with both jars current they are
  // not worth a line on every start.
  if (mode === 'dev') {
    const jarsCurrent = checks.filter((check) => check.id === 'sidecar' || check.id === 'runtime').every((check) => check.inspect().ok);
    if (jarsCurrent) checks = checks.filter((check) => check.id !== 'java' && check.id !== 'maven');
  }

  const state = new Map();
  const problems = [];
  const warnings = [];

  for (const check of checks) {
    let result = check.inspect();
    let fixed = false;

    if (!result.ok && fixing && check.fix) {
      const unmet = (check.fix.requires ?? []).filter((id) => !state.get(id)?.ok);
      let allowed = check.fix.kind === 'safe';
      if (check.fix.kind === 'confirm' && unmet.length === 0) {
        if (assumeYes) allowed = true;
        else if (interactive) {
          log(`${yellow('!')} ${check.label}: ${result.detail}`);
          allowed = await ask(`    Fix it now — ${check.fix.describe()}?`);
        }
      }
      if (allowed && unmet.length === 0) {
        log(`${yellow('…')} ${check.label}: ${result.detail} — running ${check.fix.describe()}`);
        try {
          await check.fix.run(log);
        } catch (error) {
          log(red(`  ${error instanceof Error ? error.message : String(error)}`));
        }
        // Re-inspected rather than assumed: a fix that exited 0 and changed
        // nothing is the failure this whole script exists to name.
        result = check.inspect();
        fixed = result.ok;
      }
    }

    state.set(check.id, result);
    if (result.ok) {
      // A routine pass is the one line a quiet run leaves out; a fix is not.
      log(`${green('✓')} ${check.label} ${dim(`— ${result.detail}`)}${fixed ? green(' (fixed)') : ''}`, { routine: !fixed });
      continue;
    }

    const isBlocking = blocking(check);
    const glyph = isBlocking ? red('✗') : check.advisory ? dim('·') : yellow('!');
    log(`${glyph} ${check.label} — ${result.detail}`, { routine: Boolean(check.advisory) });
    if (!check.advisory) {
      const fixLine =
        check.fix && check.fix.kind === 'confirm'
          ? `Fix: cd desktop && bun run setup   (${check.fix.describe()})`
          : null;
      if (fixLine) log(`    ${fixLine}`);
      log(`    ${fixLine ? 'Or: ' : 'Fix: '}${check.hint}`);
      (isBlocking ? problems : warnings).push(`${check.label}: ${result.detail}`);
    }
  }

  // Report or prune redundant local toolchain copies when system tools already pass (PRD-57).
  const duplicateDirs = [
    ...(ctx.jdk?.duplicates ?? []),
    ...(ctx.maven?.duplicates ?? []),
  ];
  if (duplicateDirs.length > 0) {
    if (pruneDuplicates) {
      for (const dir of duplicateDirs) {
        try {
          fs.rmSync(dir, { recursive: true, force: true });
          log(green(`✓ Removed unused local duplicate ${path.relative(ROOT, dir)} (system installation is active)`));
        } catch (err) {
          log(yellow(`! Could not remove ${path.relative(ROOT, dir)}: ${err instanceof Error ? err.message : String(err)}`));
        }
      }
    } else if (mode === 'check' || mode === 'setup') {
      const names = duplicateDirs.map((d) => path.relative(ROOT, d)).join(', ');
      log(dim(`note: unused local toolchain copy detected (${names}) — system tool is active. Run with --prune-duplicates to remove.`));
    }
  }

  if (mode === 'dev' && warnings.length > 0) {
    log(yellow('The app will start, but extensions will not run until the items marked ! are fixed:'));
    log(`    ${bold('cd desktop && bun run setup')}`);
  }

  return {
    ok: problems.length === 0,
    javaHome: ctx.jdk?.javaHome ?? null,
    mvn: ctx.maven?.mvn ?? null,
    problems,
  };
}

// ── command line ─────────────────────────────────────────────────────────────

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`Check (and with --fix, prepare) the environment CS3 is developed and built in.
System-native Java 21+, Maven, and media utilities are always preferred when they meet criteria.

  (no flag)            report what is missing; change nothing
  --fix                install dependencies, build the sidecar, and offer to download missing JDK/Maven
  --dev                what \`bun run dev\` needs; JVM gaps warn instead of failing
  --build              what \`bun run build\` needs
  --dist               what packaging needs
  --yes                download a missing JDK/Maven without asking (for scripts and CI)
  --skip-jvm           ignore Java, Maven and the sidecar
  --prune-duplicates   remove unused local JDK/Maven copies in tools/toolchain/ when system copies are active
`);
    process.exit(0);
  }
  const mode = argv.includes('--fix')
    ? 'setup'
    : argv.includes('--dev')
      ? 'dev'
      : argv.includes('--build')
        ? 'build'
        : argv.includes('--dist')
          ? 'dist'
          : 'check';
  // Under predev/prebuild a clean report is noise: passing lines are dropped,
  // and the heading appears with the first line that is not one.
  const quiet = mode === 'dev' || mode === 'build';
  let headed = !quiet;
  if (!quiet) console.log(bold(`\nCS3 environment — ${mode}`));
  const report = await runDoctor({
    mode,
    assumeYes: argv.includes('--yes') || process.env.CS3_AUTO_INSTALL === '1',
    skipJvm: argv.includes('--skip-jvm'),
    pruneDuplicates: argv.includes('--prune-duplicates'),
    log: (line, meta) => {
      if (quiet && meta?.routine) return;
      if (!headed) {
        console.log(bold(`\nCS3 environment — ${mode}`));
        headed = true;
      }
      console.log(`    ${line}`);
    },
  });
  if (!report.ok) {
    console.error(red(`\nNot ready: ${report.problems.length} problem${report.problems.length === 1 ? '' : 's'} above.`));
    if (mode !== 'setup') console.error(`Run ${bold('cd desktop && bun run setup')} to fix what can be fixed automatically.`);
    process.exit(1);
  }
  if (!quiet) console.log(green('\nReady.'));
}
