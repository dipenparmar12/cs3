import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { FORMAT_CATALOG, FORMAT_CATEGORY_ORDER, type FormatCatalogEntry } from './formatCatalog.ts';
import {
  buildFormatReport,
  decideFormat,
  emptyInventory,
  parseFfmpegDecoders,
  parseFfmpegDemuxers,
  parseFfmpegFilters,
  parseFfmpegHwaccels,
  parseFfmpegProtocols,
  parseMpvDecoders,
  parseMpvHwdec,
  parseMpvProtocols,
  parseToolVersion,
  probeTool,
  rememberedFor,
  toStore,
  type ToolInventory,
} from './formatInventory.ts';
import type { ToolResult } from './runTool.ts';

/**
 * Issue #64 §11: what the installed tools can read, asked rather than assumed.
 *
 * The fixtures are real output, captured from Ubuntu's ffmpeg 6.1.1 and mpv
 * 0.37.0 on 2026-12-18. The parsers are line-shape readers, so they are tested
 * against what the binaries actually print, not against strings written to
 * agree with the parser.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => fs.readFileSync(path.join(here, 'fixtures', 'tool-help', name), 'utf8');

const ffmpeg61: ToolInventory = {
  tool: 'ffmpeg',
  fingerprint: { path: '/usr/bin/ffmpeg', size: 1, mtimeMs: 1 },
  version: parseToolVersion(fixture('ffmpeg-6.1-version.txt')),
  complete: true,
  decoders: parseFfmpegDecoders(fixture('ffmpeg-6.1-decoders.txt')),
  demuxers: parseFfmpegDemuxers(fixture('ffmpeg-6.1-demuxers.txt')),
  protocols: parseFfmpegProtocols(fixture('ffmpeg-6.1-protocols.txt')),
  filters: parseFfmpegFilters(fixture('ffmpeg-6.1-filters.txt')),
  hwaccels: parseFfmpegHwaccels(fixture('ffmpeg-6.1-hwaccels.txt')),
  hwdec: {},
};

const mpv037: ToolInventory = {
  tool: 'mpv',
  fingerprint: { path: '/usr/bin/mpv', size: 2, mtimeMs: 2 },
  version: parseToolVersion(fixture('mpv-0.37-version.txt')),
  complete: true,
  decoders: [...parseMpvDecoders(fixture('mpv-0.37-vd.txt')), ...parseMpvDecoders(fixture('mpv-0.37-ad.txt'))],
  demuxers: [],
  protocols: parseMpvProtocols(fixture('mpv-0.37-protocols.txt')),
  filters: [],
  hwaccels: [],
  hwdec: parseMpvHwdec(fixture('mpv-0.37-hwdec.txt')),
};

test('ffmpeg -decoders: every row after the rule, none of the legend', () => {
  const names = ffmpeg61.decoders;
  for (const name of ['h264', 'hevc', 'av1', 'vp9', 'truehd', 'dca', 'eac3', 'pgssub', 'subrip', 'mpeg2video']) {
    assert.ok(names.includes(name), `${name} should be listed`);
  }
  // The legend above the rule has V....., A..... rows that are not decoders.
  assert.ok(!names.includes('='));
  assert.ok(!names.includes('Video'));
  // Real line count: 544 lines, 10 of them legend and rule.
  assert.equal(names.length, 534);
});

test('ffmpeg -demuxers: comma families split, legend skipped', () => {
  const names = ffmpeg61.demuxers;
  for (const name of ['matroska', 'webm', 'mov', 'mp4', '3gp', 'mpegts', 'rm', 'mxf', 'nut', 'ogg', 'asf', 'avi', 'flv', 'rtsp', 'evc', 'vvc']) {
    assert.ok(names.includes(name), `${name} should be listed`);
  }
  assert.ok(!names.includes('='));
});

test('ffmpeg 7.x -demuxers: the device column does not become a name', () => {
  // The 7.x layout, from fftools/opt_common.c: " %c%c%c %-15s %s".
  const text = [
    'File formats:',
    ' D.. = Demuxing supported',
    ' .E. = Muxing supported',
    ' ..d = Is a device',
    ' ---',
    ' D   aac             raw ADTS AAC (Advanced Audio Coding)',
    ' D d dshow           DirectShow capture',
    ' DE  matroska,webm   Matroska / WebM',
  ].join('\n');
  assert.deepEqual(parseFfmpegDemuxers(text), ['aac', 'dshow', 'matroska', 'webm']);
});

test('ffmpeg -protocols: input side only', () => {
  const names = ffmpeg61.protocols;
  for (const name of ['http', 'https', 'file', 'rtmp', 'rtmps', 'rtp', 'srtp', 'udp', 'mmsh', 'bluray', 'hls']) {
    assert.ok(names.includes(name), `${name} should be listed`);
  }
  assert.ok(!names.includes('Input:'));
  assert.ok(!names.includes('Output:'));
});

test('ffmpeg -filters and -hwaccels', () => {
  for (const name of ['zscale', 'tonemap', 'bwdif', 'yadif']) assert.ok(ffmpeg61.filters.includes(name), name);
  assert.ok(!ffmpeg61.filters.includes('='));
  assert.deepEqual(ffmpeg61.hwaccels, ['vdpau', 'cuda', 'vaapi', 'qsv', 'drm', 'opencl', 'vulkan']);
});

test('mpv decoders keep the decoder name, not the codec a wrapper wraps', () => {
  assert.ok(mpv037.decoders.includes('hevc'));
  assert.ok(mpv037.decoders.includes('hevc_qsv'));
  assert.ok(mpv037.decoders.includes('truehd'));
  assert.ok(!mpv037.decoders.includes('(hevc)'));
  assert.ok(!mpv037.decoders.includes('Video'));
});

test('mpv protocols and hardware decoders per codec', () => {
  for (const name of ['rtsp', 'rtmp', 'http', 'https', 'mmsh']) assert.ok(mpv037.protocols.includes(name), name);
  assert.ok(mpv037.hwdec.hevc?.includes('nvdec'));
  assert.ok(mpv037.hwdec.hevc?.includes('vaapi'));
  // `auto-copy-safe` and friends name no codec.
  assert.equal(Object.keys(mpv037.hwdec).some((codec) => codec.startsWith('auto')), false);
});

test('versions read from the first line', () => {
  assert.equal(ffmpeg61.version, '6.1.1-3ubuntu5');
  assert.equal(mpv037.version, '0.37.0');
});

const entry = (id: string): FormatCatalogEntry => {
  const found = FORMAT_CATALOG.find((row) => row.id === id);
  assert.ok(found, `catalogue has ${id}`);
  return found!;
};

test('a routed format with its decoder present is ready, and says where it was found', () => {
  const hevc = decideFormat(entry('hevc'), [ffmpeg61, mpv037], { video: { hevc: false } });
  assert.equal(hevc.status, 'ready');
  assert.deepEqual(hevc.foundIn, ['ffmpeg:hevc', 'mpv:hevc']);
  assert.equal(hevc.browser, false);
  assert.ok(hevc.hardwareDecoders?.includes('nvdec'));
});

test('a decoder absent from every tool is missing, and names what was looked for', () => {
  // Ubuntu's 6.1 build has the evc demuxer but no evc decoder: the container
  // opens and the picture never decodes. Exactly the case issue #64 warns about.
  assert.ok(ffmpeg61.demuxers.includes('evc'));
  const evc = decideFormat(entry('evc'), [ffmpeg61, mpv037], null);
  assert.equal(evc.status, 'missing');
  assert.deepEqual(evc.lacking, ['decoder evc', 'decoder libxevd']);
  assert.deepEqual(evc.foundIn, []);
});

test('no tools at all is unknown, never missing', () => {
  const none = [emptyInventory('ffmpeg'), emptyInventory('mpv')];
  assert.equal(decideFormat(entry('hevc'), none, null).status, 'unknown');
  // A row with nothing to check still reports its route.
  assert.equal(decideFormat(entry('torrent'), none, null).status, 'ready');
  assert.equal(decideFormat(entry('hdr10'), none, null).status, 'conditional');
});

test('mpv saying nothing about demuxers does not make a container missing', () => {
  // mpv has no demuxer listing. With ffmpeg absent, a container is unknown.
  const mkv = decideFormat(entry('mkv'), [emptyInventory('ffmpeg'), mpv037], null);
  assert.equal(mkv.status, 'unknown');
});

test('an incomplete inventory is not asked, so a timeout is not a missing decoder', () => {
  const timedOut: ToolInventory = { ...ffmpeg61, complete: false, decoders: [] };
  assert.equal(decideFormat(entry('hevc'), [timedOut], null).status, 'unknown');
});

test('not-integrated outranks a present decoder, unless live EME CDM support is measured on this machine', () => {
  assert.equal(decideFormat(entry('bluray'), [ffmpeg61], null).status, 'not-integrated');
  assert.equal(decideFormat(entry('fairplay'), [ffmpeg61, mpv037], null).status, 'not-integrated');
  // A stream that needs a licence is never promised, only named with what it needs.
  assert.equal(decideFormat(entry('widevine'), [ffmpeg61, mpv037], null).status, 'conditional');
  assert.equal(decideFormat(entry('widevine'), [ffmpeg61, mpv037], { video: {}, eme: { widevine: false } }).status, 'conditional');

  const ecsWidevine = decideFormat(entry('widevine'), [ffmpeg61, mpv037], { video: {}, eme: { widevine: true } });
  assert.equal(ecsWidevine.status, 'ready');
  assert.deepEqual(ecsWidevine.foundIn, ['eme:widevine']);

  const winPlayReady = decideFormat(entry('playready'), [ffmpeg61, mpv037], { video: {}, eme: { playready: true } });
  assert.equal(winPlayReady.status, 'ready');
  assert.deepEqual(winPlayReady.foundIn, ['eme:playready']);
});

test('FFmpeg 7.1+ upgrades native USAC / xHE-AAC support to ready while 6.1 stays unverified', () => {
  assert.equal(decideFormat(entry('usac'), [ffmpeg61, mpv037], null).status, 'unverified');
  const ffmpeg91: ToolInventory = { ...ffmpeg61, version: '9.1-essentials_build' };
  const usac = decideFormat(entry('usac'), [ffmpeg91, mpv037], null);
  assert.equal(usac.status, 'ready');
  assert.deepEqual(usac.foundIn, ['ffmpeg:aac(usac)']);
});

test('a protocol found only through mpv still counts', () => {
  // ffmpeg lists RTSP as a demuxer, not a protocol; mpv lists rtsp://.
  const rtsp = decideFormat(entry('rtsp'), [emptyInventory('ffmpeg'), mpv037], null);
  assert.equal(rtsp.status, 'ready');
  assert.deepEqual(rtsp.foundIn, ['mpv:rtsp']);
});

test('the HDR conversion row follows the zscale filter', () => {
  assert.equal(decideFormat(entry('tonemap'), [ffmpeg61], null).status, 'ready');
  const withoutZscale: ToolInventory = { ...ffmpeg61, filters: ffmpeg61.filters.filter((name) => name !== 'zscale') };
  assert.equal(decideFormat(entry('tonemap'), [withoutZscale], null).status, 'missing');
});

test('the catalogue: unique ids, known categories, every requirement named', () => {
  const ids = new Set<string>();
  for (const row of FORMAT_CATALOG) {
    assert.ok(!ids.has(row.id), `duplicate id ${row.id}`);
    ids.add(row.id);
    assert.ok(FORMAT_CATEGORY_ORDER.includes(row.category), `${row.id} category`);
    for (const requirement of row.requires ?? []) assert.ok(requirement.name.length > 0, row.id);
  }
  // All seven categories are populated.
  for (const category of FORMAT_CATEGORY_ORDER) {
    assert.ok(FORMAT_CATALOG.some((row) => row.category === category), `${category} has rows`);
  }
});

test('every requirement name exists in some real tool build, or is a known optional library', () => {
  // A misspelt decoder name would read `missing` on every machine forever.
  // Names below come from optional external libraries or newer FFmpeg releases
  // that the 6.1 fixture does not carry.
  const optional = new Set([
    'libaom-av1', 'libvpx', 'libvpx-vp9', 'vvc', 'libvvdec', 'evc', 'libxevd', 'libuavs3d', 'libdavs2', 'aac_fixed',
    'libfdk_aac', 'ac4', 'libmpeghdec', 'mpegh_3d_audio', 'iamf', 'libopencore_amrnb', 'srt', 'libzvbi_teletextdec',
    'libsrt', 'rist', 'librist', 'icecast', 'mpegps', 'libopus', 'libvorbis',
  ]);
  const everything = new Set([
    ...ffmpeg61.decoders, ...ffmpeg61.demuxers, ...ffmpeg61.protocols, ...ffmpeg61.filters,
    ...mpv037.decoders, ...mpv037.protocols,
  ]);
  const unknown: string[] = [];
  for (const row of FORMAT_CATALOG) {
    for (const requirement of row.requires ?? []) {
      if (!everything.has(requirement.name) && !optional.has(requirement.name)) unknown.push(`${row.id}: ${requirement.name}`);
    }
  }
  assert.deepEqual(unknown, []);
});

test('on the fixture machine, the common formats are ready and none is unknown', () => {
  const report = buildFormatReport([ffmpeg61, mpv037], null, { cached: false, now: new Date(0) });
  const status = (id: string) => report.entries.find((row) => row.id === id)?.status;
  for (const id of ['mp4', 'mkv', 'webm', 'avi', 'mpegts', 'h264', 'hevc', 'av1', 'vp9', 'aac', 'ac3', 'eac3', 'dts', 'srt', 'ass', 'http']) {
    assert.equal(status(id), 'ready', id);
  }
  assert.equal(report.entries.filter((row) => row.status === 'unknown').length, 0);
  assert.equal(report.entries.length, FORMAT_CATALOG.length);
  assert.equal(report.browserMeasured, false);
  assert.equal(report.generatedAt, '1970-01-01T00:00:00.000Z');
  // Sorted by category, catalogue order within each.
  const categories = report.entries.map((row) => FORMAT_CATEGORY_ORDER.indexOf(row.category));
  assert.deepEqual(categories, [...categories].sort((a, b) => a - b));
});

test('probeTool asks each question and marks a timeout incomplete', async () => {
  const answers: Record<string, string> = {
    '-version': fixture('ffmpeg-6.1-version.txt'),
    '-decoders': fixture('ffmpeg-6.1-decoders.txt'),
    '-demuxers': fixture('ffmpeg-6.1-demuxers.txt'),
    '-protocols': fixture('ffmpeg-6.1-protocols.txt'),
    '-filters': fixture('ffmpeg-6.1-filters.txt'),
    '-hwaccels': fixture('ffmpeg-6.1-hwaccels.txt'),
  };
  const asked: string[][] = [];
  const run = async (_command: string, args: string[]): Promise<ToolResult> => {
    asked.push(args);
    const key = args[args.length - 1];
    return { ok: true, stdout: answers[key] ?? '', stderr: '', code: 0, timedOut: false };
  };
  const inventory = await probeTool('ffmpeg', '/usr/bin/ffmpeg', ffmpeg61.fingerprint, run);
  assert.equal(inventory.complete, true);
  assert.deepEqual(inventory.decoders, ffmpeg61.decoders);
  assert.equal(asked.length, 6);

  const slow = async (_command: string, args: string[]): Promise<ToolResult> =>
    args.includes('-filters')
      ? { ok: false, stdout: '', stderr: '', code: null, timedOut: true }
      : run(_command, args);
  assert.equal((await probeTool('ffmpeg', '/usr/bin/ffmpeg', ffmpeg61.fingerprint, slow)).complete, false);

  // No binary: nothing asked, nothing claimed.
  asked.length = 0;
  const none = await probeTool('mpv', null, null, run);
  assert.equal(none.complete, false);
  assert.equal(asked.length, 0);
});

test('a remembered inventory holds only for the same binary, and only if complete', () => {
  const stored = toStore([ffmpeg61, { ...mpv037, complete: false }]);
  assert.equal(stored.inventories.length, 1, 'an incomplete answer is not kept');
  assert.ok(rememberedFor(stored, 'ffmpeg', { path: '/usr/bin/ffmpeg', size: 1, mtimeMs: 1 }));
  assert.equal(rememberedFor(stored, 'ffmpeg', { path: '/usr/bin/ffmpeg', size: 9, mtimeMs: 1 }), null);
  assert.equal(rememberedFor(stored, 'mpv', { path: '/usr/bin/mpv', size: 2, mtimeMs: 2 }), null);
  assert.equal(rememberedFor(stored, 'ffmpeg', null), null);
  assert.equal(rememberedFor({ ...stored, version: 0 }, 'ffmpeg', { path: '/usr/bin/ffmpeg', size: 1, mtimeMs: 1 }), null);
  assert.equal(rememberedFor(null, 'ffmpeg', { path: '/usr/bin/ffmpeg', size: 1, mtimeMs: 1 }), null);
});
