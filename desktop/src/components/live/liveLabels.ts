const countryNames = new Intl.DisplayNames(undefined, { type: 'region' });

export function countryName(code: string): string {
  if (code === 'INT') return 'International';
  try {
    return countryNames.of(code) ?? code;
  } catch {
    return code;
  }
}

const LABELS: Record<string, string> = { sports: 'Sport', movies: 'Films', xxx: '18+' };

export const categoryLabel = (id: string): string =>
  LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);

/** The language, unless the name already says it. */
export const languageBeside = (name: string, language: string): string =>
  name.toLowerCase().includes(language.toLowerCase()) ? '' : language;
