// Run with Node 22+ to produce Code.gs. The API secret stays in Script Properties.
import { readFileSync } from 'node:fs';
import { desktopEventNames, maxAnalyticsBatch, telemetryOperations, telemetryScreens } from '../../desktop/src/types/telemetry.ts';

const source = readFileSync(new URL('./ga4-relay.mjs', import.meta.url), 'utf8');
const validator = source.slice(source.indexOf('const platforms'), source.indexOf('export function createRelay'))
  .replace('export function', 'function').replaceAll(/(?<=\d)_(?=\d)/g, '');
for (const [name, value] of Object.entries({ desktopEventNames, maxAnalyticsBatch, telemetryOperations, telemetryScreens })) {
  console.log('const ' + name + ' = ' + JSON.stringify(value) + ';');
}
console.log(validator);
console.log(`
function doPost(e) {
  const reply = (value) => ContentService.createTextOutput(value);
  try {
    if (!e.postData || e.postData.length > 16384) return reply('invalid');
    const batch = validateBatch(JSON.parse(e.postData.contents));
    if (!batch) return reply('invalid');
    const properties = PropertiesService.getScriptProperties();
    const secret = properties.getProperty('GA4_API_SECRET');
    if (!secret) return reply('unavailable');
    const payload = JSON.stringify(batch);
    const key = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload));
    const cache = CacheService.getScriptCache();
    const lock = LockService.getScriptLock();
    if (!lock.tryLock(1000)) return reply('retry');
    try {
      if (cache.get(key)) return reply('ok');
      const day = Math.floor(Date.now() / 86400000);
      const previous = JSON.parse(properties.getProperty('budget') || '{}');
      const count = (previous.day === day ? previous.count : 0) + batch.events.length;
      if (count > 15000) return reply('retry');
      properties.setProperty('budget', JSON.stringify({ day, count }));
    } finally {
      lock.releaseLock();
    }
    const measurementId = properties.getProperty('GA4_MEASUREMENT_ID') || 'G-DKBYRHZX4E';
    const url = 'https://www.google-analytics.com/mp/collect?measurement_id=' + encodeURIComponent(measurementId) + '&api_secret=' + encodeURIComponent(secret);
    const result = UrlFetchApp.fetch(url, { method: 'post', contentType: 'application/json', payload,
      followRedirects: false, muteHttpExceptions: true });
    const code = result.getResponseCode();
    if (code < 200 || code >= 300) return reply('retry');
    cache.put(key, '1', 600);
    return reply('ok');
  } catch (error) {
    return reply('retry');
  }
}
`);
