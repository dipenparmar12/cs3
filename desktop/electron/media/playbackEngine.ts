import type {
  AudioStreamMetadata,
  EmbeddedSubtitleTrack,
  HostEncodeCapability,
  MediaMetadata,
  MediaTransport,
  NativeEngineCapability,
  PlaybackDiagnosticEvent,
  PlaybackRuntimeReport,
  PlaybackStreamRequest,
  PlaybackStreamResponse,
  ProbeFailure,
  RendererCapabilities,
  SourceCapabilityModel,
} from '../../src/types/media';
import type { MediaProxy } from '../mediaProxy';
import type { MediaTranscoder } from '../mediaTranscoder';
import {
  decryptableClearKeys,
  blindFallbackPlan,
  audioFilePlan,
  decideStrategy,
  requiresEmeDecryption,
  isTextSubtitle,
  planForAudioTrack,
} from './decisionEngine.ts';
import {
  MediaInspector, drmRequiresEme, transportFromUrl, parseDashManifest, parseHlsManifest,
  detectDrm, type InspectionResult,
} from './mediaInspector.ts';
import { SourceLease, type ResolvedSource } from './sourceLease.ts';
import { completedContainer, fileRevision, recoveryReason, type DownloadSource, type Receipt } from './completedMedia.ts';
import { drmFromProvider } from '../cs3/providerLinks.ts';
import { describeError } from '../../src/utils/errors.ts';
import { pictureReplaced } from '../../src/utils/mediaSanity.ts';
import { inspectionKey, type InspectionStore } from './inspectionStore.ts';
import { recoveryKey } from './recoveryHistory.ts';
import { statSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { SharedDiscovery } from '../sharedDiscovery.ts';
import { isPrivateSession } from '../cs3/privacyMode.ts';
import { currentProfileId } from '../profiles/profileContext.ts';
import { scopedLogger } from '../logging/logger.ts';
import { redactUrl } from '../logging/redact.ts';
import { isNetworkStream } from './networkStream.ts';
import { refusedInProbe } from './responseEvidence.ts';
import {
  PlaybackTelemetryStore,
  sessionTelemetry,
  withRuntime,
  type PlaybackTelemetryRecord,
  type PlaybackTerminalState,
  type TelemetrySummary,
} from './playbackTelemetry.ts';

const log = scopedLogger('playback');

/**
 * The Universal Media Compatibility Engine (PRD-37), assembled.
 *
 * Owns the sequence that used to race: proxy-wrap, inspect, decide, open the
 * stream, and only then hand a URL to the renderer. The player no longer probes
 * *while* playing — it asks for a prepared stream and attaches what comes back,
 * which is INV-RACE-1 through INV-RACE-4 in one place instead of four.
 *
 * The four invariants, and where each is enforced:
 *
 * - **INV-RACE-1 (no blind playback)** — `prepare()` never returns a URL before
 *   inspection has completed or failed, and the renderer has nothing else to
 *   attach.
 * - **INV-RACE-2 (probe gate)** — the caller stays in `preparing` for the
 *   duration; there is no code path that starts playback and inspects behind it.
 * - **INV-RACE-3 (no copy on incomplete probe)** — a failed inspection produces
 *   {@link blindFallbackPlan}, which re-encodes. The old fallback ran `-c:v copy`
 *   on unknown video and re-wrapped an undecodable HEVC bitstream into MP4, so
 *   the second attempt failed identically to the first and looked like the same
 *   bug twice.
 * - **INV-RACE-4 (capability sync)** — `setCapabilities` is called from the
 *   renderer at startup and every decision reads it; a decision made before it
 *   arrives falls back to the conservative static table rather than assuming.
 */

/** Provider links expire; a capability record older than this is re-measured. */
const CAPABILITY_TTL_MS = 10 * 60 * 1000;
const MAX_CACHED_CAPABILITIES = 64;
/** Enough of a manifest to classify it and find its DRM declarations. */
const MANIFEST_SNIFF_BYTES = 64 * 1024;

interface CachedCapability {
  model: SourceCapabilityModel;
  at: number;
}

export interface PlaybackEngineDeps {
  proxy: MediaProxy;
  transcoder: MediaTranscoder;
  /**
   * Whether mpv is installed and how eagerly the user wants it used.
   *
   * A function rather than a value because both halves move while the app is
   * running: mpv can be provisioned mid-session, and the policy is a setting.
   * Reading it per decision is what lets a viewer install the engine and have
   * the very next source routed to it, with no restart and no stale cache — the
   * capability cache is keyed on the URL, so `setNativeEngine` clears it for the
   * same reason `setCapabilities` does.
   */
  nativeEngine: () => NativeEngineCapability;
  /**
   * Remembers what previous probes found, across restarts.
   *
   * Optional so the engine still works without one — every test constructs it
   * bare, and a missing store costs a probe rather than correctness.
   */
  inspections?: InspectionStore;
  providerRevision?: (provider: string) => string;
  /** Developer opt-in until the compatibility fixtures and rollout gates pass. */
  compatibility?: boolean;
  completedDownload?: (source: DownloadSource) => Receipt | undefined;
  fetchText: (url: string, bytes: number, signal?: AbortSignal) => Promise<string | null>;
  /**
   * The first bytes of a URL as bytes, for reading an HLS segment's program
   * table (`media/tsProgram.ts`). Optional: without it a playlist's audio is
   * what its manifest declares.
   */
  fetchBytes?: (url: string, bytes: number, signal?: AbortSignal) => Promise<Uint8Array | null>;
  /** Asks the source itself why it could not be read. See `main.ts`. */
  describeUnreadable: (url: string, signal?: AbortSignal) => Promise<ProbeFailure>;
  /** Stamped on every telemetry record; `app.getVersion()` in `main.ts`. */
  appVersion?: string;
  /**
   * Whether this computer can play Widevine and PlayReady, and if not, why, in
   * a sentence for the viewer. Without it such a stream goes to the page's own
   * EME, which has no module for either in stock Electron.
   */
  protectedPlayer?: (system: 'widevine' | 'playready') => Promise<{ ok: true } | { ok: false; error: string }>;
  /**
   * How to ask the provider for a fresh copy of an expired link, when one
   * produced it (`ContentService.linkResolver`). Without it a lease never
   * refreshes, and a signed link that expires mid-film stops the film.
   */
  refreshResolver?: (originUrl: string) => (() => Promise<ResolvedSource>) | undefined;
  diagnostics: {
    record(entry: {
      level: 'error' | 'warn' | 'info';
      stage: 'playback';
      url?: string;
      source?: string;
      message: string;
      detail?: string;
    }): void;
  };
}

/** SharedDiscovery owns the physical work. A withdrawn subscriber can stop
 * waiting immediately even when a second subscriber still needs the result. */
function waitForProbe<T>(result: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return result;
  return new Promise((resolve, reject) => {
    const cancel = () => reject(signal.reason);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) cancel();
    void result.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel));
  });
}

/**
 * What a forced pass does, and what it took the place of.
 *
 * The explanation inspection wrote stayed behind when the player refused the first
 * plan, so the log read "FULL_TRANSCODE: Repackaged without re-encoding", and the
 * fact worth having, that a first plan was tried and refused, was nowhere.
 */
function insteadOf(
  now: string,
  before: SourceCapabilityModel,
  strategy: SourceCapabilityModel['requiredStrategy']
): string {
  return before.requiredStrategy === strategy
    ? before.explanation
    : `${now} in place of ${before.requiredStrategy}, which was: ${before.explanation}`;
}

export class PlaybackEngine {
  private capabilities: RendererCapabilities | null = null;
  private cache = new Map<string, CachedCapability>();
  private pending = new SharedDiscovery<SourceCapabilityModel, never>();
  /** An explicit refresh may supersede an in-flight cached read. Only the
   * latest owner may publish to the measurement and decision caches. */
  private measurementOwners = new Map<string, AbortSignal>();
  private localProbes = new SharedDiscovery<{ url: string; metadata: MediaMetadata } | null, never>();
  private localSlots = new Map<string, Receipt>();
  private compatibility: boolean;
  private inspector: MediaInspector;
  private host: HostEncodeCapability | null = null;
  /** Ring buffer of playback telemetry; see `PlaybackDiagnosticEvent`. */
  private events: PlaybackDiagnosticEvent[] = [];
  /**
   * The audio tracks each open session was built from.
   *
   * Held here rather than looked up from the capability cache, which is keyed by
   * URL and evicted on a ten-minute TTL: a session outlives its cache entry on
   * any film longer than that, and losing the tracks mid-playback would turn
   * track switching into a no-op halfway through.
   */
  private sessionTracks = new Map<string, AudioStreamMetadata[]>();
  private nextSession = 1;
  /**
   * PRD-40.1 per-session records (`playback_session_telemetry` in the log).
   *
   * A prepare that fails is a session that ended there (`fatal-error`). One that
   * succeeds stays open until `close`, or until the next prepare replaces it
   * (`engine-switch`): the renderer never calls `media:closeStream`, so without
   * that rule no successful session would ever be recorded. Completion is not
   * claimed, because this engine never learns that a film ended.
   */
  private telemetry = new PlaybackTelemetryStore();
  private openTelemetry = new Map<string, PlaybackTelemetryRecord>();

  private deps: PlaybackEngineDeps;

  constructor(deps: PlaybackEngineDeps) {
    this.deps = deps;
    this.compatibility = deps.compatibility ?? process.env.CS3_MEDIA_COMPATIBILITY === '1';
    this.inspector = new MediaInspector(
      () => deps.transcoder.resolveFfprobe(),
      (url, signal, bytes = MANIFEST_SNIFF_BYTES) => deps.fetchText(url, bytes, signal),
      deps.fetchBytes ?? null
    );
  }

  /**
   * Records what the renderer's own decoders support.
   *
   * Believed over the static table in both directions. Chromium's HEVC support
   * depends on the build and on platform decoders being present, so a table
   * compiled in the main process is a guess about someone else's machine while
   * `canPlayType` in the renderer is a measurement of the machine in question.
   * A build that *can* decode HEVC must not be made to re-encode it for nothing.
   */
  public setCapabilities(capabilities: RendererCapabilities): void {
    this.capabilities = capabilities;
    // Every cached verdict was reached without this and may now be wrong in the
    // expensive direction — a source marked "transcode" that plays natively.
    this.cache.clear();
  }

  /**
   * Drops every cached verdict after the native engine appears or the policy moves.
   *
   * Same reasoning as {@link setCapabilities}: a capability record decided
   * without mpv says `FULL_TRANSCODE` for a file that would now play untouched,
   * and it would keep saying so for the ten minutes of its TTL. Provisioning the
   * engine and then watching the next film re-encode anyway is exactly the kind
   * of "it did not take effect" that makes a setting look broken.
   */
  public invalidateCapabilityCache(): void {
    this.cache.clear();
  }

  public getCapabilities(): RendererCapabilities | null {
    return this.capabilities;
  }

  public getDiagnostics(sessionId?: string): PlaybackDiagnosticEvent[] {
    return sessionId ? this.events.filter((e) => e.sessionId === sessionId) : [...this.events];
  }

  public getTelemetry(): PlaybackTelemetryRecord[] {
    return this.telemetry.getRecords();
  }

  public getTelemetrySummary(): TelemetrySummary {
    return this.telemetry.getSummary();
  }

  /** The renderer's measurements for a session, which also end it. */
  public reportPlayback(telemetryId: string, report: PlaybackRuntimeReport): void {
    this.deps.inspections?.recoveries?.report(telemetryId, report);
    const open = this.openTelemetry.get(telemetryId);
    if (open) {
      this.openTelemetry.delete(telemetryId);
      this.telemetry.record(withRuntime(open, report, true));
      return;
    }
    this.telemetry.amend(telemetryId, (record) => withRuntime(record, report, false));
  }

  private finishTelemetry(key: string, terminal: PlaybackTerminalState): void {
    const open = this.openTelemetry.get(key);
    if (!open) return;
    this.openTelemetry.delete(key);
    this.telemetry.record({ ...open, terminalState: terminal });
  }

  private async hostCapability(): Promise<HostEncodeCapability> {
    if (!this.host) this.host = await this.deps.transcoder.hostCapability();
    return this.host;
  }

  // --- inspection ----------------------------------------------------------

  /**
   * Measures a source and classifies it, without starting anything.
   *
   * Cached by the **upstream** URL and headers, never by the proxied address:
   * the detail screen, the player and the failover ladder all ask about the same
   * stream, and inspecting a remote 4K file three times costs three round trips
   * to a CDN that is already the slow part.
   *
   * The loopback address cannot be the key. Its token is minted per process, so
   * `/stream/1` is one film this run and a different one the next — and the
   * persistent {@link InspectionStore} behind this cache then answers the second
   * film with the first one's codecs, which is how an HEVC release came to be
   * attached as though it were H.264. `getTargetRoute` unwraps it back to what
   * the provider actually gave us.
   */
  public async inspect(
    request: Pick<
      PlaybackStreamRequest,
      'url' | 'headers' | 'isM3u8' | 'isDash' | 'drm' | 'refresh' | 'provider' | 'preferredAudioLanguage' | 'preferredAudioIndex' | 'avoidNativeEngine' | 'hasExternalAudio'
    >,
    signal?: AbortSignal,
  ): Promise<SourceCapabilityModel> {
    signal?.throwIfAborted();
    /**
     * A stream this process is already producing is not measured again.
     *
     * Measured on a trailer, 2026-09-19: `resolvePromoVideo` muxes YouTube's
     * 1080p H.264 rung with its AAC rung — a stream copy — and hands back the
     * session URL. `ffprobe` on that live fragmented-MP4 pipe answers
     * `Invalid data found when processing input`, which classifies as
     * unreadable, which routes to `FULL_TRANSCODE`. So every trailer was
     * re-encoded on top of a copy that was already correct: quality thrown away
     * for a whole CPU core, and on one of two attempts ffmpeg exited rather
     * than producing anything at all. **That is the "trailers always play very
     * low quality" report, and it was never the rung that was picked.**
     *
     * Only a session whose caller *declared* its codecs short-circuits. A
     * generic copy session could be carrying anything — HEVC into fragmented
     * MP4 is a stream the element will refuse — so silence means "measure it",
     * exactly as before. Same shape as the provider-declared DRM and transport
     * rules: the party that knows is asked before the probe, never after.
     */
    const declared = this.deps.transcoder.describeSession(request.url);
    if (declared?.outputs) {
      return this.alreadyConverted(request.url, declared.outputs);
    }

    const targetRoute = this.deps.proxy.getTargetRoute(request.url);
    const originUrl = targetRoute ? targetRoute.url : request.url;
    const effectiveHeaders = {
      ...(targetRoute?.headers ?? {}),
      ...(request.headers ?? {}),
    };
    /*
     * The model holds a *verdict*, and the verdict depends on what was asked as
     * well as on the file. Keyed on the URL alone, the Hindi request for an HLS
     * stream with four languages in its segments was answered from the cache
     * with the English verdict — `HLS_NATIVE`, which plays only the first —
     * so picking Hindi reattached the same English stream (measured, 2 ms).
     */
    if (isNetworkStream(originUrl)) {
      const ready = this.deps.nativeEngine().available;
      return {
        ...this.unmeasured(originUrl, 'progressive', 'A broadcast address, opened by the native engine (mpv).'),
        supportsRangeRequests: false,
        directPlayable: false,
        requiredStrategy: 'NATIVE_MPV',
        failure: ready ? null : { dead: true, reason: 'This address needs mpv. Install it from Settings → Help.' },
      };
    }
    const privateSession = isPrivateSession();
    const measurementKey = inspectionKey(originUrl, effectiveHeaders, !!request.isM3u8, !!request.isDash, this.compatibility);
    const cacheKey = JSON.stringify([
      measurementKey ?? [currentProfileId(), originUrl, effectiveHeaders, request.isM3u8, request.isDash],
      request.preferredAudioLanguage ?? '',
      request.preferredAudioIndex ?? '',
      request.avoidNativeEngine ? 'in-app' : '',
      request.hasExternalAudio ? 'ext-audio' : '',
    ]);

    const measure = async (owner?: AbortSignal, current = () => true) => {
      const lease = new SourceLease({
        initialSource: { url: originUrl, headers: effectiveHeaders, provider: request.provider },
        resolve: this.deps.refreshResolver?.(originUrl),
      });
      const resolvedUrl = await this.deps.proxy.wrapLease(lease, {
        boundedRanges: request.isDash || /googlevideo\.com|youtube\.com|youtu\.be/i.test(originUrl),
      });
      owner?.throwIfAborted();
      return this.measure(resolvedUrl, originUrl, request, privateSession === isPrivateSession() ? measurementKey : null, owner, current);
    };

    // DRM declarations and keys belong to the current interaction alone.
    // Private measurements use the store's volatile cache, cleared on exit.
    if (request.drm || privateSession) return waitForProbe(measure(signal), signal);

    if (request.refresh) {
      this.cache.delete(cacheKey);
    } else {
      const hit = this.cache.get(cacheKey);
      if (hit && Date.now() - hit.at < CAPABILITY_TTL_MS) return hit.model;
    }

    const result = this.pending.run(cacheKey, request.refresh ? 'fresh' : 'normal',
      tag => !request.refresh || tag === 'fresh', async (_, owner) => {
        this.measurementOwners.set(cacheKey, owner);
        const current = () => this.measurementOwners.get(cacheKey) === owner;
        try {
          const model = await measure(owner, current);
          owner.throwIfAborted();
          if (!current() || pictureReplaced(model.metadata) || model.languagesUnverified || model.failure || model.requiresEmeDecryption || isPrivateSession()) return model;
          if (this.cache.size >= MAX_CACHED_CAPABILITIES) {
            const oldest = this.cache.keys().next().value;
            if (oldest !== undefined) this.cache.delete(oldest);
          }
          this.cache.set(cacheKey, { model, at: Date.now() });
          return model;
        } finally {
          if (current()) this.measurementOwners.delete(cacheKey);
        }
      }, { signal });
    return waitForProbe(result, signal);
  }

  /**
   * Measures multiple candidate sources in parallel with bounded concurrency.
   */
  public async inspectMultiple(
    requests: Array<Pick<PlaybackStreamRequest, 'url' | 'headers' | 'isM3u8' | 'isDash' | 'drm' | 'refresh'>>,
    concurrency = 4,
    signal?: AbortSignal,
  ): Promise<SourceCapabilityModel[]> {
    if (requests.length === 0) return [];
    const results: SourceCapabilityModel[] = new Array(requests.length);
    let cursor = 0;

    const worker = async () => {
      while (cursor < requests.length) {
        signal?.throwIfAborted();
        const i = cursor++;
        try {
          results[i] = await this.inspect(requests[i], signal);
        } catch (error) {
          signal?.throwIfAborted();
          // Fallback model on unexpected inspection throw
          results[i] = this.unmeasured(
            requests[i].url,
            transportFromUrl(requests[i].url, requests[i].isM3u8),
            describeError(error)
          );
        }
      }
    };

    const workerCount = Math.min(Math.max(1, Math.floor(concurrency) || 1), requests.length, 8);
    const workers = Array.from({ length: workerCount }, () => worker());
    await Promise.all(workers);
    return results;
  }

  private async inspectWithRetry(url: string, isM3u8: boolean, isDash: boolean, signal?: AbortSignal): Promise<InspectionResult> {
    for (let attempt = 0; ; attempt++) {
      const inspect = (target: string) => this.inspector.inspect(target, isM3u8, isDash, signal);
      const result = this.compatibility && !isM3u8 && !isDash
        ? await this.inspectOpaque(url, inspect)
        : await inspect(url);
      const transient = result.timedOut || /timeout|ECONNRESET|ETIMEDOUT|socket hang up/i.test(result.error ?? '');
      if (result.metadata || result.failure || !transient || attempt === 2) return result;
      await delay(300 * (attempt + 1), undefined, { signal });
    }
  }

  /** Reuse ffprobe's response. A recovered playlist rejoins the ordinary decision engine. */
  private async inspectOpaque(url: string, inspect: (target: string) => Promise<InspectionResult>): Promise<InspectionResult> {
    const { result, evidence } = await this.deps.proxy.observeProbe(url, inspect);
    if (evidence) {
      if ('failure' in evidence) return { ...result, metadata: null, failure: evidence.failure, error: undefined };
      const { transport, manifest } = evidence;
      const metadata = transport === 'hls' ? parseHlsManifest(manifest) : parseDashManifest(manifest);
      return {
        ...result, transport, metadata, drm: detectDrm(manifest, transport),
        inspectionStrategy: transport === 'hls' ? 'manifest-hls' : 'manifest-dash',
        recovered: true, probeIncomplete: !metadata, probeBytesTransferred: Buffer.byteLength(manifest),
        error: undefined, timedOut: false,
      };
    }
    const meta = result.metadata;
    if (meta && !meta.video && !meta.audio.length && /^(?:image2|jpeg_pipe|png_pipe|mjpeg)/.test(meta.formatName)) {
      return {
        ...result, metadata: null,
        failure: { kind: 'image', dead: true, reason: 'This source returned a still image. Try another source.' },
      };
    }
    return result;
  }

  private async measure(
    resolvedUrl: string,
    originUrl: string,
    request: Pick<PlaybackStreamRequest, 'isM3u8' | 'isDash' | 'drm' | 'refresh' | 'preferredAudioLanguage' | 'preferredAudioIndex' | 'avoidNativeEngine'>,
    measurementKey: string | null,
    signal?: AbortSignal,
    current = () => true,
  ): Promise<SourceCapabilityModel> {
    const privateSession = isPrivateSession();
    const host = await this.hostCapability();
    signal?.throwIfAborted();
    const { isM3u8 } = request;

    /**
     * What the provider said about encryption, believed over the probe.
     *
     * This is the short circuit that stops an encrypted stream being reported as
     * a corrupt file. FFmpeg holds no keys: measured on a synthesised CENC file,
     * probing one without the key returns *correct codec names* and then decodes
     * to garbage — so the probe does not fail, it succeeds with a lie, and every
     * decision made from it is wrong. When the provider has already told us the
     * stream is encrypted there is nothing to learn from asking.
     */
    const declaredDrm = drmFromProvider(request.drm);
    if (declaredDrm && requiresEmeDecryption(declaredDrm)) {
      const transport = request.isDash
        ? 'dash'
        : transportFromUrl(originUrl, isM3u8);
      /*
       * A film whose key we hold is measured all the same. The names ffprobe
       * reads from an encrypted file are right, only the pictures are not, and
       * without them the plan had no sound track to keep: an encrypted MP4 the
       * browser plays by itself was converted, in silence.
       */
      if (transport === 'progressive' && decryptableClearKeys(declaredDrm) && this.deps.transcoder.isAvailable()) {
        const { metadata, latencyMs } = await this.inspectWithRetry(resolvedUrl, false, false, signal);
        signal?.throwIfAborted();
        if (metadata) {
          return this.measuredCapability(resolvedUrl, { transport, drm: declaredDrm, metadata, latencyMs, segmentsUnread: false }, host, request);
        }
      }
      const decision = decideStrategy(
        { formatName: transport, video: null, audio: [], subtitles: [] },
        transport,
        this.capabilities,
        host,
        declaredDrm,
        this.deps.nativeEngine()
      );
      return {
        resolvedUrl,
        transport,
        supportsRangeRequests: transport === 'progressive',
        inspectionStatus: 'skipped',
        metadata: null,
        failure: null,
        directPlayable: decision.directPlayable,
        requiredStrategy: decision.strategy,
        transformationPlan: decision.plan,
        drm: declaredDrm,
        requiresEmeDecryption: true,
        explanation: decision.explanation,
        probeLatencyMs: 0,
      };
    }

    if (!this.deps.transcoder.isAvailable()) {
      /**
       * Without ffprobe there is nothing to measure, and guessing is what this
       * engine exists to stop. The stream is attached as-is and the UI is told
       * why — a source that happens to be MP4/H.264/AAC still plays, and one
       * that is not fails with an accurate reason rather than a silent stall.
       */
      return this.unmeasured(
        resolvedUrl,
        transportFromUrl(originUrl, isM3u8, request.isDash),
        'Media components are not installed, so this stream could not be inspected. ' +
          'Install them in Settings to play Matroska, HEVC and Dolby audio sources.'
      );
    }

    /**
     * A measurement we already have is not taken again.
     *
     * Keyed on the *origin* URL rather than the proxied one, because the
     * loopback address is minted per session. The verdict is still computed
     * below from this machine's current capabilities — only the ffprobe round
     * trip is skipped, which is the 1.6-second part.
     */
    // The proxied loopback URL (`/stream/<hex>`) strips the origin's `.mpd` /
    // `.m3u8` path, so derive the manifest hints from `originUrl` before probing.
    const originTransport = transportFromUrl(originUrl, isM3u8, request.isDash);
    const hintM3u8 = Boolean(isM3u8 || originTransport === 'hls');
    const hintDash = Boolean(request.isDash || originTransport === 'dash');
    const store = measurementKey && privateSession === isPrivateSession() ? this.deps.inspections : undefined;
    if (request.refresh && measurementKey) store?.invalidate(measurementKey);
    const remembered = measurementKey ? store?.read(measurementKey) : null;
    const inspection = remembered
      ? { ...remembered, error: undefined, latencyMs: 0, segmentsUnread: false, failure: undefined, recovered: false }
      : await this.inspectWithRetry(resolvedUrl, hintM3u8, hintDash, signal);
    signal?.throwIfAborted();

    // A playlist whose segments could not be read is a guess, not a measurement
    // (see `InspectionResult.segmentsUnread`); keeping it would answer "one
    // language" for this source on every later prepare. A notice passes, too.
    if (!pictureReplaced(inspection.metadata) && current() && !remembered && !inspection.recovered && measurementKey && inspection.metadata &&
        !inspection.segmentsUnread && privateSession === isPrivateSession()) {
      store?.write(
        measurementKey,
        inspection.metadata,
        inspection.transport,
        inspection.drm
      );
    }

    const requiresEme = drmRequiresEme(inspection.drm);

    if (!inspection.metadata) {
      if (requiresEme) {
        const decision = decideStrategy(
          { formatName: inspection.transport, video: null, audio: [], subtitles: [] },
          inspection.transport,
          this.capabilities,
          host,
          inspection.drm,
          this.deps.nativeEngine()
        );
        return {
          resolvedUrl,
          transport: inspection.transport,
          supportsRangeRequests: inspection.transport === 'progressive',
          inspectionStatus: 'skipped',
          metadata: null,
          failure: null,
          directPlayable: decision.directPlayable,
          requiredStrategy: decision.strategy,
          transformationPlan: decision.plan,
          drm: inspection.drm,
          requiresEmeDecryption: true,
          explanation: decision.explanation,
          probeLatencyMs: inspection.latencyMs,
        };
      }

      /**
       * A probe that produced nothing has not said why, and the two reasons need
       * different responses. A dead link is one click — try another source. An
       * undecodable codec is not, and may be worth an external player. Both were
       * previously reported as one sentence offering both guesses, when a single
       * HTTP request answers it: a reported failure turned out to be a plain 404
       * while the message on screen was still speculating about codecs.
       */
      const failure = inspection.failure ?? refusedInProbe(inspection.error) ??
        await this.deps.describeUnreadable(resolvedUrl, signal);
      signal?.throwIfAborted();
      this.deps.diagnostics.record({
        level: 'error',
        stage: 'playback',
        url: redactUrl(originUrl),
        message: failure.reason,
        detail: [inspection.error, failure.status ? `HTTP ${failure.status}` : undefined]
          .filter(Boolean)
          .join(' · ') || undefined,
      });

      /*
       * A stream ffprobe could not read stays with the app: a failed probe is
       * usually the link (a timeout, a refusal), not a format the app cannot
       * play, so the in-app path gets its turn and mpv follows only if it fails
       * on the media. Straight to mpv only when Settings make it the first
       * choice (`aggressive`).
       */
      const native = this.deps.nativeEngine();
      const toMpv =
        !failure.dead && native.available && native.policy === 'aggressive' && !request.avoidNativeEngine;
      return {
        resolvedUrl,
        transport: inspection.transport,
        supportsRangeRequests: false,
        inspectionStatus: 'failed',
        metadata: null,
        failure,
        directPlayable: false,
        // INV-RACE-3: unknown video is never copied.
        requiredStrategy: toMpv ? 'NATIVE_MPV' : 'FULL_TRANSCODE',
        transformationPlan: toMpv
          ? { videoAction: 'none', audioAction: 'none', selectedAudioIndex: -1, containerAction: 'passthrough', subtitleAction: 'ignore' }
          : blindFallbackPlan(host),
        drm: inspection.drm,
        requiresEmeDecryption: false,
        explanation: failure.reason,
        probeLatencyMs: inspection.latencyMs,
      };
    }

    return this.measuredCapability(resolvedUrl, { ...inspection, metadata: inspection.metadata }, host, request);
  }

  private measuredCapability(
    resolvedUrl: string,
    inspection: Pick<InspectionResult, 'transport' | 'drm' | 'latencyMs' | 'segmentsUnread'> & { metadata: MediaMetadata },
    host: HostEncodeCapability,
    request: Pick<PlaybackStreamRequest, 'preferredAudioLanguage' | 'preferredAudioIndex' | 'avoidNativeEngine' | 'hasExternalAudio'>,
  ): SourceCapabilityModel {
    const measured = inspection.metadata;
    const audioOnly = this.compatibility && inspection.transport === 'progressive' &&
      inspection.drm.type === 'none' && !measured.video && measured.audio.length > 0 &&
      /^(mov|mp4|matroska|webm|ogg|flac|mp3|wav|aac|ac3|eac3|aiff|ape|dts)(,|$)/.test(measured.formatName);
    const metadata = audioOnly ? { ...measured, audioOnly: true } : measured;
    // Sound never opens mpv's window: what the app cannot play it converts.
    const soundOnly = !measured.video && measured.audio.length > 0;
    const native = request.avoidNativeEngine || soundOnly ? undefined : this.deps.nativeEngine();
    const baseDecision = decideStrategy(
      metadata,
      inspection.transport,
      this.capabilities,
      host,
      inspection.drm,
      native,
      request.preferredAudioLanguage,
      request.preferredAudioIndex
    );
    // Separate external audio tracks (`ExtractorLink.audioTracks`) cannot stay A/V-synced on a single HTML5 <video>.
    const decision =
      request.hasExternalAudio &&
      native?.available &&
      native.policy !== 'off' &&
      !drmRequiresEme(inspection.drm) &&
      baseDecision.strategy !== 'NATIVE_MPV'
        ? {
            directPlayable: false,
            strategy: 'NATIVE_MPV' as const,
            plan: {
              videoAction: 'none' as const,
              audioAction: 'none' as const,
              selectedAudioIndex: baseDecision.plan.selectedAudioIndex,
              containerAction: 'passthrough' as const,
              subtitleAction: 'ignore' as const,
            },
            explanation:
              'Played by the native engine (mpv) to synchronize the external audio tracks supplied by the provider.',
          }
        : baseDecision;
    if (audioOnly && decision.directPlayable) this.deps.proxy.identifyLocalAudio(resolvedUrl, metadata.formatName);

    return {
      resolvedUrl,
      transport: inspection.transport,
      supportsRangeRequests: inspection.transport === 'progressive' && this.deps.proxy.rangeSupportFor(resolvedUrl) !== 'no',
      inspectionStatus: 'inspected',
      metadata,
      failure: null,
      directPlayable: decision.directPlayable,
      requiredStrategy: decision.strategy,
      transformationPlan: decision.plan,
      drm: inspection.drm,
      requiresEmeDecryption: drmRequiresEme(inspection.drm),
      explanation: decision.explanation,
      probeLatencyMs: inspection.latencyMs,
      ...(inspection.segmentsUnread ? { languagesUnverified: true } : {}),
    };
  }

  /** Share the physical probe, never a viewer's audio or playback decision.
   * Busy origins yield to the existing source ladder instead of queuing more work. */
  private inspectDownload(origin: string, receipt: Receipt, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const slot = this.localSlots.get(origin);
    if (slot ? slot !== receipt || !this.localProbes.has(origin) : this.localSlots.size >= 2) return null;
    return waitForProbe(this.localProbes.run(origin, receipt.key, () => true,
      (_, owner) => this.probeFile(origin, receipt, owner), { signal }), signal);
  }

  private probeFile(origin: string, receipt: Receipt, owner: AbortSignal) {
    this.localSlots.set(origin, receipt);
    const deadline = Date.now() + 5_000;
    const work = (async () => {
      const format = await completedContainer(receipt);
      if (!format || owner.aborted || !receipt.allowed() || Date.now() >= deadline) return null;
      const url = await this.deps.proxy.serveFile(receipt.file,
        stat => receipt.allowed() && fileRevision(stat) === receipt.revision, format.mime);
      const metadata = await this.inspector.inspectCompleted(url, format.demuxer, deadline - Date.now(), owner);
      return metadata && receipt.allowed() ? { url, metadata } : null;
    })().catch(() => null);
    // An unavailable disk can outlive the caller's budget. Keep its slot
    // occupied until it actually drains and never start a late probe.
    let timer: NodeJS.Timeout;
    const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 5_000); });
    const result = Promise.race([work, timeout]);
    void work.then(() => {
      clearTimeout(timer);
      this.localSlots.delete(origin);
    });
    return result;
  }

  private async recoverDownload(request: PlaybackStreamRequest, remote: SourceCapabilityModel, signal?: AbortSignal) {
    const reason = recoveryReason(request, remote);
    if (!reason || !this.deps.completedDownload || isPrivateSession()) return remote;
    // The lease may have refreshed the signed URL or headers during inspection.
    // Only the final request can authorize reuse.
    const route = this.deps.proxy.getTargetRoute(remote.resolvedUrl);
    const source = { url: route?.url ?? request.url, headers: route?.headers ?? request.headers, provider: request.provider };
    const receipt = this.deps.completedDownload(source);
    if (!receipt || !receipt.allowed()) return remote;
    const started = Date.now();
    const local = await this.inspectDownload(new URL(source.url).origin, receipt, signal);
    if (!local || !receipt.allowed()) return remote;
    const capability = this.measuredCapability(local.url, {
      metadata: local.metadata, transport: 'progressive', drm: { type: 'none' },
      latencyMs: remote.probeLatencyMs + Date.now() - started,
    }, await this.hostCapability(), request);
    capability.recovery = reason === 'range' ? 'download-range' : 'download-transport';
    capability.explanation = 'Using the completed download. ' + capability.explanation;
    return capability;
  }

  private conversionTrial(request: PlaybackStreamRequest, model: SourceCapabilityModel) {
    const history = this.deps.inspections?.recoveries;
    if (!history || !request.provider || request.drm || request.preferredAudioIndex !== undefined ||
        model.recovery || !model.metadata || model.transport !== 'progressive' || isPrivateSession()) return;
    try {
      const revision = this.deps.providerRevision?.(request.provider);
      const route = this.deps.proxy.getTargetRoute(model.resolvedUrl);
      if (!revision || !route) return;
      const source = inspectionKey(route.url, route.headers ?? {}, false, false, true);
      if (!source) return;
      const binaries = [this.deps.transcoder.resolveFfmpeg(), this.deps.transcoder.resolveFfprobe()].map(file => {
        if (!file) return null;
        const stat = statSync(file);
        return [file, fileRevision(stat)];
      });
      if (binaries.includes(null)) return;
      const runtime = JSON.stringify([this.deps.appVersion, process.versions.electron, process.platform,
        process.arch, binaries, this.capabilities, this.host]);
      if (!model.metadata.video && !model.metadata.audioOnly) return;
      const key = recoveryKey(source, revision, runtime, model);
      if (key) return history.begin(key, !!model.metadata.video);
    } catch { /* An unavailable runtime or cache leaves the default ladder intact. */ }
  }

  /**
   * The model for a session whose output this process chose.
   *
   * `DIRECT`, because a copy of an H.264 video rung and an AAC audio rung into
   * fragmented MP4 is the one thing every Chromium build decodes. The metadata
   * is stated rather than measured — that is the whole point — and
   * `inspectionStatus: 'skipped'` says so, so nothing downstream mistakes this
   * for a probe that happened to succeed.
   */
  private alreadyConverted(
    url: string,
    outputs: { video: string; audio: string }
  ): SourceCapabilityModel {
    return {
      ...this.unmeasured(
        url,
        'progressive',
        `Muxed by this app from a ${outputs.video} video track and an ${outputs.audio} audio track, so it is played as it is.`
      ),
    };
  }

  private unmeasured(
    resolvedUrl: string,
    transport: MediaTransport,
    explanation: string
  ): SourceCapabilityModel {
    return {
      resolvedUrl,
      transport,
      supportsRangeRequests: transport === 'progressive',
      inspectionStatus: 'skipped',
      metadata: null,
      failure: null,
      directPlayable: true,
      requiredStrategy: transport === 'hls' ? 'HLS_NATIVE' : 'DIRECT',
      transformationPlan: {
        videoAction: 'none',
        audioAction: 'none',
        selectedAudioIndex: -1,
        containerAction: 'passthrough',
        subtitleAction: 'ignore',
      },
      drm: { type: 'none' },
      requiresEmeDecryption: false,
      explanation,
      probeLatencyMs: 0,
    };
  }

  // --- preparation ---------------------------------------------------------

  /**
   * Inspects, decides, and opens whatever the decision calls for.
   *
   * Returns the URL to attach and nothing to do afterwards. The renderer's whole
   * job becomes: ask, wait, attach — which is the shape that removes the race,
   * because there is no longer a moment where the element is playing something
   * the main process has not yet classified.
   */
  public async prepare(request: PlaybackStreamRequest, signal?: AbortSignal): Promise<PlaybackStreamResponse> {
    const startedAt = Date.now();
    const allowRecovery = this.compatibility && !isPrivateSession();
    let capability = await this.inspect(request, signal);
    signal?.throwIfAborted();
    const rendererLostRange = !capability.failure && !capability.supportsRangeRequests;
    if (allowRecovery) capability = await this.recoverDownload(request, capability, signal);
    signal?.throwIfAborted();
    // A direct renderer retry that gained seeking can use the measured file.
    // When the first preparation already used the file, preserve the ordinary
    // forced engine change so a failing local decoder does not loop.
    const force = request.force && !(rendererLostRange && capability.recovery && !request.avoidNativeEngine);

    const system = capability.drm.type;
    if ((system === 'widevine' || system === 'playready') && this.deps.protectedPlayer && this.capabilities?.eme?.[system] !== true) {
      const player = await this.deps.protectedPlayer(system);
      signal?.throwIfAborted();
      if (!player.ok) {
        this.record(request, capability, capability.requiredStrategy, startedAt, { stage: 'renderer', message: player.error });
        return { ok: false, error: player.error, playbackUrl: '', sessionId: '', capability, subtitles: [] };
      }
      capability = {
        ...capability,
        requiredStrategy: 'PROTECTED',
        directPlayable: false,
        explanation: `${system === 'widevine' ? 'Widevine' : 'PlayReady'}-protected: opened with the module in ` +
          'Microsoft Edge WebView2, which gets its licence from the stream’s own licence server.',
      };
    }

    /*
     * A film whose ClearKey we hold is the exception: FFmpeg can open it too.
     * Refused by the built-in player (packaged in a way Chromium does not read),
     * it used to end here with the key in hand. It showed on Windows first,
     * where the window has HEVC and so tries such a film itself.
     */
    const filmKeys = capability.transport === 'progressive' && this.deps.transcoder.isAvailable()
      ? decryptableClearKeys(capability.drm)
      : null;
    if (force && capability.requiresEmeDecryption && !filmKeys) {
      const error = 'The protected stream could not be played. ' + capability.explanation;
      this.record(request, capability, capability.requiredStrategy, startedAt, { stage: 'renderer', message: error });
      return { ok: false, error, playbackUrl: '', sessionId: '', capability, subtitles: [] };
    }

    /**
     * The forced pass, and the reason it does not consult the capability model.
     *
     * It runs precisely when the model has already been disproved: inspection
     * said this would play, the element disagreed, and the only remaining move
     * that is *guaranteed* to produce something decodable is a re-encode. The
     * previous implementation guessed here from the URL string — `x265`,
     * `10bit`, `hevc` — which is a guess about a filename a scraper produced.
     */
    /**
     * The forced pass is the *best* case for the native engine, and it was the
     * one place that never asked it.
     *
     * `decideStrategy` routes to mpv through `shouldRouteToNativeEngine`, but
     * this path bypasses the decision entirely and hard-set `FULL_TRANSCODE` —
     * so the exact situation the engine exists for, "the browser could not play
     * this", was the situation guaranteed to be answered by a software
     * re-encode instead. Measured on MovieBox's DASH: an `hev1` 1080p stream
     * probes as `dash`/`hevc`, is remuxed, fails in the element, and comes back
     * here to be re-encoded frame by frame — while mpv opens the same URL and
     * plays it with `d3d11va` in about a second.
     *
     * mpv carries its own FFmpeg and the platform's hardware decoders, so
     * whatever bitstream defeated the element is very likely ordinary to it. If
     * it is not available, or the policy is `off`, the re-encode is still there.
     *
     * Only after the in-app player has had its turn: a provider's name asking
     * for VLC ("Castle TV (Use VLC)") is not a reason to skip it. The app plays
     * first; mpv is for what it cannot play, or when Settings make it default.
     */
    const trial = force && allowRecovery ? this.conversionTrial(request, capability) : undefined;
    const native = force ? this.deps.nativeEngine() : undefined;
    const preferConversion = trial?.proven && native?.available && native.policy === 'auto' &&
      !request.avoidNativeEngine && this.deps.transcoder.isAvailable();
    const forcedToNative =
      force &&
      // "Play in this window" on the native engine: the one request that must
      // never be answered with mpv again.
      !request.avoidNativeEngine &&
      capability.requiredStrategy !== 'EME_NATIVE' &&
      !capability.requiresEmeDecryption &&
      native?.available && native.policy !== 'off' && !preferConversion;

    const basePlan =
      force && !forcedToNative
        ? capability.metadata && !capability.metadata.video && capability.metadata.audio.length > 0
          ? audioFilePlan(capability.transformationPlan.selectedAudioIndex)
          : blindFallbackPlan(await this.hostCapability(), capability.transformationPlan.selectedAudioIndex)
        : capability.transformationPlan;
    const plan = force && filmKeys ? { ...basePlan, decryptionKeys: filmKeys } : basePlan;
    const strategy = forcedToNative
      ? 'NATIVE_MPV'
      : force
        ? plan.audioOnly ? 'AUDIO_TRANSCODE' : 'FULL_TRANSCODE'
        : capability.requiredStrategy;

    /**
     * The model the renderer is handed has to agree with the decision.
     *
     * `requiredStrategy` is what `VideoPlayer` reads to decide between the
     * `<video>` element and `mpv:open`. Returning the pre-force model here would
     * send the URL back to the element that has just failed on it, and the
     * element would fail again and force again — the retry ladder spinning on a
     * source the native engine was ready to play.
     */
    const inspected = capability;
    if (forcedToNative) {
      capability = {
        ...capability, requiredStrategy: 'NATIVE_MPV', directPlayable: false,
        explanation: insteadOf('Opened in mpv', capability, 'NATIVE_MPV'),
      };
    } else if (force) {
      /*
       * The re-encode was chosen, so the model must say so. Left as the
       * decision's own strategy — `NATIVE_MPV` for a stream it had routed to
       * mpv — the renderer would hand the URL back to mpv while a conversion
       * session sat unused: "Play in this window" did nothing.
       */
      capability = {
        ...capability, requiredStrategy: strategy, directPlayable: false, transformationPlan: plan,
        explanation: insteadOf(plan.audioOnly ? 'Converted as sound only' : 'Fully re-encoded', capability, strategy),
      };
      if (preferConversion) capability.verifiedRetry = true;
    }

    /**
     * A dead link is reported now rather than discovered by ffmpeg.
     *
     * The source answered 404 or 403 to a one-byte range request, so there is
     * nothing to convert and no decoder that would help. Opening a conversion
     * anyway costs the ffmpeg startup, the pipe, and the wait for the element to
     * give up — and PRD-38's acceptance criterion for the mirror ladder is that
     * the next candidate starts within 1.5 seconds. Expired signed URLs from
     * Cloudflare Workers and Googleusercontent are the routine case here, and
     * the session above this one still holds the query that can regenerate one.
     */
    if (capability.failure?.dead) {
      this.record(request, capability, strategy, startedAt, {
        stage: 'proxy',
        message: capability.failure.reason,
      });
      return {
        ok: false,
        error: capability.failure.reason,
        playbackUrl: '',
        sessionId: '',
        capability,
        subtitles: [],
      };
    }

    /**
     * Nothing is opened for the native engine either.
     *
     * mpv demuxes and decodes the source itself, so there is no transcode
     * session and no loopback stream to create — only the proxied URL, which
     * already carries the provider's `Referer`. The renderer sees
     * `requiredStrategy === 'NATIVE_MPV'` and hands that URL to `mpv:open`
     * instead of assigning it to the `<video>` element.
     */
    if (
      strategy === 'DIRECT' ||
      strategy === 'HLS_NATIVE' ||
      strategy === 'DASH_NATIVE' ||
      strategy === 'EME_NATIVE' ||
      strategy === 'PROTECTED' ||
      strategy === 'NATIVE_MPV'
    ) {
      const sessionMatch = capability.resolvedUrl.match(/\/media\/([^/?#]+)/);
      const sessionId = sessionMatch ? sessionMatch[1] : '';
      const telemetryId = this.record(request, capability, strategy, startedAt, undefined, sessionId);
      return {
        ok: true,
        playbackUrl: capability.resolvedUrl,
        sessionId,
        telemetryId,
        capability,
        subtitles: [],
      };
    }

    if (!this.deps.transcoder.isAvailable()) {
      this.record(request, capability, strategy, startedAt, {
        stage: 'ffmpeg',
        message: 'media components missing',
      });
      return {
        ok: false,
        needsComponents: true,
        error:
          'This stream needs conversion to play here, and the media components are not ' +
          'installed. Install them in Settings → Help.',
        playbackUrl: capability.resolvedUrl,
        sessionId: '',
        capability,
        subtitles: [],
      };
    }

    signal?.throwIfAborted();
    const streamUrl = await this.deps.transcoder.createSession(
      capability.resolvedUrl,
      plan,
      capability.transport,
      // Learned by the probe, which went through the same route.
      { sequentialInput: this.deps.proxy.rangeSupportFor(capability.resolvedUrl) === 'no' }
    );
    if (signal?.aborted) {
      if (streamUrl) this.deps.transcoder.closeSession(streamUrl.split('/').pop()!);
      signal.throwIfAborted();
    }
    if (!streamUrl) {
      if (preferConversion) {
        // A hint may reorder existing choices but cannot consume the fallback.
        capability = {
          ...inspected, requiredStrategy: 'NATIVE_MPV', directPlayable: false,
          explanation: insteadOf('Opened in mpv', inspected, 'NATIVE_MPV'),
        };
        const telemetryId = this.record(request, capability, 'NATIVE_MPV', startedAt);
        return { ok: true, playbackUrl: capability.resolvedUrl, sessionId: '', telemetryId, capability, subtitles: [] };
      }
      this.record(request, capability, strategy, startedAt, {
        stage: 'ffmpeg',
        message: 'transcode session could not be opened',
      });
      return {
        ok: false,
        error: 'The conversion pipeline could not be started for this stream.',
        playbackUrl: capability.resolvedUrl,
        sessionId: '',
        capability,
        subtitles: [],
      };
    }

    const sessionId = streamUrl.split('/').pop() ?? '';
    this.sessionTracks.set(sessionId, capability.metadata?.audio ?? []);
    const telemetryId = this.record(request, capability, strategy, startedAt, undefined, sessionId);
    const observe = trial && this.deps.inspections?.recoveries.watch(telemetryId, trial);
    return {
      ok: true,
      ...(observe ? { observeRecovery: true } : {}),
      playbackUrl: streamUrl,
      sessionId,
      telemetryId,
      capability,
      subtitles: this.subtitleTracks(sessionId, capability),
    };
  }

  /**
   * Embedded text subtitle tracks, as loopback WebVTT URLs.
   *
   * Only offered on a session that already exists, because extraction reads the
   * source through the same ffmpeg the session opened. Bitmap tracks (PGS, DVB,
   * VOBSUB) are pictures rather than text and are deliberately not listed: an
   * empty WebVTT file named "English" is worse than no track at all, because it
   * looks like broken subtitles rather than absent ones.
   */
  private subtitleTracks(
    sessionId: string,
    capability: SourceCapabilityModel
  ): EmbeddedSubtitleTrack[] {
    if (capability.transformationPlan.subtitleAction !== 'extract_webvtt') return [];
    const tracks: EmbeddedSubtitleTrack[] = [];
    for (const sub of capability.metadata?.subtitles ?? []) {
      if (!isTextSubtitle(sub.codec)) continue;
      const url = this.deps.transcoder.subtitleUrl(sessionId, sub.index);
      if (!url) continue;
      const language = sub.language && sub.language !== 'und' ? sub.language.toUpperCase() : null;
      tracks.push({
        index: sub.index,
        language: sub.language,
        label: [sub.title || language || `Track ${sub.index + 1}`, sub.isForced ? '(forced)' : '']
          .filter(Boolean)
          .join(' ') + ' — embedded',
        url,
      });
    }
    return tracks;
  }

  /**
   * Switches audio track on a live session, resuming where the viewer was.
   *
   * The element only ever receives the one track mapped for it, so switching
   * means restarting ffmpeg with a different `-map` — the returned URL carries
   * the seek so playback resumes rather than starting over, which is the
   * difference between a track switch and losing your place in a film.
   */
  public switchAudio(
    sessionId: string,
    audioIndex: number,
    positionSeconds: number
  ): { ok: boolean; url?: string; error?: string } {
    const plan = this.deps.transcoder.planFor(sessionId);
    if (!plan) return { ok: false, error: 'That playback session is no longer open.' };

    /**
     * The plan is re-derived, not just re-indexed.
     *
     * The new track may need transcoding where the old one was copied — picking
     * a 6-channel AC-3 dub under a plan built for stereo AAC makes ffmpeg refuse
     * to write the header at all. See `planForAudioTrack`.
     */
    const track = this.sessionTracks
      .get(sessionId)
      ?.find((candidate) => candidate.index === audioIndex);
    this.deps.transcoder.updatePlan(sessionId, planForAudioTrack(plan, track));

    const url = this.deps.transcoder.streamUrl(sessionId);
    if (!url) return { ok: false, error: 'That playback session is no longer open.' };

    const at = Math.max(0, Math.floor(positionSeconds));
    return { ok: true, url: `${url}?t=${at}` };
  }

  public close(sessionId: string): void {
    if (!sessionId) return;
    this.finishTelemetry(sessionId, 'user-abort');
    this.sessionTracks.delete(sessionId);
    this.deps.transcoder.closeSession(sessionId);
  }

  // --- telemetry -----------------------------------------------------------

  private record(
    request: PlaybackStreamRequest,
    capability: SourceCapabilityModel,
    strategy: PlaybackDiagnosticEvent['selectedStrategy'],
    startedAt: number,
    error?: { stage: PlaybackDiagnosticEvent['errorStage']; message: string },
    sessionId = ''
  ): string {
    const video = capability.metadata?.video;
    const audio = capability.metadata?.audio.find(
      (track) => track.index === capability.transformationPlan.selectedAudioIndex
    );

    /**
     * The structured mirror of this event.
     *
     * Emitted here rather than at each `return` because `record` is the one
     * place every outcome of `prepare` passes through — success, dead link,
     * missing transcoder, every strategy. Instrumenting the returns instead
     * would mean six call sites and, reliably, a seventh added later without
     * one.
     */
    log.write(error ? 'warn' : 'info', 'playback_prepared', {
      url: request.url,
      provider: request.provider,
      engine: strategy === 'NATIVE_MPV' ? 'mpv' : strategy === 'PROTECTED' ? 'webview2' : strategy === 'DIRECT' ? 'element' : 'ffmpeg',
      operation: 'prepare',
      status: error ? 'failed' : 'ok',
      strategy,
      container: capability.metadata?.formatName ?? capability.transport,
      videoCodec: capability.metadata?.video?.codec,
      videoBitDepth: capability.metadata?.video?.bitDepth,
      audioCodec: audio?.codec,
      audioChannels: audio?.channels,
      directPlayable: capability.directPlayable,
      probeLatencyMs: capability.probeLatencyMs,
      durationMs: Date.now() - startedAt,
      errorStage: error?.stage,
      error: error?.message,
    });

    const event: PlaybackDiagnosticEvent = {
      ...(capability.verifiedRetry ? { verifiedRetry: true } : {}),
      ...(capability.recovery ? { recovery: capability.recovery } : {}),
      timestamp: new Date().toISOString(),
      sessionId: String(this.nextSession++),
      sourceUrl: redactUrl(request.url),
      provider: request.provider,
      container: capability.metadata?.formatName ?? capability.transport,
      videoCodec: video?.codec ?? 'unknown',
      videoProfile: video?.profile,
      videoBitDepth: video?.bitDepth ?? 0,
      resolution: video ? `${video.width}x${video.height}` : 'unknown',
      audioCodec: audio?.codec ?? 'none',
      audioChannels: audio?.channels ?? 0,
      directPlayable: capability.directPlayable,
      selectedStrategy: strategy,
      hardwareAccelerator: capability.transformationPlan.hardwareAccelerator ?? 'none',
      probeLatencyMs: capability.probeLatencyMs,
      startupLatencyMs: Date.now() - startedAt,
      errorStage: error?.stage,
      errorMessage: error?.message,
    };

    for (const key of [...this.openTelemetry.keys()]) this.finishTelemetry(key, 'engine-switch');
    const telemetry = sessionTelemetry({
      recovery: capability.recovery,
      sessionId: sessionId || `prepare-${event.sessionId}`,
      url: request.url,
      strategy,
      transport: capability.transport,
      container: event.container,
      probeError: capability.failure?.reason ?? null,
      probeLatencyMs: capability.probeLatencyMs,
      totalMs: Date.now() - startedAt,
      appVersion: this.deps.appVersion ?? 'unknown',
      hevcSupported: this.capabilities?.video.hevc === true,
      fatalError: error?.message ?? null,
    });
    if (error) this.telemetry.record(telemetry);
    else this.openTelemetry.set(telemetry.sessionId, telemetry);
    this.recordDiagnostics(request, capability, strategy, event, error);
    return telemetry.sessionId;
  }

  private recordDiagnostics(
    request: PlaybackStreamRequest,
    capability: SourceCapabilityModel,
    strategy: PlaybackDiagnosticEvent['selectedStrategy'],
    event: PlaybackDiagnosticEvent,
    error?: { stage: PlaybackDiagnosticEvent['errorStage']; message: string }
  ): void {

    // Bounded: this is playback exhaust, and an app left open for days would
    // otherwise accumulate one record per source it ever considered.
    this.events.push(event);
    if (this.events.length > 200) this.events.splice(0, this.events.length - 200);

    /**
     * Anything but a direct play is worth a diagnostics line.
     *
     * The tuple is what makes a playback failure reproducible — which provider,
     * which container, which codecs, which strategy — and it is exactly what a
     * reporter cannot supply afterwards, because by then the stream is gone.
     */
    if (strategy !== 'DIRECT' || error || capability.recovery) {
      this.deps.diagnostics.record({
        level: error ? 'error' : 'info',
        stage: 'playback',
        url: event.sourceUrl,
        source: request.provider,
        message: error
          ? `${error.message} (${strategy})`
          : `${strategy}: ${capability.explanation}`,
        detail:
          `container=${event.container} video=${event.videoCodec}` +
          `${event.videoBitDepth > 8 ? `/${event.videoBitDepth}-bit` : ''}@${event.resolution} ` +
          `audio=${event.audioCodec}/${event.audioChannels}ch ` +
          `encoder=${event.hardwareAccelerator} probe=${event.probeLatencyMs}ms`,
      });
    }
  }
}
