import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTool } from '../media/runTool.ts';
import { companionLabel, companionsOf } from './companion.ts';
import { decodeSubtitle, toWebVtt } from './convert.ts';

/** FFmpeg's names for the text formats our own converter does not read. */
const FFMPEG_FORMAT: Record<string, string> = {
  smi: 'sami', sami: 'sami', sub: 'microdvd', mpl: 'mpl2', lrc: 'lrc',
};

/** More than a subtitle ever is; a `.sub` of a DVD is pictures and far larger. */
const MAX_BYTES = 5 * 1024 * 1024;

/** The subtitles beside a file, as WebVTT. One that cannot be read is left out. */
export async function readCompanions(
  mediaPath: string,
  ffmpeg: string | null
): Promise<Array<{ name: string; vtt: string }>> {
  const dir = path.dirname(mediaPath);
  const names = await fs.promises.readdir(dir).catch(() => []);
  const read = await Promise.all(companionsOf(path.basename(mediaPath), names).map(async (file) => {
    try {
      const full = path.join(dir, file);
      if ((await fs.promises.stat(full)).size > MAX_BYTES) return null;
      const text = decodeSubtitle(await fs.promises.readFile(full));
      const format = FFMPEG_FORMAT[path.extname(file).slice(1).toLowerCase()];
      const vtt = format ? await convert(text, format, ffmpeg) : toWebVtt(text);
      return vtt?.includes('-->') ? { name: companionLabel(path.basename(mediaPath), file), vtt } : null;
    } catch {
      return null;
    }
  }));
  return read.filter((entry) => entry !== null);
}

/** Through a file rather than the original: FFmpeg wants UTF-8, already decided here. */
async function convert(text: string, format: string, ffmpeg: string | null): Promise<string | null> {
  if (!ffmpeg) return null;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'cs3-subtitle-'));
  try {
    const input = path.join(dir, 'subtitle');
    await fs.promises.writeFile(input, text, 'utf8');
    const result = await runTool(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', format, '-i', input, '-f', 'webvtt', '-'], 10_000);
    return result.ok ? result.stdout : null;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}
