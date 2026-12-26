import assert from 'node:assert/strict';
import fs from 'node:fs';
import { test } from 'node:test';
import type { DownloadTask } from '../../src/types/download.ts';
import type { SourceCapabilityModel } from '../../src/types/media.ts';
import { PrivacyMode, resetPrivacyModeForTests } from '../cs3/privacyMode.ts';
import { currentProfileId, runAsProfile, setActiveProfileId } from '../profiles/profileContext.ts';
import { CompletedMedia, recoveryReason } from './completedMedia.ts';

const stat = fs.statSync(new URL(import.meta.url));
const source = {
  provider: 'Fixture', url: 'https://cdn.example/video?id=1&sig=first',
  headers: { Cookie: 'session=viewer', Referer: 'https://viewer.example/' },
};

function fixture() {
  const task: DownloadTask = {
    id: 'movie', targetFilePath: 'movie.mp4', profileId: currentProfileId(),
    parentId: 'fixture', title: 'Movie', totalBytes: stat.size, bytesDownloaded: stat.size,
    createdTime: Date.now(), etaSeconds: 0, downloadSpeed: 0,
    state: 'Completed', providerName: source.provider, headers: source.headers,
    link: { url: source.url, referer: source.headers.Referer, source: 'host', name: 'test', quality: 720 },
  };
  const queue = new Map([[task.id, task]]);
  const media = new CompletedMedia(queue);
  return { media, task, queue };
}

test('a restored completed row and a renderer copy cannot create evidence', () => {
  const { media, task, queue } = fixture();
  assert.equal(media.find(source), undefined);
  media.remember(task, stat, stat.size);
  const receipt = media.find(source)!;
  assert.ok(receipt.allowed());
  assert.ok(!JSON.stringify(receipt).includes('session=viewer'));
  queue.set(task.id, { ...task });
  assert.ok(!receipt.allowed());
  assert.equal(media.find(source), undefined);
});

test('only the same provider, signed URL and unambiguous request context match', () => {
  const { media, task } = fixture();
  media.remember(task, stat, stat.size);
  assert.ok(media.find({ ...source, headers: { referer: source.headers.Referer, cookie: source.headers.Cookie } }));
  for (const change of [
    { provider: 'Other' }, { url: source.url + '2' }, { headers: {} },
    { headers: { ...source.headers, Cookie: 'session=other' } },
    { headers: { ...source.headers, cookie: source.headers.Cookie } },
    { headers: { ...source.headers, Referer: 'https://other.example/' } },
  ]) assert.equal(media.find({ ...source, ...change }), undefined);
  task.link.referer = 'https://other.example/';
  media.remember(task, stat, stat.size);
  assert.equal(media.find(source), undefined);
});

test('a profile switch, incognito or removal revokes an issued route', () => {
  const { media, task, queue } = fixture();
  const profile = currentProfileId();
  const privacy = new PrivacyMode({ getBool: () => false, setBool() {} }, currentProfileId);
  try {
    media.remember(task, stat, stat.size);
    const receipt = media.find(source)!;
    assert.equal(runAsProfile('another', () => media.find(source)), undefined);
    setActiveProfileId('another');
    assert.equal(receipt.allowed(), false);
    setActiveProfileId(profile);
    privacy.setActive(true);
    assert.equal(receipt.allowed(), false);
    assert.equal(media.find(source), undefined);
    privacy.setActive(false);
    queue.clear();
    assert.equal(receipt.allowed(), false);
  } finally {
    setActiveProfileId(profile);
    resetPrivacyModeForTests();
  }
});

test('recovery is stricter than the normal completion tolerance', () => {
  const { media, task } = fixture();
  for (const bytes of [0, stat.size - 1, stat.size + 1]) {
    media.remember(task, stat, bytes);
    assert.equal(media.find(source), undefined);
  }
  for (const change of [
    { state: 'Downloading' }, { isPrivate: true }, { skipMediaRecovery: true },
    { link: { ...task.link, drm: { scheme: 'unknown' } } },
    { link: { ...task.link, isDash: true } }, { link: { ...task.link, isM3u8: true } },
  ]) {
    const f = fixture();
    Object.assign(f.task, change);
    f.media.remember(f.task, stat, stat.size);
    assert.equal(f.media.find(source), undefined);
  }
});

test('a receipt ages out for new preparations without ending an active movie', context => {
  context.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const { media, task } = fixture();
  media.remember(task, stat, stat.size);
  const receipt = media.find(source)!;
  context.mock.timers.tick(30 * 60_000);
  assert.equal(media.find(source), undefined);
  assert.ok(receipt.allowed());
});

test('only range and transport evidence permits recovery, never a restriction or generic probe failure', () => {
  const model = { transport: 'progressive', drm: { type: 'none' },
    inspectionStatus: 'inspected', supportsRangeRequests: false } as SourceCapabilityModel;
  assert.equal(recoveryReason(source, model), undefined);
  assert.equal(recoveryReason({ ...source, force: true }, model), 'range');
  assert.equal(recoveryReason({ ...source, force: true }, { ...model, supportsRangeRequests: true }), undefined);
  for (const status of [undefined, 200, 401, 403, 404, 410, 429, 451, 416, 502]) {
    const failure = { reason: 'failure', status, dead: true };
    assert.equal(recoveryReason(source, { ...model, failure }),
      status === 416 ? 'range' : status === 502 ? 'transport' : undefined);
    assert.equal(recoveryReason(source, { ...model, failure: { ...failure, kind: 'login' } }), undefined);
    assert.equal(recoveryReason({ ...source, drm: { scheme: 'unknown' } }, { ...model, failure }), undefined);
    assert.equal(recoveryReason(source, { ...model, failure, requiresEmeDecryption: true }), undefined);
    assert.equal(recoveryReason(source, { ...model, failure, transport: 'hls' }), undefined);
  }
});
