import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  addRow,
  makeRow,
  MAX_PENDING_ROWS,
  pickRow,
  MAX_ROWS_PER_BATCH,
  prunePending,
  shareableName,
  shareableRepository,
  takeRows,
  validBatch,
  validRow,
} from './feedbackModel.ts';
import type { FeedbackRow } from '../../../src/types/community.ts';

const AT = Date.parse('2026-12-18T10:00:00Z');

test('provider names pass; titles with URLs, queries or paths do not', () => {
  assert.equal(shareableName('HDMovie2'), 'HDMovie2');
  assert.equal(shareableName('Anime Pahe (Sub)'), 'Anime Pahe (Sub)');
  assert.equal(shareableName('  Spaced  '), 'Spaced');
  assert.equal(shareableName('https://site.example/watch?v=1'), undefined);
  assert.equal(shareableName('C:\\Users\\me\\film.mkv'), undefined);
  assert.equal(shareableName('a'.repeat(81)), undefined);
  assert.equal(shareableName(''), undefined);
  assert.equal(shareableName(42), undefined);
});

test('repositories become host/path of a public URL; local and credentialed ones are dropped', () => {
  assert.equal(
    shareableRepository('https://raw.githubusercontent.com/recloudstream/extensions/builds/repo.json'),
    'raw.githubusercontent.com/recloudstream/extensions/builds/repo'
  );
  assert.equal(shareableRepository('https://example.com/'), 'example.com');
  assert.equal(shareableRepository('file:///C:/Users/me/repo.json'), undefined);
  assert.equal(shareableRepository('C:\\repos\\mine.json'), undefined);
  assert.equal(shareableRepository('https://user:pw@example.com/repo.json'), undefined);
  assert.equal(shareableRepository('https://example.com/repo.json?token=abc'), undefined);
  assert.equal(shareableRepository('http://localhost:8080/repo.json'), undefined);
  assert.equal(shareableRepository('http://192.168.1.4/repo.json'), undefined);
  assert.equal(shareableRepository('sideloaded'), undefined);
  assert.equal(shareableRepository(undefined), undefined);
});

test('makeRow keeps only allowed fields and refuses unknown signals', () => {
  const row = makeRow({
    provider: 'Prov',
    extension: 'ProvExt',
    repository: 'https://example.com/r.json',
    signal: 'down',
    reason: 'advert',
    content: 'movie',
    at: AT,
  });
  assert.deepEqual(row, {
    day: '2026-12-18',
    provider: 'Prov',
    extension: 'ProvExt',
    repository: 'example.com/r',
    signal: 'down',
    reason: 'advert',
    content: 'movie',
    count: 1,
  });
  assert.equal(makeRow({ provider: 'Prov', signal: 'watched', at: AT }), null);
  assert.equal(makeRow({ provider: 'https://x.example/?q=dune', signal: 'up', at: AT }), null);
  assert.equal(makeRow({ provider: 'Prov', signal: 'up', count: 0, at: AT }), null);
  // A reason on anything but `down` is dropped, not passed through.
  assert.equal(makeRow({ provider: 'Prov', signal: 'up', reason: 'advert', at: AT })?.reason, undefined);
  assert.equal(makeRow({ provider: 'Prov', signal: 'down', reason: 'because', at: AT })?.reason, undefined);
});

test('day buckets sum counts and clamp to the server caps', () => {
  const pending = new Map<string, FeedbackRow>();
  for (let i = 0; i < 3; i++) addRow(pending, makeRow({ provider: 'P', signal: 'up', at: AT })!);
  for (let i = 0; i < 250; i++) addRow(pending, makeRow({ provider: 'P', signal: 'search_success', at: AT })!);
  const rows = [...pending.values()];
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.signal === 'up')!.count, 1);
  assert.equal(rows.find((r) => r.signal === 'search_success')!.count, 200);
  // Another day is another bucket.
  addRow(pending, makeRow({ provider: 'P', signal: 'up', at: AT + 86_400_000 })!);
  assert.equal(pending.size, 3);
});

test('pruning drops rows past 14 days and the oldest beyond the cap; empty is a no-op', () => {
  const empty = new Map<string, FeedbackRow>();
  assert.equal(prunePending(empty, '2026-12-18'), 0);

  const pending = new Map<string, FeedbackRow>();
  addRow(pending, makeRow({ provider: 'Old', signal: 'up', at: Date.parse('2026-12-01T00:00:00Z') })!);
  addRow(pending, makeRow({ provider: 'New', signal: 'up', at: AT })!);
  assert.equal(prunePending(pending, '2026-12-18'), 1);
  assert.deepEqual([...pending.values()].map((r) => r.provider), ['New']);

  const full = new Map<string, FeedbackRow>();
  for (let i = 0; i < MAX_PENDING_ROWS + 5; i++) {
    addRow(full, makeRow({ provider: `P${i}`, signal: 'up', at: AT - (i % 3) * 86_400_000 })!);
  }
  prunePending(full, '2026-12-18');
  assert.equal(full.size, MAX_PENDING_ROWS);
  // What went was from the oldest day.
  assert.ok([...full.values()].some((r) => r.day === '2026-12-18'));
});

test('takeRows is bounded and oldest first', () => {
  const pending = new Map<string, FeedbackRow>();
  for (let i = 0; i < MAX_ROWS_PER_BATCH + 10; i++) {
    addRow(pending, makeRow({ provider: `P${i}`, signal: 'up', at: AT - (i % 2) * 86_400_000 })!);
  }
  const rows = takeRows(pending);
  assert.equal(rows.length, MAX_ROWS_PER_BATCH);
  assert.equal(rows[0].day, '2026-12-17');
  assert.deepEqual(takeRows(new Map()), []);
});

test('batch validation mirrors the server', () => {
  const row = makeRow({ provider: 'P', signal: 'up', at: AT })!;
  const batch = {
    schema: 1,
    id: '00000000-0000-4000-8000-000000000001',
    install: '00000000-0000-4000-8000-000000000002',
    appVersion: '1.0.3',
    platform: 'win32',
    rows: [row],
  };
  assert.equal(validBatch(batch), true);
  assert.equal(validBatch({ ...batch, rows: [] }), false);
  assert.equal(validBatch({ ...batch, schema: 2 }), false);
  assert.equal(validBatch({ ...batch, install: 'me@example.com' }), false);
  assert.equal(validBatch({ ...batch, rows: [{ ...row, count: 2 }] }), false, 'a thumbs row counts once');
  assert.equal(validBatch({ ...batch, rows: [{ ...row, title: 'Dune' }] }), true, 'extra keys pass validation');
  assert.equal('title' in pickRow({ ...row, title: 'Dune' } as FeedbackRow), false, 'and are stripped before anything is queued');
  assert.equal(validRow({ ...row, provider: 'https://a.example/x' }), false);
  assert.equal(validRow({ ...row, day: '18/12/2026' }), false);
});
