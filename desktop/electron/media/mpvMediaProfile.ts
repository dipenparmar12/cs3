/**
 * Pure translation from the viewer's Picture & Sound settings into mpv CLI
 * launch flags and live JSON-IPC property updates.
 *
 * Kept pure so every HDR, Dolby Vision, hardware-decoding, deinterlacing,
 * surround/downmix, HDMI/S/PDIF passthrough and ReplayGain combination is
 * unit-tested without spawning mpv.
 */
import {
  DEFAULT_PICTURE_AND_SOUND,
  type MpvAudioChannels,
  type MpvAudioPassthrough,
  type MpvDeinterlaceMode,
  type MpvDrawingMode,
  type MpvHdrMode,
  type MpvHwdecMode,
  type MpvReplayGainMode,
  type PictureAndSoundSettings,
} from '../../src/types/mpv.ts';

const DRAWING_MODES: readonly MpvDrawingMode[] = ['auto', 'light', 'best'];
const HDR_MODES: readonly MpvHdrMode[] = ['auto', 'tonemap', 'passthrough'];
const HWDEC_MODES: readonly MpvHwdecMode[] = ['auto-safe', 'auto-copy-safe', 'no'];
const CHANNEL_MODES: readonly MpvAudioChannels[] = ['auto-safe', 'stereo'];
const PASSTHROUGH_MODES: readonly MpvAudioPassthrough[] = ['off', 'standard', 'hd'];
const DEINTERLACE_MODES: readonly MpvDeinterlaceMode[] = ['auto', 'yes', 'no'];
const REPLAYGAIN_MODES: readonly MpvReplayGainMode[] = ['no', 'track', 'album'];

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

export function normalizePictureAndSound(raw: unknown): PictureAndSoundSettings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    drawing: pick(input.drawing, DRAWING_MODES, DEFAULT_PICTURE_AND_SOUND.drawing),
    hdrMode: pick(input.hdrMode, HDR_MODES, DEFAULT_PICTURE_AND_SOUND.hdrMode),
    hwdec: pick(input.hwdec, HWDEC_MODES, DEFAULT_PICTURE_AND_SOUND.hwdec),
    audioChannels: pick(input.audioChannels, CHANNEL_MODES, DEFAULT_PICTURE_AND_SOUND.audioChannels),
    audioPassthrough: pick(
      input.audioPassthrough,
      PASSTHROUGH_MODES,
      DEFAULT_PICTURE_AND_SOUND.audioPassthrough
    ),
    deinterlace: pick(input.deinterlace, DEINTERLACE_MODES, DEFAULT_PICTURE_AND_SOUND.deinterlace),
    replayGain: pick(input.replayGain, REPLAYGAIN_MODES, DEFAULT_PICTURE_AND_SOUND.replayGain),
  };
}

/**
 * mpv's own `fast` profile, spelled out because the values have to be put back
 * too. Drawing 4K this way took a fifth of the work (`smoothPlayback.ts`); on a
 * screen as large as the film only HDR brightness is judged less closely.
 */
export const LIGHT_DRAWING: ReadonlyArray<readonly [string, string]> = [
  ['scale', 'bilinear'],
  ['dscale', 'bilinear'],
  ['dither', 'no'],
  ['correct-downscaling', 'no'],
  ['linear-downscaling', 'no'],
  ['sigmoid-upscaling', 'no'],
  ['hdr-compute-peak', 'no'],
  ['allow-delayed-peak-detect', 'yes'],
];

function spdifList(mode: MpvAudioPassthrough): string {
  if (mode === 'hd') return 'ac3,eac3,dts,dts-hd,truehd';
  if (mode === 'standard') return 'ac3,eac3,dts';
  return '';
}

function colorspaceHint(mode: MpvHdrMode): 'auto' | 'no' | 'yes' {
  if (mode === 'tonemap') return 'no';
  if (mode === 'passthrough') return 'yes';
  return 'auto';
}

export function pictureAndSoundArgs(
  settings: PictureAndSoundSettings,
  platform: NodeJS.Platform,
  videoOutput: string,
  light = settings.drawing === 'light'
): string[] {
  const args = [
    `--hwdec=${settings.hwdec}`,
    `--deinterlace=${settings.deinterlace}`,
    '--embeddedfonts=yes',
    '--gapless-audio=yes', '--audio-fallback-to-null=yes',
    '--audio-normalize-downmix=yes',
    `--audio-channels=${settings.audioChannels}`,
    `--replaygain=${settings.replayGain}`,
    ...(light ? LIGHT_DRAWING.map(([name, value]) => `--${name}=${value}`) : []),
  ];

  // `target-colorspace-hint` and `libplacebo` tone-mapping belong to `gpu-next`.
  if (videoOutput === 'gpu-next') {
    args.push(`--target-colorspace-hint=${colorspaceHint(settings.hdrMode)}`);
    args.push('--tone-mapping=bt.2446a');
  }

  const spdif = spdifList(settings.audioPassthrough);
  if (spdif) {
    args.push(`--audio-spdif=${spdif}`);
    // TrueHD/Atmos and DTS-HD MA/DTS:X bitstreaming on Windows require WASAPI exclusive mode.
    if (settings.audioPassthrough === 'hd' && platform === 'win32') {
      args.push('--audio-exclusive=yes');
    }
  }

  return args;
}

export function pictureAndSoundProperties(
  settings: PictureAndSoundSettings,
  platform: NodeJS.Platform,
  videoOutput: string
): Array<readonly [string, string | boolean]> {
  const props: Array<readonly [string, string | boolean]> = [
    ['hwdec', settings.hwdec],
    ['deinterlace', settings.deinterlace],
    ['audio-channels', settings.audioChannels],
    ['replaygain', settings.replayGain],
    ['audio-spdif', spdifList(settings.audioPassthrough)],
  ];

  if (platform === 'win32') {
    props.push(['audio-exclusive', settings.audioPassthrough === 'hd']);
  }
  if (videoOutput === 'gpu-next') {
    props.push(['target-colorspace-hint', colorspaceHint(settings.hdrMode)]);
  }

  return props;
}
