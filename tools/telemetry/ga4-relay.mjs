import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import {
  desktopEventNames, eventFields, maxAnalyticsBatch, maxEngagementMs, playbackKept, playbackLinkTypes,
  playbackOutcomes, relayVersion, searchOutcomes, sourceFailureReasons, sourceNamePattern, sourceStages,
  telemetryCounts, telemetryFeatures, telemetryOperations, telemetryScreens, unlistedSource,
} from '../../desktop/src/types/telemetry.ts';

const bodyLimit = 65_536;
const retryWindow = 10 * 60 * 1000;
const platforms = ['win32', 'darwin', 'linux', 'other'];
const channels = ['stable', 'beta', 'development'];
/** Google refuses events older than 72 hours; the hour is for clocks that disagree. */
const oldestEvent = 71 * 60 * 60 * 1000;
const isInteger = (value, min, max) => Number.isSafeInteger(value) && value >= min && value <= max;

/** One event with only the fields it may carry, or undefined. Never spreads what the client sent. */
function cleanEvent(event, now) {
  const name = event?.name;
  const params = event?.params;
  if (!desktopEventNames.includes(name) || !params || typeof params.app_version !== 'string' ||
    params.app_version.length > 48 || !/^\d+\.\d+\.\d+(?:-[a-z0-9.-]+)?$/i.test(params.app_version) ||
    !channels.includes(params.release_channel) || !platforms.includes(params.platform) ||
    !isInteger(params.session_id, 1, Math.floor(now / 1000) + 300) ||
    !isInteger(params.timestamp_micros, (now - oldestEvent) * 1000, (now + 300_000) * 1000)) return;

  const cleaned = { app_version: params.app_version, release_channel: params.release_channel,
    platform: params.platform, session_id: params.session_id, engagement_time_msec: 1 };
  if (params.distribution_channel === 'github_release') cleaned.distribution_channel = 'github_release';
  /** Copies one field when its value is on the list; false refuses the event. */
  const oneOf = (field, allowed, value = params[field]) => {
    if (!allowed.includes(value)) return false;
    cleaned[field] = value;
    return true;
  };

  if (params.engagement_time_msec !== undefined || name === 'desktop_screen_engagement') {
    if (!isInteger(params.engagement_time_msec, 1, maxEngagementMs)) return;
    cleaned.engagement_time_msec = params.engagement_time_msec;
  }
  if (name.startsWith('desktop_screen_') && !oneOf('screen_name', telemetryScreens)) return;
  if (name.startsWith('desktop_operation_')) {
    if (!oneOf('operation_type', telemetryOperations)) return;
    if (name !== 'desktop_operation_started') {
      if (!isInteger(params.duration_ms, 0, telemetryCounts.duration_ms)) return;
      cleaned.duration_ms = params.duration_ms;
    }
  }
  if (name === 'desktop_feature_used' && !oneOf('feature', telemetryFeatures)) return;
  if (name === 'desktop_search_result' && !oneOf('outcome', searchOutcomes)) return;
  if (name === 'desktop_playback_result') {
    if (!oneOf('outcome', playbackOutcomes) || !oneOf('link_type', playbackLinkTypes)) return;
    if (params.kept !== undefined && !oneOf('kept', playbackKept)) return;
  }
  if (name === 'desktop_source_health') {
    if (!oneOf('stage', sourceStages) || !oneOf('failure_reason', sourceFailureReasons)) return;
    for (const field of ['repository', 'extension', 'provider']) {
      if (typeof params[field] !== 'string' || !sourceNamePattern.test(params[field])) return;
      cleaned[field] = params[field];
    }
    // A source on no public list has no name at all, not half of one.
    if (cleaned.repository === unlistedSource) cleaned.extension = cleaned.provider = unlistedSource;
    else if (isInteger(params.extension_version, 0, 1_000_000_000)) cleaned.extension_version = params.extension_version;
  }
  const fields = eventFields[name];
  for (const field of fields?.counts ?? []) {
    if (!isInteger(params[field], 0, telemetryCounts[field])) return;
    cleaned[field] = params[field];
  }
  for (const field of fields?.optional ?? []) {
    if (isInteger(params[field], 0, telemetryCounts[field])) cleaned[field] = params[field];
  }
  return { name, timestamp_micros: params.timestamp_micros, params: cleaned };
}

/**
 * The batch as Google may see it, or undefined when nothing in it is usable.
 * An event this relay does not know is left out; the others still count, so an
 * app newer than its relay loses the new part and not everything.
 */
export function validateBatch(input, now = Date.now()) {
  if (!input || typeof input.client_id !== 'string' ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(input.client_id) ||
    !Array.isArray(input.events) || input.events.length < 1 || input.events.length > maxAnalyticsBatch) return;
  const events = input.events.map((event) => cleanEvent(event, now)).filter(Boolean);
  if (!events.length) return;
  return { client_id: input.client_id,
    consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' }, events };
}

export function createRelay({ measurementId, apiSecret, request = fetch, dailyLimit = 200_000, validation = false }) {
  if (!/^G-[A-Z0-9]+$/.test(measurementId ?? '') || !apiSecret) throw new Error('Missing GA4 relay configuration');
  const target = new URL(validation ? '/debug/mp/collect' : '/mp/collect', 'https://www.google-analytics.com');
  target.search = new URLSearchParams({ measurement_id: measurementId, api_secret: apiSecret });
  const recent = new Map();
  let day = 0;
  let submitted = 0;
  let inflight = 0;
  const server = createServer(async (req, res) => {
    const finish = (status) => { res.writeHead(status, { 'Cache-Control': 'no-store' }); res.end(); };
    if (req.method === 'GET' && req.url === '/events') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ relay: 'cs3-analytics', version: relayVersion, configured: true }));
      return;
    }
    if (req.method !== 'POST' || req.url !== '/events') { finish(404); return; }
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) { finish(415); return; }
    if (inflight >= 12) { finish(429); return; }
    inflight++;
    try {
      let size = 0;
      const chunks = [];
      for await (const chunk of req) {
        size += chunk.length;
        if (size > bodyLimit) { finish(413); return; }
        chunks.push(chunk);
      }
      let input;
      try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { finish(400); return; }
      const now = Date.now();
      const batch = validateBatch(input, now);
      if (!batch) { finish(400); return; }
      const digest = createHash('sha256').update(JSON.stringify(batch)).digest('hex');
      for (const [key, value] of recent) {
        if (value.expires > now) break;
        recent.delete(key);
      }
      const pending = recent.get(digest);
      if (pending) { finish(await pending.result); return; }
      const today = Math.floor(now / 86_400_000);
      if (day !== today) { day = today; submitted = 0; }
      if (submitted + batch.events.length > dailyLimit) { finish(429); return; }
      submitted += batch.events.length;
      const result = (async () => {
        try {
          const response = await request(target, { method: 'POST', redirect: 'error',
            headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(5500),
            body: JSON.stringify(validation ? { ...batch, validation_behavior: 'ENFORCE_RECOMMENDATIONS' } : batch),
          });
          if (validation && response.ok) {
            return (await response.json()).validationMessages?.length === 0 ? 204 : 422;
          }
          void response.body?.cancel().catch(() => {});
          return response.ok ? 204 : 502;
        } catch { return 502; }
      })();
      if (recent.size >= 5000) recent.delete(recent.keys().next().value);
      recent.set(digest, { result, expires: now + retryWindow });
      const status = await result;
      if (status !== 204) recent.delete(digest);
      finish(status);
    } catch { if (!res.headersSent) finish(400); }
    finally { inflight--; }
  });
  server.requestTimeout = 10_000;
  server.headersTimeout = 5_000;
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createRelay({
    measurementId: process.env.GA4_MEASUREMENT_ID, apiSecret: process.env.GA4_API_SECRET,
    dailyLimit: Number(process.env.CS3_GA4_DAILY_LIMIT) || undefined,
    validation: process.env.CS3_GA4_VALIDATION === '1',
  }).listen(Number(process.env.PORT) || 8080, process.env.HOST || '127.0.0.1');
}
