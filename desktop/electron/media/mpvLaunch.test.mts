/**
 * Starting mpv when mpv is not exactly the build we wrote the arguments for.
 *
 * A stand-in mpv (a Node script that answers the JSON IPC) rather than the real
 * one, because the cases are the ones a good build never shows: an option this
 * release does not know, and a graphics driver that refuses the first output.
 * mpv exits on an argument it cannot parse, so one wrong option took every
 * stream away from the native engine and sent 4K HEVC to a software re-encode
 * (2026-12-24, `--video-rotate=auto`).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { MpvSnapshot } from '../../src/types/mpv.ts';
import { MpvEngine } from './mpvEngine.ts';

const skip = process.platform === 'win32' ? 'the stand-in is a shebang script' : false;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-fake-mpv-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/**
 * `refuses`: option names it cannot parse. `noOutput`: `--vo` values that will not
 * open. `hangsUp`: the first one started drops the control channel at its first
 * film, before or after answering, and stays alive.
 */
function fakeMpv(name: string, refuses: string[], noOutput: string[] = [], hangsUp?: 'before' | 'after') {
  const file = path.join(dir, name);
  const starts = `${file}.starts`;
  fs.writeFileSync(file, `#!${process.execPath}
const net = require('net'), fs = require('fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(starts)}, JSON.stringify(args) + '\\n');
const hangsUp = fs.readFileSync(${JSON.stringify(starts)}, 'utf8').trim().split('\\n').length === 1 && ${JSON.stringify(hangsUp ?? '')};
const value = (n) => args.find((a) => a.startsWith('--' + n + '='))?.slice(n.length + 3);
for (const n of ${JSON.stringify(refuses)}) if (value(n) !== undefined) {
  console.error('Error parsing option ' + n + ' (option not found)');
  process.exit(1);
}
if (${JSON.stringify(noOutput)}.includes(value('vo'))) {
  console.error('Error opening/initializing the VO window.');
  process.exit(1);
}
net.createServer((s) => {
  const send = (o) => s.write(JSON.stringify(o) + '\\n');
  let rest = '';
  s.on('data', (d) => {
    rest += d;
    const lines = rest.split('\\n');
    rest = lines.pop();
    for (const line of lines.filter(Boolean)) {
      const { command, request_id } = JSON.parse(line);
      if (command[0] === 'loadfile' && hangsUp === 'before') return s.destroy();
      send({ request_id, error: 'success' });
      if (command[0] === 'loadfile') {
        send({ event: 'start-file' });
        send({ event: 'file-loaded' });
        send({ event: 'property-change', name: 'time-pos', data: 1 });
        if (hangsUp) setTimeout(() => s.destroy(), 50);
      }
      if (command[0] === 'quit') process.exit(0);
    }
  });
}).listen(value('input-ipc-server'));
`, { mode: 0o755 });
  return { file, starts: () => fs.readFileSync(starts, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as string[]) };
}

function engineFor(file: string) {
  const snapshots: MpvSnapshot[] = [];
  const engine = new MpvEngine({ resolveBinary: () => file, onUpdate: (s) => snapshots.push(s) });
  return { engine, snapshots };
}

async function playing(engine: MpvEngine): Promise<MpvSnapshot> {
  for (let i = 0; i < 40 && engine.snapshot().state !== 'playing'; i++) await new Promise((r) => setTimeout(r, 25));
  return engine.snapshot();
}

test('an option this mpv does not know is left out, and the film still opens in mpv', { skip }, async () => {
  const mpv = fakeMpv('old', ['deinterlace', 'target-colorspace-hint']);
  const { engine, snapshots } = engineFor(mpv.file);
  try {
    const opened = await engine.open({ url: 'http://127.0.0.1/film.mkv' });
    assert.equal(opened.ok, true, opened.error ?? '');
    assert.equal((await playing(engine)).state, 'playing');
    assert.equal(snapshots.some((s) => s.state === 'error'), false, 'a retry is not a failure to report');
    const last = mpv.starts().at(-1)!;
    assert.ok(last.includes('--vo=gpu-next'), 'the best output is kept');
    assert.ok(last.includes('--hwdec=auto-safe'), 'hardware decoding is kept');
    assert.equal(last.some((a) => a.startsWith('--deinterlace=')), false);

    // Remembered: the next film does not pay for the refused starts again.
    await engine.stop();
    const before = mpv.starts().length;
    assert.equal((await engine.open({ url: 'http://127.0.0.1/next.mkv' })).ok, true);
    assert.equal(mpv.starts().length, before + 1);
  } finally {
    await engine.shutdown();
  }
});

test('a driver that refuses gpu-next plays on the next output, and says playing', { skip }, async () => {
  const mpv = fakeMpv('weak-gpu', [], ['gpu-next']);
  const { engine, snapshots } = engineFor(mpv.file);
  try {
    assert.equal((await engine.open({ url: 'http://127.0.0.1/film.mkv' })).ok, true);
    assert.equal((await playing(engine)).state, 'playing');
    assert.equal(snapshots.some((s) => s.state === 'error'), false);
    assert.equal((await engine.status()).videoOutput, 'gpu');
  } finally {
    await engine.shutdown();
  }
});

test('an option the engine cannot do without still fails, with mpv\'s own reason', { skip }, async () => {
  const mpv = fakeMpv('broken', ['idle']);
  const { engine } = engineFor(mpv.file);
  const opened = await engine.open({ url: 'http://127.0.0.1/film.mkv' });
  assert.equal(opened.ok, false);
  assert.match(opened.error ?? '', /idle/);
  assert.equal(engine.snapshot().state, 'error');
});

test('a film opened after mpv dropped its control channel gets a new mpv, not a re-encode', { skip }, async () => {
  const mpv = fakeMpv('hung-up', [], [], 'after');
  const { engine } = engineFor(mpv.file);
  try {
    assert.equal((await engine.open({ url: 'http://127.0.0.1/one.mkv' })).ok, true);
    assert.equal((await playing(engine)).state, 'playing');
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(engine.isRunning(), true, 'the process itself is still there');

    const next = await engine.open({ url: 'http://127.0.0.1/two.mkv' });
    assert.equal(next.ok, true, next.error ?? '');
    assert.equal((await playing(engine)).url, 'http://127.0.0.1/two.mkv');
    assert.equal(mpv.starts().length, 2);
  } finally {
    await engine.shutdown();
  }
});

test('a channel that closes under a question answers it at once', { skip }, async () => {
  const mpv = fakeMpv('mid-question', [], [], 'before');
  const { engine } = engineFor(mpv.file);
  try {
    const asked = Date.now();
    const opened = await engine.open({ url: 'http://127.0.0.1/one.mkv' });
    assert.equal(opened.ok, false);
    assert.match(opened.error ?? '', /closed its control channel/);
    assert.ok(Date.now() - asked < 3_000, 'nobody waits out the command timeout');
  } finally {
    await engine.shutdown();
  }
});
