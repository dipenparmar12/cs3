/**
 *   node --experimental-strip-types --test electron/cs3/autoStartPolicy.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  autoStartDecision,
  BETTER_LINK_WAIT_MS,
  DIRECT_PROVIDER_GRACE_MS,
  LOW_SEEDER_TORRENT_WAIT_MS,
  SURE_LINK_WAIT_MS,
} from './autoStartPolicy.ts';

const direct = (resolution: number, uncertainMatch = false) => ({
  directUrl: 'https://cdn.example/video.m3u8',
  uncertainMatch,
  seeders: 1,
  parsed: { resolution },
}) as Parameters<typeof autoStartDecision>[0]['best'];

const torrent = (resolution: number, seeders: number, extra: { seedersUnknown?: boolean; uncertainMatch?: boolean } = {}) => ({
  directUrl: undefined,
  uncertainMatch: extra.uncertainMatch,
  seeders,
  seedersUnknown: extra.seedersUnknown,
  parsed: { resolution },
}) as Parameters<typeof autoStartDecision>[0]['best'];

test('direct stream at preferred quality starts immediately', () => {
  assert.deepEqual(
    autoStartDecision({ best: direct(1080), wantedResolution: 1080, waitedMs: 0, hasOtherProvidersPending: true }),
    { action: 'start' }
  );
});

test('direct stream below preferred quality waits BETTER_LINK_WAIT_MS, uncertain waits SURE_LINK_WAIT_MS', () => {
  assert.deepEqual(
    autoStartDecision({ best: direct(720), wantedResolution: 1080, waitedMs: 500, hasOtherProvidersPending: true }),
    { action: 'wait', waitMs: BETTER_LINK_WAIT_MS - 500 }
  );
  assert.deepEqual(
    autoStartDecision({ best: direct(1080, true), wantedResolution: 1080, waitedMs: 1_000, hasOtherProvidersPending: true }),
    { action: 'wait', waitMs: SURE_LINK_WAIT_MS - 1_000 }
  );
});

test('torrent waits for direct providers rather than hijacking auto-start at 300 ms', () => {
  const healthy = autoStartDecision({
    best: torrent(1080, 40),
    wantedResolution: 1080,
    waitedMs: 300,
    hasOtherProvidersPending: true,
  });
  assert.deepEqual(healthy, { action: 'wait', waitMs: DIRECT_PROVIDER_GRACE_MS - 300 });

  const scarce = autoStartDecision({
    best: torrent(1080, 2),
    wantedResolution: 1080,
    waitedMs: 300,
    hasOtherProvidersPending: true,
  });
  assert.deepEqual(scarce, { action: 'wait', waitMs: LOW_SEEDER_TORRENT_WAIT_MS - 300 });

  const unknown = autoStartDecision({
    best: torrent(1080, 0, { seedersUnknown: true }),
    wantedResolution: 1080,
    waitedMs: 300,
    hasOtherProvidersPending: true,
  });
  assert.deepEqual(unknown, { action: 'wait', waitMs: LOW_SEEDER_TORRENT_WAIT_MS - 300 });
});

test('torrent starts once the grace window elapses or when no other providers are pending', () => {
  assert.deepEqual(
    autoStartDecision({
      best: torrent(1080, 40),
      wantedResolution: 1080,
      waitedMs: DIRECT_PROVIDER_GRACE_MS,
      hasOtherProvidersPending: true,
    }),
    { action: 'start' }
  );
  assert.deepEqual(
    autoStartDecision({
      best: torrent(1080, 40),
      wantedResolution: 1080,
      waitedMs: 0,
      hasOtherProvidersPending: false,
    }),
    { action: 'start' }
  );
});
