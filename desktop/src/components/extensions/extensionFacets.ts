/**
 * The extensions screen's filters, defined once.
 *
 * Extensions and Excluded filter by the same things — language,
 * content type, category, repository, status — and they used to spell them
 * three ways: one tab's chips said "English" and "TV Series" while the Installed
 * tables offered the raw `en` and `TvSeries`, and a column that held several
 * values ("Anime, Movies") could only be filtered with a free-text box, which
 * read as a second search field. Every tab now takes its labels, its choices
 * and its columns from here, and draws them with the one `FacetMenu`, so the
 * same filter reads and behaves the same wherever it appears.
 *
 * Pure: tested under Node in `extensionFacets.test.mts`.
 */
import type { ModelColumn } from '../../utils/tableModel.ts';
import { canonicalLanguageCode, extractLanguageCodes } from './bulkSelection.ts';

/**
 * Display names for upstream's `TvType` values.
 *
 * Only a relabelling — an unlisted type still appears, spelled as the provider
 * declared it, because a tag the user can see in a row must be selectable.
 */
const TAG_LABELS: Record<string, string> = {
  MOVIE: 'Movies',
  TVSERIES: 'TV Series',
  ANIME: 'Anime',
  ANIMEMOVIE: 'Anime Films',
  ONA: 'ONA',
  OVA: 'OVA',
  CARTOON: 'Cartoons',
  DOCUMENTARY: 'Documentary',
  ASIANDRAMA: 'Asian Drama',
  LIVE: 'Live TV',
  TORRENT: 'Torrent',
  OTHERS: 'Other',
  NSFW: '18+ Adult',
  AUDIOBOOK: 'Audiobooks',
  AUDIO: 'Audio',
  PODCAST: 'Podcasts',
  MUSIC: 'Music',
  CUSTOMMEDIA: 'Custom Media',
};

export function tagLabel(tag: string): string {
  return TAG_LABELS[tag.toUpperCase()] ?? tag;
}

export function isAdultTag(tag: string): boolean {
  return tag.toUpperCase() === 'NSFW';
}

/** Language codes seen in the corpus, mapped to something readable. */
const LANGUAGE_LABELS: Record<string, string> = {
  en: 'English',
  de: 'German',
  fr: 'French',
  es: 'Spanish',
  it: 'Italian',
  pt: 'Portuguese',
  nl: 'Dutch',
  ar: 'Arabic',
  hi: 'Hindi',
  ta: 'Tamil',
  te: 'Telugu',
  tr: 'Turkish',
  ru: 'Russian',
  pl: 'Polish',
  sv: 'Swedish',
  no: 'Norwegian',
  da: 'Danish',
  fi: 'Finnish',
  id: 'Indonesian',
  vi: 'Vietnamese',
  th: 'Thai',
  ko: 'Korean',
  ja: 'Japanese',
  zh: 'Chinese',
  uk: 'Ukrainian',
  fa: 'Persian',
  he: 'Hebrew',
  ro: 'Romanian',
  cs: 'Czech',
  el: 'Greek',
  bn: 'Bengali',
  ml: 'Malayalam',
  mr: 'Marathi',
  kn: 'Kannada',
  universal: 'Universal',
  multi: 'Multilingual',
};

export function languageLabel(code: string): string {
  if (!code) return 'Unknown';
  const canonical = canonicalLanguageCode(code);
  return LANGUAGE_LABELS[canonical] ?? canonical.toUpperCase();
}

/**
 * The code behind a display label, for drawing its flag: table filters hold
 * labels ("Hindi"), indexes hold codes ("hi"), and a flag needs the code.
 * Unknown labels come back as written, lower-cased, which is already the code
 * for anything `languageLabel` could only spell as its code ("GU" → "gu").
 */
export function languageCodeForLabel(label: string): string {
  const wanted = label.trim().toLowerCase();
  for (const [code, name] of Object.entries(LANGUAGE_LABELS)) {
    if (name.toLowerCase() === wanted) return code;
  }
  return canonicalLanguageCode(wanted);
}

const unique = (values: string[]) => [...new Set(values)];

/** The languages a declared value names, as their display labels ("Turkish (TR) / Multilingual" → Turkish, Multilingual). */
export function languageChoices(raw: string | null | undefined): string[] {
  return unique(extractLanguageCodes(raw).map(languageLabel));
}

/** The content types a provider declares, as their display labels. */
export function contentChoices(tvTypes: readonly string[] | null | undefined, adultAllowed = true): string[] {
  return unique(
    (tvTypes ?? [])
      .map((tag) => String(tag))
      .filter((tag) => tag !== '' && (adultAllowed || !isAdultTag(tag)))
      .map(tagLabel)
  );
}

/** A filterable column: enough for `DataTable`, which adds rendering. */
export interface FacetColumn<T> extends ModelColumn<T> {
  label: string;
  defaultVisible?: boolean;
}

/**
 * The columns every extensions table shares. Each is a `select` filter that
 * matches each value of a multi-valued cell on its own, so a row that speaks
 * English and Hindi is found by either, and the cell still reads as one line.
 */
export function languageColumn<T>(
  read: (row: T) => string | null | undefined,
  options: { defaultVisible?: boolean } = {}
): FacetColumn<T> {
  return {
    id: 'language',
    label: 'Language',
    filter: 'select',
    values: (row) => languageChoices(read(row)),
    value: (row) => languageChoices(read(row)).join(', '),
    ...options,
  };
}

export function contentColumn<T>(
  read: (row: T) => readonly string[] | null | undefined,
  options: { defaultVisible?: boolean; adultAllowed?: boolean } = {}
): FacetColumn<T> {
  const { adultAllowed = true, ...rest } = options;
  return {
    id: 'content',
    label: 'Content',
    filter: 'select',
    values: (row) => contentChoices(read(row), adultAllowed),
    value: (row) => contentChoices(read(row), adultAllowed).join(', '),
    ...rest,
  };
}

export function categoryColumn<T>(
  read: (row: T) => string | null | undefined,
  options: { defaultVisible?: boolean } = {}
): FacetColumn<T> {
  return {
    id: 'category',
    label: 'Category',
    filter: 'select',
    value: (row) => read(row) ?? '',
    ...options,
  };
}

export function repositoryColumn<T>(
  read: (row: T) => string | null | undefined,
  options: { defaultVisible?: boolean } = {}
): FacetColumn<T> {
  return {
    id: 'repo',
    label: 'Repository',
    filter: 'select',
    value: (row) => read(row) ?? '',
    ...options,
  };
}
