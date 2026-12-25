/**
 * How sharp a source is, and how the app knows.
 *
 * One place answers it, for every list, menu, filter and search rule: two
 * readings of one link are how the player said 400p over a 1080p film
 * (2026-12-25). `docs/roadmap/2026-12-25-source-quality-and-panel.md`.
 */
import type { StoredSource } from '../types/library.ts';
import type { QualityBasis, TorrentResult } from '../types/torrent.ts';

/** The steps a quality is named by. `400` is not one of them, see {@link declaredResolution}. */
const STEPS = [4320, 2160, 1440, 1080, 720, 576, 540, 480, 360, 240, 144];

/**
 * The extension library's own code for "I do not know": `Qualities.Unknown` is
 * the number 400, which sorts between 360p and 480p. Read as a picture height
 * it put "400p" on every link whose provider did not say.
 */
export const LIBRARY_UNKNOWN = 400;

/** The step a picture belongs to. A wide film is cropped in height only: 1920×800 is 1080p. */
export function pictureResolution(width: number | undefined, height: number | undefined): number {
  const w = Number(width) || 0;
  const h = Number(height) || 0;
  if (h <= 0 && w <= 0) return 0;
  // Upright video is named by its short side.
  const lines = w > 0 && h > w ? w : Math.max(h, Math.round((w * 9) / 16));
  if (lines < 100) return 0;
  return STEPS.reduce((best, step) =>
    Math.abs(Math.log(step / lines)) < Math.abs(Math.log(best / lines)) ? step : best);
}

/**
 * A provider's quality number as a step, or 0 when it says nothing.
 *
 * Mostly one of the steps. Playlist readers pass a picture height (800, 534),
 * some providers add one to sort a mirror first (1081), a few pass a width.
 * A true 960×400 picture is lost to the code above; it is read when it plays.
 */
export function declaredResolution(value: number | string | undefined | null): number {
  const n = Math.round(Number(value) || 0);
  if (n === LIBRARY_UNKNOWN || n < 100 || n > 8000) return 0;
  if (STEPS.includes(n)) return n;
  if (n === 1280 || n === 1920 || n === 2560 || n === 3840 || n === 7680) return pictureResolution(n, 0);
  if (n > 3000) return 4320;
  if (n >= 1600) return 2160;
  if (n > 1100) return 1440;
  if (n > 728) return 1080;
  // 1280×534 and 1280×544 are cinema-wide 720p; 960×540 is a step of its own.
  if (n >= 520) return n > 536 && n < 544 ? 540 : 720;
  if (n > 362) return 480;
  if (n > 242) return 360;
  return n > 146 ? 240 : 144;
}

const LINES = '4320|2160|1440|1080|720|576|540|480|360|240|144';
/** `1080p`, `720i`, `Hindi1080p`, `1080p60`. */
const WITH_LETTER = new RegExp(`(?<!\\p{N})(${LINES})\\s?[pi](?!\\p{L})`, 'giu');
/** The same in an address, where the letters before it may be half of an id. */
const WITH_LETTER_APART = new RegExp(`(?<![\\p{L}\\p{N}])(${LINES})[pi](?![\\p{L}\\p{N}])`, 'giu');
const DIMENSIONS = /(?<![\p{L}\p{N}])(\d{3,4})\s?[x×]\s?(\d{3,4})(?![\p{L}\p{N}])/giu;
/** `[1080]`, `(720)`. */
const IN_BRACKETS = /[[(]\s*(2160|1440|1080|720|480|360)\s*[\])]/g;
/** Neither is a year. A bare 720 or 480 counts only before a word of a release name. */
const BARE = /(?<![\p{L}\p{N}.,])(2160|1080)(?![\p{L}\p{N}]|[.,]\d|\s*(?:[kmgt]i?b|[km]?bps|min|hz)\b)/giu;
const BARE_IN_RELEASE = /(?<![\p{L}\p{N}])(1440|720|480|360)(?=[\s._-]+(?:web(?:-?dl|-?rip)?|blu-?ray|brrip|bdrip|hdrip|hdtv|dvd(?:rip)?|[xh][\s.]?26[45]|hevc|avc|av1|10bit)\b)/giu;
/** Names of a quality. Not `HD` or `SD`: "HD Rip", "Full HD Audio", "SD server". Not a 4K scan. */
const NAMED: Array<[RegExp, number]> = [
  [/(?<![\p{L}\p{N}])(?:4k|uhd)(?![\p{L}\p{N}])(?!\s*(?:digital\s*)?(?:remaster|restor|scan|hd\s?hub))/iu, 2160],
  [/(?<![\p{L}\p{N}])qhd(?![\p{L}\p{N}])/iu, 1440],
  [/(?<![\p{L}\p{N}])(?:fhd|full[ ._-]?hd)(?![\p{L}\p{N}])/iu, 1080],
];

/**
 * Every quality a piece of text states.
 *
 * Numbers beat names: "1080p UHD BluRay" is a 1080p film made from a 4K disc.
 */
export function statedResolutions(text: string, { address = false } = {}): Set<number> {
  const found = new Set<number>();
  for (const match of text.matchAll(address ? WITH_LETTER_APART : WITH_LETTER)) found.add(Number(match[1]));
  for (const match of text.matchAll(DIMENSIONS)) {
    const [width, height] = [Number(match[1]), Number(match[2])];
    if (width >= 256 && width / height >= 1.2 && width / height <= 3) found.add(pictureResolution(width, height));
  }
  if (!address) {
    for (const pattern of [IN_BRACKETS, BARE, BARE_IN_RELEASE]) {
      for (const match of text.matchAll(pattern)) found.add(Number(match[1]));
    }
  }
  if (!found.size) for (const [pattern, value] of NAMED) if (pattern.test(text)) found.add(value);
  return found;
}

const only = (values: ReadonlySet<number>) => (values.size === 1 ? [...values][0] : 0);

/** The one quality a text states; 0 for none, and for two ("720p & 1080p pack"). */
export const statedResolution = (text: string): number => only(statedResolutions(text));

/** Parameters that carry the name a download is saved under. */
const NAME_PARAMS = ['filename', 'file', 'name', 'title', 'fn'];
const QUALITY_PARAMS = ['quality', 'res', 'resolution', 'height', 'q'];
/** A playlist keeps its step in the path: `/hls/<id>/720/index.m3u8`. */
const PATH_STEP = /\/(2160|1440|1080|720|480|360)\//;

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** The file's own name, where an address carries one. */
export function fileNameIn(url: string | undefined): string {
  if (!url || !/^https?:/i.test(url)) return '';
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    return '';
  }
  const disposition = address.searchParams.get('response-content-disposition') ?? address.searchParams.get('rscd') ?? '';
  const saved = /filename\*?=(?:UTF-8'')?"?([^";]+)/i.exec(disposition)?.[1];
  if (saved) return decoded(saved);
  const last = decoded(address.pathname.split('/').pop() ?? '');
  if (/\.(?:mkv|mp4|m4v|webm|avi|mov|ts|m2ts)$/i.test(last)) return last;
  for (const key of NAME_PARAMS) {
    const value = address.searchParams.get(key);
    if (value && /\.(?:mkv|mp4|m4v|webm|avi|mov|ts|m2ts)$/i.test(value)) return value;
  }
  return '';
}

function addressResolution(url: string | undefined): number {
  if (!url || !/^https?:/i.test(url)) return 0;
  try {
    const address = new URL(url);
    for (const key of QUALITY_PARAMS) {
      const n = Number(/^(\d{3,4})p?$/i.exec(address.searchParams.get(key) ?? '')?.[1]);
      if (STEPS.includes(n)) return n;
    }
    const path = decoded(address.pathname);
    const stated = statedResolutions(path, { address: true });
    return stated.size ? only(stated) : Number(PATH_STEP.exec(path)?.[1]) || 0;
  } catch {
    return 0;
  }
}

export interface QualityEvidence {
  /** The name the provider gave the link. */
  name?: string;
  /** The file's name, when it came beside the link. Otherwise the address is read for one. */
  fileName?: string;
  url?: string;
  /** `ExtractorLink.quality` as it arrived. */
  declared?: number | string;
  /**
   * The provider's number describes this link better than the name does: a
   * playlist, whose number was read from the playlist itself, or links that
   * share one name and differ in the number.
   */
  numberFirst?: boolean;
}

export interface Quality {
  /** 0 when nothing says. */
  resolution: number;
  basis?: QualityBasis;
  /** What other evidence says instead. */
  disputed?: { resolution: number; basis: QualityBasis };
}

/**
 * The quality of a link before it is played, from everything that came with it.
 *
 * In order of trust: the link's own name, the file's name, the provider's
 * number, the rest of the address. The number comes third because extensions
 * often fill it with a constant (`?: Qualities.P2160.value`) or the code for
 * unknown, while the name is the release's own. A text that states two
 * qualities settles nothing, except when the number is one of the two.
 */
export function judgeQuality({ name = '', fileName, url, declared, numberFirst }: QualityEvidence): Quality {
  const number = declaredResolution(declared);
  const file = fileName ?? fileNameIn(url);
  const inName = statedResolutions(name);
  const inFile = statedResolutions(file);
  const settle = (values: ReadonlySet<number>, ...others: number[]) =>
    only(values) || others.find((other) => other > 0 && values.has(other)) || 0;

  const said: Array<{ resolution: number; basis: QualityBasis }> = [
    { resolution: settle(inName, number, only(inFile)), basis: 'name' },
    { resolution: settle(inFile, number), basis: 'file' },
    { resolution: number, basis: 'provider' },
  ];
  if (numberFirst) said.unshift(said.pop()!);
  const known = said.filter((one) => one.resolution > 0);
  if (!known.length) {
    // Two qualities in the name and no way to tell: the address is no better.
    const resolution = inName.size > 1 ? 0 : addressResolution(url);
    return resolution ? { resolution, basis: 'address' } : { resolution: 0 };
  }
  const [{ resolution, basis }, ...rest] = known;
  const other = rest.find((one) => one.resolution !== resolution);
  return other ? { resolution, basis, disputed: other } : { resolution, basis };
}

/** Links with one name and several numbers: the number is what tells them apart. */
export function sharedNames(links: ReadonlyArray<{ name?: string; quality?: number }>): Set<string> {
  const numbers = new Map<string, Set<number>>();
  for (const link of links) {
    const number = declaredResolution(link.quality);
    if (!number) continue;
    const name = link.name ?? '';
    numbers.set(name, (numbers.get(name) ?? new Set()).add(number));
  }
  return new Set([...numbers].filter(([, set]) => set.size > 1).map(([name]) => name));
}

/** The fields a source row carries about its quality. */
export function qualityFields(quality: Quality): Pick<TorrentResult, 'qualityBasis' | 'qualityDisputed'> {
  return { qualityBasis: quality.basis ?? 'none', qualityDisputed: quality.disputed };
}

type Rated = Pick<TorrentResult, 'title' | 'directUrl' | 'measured' | 'qualityBasis' | 'qualityDisputed'> & {
  parsed?: { resolution?: number };
};

/** The quality to show, filter and choose by: the picture's own once it has played. */
export function resolutionOf(source: Rated): number {
  if (source.measured?.height) return pictureResolution(source.measured.width, source.measured.height);
  const known = source.parsed?.resolution ?? 0;
  if (source.qualityBasis) return known;
  return declaredResolution(known) || judgeQuality({ name: source.title, url: source.directUrl }).resolution;
}

/** 2160 -> '4K', 1080 -> '1080p'. */
export function formatResolutionLabel(resolution: number): string {
  if (resolution >= 4320) return '8K';
  return resolution >= 2160 ? '4K' : `${resolution}p`;
}

const SAYS: Record<QualityBasis, string> = {
  name: 'the link’s name',
  file: 'the file’s name',
  provider: 'the provider',
  address: 'the link’s address',
  none: 'nothing',
};

/** What a row shows, and the sentence behind it. */
export function describeQuality(source: Rated): { label: string; sure: boolean; detail: string } {
  const resolution = resolutionOf(source);
  if (source.measured?.height && resolution) {
    return {
      label: formatResolutionLabel(resolution), sure: true,
      detail: `${source.measured.width}×${source.measured.height}, measured when it played`,
    };
  }
  if (!resolution) return { label: '', sure: false, detail: 'This source does not say its quality. It shows here once it has played.' };
  const label = formatResolutionLabel(resolution);
  const basis = source.qualityBasis && source.qualityBasis !== 'none' ? source.qualityBasis : 'name';
  const other = source.qualityDisputed;
  return other
    ? {
        label, sure: false,
        detail: `Not certain: ${SAYS[basis]} says ${label}, ${SAYS[other.basis]} says ${formatResolutionLabel(other.resolution)}. Playing it settles this.`,
      }
    : { label, sure: true, detail: `${label}, from ${SAYS[basis]}` };
}

/**
 * A stored row from before 2026-12-25, when the provider's number was taken as
 * it came. The same row when it was judged already.
 */
export function rejudged(source: TorrentResult): TorrentResult {
  if (source.qualityBasis || !source.directUrl || !source.parsed) return source;
  const before = source.parsed.resolution;
  const quality = judgeQuality({
    name: source.title, url: source.directUrl, declared: before, numberFirst: source.isM3u8 || source.isDash,
  });
  return {
    ...source,
    parsed: { ...source.parsed, resolution: quality.resolution as TorrentResult['parsed']['resolution'] },
    ...qualityFields(quality),
    score: (source.score ?? 0) + linkWeight(quality.resolution) - linkWeight(before),
  };
}

/** The same for a source the library kept. */
export function rejudgedStored<T extends Pick<StoredSource, 'title' | 'directUrl' | 'isM3u8' | 'resolution' | 'quality' | 'qualityBasis' | 'parsed'>>(source: T): T {
  if (source.qualityBasis || !source.directUrl) return source;
  const { resolution, basis } = judgeQuality({
    name: source.title, url: source.directUrl, declared: source.resolution ?? source.parsed?.resolution, numberFirst: source.isM3u8,
  });
  return {
    ...source,
    resolution: resolution || undefined,
    quality: resolution ? formatResolutionLabel(resolution) : undefined,
    qualityBasis: basis ?? 'none',
    ...(source.parsed ? { parsed: { ...source.parsed, resolution } } : {}),
  };
}

/** A resolution kept on its own (history, downloads): the code for unknown is not one. */
export const keptResolution = (resolution: number | undefined, name = ''): number | undefined =>
  Number(resolution) === LIBRARY_UNKNOWN ? statedResolution(name) || undefined : resolution;

/** Where a link sorts by quality. One that does not say goes where Android puts it, above 360p. */
export const linkWeight = (resolution: number): number => resolution || LIBRARY_UNKNOWN;
