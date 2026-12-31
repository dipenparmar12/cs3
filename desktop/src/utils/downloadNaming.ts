import type { DownloadTask } from '../types/download';
import { tidyReleaseName } from './releaseName.ts';

/**
 * What a download is called on disk (issue #110).
 *
 *   Interstellar (2014)/Interstellar (2014) - 1080p BluRay - Provider A.mkv
 *   Breaking Bad/Breaking Bad - S01E02 - Cat's in the Bag - 720p - Provider B.mp4
 *
 * One folder per film or series, and everything that tells two copies apart in
 * the file's name. It used to be in folders (`Shows/<title - episode>/<quality
 * provider>/`), so a season of ten was ten folders with one file each.
 *
 * Only what is known is named. A missing resolution is left out, never guessed.
 */

export interface DownloadName {
  /** The film's or series' folder. */
  folder: string;
  /** The folder for a series that shares its name with another one. */
  folderWithYear: string;
  /** The file, without its extension. */
  stem: string;
}

/** Room for ` (2)`, `.info.json` and a normal download folder inside Windows' 260. */
const LONGEST_STEM = 140;
const DEVICE_NAME = /^(?:con|prn|aux|nul|com\d|lpt\d)(?=\.|$)/i;

/** A part of a path that Windows, macOS and Linux all take. */
export function safeName(value: string, longest = 80): string {
  const cleaned = [...value]
    .filter((ch) => ch >= ' ' && ch !== '\u007f')
    .join('')
    .replace(/\s*:\s+/g, ' - ')
    .replace(/[/\\|:]+/g, '-')
    .replace(/"/g, "'")
    .replace(/[<>?*]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  // By character, so that a cut never leaves half of one.
  const cut = [...cleaned].slice(0, longest).join('').replace(/[. ]+$/, '');
  return cut.replace(DEVICE_NAME, '$&_');
}

const plain = (value: string) => value.toLowerCase().replace(/[()[\]{}]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The title and year without what a provider put in its row's name ("Dune 2021
 * 1080p Hindi Dubbed"). A year that is part of the title stays: "Wonder Woman
 * 1984" is only cut when the film is known to be from 1984.
 */
function titleAndYear(raw: string, known?: number): { title: string; year?: number } {
  const tidy = tidyReleaseName(raw);
  if (!tidy.changed) return { title: raw, year: known };
  const onlyAYear = tidy.year !== undefined && plain(raw) === plain(`${tidy.title} ${tidy.year}`);
  if (onlyAYear && tidy.year !== known && !/[([{]\s*\d{4}\s*[)\]}]/.test(raw)) return { title: raw, year: known };
  return { title: tidy.title || raw, year: known ?? tidy.year };
}

const two = (n: number) => String(n).padStart(2, '0');

function qualityOf(task: Partial<DownloadTask>): string {
  const source = task.quality && task.quality !== 'Unknown' ? task.quality : '';
  const lines = task.resolution ? `${task.resolution}p` : '';
  return source.includes(lines) ? source : [lines, source].filter(Boolean).join(' ');
}

function languagesOf(task: Partial<DownloadTask>): string {
  const languages = [...new Set((task.languages ?? []).filter(Boolean))];
  return languages.length > 2 ? 'Multi' : languages.join('+');
}

export function downloadName(task: Partial<DownloadTask>): DownloadName {
  const isEpisode = task.episodeNumber !== undefined || task.seasonNumber !== undefined;
  // `title` is "Series - Episode title" for an episode, which made a folder each.
  const raw = (isEpisode && task.parentTitle) || task.title || '';
  const named = titleAndYear(raw, task.year);
  const title = safeName(named.title) || 'Download';
  const folderWithYear = named.year ? `${title} (${named.year})` : title;

  const episode = [
    task.seasonNumber !== undefined ? `S${two(task.seasonNumber)}` : '',
    task.episodeNumber !== undefined ? `E${two(task.episodeNumber)}` : '',
  ].join('');
  const episodeTitle = safeName(task.episodeTitle ?? '', 60);
  const saysMore =
    episodeTitle && !/^(?:episode|ep|e|s\d+\s*e)?\s*\.?\d+$/i.test(episodeTitle) && plain(episodeTitle) !== plain(title);

  const provider = safeName(task.providerName ?? '', 40);
  const stem = (parts: Array<string | false>) => parts.filter(Boolean).join(' - ');
  const base = [isEpisode ? title : folderWithYear, isEpisode && episode];
  const facts = [safeName(qualityOf(task), 30), safeName(languagesOf(task), 30), provider];
  const full = stem([...base, isEpisode && saysMore && episodeTitle, ...facts]);

  return {
    folder: isEpisode ? title : folderWithYear,
    folderWithYear,
    stem: full.length <= LONGEST_STEM ? full : stem([...base, ...facts]),
  };
}
