#!/usr/bin/env node
/**
 * One command that turns a checkout into distributable packages for this
 * operating system: Windows (installer, portable exe; optional zip), macOS (dmg, zip)
 * or Linux (AppImage, deb, tar.gz). Each OS builds its own packages — the JRE
 * is jlinked and the media tools staged for the machine running the build —
 * which is what the release workflow (`.github/workflows/release.yml`) does on
 * one runner per OS and architecture.
 *
 * The pieces have existed for a while and had to be run by hand, in an order
 * that is not guessable and whose failure is silent in the worst way: skip the
 * sidecar build and you ship an app with no extension capability at all, and
 * nothing about the package says so. `build-runtime.mjs` deliberately does not
 * run Maven — it verifies what Maven produced — so something above it has to
 * own the sequence. This is that thing.
 *
 * Order is load-bearing (AGENTS.md §3): the sidecar build emits the android
 * shim the bridge compiles against, runtime-deps puts library-jvm in place,
 * and the bridge needs both.
 *
 *   node tools/package/build-installer.mjs
 *   node tools/package/build-installer.mjs --fast        # reuse existing jars
 *   node tools/package/build-installer.mjs --target nsis
 *   node tools/package/build-installer.mjs --version 1.2.3     # name artifacts for a release
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runDoctor } from './doctor.mjs';
import { bundledTools } from './package-layout.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const app = path.join(root, 'desktop');
const toolchain = path.join(root, 'tools', 'toolchain');
const isWindows = process.platform === 'win32';

const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
function flagValue(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
}

if (has('--help') || has('-h')) {
  console.log(`Build distributable packages for this operating system.

  --clean               rebuild every stage, even one nothing has invalidated
  --fast                trust whatever is already staged, without checking it
  --quick               store the payload instead of compressing it (test builds)
  --target <list>       Windows: nsis|portable|zip|both (default: nsis,portable)
                        macOS: dmg|zip (default: both); Linux: AppImage|deb|tar.gz (default: all)
  --zip                 on Windows, also build the optional portable .zip archive
  --arch x64|arm64      default: this machine's
  --version x.y.z       the version artifacts are named for (default: package.json)
  --skip-jvm            do not build the sidecar (the package will run no extensions)
  --skip-media          do not bundle ffmpeg/mpv (they are then fetched on first use)
  --slim                system-native package: ships sidecar JARs, omits bundled JRE & media binaries
  --allow-missing-media stage whatever media binaries are present instead of failing
  --skip-typecheck      skip \`tsc -b\`
  --yes                 download a missing JDK or Maven into tools/toolchain without asking
`);
  process.exit(0);
}

const FAST = has('--fast');
const CLEAN = has('--clean');
const QUICK = has('--quick');
const SLIM = has('--slim');
const SKIP_JVM = has('--skip-jvm');
const SKIP_MEDIA = has('--skip-media') || SLIM;
const SKIP_TYPECHECK = has('--skip-typecheck');
const ALLOW_MISSING_MEDIA = has('--allow-missing-media');
/**
 * The packages each OS gets by default. Windows: the installer people expect
 * and the portable exe (a portable zip is optional via `--zip` or `--target zip`).
 * macOS: a dmg and a zip. Linux: an AppImage that runs anywhere, a deb, and a
 * plain tarball.
 */
const OS = process.platform === 'darwin' ? 'mac' : process.platform === 'linux' ? 'linux' : 'win';
const DEFAULT_TARGETS = { win: ['nsis', 'portable'], mac: ['dmg', 'zip'], linux: ['AppImage', 'deb', 'tar.gz'] };
const INCLUDE_ZIP = has('--zip');
const TARGETS = flagValue('--target', 'both');
const ARCH = flagValue('--arch', process.arch);
const VERSION = flagValue('--version', null);

/*
 * One machine, one architecture. jlink links a JRE for the JDK running it and
 * the media runtime is verified by running it, so an arm64 package built on an
 * x64 machine would ship an x64 JRE and ffmpeg — complete-looking, and dead on
 * arrival. The release workflow has a runner per architecture for this reason.
 */
if (ARCH !== process.arch && !(SKIP_JVM && SKIP_MEDIA)) {
  console.error(
    `\nBuild failed: this machine is ${process.arch}; an ${ARCH} package needs an ${ARCH} machine ` +
      '(the JRE and the media tools are built for the machine that packages them).\n' +
      'Pass --skip-jvm --skip-media to package the app shell alone.'
  );
  process.exit(1);
}

let step = 0;
const started = Date.now();

/**
 * How long each stage took, printed at the end.
 *
 * "The build takes too long" is not actionable and "the media runtime took
 * 4m20s of a 6m build" is. It also makes a reused stage visibly free, which is
 * the evidence that the incremental checks are doing anything at all.
 */
const timings = [];
let stepStartedAt = Date.now();

function closeStep() {
  if (timings.length > 0) timings[timings.length - 1].ms = Date.now() - stepStartedAt;
}

function heading(text) {
  closeStep();
  step += 1;
  stepStartedAt = Date.now();
  timings.push({ label: text, ms: 0 });
  console.log(`\n\x1b[1m[${step}] ${text}\x1b[0m`);
}
function info(text) {
  console.log(`    ${text}`);
}
function die(message, hint) {
  console.error(`\n\x1b[31mBuild failed:\x1b[0m ${message}`);
  if (hint) console.error(`\n${hint}`);
  process.exit(1);
}

// Resolved by `runDoctor` in System-First order (PRD-57): system JAVA_HOME /
// MAVEN_HOME / PATH first, falling back to tools/toolchain/ only if missing.
let MVN = isWindows ? 'mvn.cmd' : 'mvn';
let JAVA_HOME_DIR = process.env.JAVA_HOME;

/**
 * `shell: true` is needed for a .cmd/.bat shim and is actively harmful for
 * anything else: cmd.exe splits an unquoted path on its spaces, so a plain
 * `C:\Program Files\nodejs\node.exe` runs as `C:\Program`. Ask for a shell only
 * where one is required, and quote the command when we do.
 */
function needsShell(command) {
  return isWindows && !/\.exe$/i.test(command);
}

function exec(command, args, options = {}) {
  const shell = needsShell(command);
  return spawnSync(shell && /[\s]/.test(command) ? `"${command}"` : command, args, {
    cwd: options.cwd ?? root,
    stdio: options.stdio ?? 'inherit',
    encoding: options.encoding,
    shell,
    env: { ...process.env, ...(JAVA_HOME_DIR ? { JAVA_HOME: JAVA_HOME_DIR } : {}) },
  });
}

function run(command, args, options = {}) {
  const shown = `${path.basename(command)} ${args.join(' ')}`;
  info(`$ ${shown}`);
  const result = exec(command, args, options);
  if (result.error) die(`could not run ${shown}: ${result.error.message}`, options.hint);
  if (result.status !== 0) die(`${shown} exited with ${result.status}`, options.hint);
}

function node(script, args = [], options = {}) {
  run(process.execPath, [script, ...args], options);
}

/**
 * Resolve a local dev-dependency executable. bun and npm write different shims
 * for the same package - bun emits `tsc.exe`, npm emits `tsc.cmd` - so probing
 * one spelling reports a perfectly installed toolchain as missing, which is
 * exactly what a "run bun install" message sends the reader to do twice.
 */
function bin(name) {
  const dir = path.join(app, 'node_modules', '.bin');
  for (const ext of isWindows ? ['.exe', '.cmd', '.bat', ''] : ['']) {
    const candidate = path.join(dir, name + ext);
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function requireBin(name) {
  const resolved = bin(name);
  if (!resolved) {
    die(`${name} is not installed in desktop/node_modules.`, 'Run: cd desktop && bun install');
  }
  return resolved;
}

/**
 * The newest modification time under a path, or 0 for one that does not exist.
 *
 * Directories are walked, because a module's inputs are its whole source tree
 * and a jar that predates one edited file is stale however new the rest is.
 * `node_modules`, `target` and `dist` are skipped: they are outputs, and a tree
 * that includes its own output is newer than itself after every build.
 */
const IGNORED_DIRS = new Set(['node_modules', 'target', 'dist', '.git', 'release']);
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
    if (child.isDirectory() && IGNORED_DIRS.has(child.name)) continue;
    newest = Math.max(newest, newestMtime(path.join(entry, child.name)));
  }
  return newest;
}

/**
 * Whether a stage can be skipped, decided from the files rather than a flag.
 *
 * Reuse used to be `--fast` and nothing else, so the ordinary `dist:portable`
 * rebuilt the sidecar, re-resolved the provider classpath, recompiled the
 * bridge, relinked a JRE and **re-downloaded ~140 MB of ffmpeg and mpv** on
 * every run, however little had changed. A packaging script that repeats work
 * nobody invalidated is one people stop running.
 *
 * So the default is now incremental and the test is ordinary: every output
 * exists, and every one of them is newer than every input. `--clean` forces the
 * work; `--fast` skips the comparison and trusts whatever is on disk, which is
 * the right answer when the inputs are known-good and the clock is not (a fresh
 * clone checks out with today's timestamps).
 */
function upToDate(label, outputs, inputs = [], stamp = null) {
  const targets = [outputs].flat();
  if (CLEAN) return false;
  if (!targets.every((target) => fs.existsSync(target))) return false;
  if (stamp && !fs.existsSync(stamp)) return false;
  if (FAST) {
    info(`reusing ${label} (--fast)`);
    return true;
  }

  /*
   * With a stamp, that file *is* when the stage finished — which is the only
   * honest reading once a stage copies nothing it does not have to. Without
   * one, the oldest output is the conservative answer.
   */
  const built = stamp
    ? newestMtime(stamp)
    : Math.min(...targets.map((target) => newestMtime(target)));
  const changed = [inputs].flat().filter((input) => newestMtime(input) > built);
  if (changed.length > 0) {
    info(`rebuilding ${label} — ${path.relative(root, changed[0])} is newer`);
    return false;
  }
  info(`reusing ${label} (up to date)`);
  return true;
}

// ── 1. Preflight ─────────────────────────────────────────────────────────────
/*
 * The same checks `bun run setup` runs (doctor.mjs), so a build stops here
 * naming what is missing and the command that fixes it, instead of failing ten
 * minutes in with a Maven or electron-builder error that names neither. It
 * installs missing node_modules on its own and asks before downloading a JDK or
 * Maven into tools/toolchain (`--yes` answers for it).
 */
heading('Preflight — build environment');
const environment = await runDoctor({
  mode: 'dist',
  assumeYes: has('--yes') || process.env.CS3_AUTO_INSTALL === '1',
  skipJvm: SKIP_JVM,
  skipMedia: SKIP_MEDIA,
  slim: SLIM,
  log: info,
});
if (!environment.ok) {
  die(
    `the build environment is not ready — ${environment.problems.join('; ')}.`,
    'Each item above names its fix. `cd desktop && bun run setup` fixes what can be\n' +
      'fixed automatically; rerun with --yes to let this build download a JDK or Maven itself.\n' +
      'To package without extension support (no Java or Maven needed), pass --skip-jvm.',
  );
}
MVN = environment.mvn ?? MVN;
JAVA_HOME_DIR = environment.javaHome ?? JAVA_HOME_DIR;
if (!SKIP_JVM) info(`maven ${path.relative(root, MVN) || MVN}; JAVA_HOME ${JAVA_HOME_DIR ?? '(PATH)'}`);
for (const tool of ['electron-builder', 'vite', 'tsc']) requireBin(tool);

// ── The JVM side ─────────────────────────────────────────────────────────────
if (SKIP_JVM) {
  heading('Sidecar — skipped (--skip-jvm)');
  info('the package will have no extension capability');
} else {
  heading('Sidecar (android shim + cs3-sidecar.jar)');
  const sidecarJar = path.join(root, 'sidecar', 'target', 'cs3-sidecar.jar');
  const shimRuntimeJar = path.join(root, 'sidecar', 'runtime', 'cs3-sidecar-android-shim.jar');
  if (!upToDate('the sidecar jar', [sidecarJar, shimRuntimeJar], [
    path.join(root, 'sidecar', 'src'),
    path.join(root, 'sidecar', 'pom.xml'),
  ])) {
    run(MVN, ['-q', '-f', path.join(root, 'sidecar', 'pom.xml'), 'package', '-DskipTests']);
  }

  heading('Provider runtime classpath (library-jvm and its transitive runtime)');
  const runtimeDir = path.join(root, 'sidecar', 'runtime');
  const libraryJvm =
    (fs.existsSync(runtimeDir) ? fs.readdirSync(runtimeDir) : []).find((f) =>
      f.startsWith('library-jvm'),
    );
  /*
   * The classpath is resolved from `runtime-deps/pom.xml` and from nothing else
   * — upstream declares every third-party version, so the only thing that can
   * change what lands in `sidecar/runtime/` is that file. Re-resolving it on an
   * unchanged pom is a jitpack round trip for 56 jars that are already there,
   * and jitpack is the flakiest dependency in this whole chain.
   */
  if (
    libraryJvm &&
    upToDate('sidecar/runtime', path.join(runtimeDir, libraryJvm), [
      path.join(root, 'sidecar', 'runtime-deps', 'pom.xml'),
    ])
  ) {
    /* nothing to do */
  } else {
    run(MVN, ['-q', '-f', path.join(root, 'sidecar', 'runtime-deps', 'pom.xml'), 'package'], {
      hint:
        'This resolves library-jvm from jitpack.io, which some networks cannot reach — the\n' +
        'failure then appears as a 403 on a POM with nothing about the build at fault.\n' +
        'The jars are vendored in sidecar/runtime/, so --fast will use those instead.',
    });
  }

  heading('Provider bridge (cs3-provider-bridge.jar)');
  const bridgeJar = path.join(runtimeDir, 'cs3-provider-bridge.jar');
  if (
    !upToDate('the bridge jar', bridgeJar, [
      path.join(root, 'sidecar', 'bridge', 'src'),
      path.join(root, 'sidecar', 'bridge', 'pom.xml'),
      // The bridge compiles against the shim, so a rebuilt sidecar invalidates it.
      sidecarJar,
    ])
  ) {
    // The pom is the reference; build-bridge.mjs compiles the same jar against
    // sidecar/runtime/ for sessions that cannot reach jitpack. Falling back is
    // a workaround for the network, not for the build.
    const viaMaven = exec(MVN, ['-q', '-f', path.join(root, 'sidecar', 'bridge', 'pom.xml'), 'package']);
    if (viaMaven.status !== 0) {
      info('the maven build of the bridge failed; falling back to build-bridge.mjs');
      node(path.join(root, 'tools', 'package', 'build-bridge.mjs'));
    }
    if (!fs.existsSync(bridgeJar)) die('cs3-provider-bridge.jar was not produced.');
  }

  heading(SLIM ? 'Staging sidecar/dist (sidecar + classpath, no bundled JRE — --slim)' : 'Staging sidecar/dist (sidecar + classpath + jlinked JRE)');
  // build-runtime clears sidecar/dist before relinking. On Windows a java.exe
  // from a previous verification or dev session still running against sidecar/dist
  // holds jre/bin/java.dll locked; terminate it before unlinking.
  if (isWindows) {
    try {
      spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Get-Process -Name java -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "*sidecar\\dist\\*" } | Stop-Process -Force',
        ],
        { timeout: 5000 }
      );
    } catch {
      // Best-effort
    }
  }

  const staged = path.join(root, 'sidecar', 'dist');
  const stagedOutputs = [
    path.join(staged, 'cs3-sidecar.jar'),
    ...(SLIM ? [] : [path.join(staged, 'jre', 'bin', isWindows ? 'java.exe' : 'java')]),
    path.join(staged, 'runtime'),
  ];
  const jrePresenceMatches = SLIM
    ? !fs.existsSync(path.join(staged, 'jre'))
    : fs.existsSync(path.join(staged, 'jre', 'bin', isWindows ? 'java.exe' : 'java'));

  if (
    jrePresenceMatches &&
    upToDate(
      'sidecar/dist',
      stagedOutputs,
      [sidecarJar, runtimeDir, path.join(root, 'tools', 'package', 'build-runtime.mjs')],
      path.join(staged, '.staged'),
    )
  ) {
    /* nothing to do */
  } else {
    node(path.join(root, 'tools', 'package', 'build-runtime.mjs'), ['--verify', ...(SLIM ? ['--no-jre'] : [])], {
      hint:
        'An EPERM on jre/bin/java.dll means a java.exe from a previous verification is\n' +
        'still running. Close it, or rerun with --fast to reuse the staged copy.',
    });
  }
}

// ── Media runtime ────────────────────────────────────────────────────────────
if (SKIP_MEDIA) {
  heading(SLIM ? 'Media runtime — omitted (--slim; uses system ffmpeg/mpv)' : 'Media runtime — skipped (--skip-media)');
  const mediaDir = path.join(app, 'media-runtime');
  if (SLIM && fs.existsSync(mediaDir)) {
    fs.rmSync(mediaDir, { recursive: true, force: true });
  }
  fs.mkdirSync(mediaDir, { recursive: true });
  info(
    SLIM
      ? 'relying on system-installed ffmpeg, ffprobe and mpv (falls back to on-demand download if absent)'
      : 'ffmpeg and mpv will be fetched on first use, which is the worst configuration to ship'
  );
} else {
  heading('Staging media runtime (ffmpeg, ffprobe, mpv)');
  // build-media-runtime re-fetches unconditionally, and its mirrors are the
  // flakiest dependency in the whole chain - a gyan.dev timeout would otherwise
  // fail a release build whose binaries are already staged and correct. Under
  // --fast, having all three on disk is the answer.
  const mediaDir = path.join(app, 'media-runtime');
  /*
   * ~140 MB over three mirrors, the flakiest dependency here and the slowest
   * step in the build. It is also the one whose inputs almost never move: the
   * component table lives in `build-media-runtime.mjs`, so that file is the
   * input, and the staged binaries are the output. `--clean` re-fetches; the
   * script's own archive cache means even that rarely touches the network.
   */
  const stampFile = path.join(mediaDir, '.staged');
  const tools = bundledTools(process.platform, ARCH);
  const expectedMedia = [
    ...(tools.ffmpeg ? ['ffmpeg', 'ffprobe'] : []),
    ...(tools.mpv ? ['mpv'] : []),
  ].map((name) => path.join(mediaDir, isWindows ? `${name}.exe` : name));
  // A staging for another platform or architecture is never "up to date",
  // however new it is.
  const stagedFor = (() => {
    try {
      return JSON.parse(fs.readFileSync(stampFile, 'utf8')).platform;
    } catch {
      return null;
    }
  })();
  if (
    stagedFor === `${process.platform}-${ARCH}` &&
    upToDate(
      'desktop/media-runtime',
      expectedMedia,
      [path.join(root, 'tools', 'package', 'build-media-runtime.mjs')],
      stampFile,
    )
  ) {
    /* nothing to do */
  } else {
    node(
      path.join(root, 'tools', 'package', 'build-media-runtime.mjs'),
      [...(ALLOW_MISSING_MEDIA ? ['--allow-missing'] : ['--verify']), '--arch', ARCH],
      {
        hint:
          'The ffmpeg and mpv mirrors are frequently unreachable. If desktop/media-runtime\n' +
          'already holds ffmpeg, ffprobe and mpv, rerun with --fast to use them.',
      },
    );
  }
  // Ensure electron-builder's extraResources media directory always exists
  // (e.g. under --allow-missing).
  fs.mkdirSync(mediaDir, { recursive: true });
}

// ── App icons ────────────────────────────────────────────────────────────────
// Committed icons under desktop/build/ keep headless CI builds dependency-free;
// when desktop/build/icon.svg changes (or any generated icon is missing),
// rebuild them automatically before Vite and electron-builder run.
const iconSource = path.join(app, 'build', 'icon.svg');
const iconOutputs = [
  path.join(app, 'build', 'icon.ico'),
  path.join(app, 'build', 'icon.icns'),
  path.join(app, 'build', 'icon.png'),
  path.join(app, 'public', 'icon.png'),
  path.join(app, 'public', 'favicon.svg'),
  path.join(app, 'src', 'assets', 'app-icon.svg'),
];
if (fs.existsSync(iconSource)) {
  if (
    upToDate(
      'app icons',
      iconOutputs,
      [iconSource, path.join(root, 'tools', 'package', 'build-icons.mjs')],
    )
  ) {
    /* nothing to do */
  } else {
    heading('Generating app icons (desktop/build/icon.svg)');
    node(path.join(root, 'tools', 'package', 'build-icons.mjs'), ['--from-current']);
  }
}

// ── Typecheck ────────────────────────────────────────────────────────────────
// Plain `tsc` on the solution-style root config is a no-op; `tsc -b` is the
// only spelling that gives a real signal (AGENTS.md §3).
if (SKIP_TYPECHECK) {
  heading('Typecheck — skipped (--skip-typecheck)');
} else {
  heading('Typecheck (tsc -b)');
  run(requireBin('tsc'), ['-b'], { cwd: app });
}

// ── Renderer + main bundle ───────────────────────────────────────────────────
heading('Building renderer and main process (vite)');
run(requireBin('vite'), ['build'], { cwd: app });

// The vendored Inter subsets exist so a packaged desktop app does not phone a
// third party on every launch. A stray @import would reintroduce that
// invisibly, so the built CSS is checked rather than trusted.
const assets = path.join(app, 'dist', 'assets');
if (fs.existsSync(assets)) {
  const leaks = fs
    .readdirSync(assets)
    .filter((f) => f.endsWith('.css'))
    .filter((f) => /https:\/\/fonts\./.test(fs.readFileSync(path.join(assets, f), 'utf8')));
  if (leaks.length) {
    die(
      `the built CSS still fetches fonts from a third party: ${leaks.join(', ')}`,
      'Inter is vendored in src/assets/fonts. Remove the @import from src/index.css.',
    );
  }
  info('no third-party font requests in the built CSS');
}

// ── Package ──────────────────────────────────────────────────────────────────
const OS_LABEL = { win: 'Windows', mac: 'macOS', linux: 'Linux' }[OS];
const baseTargets =
  TARGETS === 'both'
    ? DEFAULT_TARGETS[OS]
    : TARGETS.split(',').map((target) => target.trim()).filter(Boolean);
const targets =
  OS === 'win' && INCLUDE_ZIP && !baseTargets.includes('zip')
    ? [...baseTargets, 'zip']
    : baseTargets;
heading(`Packaging for ${OS_LABEL} ${ARCH} (${targets.join(', ')})`);
// electron-builder extracts Electron into release/<os>-unpacked.tmp and renames
// it into place. A run interrupted between those two steps leaves the .tmp
// behind, and the next rename then fails with EPERM naming a path that looks
// like a permissions problem and is really our own debris.
const releaseDir = path.join(app, 'release');
if (fs.existsSync(releaseDir)) {
  for (const entry of fs.readdirSync(releaseDir)) {
    if (!entry.endsWith('.tmp')) continue;
    info(`removing stale ${entry}`);
    fs.rmSync(path.join(releaseDir, entry), { recursive: true, force: true });
  }
}
/**
 * `compression: maximum` is right for something people download and wrong for
 * something you are about to run once.
 *
 * Measured, portable, this tree: packaging is **304s of a 425s build** — every
 * other stage put together is under two minutes — and almost all of it is
 * squeezing a payload dominated by a jlinked JRE, ffmpeg and mpv. `--quick`
 * stores it instead. The artifact is larger and installs identically; what it
 * must never be is the thing shipped, so it is a flag rather than a default and
 * the report names it.
 */
if (QUICK) info('compression: store (--quick) — larger artifact, for testing rather than release');
if (VERSION) info(`version ${VERSION}`);

/**
 * Code signing, from the environment only (PRD §126.2): no certificate,
 * password or account detail is ever in the repository.
 *
 * - Windows, Microsoft Artifact Signing: AZURE_TENANT_ID, AZURE_CLIENT_ID and
 *   AZURE_CLIENT_SECRET authenticate; AZURE_SIGNING_ENDPOINT,
 *   AZURE_SIGNING_ACCOUNT, AZURE_CERT_PROFILE and AZURE_PUBLISHER_NAME name the
 *   account and become `win.azureSignOptions`.
 * - Windows/macOS, a certificate file: CSC_LINK + CSC_KEY_PASSWORD (or
 *   WIN_CSC_LINK), which electron-builder reads itself.
 * - macOS notarisation: APPLE_ID + APPLE_APP_SPECIFIC_PASSWORD + APPLE_TEAM_ID,
 *   or APPLE_API_KEY + APPLE_API_KEY_ID + APPLE_API_ISSUER, also read directly.
 *
 * The report says which applied, so an unsigned build is never mistaken for one.
 */
const env = process.env;
// GitHub Actions passes an unset secret as an empty string, not as absent.
// electron-builder treats `CSC_LINK=''` as a path (the working directory) and
// fails with "<dir> not a file" before it packages anything — measured on the
// first macos-arm64 run, which cancelled the other four builds. An empty value
// means "not configured", so it is removed for this process and its children.
for (const name of Object.keys(env)) {
  if (/^(CSC_|WIN_CSC_|APPLE_|AZURE_)/.test(name) && env[name] === '') delete env[name];
}
const azure = ['AZURE_SIGNING_ENDPOINT', 'AZURE_SIGNING_ACCOUNT', 'AZURE_CERT_PROFILE', 'AZURE_PUBLISHER_NAME'];
const azureSigning = OS === 'win' && azure.every((name) => env[name]);
const certSigning = Boolean(env.CSC_LINK || (OS === 'win' && env.WIN_CSC_LINK) || env.CSC_NAME);
const notarising = OS === 'mac' && Boolean(
  (env.APPLE_ID && env.APPLE_APP_SPECIFIC_PASSWORD && env.APPLE_TEAM_ID) ||
  (env.APPLE_API_KEY && env.APPLE_API_KEY_ID && env.APPLE_API_ISSUER)
);
const signingArgs = azureSigning
  ? [
      `-c.win.azureSignOptions.endpoint=${env.AZURE_SIGNING_ENDPOINT}`,
      `-c.win.azureSignOptions.codeSigningAccountName=${env.AZURE_SIGNING_ACCOUNT}`,
      `-c.win.azureSignOptions.certificateProfileName=${env.AZURE_CERT_PROFILE}`,
      `-c.win.azureSignOptions.publisherName=${env.AZURE_PUBLISHER_NAME}`,
    ]
  : [];
/**
 * Linux artifact names, with the architecture spelled the way every other
 * release file spells it.
 *
 * electron-builder's `${arch}` is per format on Linux: `x86_64` in an
 * AppImage name, `amd64` in a deb's (builder-util `getArtifactArchName`) —
 * so the x64 release read `CS3-1.2.3-linux-x86_64.AppImage` beside
 * `CS3-1.2.3-linux-amd64.deb` and `CS3-1.2.3-linux-x64.tar.gz`. The deb's
 * *control* architecture is still `amd64`, which is what dpkg reads; only the
 * file name is ours.
 */
const linuxNameArgs =
  OS === 'linux'
    ? ['linux', 'appImage', 'deb'].map((key) => `-c.${key}.artifactName=CS3-\${version}-linux-${ARCH}.\${ext}`)
    : [];

info(
  azureSigning
    ? `signing: Microsoft Artifact Signing (${env.AZURE_PUBLISHER_NAME})`
    : certSigning
      ? `signing: certificate${notarising ? ' + notarisation' : ''}`
      : 'signing: none — an unsigned build (released with first-launch steps unless REQUIRE_SIGNING is set)'
);
const buildNativeDmg = OS === 'mac' && targets.includes('dmg');
const ebTargets = buildNativeDmg
  ? (targets.filter((t) => t !== 'dmg').length > 0 ? targets.filter((t) => t !== 'dmg') : ['dir'])
  : targets;

const builderBin = requireBin('electron-builder');
const builderArgs = [
  `--${OS}`,
  ...ebTargets,
  `--${ARCH}`,
  '--publish',
  'never',
  ...(QUICK ? ['-c.compression=store'] : []),
  ...signingArgs,
  ...linuxNameArgs,
  // The release names every artifact after the tag, not after whatever
  // package.json says on the commit it was cut from.
  ...(VERSION ? [`-c.extraMetadata.version=${VERSION}`] : []),
];

run(builderBin, builderArgs, { cwd: app });

if (buildNativeDmg) {
  // Build the macOS DMG directly with Apple's `hdiutil create -srcfolder`
  // instead of electron-builder's bundled `dmgbuild`. `dmgbuild` mounts a
  // temporary read-write volume at /Volumes/ and detaches it after copying,
  // which repeatedly fails on macos-15-intel with `hdiutil: couldn't eject
  // "diskN" - Resource busy` while macOS background daemons (XProtect /
  // fseventsd / Spotlight) scan the freshly copied JRE and app binaries.
  // `hdiutil create -srcfolder` writes the compressed DMG in one pass without
  // mounting any volume, so detach contention cannot happen.
  const desktopPkg = JSON.parse(fs.readFileSync(path.join(app, 'package.json'), 'utf8'));
  const productName = desktopPkg.productName || 'CloudStream 3 Desktop';
  const effectiveVersion = VERSION || desktopPkg.version;
  const appDir = [`mac-${ARCH}`, 'mac']
    .map((d) => path.join(releaseDir, d))
    .find((d) => fs.existsSync(path.join(d, `${productName}.app`)));
  if (!appDir) {
    die(`could not find packaged ${productName}.app in ${releaseDir} for DMG creation`);
  }
  const appBundle = path.join(appDir, `${productName}.app`);
  const dmgName = `CS3-${effectiveVersion}-macos-${ARCH}.dmg`;
  const dmgPath = path.join(releaseDir, dmgName);
  const stageDir = path.join(releaseDir, `.dmg-stage-${ARCH}`);
  fs.rmSync(stageDir, { recursive: true, force: true });
  fs.mkdirSync(stageDir, { recursive: true });
  try {
    info(`building ${dmgName} via hdiutil create -srcfolder (mount-free)`);
    run('ditto', [appBundle, path.join(stageDir, `${productName}.app`)]);
    fs.symlinkSync('/Applications', path.join(stageDir, 'Applications'));
    run('hdiutil', [
      'create',
      '-volname',
      `${productName} ${effectiveVersion}`,
      '-srcfolder',
      stageDir,
      '-ov',
      '-format',
      QUICK ? 'UDRO' : 'UDZO',
      dmgPath,
    ]);
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
}

// ── Report ───────────────────────────────────────────────────────────────────
closeStep();
console.log(`\n\x1b[1mWhere the time went\x1b[0m`);
for (const entry of timings) {
  const seconds = entry.ms / 1000;
  console.log(`    ${seconds < 1 ? '  ~0s' : `${seconds.toFixed(0).padStart(4)}s`}  ${entry.label}`);
}

const produced = fs.existsSync(releaseDir)
  ? fs
      .readdirSync(releaseDir)
      .filter((f) => /\.(exe|msi|zip|dmg|AppImage|deb|tar\.gz)$/.test(f))
      .map((f) => ({ name: f, mb: (fs.statSync(path.join(releaseDir, f)).size / 1024 / 1024).toFixed(1) }))
  : [];

console.log(`\n\x1b[32mDone\x1b[0m in ${Math.round((Date.now() - started) / 1000)}s — ${releaseDir}`);
for (const file of produced) console.log(`    ${file.name}  (${file.mb} MB)`);
if (!produced.length) console.log('    (no package found — check the electron-builder output above)');
if (SKIP_JVM) {
  console.log('\n\x1b[33mNote:\x1b[0m built with --skip-jvm — extensions will not work in this package.');
}
if (QUICK) {
  console.log('[33mNote:[0m built with --quick — the payload is stored, not compressed.');
}
if (SLIM) {
  console.log('\n\x1b[33mNote:\x1b[0m built with --slim — uses system Java 21+, ffmpeg and mpv (no bundled JRE or media binaries).');
} else if (SKIP_MEDIA) {
  console.log('\x1b[33mNote:\x1b[0m built with --skip-media — ffmpeg and mpv are not bundled.');
}
