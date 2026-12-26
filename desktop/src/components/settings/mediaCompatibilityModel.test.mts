import { test } from 'node:test';
import assert from 'node:assert/strict';

import type { FormatSupportEntry, FormatSupportReport } from '../../types/media.ts';
import { countByStatus, detailFor, groupEntries, reportAsMarkdown, STATUS_ORDER } from './mediaCompatibilityModel.ts';

const row = (over: Partial<FormatSupportEntry>): FormatSupportEntry => ({
  id: 'x',
  category: 'container',
  label: 'X',
  status: 'ready',
  engines: ['mpv'],
  foundIn: [],
  lacking: [],
  ...over,
});

const report: FormatSupportReport = {
  generatedAt: '2026-12-18T00:00:00.000Z',
  cached: false,
  browserMeasured: true,
  tools: [
    { tool: 'ffmpeg', path: '/usr/bin/ffmpeg', version: '6.1.1', complete: true, counts: { decoders: 1, demuxers: 1, protocols: 1, filters: 1, hwaccels: 0 }, hwaccels: [] },
    { tool: 'mpv', path: null, version: null, complete: false, counts: { decoders: 0, demuxers: 0, protocols: 0, filters: 0, hwaccels: 0 }, hwaccels: [] },
  ],
  entries: [
    row({ id: 'mkv', label: 'MKV (Matroska)' }),
    row({ id: 'evc', category: 'video-codec', label: 'MPEG-5 EVC', status: 'missing', lacking: ['decoder evc', 'decoder libxevd'], priority: 'P2' }),
    row({ id: 'hevc', category: 'video-codec', label: 'H.265 / HEVC', hardwareDecoders: ['d3d11va'], browser: false }),
  ],
};

test('counts cover every status, including the empty ones', () => {
  const counts = countByStatus(report.entries);
  assert.deepEqual(Object.keys(counts), [...STATUS_ORDER]);
  assert.equal(counts.ready, 2);
  assert.equal(counts.missing, 1);
  assert.equal(counts.unknown, 0);
  assert.equal(countByStatus([]).ready, 0);
});

test('groups keep report order and drop categories a filter empties', () => {
  assert.deepEqual(groupEntries(report).map((group) => group.label), ['Containers', 'Video codecs']);
  const missing = groupEntries(report, { status: 'missing' });
  assert.deepEqual(missing.map((group) => group.category), ['video-codec']);
  assert.deepEqual(missing[0].entries.map((entry) => entry.id), ['evc']);
  assert.deepEqual(groupEntries(report, { query: 'hevc' })[0].entries.map((entry) => entry.id), ['hevc']);
  assert.deepEqual(groupEntries(report, { query: 'nothing like this' }), []);
});

test('the detail line says what is missing first, and says listed is not tested', () => {
  assert.equal(detailFor(report.entries[1]), 'Needs decoder evc or decoder libxevd.');
  const hevc = detailFor(report.entries[2]);
  assert.match(hevc, /d3d11va \(not tested on this GPU\)/);
  assert.match(hevc, /cannot decode it, so mpv or a conversion is used/);
  assert.equal(detailFor(report.entries[0]), '');
});

test('the Markdown copy names each tool and escapes table pipes', () => {
  const text = reportAsMarkdown({
    ...report,
    entries: [...report.entries, row({ id: 'p', label: 'Pipe', note: 'a | b' })],
  });
  assert.match(text, /- ffmpeg: 6\.1\.1/);
  assert.match(text, /- mpv: not found/);
  assert.match(text, /\| MPEG-5 EVC \(P2\) \| Decoder missing \| Needs decoder evc or decoder libxevd\. \|/);
  assert.match(text, /a \\\| b/);
});
