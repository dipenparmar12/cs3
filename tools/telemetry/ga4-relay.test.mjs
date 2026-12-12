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
  input.events[0].params.screen_name = 'sensitive';
  assert.equal(validateBatch(input), undefined);
  input.events[0].name = 'arbitrary';
  assert.equal(validateBatch(input), undefined);
  assert.equal(validateBatch({ ...input, events: [] }), undefined);
});
