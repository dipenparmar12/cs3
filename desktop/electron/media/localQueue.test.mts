import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { expandLocalMediaTargets } from './localQueue.ts';

function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-local-queue-'));
  return fn(dir).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

describe('localQueue', () => {
  it('returns an empty queue for vacuous or unreadable inputs', async () => {
    const empty = await expandLocalMediaTargets([]);
    assert.deepEqual(empty.items, []);
    assert.equal(empty.truncated, false);

    const missing = await expandLocalMediaTargets(['Z:\\nonexistent\\missing-file.mkv']);
    assert.deepEqual(missing.items, []);
  });

  it('expands a folder in natural alphanumeric order and skips non-media and dot folders', async () => {
    await withTempDir(async (dir) => {
      fs.writeFileSync(path.join(dir, 'Episode 10.mkv'), '');
      fs.writeFileSync(path.join(dir, 'Episode 2.mkv'), '');
      fs.writeFileSync(path.join(dir, 'Episode 1.mp4'), '');
      fs.writeFileSync(path.join(dir, 'notes.txt'), 'ignore');
      fs.mkdirSync(path.join(dir, '.hidden'));
      fs.writeFileSync(path.join(dir, '.hidden', 'secret.mkv'), '');
      fs.mkdirSync(path.join(dir, 'Season 2'));
      fs.writeFileSync(path.join(dir, 'Season 2', 'S02E01.webm'), '');

      const queue = await expandLocalMediaTargets([dir]);
      assert.equal(queue.label, path.basename(dir));
      assert.equal(queue.truncated, false);
      assert.deepEqual(
        queue.items.map((item) => item.title),
        ['Episode 1', 'Episode 2', 'Episode 10', 'S02E01']
      );
    });
  });

  it('expands multi-entry M3U playlists including relative files, remote streams, and headers', async () => {
    await withTempDir(async (dir) => {
      const a = path.join(dir, 'track-a.flac');
      const b = path.join(dir, 'track-b.mp3');
      fs.writeFileSync(a, '');
      fs.writeFileSync(b, '');

      const m3u = path.join(dir, 'mix.m3u');
      fs.writeFileSync(
        m3u,
        [
          '#EXTM3U',
          '#EXTINF:180,First Song',
          'track-a.flac',
          '#EXTINF:200,Missing Track',
          'does-not-exist.mp3',
          '#EXTINF:210,Second Song',
          'track-b.mp3',
          '#EXTINF:-1,Live Stream',
          '#EXTVLCOPT:http-referrer=https://example.org/',
          'https://stream.example.org/live.ts',
        ].join('\n')
      );

      const queue = await expandLocalMediaTargets([m3u]);
      assert.equal(queue.items.length, 3);
      assert.equal(queue.items[0].target, a);
      assert.equal(queue.items[0].title, 'First Song');
      assert.equal(queue.items[1].target, b);
      assert.equal(queue.items[2].isRemote, true);
      assert.equal(queue.items[2].target, 'https://stream.example.org/live.ts');
      assert.equal(queue.items[2].headers?.Referer, 'https://example.org/');
    });
  });

  it('keeps genuine HLS manifests intact as a single adaptive stream', async () => {
    await withTempDir(async (dir) => {
      const hls = path.join(dir, 'master.m3u8');
      fs.writeFileSync(
        hls,
        '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=1280000\nlow.m3u8\n'
      );

      const queue = await expandLocalMediaTargets([hls]);
      assert.equal(queue.items.length, 1);
      assert.equal(queue.items[0].target, hls);
      assert.equal(queue.items[0].isRemote, false);
    });
  });

  it('preserves multiple CUE sheet tracks sharing one audio file at different timestamps', async () => {
    await withTempDir(async (dir) => {
      const audio = path.join(dir, 'album.flac');
      fs.writeFileSync(audio, '');
      const cue = path.join(dir, 'album.cue');
      fs.writeFileSync(
        cue,
        [
          'TITLE "Test Album"',
          'FILE "album.flac" WAVE',
          '  TRACK 01 AUDIO',
          '    TITLE "Intro"',
          '    INDEX 01 00:00:00',
          '  TRACK 02 AUDIO',
          '    TITLE "Main Theme"',
          '    INDEX 01 02:30:00',
        ].join('\n')
      );

      const queue = await expandLocalMediaTargets([cue]);
      assert.equal(queue.label, 'Test Album');
      assert.equal(queue.items.length, 2);
      assert.equal(queue.items[0].startSeconds, 0);
      assert.equal(queue.items[1].startSeconds, 150);
    });
  });

  it('respects maxItems cap and flags truncation', async () => {
    await withTempDir(async (dir) => {
      for (let i = 1; i <= 6; i++) {
        fs.writeFileSync(path.join(dir, `clip-${i}.mp4`), '');
      }
      const queue = await expandLocalMediaTargets([dir], { maxItems: 3 });
      assert.equal(queue.items.length, 3);
      assert.equal(queue.truncated, true);
    });
  });
});
