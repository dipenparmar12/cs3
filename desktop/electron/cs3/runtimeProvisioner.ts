import { app } from 'electron';
import { SANDBOX_LAUNCHER } from './extensionSandbox.ts';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

import { FastChunkDownloader, type DownloadProgress as FastProgress } from '../fastDownloader';
import { describeError } from '../../src/utils/errors.ts';
import { REQUIRED_JAVA_VERSION, describeRuntimeGaps } from './runtimeAdvice.ts';
import { locateJavaHome, portableJavaSource } from '../platform/javaSources.ts';
import { windowsTar } from '../platform/binarySources.ts';
import {
  discoverSystemJavaCandidates,
  getSharedProbeCache,
  isPreferBundled,
  orderJavaCandidates,
  probeJavaBinaryAsync,
  probeJavaBinarySync,
  resolveJavaCandidate,
  type JavaResolution,
  type ToolOrigin,
} from '../platform/toolResolver.ts';

export interface SystemRuntimeStatus {
  ready: boolean;
  javaReady: boolean;
  sidecarReady: boolean;
  bridgeReady: boolean;
  javaPath?: string;
  javaVersion?: string;
  /** Where the resolved Java binary came from (`system`, `bundled`, `toolchain`, `app-managed`, `missing`). */
  javaOrigin?: ToolOrigin;
  /** Non-empty when a system Java was found on this machine but failed compatibility criteria. */
  skippedSystemJavaReason?: string;
  sidecarPath?: string;
  runtimeDir?: string;
  isAppManaged: boolean;
  reason?: string;
  /**
   * The app-managed copy no longer matches the build it was copied from.
   *
   * Reported separately from `ready` on purpose: a stale runtime is complete
   * and starts fine, it just runs last month's shim. Folding it into `ready`
   * would make a working install look broken; leaving it out entirely is what
   * produced the bug this field exists to catch.
   */
  stale: boolean;
  staleReason?: string;
  generation?: number;
}

/**
 * Bumped whenever the shim, the bridge or the translator changes in a way that
 * an already-provisioned copy would get wrong.
 *
 * Generation 2 covers the androidx UI closure, `android.net.Uri`, the `DataStore`
 * and `CloudflareKiller` bridge types, and the per-class fix to
 * `KotlinNameRepair` — every one of which shipped into `sidecar/runtime` while
 * installed apps kept serving the generation-1 copy out of `%APPDATA%`.
 *
 * Generation 3 is the provider bridge learning to report what it had been
 * discarding: DRM parameters, playlist parts, audio-track headers, the link's
 * own type, and live streams' `dataUrl`. An old copy of the bridge still loads
 * and still scrapes, so nothing looks broken — it simply never emits any of
 * those fields, and the desktop half added for them sits inert. That is exactly
 * the failure this counter exists to prevent: a working install quietly missing
 * a capability the build believes it shipped.
 *
 * Generation 4 adds the `:app` lifecycle and activity shims (`CommonActivity`,
 * `MainActivity`, `CloudStreamApp`, `AcraApplication`) so plugins that read
 * preferences through `CommonActivity.activity` (e.g. `StreamingCommunity`) load
 * without NoClassDefFoundError.
 *
 * Generation 5 adds `NewPipeBootstrap` to the bridge. NewPipeExtractor holds one
 * global `Downloader` that must be installed before anything touches it, nothing
 * was installing one, and every YouTube link a provider returned therefore died
 * with `NullPointerException: downloader is null`. The bump is what carries the
 * fix into an installed app: the copy under `%APPDATA%` is resolved ahead of
 * every build location, so without it the old bridge keeps being served and the
 * fix reaches nobody who already has the app.
 *
 * Generation 6 is the WebView bridge (PRD-36 step 7). Both halves change: the
 * sidecar gains a reverse-call frame, and the bridge gains a `WebViewResolver`
 * that shadows `library-jvm`'s `TODO("Not yet implemented")` stub. This one has
 * a failure mode the earlier bumps did not — the two halves must agree, and a
 * provisioned copy that pairs a new sidecar with an old bridge has a channel
 * with nothing on the far end of it. There is a handshake for exactly that
 * (`hostCapabilities`, and the sidecar says so once on stderr), but the bump is
 * what makes it not happen.
 *
 * Generation 7 is `ProviderNotLoadedException` and the `PROVIDER_NOT_LOADED`
 * error kind. The host now explains a missing provider itself — which extension
 * owned the name, and whether it is disabled, uninstalled or failing to load —
 * and it recognises the case by that kind rather than by the sentence. An
 * already-provisioned sidecar never sends it, so without the bump the host's
 * new branch is unreachable and the viewer keeps being shown the runtime's own
 * `IllegalArgumentException` with a hundred provider names appended.
 *
 * Generation 8 is the `CloudStreamApp`/`AcraApplication` key-value companions
 * and the context that backs them. Both halves changed and both must ship
 * together: the bridge gained `setKey(String, Object)` — upstream's erased
 * `fun <T> setKey`, whose absence stopped CSX's CineStream at `load()` with
 * `NoSuchMethodError` — and the sidecar now points those companions at the
 * plugin's own scoped context, which nothing did before, so the methods would
 * otherwise have linked and then silently written nothing. A provisioned copy
 * pairing one with the other is worse than either alone.
 *
 * The same pass gave each plugin its own scoped storage: `newShimContext` had
 * hard-coded the literal `"plugin"` as the id, so every extension in the process
 * shared one preferences file. That was invisible while the key-value helpers
 * were stubs and becomes a collision the moment they write.
 *
 * Generation 9 is the cross-platform jar lane (PRD-41 M0). `PluginArchive`
 * classifies an archive by its contents and, for a jar, skips `DexTranslator`
 * entirely and recovers the entry class from the `@CloudstreamPlugin`
 * annotation — because the published jar carries no `manifest.json`, which is
 * the one thing Android's load sequence assumes is always there. An
 * already-provisioned sidecar has none of that: handed a jar it would call
 * dex2jar, be told there is no `classes.dex`, and report a translation failure
 * for an archive that never needed translating. The host now *prefers* that
 * artifact wherever a repository publishes one — 47 of 79 in the phisher
 * repository, 5 of 5 in `recloudstream/extensions` `[measured]` — so without
 * the bump an upgraded install would start downloading jars into a runtime that
 * cannot read them.
 *
 * Generation 10 is the fifth round of shim work plus the provider-catalogue
 * RPC, and both halves have to move together. The shim gained
 * `android.widget.CheckBox` (and the `TextView`/`Button`/`CompoundButton`
 * ancestry it needs), `android.content.Intent`, `android.app.AlertDialog` and
 * `android.graphics.drawable.Drawable`; the bridge gained
 * `ui.settings.Globals` and the `mainPage`/`mainPageSections` entry points.
 * Measured against `NivinCNC/CNCVerse-Cloud-Stream-Extension` with
 * `--plugins 20`: 18 load failures across 5 classes before, 1 after, and
 * 0 → 29 providers registered. `Context.startActivity` also stopped taking
 * `Object` — it now takes the `Intent` it always should have, which is a
 * *different method* to the JVM and therefore only callable from generation 10
 * on. A provisioned copy pairing the old shim with the new host would answer
 * `providerMainPage` with "Unknown method" on every browse.
 *
 * Generation 11 is the sixth round, and every part of it came out of *counting*
 * a real session log rather than from a report. 6,180 records over 36 hours,
 * 437 of them problems, and the whole class problem was one type:
 * **36 `NoClassDefFoundError`, all of them
 * `com.google.android.material.bottomsheet.BottomSheetDialogFragment`**, with
 * no tail behind it. It had been noted as outstanding at one occurrence and
 * left under the count-first rule; the count moved, so it is shimmed.
 *
 * That class is the first thing this shim has carried under `com/google/**`,
 * which needed both jar exclusions changed at once: the sidecar jar had to
 * start excluding that root, and the shim jar had to stop excluding `com/**` —
 * it would otherwise have been packaged into neither, existing in the source
 * tree and shipping nowhere.
 *
 * Also `android.util.DisplayMetrics`, with `Resources.getDisplayMetrics()` to
 * return one — reported as a `NoSuchMethodError`, the sixth descriptor
 * near-miss on record here. And the `status` RPC now reports the method names
 * the jar answers, so a sidecar older than its host is named at the handshake
 * instead of surfacing later as one unexplained failure per feature.
 *
 * Generation 12 closes the *rest* of that near-miss family, and this time by
 * enumeration rather than one report at a time. Four more shim methods were
 * declaring `Object` where Android names a type — `Context.getAssets`,
 * `Context.getContentResolver`, `Window.setBackgroundDrawable` and
 * `Fragment.getResources` — which makes each of them a different method to the
 * JVM than the one an extension calls, so the call site failed with
 * `NoSuchMethodError` and the shim's own message was unreachable. Two of the
 * four could already have named an existing shim type; `Fragment.getResources`
 * is literally the method `Context.getResources` was fixed for, missed on a
 * second class.
 *
 * `android.content.res.AssetManager` and `android.content.ContentResolver` are
 * new, and exist to *be named*: they concede the type and refuse every
 * operation, exactly as `PackageManager` does. A provisioned copy has neither
 * class and the old descriptors, so an upgraded host asking for either gets the
 * failure this generation removes.
 *
 * `ShimSignatureTest` now enumerates the rule the seven near-misses broke, so
 * the eighth fails a test instead of a user's extension.
 *
 * Generation 13 serializes concurrent DEX translations in `DexTranslator` with
 * `TRANSLATION_LOCK`, catches OOM with explicit GC + backoff retry, performs
 * post-translation GC when heap exceeds 70%, and scales the JVM max heap up to
 * 4GB dynamically. This prevents JVM heap exhaustion and OOM crashes during
 * bulk extension updates.
 *
 * Generation 14 is `android.widget.Toast`, counted at 11 `NoClassDefFoundError`
 * in one user's sessions. The class does nothing on a desktop and costs a whole
 * extension load anyway, for round 3's reason: `Class.getMethod` resolves every
 * public method's parameter and return types, so declaring a method that merely
 * mentions `Toast` fails while the provider is being described — after it has
 * registered — and the load is abandoned naming a class nobody called.
 *
 * It is the first widget shim here that does not throw on use, and the
 * asymmetry is deliberate: a dialog is load-bearing and pretending it appeared
 * would let a provider act on a choice nobody made, whereas Android's own
 * `Toast.show()` returns immediately and tells its caller nothing, so refusing
 * it would turn a call with no consequences into an aborted scrape. The text
 * Generation 15 is provider trailers serialization in `ProviderBridge.kt`.
 * `LoadResponse.trailers` (`TrailerData`) is now encoded into `detail.trailers`
 * so CloudStream extensions can supply promo trailers directly to desktop.
 *
 * Generation 16 is the desktop clearance path and the last load failures that
 * were ours. `CloudflareKiller` now asks the host (`clearance.get`,
 * `clearance.invalidate`, `clearance.fetch`) rather than keeping cookies per
 * instance — a provisioned copy would call `webview.resolve` per provider and
 * re-solve after every restart. The bridge ships `Dispatchers.Main` (StreamPlay
 * died on it in `load()`), and the shim gains `android.webkit.*`, the layouts,
 * `EditText`/`Editable`, `GradientDrawable`, `RippleDrawable` and
 * `ColorStateList`: measured 463 of 468 installed archives loading, from 457.
 *
 * Generation 17: `Activity.isFinishing()`/`isDestroyed()` answer `true` instead
 * of refusing. A donation prompt bundled in several extensions asks before
 * showing a dialog, and the refusal failed search for AnimePahe, AniDB, Comix,
 * CimaLight, Zinkmovies, CinemaCity, XDMovies and TwoDHive (logs 2026-10-14). A
 * provisioned copy still carries the throwing shim.
 *
 * Generation 18 is the extension sandbox (`extensionSandbox.ts`). The copy
 * must carry `cs3-sandbox.exe` beside the jar, and a translator that writes
 * through a folder: the old one translated nothing inside the AppContainer
 * (`ReadOnlyFileSystemException`, measured 2026-12-09).
 *
 * Generation 19 carries a launcher that turns off the AppContainer's strict
 * handle checks (a cancelled OkHttp connect killed the runtime, exit code 1)
 * and a bridge whose `Plugin` has Compose's `$stable` field. The provider
 * registry's cached load failures are keyed on the generation, so the 25
 * extensions that failed on `$stable` are tried again. It also carries a
 * translator that writes Java 6 class files for DEX 037+ archives (five never
 * loaded on desktop: `VerifyError`), the shim types the allforu announcement
 * popup names, `PackageManager.hasSystemFeature` (StreamPlay), and the bridge's
 * `DataStore.mapper` and `MainActivity` events (Ultima).
 *
 * Generation 20: a translator that writes jars from memory (two classes one
 * case apart were one file on Windows: Gayxx), and shim types seven more
 * extensions failed on at load (`ContextWrapper`, `ComponentName`,
 * `MediaCodecList`, `ServiceWorkerController`, `RadioGroup`, the `android.net`
 * connectivity types) or at search (`Settings.Secure`). A copy provisioned as
 * 19 during development still carries the older shim.
 *
 * Generation 21: the bridge's `DataStoreHelper` (accounts, resume-watching
 * records) and `Context.getApplicationInfo()`, the last two things Ultima's
 * `builds` copy failed on at load (its cached load failure is retried), and
 * `OpenSubtitlesApi.headers`, which 3isk's search sends to its own site.
 */
const RUNTIME_GENERATION = 21;

/** Records which build the app-managed copy was taken from. */
interface RuntimeStamp {
  generation: number;
  runtimeFingerprint: string;
  sidecarFingerprint: string;
  installedAt: string;
  sourceRuntimeDir?: string;
  sourceSidecarDir?: string;
}

const STAMP_FILE = 'runtime-stamp.json';

export interface RuntimeProgress {
  step: 'idle' | 'checking' | 'downloading' | 'extracting' | 'verifying' | 'completed' | 'error';
  progress: number; // 0 to 100
  message: string;
  error?: string;
}


export class RuntimeProvisioner {
  /**
   * The generation this build ships.
   *
   * Exposed because it is not only the provisioner's business: anything that
   * caches a *result produced by* the runtime has to key on it, or the cache
   * outlives the thing that produced it. `ProviderRegistryCache` is the first
   * such caller — what a plugin registers depends on what the shim and bridge
   * make available to it, so a row recorded under generation 6 is not an answer
   * about generation 7.
   */
  public readonly generation = RUNTIME_GENERATION;

  private baseDir: string;
  private listeners: Set<(progress: RuntimeProgress) => void> = new Set();
  private inFlightProvision: Promise<boolean> | null = null;
  private inFlightRepair: Promise<boolean> | null = null;
  private readonly fingerprintCache = new Map<string, { hash: string; checkedAt: number }>();
  private cachedStatus: { status: SystemRuntimeStatus; timestamp: number } | null = null;
  private lastProgress: RuntimeProgress = {
    step: 'idle',
    progress: 0,
    message: 'Runtime is idle',
  };

  constructor(customBaseDir?: string) {
    this.baseDir =
      customBaseDir ??
      (app ? path.join(app.getPath('userData'), 'cs3-runtime') : path.join(process.cwd(), 'cs3-runtime'));
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  public setProgressCallback(cb: (progress: RuntimeProgress) => void): void {
    this.listeners.clear();
    this.listeners.add(cb);
  }

  public addProgressListener(cb: (progress: RuntimeProgress) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  public notifyProgress(p: RuntimeProgress): void {
    this.lastProgress = p;
    for (const listener of this.listeners) {
      try {
        listener(p);
      } catch (err) {
        console.warn('[RuntimeProvisioner] Error notifying progress listener:', err);
      }
    }
  }

  public getLastProgress(): RuntimeProgress {
    return this.lastProgress;
  }

  public get appDataRuntimeDir(): string {
    return this.baseDir;
  }

  public invalidateCache(): void {
    this.cachedStatus = null;
    this.fingerprintCache.clear();
  }

  /**
   * Evaluates whether all required runtime components exist and are ready for execution.
   */
  public getStatus(forceFresh = false): SystemRuntimeStatus {
    if (!forceFresh && this.cachedStatus && Date.now() - this.cachedStatus.timestamp < 2500) {
      return this.cachedStatus.status;
    }

    const javaRes = this.findJavaResolution();
    const sidecarInfo = this.findSidecarJar();
    const bridgeInfo = this.findRuntimeDir();

    const javaReady = Boolean(javaRes.exePath && javaRes.version && javaRes.version >= REQUIRED_JAVA_VERSION);
    const sidecarReady = Boolean(sidecarInfo && fs.existsSync(sidecarInfo.jarPath));
    const bridgeReady = Boolean(bridgeInfo && bridgeInfo.hasBridge);

    const ready = javaReady && sidecarReady && bridgeReady;

    const reason = ready
      ? undefined
      : describeRuntimeGaps({ javaReady, sidecarReady, bridgeReady, packaged: Boolean(app?.isPackaged) });

    const stamp = this.readStamp();
    const staleReason = this.describeStaleness(stamp);

    const status: SystemRuntimeStatus = {
      ready,
      javaReady,
      sidecarReady,
      bridgeReady,
      javaPath: javaRes.exePath ?? undefined,
      javaVersion: javaRes.version ? `Java ${javaRes.version}` : undefined,
      javaOrigin: javaRes.origin,
      skippedSystemJavaReason: javaRes.skippedSystemReason,
      sidecarPath: sidecarInfo?.jarPath,
      runtimeDir: bridgeInfo?.dir,
      isAppManaged: Boolean(
        sidecarInfo?.jarPath.startsWith(this.baseDir) ||
          javaRes.origin === 'app-managed'
      ),
      reason,
      stale: staleReason !== undefined,
      staleReason,
      generation: stamp?.generation,
    };

    this.cachedStatus = { status, timestamp: Date.now() };
    return status;
  }

  // --- staleness -----------------------------------------------------------

  /**
   * Why the app-managed copy should be replaced, or `undefined` when it is current.
   *
   * The app-managed copy under `%APPDATA%` is resolved *before* every build
   * location, which is what makes the packaged app self-contained. The cost is
   * that once it exists it shadows the build forever unless something notices
   * it has drifted — and nothing did. Installed apps kept serving a shim with
   * no `androidx/**` and a bridge with no `DataStore` long after both were
   * fixed, and every extension that touched one reported `NoClassDefFoundError`
   * naming a class that had been shipped weeks earlier. Comparing a recorded
   * fingerprint against the source build is the whole fix.
   */
  private describeStaleness(stamp: RuntimeStamp | null): string | undefined {
    const managedRuntime = path.join(this.baseDir, 'runtime');
    const managedSidecar = path.join(this.baseDir, 'sidecar');
    // Nothing has been copied yet, so there is nothing to be stale.
    if (!fs.existsSync(managedRuntime) && !fs.existsSync(managedSidecar)) return undefined;

    if (!stamp) {
      return 'The extension runtime was installed by an older build that did not record its version.';
    }
    if (stamp.generation !== RUNTIME_GENERATION) {
      return `The extension runtime is generation ${stamp.generation}; this build ships generation ${RUNTIME_GENERATION}.`;
    }

    const source = this.findSourceComponents();
    if (source.runtimeDir) {
      const current = this.fingerprintDir(source.runtimeDir);
      if (current && current !== stamp.runtimeFingerprint) {
        return 'A newer provider runtime (library-jvm, bridge and android shim) is available in this build.';
      }
    }
    if (source.sidecarDir) {
      const current = this.fingerprintDir(source.sidecarDir);
      if (current && current !== stamp.sidecarFingerprint) {
        return 'A newer extension sidecar is available in this build.';
      }
    }
    return undefined;
  }

  /**
   * Content identity of a jar directory: name, size and mtime of every jar.
   *
   * Hashing the bytes would be more exact and costs seconds over ~60 jars on
   * every startup, which is not a trade worth making for a check that runs
   * before the window opens. Size plus mtime catches a rebuild, which is the
   * only way these directories ever change.
   */
  private fingerprintDir(dir: string): string | null {
    const cached = this.fingerprintCache.get(dir);
    if (cached && Date.now() - cached.checkedAt < 15_000) {
      return cached.hash;
    }
    try {
      const parts: string[] = [];
      const walk = (d: string, prefix: string): void => {
        for (const entry of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) =>
          a.name.localeCompare(b.name)
        )) {
          const full = path.join(d, entry.name);
          const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            walk(full, rel);
          } else if (entry.name.endsWith('.jar') || entry.name === SANDBOX_LAUNCHER) {
            const st = fs.statSync(full);
            parts.push(`${rel}:${st.size}:${Math.floor(st.mtimeMs)}`);
          }
        }
      };
      walk(dir, '');
      if (parts.length === 0) return null;
      const hash = crypto.createHash('sha256').update(parts.join('\n')).digest('hex').slice(0, 32);
      this.fingerprintCache.set(dir, { hash, checkedAt: Date.now() });
      return hash;
    } catch {
      return null;
    }
  }

  private get stampPath(): string {
    return path.join(this.baseDir, STAMP_FILE);
  }

  private readStamp(): RuntimeStamp | null {
    try {
      const raw = fs.readFileSync(this.stampPath, 'utf8');
      const parsed = JSON.parse(raw) as RuntimeStamp;
      return typeof parsed?.generation === 'number' ? parsed : null;
    } catch {
      return null;
    }
  }

  private writeStamp(stamp: RuntimeStamp): void {
    try {
      fs.writeFileSync(this.stampPath, JSON.stringify(stamp, null, 2), 'utf8');
    } catch (err) {
      console.warn('[RuntimeProvisioner] Could not record the runtime stamp:', err);
    }
  }

  private collectToolchainJdkDirs(): string[] {
    const dirs: string[] = [];
    const toolchainRoots = [
      path.join(process.cwd(), '..', 'tools', 'toolchain'),
      path.join(process.cwd(), 'tools', 'toolchain'),
    ];
    for (const toolchainRoot of toolchainRoots) {
      try {
        if (!fs.existsSync(toolchainRoot)) continue;
        for (const entry of fs.readdirSync(toolchainRoot).sort().reverse()) {
          if (entry.toLowerCase().startsWith('jdk')) {
            dirs.push(path.join(toolchainRoot, entry));
          }
        }
      } catch {
        // Ignore directory read errors
      }
    }
    return dirs;
  }

  private buildJavaCandidates() {
    return orderJavaCandidates({
      preferBundled: isPreferBundled(),
      isPackaged: Boolean(app?.isPackaged),
      baseDir: this.baseDir,
      resourcesPath: app?.isPackaged ? process.resourcesPath : undefined,
      toolchainDirs: this.collectToolchainJdkDirs(),
      distJreDirs: [
        path.join(process.cwd(), '..', 'sidecar', 'dist', 'jre'),
        path.join(process.cwd(), 'sidecar', 'dist', 'jre'),
        path.join(process.cwd(), 'dist', 'jre'),
      ],
      systemCandidates: discoverSystemJavaCandidates(),
    });
  }

  /**
   * Resolves Java with System-First, App-Fallback precedence (PRD-57) and
   * criteria-gated version + JPMS module checks.
   */
  public findJavaResolution(): JavaResolution {
    const candidates = this.buildJavaCandidates();
    return resolveJavaCandidate(
      candidates,
      (file) => fs.existsSync(file),
      (candidate) =>
        probeJavaBinarySync(
          candidate.exePath,
          getSharedProbeCache(),
          // System JREs are checked for required JPMS modules; bundled/app-managed
          // runtimes are already curated/verified at build or download time.
          candidate.origin === 'system'
        )
    );
  }

  /**
   * Pre-warms the fingerprinted Java probe cache off the main thread so startup
   * never stalls waiting on cold JVM spawns.
   */
  public async warmJavaProbe(): Promise<void> {
    const candidates = this.buildJavaCandidates();
    for (const candidate of candidates) {
      if (!fs.existsSync(candidate.exePath)) continue;
      const outcome = await probeJavaBinaryAsync(
        candidate.exePath,
        getSharedProbeCache(),
        candidate.origin === 'system'
      );
      if (outcome.ok) break;
    }
  }

  /**
   * Resolves the Java binary location across all system, bundled, toolchain & managed paths.
   */
  public findJavaBinary(): { exePath: string; version: number; origin: ToolOrigin; skippedSystemReason?: string } | null {
    const res = this.findJavaResolution();
    if (!res.exePath || !res.version || res.version < REQUIRED_JAVA_VERSION) return null;
    return {
      exePath: res.exePath,
      version: res.version,
      origin: res.origin,
      skippedSystemReason: res.skippedSystemReason,
    };
  }

  /**
   * Build locations the app-managed copy is populated *from*, best first.
   *
   * Deliberately excludes `this.baseDir`. Provisioning used to call
   * `findSidecarJar()`/`findRuntimeDir()` — which answer with the app-managed
   * copy first — and then skip the copy when the answer already lived under
   * `baseDir`. That made the very first provision the last one: every later
   * build was resolved to the copy it was supposed to replace.
   */
  private sourceSidecarCandidates(): Array<{ jar: string; lib: string }> {
    return [
      ...(app?.isPackaged
        ? [
            {
              jar: path.join(process.resourcesPath, 'sidecar', 'cs3-sidecar.jar'),
              lib: path.join(process.resourcesPath, 'sidecar', 'lib'),
            },
          ]
        : []),
      {
        jar: path.join(process.cwd(), '..', 'sidecar', 'dist', 'cs3-sidecar.jar'),
        lib: path.join(process.cwd(), '..', 'sidecar', 'dist', 'lib'),
      },
      {
        jar: path.join(process.cwd(), 'sidecar', 'dist', 'cs3-sidecar.jar'),
        lib: path.join(process.cwd(), 'sidecar', 'dist', 'lib'),
      },
      {
        jar: path.join(process.cwd(), '..', 'sidecar', 'target', 'cs3-sidecar.jar'),
        lib: path.join(process.cwd(), '..', 'sidecar', 'target', 'lib'),
      },
      {
        jar: path.join(process.cwd(), 'sidecar', 'target', 'cs3-sidecar.jar'),
        lib: path.join(process.cwd(), 'sidecar', 'target', 'lib'),
      },
    ];
  }

  private sourceRuntimeCandidates(): string[] {
    return [
      ...(app?.isPackaged ? [path.join(process.resourcesPath, 'sidecar', 'runtime')] : []),
      path.join(process.cwd(), '..', 'sidecar', 'dist', 'runtime'),
      path.join(process.cwd(), 'sidecar', 'dist', 'runtime'),
      path.join(process.cwd(), '..', 'sidecar', 'runtime'),
      path.join(process.cwd(), 'sidecar', 'runtime'),
    ];
  }

  /**
   * A runtime directory is usable only if it has the provider API *and* the
   * bridge. A directory holding `library-jvm` alone is a half-built dev tree,
   * and copying it over a complete app-managed runtime would remove the bridge
   * the app was working with.
   */
  private describeRuntimeDir(dir: string): { dir: string; hasBridge: boolean } | null {
    try {
      if (!fs.existsSync(dir)) return null;
      const files = fs.readdirSync(dir);
      const hasLibraryJvm = files.some((f) => f.startsWith('library-jvm') && f.endsWith('.jar'));
      if (!hasLibraryJvm) return null;
      const hasBridge = files.some(
        (f) => f.startsWith('cs3-provider-bridge') && f.endsWith('.jar')
      );
      return { dir, hasBridge };
    } catch {
      return null;
    }
  }

  /** Newest mtime among the jars under a directory, or 0 if there are none. */
  private newestJarMtime(dir: string): number {
    let newest = 0;
    const walk = (d: string): void => {
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(d, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const full = path.join(d, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.name.endsWith('.jar')) {
          try {
            newest = Math.max(newest, fs.statSync(full).mtimeMs);
          } catch {
            // Unreadable jar; it cannot be the newest for our purposes.
          }
        }
      }
    };
    walk(dir);
    return newest;
  }

  /**
   * The best build-side runtime and sidecar, ignoring the app-managed copy.
   *
   * Chosen by build time, not by list order. `sidecar/dist/` is generated
   * *from* `sidecar/runtime/` by `tools/package/build-runtime.mjs`, so in a dev
   * checkout it is a snapshot that goes stale the moment Maven runs again —
   * and it sits earlier in the candidate list. Preferring whichever directory
   * was built most recently means a fresh `mvn package` takes effect without
   * anyone having to remember to re-run the packaging script first.
   *
   * A directory that carries the bridge always beats one that does not,
   * however new: a runtime without it can be started but cannot call a
   * provider.
   */
  private findSourceComponents(): {
    runtimeDir?: string;
    sidecarDir?: string;
    sidecarLib?: string;
  } {
    let runtime: { dir: string; hasBridge: boolean; mtime: number } | undefined;
    for (const candidate of this.sourceRuntimeCandidates()) {
      const described = this.describeRuntimeDir(candidate);
      if (!described) continue;
      const mtime = this.newestJarMtime(described.dir);
      if (
        !runtime ||
        (described.hasBridge && !runtime.hasBridge) ||
        (described.hasBridge === runtime.hasBridge && mtime > runtime.mtime)
      ) {
        runtime = { ...described, mtime };
      }
    }

    let sidecar: { dir: string; lib: string; mtime: number } | undefined;
    for (const candidate of this.sourceSidecarCandidates()) {
      if (!fs.existsSync(candidate.jar)) continue;
      let mtime = 0;
      try {
        mtime = fs.statSync(candidate.jar).mtimeMs;
      } catch {
        continue;
      }
      if (!sidecar || mtime > sidecar.mtime) {
        sidecar = { dir: path.dirname(candidate.jar), lib: candidate.lib, mtime };
      }
    }

    return { runtimeDir: runtime?.dir, sidecarDir: sidecar?.dir, sidecarLib: sidecar?.lib };
  }

  /**
   * Resolves the sidecar JAR across all managed & fallback paths.
   */
  public findSidecarJar(): { jarPath: string; libDir: string } | null {
    // The app-managed copy wins when it exists — that is what makes an
    // installed app independent of where it was built — and provisioning keeps
    // it current. Anything else falls back to the newest build on disk.
    const managed = {
      jar: path.join(this.baseDir, 'sidecar', 'cs3-sidecar.jar'),
      lib: path.join(this.baseDir, 'sidecar', 'lib'),
    };
    if (fs.existsSync(managed.jar)) return { jarPath: managed.jar, libDir: managed.lib };

    const source = this.findSourceComponents();
    if (source.sidecarDir) {
      return {
        jarPath: path.join(source.sidecarDir, 'cs3-sidecar.jar'),
        libDir: source.sidecarLib ?? path.join(source.sidecarDir, 'lib'),
      };
    }
    return null;
  }

  /**
   * Resolves the provider runtime directory (containing library-jvm-4.8.0.jar & bridge).
   */
  public findRuntimeDir(): { dir: string; hasBridge: boolean } | null {
    const managed = this.describeRuntimeDir(path.join(this.baseDir, 'runtime'));
    if (managed) return managed;

    const source = this.findSourceComponents();
    return source.runtimeDir ? this.describeRuntimeDir(source.runtimeDir) : null;
  }

  /**
   * One-click Plug-and-Play Provisioner:
   * Copies bundled components or downloads missing runtimes automatically.
   * Uses singleton promise mutex to eliminate race conditions and UI flickering.
   */
  public async provisionRuntime(): Promise<boolean> {
    if (this.inFlightProvision) {
      return this.inFlightProvision;
    }

    this.inFlightProvision = (async () => {
      this.notifyProgress({
        step: 'checking',
        progress: 5,
        message: 'Checking CloudStream runtime components...',
      });

      try {
        const source = this.findSourceComponents();
        const stamp = this.readStamp();
        const targetRuntimeDir = path.join(this.baseDir, 'runtime');
        const targetSidecarDir = path.join(this.baseDir, 'sidecar');
        fs.mkdirSync(targetRuntimeDir, { recursive: true });
        fs.mkdirSync(targetSidecarDir, { recursive: true });

        // 1. Provider dependencies (library-jvm, the bridge, the android shim).
        //
        // Mirrored rather than merged: a jar the build dropped — a superseded
        // library-jvm, a renamed bridge — has to disappear from the copy too,
        // or it stays on the plugin classpath and the loader can resolve the
        // old class in preference to the new one.
        let runtimeFingerprint = stamp?.runtimeFingerprint ?? '';
        if (source.runtimeDir) {
          this.notifyProgress({
            step: 'extracting',
            progress: 25,
            message: 'Deploying CloudStream provider dependencies (library-jvm)...',
          });
          this.mirrorDirSync(source.runtimeDir, targetRuntimeDir);
          runtimeFingerprint = this.fingerprintDir(source.runtimeDir) ?? '';
        }

        // 2. The sidecar itself and its own dependencies.
        let sidecarFingerprint = stamp?.sidecarFingerprint ?? '';
        if (source.sidecarDir) {
          this.notifyProgress({
            step: 'extracting',
            progress: 50,
            message: 'Configuring extension compatibility sidecar (cs3-sidecar.jar)...',
          });
          this.mirrorDirSync(source.sidecarDir, targetSidecarDir);
          // `lib/` is a sibling of the jar in a dev checkout and a child of it
          // in `dist/`, so it is only copied separately when it is not already
          // underneath what was just mirrored.
          if (source.sidecarLib && !source.sidecarLib.startsWith(source.sidecarDir)) {
            this.mirrorDirSync(source.sidecarLib, path.join(targetSidecarDir, 'lib'));
          }
          sidecarFingerprint = this.fingerprintDir(source.sidecarDir) ?? '';
        }

        // 3. A new sidecar means a new translator, and translations are cached
        //    by archive hash alone. Serving generation-1 output to a
        //    generation-2 runtime is exactly how the KotlinNameRepair fix
        //    stayed invisible after it shipped.
        //
        //    An absent stamp counts as changed. That is the upgrade case — a
        //    copy installed before stamping existed — and it is the one run
        //    where the cache is most likely to hold output from the broken
        //    translator. On a genuinely fresh install the cache is empty, so
        //    clearing it costs nothing.
        const translatorChanged =
          stamp === null ||
          stamp.generation !== RUNTIME_GENERATION ||
          stamp.sidecarFingerprint !== sidecarFingerprint;
        if (translatorChanged) {
          this.clearTranslationCache();
        }

        // 4. Check Java status; reuse verified system/bundled Java 21+, and
        //    only download portable Java 21 when no valid copy exists.
        const javaInfo = this.findJavaBinary();
        if (!javaInfo || javaInfo.version < REQUIRED_JAVA_VERSION) {
          this.notifyProgress({
            step: 'downloading',
            progress: 60,
            message: 'Downloading Java 21 execution engine for extensions...',
          });
          await this.downloadPortableJava();
        } else if (javaInfo.origin === 'system') {
          this.notifyProgress({
            step: 'verifying',
            progress: 85,
            message: `Using system-installed Java ${javaInfo.version} (${javaInfo.exePath})`,
          });
        }

        // 5. Verify final setup
        this.notifyProgress({
          step: 'verifying',
          progress: 95,
          message: 'Verifying runtime integrity and provider support...',
        });

        this.cachedStatus = null;
        this.fingerprintCache.clear();
        const finalStatus = this.getStatus(true);
        if (finalStatus.ready) {
          this.writeStamp({
            generation: RUNTIME_GENERATION,
            runtimeFingerprint,
            sidecarFingerprint,
            installedAt: new Date().toISOString(),
            sourceRuntimeDir: source.runtimeDir,
            sourceSidecarDir: source.sidecarDir,
          });
          this.notifyProgress({
            step: 'completed',
            progress: 100,
            message: 'CloudStream extension runtime ready.',
          });
          return true;
        } else {
          throw new Error(finalStatus.reason ?? 'Runtime verification failed.');
        }
      } catch (err) {
        const errorMsg = describeError(err);
        this.notifyProgress({
          step: 'error',
          progress: 0,
          message: 'Failed to prepare extension runtime.',
          error: errorMsg,
        });
        return false;
      } finally {
        this.inFlightProvision = null;
      }
    })();

    return this.inFlightProvision;
  }

  /**
   * Completely clears and repairs the app-managed runtime directory.
   */
  public async repairRuntime(): Promise<boolean> {
    if (this.inFlightRepair) {
      return this.inFlightRepair;
    }

    this.inFlightRepair = (async () => {
      try {
        if (fs.existsSync(this.baseDir)) {
          fs.rmSync(this.baseDir, { recursive: true, force: true });
          fs.mkdirSync(this.baseDir, { recursive: true });
        }
        this.cachedStatus = null;
        this.fingerprintCache.clear();
        return await this.provisionRuntime();
      } catch (err) {
        const errorMsg = describeError(err);
        this.notifyProgress({
          step: 'error',
          progress: 0,
          message: 'Failed to repair runtime.',
          error: errorMsg,
        });
        return false;
      } finally {
        this.inFlightRepair = null;
      }
    })();

    return this.inFlightRepair;
  }

  /**
   * Fetches a Java 21 runtime for this platform into `<baseDir>/java`.
   *
   * Unpacked beside the target first and moved into place only once a Java
   * home has been found in it, so a failed or partial extraction never leaves a
   * half-populated `java/` for `findJavaBinary` to probe. See
   * `platform/javaSources.ts` for what this used to get wrong off Windows.
   */
  private async downloadPortableJava(): Promise<void> {
    const source = portableJavaSource(process.platform, process.arch);
    if (!source) {
      throw new Error(
        `No Java 21 download is published for ${process.platform}-${process.arch}. ` +
          'Install a Java 21 runtime and set JAVA_HOME, or reinstall the app, which bundles one.'
      );
    }

    const stamp = Date.now();
    const archivePath = path.join(this.baseDir, `java_temp_${stamp}.${source.archive}`);
    const unpackDir = path.join(this.baseDir, `java_unpack_${stamp}`);
    const javaTargetDir = path.join(this.baseDir, 'java');

    try {
      await FastChunkDownloader.download({
        mirrors: source.mirrors,
        targetPath: archivePath,
        maxConnections: 8,
        onProgress: (_p: FastProgress, statusText: string) => {
          const mappedPct = Math.min(88, Math.floor(60 + _p.percent * 0.28));
          this.notifyProgress({
            step: 'downloading',
            progress: mappedPct,
            message: statusText.replace(/^Downloading/, 'Downloading Java 21 engine'),
          });
        },
      });

      this.notifyProgress({
        step: 'extracting',
        progress: 90,
        message: 'Extracting Java 21 execution engine...',
      });

      fs.mkdirSync(unpackDir, { recursive: true });
      this.extractArchive(archivePath, unpackDir);

      const home = locateJavaHome(unpackDir);
      if (!home) throw new Error('The Java download unpacked, but no bin/java was found inside it.');
      // A rename, not a copy: a JDK carries symlinks (macOS) and executable
      // bits a byte copy would have to recreate one by one.
      fs.rmSync(javaTargetDir, { recursive: true, force: true });
      fs.renameSync(home, javaTargetDir);
    } finally {
      for (const leftover of [archivePath, unpackDir]) {
        try {
          fs.rmSync(leftover, { recursive: true, force: true });
        } catch {
          // A file still held is removed by the next attempt.
        }
      }
    }
  }

  /** Unpacks a zip or tarball, and says so when it could not. */
  private extractArchive(archivePath: string, targetDir: string): void {
    const outcome = (result: ReturnType<typeof spawnSync>) =>
      result.status === 0 ? null : result.error?.message || result.stderr?.toString().trim() || `exit ${result.status}`;

    if (process.platform === 'win32') {
      // Windows' own libarchive tar reads zip; a GNU tar earlier on PATH does not.
      const tar = windowsTar();
      const viaTar = tar
        ? outcome(spawnSync(tar, ['-xf', archivePath, '-C', targetDir], { windowsHide: true, timeout: 60_000 }))
        : 'no System32 tar.exe';
      if (viaTar === null) return;
      // Paths reach PowerShell through its environment, never parsed as script.
      const viaPowerShell = outcome(
        spawnSync(
          'powershell',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            'Expand-Archive -LiteralPath $env:CS3_ARCHIVE -DestinationPath $env:CS3_DESTINATION -Force',
          ],
          {
            windowsHide: true,
            timeout: 120_000,
            env: { ...process.env, CS3_ARCHIVE: archivePath, CS3_DESTINATION: targetDir },
          }
        )
      );
      if (viaPowerShell === null) return;
      throw new Error(`Failed to extract the Java archive: ${viaPowerShell} (tar: ${viaTar})`);
    }

    const failure = archivePath.endsWith('.tar.gz')
      ? outcome(spawnSync('tar', ['-xzf', archivePath, '-C', targetDir], { timeout: 60_000 }))
      : outcome(spawnSync('unzip', ['-o', '-q', archivePath, '-d', targetDir], { timeout: 60_000 }));
    if (failure !== null) throw new Error(`Failed to extract the Java archive: ${failure}`);
  }

  /**
   * Tests existing runtime components without downloading or extracting.
   */
  public async testRuntime(): Promise<{
    ok: boolean;
    version?: string;
    javaPath?: string;
    javaOrigin?: ToolOrigin;
    sidecarPath?: string;
    runtimeDir?: string;
    error?: string;
  }> {
    // Drop cached probe entries so an explicit Test always re-runs live checks.
    getSharedProbeCache().clear();
    this.invalidateCache();
    const javaInfo = this.findJavaBinary();
    const sidecarInfo = this.findSidecarJar();
    const runtimeInfo = this.findRuntimeDir();
    if (!javaInfo || !sidecarInfo || !runtimeInfo) {
      return {
        ok: false,
        error: describeRuntimeGaps({
          javaReady: Boolean(javaInfo),
          sidecarReady: Boolean(sidecarInfo),
          bridgeReady: Boolean(runtimeInfo?.hasBridge),
          packaged: Boolean(app?.isPackaged),
        }),
      };
    }

    return {
      ok: true,
      version: `Java ${javaInfo.version}`,
      javaPath: javaInfo.exePath,
      javaOrigin: javaInfo.origin,
      sidecarPath: sidecarInfo.jarPath,
      runtimeDir: runtimeInfo.dir,
    };
  }

  /**
   * Cleans / removes provisioned runtime components for a fresh re-installation.
   */
  public async cleanRuntime(): Promise<{ ok: boolean; message: string }> {
    try {
      if (fs.existsSync(this.baseDir)) {
        fs.rmSync(this.baseDir, { recursive: true, force: true });
      }
      return { ok: true, message: 'Runtime components removed successfully.' };
    } catch (e: any) {
      return { ok: false, message: e?.message || 'Failed to remove runtime directory.' };
    }
  }

  /**
   * Copies `src` over `dest` and removes anything in `dest` that `src` no
   * longer has. Only files whose size or mtime differ are rewritten, so a
   * no-op refresh over ~60 jars costs a stat each rather than 90 MB of I/O.
   */
  private mirrorDirSync(src: string, dest: string): void {
    if (!fs.existsSync(src)) return;
    fs.mkdirSync(dest, { recursive: true });

    const wanted = new Set<string>();
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      wanted.add(entry.name);
      const from = path.join(src, entry.name);
      const to = path.join(dest, entry.name);
      if (entry.isDirectory()) {
        this.mirrorDirSync(from, to);
        continue;
      }
      try {
        const a = fs.statSync(from);
        const b = fs.existsSync(to) ? fs.statSync(to) : null;
        if (b && b.size === a.size && Math.floor(b.mtimeMs) === Math.floor(a.mtimeMs)) continue;
        fs.copyFileSync(from, to);
        // Carrying the mtime across is what makes the comparison above and the
        // fingerprint stable; without it every run looks like a change.
        fs.utimesSync(to, a.atime, a.mtime);
      } catch (err) {
        console.warn(`[RuntimeProvisioner] Could not copy ${from}:`, err);
      }
    }

    for (const existing of fs.readdirSync(dest)) {
      if (wanted.has(existing)) continue;
      try {
        fs.rmSync(path.join(dest, existing), { recursive: true, force: true });
      } catch {
        // A locked jar is left behind; the fingerprint will retry next launch.
      }
    }
  }

  /**
   * Drops cached DEX→JVM output.
   *
   * Translations are keyed by archive hash and nothing else, so they survive a
   * translator upgrade and keep serving bytecode produced by the version that
   * had the bug. Clearing costs one re-translation per installed extension.
   */
  public clearTranslationCache(): number {
    const dir = path.join(this.baseDir, 'translated');
    let removed = 0;
    try {
      if (!fs.existsSync(dir)) return 0;
      for (const entry of fs.readdirSync(dir)) {
        try {
          fs.rmSync(path.join(dir, entry), { recursive: true, force: true });
          removed++;
        } catch {
          // In use by the running sidecar; it will be replaced in place.
        }
      }
    } catch (err) {
      console.warn('[RuntimeProvisioner] Could not clear the translation cache:', err);
    }
    return removed;
  }
}
