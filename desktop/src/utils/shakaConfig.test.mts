import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyLicenseHeaders,
  buildShakaDrmPlan,
  summarizeShakaAudioTracks,
  summarizeShakaTextTracks,
} from './shakaConfig.ts';

test('Widevine plan configures SW_SECURE_CRYPTO, decodes serverCertificate, and keeps headers out of drm.advanced', () => {
  const plan = buildShakaDrmPlan({
    type: 'widevine',
    licenseUrl: 'https://lic.example/wv',
    licenseHeaders: { Authorization: 'Bearer secret', 'X-AxDRM-Message': 'jwt' },
    serverCertificate: '0102030405060708090a0b0c0d0e0f10',
  });
  assert.ok(plan);
  assert.deepEqual(plan.drm.servers, { 'com.widevine.alpha': 'https://lic.example/wv' });
  const wvAdv = plan.drm.advanced?.['com.widevine.alpha'] as Record<string, unknown>;
  assert.deepEqual(wvAdv.videoRobustness, ['SW_SECURE_CRYPTO']);
  assert.deepEqual(wvAdv.audioRobustness, ['SW_SECURE_CRYPTO']);
  assert.equal('headers' in wvAdv, false, 'Shaka ignores headers inside drm.advanced');
  assert.equal((wvAdv.serverCertificate as Uint8Array).length, 16);
  assert.deepEqual(plan.licenseHeaders, { Authorization: 'Bearer secret', 'X-AxDRM-Message': 'jwt' });
});

test('PlayReady plan registers both modern Windows recommendation and legacy key systems', () => {
  const plan = buildShakaDrmPlan({
    type: 'playready',
    licenseUrl: 'https://lic.example/pr',
  });
  assert.ok(plan);
  assert.deepEqual(plan.drm.servers, {
    'com.microsoft.playready.recommendation': 'https://lic.example/pr',
    'com.microsoft.playready': 'https://lic.example/pr',
  });
});

test('license headers are attached exclusively to LICENSE requests, never segment fetches', () => {
  const licenseReq: Record<string, string> = {};
  const segmentReq: Record<string, string> = {};
  applyLicenseHeaders(true, licenseReq, { Authorization: 'Bearer 123' });
  applyLicenseHeaders(false, segmentReq, { Authorization: 'Bearer 123' });
  assert.deepEqual(licenseReq, { Authorization: 'Bearer 123' });
  assert.deepEqual(segmentReq, {});
});

test('ClearKey converts base64url pairs to hex and supports server-backed ClearKey URLs', () => {
  // 16 zero bytes in base64url = 22 'A's
  const zeroB64 = 'AAAAAAAAAAAAAAAAAAAAAA';
  const inlinePlan = buildShakaDrmPlan({
    type: 'clearkey',
    clearKeys: { [zeroB64]: zeroB64 },
  });
  assert.deepEqual(inlinePlan?.drm.clearKeys, {
    '00000000000000000000000000000000': '00000000000000000000000000000000',
  });

  const serverPlan = buildShakaDrmPlan({
    type: 'clearkey',
    licenseUrl: 'https://lic.example/ck',
  });
  assert.deepEqual(serverPlan?.drm.servers, { 'org.w3.clearkey': 'https://lic.example/ck' });
});

test('DASH variant tracks collapse resolution×language combinations into distinct audio choices', () => {
  const tracks = summarizeShakaAudioTracks([
    { id: 1, language: 'en', audioRoles: ['main'], channelsCount: 6, active: false },
    { id: 2, language: 'en', audioRoles: ['main'], channelsCount: 6, active: true }, // 720p of same audio
    { id: 3, language: 'ja', audioRoles: ['main'], channelsCount: 2, active: false },
    { id: 4, language: 'en', audioRoles: ['commentary'], channelsCount: 2, active: false },
  ]);
  assert.equal(tracks.length, 3);
  assert.equal(tracks[0].id, 'en|main');
  assert.equal(tracks[0].active, true);
  assert.match(tracks[0].label, /5\.1/);
  assert.equal(tracks[1].id, 'ja|main');
  assert.equal(tracks[2].id, 'en|commentary');
  assert.match(tracks[2].label, /commentary/);
});

test('DASH text tracks mark CEA-608/708 captions and handle vacuous track lists', () => {
  assert.deepEqual(summarizeShakaAudioTracks([]), []);
  assert.deepEqual(summarizeShakaTextTracks([]), []);
  const subs = summarizeShakaTextTracks([
    { id: 10, language: 'en', kind: 'captions', mimeType: 'application/cea-608', active: true },
    { id: 11, language: 'es', kind: 'subtitles', mimeType: 'application/ttml+xml', active: false },
  ]);
  assert.equal(subs.length, 2);
  assert.match(subs[0].label, /\[CC\]/);
  assert.equal(subs[0].active, true);
  assert.doesNotMatch(subs[1].label, /\[CC\]/);
});
