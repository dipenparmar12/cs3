import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateBatch } from './ga4-relay.mjs';

test('strip unregistered fields and reject invalid event names and screens', () => {
  const input = { client_id: randomUUID(), events: [{ name: 'desktop_screen_view', params: {
    app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 1,
    timestamp_micros: Date.now() * 1000, screen_name: 'home', query: 'private',
  } }] };
  const batch = validateBatch(input);
  assert.ok(batch);
  assert.doesNotMatch(JSON.stringify(batch), /private/);
  assert.equal(batch.consent.ad_user_data, 'DENIED');
  assert.equal(batch.events[0].params.engagement_time_msec, 1);

  const explicitEngagement = validateBatch({
    client_id: randomUUID(),
    events: [
      {
        name: 'desktop_launch',
        params: {
          app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 2,
          timestamp_micros: Date.now() * 1000, engagement_time_msec: 1,
        },
      },
      {
        name: 'desktop_screen_engagement',
        params: {
          app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 2,
          timestamp_micros: Date.now() * 1000, screen_name: 'home', engagement_time_msec: 4200,
        },
      },
    ],
  });
  assert.ok(explicitEngagement);
  assert.equal(explicitEngagement.events[0].params.engagement_time_msec, 1);
  assert.equal(explicitEngagement.events[1].params.engagement_time_msec, 4200);

  assert.equal(validateBatch({
    client_id: randomUUID(),
    events: [{
      name: 'desktop_launch',
      params: {
        app_version: '1.0.0', release_channel: 'stable', platform: 'win32', session_id: 2,
        timestamp_micros: Date.now() * 1000, engagement_time_msec: 0,
      },
    }],
  }), undefined);

  input.events[0].params.screen_name = 'sensitive';
  assert.equal(validateBatch(input), undefined);
  input.events[0].name = 'arbitrary';
  assert.equal(validateBatch(input), undefined);
  assert.equal(validateBatch({ ...input, events: [] }), undefined);
});
