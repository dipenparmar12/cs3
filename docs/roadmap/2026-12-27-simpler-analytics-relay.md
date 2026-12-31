# A simpler analytics relay, without changing the app

Status: proposed 2026-12-27, asked for by the owner. Not built. The draft below was run against today's relay.

## Answer

Yes, it can be much simpler, and no installed app notices. The relay itself has to stay, for two reasons:

- Google Analytics wants a secret key with every request. A key inside the app is public.
- Every installed version posts to this one Google Script address. Without an app update, something has to answer there.

What can go is the second copy of the app's rules.

## Why today's relay is complicated

| Part | What it does | Still needed |
|---|---|---|
| A list of every allowed event, screen, action, feature and reason, copied from the app | Refuses what is not on it | **No.** The app sends only what is on its own lists. This copy went stale and refused all figures of newer builds until 2026-12-27 |
| A new deployment for every new event or screen | Keeps the copy equal | No, once the copy is gone |
| A daily counter with a lock | Stops at 19,000 batches a day | No. Google stops the script by itself at its limit, and the app then tries later |
| A generator that builds the script out of the app's source | Makes the copy | No. The script is short enough to be the source |
| A second relay for Node (`createRelay` in `ga4-relay.mjs`) | For running it on a server | No. Nothing uses it |
| Known fields only, and no sentences or addresses in them | A last guard if a released app had a fault | **Yes**, as three short lists of field names |
| The same batch counted once | A batch saved when the app closes is sent again | **Yes**, three lines |
| Advertising use denied | Privacy | **Yes** |

51 lines instead of 148 in Google, and about 190 fewer in the repository.

## What the app relies on, and stays the same

- The address, and `POST` with `client_id` and `events`.
- The answers `ok` and `invalid` (the app drops the batch) and anything else (it sends it again later).
- `GET` says what it is, for `check-relay.mjs` in every release.
- The events in Google Analytics keep their names and fields, so the daily report does not change.

## The new relay

`tools/telemetry/relay.gs`:

```js
/**
 * CS3 Desktop analytics relay. It keeps the Google Analytics key out of the app
 * and passes usage events on. The app decides what is sent; this drops whatever
 * is not a known field holding a number, a single word or a source's name.
 */
const stream = 'G-7WZQBPTVJS';
const numbers = ['session_id', 'engagement_time_msec', 'extension_version', 'uses', 'attempts', 'worked', 'nothing_found', 'failed',
  'response_total_ms', 'duration_ms', 'startup_ms', 'sources_asked', 'sources_failed', 'sources_tried'];
const words = ['app_version', 'release_channel', 'platform', 'distribution_channel', 'screen_name', 'operation_type', 'feature',
  'stage', 'failure_reason', 'outcome', 'link_type', 'kept'];
const names = ['repository', 'extension', 'provider'];
const secret = () => PropertiesService.getScriptProperties().getProperty('GA4_API_SECRET');
const say = (text) => ContentService.createTextOutput(text);

function fits(field, value) {
  if (numbers.includes(field)) return Number.isSafeInteger(value) && value >= 0;
  if (typeof value !== 'string') return false;
  return words.includes(field) ? /^[\w.+-]{1,48}$/.test(value) : names.includes(field) && /^[\p{L}\p{N}][\p{L}\p{N} ._+()&'!,/-]{0,79}$/u.test(value);
}

function tidy({ name, params }) {
  if (!/^desktop_[a-z_]{1,32}$/.test(name) || !Number.isSafeInteger(params?.timestamp_micros)) return [];
  const kept = Object.entries(params).filter(([field, value]) => fits(field, value));
  return [{ name, timestamp_micros: params.timestamp_micros, params: { engagement_time_msec: 1, ...Object.fromEntries(kept) } }];
}

/** Read by tools/telemetry/check-relay.mjs. */
function doGet() {
  return say(JSON.stringify({ relay: 'cs3-analytics', version: 2, configured: Boolean(secret()) }));
}

/** The app drops a batch on `ok` and `invalid`, and sends it again later on anything else. */
function doPost(e) {
  try {
    if (!secret()) return say('unavailable');
    const { client_id, events } = JSON.parse(e.postData.contents);
    if (!/^[a-f0-9-]{36}$/.test(client_id) || !Array.isArray(events) || events.length > 25) return say('invalid');
    const payload = JSON.stringify({ client_id, consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' }, events: events.flatMap(tidy) });
    if (!payload.includes('desktop_')) return say('invalid');
    // A batch saved when the app closes is sent again at the next start. Count it once.
    const key = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload));
    if (CacheService.getScriptCache().get(key)) return say('ok');
    const answer = UrlFetchApp.fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${stream}&api_secret=${encodeURIComponent(secret())}`,
      { method: 'post', contentType: 'application/json', payload, muteHttpExceptions: true });
    if (answer.getResponseCode() >= 300) return say('retry');
    CacheService.getScriptCache().put(key, '1', 21600);
    return say('ok');
  } catch (error) {
    return say('retry'); // Also when Google's daily limit for scripts is reached: `fetch` throws.
  }
}
```

Run on 2026-12-27 beside today's relay, both with Google's services replaced: all 227 variants of the 13 events the app can send came out identical. A repeated batch is counted once. A film title, an address and a file path in the wrong place are dropped. No key, a failing Google and a reached daily limit are answered as today. `check-relay.mjs` calls it current.

## What changes for the better, and the price

- A new event, screen or reason needs no work in Google. A new *field* does: one word in a list. Until then only that field is missing, not the batch.
- The price: a stranger who posts to the address by hand could invent words, for example a screen that does not exist. They can invent counts today. Neither shows anything about a viewer.

## Steps

1. Wait until the first figures are seen in Analytics with today's relay, so that only one thing changes at a time.
2. Add `relay.gs`. Delete `apps-script.mjs` and `ga4-relay.mjs`.
3. Tests: load `relay.gs` instead of the generated script. Keep the tests for repeats, failures, dropped fields and Google's limits. Add one that the field lists equal the app's own type. Drop the ones for the copied lists. `report.test.mjs` uses both deleted files and is changed with them.
4. `check-relay.mjs`: its advice becomes "paste `tools/telemetry/relay.gs`". `relayVersion` stays 2, and is raised only for a new field.
5. In Google: paste over `Code.gs`, save, Deploy → Manage deployments → Edit → New version. The address and the key stay.
6. Run `check-relay.mjs`, start the app, look at Realtime.
7. Shorten "Updating the relay" in `docs/release/distribution.md`. `PRIVACY.md` stays true: known fields only, nothing else is passed on.

Going back: choose the previous version in Manage deployments. It takes a minute.

## Looked at and not chosen

- **No relay.** Needs the key in the app, or an undocumented Google address, and an update of every installed app.
- **Supabase**, which already runs for the ratings. Another address, so installed versions would go on posting to Google's script and both would have to be kept. A free project also pauses after a quiet week. Worth another look only if the app has to change here anyway.
