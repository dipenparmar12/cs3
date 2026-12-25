/**
 * The ffmpeg arguments for a session with a separate audio address (YouTube
 * trailers: a DASH video rung and a DASH audio rung muxed by stream copy).
 *
 * Input options apply to the next `-i` only, so each input needs its own
 * reconnect options and its own `-ss`. Pure: nothing is spawned.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { setFfmpegExtensionPicky, setFfmpegToneMapSupport } from './media/mediaInspector.ts';
import { MediaTranscoder } from './mediaTranscoder.ts';
import type { BinaryDownloader } from './binaryDownloader.ts';

const transcoder = new MediaTranscoder({ resolveBinary: () => 'ffmpeg' } as unknown as BinaryDownloader);

const session = {
  url: 'http://127.0.0.1:5000/stream/1',
  audioUrl: 'http://127.0.0.1:5000/stream/2',
  transport: 'progressive' as const,
  plan: {
    videoAction: 'copy',
    audioAction: 'copy',
    selectedAudioIndex: 0,
    containerAction: 'mp4_fragmented',
    subtitleAction: 'ignore',
  },
} as unknown as Parameters<MediaTranscoder['buildArgs']>[0];

/** The options written between the previous `-i` (or the start) and this input's `-i`. */
function optionsBefore(args: string[], input: string): string[] {
  const at = args.indexOf(input);
  assert.ok(at > 0 && args[at - 1] === '-i', `${input} is not an input`);
  let start = at - 2;
  while (start >= 0 && args[start - 1] !== '-i') start--;
  return args.slice(Math.max(0, start + 1), at - 1);
}

test('the audio input reconnects after a dropped connection, like the video input', () => {
  const args = transcoder.buildArgs(session, 0);
  const audio = optionsBefore(args, session.audioUrl!);
  assert.ok(audio.includes('-reconnect'), `audio input options: ${audio.join(' ')}`);
  const video = args.slice(0, args.indexOf(session.url));
  assert.ok(video.includes('-reconnect'));
  // Either of these asks again at the end of a file, for ever (`inputOptionsFor`).
  assert.ok(!args.includes('-reconnect_streamed') && !args.includes('-reconnect_at_eof'));
});

test('a seek is applied to both inputs, so the audio starts where the video does', () => {
  const args = transcoder.buildArgs(session, 42);
  const audio = optionsBefore(args, session.audioUrl!);
  assert.deepEqual(audio.slice(audio.indexOf('-ss'), audio.indexOf('-ss') + 2), ['-ss', '42']);
  const video = args.slice(0, args.indexOf(session.url));
  assert.ok(video.includes('-ss'));
});

test('no seek, no -ss on either input (vacuous case)', () => {
  const args = transcoder.buildArgs(session, 0);
  assert.equal(args.includes('-ss'), false);
});

test('a session without separate audio has exactly one input', () => {
  const args = transcoder.buildArgs({ ...session, audioUrl: undefined }, 0);
  assert.equal(args.filter((arg) => arg === '-i').length, 1);
});

test('dual-input sessions use delay_moov for edit-list A/V alignment while single-input keeps empty_moov', () => {
  const dual = transcoder.buildArgs(session, 13);
  assert.equal(dual[dual.indexOf('-movflags') + 1], 'frag_keyframe+delay_moov+default_base_moof');

  const single = transcoder.buildArgs({ ...session, audioUrl: undefined }, 13);
  assert.equal(single[single.indexOf('-movflags') + 1], 'frag_keyframe+empty_moov+default_base_moof');
});

test('a DASH input never gets the option only the HLS demuxer has', () => {
  setFfmpegExtensionPicky(true);
  try {
    const inputs = (transport: 'dash' | 'hls') => transcoder.buildArgs({ ...session, audioUrl: undefined, transport }, 0);
    assert.equal(inputs('dash').includes('-extension_picky'), false);
    assert.ok(inputs('dash').includes('-allowed_extensions'));
    assert.ok(inputs('hls').includes('-extension_picky'));
  } finally {
    setFfmpegExtensionPicky(false);
  }
});

test('the picture is made smaller before it is tone-mapped', () => {
  setFfmpegToneMapSupport(true);
  try {
    const plan = { ...session.plan, videoAction: 'downscale' as const, targetHeight: 1080, tonemapHdr: true };
    const args = transcoder.buildArgs({ ...session, plan }, 0);
    const filters = args[args.indexOf('-vf') + 1];
    assert.match(filters, /^scale=-2:1080,zscale=/);
  } finally {
    setFfmpegToneMapSupport(false);
  }
});

test('one key is given the way every FFmpeg takes it, and several are parted by colons', () => {
  const before = (decryptionKeys: Record<string, string>) => {
    const args = transcoder.buildArgs({ ...session, plan: { ...session.plan, decryptionKeys } }, 0);
    return args.slice(0, args.indexOf('-i')).slice(-2);
  };
  assert.deepEqual(before({ aa: '11' }), ['-decryption_key', '11']);
  assert.deepEqual(before({ aa: '11', bb: '22' }), ['-decryption_keys', 'aa=11:bb=22']);
});
