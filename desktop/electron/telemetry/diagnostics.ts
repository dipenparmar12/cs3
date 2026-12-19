import { randomBytes } from 'node:crypto';
import type { LogRecord } from '../logging/logger.ts';
import type { RendererFailure } from '../../src/types/telemetry.ts';
import type { Telemetry } from './telemetry.ts';

type Failure = RendererFailure | 'uncaught_exception' | 'unhandled_rejection' | 'renderer_crash' |
  'subprocess_crash' | 'startup_failed' | 'ipc_rejected' | 'datastore_write_failed' | 'sidecar_crashed' |
  'update_install_failed' | 'runtime_provision_failed';
type FailureMeta = {
  errorName?: unknown;
  errorCode?: unknown;
  channel?: unknown;
};
type Timing = 'startup.interactive' | 'startup.first_paint' | 'startup.blocked' | `ipc.${string}`;
type Sdk = typeof import('@sentry/electron/main');
type Config = {
  dsn?: string;
  release: string;
  environment: string;
  build: string;
  sampleRate: number;
  errorSampleRate: number;
  loadSdk?: () => Promise<Sdk | undefined>;
};

const knownBreadcrumbs = new Set(['session_started', 'startup_complete', 'ready', 'shutdown']);
/** The same failure is reported this often per app run; Sentry already groups the rest into one issue. */
export const repeatsPerRun = 3;
const trackedPerRun = 500;

/**
 * Each platform's build has its own bundles, and its own source maps in Sentry
 * (release.yml uploads them under this name). Shared with the upload step.
 */
export function sentryDist(build: string, platform: string = process.platform, arch: string = process.arch): string {
  return `${build}.${platform}-${arch}`;
}

function safeToken(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === 'string' && pattern.test(value) ? value : undefined;
}

/** Stack transport uses only local app source coordinates and shipped asset names. */
export function appStack(raw: unknown) {
  if (typeof raw !== 'string') return [];
  return raw.slice(0, 12_000).split('\n').flatMap((line) => {
    const match = /^\s*at (?:.+?\s+\()?(.+?):(\d{1,8}):(\d{1,8})\)?$/.exec(line);
    if (!match) return [];
    const file = match[1].replaceAll('\\', '/');
    const asset = /^(?:file:\/\/\/|[a-z]:\/|\/)[^?#]*\/(dist-electron\/(?:main|preload)\.(?:c?js)|dist\/assets\/[\w.-]+\.js)$/i.exec(file);
    const dev = /^http:\/\/(?:localhost|127\.0\.0\.1):\d{1,5}\/(src\/(?:[a-z0-9_-]+\/)*[a-z0-9_.-]+\.tsx?)(?:\?t=\d+)?$/i.exec(file);
    const relative = asset?.[1] ?? dev?.[1];
    if (!relative || relative.length > 140 || relative.includes('..')) return [];
    return [{ filename: `app:///${relative}`, lineno: Number(match[2]), colno: Number(match[3]), in_app: true }];
  }).slice(0, 16).reverse();
}

/**
 * Where a stack with no app frames came from, as one word and never a path.
 *
 * Without it, every renderer failure whose top frame is outside the app's own
 * bundles (Chromium, Electron, a page, a worker) lands in one issue with no
 * stack and nothing to go on.
 */
export type StackOrigin = 'app' | 'none' | 'native' | 'node' | 'extension' | 'web' | 'other';
export function stackOrigin(raw: unknown): StackOrigin {
  if (typeof raw !== 'string') return 'none';
  const top = raw.slice(0, 12_000).split('\n').find((line) => /^\s*at /.test(line));
  if (!top) return 'none';
  if (appStack(raw).length) return 'app';
  if (/\bnode:|electron\/js2c/.test(top)) return 'node';
  if (/\b(?:chrome-extension|devtools|chrome):\/\//.test(top)) return 'extension';
  if (/\b(?:https?:\/\/|blob:)/.test(top)) return 'web';
  if (!/:\d{1,8}:\d{1,8}\)?\s*$/.test(top)) return 'native';
  return 'other';
}

export class Diagnostics {
  private readonly telemetry: Telemetry;
  private readonly config: Config;
  private sdk?: Promise<Sdk | undefined>;
  private readonly requests = new Set<{ kind: 'errors' | 'performance'; controller: AbortController }>();
  private readonly seen = new Map<string, number>();
  private readonly runCounts = new Map<string, number>();
  private breadcrumbs: { category: string; message: string; timestamp: number }[] = [];
  private minute = 0;
  private reports = 0;

  constructor(telemetry: Telemetry, config: Config) {
    this.telemetry = telemetry;
    this.config = config;
  }

  log(record: LogRecord): void {
    if (record.scope === 'runtime' && record.event === 'sidecar_crashed') {
      void this.report('sidecar_crashed', 'runtime');
    }
    if (record.scope === 'runtime' && record.event === 'dependency_install_exception') {
      void this.report('runtime_provision_failed', 'runtime');
    }
    if (record.scope === 'app' && record.event === 'datastore_write_failed') {
      void this.report('datastore_write_failed', 'storage');
    }
    if (record.scope === 'app' && knownBreadcrumbs.has(record.event) && this.telemetry.permits('errors')) {
      this.breadcrumbs = [...this.breadcrumbs.slice(-7), {
        category: 'app', message: record.event, timestamp: record.t / 1000,
      }];
    }
  }

  discardPending(): void {
    for (const request of this.requests) {
      if (!this.telemetry.permits(request.kind)) request.controller.abort();
    }
    if (!this.telemetry.permits('errors')) this.breadcrumbs = [];
  }

  clearContext(): void {
    for (const request of this.requests) request.controller.abort();
    this.breadcrumbs = [];
  }

  async flush(timeoutMs = 1500): Promise<boolean> {
    if (!this.sdk) return true;
    try {
      const sdk = await Promise.race([
        this.sdk,
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), timeoutMs)),
      ]);
      if (!sdk) return false;
      return await sdk.flush(timeoutMs);
    } catch {
      return false;
    }
  }

  report(operation: Failure, module: 'main' | 'renderer' | 'runtime' | 'storage' | 'updates' | 'ipc',
    stack?: unknown, level: 'error' | 'fatal' = 'error', meta?: FailureMeta): Promise<string | undefined> {
    if (!this.telemetry.permits('errors')) return Promise.resolve(undefined);
    const frames = appStack(stack);
    const site = frames.at(-1);
    const errorName = safeToken(meta?.errorName, /^[A-Za-z][A-Za-z0-9_]{0,47}$/) ?? 'CS3Error';
    const errorCode = safeToken(meta?.errorCode, /^[A-Z][A-Z0-9_]{1,31}$/);
    const channel = safeToken(meta?.channel, /^[a-zA-Z0-9]+:[a-zA-Z0-9_-]{1,48}$/);
    const origin = stackOrigin(stack);
    // With no app frame to group on, the error's class and where it came from tell failures apart.
    const key = site
      ? `${operation}:${channel ?? ''}:${site.filename}:${site.lineno}:${site.colno}`
      : `${operation}:${channel ?? ''}:${errorName}:${origin}`;
    const now = Date.now();
    if (now - this.minute >= 60_000) {
      this.minute = now;
      this.reports = 0;
      this.seen.clear();
    }
    const runCount = this.runCounts.get(key) ?? 0;
    if (this.seen.has(key) || runCount >= repeatsPerRun || this.reports >= (level === 'fatal' ? 12 : 8) ||
      (!this.runCounts.has(key) && this.runCounts.size >= trackedPerRun) ||
      (level !== 'fatal' && Math.random() >= this.config.errorSampleRate)) return Promise.resolve(undefined);
    this.seen.set(key, now);
    this.runCounts.set(key, runCount + 1);
    this.reports++;
    const epoch = this.telemetry.epoch;
    return this.client().then(async (sdk) => {
      if (!sdk || epoch !== this.telemetry.epoch || !this.telemetry.permits('errors')) return;
      const value = channel ? `CS3 ${operation} (${channel})` : `CS3 ${operation}`;
      const id = sdk.captureEvent({
        level, timestamp: now / 1000,
        exception: { values: [{ type: errorName, value,
          mechanism: { type: operation, handled: !['uncaught_exception', 'unhandled_rejection',
            'renderer_exception', 'renderer_rejection', 'renderer_crash', 'subprocess_crash'].includes(operation) },
          ...(frames.length ? { stacktrace: { frames } } : {}),
        }] },
        fingerprint: [key], breadcrumbs: [...this.breadcrumbs],
        tags: { module, operation, platform: process.platform, architecture: process.arch,
          build: this.config.build, stack_origin: origin,
          ...(channel ? { ipc_channel: channel } : {}),
          ...(errorCode ? { error_code: errorCode } : {}),
        },
        contexts: { runtime: { name: 'Electron', version: process.versions.electron,
          node: process.versions.node, uptime_seconds: Math.floor(process.uptime()) } },
      });
      return id;
    }).catch(() => undefined);
  }

  timing(name: Timing, duration: number): void {
    if (!this.telemetry.permits('performance') || duration <= 0 || duration > 3_600_000 ||
      Math.random() >= this.config.sampleRate) return;
    const epoch = this.telemetry.epoch;
    const end = Date.now() / 1000;
    void this.client().then((sdk) => {
      if (!sdk || epoch !== this.telemetry.epoch || !this.telemetry.permits('performance')) return;
      sdk.captureEvent({
        type: 'transaction', transaction: name, start_timestamp: end - duration / 1000, timestamp: end,
        contexts: { trace: { trace_id: randomBytes(16).toString('hex'),
          span_id: randomBytes(8).toString('hex'), op: name.startsWith('ipc.') ? 'ipc' : 'app.startup' } },
        tags: { platform: process.platform, architecture: process.arch, build: this.config.build },
        spans: [],
      });
    }).catch(() => undefined);
  }

  private client(): Promise<Sdk | undefined> {
    if (!this.config.dsn) return Promise.resolve(undefined);
    this.sdk ??= (this.config.loadSdk ? this.config.loadSdk() : import('@sentry/electron/main')).then((sdk) => {
      if (!sdk) return undefined;
      sdk.init({
        dsn: this.config.dsn, release: this.config.release, environment: this.config.environment,
        dist: sentryDist(this.config.build),
        defaultIntegrations: false, ipcMode: 0 as import('@sentry/electron/main').IPCMode,
        dataCollection: { userInfo: false }, enableOpenTelemetrySetup: false, traceLifecycle: 'static',
        sendClientReports: false, maxBreadcrumbs: 8,
        beforeSend: (event) => this.telemetry.permits('errors') ? event : null,
        beforeSendTransaction: (event) => this.telemetry.permits('performance') ? event : null,
        transport: (options) => sdk.createTransport({ ...options, bufferSize: 12 }, async ({ body }) => {
          const serialized = typeof body === 'string' ? body : Buffer.from(body).toString('utf8');
          const headerLine = serialized.split('\n', 2)[1];
          let type: unknown;
          try { type = headerLine ? JSON.parse(headerLine)?.type : undefined; } catch { type = undefined; }
          if (type !== 'event' && type !== 'transaction') return { statusCode: 200 };
          const kind = type === 'transaction' ? 'performance' : 'errors';
          if (!this.telemetry.permits(kind) || Buffer.byteLength(serialized, 'utf8') > 32_000) return { statusCode: 200 };
          const controller = new AbortController();
          const request = { kind, controller } as const;
          this.requests.add(request);
          try {
            const response = await fetch(options.url, { method: 'POST', redirect: 'error',
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]),
              headers: { ...options.headers, 'Content-Type': 'application/x-sentry-envelope' },
              body: serialized,
            });
            void response.body?.cancel().catch(() => undefined);
            return { statusCode: response.status, headers: {
              'retry-after': response.headers.get('retry-after'),
              'x-sentry-rate-limits': response.headers.get('x-sentry-rate-limits'),
            } };
          } finally {
            this.requests.delete(request);
          }
        }),
      });
      return sdk;
    }).catch(() => undefined);
    return this.sdk;
  }
}
