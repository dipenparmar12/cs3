import { useMemo, useState, useEffect } from 'react';
import type { SitePlugin, ProviderTreeRepository } from '../../types/plugin';
import type { OfficialRepository } from '../../../electron/officialRepositories';
import { canonicalLanguageCode, extractLanguageCodes } from './bulkSelection';

/**
 * Filtering for the extensions screen.
 *
 * ## Tags are multi-select, and they are derived
 *
 * The screen this replaces filtered content type through a single `<select>`
 * with three hardcoded options — Movies, TV Series, Anime — and no way to pick
 * two. Both halves of that were wrong.
 *
 * *Single-select* does not match the question people have. "Anime or series"
 * and "everything except adult" are the ordinary asks, and neither is
 * expressible by choosing one value.
 *
 * *Hardcoded* is worse, because it silently dropped the rest. Providers declare
 * their own `TvType`s and upstream ships far more than three — `NSFW`, `Live`,
 * `Documentary`, `AsianDrama`, `Cartoon`, `Torrent`, `AnimeMovie` and others. A
 * fixed list of three meant a filter that quietly excluded whole categories the
 * user could see in front of them but not select. Tags are therefore collected
 * from what is actually installed, with live counts, so the filter can never
 * offer a tag with nothing behind it or hide one that exists.
 */

export type StatusFilter =
  | 'all'
  | 'installed'
  | 'available'
  | 'enabled'
  | 'disabled'
  | 'problems';

export interface FilterState {
  query: string;
  tags: Set<string>;
  languages: Set<string>;
  categories: Set<string>;
  status: StatusFilter;
}

/** A selectable tag with the number of things currently carrying it. */
export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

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

function bump(counts: Map<string, number>, key: string | undefined | null): void {
  if (!key) return;
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function toOptions(
  counts: Map<string, number>,
  label: (value: string) => string
): FacetOption[] {
  return [...counts.entries()]
    .map(([value, count]) => ({ value, label: label(value), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function useExtensionFilters(
  tree: ProviderTreeRepository[],
  plugins: SitePlugin[],
  officialRepos: OfficialRepository[],
  installedPluginNames: Set<string>,
  adultAllowed = true
) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [tags, setTags] = useState<Set<string>>(new Set());
  const [languages, setLanguages] = useState<Set<string>>(new Set());
  const [categories, setCategories] = useState<Set<string>>(new Set());
  const [status, setStatus] = useState<StatusFilter>('all');

  // Drop the 18+ tag chip if adult content is turned off while it is selected.
  useEffect(() => {
    if (adultAllowed) return;
    setTags((current) => {
      if (![...current].some(isAdultTag)) return current;
      const next = new Set(current);
      for (const value of current) {
        if (isAdultTag(value)) next.delete(value);
      }
      return next;
    });
  }, [adultAllowed]);

  // Typing must not re-filter hundreds of rows on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query.trim().toLowerCase()), 150);
    return () => clearTimeout(timer);
  }, [query]);

  /**
   * Facets counted across everything the user can currently see — installed
   * extensions and catalogue entries alike — so a tag's count means "this many
   * things carry it", which is the number that makes the chip worth clicking.
   */
  const facets = useMemo(() => {
    const tagCounts = new Map<string, number>();
    const languageCounts = new Map<string, number>();
    const categoryCounts = new Map<string, number>();

    for (const repo of tree) {
      if (repo.category) bump(categoryCounts, repo.category);
      for (const code of extractLanguageCodes(repo.language)) bump(languageCounts, code);
      for (const extension of repo.extensions) {
        for (const tag of extension.tvTypes ?? []) {
          const upper = tag.toUpperCase();
          if (!adultAllowed && isAdultTag(upper)) continue;
          bump(tagCounts, upper);
        }
        for (const code of extractLanguageCodes(extension.language)) bump(languageCounts, code);
      }
    }
    for (const plugin of plugins) {
      if (installedPluginNames.has(plugin.internalName)) continue;
      for (const tag of plugin.tvTypes ?? []) {
        const upper = String(tag).toUpperCase();
        if (!adultAllowed && isAdultTag(upper)) continue;
        bump(tagCounts, upper);
      }
      for (const code of extractLanguageCodes(plugin.language)) bump(languageCounts, code);
    }
    for (const repo of officialRepos) {
      if (repo.category) bump(categoryCounts, repo.category);
      for (const code of extractLanguageCodes(repo.language)) bump(languageCounts, code);
    }

    return {
      tags: toOptions(tagCounts, tagLabel),
      languages: toOptions(languageCounts, languageLabel),
      categories: toOptions(categoryCounts, (value) => value),
    };
  }, [tree, plugins, officialRepos, installedPluginNames, adultAllowed]);

  const activeCount =
    tags.size +
    languages.size +
    categories.size +
    (status !== 'all' ? 1 : 0) +
    (query ? 1 : 0);

  const reset = () => {
    setQuery('');
    setDebouncedQuery('');
    setTags(new Set());
    setLanguages(new Set());
    setCategories(new Set());
    setStatus('all');
  };

  const toggleIn = (
    current: Set<string>,
    apply: (next: Set<string>) => void,
    value: string
  ) => {
    const next = new Set(current);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    apply(next);
  };

  /**
   * Memoised, and it has to be.
   *
   * The views memoise their filtering on this object, and a fresh literal every
   * render would invalidate that memo every render — re-filtering hundreds of
   * tree nodes on each keystroke, which is precisely the cost the debounce above
   * was added to avoid.
   */
  const state: FilterState = useMemo(
    () => ({ query: debouncedQuery, tags, languages, categories, status }),
    [debouncedQuery, tags, languages, categories, status]
  );

  return {
    // raw inputs
    query,
    setQuery,
    status,
    setStatus,
    tags,
    toggleTag: (value: string) => toggleIn(tags, setTags, value),
    languages,
    toggleLanguage: (value: string) => toggleIn(languages, setLanguages, value),
    categories,
    setCategories,
    toggleCategory: (value: string) => toggleIn(categories, setCategories, value),
    facets,
    activeCount,
    reset,
    state,
  };
}

// --- matchers ---------------------------------------------------------------

// Pure, so they live beside the tree filter and the bulk-selection rules that
// use them (`bulkSelection.ts`, tested under Node); re-exported for the views.
export { matchesTags, matchesLanguages, matchesQuery } from './bulkSelection';
