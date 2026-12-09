import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DNS_CHOICE_CUSTOM,
  DNS_CHOICE_RECOMMENDED,
  DNS_CHOICE_SYSTEM,
  RECOMMENDED_DNS_SERVERS,
  dnsChoiceFor,
  isDohAddress,
  settingsForChoice,
} from './dnsChoice.ts';

const presets = [
  { id: 'cloudflare', servers: ['https://cloudflare-dns.com/dns-query'] },
  { id: 'google', servers: ['https://dns.google/dns-query'] },
  { id: 'adguard', servers: ['https://dns.adguard-dns.com/dns-query'], filtered: true },
];

test('the out-of-the-box setting reads as Recommended, not as nothing selected', () => {
  // The bug this module exists for: a fresh install showed no option chosen,
  // and "Use my system settings" claimed to be the default.
  const fresh = { dnsMode: 'automatic' as const, dnsServers: [...RECOMMENDED_DNS_SERVERS] };
  assert.equal(dnsChoiceFor(fresh, presets), DNS_CHOICE_RECOMMENDED);
});

test('strict mode with the recommended servers is still Recommended', () => {
  const strict = { dnsMode: 'secure' as const, dnsServers: [...RECOMMENDED_DNS_SERVERS] };
  assert.equal(dnsChoiceFor(strict, presets), DNS_CHOICE_RECOMMENDED);
});

test('one preset server is that preset; the recommended pair is not Cloudflare alone', () => {
  assert.equal(
    dnsChoiceFor({ dnsMode: 'automatic', dnsServers: ['https://cloudflare-dns.com/dns-query'] }, presets),
    'cloudflare'
  );
  assert.equal(dnsChoiceFor({ dnsMode: 'automatic', dnsServers: ['https://dns.adguard-dns.com/dns-query'] }, presets), 'adguard');
});

test('system mode, and an empty server list, read as the system resolver', () => {
  assert.equal(dnsChoiceFor({ dnsMode: 'system', dnsServers: [] }, presets), DNS_CHOICE_SYSTEM);
  // Main refuses a non-system mode with no servers; reading one must not invent a choice.
  assert.equal(dnsChoiceFor({ dnsMode: 'automatic', dnsServers: [] }, presets), DNS_CHOICE_SYSTEM);
});

test('an unknown server is Custom', () => {
  assert.equal(
    dnsChoiceFor({ dnsMode: 'automatic', dnsServers: ['https://doh.example/dns-query'] }, presets),
    DNS_CHOICE_CUSTOM
  );
});

test('choosing a server keeps strict mode, and choosing the system resolver ends it', () => {
  const strict = { dnsMode: 'secure' as const, dnsServers: [...RECOMMENDED_DNS_SERVERS] };
  assert.deepEqual(settingsForChoice('google', strict, presets), {
    dnsMode: 'secure',
    dnsServers: ['https://dns.google/dns-query'],
  });
  assert.deepEqual(settingsForChoice(DNS_CHOICE_SYSTEM, strict, presets), { dnsMode: 'system', dnsServers: [] });
  const system = { dnsMode: 'system' as const, dnsServers: [] };
  assert.deepEqual(settingsForChoice(DNS_CHOICE_RECOMMENDED, system, presets), {
    dnsMode: 'automatic',
    dnsServers: [...RECOMMENDED_DNS_SERVERS],
  });
});

test('every choice round-trips: what is stored reads back as what was chosen', () => {
  const current = { dnsMode: 'automatic' as const, dnsServers: [...RECOMMENDED_DNS_SERVERS] };
  for (const choice of [DNS_CHOICE_RECOMMENDED, DNS_CHOICE_SYSTEM, ...presets.map((p) => p.id)]) {
    const stored = settingsForChoice(choice, current, presets);
    assert.ok(stored, choice);
    assert.equal(dnsChoiceFor(stored, presets), choice);
  }
  const custom = settingsForChoice(DNS_CHOICE_CUSTOM, current, presets, ' https://doh.example/q ');
  assert.ok(custom);
  assert.equal(dnsChoiceFor(custom, presets), DNS_CHOICE_CUSTOM);
});

test('Custom without a usable https address stores nothing', () => {
  const current = { dnsMode: 'automatic' as const, dnsServers: [...RECOMMENDED_DNS_SERVERS] };
  assert.equal(settingsForChoice(DNS_CHOICE_CUSTOM, current, presets, ''), null);
  assert.equal(settingsForChoice(DNS_CHOICE_CUSTOM, current, presets, 'http://doh.example/q'), null);
  assert.equal(settingsForChoice('no-such-preset', current, presets), null);
  assert.equal(isDohAddress('https://'), false);
  assert.equal(isDohAddress('https://dns.example/dns-query'), true);
});
