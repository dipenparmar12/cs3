import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runTool } from '../media/runTool.ts';
import { bitmapCompanionsOf, companionLabel, companionsOf } from './companion.ts';
import { decodeSubtitle, toWebVtt } from './convert.ts';

/** FFmpeg's names for the text formats our own converter does not read. */
const FFMPEG_FORMAT: Record<string, string> = {
  smi: 'sami', sami: 'sami', sub: 'microdvd', mpl: 'mpl2', lrc: 'lrc',
};

/** More than a text subtitle ever is; a `.sub` of a DVD is pictures and far larger. */
const MAX_BYTES = 5 * 1024 * 1024;
/** Blu-ray PGS `.sup` files are bitmap streams (typically 5–45 MB). */
const MAX_BITMAP_BYTES = 64 * 1024 * 1024;

export interface CompanionSubtitle {
  name: string;
  /** Present for text subtitles converted to WebVTT. */
  vtt?: string;
  /** Present for bitmap sidecars (`.idx`+`.sub` VobSub or `.sup` PGS) rendered by mpv. */
  filePath?: string;
  bitmap?: boolean;
}

/** The subtitles beside a file: text as WebVTT, plus bitmap sidecars for mpv. */
export async function readCompanions(
  mediaPath: string,
  ffmpeg: string | null
): Promise<CompanionSubtitle[]> {
  const dir = path.dirname(mediaPath);
  const baseName = path.basename(mediaPath);
  const names = await fs.promises.readdir(dir).catch(() => []);

  const textRead = await Promise.all(companionsOf(baseName, names).map(async (file): Promise<CompanionSubtitle | null> => {
    try {
      const full = path.join(dir, file);
      if ((await fs.promises.stat(full)).size > MAX_BYTES) return null;
      const text = decodeSubtitle(await fs.promises.readFile(full));
      const format = FFMPEG_FORMAT[path.extname(file).slice(1).toLowerCase()];
      const vtt = format ? await convert(text, format, ffmpeg) : toWebVtt(text);
      return vtt?.includes('-->') ? { name: companionLabel(baseName, file), vtt } : null;
    } catch {
      return null;
    }
  }));

  const bitmapRead = await Promise.all(bitmapCompanionsOf(baseName, names).map(async (file): Promise<CompanionSubtitle | null> => {
    try {
      const full = path.join(dir, file);
      const stat = await fs.promises.stat(full);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BITMAP_BYTES) return null;
      return { name: companionLabel(baseName, file), filePath: full, bitmap: true };
    } catch {
      return null;
    }
  }));

  return [...textRead, ...bitmapRead].filter((entry): entry is CompanionSubtitle => entry !== null);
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
