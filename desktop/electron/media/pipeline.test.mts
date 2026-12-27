/**
 * The compatibility engine against real ffmpeg, on real files.
 *
 *   bun run test:pipeline
 *   node --experimental-strip-types electron/media/pipeline.test.mts
 *
 * `decisionEngine.test.mts` asserts the *decision* from hand-written metadata.
 * This asserts the two halves either side of it, which that one cannot reach:
 * that ffprobe's real output parses into the metadata the decision expects, and
 * that the arguments built from a plan produce a stream Chromium can actually
 * decode. Those are the two places a change breaks silently — a renamed ffprobe
 * field yields `codec: ''` and every file classifies as playable, and a bad
 * filter argument yields an ffmpeg that exits 1 into a pipe nobody is reading.
 *
 * Fixtures are **synthesised, not downloaded**. The PRD-38 corpus is 25 GB
 * files behind expiring provider links; a five-second colour bar with the same
 * container and codec combination exercises exactly the same code paths and can
 * be regenerated on any machine in about a second.
 *
 * Skips itself when ffmpeg is not installed, because it is a real dependency
 * fetched on first use rather than something a checkout has.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {
  MediaInspector,
  detectExtensionPicky,
  detectToneMapSupport,
  hlsDemuxerOptions,
  inputOptionsFor,
  toneMapFilters,
} from './mediaInspector.ts';
import { runTool } from './runTool.ts';
import { MediaTranscoder } from '../mediaTranscoder.ts';
import { MediaProxy } from '../mediaProxy.ts';
import { PlaybackEngine } from './playbackEngine.ts';
import { CompletedMedia, completedContainer } from './completedMedia.ts';
import { currentProfileId } from '../profiles/profileContext.ts';
import { startHttpDownload } from '../httpDownloader.ts';
import type { DownloadTask } from '../../src/types/download.ts';
import { buildDownloadTask } from '../../src/utils/downloadIdentity.ts';
import type { BinaryDownloader } from '../binaryDownloader.ts';
import { decideStrategy, planForAudioTrack } from './decisionEngine.ts';
import type { HostEncodeCapability, RendererCapabilities } from '../../src/types/media.ts';

// --- binaries --------------------------------------------------------------

function findBinary(name: string): string | null {
  const candidates = [
    // The installed app's folder, then the development build's.
    ...['CloudStream 3 Desktop', 'CloudStream 3 Desktop (Dev)'].map((app) => path.join(process.env.APPDATA ?? '', app, 'bin', `${name}.exe`)),
    path.join(process.env.APPDATA ?? '', 'CloudStream 3 Desktop', 'bin', name),
  ];
  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate;
  }
  try {
    const which = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(which, [name], { encoding: 'utf8' }).split(/\r?\n/)[0].trim();
    return found || null;
  } catch {
    return null;
  }
}

const FFMPEG = findBinary('ffmpeg');
const FFPROBE = findBinary('ffprobe');

if (!FFMPEG || !FFPROBE) {
  console.log('  skip  ffmpeg/ffprobe are not installed; media pipeline tests skipped');
  process.exit(0);
}

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-media-'));

/** Colour bars with a tone, in whatever container and codecs are asked for. */
function synthesise(name: string, args: string[]): string {
  const target = path.join(WORK, name);
  execFileSync(
    FFMPEG!,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      ...args,
      target,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  return target;
}

function probeJson(file: string): Record<string, unknown> {
  const raw = execFileSync(
    FFPROBE!,
    ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file],
    { encoding: 'utf8', maxBuffer: 8 << 20 }
  );
  return JSON.parse(raw) as Record<string, unknown>;
}

// --- harness ---------------------------------------------------------------

const tests: Array<[string, () => Promise<void>]> = [];
const test = (name: string, fn: () => Promise<void>) => tests.push([name, fn]);

const inspector = new MediaInspector(
  () => FFPROBE,
  async () => null // No manifests here; every fixture is a local file.
);

/**
 * The real transcoder, given only the one method it uses from the downloader.
 *
 * `BinaryDownloader` owns downloads, checksums and a settings surface, none of
 * which this exercises; standing a real one up would make the test depend on
 * the network. The cast is narrow and deliberate.
 */
const transcoder = new MediaTranscoder({
  resolveBinary: (name: string) => (name === 'ffmpeg' ? FFMPEG : FFPROBE),
} as unknown as BinaryDownloader);

const PLAIN: RendererCapabilities = {
  video: { h264: true, vp9: true, av1: true, hevc: false, hevc10: false },
};
const CPU_HOST: HostEncodeCapability = { hardware: false, accelerator: 'cpu', logicalCores: 8 };

/** Runs the whole chain and returns the converted bytes plus what they contain. */
async function convert(file: string, caps = PLAIN, host = CPU_HOST) {
  const inspection = await inspector.inspect(file);
  assert.ok(inspection.metadata, `inspection failed for ${path.basename(file)}: ${inspection.error}`);
  const decision = decideStrategy(inspection.metadata, inspection.transport, caps, host);

  const url = await transcoder.createSession(file, decision.plan, inspection.transport);
  assert.ok(url, 'a transcode session should have opened');

  const response = await fetch(url!);
  assert.equal(response.status, 200, 'the loopback server should answer 200');
  const bytes = Buffer.from(await response.arrayBuffer());

  const out = path.join(WORK, `out-${path.basename(file)}.mp4`);
  fs.writeFileSync(out, bytes);
  transcoder.closeSession(url!.split('/').pop()!);
  return { inspection, decision, bytes, result: probeJson(out) };
}

type Stream = { codec_type?: string; codec_name?: string; pix_fmt?: string; channels?: number; height?: number };
const streamsOf = (probe: Record<string, unknown>) => (probe.streams ?? []) as Stream[];
const videoOf = (probe: Record<string, unknown>) =>
  streamsOf(probe).find((s) => s.codec_type === 'video');
const audioOf = (probe: Record<string, unknown>) =>
  streamsOf(probe).find((s) => s.codec_type === 'audio');

// --- inspection accuracy ---------------------------------------------------

test('ffprobe output parses into the metadata the decision engine expects', async () => {
  const file = synthesise('h264-aac.mkv', [
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const { metadata } = await inspector.inspect(file);
  assert.ok(metadata);
  assert.equal(metadata!.formatName.includes('matroska'), true);
  assert.equal(metadata!.video?.codec, 'h264');
  assert.equal(metadata!.video?.bitDepth, 8);
  assert.equal(metadata!.video?.width, 640);
  assert.equal(metadata!.video?.height, 360);
  assert.equal(metadata!.audio.length, 1);
  assert.equal(metadata!.audio[0].codec, 'aac');
  assert.equal(metadata!.audio[0].channels, 2);
  assert.equal(metadata!.audio[0].index, 0);
});

test('10-bit HEVC is reported as 10-bit, not as HEVC', async () => {
  // The distinction the whole guard rests on: a build that decodes 8-bit HEVC
  // answers yes to a plain HEVC probe and then fails on Main 10.
  const file = synthesise('hevc10.mkv', [
    '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-preset', 'ultrafast', '-x265-params', 'log-level=none',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const { metadata } = await inspector.inspect(file);
  assert.equal(metadata?.video?.codec, 'hevc');
  assert.equal(metadata?.video?.bitDepth, 10);
  assert.equal(metadata?.video?.pixelFormat, 'yuv420p10le');
});

test('audio ordinals are counted among audio streams, not all streams', async () => {
  // `-map 0:a:N` takes the audio ordinal. Using ffprobe's `stream.index` would
  // silently select the wrong track on any file whose video is not last.
  const file = synthesise('multi-audio.mkv', [
    '-map', '0:v', '-map', '1:a', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a:0', 'aac', '-ac:a:0', '2', '-metadata:s:a:0', 'language=eng',
    '-c:a:1', 'ac3', '-ac:a:1', '6', '-metadata:s:a:1', 'language=hin',
    '-shortest',
  ]);
  const { metadata } = await inspector.inspect(file);
  assert.equal(metadata?.audio.length, 2);
  assert.deepEqual(metadata?.audio.map((a) => a.index), [0, 1]);
  assert.equal(metadata?.audio[0].language, 'eng');
  assert.equal(metadata?.audio[1].codec, 'ac3');
  assert.equal(metadata?.audio[1].channels, 6);
  assert.equal(metadata?.audio[1].playable, false);
});

test('embedded subtitle tracks are listed and classified', async () => {
  const srt = path.join(WORK, 'sub.srt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\nhello\n\n');
  const target = path.join(WORK, 'with-subs.mkv');
  execFileSync(
    FFMPEG!,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-i', srt,
      '-map', '0:v', '-map', '1:a', '-map', '2:s',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-c:s', 'srt', '-shortest',
      target,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  const { metadata } = await inspector.inspect(target);
  assert.equal(metadata?.subtitles.length, 1);
  assert.equal(metadata?.subtitles[0].codec, 'subrip');
  assert.equal(metadata?.subtitles[0].isBitmap, false);
});

// --- execution: the plan produces something decodable ----------------------

test('MKV / H.264 / AAC is remuxed to fragmented MP4 with both streams intact', async () => {
  const file = synthesise('remux.mkv', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const { decision, bytes, result } = await convert(file);
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
  assert.ok(bytes.length > 10_000, `expected real output, got ${bytes.length} bytes`);
  // `ftyp` is the first box of any MP4; its absence means ffmpeg wrote an error.
  assert.equal(bytes.subarray(4, 8).toString('latin1'), 'ftyp');
  assert.equal(videoOf(result)?.codec_name, 'h264');
  assert.equal(audioOf(result)?.codec_name, 'aac');
});

test('AC-3 audio becomes stereo AAC while the video is copied untouched', async () => {
  // The silent-audio bug, end to end. Video must stay bit-identical H.264 —
  // re-encoding it to reach stereo audio is the expensive mistake.
  const file = synthesise('ac3.mkv', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'ac3', '-ac', '6', '-shortest',
  ]);
  const { decision, result } = await convert(file);
  assert.equal(decision.strategy, 'AUDIO_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'copy');
  assert.equal(videoOf(result)?.codec_name, 'h264');
  assert.equal(audioOf(result)?.codec_name, 'aac');
  assert.equal(audioOf(result)?.channels, 2, 'multi-channel must be downmixed to stereo');
});

test('DTS audio becomes stereo AAC', async () => {
  const file = synthesise('dts.mkv', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'dca', '-strict', '-2', '-ac', '6', '-shortest',
  ]);
  const { decision, result } = await convert(file);
  assert.equal(decision.plan.audioAction, 'transcode');
  assert.equal(audioOf(result)?.codec_name, 'aac');
  assert.equal(audioOf(result)?.channels, 2);
});

test('HEVC 10-bit comes back as 8-bit H.264 that Chromium can decode', async () => {
  const file = synthesise('hevc10-out.mkv', [
    '-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-preset', 'ultrafast', '-x265-params', 'log-level=none',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const { decision, result } = await convert(file);
  assert.equal(decision.strategy, 'VIDEO_TRANSCODE');
  assert.equal(videoOf(result)?.codec_name, 'h264');
  assert.equal(videoOf(result)?.pix_fmt, 'yuv420p', '10-bit H.264 would be undecodable too');
  assert.equal(audioOf(result)?.codec_name, 'aac');
});

test('the software 4K guard actually scales the output', async () => {
  // Encoding 4K in the test would take longer than the whole suite, so this
  // asserts the filter is applied by checking the height of what came out.
  const file = synthesise('tall.mkv', [
    '-vf', 'scale=2560:1440',
    '-c:v', 'libx265', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-x265-params', 'log-level=none',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const inspection = await inspector.inspect(file);
  assert.equal(inspection.metadata?.video?.height, 1440);

  const decision = decideStrategy(inspection.metadata!, 'progressive', PLAIN, CPU_HOST);
  assert.equal(decision.plan.videoAction, 'downscale');

  const url = await transcoder.createSession(file, decision.plan, 'progressive');
  const response = await fetch(url!);
  const out = path.join(WORK, 'downscaled.mp4');
  fs.writeFileSync(out, Buffer.from(await response.arrayBuffer()));
  transcoder.closeSession(url!.split('/').pop()!);

  assert.equal(videoOf(probeJson(out))?.height, 1080);
});

test('a file with no audio produces video without an empty audio track', async () => {
  const target = path.join(WORK, 'silent.mkv');
  execFileSync(
    FFMPEG!,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=3',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      target,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  const { decision, result } = await convert(target);
  assert.equal(decision.plan.selectedAudioIndex, -1);
  assert.equal(videoOf(result)?.codec_name, 'h264');
  assert.equal(audioOf(result), undefined);
});

test('a second audio track can be selected and is what comes out', async () => {
  const file = synthesise('switch.mkv', [
    '-map', '0:v', '-map', '1:a', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a:0', 'aac', '-ac:a:0', '2',
    '-c:a:1', 'ac3', '-ac:a:1', '6',
    '-shortest',
  ]);
  const inspection = await inspector.inspect(file);
  const decision = decideStrategy(inspection.metadata!, 'progressive', PLAIN, CPU_HOST);
  // Track 0 is playable AAC stereo, so that is what the engine picks.
  assert.equal(decision.plan.selectedAudioIndex, 0);

  const url = await transcoder.createSession(file, decision.plan, 'progressive');
  const token = url!.split('/').pop()!;

  /**
   * The plan is re-derived for the new track, not just re-indexed.
   *
   * Pointing the original copy-the-audio plan at track 1 made ffmpeg refuse
   * outright — `Cannot write moov atom before AC3 packets` — because AC-3 in MP4
   * takes its extradata from the first packet and a fragmented output writes its
   * header before one exists. The viewer sees that as "the Hindi dub is broken".
   */
  const target = inspection.metadata!.audio[1];
  assert.equal(transcoder.updatePlan(token, planForAudioTrack(decision.plan, target)), true);

  const response = await fetch(url!);
  const out = path.join(WORK, 'track1.mp4');
  fs.writeFileSync(out, Buffer.from(await response.arrayBuffer()));
  transcoder.closeSession(token);

  const switched = audioOf(probeJson(out));
  assert.equal(switched?.codec_name, 'aac', '6-channel AC-3 must be re-encoded, not copied');
  assert.equal(switched?.channels, 2);
});

test('embedded SubRip is served as WebVTT', async () => {
  const srt = path.join(WORK, 'sub2.srt');
  fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:02,000\nfirst line\n\n2\n00:00:02,000 --> 00:00:04,000\nsecond line\n\n');
  const target = path.join(WORK, 'vtt-source.mkv');
  execFileSync(
    FFMPEG!,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=4',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
      '-i', srt,
      '-map', '0:v', '-map', '1:a', '-map', '2:s',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ac', '2', '-c:s', 'srt', '-shortest',
      target,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const inspection = await inspector.inspect(target);
  const decision = decideStrategy(inspection.metadata!, 'progressive', PLAIN, CPU_HOST);
  assert.equal(decision.plan.subtitleAction, 'extract_webvtt');

  const url = await transcoder.createSession(target, decision.plan, 'progressive');
  const token = url!.split('/').pop()!;
  const vttUrl = transcoder.subtitleUrl(token, 0);
  assert.ok(vttUrl);

  const vtt = await (await fetch(vttUrl!)).text();
  transcoder.closeSession(token);
  // `<track>` rejects SubRip silently; WEBVTT is the only header it accepts.
  assert.equal(vtt.startsWith('WEBVTT'), true, `expected WebVTT, got: ${vtt.slice(0, 40)}`);
  assert.equal(vtt.includes('first line'), true);
});

test('seeking restarts the conversion at the requested time', async () => {
  const file = synthesise('seek.mkv', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '24',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const inspection = await inspector.inspect(file);
  const decision = decideStrategy(inspection.metadata!, 'progressive', PLAIN, CPU_HOST);
  const url = await transcoder.createSession(file, decision.plan, 'progressive');
  const token = url!.split('/').pop()!;

  const out = path.join(WORK, 'seeked.mp4');
  const response = await fetch(`${url}?t=2`);
  fs.writeFileSync(out, Buffer.from(await response.arrayBuffer()));
  transcoder.closeSession(token);

  // A 4s source seeked to 2s yields roughly 2s. Bounded by the keyframe
  // interval, so the assertion is generous on purpose.
  const duration = Number((probeJson(out).format as { duration?: string })?.duration ?? 0);
  assert.ok(duration > 0.5 && duration < 3.5, `expected ~2s of output, got ${duration}s`);
});

/**
 * A trailer is two addresses, video and audio, muxed by one ffmpeg, and every
 * seek restarts that ffmpeg on both. The fixture puts a white flash and a beep
 * at the same instant, so any offset between the two inputs shows up as the
 * distance between them. Seeked to 13s (keyframe at 12s), the arguments that
 * seeked only the first input put the beep 13 seconds after the flash.
 */
test('a separate audio input is seeked with the video, so a restart stays in sync', async () => {
  const make = (name: string, args: string[]) => {
    const target = path.join(WORK, name);
    execFileSync(FFMPEG!, ['-hide_banner', '-loglevel', 'error', '-y', ...args, target], {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    return target;
  };
  const videoFile = make('pair-video.mp4', [
    '-f', 'lavfi',
    '-i', "color=c=black:s=320x240:r=24:d=20,drawbox=x=0:y=0:w=iw:h=ih:color=white:t=fill:enable='between(t,15,15.5)'",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '48', '-sc_threshold', '0',
  ]);
  const audioFile = make('pair-audio.m4a', [
    '-f', 'lavfi', '-i', "aevalsrc='0.8*sin(2*PI*1000*t)*between(t,15,15.5)':s=44100:d=20",
    '-c:a', 'aac',
  ]);

  const url = await transcoder.createSession(
    videoFile,
    {
      videoAction: 'copy',
      audioAction: 'copy',
      selectedAudioIndex: 0,
      containerAction: 'mp4_fragmented',
      subtitleAction: 'ignore',
    },
    'progressive',
    { audioUrl: audioFile }
  );
  const token = url!.split('/').pop()!;
  const out = path.join(WORK, 'pair-seeked.mp4');
  const response = await fetch(`${url}?t=13`);
  fs.writeFileSync(out, Buffer.from(await response.arrayBuffer()));
  transcoder.closeSession(token);

  const detect = async (args: string[], pattern: RegExp) => {
    const { stderr } = await runTool(
      FFMPEG!,
      ['-hide_banner', '-nostats', '-i', out, ...args, '-f', 'null', '-'],
      20_000
    );
    const found = pattern.exec(stderr)?.[1];
    assert.ok(found, `nothing detected with ${args.join(' ')}:\n${stderr.slice(-400)}`);
    return Number(found);
  };
  const flashAt = await detect(['-an', '-vf', 'blackdetect=d=0.01:pix_th=0.5'], /black_end:([\d.]+)/);
  const beepAt = await detect(['-vn', '-af', 'silencedetect=n=-30dB:d=0.1'], /silence_end: ([\d.]+)/);

  assert.ok(
    Math.abs(flashAt - beepAt) < 0.1,
    `flash at ${flashAt}s and beep at ${beepAt}s should coincide after a seek`
  );
});

/**
 * The image-named-segment case, end to end against the installed ffmpeg.
 *
 * This one earns a real fixture rather than a decision assertion because the
 * thing that broke was neither our decision nor our arguments — it was FFmpeg
 * changing what its own flag means. 7.1 added `-extension_picky`, defaulted it
 * to on, and it is evaluated *before* the allow-list, so `-allowed_extensions
 * ALL` became a no-op and every provider serving segments from `.png` or from
 * extensionless URLs failed again with the exact message the original fix was
 * written against. Nothing in this repository changed on the day that started
 * happening, which is why only a test that actually runs the binary can catch it.
 *
 * `Hdmovie2` is the provider that does this in the wild; the fixture reproduces
 * it locally so the assertion does not depend on a third-party CDN.
 */
function generateHls(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
  const playlist = path.join(dir, 'index.m3u8');

  execFileSync(
    FFMPEG!,
    [
      '-y', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15:duration=6',
      '-f', 'lavfi', '-i', 'sine=duration=6',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0',
      // The whole point: segments that do not look like video.
      '-hls_segment_filename', path.join(dir, 'seg%d.png'),
      playlist,
    ],
    { stdio: 'ignore' }
  );
}

test('HLS segments served as .png are probed, not refused', async () => {
  const dir = path.join(WORK, 'hls-png');
  generateHls(dir);

  /**
   * Served over HTTP rather than probed from disk. The refusal lives in the HLS
   * demuxer's URL handling, and a local path takes a different route through it
   * — a file-based fixture passes while the shipping path stays broken.
   */
  const server = http.createServer((request, response) => {
    const file = path.join(dir, path.basename((request.url ?? '/').split('?')[0]));
    if (!fs.existsSync(file)) {
      response.writeHead(404);
      return response.end();
    }
    // Deliberately not `video/*`: a CDN disguising segments as images says so.
    response.writeHead(200, { 'Content-Type': 'image/png' });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    await detectExtensionPicky(FFPROBE!, (command, args, timeoutMs) =>
      runTool(command, args, timeoutMs)
    );

    const result = await inspector.inspect(`http://127.0.0.1:${port}/index.m3u8`);
    assert.equal(result.transport, 'hls');
    assert.ok(result.metadata, `probe failed: ${result.error}`);
    assert.equal(result.metadata?.video?.codec, 'h264');
    assert.equal(result.metadata?.audio[0]?.codec, 'aac');
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

function completedTask(url: string, targetFilePath: string, totalBytes: number): DownloadTask {
  const task = buildDownloadTask(null, { title: 'Movie', fallbackUrl: url, providerName: 'Fixture' })!;
  return { ...task, state: 'Completed', targetFilePath, totalBytes, bytesDownloaded: totalBytes, profileId: currentProfileId() };
}

function fixturePlayer(proxy: MediaProxy, compatibility: boolean, task?: DownloadTask) {
  const completed = new CompletedMedia(new Map(task ? [[task.id, task]] : []));
  if (task) completed.remember(task, fs.statSync(task.targetFilePath), task.totalBytes);
  const playback = new PlaybackEngine({
    proxy, transcoder, compatibility,
    completedDownload: source => completed.find(source),
    nativeEngine: () => ({ available: false, policy: 'off' }),
    fetchText: async () => null,
    describeUnreadable: async url => {
      if (!task) return { reason: 'Unreadable', dead: false };
      const response = await fetch(url, { headers: { Range: 'bytes=0-0' } });
      await response.body?.cancel();
      return { status: response.status, reason: 'Range refused', dead: true };
    },
    diagnostics: { record() {} },
  });
  playback.setCapabilities(PLAIN);
  return playback;
}

test('a full HTTP download rescues a range-refusing origin and pins the decoded file revision', async () => {
  const bytes = fs.readFileSync(synthesise('tail-index.mp4', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
  ]));
  let full = 0, ranged = 0;
  const server = http.createServer((request, response) => {
    if (request.headers.range) {
      ranged++;
      response.writeHead(416, { 'Content-Range': 'bytes */' + bytes.length }).end();
    } else {
      full++;
      response.writeHead(200, { 'Content-Length': bytes.length }).end(bytes);
    }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const url = 'http://127.0.0.1:' + (server.address() as { port: number }).port + '/movie?sig=private';
  const proxy = new MediaProxy((target, options) => fetch(target, options));
  const file = path.join(WORK, 'finished.mp4');
  try {
    const totalBytes = await new Promise<number>((resolve, reject) => {
      startHttpDownload({ url, targetPath: file, onProgress() {}, onComplete: resolve, onError: reject });
    });
    const task = completedTask(url, file, totalBytes);
    const request = { url, provider: 'Fixture' };
    const legacy = await fixturePlayer(proxy, false, task).prepare(request);
    assert.equal(legacy.ok, false);
    assert.equal(legacy.capability.failure?.status, 416);
    const player = fixturePlayer(proxy, true, task);
    const [recovered, concurrent] = await Promise.all([player.prepare(request), player.prepare(request)]);
    assert.ok(recovered.ok, recovered.error ?? 'Recovery failed');
    assert.equal(concurrent.playbackUrl, recovered.playbackUrl, 'concurrent preparations share one local probe');
    assert.equal(recovered.capability.recovery, 'download-range');
    assert.equal(recovered.capability.requiredStrategy, 'DIRECT');
    assert.equal(recovered.capability.supportsRangeRequests, true);
    assert.match(recovered.playbackUrl, /^http:\/\/127\.0\.0\.1:\d+\/local\/[a-f0-9]+$/);
    assert.ok(!JSON.stringify(recovered).includes('sig=private'));
    assert.ok(!JSON.stringify(player.getDiagnostics()).includes('sig=private'));
    assert.equal(player.getDiagnostics().at(-1)?.recovery, 'download-range');
    assert.ok(!JSON.stringify(recovered).includes('finished.mp4'));
    const decoded = await runTool(FFMPEG!, [
      '-v', 'error', '-i', recovered.playbackUrl, '-frames:v', '1', '-f', 'null', '-',
    ], 15_000);
    assert.ok(decoded.ok, decoded.stderr);
    assert.equal(full, 1);
    assert.ok(ranged > 0);
    fs.writeFileSync(file, Buffer.alloc(totalBytes));
    assert.equal((await fetch(recovered.playbackUrl)).status, 410);
    assert.equal((await player.prepare(request)).ok, false);
  } finally {
    proxy.shutdown();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('a 502 recovers through the audio-only conversion plan while a 403 stops before any second request', async () => {
  const file = synthesise('recover-ac3.mp4', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-ac', '6',
  ]);
  const url = 'https://cdn.example/ac3';
  const task = completedTask(url, file, fs.statSync(file).size);
  let calls = 0;
  const proxy = new MediaProxy(async () => new Response(null, { status: ++calls === 1 ? 403 : 502 }));
  const request = { url, provider: task.providerName };
  const player = fixturePlayer(proxy, true, task);
  try {
    const denied = await player.prepare(request);
    assert.equal(denied.ok, false);
    assert.equal(denied.capability.failure?.status, 403);
    assert.equal(calls, 1);
    const recovered = await player.prepare({ ...request, refresh: true });
    assert.equal(recovered.capability.recovery, 'download-transport');
    assert.equal(recovered.capability.requiredStrategy, 'AUDIO_TRANSCODE');
    assert.equal(recovered.capability.transformationPlan.videoAction, 'copy');
    const response = await fetch(recovered.playbackUrl);
    assert.equal(response.status, 200);
    const output = path.join(WORK, 'recovered-audio.mp4');
    fs.writeFileSync(output, Buffer.from(await response.arrayBuffer()));
    player.close(recovered.sessionId);
    const tracks = probeJson(output);
    assert.equal(videoOf(tracks)?.codec_name, 'h264');
    assert.equal(audioOf(tracks)?.codec_name, 'aac');
    assert.equal(audioOf(tracks)?.channels, 2);
    assert.equal(player.getTelemetry().at(-1)?.recovery, 'download-transport');
  } finally {
    proxy.shutdown();
  }
});

test('a mislabeled Matroska download recovers the requested track and produces a decodable MP4', async () => {
  const file = synthesise('actually-matroska.mp4', [
    '-map', '0:v', '-map', '1:a', '-map', '1:a',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a:0', 'ac3', '-metadata:s:a:0', 'language=eng',
    '-c:a:1', 'aac', '-metadata:s:a:1', 'language=hin', '-f', 'matroska',
  ]);
  const url = 'https://cdn.example/movie.jpg';
  const task = completedTask(url, file, fs.statSync(file).size);
  const proxy = new MediaProxy(async () => new Response(null, { status: 502 }));
  const player = fixturePlayer(proxy, true, task);
  try {
    const result = await player.prepare({ url, provider: task.providerName, preferredAudioLanguage: 'hin' });
    assert.equal(result.capability.recovery, 'download-transport');
    assert.equal(result.capability.metadata?.audio.length, 2);
    assert.equal(result.capability.transformationPlan.selectedAudioIndex, 1);
    assert.equal(result.capability.requiredStrategy, 'REMUX_CONTAINER');
    const output = path.join(WORK, 'matroska-remuxed.mp4');
    const response = await fetch(result.playbackUrl);
    assert.ok(response.ok);
    fs.writeFileSync(output, Buffer.from(await response.arrayBuffer()));
    const tracks = probeJson(output);
    assert.equal(audioOf(tracks)?.codec_name, 'aac');
    assert.ok(Number((tracks.format as { duration: string }).duration) >= 3.9);
    const decoded = await runTool(FFMPEG!, [
      '-v', 'error', '-xerror', '-i', output, '-map', '0:v', '-map', '0:a', '-f', 'null', '-',
    ], 15_000);
    assert.ok(decoded.ok, decoded.stderr);
    player.close(result.sessionId);
  } finally {
    proxy.shutdown();
  }
});

test('a WebM video without audio keeps its measured format and plays directly', async () => {
  const file = synthesise('actually-webm.mkv', [
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-an', '-f', 'webm',
  ]);
  const url = 'https://cdn.example/video.bin';
  const task = completedTask(url, file, fs.statSync(file).size);
  const proxy = new MediaProxy(async () => new Response(null, { status: 502 }));
  try {
    const result = await fixturePlayer(proxy, true, task).prepare({ url, provider: task.providerName });
    assert.equal(result.capability.recovery, 'download-transport');
    assert.equal(result.capability.requiredStrategy, 'DIRECT');
    assert.equal(result.capability.metadata?.audio.length, 0);
    assert.equal((await fetch(result.playbackUrl, { method: 'HEAD' })).headers.get('content-type'), 'video/webm');
    const decoded = await runTool(FFMPEG!, ['-v', 'error', '-i', result.playbackUrl, '-frames:v', '1', '-f', 'null', '-'], 15_000);
    assert.ok(decoded.ok, decoded.stderr);
  } finally {
    proxy.shutdown();
  }
});

function audioFile(name: string, codec: string, format: string): string {
  const file = path.join(WORK, name);
  execFileSync(FFMPEG!, [
    '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
    '-c:a', codec, '-f', format, file,
  ]);
  return file;
}

test('offline audio-only AC-3 becomes fragmented AAC with no video encoder or network access', async () => {
  let network = 0;
  const proxy = new MediaProxy(async () => { network++; throw Error('unexpected upstream'); });
  try {
    const url = await proxy.serveFile(audioFile('audio-only.mka', 'ac3', 'matroska'));
    const player = fixturePlayer(proxy, true);
    for (const force of [false, true]) {
      const result = await player.prepare({ url, force });
      assert.equal(result.capability.requiredStrategy, 'AUDIO_TRANSCODE');
      assert.equal(result.capability.transformationPlan.videoAction, 'none');
      const response = await fetch(result.playbackUrl);
      assert.equal(response.headers.get('content-type'), 'audio/mp4');
      const data = Buffer.from(await response.arrayBuffer());
      const output = path.join(WORK, 'audio-only-out.m4a');
      fs.writeFileSync(output, data);
      const tracks = probeJson(output);
      assert.equal(videoOf(tracks), undefined);
      assert.equal(audioOf(tracks)?.codec_name, 'aac');
      assert.ok(data.indexOf('moof') !== data.lastIndexOf('moof'), 'audio flushes without waiting for EOF');
      const decoded = await runTool(FFMPEG!, ['-v', 'error', '-xerror', '-i', output, '-map', '0:a', '-f', 'null', '-'], 10_000);
      assert.ok(decoded.ok, decoded.stderr);
      player.close(result.sessionId);
    }
    assert.equal(network, 0);
  } finally { proxy.shutdown(); }
});

test('structural audio recovery keeps supported tracks direct through the correct loopback MIME', async () => {
  for (const [codec, format, mime] of [
    ['flac', 'flac', 'audio/flac'], ['libopus', 'ogg', 'audio/ogg'],
    ['pcm_s16le', 'wav', 'audio/wav'], ['libmp3lame', 'mp3', 'audio/mpeg'],
  ]) {
    const file = audioFile('audio-' + format + '.mp4', codec, format);
    const url = 'https://cdn.example/' + format + '.png';
    const task = completedTask(url, file, fs.statSync(file).size);
    const proxy = new MediaProxy(async () => new Response(null, { status: 502 }));
    try {
      const player = fixturePlayer(proxy, true, task);
      const local = await player.prepare({ url: await proxy.serveFile(file) });
      assert.equal(local.capability.requiredStrategy, 'DIRECT', format);
      assert.equal((await fetch(local.playbackUrl, { method: 'HEAD' })).headers.get('content-type'), mime);
      const result = await player.prepare({ url, provider: task.providerName });
      assert.equal(result.capability.recovery, 'download-transport', format);
      assert.equal(result.capability.requiredStrategy, 'DIRECT', format);
      assert.equal((await fetch(result.playbackUrl, { method: 'HEAD' })).headers.get('content-type'), mime);
      const decoded = await runTool(FFMPEG!, ['-v', 'error', '-xerror', '-i', result.playbackUrl, '-map', '0:a', '-f', 'null', '-'], 10_000);
      assert.ok(decoded.ok, decoded.stderr);
    } finally { proxy.shutdown(); }
  }
});

test('a renderer retry gains seeking without a blind transcode and never contaminates the remote measurement', async () => {
  const file = synthesise('no-range.mp4', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart',
  ]);
  const media = fs.readFileSync(file);
  const url = 'https://cdn.example/opaque';
  const proxy = new MediaProxy(async () => new Response(media, {
    headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(media.length) },
  }));
  try {
    const task = completedTask(url, file, media.length);
    const player = fixturePlayer(proxy, true, task);
    const request = { url: await proxy.wrap(url), provider: task.providerName };
    const initial = await player.prepare(request);
    assert.equal(initial.capability.supportsRangeRequests, false);
    assert.equal(initial.capability.recovery, undefined);
    const retry = await player.prepare({ ...request, force: true, refresh: true });
    assert.equal(retry.capability.recovery, 'download-range');
    assert.equal(retry.capability.requiredStrategy, 'DIRECT');
    assert.equal((await player.inspect(request)).supportsRangeRequests, false);
    const seek = await fetch(retry.playbackUrl, { headers: { Range: 'bytes=100-109' } });
    assert.equal(seek.status, 206);
    assert.deepEqual(Buffer.from(await seek.arrayBuffer()), media.subarray(100, 110));
    const unguarded = await proxy.serveFile(file);
    assert.notEqual(unguarded, retry.playbackUrl);
    task.state = 'Failed';
    assert.equal((await fetch(retry.playbackUrl)).status, 410);
    assert.equal((await fetch(unguarded, { method: 'HEAD' })).status, 200);
  } finally {
    proxy.shutdown();
  }
});

test('a media playlist served as JPEG is recovered from the existing request and decodes through the proxy', async () => {
  const dir = path.join(WORK, 'mislabelled');
  generateHls(dir);
  const url = 'https://cdn.example/media/cover.jpg';
  const requests: string[] = [];
  const proxy = new MediaProxy(async (source, options) => {
    requests.push(source);
    assert.equal(new Headers(options?.headers).get('Referer'), 'https://player.example/');
    const file = source === url ? 'index.m3u8' : path.basename(source);
    return new Response(fs.readFileSync(path.join(dir, file)), { headers: { 'Content-Type': 'image/jpeg' } });
  });
  try {
    const response = await fixturePlayer(proxy, true).prepare({ url, headers: { Referer: 'https://player.example/' } });
    assert.equal(response.capability.requiredStrategy, 'HLS_NATIVE');
    assert.deepEqual(requests, [url]);
    const decoded = await runTool(FFMPEG!, [
      '-v', 'error', ...hlsDemuxerOptions(), '-i', response.playbackUrl, '-frames:v', '1', '-f', 'null', '-',
    ], 15_000);
    assert.ok(decoded.ok, decoded.stderr);
    assert.ok(requests.includes('https://cdn.example/media/seg0.png'));
  } finally {
    proxy.shutdown();
  }
});

test('a bounded JSON envelope plays the embedded HLS VOD using the original request context', async () => {
  const dir = path.join(WORK, 'inline-vod');
  generateHls(dir);
  const url = 'https://origin.example/film/metadata';
  const calls: string[] = [];
  const proxy = new MediaProxy(async (source, options) => {
    calls.push(source);
    assert.equal(new Headers(options?.headers).get('Referer'), 'https://origin.example/watch');
    if (source === url) return Response.json({ type: 'hls', manifest: fs.readFileSync(path.join(dir, 'index.m3u8'), 'utf8') });
    assert.equal(new URL(source).origin, new URL(url).origin);
    assert.equal(options?.redirect, 'error');
    return new Response(fs.readFileSync(path.join(dir, path.basename(source))));
  });
  try {
    const result = await fixturePlayer(proxy, true).prepare({ url, headers: { Referer: 'https://origin.example/watch' } });
    assert.equal(result.capability.requiredStrategy, 'HLS_NATIVE');
    assert.ok(result.capability.metadata?.durationSeconds);
    assert.deepEqual(calls, [url]);
    const decoded = await runTool(FFMPEG!, [
      '-v', 'error', '-xerror', ...hlsDemuxerOptions(), '-i', result.playbackUrl, '-frames:v', '1', '-f', 'null', '-',
    ], 15_000);
    assert.ok(decoded.ok, decoded.stderr);
    assert.ok(calls.includes('https://origin.example/film/seg0.png'));
  } finally { proxy.shutdown(); }
});

test('an opaque HLS master decodes separate audio and video through checked rendition routes', async () => {
  const dir = path.join(WORK, 'renditions');
  fs.mkdirSync(dir, { recursive: true });
  for (const track of ['audio', 'video']) {
    execFileSync(FFMPEG!, [
      '-y', '-loglevel', 'error', '-f', 'lavfi', '-i',
      ...(track === 'audio' ? ['sine=duration=4', '-c:a', 'aac']
        : ['testsrc2=size=320x180:rate=15:duration=4', '-c:v', 'libx264', '-preset', 'ultrafast']),
      '-f', 'hls', '-hls_time', '2', '-hls_list_size', '0', path.join(dir, track + '.m3u8'),
    ]);
  }
  const url = 'https://origin.example/film/art.jpg';
  const master = ['#EXTM3U', '#EXT-X-VERSION:3',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",LANGUAGE="en",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=320x180,CODECS="avc1.42E01E,mp4a.40.2",AUDIO="a"', 'video.m3u8',
  ].join('\n');
  const calls: string[] = [];
  const proxy = new MediaProxy(async (source, options) => {
    calls.push(source);
    assert.equal(new Headers(options?.headers).get('Authorization'), 'session');
    if (source === url) return new Response(master, { headers: { 'Content-Type': 'image/jpeg' } });
    assert.equal(options?.redirect, 'error');
    return new Response(fs.readFileSync(path.join(dir, path.basename(source))));
  });
  try {
    const result = await fixturePlayer(proxy, true).prepare({ url, headers: { Authorization: 'session' } });
    assert.equal(result.capability.requiredStrategy, 'HLS_NATIVE');
    assert.equal(result.capability.metadata?.audio[0].language, 'en');
    assert.deepEqual(calls, [url]);
    const decoded = await runTool(FFMPEG!, [
      '-v', 'error', '-xerror', ...hlsDemuxerOptions(), '-i', result.playbackUrl,
      '-map', '0:v:0', '-map', '0:a:0', '-t', '1', '-f', 'null', '-',
    ], 15_000);
    assert.ok(decoded.ok, decoded.stderr);
    for (const track of ['audio', 'video']) assert.ok(calls.includes('https://origin.example/film/' + track + '0.ts'));
  } finally { proxy.shutdown(); }
});

test('a real JPEG and a mislabeled login page are never sent to the transcoder', async () => {
  const jpeg = execFileSync(FFMPEG!, ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=32x32', '-frames:v', '1', '-f', 'mjpeg', '-']);
  for (const [kind, data] of [['image', jpeg], ['login', '<html>Sign in to watch</html>']] as const) {
    const proxy = new MediaProxy(async () => new Response(data, { headers: { 'Content-Type': 'video/mp4' } }));
    try {
      const response = await fixturePlayer(proxy, true).prepare({ url: 'https://cdn.example/stream' });
      assert.equal(response.ok, false);
      assert.equal(response.capability.failure?.kind, kind);
      assert.equal(response.playbackUrl, '');
    } finally {
      proxy.shutdown();
    }
  }
});

/*
 * "Too many requests, stop abuse": ffmpeg was told to reconnect at the end of
 * a file, and a site that ignores `Range` answers that from the top. A film was
 * downloaded again and again, and a playlist was asked for without ever opening.
 */
test('a film and a playlist are each asked for once, from a site that ignores Range', async () => {
  const film = fs.readFileSync(synthesise('once.mkv', ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac']));
  const dir = path.join(WORK, 'once');
  generateHls(dir);
  const calls: string[] = [];
  const proxy = new MediaProxy(async source => {
    calls.push(path.basename(source));
    const body = source.endsWith('.mkv') ? film : fs.readFileSync(path.join(dir, path.basename(source)));
    return new Response(body, { headers: { 'Content-Type': source.endsWith('.m3u8') ? 'application/vnd.apple.mpegurl' : 'video/mp4', 'Content-Length': String(body.length) } });
  });
  try {
    for (const [name, transport] of [['film.mkv', 'progressive'], ['index.m3u8', 'hls']] as const) {
      calls.length = 0;
      const url = await proxy.wrap(`https://site.example/${name}`);
      const read = await runTool(FFMPEG!, ['-v', 'error', ...inputOptionsFor(url, transport), '-i', url, '-c', 'copy', '-f', 'null', '-'], 10_000);
      assert.ok(read.ok, `${name}: ${read.timedOut ? `still asking after ${calls.length} requests` : read.stderr}`);
      assert.equal(calls.filter(call => call === name).length, 1);
    }
  } finally {
    proxy.shutdown();
  }
});

test('a normal progressive source takes the same route and request count with recovery on or off', async () => {
  const media = fs.readFileSync(synthesise('parity.mp4', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart',
  ]));
  const measurements = [];
  for (const compatibility of [false, true]) {
    let requests = 0;
    const proxy = new MediaProxy(async () => {
      requests++;
      return new Response(media, { headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(media.length) } });
    });
    try {
      const response = await fixturePlayer(proxy, compatibility).prepare({ url: 'https://cdn.example/stream' });
      assert.equal(response.capability.requiredStrategy, 'DIRECT');
      assert.equal(response.capability.supportsRangeRequests, false);
      measurements.push(requests);
    } finally {
      proxy.shutdown();
    }
  }
  assert.ok(measurements[0] > 0);
  assert.equal(measurements[1], measurements[0]);
});

// --- encryption ------------------------------------------------------------

/**
 * ClearKey, end to end, against a file that is genuinely encrypted.
 *
 * The measurement that motivates this is the one below it: a CENC file read
 * *without* the key does not fail. It probes with correct codec names and then
 * decodes to garbage — which is why an encrypted provider stream reached users
 * as "this file is corrupt" rather than as "this is encrypted". A test that only
 * asserted the happy path would not have caught the reason the bug was
 * invisible.
 */
const CENC_KEY = '00112233445566778899aabbccddeeff';
const CENC_KID = '0123456789abcdef0123456789abcdef';

test('a CENC file read without the key decodes to garbage rather than failing', async () => {
  /**
   * HEVC rather than H.264, deliberately. An encrypted H.264/AAC MP4 is
   * decided the other way and correctly so — nothing but the encryption is
   * wrong with it, so EME decrypts it for free and FFmpeg never runs. The
   * FFmpeg path exists for the case where decrypting is not enough because the
   * bitstream still has no decoder here, and that is what this fixture is.
   */
  const encrypted = synthesise('cenc.mp4', [
    '-c:v', 'libx265', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac',
    '-tag:v', 'hvc1',
    '-encryption_scheme', 'cenc-aes-ctr',
    '-encryption_key', CENC_KEY,
    '-encryption_kid', CENC_KID,
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
  ]);
  const task = completedTask('https://cdn.example/movie', encrypted, fs.statSync(encrypted).size);
  const completed = new CompletedMedia(new Map([[task.id, task]]));
  const stat = fs.statSync(encrypted);
  completed.remember(task, stat, stat.size);
  const receipt = completed.find({ url: task.link.url, provider: task.providerName });
  assert.ok(receipt);
  assert.equal(await completedContainer(receipt), null);

  // The probe succeeds and reports the right codecs — this is the lie.
  const inspection = await inspector.inspect(encrypted);
  assert.ok(inspection.metadata, 'ffprobe reads the container of an encrypted file');
  assert.equal(inspection.metadata?.video?.codec, 'hevc');

  // Decoding it is where the truth appears, as errors rather than as an exit code.
  const { stderr } = await runTool(
    FFMPEG!,
    ['-hide_banner', '-v', 'error', '-i', encrypted, '-f', 'null', '-'],
    30_000
  );
  assert.ok(stderr.length > 0, 'decoding without the key should produce decoder errors');
});

test('the same file decodes cleanly once the plan carries the key', async () => {
  const encrypted = path.join(WORK, 'cenc.mp4');
  const inspection = await inspector.inspect(encrypted);
  assert.ok(inspection.metadata);

  const decision = decideStrategy(inspection.metadata, 'progressive', PLAIN, CPU_HOST, {
    type: 'clearkey',
    // base64url of the hex pair above — the encoding EME wants, converted to
    // hex by the decision engine because that is what FFmpeg takes.
    clearKeys: { ASNFZ4mrze8BI0VniavN7w: 'ABEiM0RVZneImaq7zN3u_w' },
  });
  assert.deepEqual(decision.plan.decryptionKeys, { [CENC_KID]: CENC_KEY });

  const url = await transcoder.createSession(encrypted, decision.plan, 'progressive');
  assert.ok(url, 'a session should have opened');
  const response = await fetch(url!);
  const bytes = Buffer.from(await response.arrayBuffer());
  transcoder.closeSession(url!.split('/').pop()!);

  const out = path.join(WORK, 'out-cenc.mp4');
  fs.writeFileSync(out, bytes);
  // Decrypted *and* re-encoded to something Chromium decodes, in one pass.
  const video = videoOf(probeJson(out));
  assert.equal(video?.codec_name, 'h264');

  const { stderr } = await runTool(
    FFMPEG!,
    ['-hide_banner', '-v', 'error', '-i', out, '-f', 'null', '-'],
    30_000
  );
  assert.equal(stderr.trim(), '', `decrypted output should decode cleanly: ${stderr}`);
});

// --- HDR -------------------------------------------------------------------

test('HDR re-encoded without tone-mapping comes out washed out, and with it does not', async () => {
  /**
   * The failure this pins is entirely silent: nothing errors, the file plays,
   * and the picture is grey. So it is asserted on the *picture* — average
   * saturation of the first frame — because there is no exit code to check.
   *
   * A real PQ fixture is needed rather than an SDR one tagged as PQ: tagging
   * alone leaves SDR code values in the file and tone-mapping them changes
   * almost nothing, which would make this test pass whatever the code did.
   */
  await detectToneMapSupport(FFMPEG!, (command, args, timeoutMs) =>
    runTool(command, args, timeoutMs)
  );
  if (toneMapFilters().length === 0) {
    console.log('  skip zscale is not in this ffmpeg build');
    return;
  }

  const hdr = synthesise('hdr.mkv', [
    '-vf',
    'format=yuv420p,zscale=pin=bt709:tin=bt709:min=bt709:rin=tv:' +
      'p=bt2020:t=smpte2084:m=bt2020nc:r=tv:npl=100,format=yuv420p10le',
    '-c:v', 'libx265', '-preset', 'ultrafast',
    '-x265-params', 'colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc',
    '-an',
  ]);

  const inspection = await inspector.inspect(hdr);
  assert.ok(inspection.metadata, `probe failed: ${inspection.error}`);
  assert.equal(inspection.metadata?.video?.isHdr, true, 'the fixture must actually be HDR');

  const decision = decideStrategy(inspection.metadata!, 'progressive', PLAIN, CPU_HOST);
  assert.equal(decision.plan.tonemapHdr, true, 'HEVC HDR is re-encoded, so it must be tone-mapped');

  const saturationOf = async (filters: string): Promise<number> => {
    const { stderr } = await runTool(
      FFMPEG!,
      [
        '-hide_banner', '-v', 'info', '-i', hdr,
        '-vf', `${filters},signalstats,metadata=print`,
        '-frames:v', '1', '-f', 'null', '-',
      ],
      60_000
    );
    const match = /lavfi\.signalstats\.SATAVG=([0-9.]+)/.exec(stderr);
    assert.ok(match, `no saturation reported: ${stderr.slice(0, 400)}`);
    return Number(match![1]);
  };

  const untouched = await saturationOf('format=yuv420p');
  const tonemapped = await saturationOf([...toneMapFilters(), 'format=yuv420p'].join(','));

  // Measured on this fixture: ~23 without, ~63 with. The margin is wide enough
  // that a factor of two is a safe assertion and a broken chain cannot pass.
  assert.ok(
    tonemapped > untouched * 2,
    `tone-mapping should restore colour: ${untouched} -> ${tonemapped}`
  );
});

test('overlapping seek requests on the same transcode session never kill the newer stream', async () => {
  const file = synthesise('overlap-seek.mkv', [
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ac', '2', '-shortest',
  ]);
  const url = await transcoder.createSession(
    file,
    {
      videoAction: 'copy',
      audioAction: 'copy',
      selectedAudioIndex: 0,
      containerAction: 'mp4_fragmented',
      subtitleAction: 'ignore',
    },
    'progressive'
  );
  assert.ok(url);
  const token = url!.split('/').pop()!;
  try {
    // Open request 1 and hold its socket open without draining, then immediately
    // issue request 2 (?t=1) and destroy request 1 once request 2 is in flight.
    const req1 = http.get(url!);
    req1.on('error', () => undefined);
    await new Promise<void>((resolve) => req1.once('response', () => resolve()));

    const req2Promise = fetch(`${url!}?t=1`);
    // Destroy request 1 after request 2 has been dispatched so res1's close event
    // races with proc2 — previously res1.on('close') called kill(token) and killed proc2.
    req1.destroy();

    const res2 = await req2Promise;
    assert.equal(res2.status, 200);
    const bytes = Buffer.from(await res2.arrayBuffer());
    assert.ok(bytes.length > 4096, `seeked stream was truncated (${bytes.length} bytes)`);

    const out = path.join(WORK, 'out-overlap-seek.mp4');
    fs.writeFileSync(out, bytes);
    const streams = streamsOf(probeJson(out));
    assert.ok(streams.some((s) => s.codec_type === 'video'), 'video stream survived overlap seek');
    assert.ok(streams.some((s) => s.codec_type === 'audio'), 'audio stream survived overlap seek');
  } finally {
    transcoder.closeSession(token);
  }
});

test('dual-input trailer seek does not stretch the first audio packet across the keyframe preroll', async () => {
  const vid = path.join(WORK, 'dual-vid.mp4');
  const aud = path.join(WORK, 'dual-aud.m4a');
  execFileSync(
    FFMPEG!,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=24:duration=12',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '120', '-keyint_min', '120',
      '-sc_threshold', '0', '-bf', '2', '-pix_fmt', 'yuv420p',
      '-movflags', 'frag_keyframe+dash+default_base_moof',
      vid,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );
  execFileSync(
    FFMPEG!,
    [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
      '-c:a', 'aac', '-b:a', '128k',
      '-movflags', 'frag_keyframe+dash+default_base_moof', '-frag_duration', '5000000',
      aud,
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] }
  );

  const url = await transcoder.createSession(
    vid,
    {
      videoAction: 'copy',
      audioAction: 'copy',
      selectedAudioIndex: 0,
      containerAction: 'mp4_fragmented',
      subtitleAction: 'ignore',
    },
    'progressive',
    { audioUrl: aud, outputs: { video: 'h264', audio: 'aac' } }
  );
  assert.ok(url);
  const token = url!.split('/').pop()!;
  try {
    // Seek to 7s (2s past the 5s keyframe). With empty_moov the first AAC sample
    // duration was stretched to ~2.08s; delay_moov keeps every AAC frame ~0.023s.
    const res = await fetch(`${url!}?t=7`);
    assert.equal(res.status, 200);
    const bytes = Buffer.from(await res.arrayBuffer());
    const out = path.join(WORK, 'out-dual-seek.mp4');
    fs.writeFileSync(out, bytes);

    const raw = execFileSync(
      FFPROBE!,
      ['-v', 'error', '-select_streams', 'a:0', '-print_format', 'json', '-show_packets', '-read_intervals', '%+#3', out],
      { encoding: 'utf8' }
    );
    const packets = (JSON.parse(raw) as { packets?: Array<{ duration_time?: string }> }).packets ?? [];
    assert.ok(packets.length >= 2, 'expected audio packets in muxed trailer');
    const firstDur = Number(packets[0].duration_time);
    assert.ok(
      Number.isFinite(firstDur) && firstDur > 0 && firstDur < 0.1,
      `first audio sample duration must be a normal AAC frame (<0.1s), got ${firstDur}s`
    );
  } finally {
    transcoder.closeSession(token);
  }
});

// --- runner ----------------------------------------------------------------

let failed = 0;
for (const [name, fn] of tests) {
  try {
    await fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}

transcoder.shutdown();
fs.rmSync(WORK, { recursive: true, force: true });
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
