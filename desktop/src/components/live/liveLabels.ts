import type { LiveKind } from '../../types/live.ts';

const countryNames = new Intl.DisplayNames(undefined, { type: 'region' });

export function countryName(code: string): string {
  if (code === 'INT') return 'International';
  try {
    return countryNames.of(code) ?? code;
  } catch {
    return code;
  }
}

/** The categories always in reach; the rest are behind "More". */
export const LEADING_CATEGORIES: Record<LiveKind, readonly string[]> = {
  tv: ['news', 'sports', 'movies', 'series', 'kids', 'music'],
  radio: ['pop', 'rock', 'news', 'jazz', 'classical', 'talk'],
};

const LABELS: Record<string, string> = { sports: 'Sport', movies: 'Films', xxx: '18+' };

export const categoryLabel = (id: string): string =>
  LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

/** The language, unless the name already says it. */
export const languageBeside = (name: string, language: string): string =>
  name.toLowerCase().includes(language.toLowerCase()) ? '' : language;
