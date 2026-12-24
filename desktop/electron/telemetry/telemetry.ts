import { randomUUID } from 'node:crypto';
import {
  desktopEventNames, maxAnalyticsBatch, maxEngagementMs, maxEventAgeMs, telemetryConsentKeys, telemetryScreens,
  type DesktopEvent, type DesktopEventName, type TelemetryConsent, type TelemetryFeature, type TelemetryOperation,
  type TelemetryScreen, type TelemetrySettings,
} from '../../src/types/telemetry.ts';
import { maxRowsPerSend, UsageCounts, type SourceAttempt } from './usageCounts.ts';

type Store = {
  getString(key: string): string;
  setString(key: string, value: string): void;
};

const consentKey = 'telemetry_consent';
const identityKey = 'telemetry_client_id';
const versionKey = 'telemetry_last_launch_version';
/** Events that had not left when the app closed. Never in a backup (`telemetry_` keys are not). */
const unsentKey = 'telemetry_unsent';
const toldKey = 'telemetry_told';
const sessionTimeout = 30 * 60 * 1000;
/** How often the main process looks at the window and at the queue. */
export const analyticsInterval = 15_000;
/** Time between sends after the first. One request per send for a quiet viewer. */
export const sendInterval = 5 * 60 * 1000;
/** Counts go out with the second send, so a short first visit is seen, then every half hour. */
const firstCounts = 3 * 60 * 1000;
const countsInterval = 30 * 60 * 1000;
/** Longest wait after failures. A relay that is over its daily limit stays so until tomorrow. */
const longestWait = 60 * 60 * 1000;
const maxQueued = 300;
/** Batches in one send, so a long offline stretch cannot use up the relay's day. */
const maxBatchesPerSend = 8;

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

/**
 * Channels a press leads to, and only a press: one that the app also calls by
 * itself would count what nobody did. Checked against `src/` on 2026-12-23,
 * which is why changing the audio track and looking for sources are not here:
 * the player and the page do both on their own too.
 */
const features = new Map<string, TelemetryFeature>([
  ['bookmarks:toggle', 'save_title'], ['bookmarks:save', 'save_from_player'],
  ['search:saveResults', 'save_search'], ['search:setScope', 'choose_search_sources'],
  ['profiles:activate', 'switch_source_profile'],
  ['playback:selectSource', 'switch_source'], ['playback:playNow', 'play_now'],
  ['subtitles:download', 'add_online_subtitle'], ['floating:open', 'floating_player'],
  ['player:openExternal', 'external_player'], ['videos:resolve', 'watch_trailer'],
  ['community:setVote', 'thumbs'], ['library:setStatus', 'set_library_status'],
  ['download:startBatch', 'download_series'], ['torrent:importFiles', 'open_torrent_file'],
  ['torrent:importMagnet', 'open_magnet'], ['live:add', 'add_live_channel'],
  ['home:selectProvider', 'choose_home_catalogue'], ['extension:enqueueJobs', 'manage_extensions'],
  ['extension:installEverything', 'manage_extensions'],
  ['extension:addRepository', 'add_repository'], ['extension:setExtensionEnabled', 'switch_extension'],
  ['extension:setExtensionsEnabled', 'switch_extension'], ['extension:setProviderEnabled', 'switch_provider'],
  ['extension:setRepositoryEnabled', 'switch_repository'], ['analytics:setPreference', 'pin_or_block_provider'],
  ['backup:save', 'export_backup'], ['backup:restore', 'restore_backup'],
]);

export function telemetryFeature(channel: string, request?: unknown): TelemetryFeature | undefined {
  // The player floats by itself when the window loses focus.
  if (channel === 'floating:open' && (request as { inBackground?: unknown } | undefined)?.inBackground) return undefined;
  return features.get(channel);
}
/** For the test that every channel here is one the app really has. */
export const featureChannels: ReadonlyMap<string, TelemetryFeature> = features;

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
  private readonly counts = new UsageCounts();
  private analytics: AbortController | undefined;
  private queued: DesktopEvent[] = [];
  /** The batch on its way. Kept until the relay answers, so quitting meanwhile does not lose it. */
  private inflight: DesktopEvent[] = [];
  private sending: Promise<void> | undefined;
  private nextSend = 0;
  private nextCounts = 0;
  private failures = 0;
  private session = 0;
  private lastActive = 0;
  private screen: TelemetryScreen | undefined;
  private engagedAt = 0;
  /** Active time on the current screen that no event has reported yet. */
  private engaged = 0;
  private launchRecorded = false;
  private closed = false;
  private told = false;
  private privacyEpoch = 0;

  constructor(options: Options) {
    this.options = options;
    this.available = {
      errors: options.diagnosticsConfigured, performance: options.diagnosticsConfigured,
      usage: Boolean(options.analyticsUrl),
    };
    this.restoreConsent();
    this.restoreUnsent();
  }

  private restoreConsent(): void {
    this.told = this.options.store.getString(toldKey) === '1';
    try {
      const raw = this.options.store.getString(consentKey);
      if (!raw) {
        // No saved preference: share every service this build has configured.
        for (const key of telemetryConsentKeys) this.consent[key] = this.available[key];
        return;
      }
      const saved = JSON.parse(raw);
      for (const key of telemetryConsentKeys) this.consent[key] = saved?.[key] === true;
      // Whoever set a switch has seen the switches.
      this.told = true;
    } catch {
      // Damaged preferences fall back to the same defaults as a fresh install.
      for (const key of telemetryConsentKeys) this.consent[key] = this.available[key];
    }
  }

  /** Puts what the last run could not send at the front of the queue, once. */
  private restoreUnsent(): void {
    const raw = this.options.store.getString(unsentKey);
    if (!raw) return;
    this.options.store.setString(unsentKey, '');
    if (!this.available.usage || !this.consent.usage) return;
    try {
      const saved: unknown = JSON.parse(raw);
      if (!Array.isArray(saved)) return;
      this.queued = saved.filter((event): event is DesktopEvent =>
        desktopEventNames.includes(event?.name) && Number.isSafeInteger(event?.params?.timestamp_micros)).slice(0, maxQueued);
    } catch { /* A damaged file holds nothing worth a launch. */ }
  }

  settings(): TelemetrySettings {
    return { consent: { ...this.consent }, available: { ...this.available }, told: this.told };
  }

  /**
   * The viewer has been shown what is shared. Kept apart from their choice: a
   * saved choice would also fix the services this build does not have at "off".
   */
  acknowledge(): void {
    this.told = true;
    this.options.store.setString(toldKey, '1');
  }

  permits(kind: keyof TelemetryConsent): boolean {
    return !this.closed && this.available[kind] && this.consent[kind] && !this.options.isPrivate();
  }

  updateConsent(key: unknown, enabled: unknown): TelemetrySettings {
    const preference = telemetryConsentKeys.find((candidate) => candidate === key);
    if (!preference || typeof enabled !== 'boolean') return this.settings();
    this.consent[preference] = enabled;
    this.told = true;
    if (preference === 'usage' && !enabled) this.pauseUsage();
    this.options.store.setString(consentKey, JSON.stringify(this.consent));
    return this.settings();
  }

  /**
   * Keeps what has not left for the next launch, before `close` drops it. Not
   * for a private session, whose events were never recorded, and not once
   * sharing is off. A batch the relay did take but could not say so about is
   * sent again; the relay recognises it for six hours.
   */
  saveUnsent(): void {
    if (!this.permits('usage')) return;
    this.reportEngagement();
    this.queueCounts(Date.now(), maxQueued);
    const unsent = [...this.inflight, ...this.queued].slice(0, maxQueued);
    this.options.store.setString(unsentKey, unsent.length ? JSON.stringify(unsent) : '');
  }

  resetIdentity(): TelemetrySettings {
    this.pauseUsage();
    this.options.store.setString(identityKey, '');
    this.options.store.setString(versionKey, '');
    this.launchRecorded = false;
    return this.settings();
  }

  /**
   * Incognito, the adult setting or the viewer changed. Into a private session,
   * nothing recorded so far may leave. Between two ordinary viewers the queue
   * holds nothing about either, and dropping it lost the launch it belonged to.
   */
  privacyChanged(): void {
    this.privacyEpoch++;
    if (this.options.isPrivate()) this.pauseUsage();
    else this.leaveScreen();
  }

  get epoch(): number { return this.privacyEpoch; }

  close(): void {
    this.closed = true;
    this.privacyEpoch++;
    this.forget();
  }

  screenViewed(value: unknown, active: boolean, now = Date.now()): void {
    if (!this.permits('usage')) return;
    const next = telemetryScreens.find((screen) => screen === value);
    if (!next || this.screen === next) return;
    this.activity(active, now);
    this.reportEngagement(now);
    this.screen = next;
    if (active) this.record('desktop_screen_view', { screen_name: next }, now);
  }

  /** Main supplies focus and OS idle. Gaps cannot count as engagement after suspend. */
  activity(active: boolean, now = Date.now()): void {
    if (!this.permits('usage')) {
      if (this.queued.length || this.session || this.analytics || !this.counts.empty) this.pauseUsage();
      return;
    }
    if (!active) {
      this.engagedAt = 0;
      return;
    }
    const duration = this.engagedAt ? now - this.engagedAt : 0;
    if (this.screen && duration > 0 && duration <= analyticsInterval * 2) this.engaged += duration;
    // Coming back after a while is a new look at the screen. Alt-Tab is not.
    if (this.screen && now - this.lastActive >= sessionTimeout) {
      this.reportEngagement(now);
      this.record('desktop_screen_view', { screen_name: this.screen }, now);
    }
    this.engagedAt = now;
    this.lastActive = now;
  }

  /** One event for the active time since the last one, instead of one every 15 seconds. */
  private reportEngagement(now = Date.now()): void {
    const duration = Math.min(maxEngagementMs, Math.round(this.engaged));
    this.engaged = 0;
    if (this.screen && duration > 0) {
      this.record('desktop_screen_engagement', { screen_name: this.screen, engagement_time_msec: duration }, now, true);
    }
  }

  operation(name: DesktopEventName, operation: TelemetryOperation, duration?: number): void {
    this.record(name, {
      operation_type: operation,
      ...(duration === undefined ? {} : { duration_ms: Math.min(3_600_000, Math.round(duration)) }),
    });
  }

  /** Something the viewer did on purpose. Counted here, sent as a number. */
  feature(feature: TelemetryFeature): void {
    if (this.permits('usage')) this.counts.addFeature(feature);
  }

  /** One attempt at using a source, already named by `sourceNames.ts`. */
  source(attempt: SourceAttempt): void {
    if (this.permits('usage')) this.counts.addSource(attempt);
  }

  /** How a search or a playback ended. */
  result(name: 'desktop_search_result' | 'desktop_playback_result', params: Partial<DesktopEvent['params']>): void {
    this.record(name, params);
  }

  /** Sends what is waiting, when it is time. `force` is for quitting: one batch, now. */
  flush(now = Date.now(), force = false): Promise<void> {
    if (this.sending) return this.sending;
    if (!this.permits('usage') || (!force && now < this.nextSend)) return Promise.resolve();
    const sending = this.send(now, force).finally(() => {
      if (this.sending === sending) this.sending = undefined;
    });
    this.sending = sending;
    return sending;
  }

  private async send(now: number, force: boolean): Promise<void> {
    this.nextCounts ||= now + firstCounts;
    if (force || now >= this.nextCounts) {
      this.queueCounts(now);
      this.nextCounts = now + countsInterval;
    }
    this.reportEngagement(now);
    const oldest = (now - maxEventAgeMs) * 1000;
    this.queued = this.queued.filter(({ params }) => params.timestamp_micros >= oldest);
    if (!this.queued.length) return;
    const controller = new AbortController();
    this.analytics = controller;
    try {
      for (let sent = 0; this.queued.length && sent < (force ? 1 : maxBatchesPerSend); sent++) {
        this.inflight = this.queued.splice(0, maxAnalyticsBatch);
        await this.post(this.inflight, controller.signal);
        this.inflight = [];
      }
      this.failures = 0;
      this.nextSend = now + sendInterval;
    } catch {
      if (controller.signal.aborted || !this.permits('usage')) return;
      this.failures++;
      // Nothing is given up here: a batch the relay will never take was dropped in `post`,
      // the queue has a size, and an event older than two days is dropped above.
      this.queued = [...this.inflight, ...this.queued].slice(0, maxQueued);
      this.inflight = [];
      this.nextSend = now + Math.min(longestWait, 15_000 * 2 ** this.failures);
    } finally {
      if (this.analytics === controller) this.analytics = undefined;
    }
  }

  /** Delivers one batch. Throws when trying again later could help. */
  private async post(batch: DesktopEvent[], cancelled: AbortSignal): Promise<void> {
    const request = this.options.request ?? fetch;
    const endpoint = this.options.analyticsUrl!;
    const googleScript = new URL(endpoint).hostname === 'script.google.com';
    const signal = AbortSignal.any([cancelled, AbortSignal.timeout(12_000)]);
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
      const answer = receipt.ok ? (await receipt.text()).trim() : '';
      // `invalid` will be invalid next time too: sending it again only holds up what is behind it.
      if (answer !== 'ok' && answer !== 'invalid') throw new Error('Relay did not accept batch');
    }
    if (response.status === 429 || response.status >= 500) throw new Error('Temporary relay failure');
  }

  /** Moves counts into the queue, only as many as it has room for: taken is gone from the counts. */
  private queueCounts(now = Date.now(), rows = maxRowsPerSend): void {
    const room = maxQueued - this.queued.length;
    if (room <= 0) return;
    for (const { name, params } of this.counts.take(Math.min(rows, room))) this.record(name, params, now, true);
  }

  private leaveScreen(): void {
    this.reportEngagement();
    this.screen = undefined;
    this.engagedAt = 0;
  }

  /** Nothing recorded so far may leave this computer, now or at the next launch. */
  private pauseUsage(): void {
    this.forget();
    if (this.options.store.getString(unsentKey)) this.options.store.setString(unsentKey, '');
  }

  private forget(): void {
    this.screen = undefined;
    this.failures = 0;
    this.nextSend = 0;
    this.nextCounts = 0;
    this.analytics?.abort();
    this.analytics = undefined;
    this.sending = undefined;
    this.queued = [];
    this.inflight = [];
    this.counts.clear();
    this.session = 0;
    this.engagedAt = 0;
    this.engaged = 0;
    this.lastActive = 0;
  }

  private identity(): string {
    const current = this.options.store.getString(identityKey);
    if (/^[a-f0-9-]{36}$/.test(current)) return current;
    const id = randomUUID();
    this.options.store.setString(identityKey, id);
    return id;
  }

  /** `byTimer`: the app is reporting, nobody did anything, so the session does not go on because of it. */
  private record(name: DesktopEventName, params: Partial<DesktopEvent['params']>, now = Date.now(), byTimer = false): void {
    if (!this.permits('usage') || this.queued.length >= maxQueued) return;
    if (!this.session || (!byTimer && now - this.lastActive >= sessionTimeout)) this.session = Math.floor(now / 1000);
    if (!byTimer) this.lastActive = now;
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
