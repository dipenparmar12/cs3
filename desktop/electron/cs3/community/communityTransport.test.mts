import { test } from 'node:test';
import assert from 'node:assert/strict';

import { parseEndpoint, parseRatings, SupabaseTransport } from './communityTransport.ts';
import type { FeedbackBatch } from '../../../src/types/community.ts';

const KEY = 'sb_publishable_abcdefghijklmnopqrstuvwxyz';
const endpoint = parseEndpoint('https://abcd.supabase.co', KEY)!;

const batch: FeedbackBatch = {
  schema: 1,
  id: '00000000-0000-4000-8000-000000000001',
  install: '00000000-0000-4000-8000-000000000002',
  appVersion: '1.0.3',
  platform: 'linux',
  rows: [{ day: '2026-12-18', provider: 'P', signal: 'up', count: 1 }],
};

function stub(status: number, body: unknown, seen: Array<{ url: string; init: RequestInit }> = []): typeof fetch {
  return (async (url: string, init: RequestInit) => {
    seen.push({ url, init });
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
}

test('endpoint: https only, no credentials or query, key shape checked', () => {
  assert.deepEqual(parseEndpoint('https://abcd.supabase.co/', KEY), { url: 'https://abcd.supabase.co', key: KEY });
  assert.equal(parseEndpoint('http://abcd.supabase.co', KEY), null);
  assert.equal(parseEndpoint('https://u:p@abcd.supabase.co', KEY), null);
  assert.equal(parseEndpoint('https://abcd.supabase.co?x=1', KEY), null);
  assert.equal(parseEndpoint('https://abcd.supabase.co', 'short'), null);
  assert.equal(parseEndpoint('', ''), null);
  assert.equal(parseEndpoint(undefined, undefined), null);
});

test('submit calls the RPC with the publishable key and the batch only', async () => {
  const seen: Array<{ url: string; init: RequestInit }> = [];
  const transport = new SupabaseTransport(endpoint, stub(200, 'accepted', seen));
  assert.deepEqual(await transport.submit(batch), { ok: true, status: 'accepted' });
  assert.equal(seen[0].url, 'https://abcd.supabase.co/rest/v1/rpc/submit_feedback');
  const headers = seen[0].init.headers as Record<string, string>;
  assert.equal(headers.apikey, KEY);
  assert.equal(headers.authorization, undefined, 'a publishable key is not a JWT and must not go on Authorization');
  const legacy = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.c2lnbmF0dXJl';
  let legacyHeaders: Record<string, string> = {};
  const legacyTransport = new SupabaseTransport(parseEndpoint('https://abcd.supabase.co', legacy)!, async (_url, init) => {
    legacyHeaders = init?.headers as Record<string, string>;
    return new Response(JSON.stringify('accepted'), { status: 200 });
  });
  await legacyTransport.submit(batch);
  assert.equal(legacyHeaders.authorization, `Bearer ${legacy}`);
  assert.equal(seen[0].init.redirect, 'error');
  assert.deepEqual(JSON.parse(seen[0].init.body as string), { batch });
});

test('submit: duplicate is success; 4xx is final; 429, 5xx and network errors retry', async () => {
  assert.deepEqual(await new SupabaseTransport(endpoint, stub(200, 'duplicate')).submit(batch), {
    ok: true,
    status: 'duplicate',
  });
  assert.deepEqual(
    await new SupabaseTransport(endpoint, stub(400, { message: 'daily limit reached' })).submit(batch),
    { ok: false, retry: false, reason: 'daily limit reached' }
  );
  assert.equal((await new SupabaseTransport(endpoint, stub(429, {})).submit(batch) as { retry: boolean }).retry, true);
  assert.equal((await new SupabaseTransport(endpoint, stub(503, {})).submit(batch) as { retry: boolean }).retry, true);
  const offline = (async () => {
    throw new TypeError('fetch failed');
  }) as unknown as typeof fetch;
  assert.deepEqual(await new SupabaseTransport(endpoint, offline).submit(batch), {
    ok: false,
    retry: true,
    reason: 'network',
  });
});

test('ratings are parsed defensively', async () => {
  const transport = new SupabaseTransport(
    endpoint,
    stub(200, {
      generatedAt: '2026-12-18T00:00:00Z',
      windowDays: 90,
      providers: [
        {
          provider: 'Good',
          extension: 'GoodExt',
          installs: 12,
          up: 9,
          down: 1,
          reasons: { advert: 1, invented: 99 },
          clip: 'x',
          stages: { playback: { success: 40, failure: 2 }, bogus: {} },
          lastDay: '2026-12-17',
        },
        { provider: 'https://evil.example/?q=1', installs: 999 },
        null,
      ],
    })
  );
  const snapshot = await transport.fetchRatings();
  assert.equal(snapshot.providers.length, 1);
  const [good] = snapshot.providers;
  assert.deepEqual(good.reasons, { advert: 1 });
  assert.equal(good.clip, 0);
  assert.deepEqual(good.stages, { playback: { success: 40, empty: 0, failure: 2 } });
  assert.equal(good.lastDay, '2026-12-17');
});

test('ratings: an error status throws so the cached copy is kept', async () => {
  await assert.rejects(new SupabaseTransport(endpoint, stub(500, {})).fetchRatings(), /http 500/);
  assert.deepEqual(parseRatings(null).providers, []);
});
