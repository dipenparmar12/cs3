import { test } from 'node:test';
import assert from 'node:assert/strict';

import { LocalOutage } from './localOutage.ts';
import { ProviderCooldown } from './providerCooldown.ts';

const OFFLINE = 'java.net.UnknownHostException: hdhub4u.tv';

test('offline, a network failure never counts; other kinds still do', () => {
  const outage = new LocalOutage(() => false);
  assert.equal(outage.excuses('A', 'network'), true);
  assert.equal(outage.excuses('A', 'timeout'), false);
  assert.equal(outage.excuses('A', 'provider-error'), false);
});

test('one dead site is the provider; three failing together is the connection', () => {
  let clock = 0;
  const outage = new LocalOutage(() => true, () => clock);
  assert.equal(outage.excuses('A', 'network'), false);
  clock += 1000;
  assert.equal(outage.excuses('A', 'network'), false, 'the same provider again is still one site');
  assert.equal(outage.excuses('B', 'network'), false);
  assert.equal(outage.excuses('C', 'network'), true);
  clock += 20_000;
  assert.equal(outage.excuses('D', 'network'), false, 'an old burst does not excuse a new failure');
});

test('the vacuous case: no failure yet, an unanswerable online check', () => {
  const outage = new LocalOutage(() => {
    throw new Error('net is not ready');
  });
  assert.equal(outage.excuses('A', 'network'), false);
});

test('a cooldown does not start while the machine is offline', () => {
  const cooldown = new ProviderCooldown(Date.now, new LocalOutage(() => false));
  cooldown.record('A', OFFLINE);
  cooldown.record('A', OFFLINE);
  cooldown.record('A', OFFLINE);
  assert.equal(cooldown.remaining('A'), 0);

  const online = new ProviderCooldown(Date.now, new LocalOutage(() => true));
  online.record('A', OFFLINE);
  online.record('A', OFFLINE);
  assert.ok(online.remaining('A') > 0, 'one site failing twice still cools');
});
