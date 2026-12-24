/**
 * The keyframe a trailer restart really starts from, read from the video
 * rung's segment index. See `media/segmentIndex.ts`.
 *
 * No ffmpeg is spawned: creating a session only records it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MediaTranscoder } from './mediaTranscoder.ts';
import type { BinaryDownloader } from './binaryDownloader.ts';
import type { TransformationPlan } from '../src/types/media';

function box(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(8 + body.length, 0);
  head.write(type, 4, 'ascii');
  return Buffer.concat([head, body]);
}

/** The top of a DASH rung: a keyframe every 5 s. */
function rungHead(): Buffer {
  const fields = Buffer.alloc(24);
  fields.writeUInt32BE(1, 4); // reference_ID
  fields.writeUInt32BE(1000, 8); // timescale
  fields.writeUInt16BE(4, 22); // reference_count
  const refs = [0, 1, 2, 3].map(() => {
    const entry = Buffer.alloc(12);
    entry.writeUInt32BE(1000, 0);
    entry.writeUInt32BE(5000, 4);
    entry.writeUInt32BE(2 ** 31 + 2 ** 28, 8);
    return entry;
  });
  return Buffer.concat([box('ftyp', Buffer.alloc(8)), box('sidx', Buffer.concat([fields, ...refs])), box('moof', Buffer.alloc(8))]);
}

const plan = { videoAction: 'copy', audioAction: 'copy' } as unknown as TransformationPlan;

function transcoder() {
  return new MediaTranscoder({ resolveBinary: () => 'ffmpeg' } as unknown as BinaryDownloader);
}

/** A trailer-shaped session: separate video and audio rungs. */
async function session(media: MediaTranscoder, url: string, audioUrl?: string): Promise<string> {
  const playback = await media.createSession(url, plan, 'progressive', audioUrl ? { audioUrl } : {});
  if (!playback) throw new Error('no session');
  return playback;
}

function origin(responses: Array<() => Response>) {
  const calls: Array<{ url: string; range: string | null }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, range: new Headers(init?.headers).get('range') });
    const next = responses.shift();
    if (!next) throw new Error('unexpected request');
    return next();
  };
  return { calls, fetchImpl };
}

test('a trailer session answers the keyframe before a seek, reading the video index once', async (t) => {
  const media = transcoder();
  t.after(() => media.shutdown());
  const url = await session(media, 'http://127.0.0.1:1/video', 'http://127.0.0.1:1/audio');
  const { calls, fetchImpl } = origin([() => new Response(rungHead(), { status: 206 })]);

  assert.equal(await media.keyframeAtOrBefore(url, 13, fetchImpl), 10);
  assert.equal(await media.keyframeAtOrBefore(`${url}?t=13`, 7, fetchImpl), 5);
  assert.deepEqual(calls, [{ url: 'http://127.0.0.1:1/video', range: 'bytes=0-65535' }]);
});

test('a failed index read is tried again on the next seek', async (t) => {
  const media = transcoder();
  t.after(() => media.shutdown());
  const url = await session(media, 'http://127.0.0.1:1/video', 'http://127.0.0.1:1/audio');
  const { calls, fetchImpl } = origin([
    () => new Response('denied', { status: 403 }),
    () => new Response(rungHead(), { status: 206 }),
  ]);

  assert.equal(await media.keyframeAtOrBefore(url, 13, fetchImpl), null);
  assert.equal(await media.keyframeAtOrBefore(url, 13, fetchImpl), 10);
  assert.equal(calls.length, 2);
});

test('a rung with no index is not asked again, and other sessions are not asked at all', async (t) => {
  const media = transcoder();
  t.after(() => media.shutdown());
  const trailer = await session(media, 'http://127.0.0.1:1/video', 'http://127.0.0.1:1/audio');
  const film = await session(media, 'http://127.0.0.1:1/film.mkv');
  const { calls, fetchImpl } = origin([() => new Response(box('moof', Buffer.alloc(64)), { status: 206 })]);

  assert.equal(await media.keyframeAtOrBefore(trailer, 13, fetchImpl), null);
  assert.equal(await media.keyframeAtOrBefore(trailer, 20, fetchImpl), null);
  assert.equal(await media.keyframeAtOrBefore(film, 13, fetchImpl), null);
  assert.equal(await media.keyframeAtOrBefore('http://example.com/media/abc', 13, fetchImpl), null);
  assert.equal(calls.length, 1);
});

