import { randomUUID } from 'node:crypto';
import {
  maxAnalyticsBatch, telemetryConsentKeys, telemetryScreens,
  type DesktopEvent, type DesktopEventName, type TelemetryConsent, type TelemetryOperation,
  type TelemetryScreen, type TelemetrySettings,
} from '../../src/types/telemetry.ts';

type Store = {
  getString(key: string): string;
  setString(key: string, value: string): void;
};

const consentKey = 'telemetry_consent';
const identityKey = 'telemetry_client_id';
const versionKey = 'telemetry_last_launch_version';
const batchLifetime = 60 * 60 * 1000;
const sessionTimeout = 30 * 60 * 1000;
export const analyticsInterval = 15_000;

const operations = new Map<string, TelemetryOperation>([
  ['search:start', 'search_request'], ['search:cancel', 'search_cancel'],
  ['playback:start', 'playback_request'], ['download:request', 'download_request'],
  ['download:resume', 'download_retry'], ['runtime:repair', 'runtime_repair'],
  ['appUpdate:check', 'update_check'], ['appUpdate:download', 'update_download'],
  ['appUpdate:install', 'update_install'], ['regions:set', 'region_setup'],
]);

export function telemetryOperation(channel: string): TelemetryOperation | undefined {
  return operations.get(channel);
}

type Options = {
  store: Store;
  isPrivate: () => boolean;
  request?: typeof fetch;
  analyticsUrl?: string;
  diagnosticsConfigured: boolean;
  version: string;
  channel: DesktopEvent['params']['release_channel'];
  platform: DesktopEvent['params']['platform'];
  distribution?: DesktopEvent['params']['distribution_channel'];
};

export class Telemetry {
  readonly available: TelemetryConsent;
  private readonly options: Options;
  private readonly consent: TelemetryConsent = { errors: false, usage: false, performance: false };
  private analytics: AbortController | undefined;
  private queued: DesktopEvent[] = [];
  private nextSend = 0;
  private failures = 0;
  private session = 0;
  private lastActive = 0;
  private screen: TelemetryScreen | undefined;
  private engagedAt = 0;
  private launchRecorded = false;
  private closed = false;
  private privacyEpoch = 0;

  constructor(options: Options) {
    this.options = options;
    this.available = {
      errors: options.diagnosticsConfigured, performance: options.diagnosticsConfigured,
      usage: Boolean(options.analyticsUrl),
    };
    try {
      const raw = options.store.getString(consentKey);
      if (!raw) {
        // No saved preference: share every service this build has configured.
        for (const key of telemetryConsentKeys) this.consent[key] = this.available[key];
        return;
      }
      const saved = JSON.parse(raw);
      for (const key of telemetryConsentKeys) this.consent[key] = saved?.[key] === true;
    } catch {
      // Damaged preferences fall back to the same defaults as a fresh install.
      for (const key of telemetryConsentKeys) this.consent[key] = this.available[key];
    }
  }

  settings(): TelemetrySettings {
    return { consent: { ...this.consent }, available: { ...this.available } };
  }

  permits(kind: keyof TelemetryConsent): boolean {
    return !this.closed && this.available[kind] && this.consent[kind] && !this.options.isPrivate();
  }

  updateConsent(key: unknown, enabled: unknown): TelemetrySettings {
    const preference = telemetryConsentKeys.find((candidate) => candidate === key);
    if (!preference || typeof enabled !== 'boolean') return this.settings();
    this.consent[preference] = enabled;
    if (preference === 'usage' && !enabled) this.pauseUsage();
    this.options.store.setString(consentKey, JSON.stringify(this.consent));
    return this.settings();
  }

  resetIdentity(): TelemetrySettings {
    this.pauseUsage();
    this.options.store.setString(identityKey, '');
    this.options.store.setString(versionKey, '');
    this.launchRecorded = false;
    return this.settings();
  }

  privacyChanged(): void {
    this.privacyEpoch++;
    this.pauseUsage();
  }

  get epoch(): number { return this.privacyEpoch; }

  close(): void {
    this.closed = true;
    this.privacyChanged();
  }

  screenViewed(value: unknown, active: boolean, now = Date.now()): void {
    if (!this.permits('usage')) return;
    const next = telemetryScreens.find((screen) => screen === value);
    if (!next || this.screen === next) return;
    this.activity(active, now);
    this.screen = next;
    if (active) this.record('desktop_screen_view', { screen_name: next }, now);
  }

  /** Main supplies focus and OS idle. Gaps cannot count as engagement after suspend. */
  activity(active: boolean, now = Date.now()): void {
    if (!this.permits('usage')) {
      if (this.queued.length || this.session || this.analytics) this.pauseUsage();
      return;
    }
    const duration = now - this.engagedAt;
    if (!active) {
      this.engagedAt = 0;
      return;
    }
    const resumed = !this.engagedAt || now - this.lastActive >= sessionTimeout;
    this.engagedAt = now;
    if (this.screen && resumed) this.record('desktop_screen_view', { screen_name: this.screen }, now);
    if (this.screen && !resumed && duration > 0 && duration <= analyticsInterval * 2) {
      this.record('desktop_screen_engagement', {
        screen_name: this.screen, engagement_time_msec: duration,
      }, now);
    }
    this.lastActive = now;
  }

  operation(name: DesktopEventName, operation: TelemetryOperation, duration?: number): void {
    this.record(name, {
      operation_type: operation,
      ...(duration === undefined ? {} : { duration_ms: Math.min(3_600_000, Math.round(duration)) }),
    });
  }

  async flush(now = Date.now()): Promise<void> {
    if (this.analytics || !this.permits('usage') || now < this.nextSend) return;
    this.queued = this.queued.filter(({ params }) => now - params.timestamp_micros / 1000 <= batchLifetime);
    const batch = this.queued.splice(0, maxAnalyticsBatch);
    if (!batch.length) return;
    const controller = new AbortController();
    this.analytics = controller;
    try {
      const request = this.options.request ?? fetch;
      const endpoint = this.options.analyticsUrl!;
      const googleScript = new URL(endpoint).hostname === 'script.google.com';
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]);
      const response = await request(endpoint, {
        method: 'POST', redirect: googleScript ? 'manual' : 'error', headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ client_id: this.identity(), events: batch }),
      });
      void response.body?.cancel().catch(() => undefined);
      if (googleScript) {
        // ContentService returns a one-use Google URL. Follow only with an empty GET.
        const location = new URL(response.headers.get('location') ?? '');
        if (response.status !== 302 || location.origin !== 'https://script.googleusercontent.com') {
          throw new Error('Unexpected relay response');
        }
        const receipt = await request(location, { signal, redirect: 'error' });
        if (!receipt.ok || (await receipt.text()).trim() !== 'ok') throw new Error('Relay did not accept batch');
      }
      if (response.status === 429 || response.status >= 500) throw new Error('Temporary relay failure');
      this.failures = 0;
    } catch {
      if (controller.signal.aborted || !this.permits('usage')) return;
      this.failures++;
      if (this.failures < 4) this.queued = [...batch, ...this.queued].slice(0, 100);
      this.nextSend = now + Math.min(300_000, 15_000 * 2 ** Math.min(this.failures, 5));
    } finally {
      if (this.analytics === controller) this.analytics = undefined;
    }
  }

  private pauseUsage(): void {
    this.screen = undefined;
    this.failures = 0;
    this.nextSend = 0;
    this.analytics?.abort();
    this.analytics = undefined;
    this.queued = [];
    this.session = 0;
    this.engagedAt = 0;
    this.lastActive = 0;
  }

  private identity(): string {
    const current = this.options.store.getString(identityKey);
    if (/^[a-f0-9-]{36}$/.test(current)) return current;
    const id = randomUUID();
    this.options.store.setString(identityKey, id);
    return id;
  }

  private record(name: DesktopEventName, params: Partial<DesktopEvent['params']>, now = Date.now()): void {
    if (!this.permits('usage') || this.queued.length >= 100) return;
    if (!this.session || now - this.lastActive >= sessionTimeout) this.session = Math.floor(now / 1000);
    this.lastActive = now;
    if (!this.launchRecorded) {
      const previous = this.options.store.getString(versionKey);
      this.launchRecorded = true;
      this.options.store.setString(versionKey, this.options.version);
      if (!previous) this.record('desktop_first_launch', {}, now);
      else if (previous !== this.options.version) this.record('desktop_updated', {}, now);
      this.record('desktop_launch', {}, now);
    }
    this.queued.push({ name, params: {
      ...params, app_version: this.options.version, release_channel: this.options.channel,
      platform: this.options.platform, session_id: this.session, timestamp_micros: now * 1000,
      engagement_time_msec: params.engagement_time_msec ?? 1,
      ...(this.options.distribution ? { distribution_channel: this.options.distribution } : {}),
    } });
  }
}
