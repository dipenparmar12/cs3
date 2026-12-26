import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { FormatSupportService } from './formatSupportService.ts';
import { runToolOffThread } from './toolCapabilities.ts';
import type { ToolResult } from './runTool.ts';

/**
 * The service around the inventory: asked once per binary, remembered, asked
 * again on refresh or when the binary changes, and never cached when a tool
 * did not answer.
 */

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-formats-'));
  const ffmpeg = path.join(dir, 'ffmpeg');
  fs.writeFileSync(ffmpeg, 'build one');
  let calls = 0;
  let timeOut = false;
  const run = async (_command: string, args: string[]): Promise<ToolResult> => {
    calls += 1;
    if (timeOut) return { ok: false, stdout: '', stderr: '', code: null, timedOut: true };
    const last = args[args.length - 1];
    const stdout =
      last === '-version'
        ? 'ffmpeg version 7.1-test'
        : last === '-decoders'
          ? 'Decoders:\n ------\n VFS..D hevc  HEVC\n V....D h264  H.264'
          : '';
    return { ok: true, stdout, stderr: '', code: 0, timedOut: false };
  };
  const service = new FormatSupportService({
    resolveFfmpeg: () => ffmpeg,
    resolveMpv: () => null,
    rendererCapabilities: () => ({ video: { h264: true } }),
    cacheFile: path.join(dir, 'inventory.json'),
    run,
  });
  return {
    dir,
    ffmpeg,
    service,
    calls: () => calls,
    setTimeOut: (value: boolean) => {
      timeOut = value;
    },
  };
}

test('asked once, then read from the cache until the binary changes', async () => {
  const s = setup();
  const first = await s.service.getReport();
  assert.equal(first.cached, false);
  assert.equal(s.calls(), 6, 'six ffmpeg questions; mpv absent asks nothing');
  assert.equal(first.entries.find((row) => row.id === 'hevc')?.status, 'ready');
  assert.equal(first.entries.find((row) => row.id === 'h264')?.browser, true);
  assert.equal(first.tools.find((tool) => tool.tool === 'ffmpeg')?.version, '7.1-test');

  const second = await s.service.getReport();
  assert.equal(second.cached, true);
  assert.equal(s.calls(), 6, 'nothing asked the second time');

  const refreshed = await s.service.getReport({ refresh: true });
  assert.equal(refreshed.cached, false);
  assert.equal(s.calls(), 12);

  fs.writeFileSync(s.ffmpeg, 'a different, longer build');
  const changed = await s.service.getReport();
  assert.equal(changed.cached, false);
  assert.equal(s.calls(), 18);
});

test('a tool that did not answer is not remembered', async () => {
  const s = setup();
  s.setTimeOut(true);
  const first = await s.service.getReport();
  assert.equal(first.entries.find((row) => row.id === 'hevc')?.status, 'unknown');
  s.setTimeOut(false);
  const second = await s.service.getReport();
  assert.equal(second.cached, false, 'the timed-out answer was not kept');
  assert.equal(second.entries.find((row) => row.id === 'hevc')?.status, 'ready');
});

test('two panels asking at once share one round of questions', async () => {
  const s = setup();
  const [a, b] = await Promise.all([s.service.getReport(), s.service.getReport()]);
  assert.equal(a, b);
  assert.equal(s.calls(), 6);
});

function installed(name: string): string | null {
  try {
    const found = execFileSync(process.platform === 'win32' ? 'where' : 'which', [name], { encoding: 'utf8' })
      .split(/\r?\n/)[0]
      ?.trim();
    return found || null;
  } catch {
    return null;
  }
}

test('against the real ffmpeg and mpv on this machine, when present', async (t) => {
  const ffmpeg = installed('ffmpeg');
  const mpv = installed('mpv');
  if (!ffmpeg && !mpv) {
    t.skip('neither ffmpeg nor mpv is installed');
    return;
  }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-formats-real-'));
  const service = new FormatSupportService({
    resolveFfmpeg: () => ffmpeg,
    resolveMpv: () => mpv,
    rendererCapabilities: () => null,
    cacheFile: path.join(dir, 'inventory.json'),
    run: runToolOffThread,
  });
  const report = await service.getReport();
  for (const tool of report.tools) {
    if (tool.path) assert.equal(tool.complete, true, `${tool.tool} answered every question`);
  }
  const status = (id: string) => report.entries.find((row) => row.id === id)?.status;
  // Every build of either tool anyone ships decodes these.
  assert.equal(status('h264'), 'ready');
  assert.equal(status('aac'), 'ready');
  if (ffmpeg) assert.equal(status('mkv'), 'ready');
});
