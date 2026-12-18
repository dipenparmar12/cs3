import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CommunityFeedback, RATINGS_TTL_MS, SEND_INTERVAL_MS } from './communityFeedback.ts';
import type { CommunityTransport, SubmitResult } from './communityTransport.ts';
import type { CommunityRatingsSnapshot, FeedbackBatch } from '../../../src/types/community.ts';

class FakeTransport implements CommunityTransport {
  batches: FeedbackBatch[] = [];
  results: SubmitResult[] = [];
  ratingsCalls = 0;
  ratings: CommunityRatingsSnapshot = {
    generatedAt: '2026-12-18T00:00:00Z',
    windowDays: 90,
    providers: [{ provider: 'P', extension: 'PExt', installs: 9, up: 7, down: 1, reasons: {}, engaged: 0, abandoned: 0, clip: 0, stages: {} }],
  };
  async submit(batch: FeedbackBatch): Promise<SubmitResult> {
    this.batches.push(structuredClone(batch));
    return this.results.shift() ?? { ok: true, status: 'accepted' };
  }
  async fetchRatings(): Promise<CommunityRatingsSnapshot> {
    this.ratingsCalls++;
    return this.ratings;
  }
}

let counter = 0;
const newId = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, '0')}`;

function setup(over: { transport?: FakeTransport | null; private?: boolean; dir?: string } = {}) {
  const dir = over.dir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-community-'));
  let now = Date.parse('2026-12-18T10:00:00Z');
  let isPrivate = over.private ?? false;
  const transport = over.transport === undefined ? new FakeTransport() : over.transport;
  const service = new CommunityFeedback({
    directory: dir,
    transport,
    isPrivate: () => isPrivate,
    appVersion: '1.0.3',
    platform: 'linux',
    now: () => now,
    newId,
  });
  return {
    dir,
    service,
    transport,
    advance: (ms: number) => {
      now += ms;
    },
    setPrivate: (value: boolean) => {
      isPrivate = value;
    },
  };
}

test('defaults: nothing shared, community not used, not asked', () => {
  const { service } = setup();
  assert.deepEqual(service.getSettings(), { share: false, useCommunity: false, asked: false });
  assert.equal(service.state().pendingRows, 0);
});

test('a vote counts locally without sharing, once per provider and work', () => {
  const { service, transport } = setup();
  assert.deepEqual(service.rate({ provider: 'P', work: 'tt123', vote: 'down', reason: 'advert' }), {
    ok: true,
    recorded: 'local',
  });
  assert.deepEqual(service.viewerVotes('P'), { up: 0, down: 1 });
  assert.equal(service.hasRated('P', 'tt123'), 'down');
  assert.equal(service.hasRated('P', 'tt999'), null);
  assert.equal(service.hasRated('Other', 'tt123'), null);
  assert.deepEqual(service.rate({ provider: 'P', work: 'tt123', vote: 'up' }), { ok: false, reason: 'already-rated' });
  assert.equal(service.state().pendingRows, 0, 'nothing queued while sharing is off');
  assert.equal(transport!.batches.length, 0);
});

test('private sessions record nothing at all', () => {
  const { service } = setup({ private: true });
  service.setSettings({ share: true });
  assert.deepEqual(service.rate({ provider: 'P', work: 'w', vote: 'up' }), { ok: false, reason: 'private' });
  service.observeOutcome('P', 'search', 'success');
  assert.equal(service.state().pendingRows, 0);
  assert.equal(service.viewerVotes('P'), undefined);
});

test('the local file stores works as hashes, never as given', () => {
  const { service, dir } = setup();
  service.rate({ provider: 'P', work: 'Dune Part Two (2024)', vote: 'up' });
  service.flushToDisk();
  const text = fs.readFileSync(path.join(dir, 'cs3-community.json'), 'utf8');
  assert.equal(text.includes('Dune'), false);
});

test('sharing queues day buckets and sends one batch with the same id on retry', async () => {
  const { service, transport, advance } = setup();
  service.setSettings({ share: true });
  service.rate({ provider: 'P', work: 'w1', vote: 'up' }, { extension: 'PExt', repository: 'https://example.com/repo.json' });
  for (let i = 0; i < 5; i++) service.observeOutcome('P', 'search', 'success', { extension: 'PExt' });
  service.observeOutcome('P', 'links', 'empty');
  service.observeImplicit('P', 'clip');
  assert.equal(service.state().pendingRows, 4);

  transport!.results.push({ ok: false, retry: true, reason: 'network' });
  await service.send();
  assert.equal(transport!.batches.length, 1);
  assert.equal(service.state().lastError, 'network');
  assert.equal(service.state().pendingRows, 4, 'the failed batch is kept');

  // Backed off: an immediate retry does nothing.
  await service.send();
  assert.equal(transport!.batches.length, 1);

  advance(2 * 60 * 1000);
  await service.send();
  assert.equal(transport!.batches.length, 2);
  assert.equal(transport!.batches[1].id, transport!.batches[0].id, 'a retry reuses the batch id');
  assert.equal(service.state().pendingRows, 0);

  const sent = transport!.batches[1];
  assert.equal(sent.install.length, 36);
  const search = sent.rows.find((r) => r.signal === 'search_success');
  assert.deepEqual(search, { day: '2026-12-18', provider: 'P', extension: 'PExt', signal: 'search_success', count: 5 });
  assert.equal(sent.rows.find((r) => r.signal === 'up')?.repository, 'example.com/repo');
  // Nothing about the work went out.
  assert.equal(JSON.stringify(sent).includes('w1'), false);
});

test('sending waits for the interval unless forced; a final refusal drops the batch', async () => {
  const { service, transport, advance } = setup();
  service.setSettings({ share: true });
  service.observeOutcome('P', 'search', 'success');
  await service.send();
  assert.equal(transport!.batches.length, 1);

  service.observeOutcome('P', 'search', 'failure');
  await service.send();
  assert.equal(transport!.batches.length, 1, 'too soon');
  advance(SEND_INTERVAL_MS);
  transport!.results.push({ ok: false, retry: false, reason: 'daily limit reached' });
  await service.send();
  assert.equal(transport!.batches.length, 2);
  assert.equal(service.state().pendingRows, 0);
  assert.equal(service.state().lastError, 'daily limit reached');
});

test('turning sharing off drops the queue and replaces the installation id', async () => {
  const { service, transport } = setup();
  service.setSettings({ share: true });
  service.observeOutcome('P', 'search', 'success');
  await service.send();
  const firstInstall = transport!.batches[0].install;
  service.observeOutcome('P', 'search', 'success');
  service.setSettings({ share: false });
  assert.equal(service.state().pendingRows, 0);
  service.setSettings({ share: true });
  service.observeOutcome('P', 'search', 'success');
  await service.send(true);
  assert.notEqual(transport!.batches[1].install, firstInstall);
});

test('unconfigured builds keep local votes and never queue or call out', async () => {
  const { service } = setup({ transport: null });
  service.setSettings({ share: true, useCommunity: true });
  assert.deepEqual(service.rate({ provider: 'P', work: 'w', vote: 'up' }), { ok: true, recorded: 'local' });
  service.observeOutcome('P', 'search', 'success');
  await service.send(true);
  await service.refreshRatings(true);
  assert.equal(service.state().configured, false);
  assert.equal(service.state().pendingRows, 0);
});

test('community ratings: fetched only when wanted, at most daily, and survive a restart', async () => {
  const transport = new FakeTransport();
  const first = setup({ transport });
  await first.service.refreshRatings();
  assert.equal(transport.ratingsCalls, 0, 'not fetched while the viewer has not opted in');
  assert.equal(first.service.community('P', 'PExt'), undefined);

  first.service.setSettings({ useCommunity: true });
  await first.service.refreshRatings();
  await first.service.refreshRatings();
  assert.equal(transport.ratingsCalls, 1);
  assert.equal(first.service.community('P', 'PExt')?.up, 7);
  first.advance(RATINGS_TTL_MS);
  await first.service.refreshRatings();
  assert.equal(transport.ratingsCalls, 2);
  first.service.flushToDisk();

  const second = setup({ transport: null, dir: first.dir });
  assert.equal(second.service.community('P', 'PExt')?.up, 7, 'cached copy works offline');
  second.service.setSettings({ useCommunity: false });
  assert.equal(second.service.community('P', 'PExt'), undefined, 'switching off takes effect at once');
});

test('a damaged file starts fresh', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-community-'));
  fs.writeFileSync(path.join(dir, 'cs3-community.json'), '{not json');
  const { service } = setup({ dir });
  assert.deepEqual(service.getSettings(), { share: false, useCommunity: false, asked: false });
});

test('pending rows read back from disk are re-validated and stripped', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-community-'));
  fs.writeFileSync(
    path.join(dir, 'cs3-community.json'),
    JSON.stringify({
      version: 1,
      settings: { share: true, useCommunity: false, asked: true },
      install: '00000000-0000-4000-8000-00000000abcd',
      salt: 'saltsaltsaltsaltsalt',
      rated: [],
      votes: {},
      pending: [
        { day: '2026-12-18', provider: 'P', signal: 'up', count: 1, title: 'Dune' },
        { day: '2026-12-18', provider: 'https://x.example/?q=dune', signal: 'up', count: 1 },
      ],
    })
  );
  const { service } = setup({ dir });
  assert.equal(service.state().pendingRows, 1);
  service.flushToDisk();
  assert.equal(fs.readFileSync(path.join(dir, 'cs3-community.json'), 'utf8').includes('Dune'), false);
});
