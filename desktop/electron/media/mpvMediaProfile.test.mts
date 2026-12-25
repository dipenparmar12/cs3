import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { DEFAULT_PICTURE_AND_SOUND } from '../../src/types/mpv.ts';
import {
  normalizePictureAndSound,
  pictureAndSoundArgs,
  pictureAndSoundProperties,
} from './mpvMediaProfile.ts';

test('normalizePictureAndSound falls back cleanly for corrupt or partial stored records', () => {
  assert.deepEqual(normalizePictureAndSound(null), DEFAULT_PICTURE_AND_SOUND);
  assert.deepEqual(
    normalizePictureAndSound({ hdrMode: 'tonemap', hwdec: 'bogus', audioPassthrough: 'hd' }),
    {
      ...DEFAULT_PICTURE_AND_SOUND,
      hdrMode: 'tonemap',
      audioPassthrough: 'hd',
    }
  );
});

test('default profile enables gpu-next HDR auto-hint, bt.2446a tone-map, auto deinterlace, embedded fonts and gapless audio without exclusive audio', () => {
  const args = pictureAndSoundArgs(DEFAULT_PICTURE_AND_SOUND, 'win32', 'gpu-next');
  assert.ok(args.includes('--hwdec=auto-safe'));
  assert.ok(args.includes('--deinterlace=auto'));
  assert.ok(args.includes('--embeddedfonts=yes'));
  assert.ok(args.includes('--gapless-audio=yes'));
  assert.ok(args.includes('--audio-normalize-downmix=yes'));
  assert.ok(args.includes('--target-colorspace-hint=auto'));
  assert.ok(args.includes('--tone-mapping=bt.2446a'));
  assert.equal(args.some((a) => a.startsWith('--audio-spdif=')), false);
  assert.equal(args.includes('--audio-exclusive=yes'), false);
});

test('legacy video outputs skip gpu-next-only colorspace flags so old drivers still boot', () => {
  const args = pictureAndSoundArgs(DEFAULT_PICTURE_AND_SOUND, 'win32', 'direct3d');
  assert.equal(args.some((a) => a.startsWith('--target-colorspace-hint=')), false);
});

test('HD bitstream passthrough enables TrueHD/Atmos + DTS-HD spdif and WASAPI exclusive on Windows only', () => {
  const hdWin = pictureAndSoundArgs(
    { ...DEFAULT_PICTURE_AND_SOUND, audioPassthrough: 'hd' },
    'win32',
    'gpu-next'
  );
  assert.ok(hdWin.includes('--audio-spdif=ac3,eac3,dts,dts-hd,truehd'));
  assert.ok(hdWin.includes('--audio-exclusive=yes'));

  const hdLinux = pictureAndSoundArgs(
    { ...DEFAULT_PICTURE_AND_SOUND, audioPassthrough: 'hd' },
    'linux',
    'gpu-next'
  );
  assert.ok(hdLinux.includes('--audio-spdif=ac3,eac3,dts,dts-hd,truehd'));
  assert.equal(hdLinux.includes('--audio-exclusive=yes'), false);

  const props = Object.fromEntries(
    pictureAndSoundProperties(
      { ...DEFAULT_PICTURE_AND_SOUND, hdrMode: 'tonemap', audioChannels: 'stereo', audioPassthrough: 'standard' },
      'win32',
      'gpu-next'
    )
  );
  assert.equal(props['target-colorspace-hint'], 'no');
  assert.equal(props['audio-channels'], 'stereo');
  assert.equal(props['audio-spdif'], 'ac3,eac3,dts');
  assert.equal(props['audio-exclusive'], false);
});

test('light drawing is added only when asked for, and "best" never has it', () => {
  const light = (drawing: 'auto' | 'light' | 'best', learned?: boolean) =>
    pictureAndSoundArgs({ ...DEFAULT_PICTURE_AND_SOUND, drawing }, 'win32', 'gpu-next', learned).includes('--scale=bilinear');
  assert.equal(light('auto'), false);
  assert.equal(light('auto', true), true);
  assert.equal(light('light'), true);
  assert.equal(light('best'), false);
});

/**
 * mpv exits on an option it cannot parse. The other tests here read the list we
 * wrote, which is how `--video-rotate=auto` passed them (2026-12-24).
 */
const mpvMinor = Number(/mpv v?0\.(\d+)/.exec(String(spawnSync('mpv', ['--version'], { encoding: 'utf8' }).stdout))?.[1] ?? 0);
test('a real mpv takes every option these settings can produce', { skip: mpvMinor < 40 && 'needs mpv 0.40 or later; the app leaves out what an older one refuses' }, () => {
  const every = new Set<string>();
  for (const change of [
    {},
    { drawing: 'light' }, { drawing: 'best' },
    { hdrMode: 'tonemap' }, { hdrMode: 'passthrough' },
    { hwdec: 'auto-copy-safe' }, { hwdec: 'no' },
    { audioChannels: 'stereo' },
    { audioPassthrough: 'standard' }, { audioPassthrough: 'hd' },
    { deinterlace: 'yes' }, { deinterlace: 'no' },
    { replayGain: 'track' }, { replayGain: 'album' },
  ]) {
    const settings = normalizePictureAndSound({ ...DEFAULT_PICTURE_AND_SOUND, ...change });
    for (const arg of pictureAndSoundArgs(settings, 'win32', 'gpu-next')) every.add(arg);
  }
  const run = spawnSync('mpv', ['--no-config', '--idle=no', ...every], { encoding: 'utf8' });
  assert.doesNotMatch(`${run.stdout}${run.stderr}`, /Error parsing|not found|fatal/i);
});
