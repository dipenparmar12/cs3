/**
 * The PRD-37 §7.2 and PRD-38 §3.1 compatibility matrices, as executable rows.
 *
 *   bun run test:media
 *   node --experimental-strip-types electron/media/decisionEngine.test.mts
 *
 * Same shape as `sharedDiscovery.test.mts`: Node strips the types itself, so
 * there is no framework, no transform and no config to keep working.
 *
 * This module earns tests for a specific reason. Every entry in the matrix was
 * *measured* — real files from real providers, probed with ffprobe and played
 * until they failed — and the cost of re-measuring one is a 25 GB download from
 * a CDN that may have expired the link. The measurements are cheap to encode and
 * expensive to reproduce, so they are encoded. A regression here is silent in the
 * worst way: choosing `-c:v copy` for a 10-bit HEVC file produces an MP4 that
 * downloads perfectly and plays nothing, which is indistinguishable from a bad
 * provider unless something is asserting the decision itself.
 */
import assert from 'node:assert/strict';
import type {
  AudioStreamMetadata,
  DrmConfiguration,
  HostEncodeCapability,
  MediaMetadata,
  MediaTransport,
  NativeEngineCapability,
  RendererCapabilities,
  SubtitleStreamMetadata,
  VideoStreamMetadata,
} from '../../src/types/media.ts';
import {
  blindFallbackPlan,
  canPlayContainer,
  canPlayVideo,
  decideStrategy,
  isPlayableAudioCodec,
  isTenBitOrDeeper,
  selectAdaptiveRendition,
  selectAudioTrack,
} from './decisionEngine.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

// --- fixtures --------------------------------------------------------------

function video(overrides: Partial<VideoStreamMetadata> = {}): VideoStreamMetadata {
  return {
    index: 0,
    codec: 'h264',
    profile: 'High',
    bitDepth: 8,
    pixelFormat: 'yuv420p',
    width: 1920,
    height: 1080,
    frameRate: 23.976,
    isHdr: false,
    isInterlaced: false,
    ...overrides,
  };
}

function audio(overrides: Partial<AudioStreamMetadata> = {}): AudioStreamMetadata {
  const codec = overrides.codec ?? 'aac';
  return {
    index: 0,
    codec,
    channels: 2,
    isDefault: true,
    isForced: false,
    playable: isPlayableAudioCodec(codec),
    ...overrides,
  };
}

function subtitle(overrides: Partial<SubtitleStreamMetadata> = {}): SubtitleStreamMetadata {
  return {
    index: 0,
    codec: 'subrip',
    isDefault: false,
    isForced: false,
    isBitmap: false,
    ...overrides,
  };
}

function media(overrides: Partial<MediaMetadata> = {}): MediaMetadata {
  return {
    formatName: 'mov,mp4,m4a,3gp,3g2,mj2',
    video: video(),
    audio: [audio()],
    subtitles: [],
    ...overrides,
  };
}

const GPU: HostEncodeCapability = { hardware: true, accelerator: 'qsv', logicalCores: 8 };
const CPU: HostEncodeCapability = { hardware: false, accelerator: 'cpu', logicalCores: 8 };
const BIG_CPU: HostEncodeCapability = { hardware: false, accelerator: 'cpu', logicalCores: 24 };

/** A renderer that decodes nothing exotic — the common Windows Electron build. */
const PLAIN: RendererCapabilities = {
  video: { h264: true, vp9: true, av1: true, hevc: false, hevc10: false },
};
/** A build with platform HEVC decoders, including Main 10. */
const HEVC_CAPABLE: RendererCapabilities = {
  video: { h264: true, vp9: true, av1: true, hevc: true, hevc10: true },
};

const decide = (
  metadata: MediaMetadata,
  transport: MediaTransport = 'progressive',
  caps: RendererCapabilities | null = PLAIN,
  host: HostEncodeCapability = GPU,
  drm: DrmConfiguration = NO_DRM
) => decideStrategy(metadata, transport, caps, host, drm);

/** Not encrypted, which is what almost every row below is. */
const NO_DRM: DrmConfiguration = { type: 'none' };
/** Widevine: declared, unreadable here, and the reason EME exists as a verdict. */
const WIDEVINE: DrmConfiguration = { type: 'widevine', licenseUrl: 'https://lic.test/w' };
/** ClearKey with the key attached — the one DRM case that actually plays. */
const CLEARKEY: DrmConfiguration = {
  type: 'clearkey',
  clearKeys: { ASNFZ4mrze8BI0VniavN7w: 'ABEiM0RVZneImaq7zN3u_w' },
};

// --- container classification ---------------------------------------------

test('Matroska is judged by its contents, not its name', () => {
  // ffprobe reports every Matroska file as `matroska,webm`, so the name alone
  // cannot tell a playable WebM from an unplayable MKV.
  assert.equal(canPlayContainer('matroska,webm', 'vp9', 'opus'), true);
  assert.equal(canPlayContainer('matroska,webm', 'h264', 'aac'), false);
  assert.equal(canPlayContainer('matroska,webm', 'av1', 'aac'), false);
  assert.equal(canPlayContainer('mov,mp4,m4a,3gp,3g2,mj2', 'h264', 'aac'), true);
});

test('sound on its own plays as it is, and with a picture it does not', () => {
  // A radio station converted for no reason took 10 s to start, in the other engine.
  assert.equal(canPlayContainer('mp3', undefined, 'mp3'), true);
  assert.equal(canPlayContainer('aac', undefined, 'aac'), true);
  assert.equal(canPlayContainer('mp3', 'mjpeg', 'mp3'), false);
});

test('an unrecognised container is assumed unplayable', () => {
  // Remuxing something that would have played costs one stream copy; not
  // remuxing something that will not play costs the viewer the film.
  assert.equal(canPlayContainer('avi', 'h264', 'mp3'), false);
  assert.equal(canPlayContainer('mpegts', 'h264', 'aac'), false);
  assert.equal(canPlayContainer(undefined, 'h264', 'aac'), false);
});

// --- bit depth -------------------------------------------------------------

test('bit depth is read from the pixel format', () => {
  assert.equal(isTenBitOrDeeper('yuv420p'), false);
  assert.equal(isTenBitOrDeeper('yuv420p10le'), true);
  assert.equal(isTenBitOrDeeper('yuv422p12le'), true);
  assert.equal(isTenBitOrDeeper('p010le'), true);
});

test('10-bit is asked about separately from the codec', () => {
  // A build that decodes 8-bit HEVC answers yes to a plain HEVC probe and then
  // fails on Main 10; a measured 10-bit file was stream-copied as playable.
  const eightBitOnly: RendererCapabilities = { video: { hevc: true, hevc10: false } };
  assert.equal(canPlayVideo('hevc', 'yuv420p', eightBitOnly), true);
  assert.equal(canPlayVideo('hevc', 'yuv420p10le', eightBitOnly), false);
});

test('an unmeasured 10-bit codec is treated as undecodable', () => {
  assert.equal(canPlayVideo('hevc', 'yuv420p10le', null), false);
  assert.equal(canPlayVideo('h264', 'yuv420p10le', PLAIN), false);
});

test('the renderer overrides the static table in both directions', () => {
  assert.equal(canPlayVideo('hevc', 'yuv420p', null), false);
  assert.equal(canPlayVideo('hevc', 'yuv420p', HEVC_CAPABLE), true);
});

// --- PRD-37 §7.2 decision matrix ------------------------------------------

test('MP4 / H.264 / AAC plays directly', () => {
  const decision = decide(media());
  assert.equal(decision.strategy, 'DIRECT');
  assert.equal(decision.directPlayable, true);
  assert.equal(decision.plan.videoAction, 'none');
});

test('WebM / VP9 / Opus plays directly', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'vp9' }), audio: [audio({ codec: 'opus' })] })
  );
  assert.equal(decision.strategy, 'DIRECT');
});

test('MKV / H.264 / AAC is remuxed, both streams copied', () => {
  const decision = decide(media({ formatName: 'matroska,webm' }));
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
  assert.equal(decision.plan.videoAction, 'copy');
  assert.equal(decision.plan.audioAction, 'copy');
  assert.equal(decision.plan.containerAction, 'mp4_fragmented');
});

test('MP4 / H.264 / E-AC-3 transcodes audio only — the silent-audio bug', () => {
  const decision = decide(media({ audio: [audio({ codec: 'eac3', channels: 6 })] }));
  assert.equal(decision.strategy, 'AUDIO_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'copy');
  assert.equal(decision.plan.audioAction, 'transcode');
  assert.equal(decision.plan.targetAudioCodec, 'aac');
});

test('MKV / H.264 / AC-3 remuxes and transcodes audio in one pass', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', audio: [audio({ codec: 'ac3', channels: 6 })] })
  );
  assert.equal(decision.strategy, 'AUDIO_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'copy');
  assert.equal(decision.plan.audioAction, 'transcode');
});

test('DTS-HD MA 7.1 is transcoded without touching the video', () => {
  // "Meet Dave", 26.14 GB BluRay REMUX: H.264 High in Matroska with 8-channel
  // DTS-HD MA. Re-encoding 41 Mbps of pristine H.264 to reach stereo audio
  // would be the single most expensive mistake in the matrix.
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ bitrate: 41_400_000 }),
      audio: [audio({ codec: 'dts', channels: 8, profile: 'DTS-HD MA' })],
    })
  );
  assert.equal(decision.strategy, 'AUDIO_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'copy');
});

test('multi-channel AAC is downmixed even though the codec is fine', () => {
  // 5.1 decoded by Chromium routes to the wrong outputs on most desktop setups,
  // which sounds exactly like missing dialogue.
  const decision = decide(media({ audio: [audio({ codec: 'aac', channels: 6 })] }));
  assert.equal(decision.strategy, 'AUDIO_TRANSCODE');
  assert.equal(decision.plan.audioAction, 'transcode');
});

test('HEVC 10-bit is transcoded, never copied', () => {
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', profile: 'Main 10', bitDepth: 10, pixelFormat: 'yuv420p10le' }),
    })
  );
  assert.equal(decision.strategy, 'VIDEO_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'transcode');
  assert.equal(decision.plan.targetVideoCodec, 'h264');
  assert.equal(decision.plan.targetPixelFormat, 'yuv420p');
});

test('HEVC 10-bit with unplayable audio is a full transcode', () => {
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', bitDepth: 10, pixelFormat: 'yuv420p10le' }),
      audio: [audio({ codec: 'eac3', channels: 6 })],
    })
  );
  assert.equal(decision.strategy, 'FULL_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'transcode');
  assert.equal(decision.plan.audioAction, 'transcode');
});

test('a build with HEVC decoders only remuxes it', () => {
  // AC-COMPAT-4: a machine that can decode HEVC must not re-encode it for nothing.
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', bitDepth: 10, pixelFormat: 'yuv420p10le' }),
    }),
    'progressive',
    HEVC_CAPABLE
  );
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
  assert.equal(decision.plan.videoAction, 'copy');
});

test('AV1 10-bit in Matroska is remuxed, not re-encoded', () => {
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'av1', bitDepth: 10, pixelFormat: 'yuv420p10le' }),
    }),
    'progressive',
    { video: { av1: true, av110: true } }
  );
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
});

test('MPEG-2 and VC-1 are transcoded', () => {
  for (const codec of ['mpeg2video', 'vc1', 'wmv3', 'mpeg4']) {
    const decision = decide(media({ formatName: 'mpegts', video: video({ codec }) }));
    assert.equal(decision.plan.videoAction !== 'copy', true, `${codec} must not be copied`);
  }
});

// --- the 4K software-encoder guard (PRD-38 E-02) ---------------------------

test('4K HEVC on a GPU keeps its resolution', () => {
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', bitDepth: 10, pixelFormat: 'yuv420p10le', width: 3840, height: 2160 }),
    }),
    'progressive',
    PLAIN,
    GPU
  );
  assert.equal(decision.plan.videoAction, 'transcode');
  assert.equal(decision.plan.targetHeight, undefined);
  assert.equal(decision.plan.hardwareAccelerator, 'qsv');
});

test('4K HEVC on software encoding is downscaled to 1080p', () => {
  // Measured: libx264 at 3840x2160 produced 11-13 FPS (0.47x realtime), so the
  // player drained its buffer in three seconds and stalled forever. The same
  // encode at 1080p ran at 26-28 FPS and played smoothly.
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', bitDepth: 10, pixelFormat: 'yuv420p10le', width: 3840, height: 2160 }),
    }),
    'progressive',
    PLAIN,
    CPU
  );
  assert.equal(decision.plan.videoAction, 'downscale');
  assert.equal(decision.plan.targetHeight, 1080);
});

test('1080p on software encoding keeps its resolution', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 1920, height: 1080 }) }),
    'progressive',
    PLAIN,
    CPU
  );
  assert.equal(decision.plan.videoAction, 'transcode');
  assert.equal(decision.plan.targetHeight, undefined);
});

test('a many-core machine keeps 4K even without a GPU encoder', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 3840, height: 2160 }) }),
    'progressive',
    PLAIN,
    BIG_CPU
  );
  assert.equal(decision.plan.videoAction, 'transcode');
});

// --- audio track selection -------------------------------------------------

test('the default track wins when it is playable', () => {
  const track = selectAudioTrack([
    audio({ index: 0, codec: 'aac', language: 'jpn', isDefault: false }),
    audio({ index: 1, codec: 'aac', language: 'eng', isDefault: true }),
  ]);
  assert.equal(track?.index, 1);
});

test('an unplayable default is swapped only for the same language', () => {
  // Movies4u ships three E-AC-3 5.1 tracks beside an AAC stereo of the same
  // film; copying the AAC is free where transcoding E-AC-3 is not.
  const track = selectAudioTrack([
    audio({ index: 0, codec: 'eac3', channels: 6, language: 'eng', isDefault: true }),
    audio({ index: 1, codec: 'aac', channels: 2, language: 'eng', isDefault: false }),
  ]);
  assert.equal(track?.index, 1);
});

test('a cheaper track in a different language is never substituted', () => {
  // Silently swapping an English default for a Hindi AAC track because it was
  // cheaper would be a far worse bug than a few percent of one CPU core.
  const track = selectAudioTrack([
    audio({ index: 0, codec: 'eac3', channels: 6, language: 'eng', isDefault: true }),
    audio({ index: 1, codec: 'aac', channels: 2, language: 'hin', isDefault: false }),
  ]);
  assert.equal(track?.index, 0);
});

test('user preferred audio language wins over default track', () => {
  const tracks = [
    audio({ index: 0, codec: 'aac', language: 'eng', isDefault: true }),
    audio({ index: 1, codec: 'aac', language: 'spa', isDefault: false }),
  ];
  // Preferred Spanish track wins
  const selected = selectAudioTrack(tracks, 'es');
  assert.equal(selected?.index, 1);
});

test("the menu's pick by index outranks the remembered language", () => {
  const tracks = [
    audio({ index: 0, codec: 'aac', language: 'eng', isDefault: true }),
    audio({ index: 1, codec: 'aac', language: 'eng', isDefault: false, title: 'Commentary' }),
  ];
  // Two English tracks: a language cannot name the second one.
  assert.equal(selectAudioTrack(tracks, 'en', 1)?.index, 1);
  assert.equal(selectAudioTrack(tracks, 'en')?.index, 0);
});

test('an index names one of two untagged tracks', () => {
  const tracks = [
    audio({ index: 0, codec: 'aac', language: 'und', isDefault: true }),
    audio({ index: 1, codec: 'aac', language: 'und', isDefault: false }),
  ];
  assert.equal(selectAudioTrack(tracks, undefined, 1)?.index, 1);
  assert.equal(selectAudioTrack(tracks, undefined, 7)?.index, 0, 'an index no track has falls back');
});

test("a direct file's second dub picked by index is a remux, video copied", () => {
  // The reported bug: switching dubs on a playable MP4 went to a forced
  // re-encode or to mpv. The decision itself already knew the cheap answer.
  const twoDubs = media({
    audio: [
      audio({ index: 0, codec: 'aac', language: 'und', isDefault: true }),
      audio({ index: 1, codec: 'aac', language: 'und', isDefault: false }),
    ],
  });
  const decision = decideStrategy(twoDubs, 'progressive', PLAIN, GPU, NO_DRM, undefined, undefined, 1);
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
  assert.equal(decision.plan.videoAction, 'copy');
  assert.equal(decision.plan.selectedAudioIndex, 1);
  assert.equal(decide(twoDubs).strategy, 'DIRECT', 'the default track still plays untouched');
});

test('language code normalization matches 2-letter and 3-letter codes', () => {
  const tracks = [
    audio({ index: 0, codec: 'aac', language: 'hin', isDefault: false }),
    audio({ index: 1, codec: 'aac', language: 'eng', isDefault: true }),
  ];
  const hindi = selectAudioTrack(tracks, 'hi');
  assert.equal(hindi?.index, 0);
});

test('a file with no audio maps no audio stream', () => {
  const decision = decide(media({ formatName: 'matroska,webm', audio: [] }));
  assert.equal(decision.plan.selectedAudioIndex, -1);
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
});

// --- transports ------------------------------------------------------------

test('HLS carrying playable codecs is left to hls.js', () => {
  const decision = decide(
    media({ formatName: 'hls', video: video(), audio: [audio()] }),
    'hls'
  );
  assert.equal(decision.strategy, 'HLS_NATIVE');
  assert.equal(decision.plan.videoAction, 'none');
});

test('HLS carrying HEVC falls through to the transcoder', () => {
  // hls.js hands demuxed samples to the same MSE that backs <video>; it cannot
  // invent decoders, so an HEVC ladder fails there exactly as a bare file would.
  const decision = decide(
    media({ formatName: 'hls', video: video({ codec: 'hevc' }) }),
    'hls'
  );
  assert.equal(decision.strategy, 'VIDEO_TRANSCODE');
});

test('HLS carrying AC-3 transcodes only the audio', () => {
  const decision = decide(
    media({ formatName: 'hls', audio: [audio({ codec: 'ac3', channels: 6 })] }),
    'hls'
  );
  assert.equal(decision.strategy, 'AUDIO_TRANSCODE');
  assert.equal(decision.plan.videoAction, 'copy');
});

test('DASH is played by Shaka when the browser can decode what is inside', () => {
  // Remuxing works and is still the fallback, but it is the expensive way to be
  // worse: it spends an ffmpeg process and flattens the adaptive ladder to one
  // rendition, which is the thing DASH exists for.
  const decision = decide(media({ formatName: 'dash' }), 'dash');
  assert.equal(decision.strategy, 'DASH_NATIVE');
  assert.equal(decision.plan.videoAction, 'none');
  assert.equal(decision.directPlayable, true);
});

test('DASH carrying a codec the browser cannot decode still goes to ffmpeg', () => {
  // Shaka drives MSE, so it cannot invent decoders any more than hls.js can.
  const decision = decide(
    media({ formatName: 'dash', video: video({ codec: 'hevc' }) }),
    'dash'
  );
  assert.equal(decision.strategy, 'DASH_REMUX');
  assert.equal(decision.plan.containerAction, 'mp4_fragmented');
});

test('encrypted streams bypass FFmpeg entirely', () => {
  // FFmpeg holds no keys: probing one wastes twenty seconds on noise and
  // remuxing one produces an unplayable file. Whether the CDM that *can* read
  // it exists on this machine is a separate question — what matters here is
  // that no plan asks ffmpeg to touch it.
  const decision = decide(media(), 'progressive', PLAIN, GPU, WIDEVINE);
  assert.equal(decision.strategy, 'EME_NATIVE');
  assert.equal(decision.plan.videoAction, 'none');

  // The DASH form of the same stream reaches Shaka instead, and still never
  // reaches ffmpeg.
  const dash = decide(media({ formatName: 'dash' }), 'dash', PLAIN, GPU, WIDEVINE);
  assert.equal(dash.strategy, 'DASH_NATIVE');
  assert.equal(dash.plan.videoAction, 'none');
});

test('a Widevine stream is named as a licensing limit, not as a broken source', () => {
  // The two used to read identically — "encrypted stream" — which sent people
  // looking for a provider fault in the one case that has none.
  const decision = decide(media(), 'progressive', PLAIN, GPU, WIDEVINE);
  assert.equal(decision.strategy, 'EME_NATIVE');
  assert.match(decision.explanation, /Widevine CDM/);
  assert.match(decision.explanation, /not a fault in the source/);
});

test('ClearKey with a key plays in the browser, untouched', () => {
  const decision = decide(media(), 'progressive', PLAIN, GPU, CLEARKEY);
  assert.equal(decision.strategy, 'EME_NATIVE');
  assert.equal(decision.plan.videoAction, 'none');
  assert.match(decision.explanation, /key the provider supplied/);
});

test('ClearKey over a codec the browser cannot decode goes to FFmpeg with the key', () => {
  // The case EME alone cannot serve: decrypting is not enough when the
  // bitstream still has no decoder. FFmpeg does both in one pass, and the keys
  // are hex because that is what `-decryption_keys` takes.
  const decision = decide(
    media({ formatName: 'mov,mp4,m4a', video: video({ codec: 'hevc' }) }),
    'progressive',
    PLAIN,
    GPU,
    CLEARKEY
  );
  assert.equal(decision.strategy, 'VIDEO_TRANSCODE');
  assert.deepEqual(decision.plan.decryptionKeys, {
    '0123456789abcdef0123456789abcdef': '00112233445566778899aabbccddeeff',
  });
  assert.match(decision.explanation, /ClearKey/);
});

test('ClearKey DASH is played by Shaka, which is the only thing that can', () => {
  // FFmpeg cannot: measured, its DASH demuxer answers `Option decryption_key
  // not found`, which is fatal to the whole command line rather than ignored.
  // And a bare `.mpd` on the media element is XML arriving at a binary demuxer.
  const decision = decide(media({ formatName: 'dash' }), 'dash', PLAIN, GPU, CLEARKEY);
  assert.equal(decision.strategy, 'DASH_NATIVE');
  assert.equal(decision.plan.decryptionKeys, undefined);
  assert.match(decision.explanation, /Shaka/);
});

test('ClearKey DASH over an undecodable codec has nowhere to go, and says so', () => {
  // Shaka can decrypt it and still cannot decode it. Reporting that is the
  // whole job here — the alternative is FFmpeg producing a "corrupt file".
  const decision = decide(
    media({ formatName: 'dash', video: video({ codec: 'hevc' }) }),
    'dash',
    PLAIN,
    GPU,
    CLEARKEY
  );
  assert.equal(decision.strategy, 'EME_NATIVE');
  assert.equal(decision.plan.decryptionKeys, undefined);
});

test('FairPlay and Marlin DRM route to EME/Shaka and bypass FFmpeg', () => {
  const fairplay = decide(media(), 'hls', PLAIN, GPU, { type: 'fairplay' });
  assert.equal(fairplay.strategy, 'EME_NATIVE');
  assert.match(fairplay.explanation, /FairPlay-protected stream/);

  const marlinProgressive = decide(media(), 'progressive', PLAIN, GPU, { type: 'marlin' });
  assert.equal(marlinProgressive.strategy, 'EME_NATIVE');
  assert.match(marlinProgressive.explanation, /Marlin-protected stream/);

  const marlinDash = decide(media({ formatName: 'dash' }), 'dash', PLAIN, GPU, { type: 'marlin' });
  assert.equal(marlinDash.strategy, 'DASH_NATIVE');
  assert.match(marlinDash.explanation, /Marlin-protected stream/);
});

test('selectAdaptiveRendition chooses highest bitrate under bandwidth limit', () => {
  const options = [
    { bitrate: 1_000_000, height: 720, url: 'http://cdn/720p.mp4' },
    { bitrate: 3_000_000, height: 1080, url: 'http://cdn/1080p.mp4' },
    { bitrate: 8_000_000, height: 2160, url: 'http://cdn/4k.mp4' },
  ];
  // Unlimited bandwidth picks 4K
  const unconstrained = selectAdaptiveRendition(options);
  assert.equal(unconstrained?.height, 2160);

  // Bandwidth capped at 4Mbps picks 1080p
  const constrained = selectAdaptiveRendition(options, 4_000_000);
  assert.equal(constrained?.height, 1080);
});

test('a DRM system we cannot name still keeps FFmpeg off the stream', () => {
  const decision = decide(media(), 'progressive', PLAIN, GPU, { type: 'unknown' });
  assert.equal(decision.strategy, 'EME_NATIVE');
});

test('HLS AES-128 is not DRM here, because hls.js decrypts it itself', () => {
  const decision = decide(media({ formatName: 'hls' }), 'hls', PLAIN, GPU, { type: 'aes-128' });
  assert.equal(decision.strategy, 'HLS_NATIVE');
});

// --- resolution and HDR ----------------------------------------------------

test('the 4K software guard is unchanged, because it is what was measured', () => {
  // libx264 veryfast at 3840x2160 ran 11-13 FPS on this host — 0.47x realtime.
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 3840, height: 2160 }) }),
    'progressive',
    PLAIN,
    { hardware: false, accelerator: 'cpu', logicalCores: 8 }
  );
  assert.equal(decision.plan.videoAction, 'downscale');
  assert.equal(decision.plan.targetHeight, 1080);
});

test('16 threads still keep full resolution at 4K', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 3840, height: 2160 }) }),
    'progressive',
    PLAIN,
    { hardware: false, accelerator: 'cpu', logicalCores: 16 }
  );
  assert.equal(decision.plan.videoAction, 'transcode');
  assert.equal(decision.plan.targetHeight, undefined);
});

test('8K on those same 16 threads is downscaled, where the height-only guard let it stall', () => {
  // Four times the pixels of 4K, so the 16-thread machine that holds 1.0x at 4K
  // holds about 0.25x here. The old rule asked only "is it taller than 1080?"
  // and "are there fewer than 16 cores?", so it waved this through at full
  // resolution — producing exactly the stall the guard exists to prevent, on
  // the most expensive files in the corpus.
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 7680, height: 4320 }) }),
    'progressive',
    PLAIN,
    { hardware: false, accelerator: 'cpu', logicalCores: 16 }
  );
  assert.equal(decision.plan.videoAction, 'downscale');
  assert.equal(decision.plan.targetHeight, 1080);
});

test('a GPU encoder keeps full resolution at 8K, as it does at 4K', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 7680, height: 4320 }) }),
    'progressive',
    PLAIN,
    GPU
  );
  assert.equal(decision.plan.videoAction, 'transcode');
});

test('an ultra-wide 2160-tall frame is more pixels than 4K and is judged as such', () => {
  // The height-only test called 4096x2160 and 3840x2160 equal. They are not.
  const decision = decide(
    media({ formatName: 'matroska,webm', video: video({ codec: 'hevc', width: 5120, height: 2160 }) }),
    'progressive',
    PLAIN,
    { hardware: false, accelerator: 'cpu', logicalCores: 16 }
  );
  assert.equal(decision.plan.videoAction, 'downscale');
});

test('HDR being re-encoded is tone-mapped, or the picture comes out grey', () => {
  // `-pix_fmt yuv420p` converts the storage format and says nothing about the
  // transfer function, so PQ values get displayed as if they were SDR ones.
  // Nothing errors; the file simply looks washed out.
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', pixelFormat: 'yuv420p10le', bitDepth: 10, isHdr: true }),
    }),
    'progressive',
    PLAIN,
    GPU
  );
  assert.equal(decision.plan.videoAction, 'transcode');
  assert.equal(decision.plan.tonemapHdr, true);
});

test('HDR that is only being remuxed is not tone-mapped', () => {
  // A copied stream carries its own metadata and is displayed correctly by
  // whatever decodes it. `-c:v copy` could not tone-map anyway.
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'h264', isHdr: true }),
      audio: [audio({ codec: 'aac', channels: 2 })],
    })
  );
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
  assert.equal(decision.plan.tonemapHdr, undefined);
});

// --- subtitles -------------------------------------------------------------

test('text subtitle tracks are marked for extraction', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', subtitles: [subtitle({ codec: 'ass' })] })
  );
  assert.equal(decision.plan.subtitleAction, 'extract_webvtt');
});

test('bitmap-only subtitles are ignored rather than extracted into nothing', () => {
  const decision = decide(
    media({
      formatName: 'matroska,webm',
      subtitles: [subtitle({ codec: 'hdmv_pgs_subtitle', isBitmap: true })],
    })
  );
  assert.equal(decision.plan.subtitleAction, 'ignore');
});

test('subtitles never force a video transcode', () => {
  const decision = decide(
    media({ formatName: 'matroska,webm', subtitles: [subtitle({ codec: 'subrip' })] })
  );
  assert.equal(decision.plan.videoAction, 'copy');
});

// --- INV-RACE-3 ------------------------------------------------------------

test('the blind fallback never copies video', () => {
  // The legacy fallback ran `-c:v copy` on unverified codec information, which
  // re-wrapped an undecodable HEVC bitstream into MP4 — so the second attempt
  // failed identically to the first and looked like the same bug twice.
  assert.equal(blindFallbackPlan(GPU).videoAction, 'transcode');
  assert.equal(blindFallbackPlan(CPU).videoAction, 'downscale');
  assert.equal(blindFallbackPlan(CPU).targetHeight, 1080);
  assert.equal(blindFallbackPlan(GPU).audioAction, 'transcode');
});

test('the blind fallback converts the chosen audio track, not the first', () => {
  // "Play in this window" and the automatic retry both go through it; fixed
  // at track 0, they put a viewer who chose Hindi back on the English default.
  assert.equal(blindFallbackPlan(GPU, 2).selectedAudioIndex, 2);
  assert.equal(blindFallbackPlan(GPU).selectedAudioIndex, 0);
  assert.equal(blindFallbackPlan(GPU, -1).selectedAudioIndex, 0);
});

// --- extended format & codec test suite ------------------------------------

test('10-bit H.264 (Hi10P) and 4:2:2 chroma formats trigger video transcode', () => {
  const hi10p = decide(media({ video: video({ codec: 'h264', pixelFormat: 'yuv420p10le' }) }));
  assert.equal(hi10p.strategy, 'VIDEO_TRANSCODE');
  assert.equal(hi10p.plan.targetVideoCodec, 'h264');

  const chroma422 = decide(media({ video: video({ codec: 'h264', pixelFormat: 'yuv422p' }) }));
  assert.equal(chroma422.strategy, 'VIDEO_TRANSCODE');
});

test('uncompressed PCM, WMA, ADPCM and RealAudio trigger audio transcode to AAC', () => {
  const pcm = decide(media({ audio: [audio({ codec: 'pcm_s16le' })] }));
  assert.equal(pcm.strategy, 'AUDIO_TRANSCODE');
  assert.equal(pcm.plan.targetAudioCodec, 'aac');

  const wma = decide(media({ audio: [audio({ codec: 'wmapro' })] }));
  assert.equal(wma.strategy, 'AUDIO_TRANSCODE');
  assert.equal(wma.plan.targetAudioCodec, 'aac');

  const adpcm = decide(media({ audio: [audio({ codec: 'adpcm_ms' })] }));
  assert.equal(adpcm.strategy, 'AUDIO_TRANSCODE');
  assert.equal(adpcm.plan.targetAudioCodec, 'aac');
});

test('DivX, XviD, MPEG-4 Part 2, WMV and RealVideo trigger video transcode', () => {
  const mpeg4 = decide(media({ video: video({ codec: 'mpeg4' }) }));
  assert.equal(mpeg4.strategy, 'VIDEO_TRANSCODE');

  const wmv = decide(media({ video: video({ codec: 'wmv3' }) }));
  assert.equal(wmv.strategy, 'VIDEO_TRANSCODE');

  const rv40 = decide(media({ video: video({ codec: 'rv40' }) }));
  assert.equal(rv40.strategy, 'VIDEO_TRANSCODE');
});

// --- native engine routing -------------------------------------------------

/**
 * These rows are the answer to "when is mpv worth leaving the in-app player
 * for?", and they are asserted rather than reasoned about because the failure
 * mode is invisible in both directions. Route too little and a 4K HEVC release
 * still gets downscaled to 1080p on a machine that could have played it
 * untouched. Route too much and every television episode with AC-3 audio opens a
 * second window, which reads as the app being broken rather than as a policy.
 */

const MPV_OFF: NativeEngineCapability = { available: true, policy: 'off' };
const MPV_AUTO: NativeEngineCapability = { available: true, policy: 'auto' };
const MPV_AGGRESSIVE: NativeEngineCapability = { available: true, policy: 'aggressive' };
const MPV_MISSING: NativeEngineCapability = { available: false, policy: 'aggressive' };

const decideNative = (
  metadata: MediaMetadata,
  native: NativeEngineCapability,
  transport: MediaTransport = 'progressive',
  caps: RendererCapabilities | null = PLAIN,
  host: HostEncodeCapability = GPU
) => decideStrategy(metadata, transport, caps, host, NO_DRM, native);

const HEVC_10BIT_4K = media({
  formatName: 'matroska,webm',
  video: video({ codec: 'hevc', pixelFormat: 'yuv420p10le', bitDepth: 10, width: 3840, height: 2160 }),
  audio: [audio({ codec: 'eac3', channels: 6, playable: false })],
});

test('an uninstalled engine changes nothing at all', () => {
  // The transcoding ladder has to remain a complete answer on its own: it is
  // what runs on every machine without mpv, and the fallback when mpv fails.
  assert.equal(decideNative(HEVC_10BIT_4K, MPV_MISSING).strategy, 'FULL_TRANSCODE');
  assert.equal(decideNative(HEVC_10BIT_4K, MPV_OFF).strategy, 'FULL_TRANSCODE');
});

test('4K HEVC 10-bit routes to the native engine instead of being re-encoded', () => {
  const decision = decideNative(HEVC_10BIT_4K, MPV_AUTO);
  assert.equal(decision.strategy, 'NATIVE_MPV');
  // Nothing is left in the plan for `mediaTranscoder` to act on.
  assert.equal(decision.plan.videoAction, 'none');
  assert.equal(decision.plan.audioAction, 'none');
  assert.equal(decision.plan.containerAction, 'passthrough');
});

test('the software 4K downscale is what the engine exists to avoid', () => {
  // Same file, no GPU encoder: the browser path would hand back 1080p.
  const browser = decideNative(HEVC_10BIT_4K, MPV_OFF, 'progressive', PLAIN, CPU);
  assert.equal(browser.plan.videoAction, 'downscale');
  assert.equal(browser.plan.targetHeight, 1080);

  const native = decideNative(HEVC_10BIT_4K, MPV_AUTO, 'progressive', PLAIN, CPU);
  assert.equal(native.strategy, 'NATIVE_MPV');
  assert.equal(native.plan.targetHeight, undefined);
});

test('a stream that already plays natively is never taken away from the in-app player', () => {
  // Routing this would trade a working single-window experience for CPU that
  // was never being spent.
  assert.equal(decideNative(media(), MPV_AGGRESSIVE).strategy, 'DIRECT');
  assert.equal(
    decideNative(media({ formatName: 'hls' }), MPV_AGGRESSIVE, 'hls').strategy,
    'HLS_NATIVE'
  );
});

test('encrypted streams stay with EME, which is the only thing holding keys', () => {
  const decision = decideStrategy(media(), 'hls', PLAIN, GPU, WIDEVINE, MPV_AGGRESSIVE);
  assert.equal(decision.strategy, 'EME_NATIVE');
});

test('under `auto` a plain MKV remux stays in the app', () => {
  // H.264 + AAC in Matroska: the wrapper is wrong and nothing else. The remux
  // runs at ~27x realtime and loses nothing, so there is no case for a window.
  const mkv = media({ formatName: 'matroska,webm' });
  assert.equal(decideNative(mkv, MPV_AUTO).strategy, 'REMUX_CONTAINER');
  assert.equal(decideNative(mkv, MPV_AGGRESSIVE).strategy, 'NATIVE_MPV');
});

test('under `auto` surround audio routes rather than being flattened to stereo', () => {
  /**
   * The row a user's own catalogue produced. `1080p WEB-DL … EAC3 5.1` in
   * Matroska is the modal provider release, not an edge case, and the earlier
   * rule sent every one of them through a stereo downmix — reported as
   * "Audio re-encoded, video copied untouched … EAC3 audio has no decoder here"
   * on title after title. The 5.1 is decodable on the GPU for free.
   */
  for (const codec of ['eac3', 'ac3', 'dts']) {
    const decision = decideNative(
      media({
        formatName: 'matroska,webm',
        audio: [audio({ codec, channels: 6, playable: false })],
      }),
      MPV_AUTO
    );
    assert.equal(decision.strategy, 'NATIVE_MPV', `${codec} 5.1 should route`);
  }
});

test('under `auto` a stereo track is left in the app, whatever its codec', () => {
  // Nothing is thrown away here: the codec swap is cheap and stereo is stereo
  // on the other side. Routing it would cost a window to buy nothing.
  const stereoAc3 = media({ audio: [audio({ codec: 'ac3', channels: 2, playable: false })] });
  assert.equal(decideNative(stereoAc3, MPV_AUTO).strategy, 'AUDIO_TRANSCODE');
});

test('under `auto` lossless stereo still routes, because that loss is permanent', () => {
  // Two channels of TrueHD re-encoded to 192 kbit AAC is not recoverable, so
  // the codec rule survives underneath the channel rule rather than being
  // replaced by it.
  const truehd = media({ audio: [audio({ codec: 'truehd', channels: 2, playable: false })] });
  assert.equal(decideNative(truehd, MPV_AUTO).strategy, 'NATIVE_MPV');
});

test('under `auto` lossless and object-based audio routes at any channel count', () => {
  for (const codec of ['truehd', 'dtshd', 'dts-hd ma', 'flac', 'pcm_s24le']) {
    const decision = decideNative(
      media({ audio: [audio({ codec, channels: 8, playable: false })] }),
      MPV_AUTO
    );
    assert.equal(decision.strategy, 'NATIVE_MPV', `${codec} should route to the native engine`);
  }
});

test('the routing decision reads the selected track, not the first one', () => {
  // An English TrueHD default beside a Hindi TrueHD track: whichever is chosen,
  // the answer is the same — but the lookup must find *a* track. A plan whose
  // selected index matches nothing must not silently decide "no lossless audio".
  const decision = decideNative(
    media({
      audio: [
        audio({ index: 0, codec: 'truehd', channels: 8, language: 'eng', playable: false, isDefault: true }),
        audio({ index: 1, codec: 'truehd', channels: 8, language: 'hin', playable: false }),
      ],
    }),
    MPV_AUTO
  );
  assert.equal(decision.strategy, 'NATIVE_MPV');
  assert.equal(decision.plan.selectedAudioIndex, 0);
});

test('a build with HEVC decoders keeps its remux rather than routing under `auto`', () => {
  // The renderer's measurement wins here exactly as it does everywhere else: if
  // this machine decodes HEVC, there is no re-encode to escape from.
  const decision = decideNative(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'hevc', pixelFormat: 'yuv420p10le', bitDepth: 10 }),
    }),
    MPV_AUTO,
    'progressive',
    HEVC_CAPABLE
  );
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
});

test('HLS carrying HEVC routes, because hls.js cannot invent a decoder either', () => {
  const decision = decideNative(
    media({ formatName: 'hls', video: video({ codec: 'hevc' }) }),
    MPV_AUTO,
    'hls'
  );
  assert.equal(decision.strategy, 'NATIVE_MPV');
});

test('DASH routes only when the browser path would have re-encoded it', () => {
  // A playable DASH ladder stays with Shaka even under `aggressive`: it is
  // already playing natively, and routing it would trade the adaptive ladder
  // and the in-app player for nothing.
  const plain = decideNative(media({ formatName: 'dash' }), MPV_AUTO, 'dash');
  assert.equal(plain.strategy, 'DASH_NATIVE');
  assert.equal(
    decideNative(media({ formatName: 'dash' }), MPV_AGGRESSIVE, 'dash').strategy,
    'DASH_NATIVE'
  );

  const hevc = decideNative(
    media({ formatName: 'dash', video: video({ codec: 'hevc' }) }),
    MPV_AGGRESSIVE,
    'dash'
  );
  assert.equal(hevc.strategy, 'NATIVE_MPV');

  // Under the default `auto` policy too: HEVC DASH would otherwise require a
  // video transcode in FFmpeg, which is exactly what the native engine avoids.
  const hevcAuto = decideNative(
    media({ formatName: 'dash', video: video({ codec: 'hevc' }) }),
    MPV_AUTO,
    'dash'
  );
  assert.equal(hevcAuto.strategy, 'NATIVE_MPV');
});

test('an encrypted DASH stream is never handed to mpv, which holds no CDM', () => {
  // Routing it would turn a stream Shaka can actually play into undecryptable
  // noise — the same trap `EME_NATIVE` is kept off the engine for.
  const decision = decideStrategy(
    media({ formatName: 'dash' }),
    'dash',
    PLAIN,
    GPU,
    { type: 'widevine', licenseUrl: 'https://lic.test/w' },
    MPV_AGGRESSIVE
  );
  assert.equal(decision.strategy, 'DASH_NATIVE');
});

test('above 4K, even a cheap remux routes: the browser still has to decode it', () => {
  // The remux stays cheap and leaves Chromium decoding an 8K frame in software,
  // with four times a 4K surface behind it. This is the tier where "the browser
  // can demux it" and "the machine can play it" come apart.
  const decision = decideNative(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'h264', width: 7680, height: 4320 }),
      audio: [audio({ codec: 'aac', channels: 2 })],
    }),
    MPV_AUTO
  );
  assert.equal(decision.strategy, 'NATIVE_MPV');
});

test('at 4K and below a plain remux is still left in the app', () => {
  const decision = decideNative(
    media({
      formatName: 'matroska,webm',
      video: video({ codec: 'h264', width: 3840, height: 2160 }),
      audio: [audio({ codec: 'aac', channels: 2 })],
    }),
    MPV_AUTO
  );
  assert.equal(decision.strategy, 'REMUX_CONTAINER');
});

test('under `auto` a remux whose only or forced subtitles are bitmap (PGS/VobSub/DVB) routes to mpv so they render', () => {
  const pgsOnly = decideNative(
    media({
      formatName: 'matroska,webm',
      subtitles: [{ index: 0, codec: 'hdmv_pgs_subtitle', language: 'eng', isDefault: false, isForced: false, isBitmap: true }],
    }),
    MPV_AUTO
  );
  assert.equal(pgsOnly.strategy, 'NATIVE_MPV');

  const forcedPgsBesideSrt = decideNative(
    media({
      formatName: 'matroska,webm',
      subtitles: [
        { index: 0, codec: 'subrip', language: 'eng', isDefault: true, isForced: false, isBitmap: false },
        { index: 1, codec: 'dvd_subtitle', language: 'eng', isDefault: false, isForced: true, isBitmap: true },
      ],
    }),
    MPV_AUTO
  );
  assert.equal(forcedPgsBesideSrt.strategy, 'NATIVE_MPV');

  // When an unforced text track exists alongside an optional bitmap track, the browser remux stays valid.
  const optionalBitmapBesideText = decideNative(
    media({
      formatName: 'matroska,webm',
      subtitles: [
        { index: 0, codec: 'subrip', language: 'eng', isDefault: true, isForced: false, isBitmap: false },
        { index: 1, codec: 'hdmv_pgs_subtitle', language: 'jpn', isDefault: false, isForced: false, isBitmap: true },
      ],
    }),
    MPV_AUTO
  );
  assert.equal(optionalBitmapBesideText.strategy, 'REMUX_CONTAINER');
});

test('4K HDR is made smaller even with a graphics encoder, because the tone-map is the processor\'s', () => {
  const plan = (metadata: MediaMetadata, host: HostEncodeCapability) => decideStrategy(metadata, 'progressive', null, host).plan;
  const hdr = { ...HEVC_10BIT_4K, video: { ...HEVC_10BIT_4K.video!, isHdr: true } };
  assert.deepEqual([plan(hdr, GPU).videoAction, plan(hdr, GPU).targetHeight], ['downscale', 1080]);
  assert.equal(plan(HEVC_10BIT_4K, GPU).videoAction, 'transcode', 'SDR keeps its size');
  assert.equal(plan(hdr, { ...GPU, logicalCores: 16 }).videoAction, 'transcode');
});

test('4K the graphics chip cannot decode goes to mpv; anything it can, and any smaller film, stays in the page', () => {
  const film = (height: number, formatName = 'mov,mp4') => media({ formatName, video: video({ codec: 'h264', width: height * 16 / 9, height }), audio: [audio({ codec: 'aac', channels: 2 })] });
  const route = (metadata: MediaMetadata, uhdInHardware?: Record<string, boolean>, transport: 'progressive' | 'hls' = 'progressive') =>
    decideStrategy(metadata, transport, { video: { h264: true }, uhdInHardware }, CPU, undefined, MPV_AUTO).strategy;
  assert.equal(route(film(2160), { h264: false }), 'NATIVE_MPV');
  assert.equal(route(film(2160, 'matroska,webm'), { h264: false }), 'NATIVE_MPV', 'a remux is still decoded by the page');
  assert.equal(route(film(2160), { h264: true }), 'DIRECT');
  assert.equal(route(film(2160)), 'DIRECT', 'not measured is not slow');
  assert.equal(route(film(1080), { h264: false }), 'DIRECT');
  assert.equal(route(film(2160), { h264: false }, 'hls'), 'HLS_NATIVE');
});

test('an encrypted film is never handed to mpv, which has no key and would play noise', () => {
  const drm = { type: 'clearkey' as const, clearKeys: { AAAAAAAAAAAAAAAAAAAAAA: 'AAAAAAAAAAAAAAAAAAAAAA' } };
  const decision = decideStrategy(HEVC_10BIT_4K, 'progressive', null, CPU, drm, MPV_AUTO);
  assert.notEqual(decision.strategy, 'NATIVE_MPV');
  assert.ok(decision.plan.decryptionKeys);
});

test('sound on its own: mpv takes it, and without mpv it converts without asking for a picture', () => {
  const wma = media({ formatName: 'asf', video: null, audio: [{ index: 0, codec: 'wmav2', channels: 2, isDefault: true, isForced: false, playable: false }] });
  assert.equal(decideNative(wma, MPV_AUTO).strategy, 'NATIVE_MPV');
  const converted = decideNative(wma, MPV_MISSING);
  assert.equal(converted.strategy, 'AUDIO_TRANSCODE');
  assert.equal(converted.plan.audioOnly, true);
});

test('the explanation keeps the browser-side reason and says what changed', () => {
  const decision = decideNative(HEVC_10BIT_4K, MPV_AUTO);
  assert.match(decision.explanation, /native engine \(mpv\)/);
  assert.match(decision.explanation, /HEVC/);
  assert.match(decision.explanation, /HDR/);
});

test('VP8 is never copied into MP4, which FFmpeg cannot write', () => {
  const vp8 = video({ codec: 'vp8' });
  // The wrapper alone is wrong: any other codec here would be repackaged.
  const mkv = decide(media({ formatName: 'matroska,webm', video: vp8 }));
  assert.equal(mkv.strategy, 'VIDEO_TRANSCODE');
  assert.equal(mkv.plan.audioAction, 'copy');
  assert.match(mkv.explanation, /VP8 cannot be repackaged/);
  assert.equal(decide(media({ formatName: 'matroska,webm' })).strategy, 'REMUX_CONTAINER');
  // Only the sound is wrong.
  assert.equal(
    decide(media({ formatName: 'matroska,webm', video: vp8, audio: [audio({ codec: 'ac3' })] })).plan.videoAction,
    'transcode'
  );
  // A WebM whose second language is wanted: not a copy, and not the file as it is.
  const second = decideStrategy(
    media({
      formatName: 'matroska,webm',
      video: vp8,
      audio: [
        audio({ index: 0, codec: 'opus', language: 'eng' }),
        audio({ index: 1, codec: 'opus', language: 'hin', isDefault: false }),
      ],
    }),
    'progressive', PLAIN, GPU, NO_DRM, undefined, undefined, 1
  );
  assert.equal(second.strategy, 'VIDEO_TRANSCODE');
  assert.equal(second.plan.selectedAudioIndex, 1);
  // The file itself still plays untouched.
  assert.equal(decide(media({ formatName: 'matroska,webm', video: vp8, audio: [audio({ codec: 'opus' })] })).strategy, 'DIRECT');
});

// --- runner ----------------------------------------------------------------

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
