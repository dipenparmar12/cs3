import type { RegionalPreviewExtension } from '../../../electron/cs3/bootstrap';

/**
 * Onboarding's extension review, as data: what is ticked, how it groups, and
 * what to send back. Pure, so the rules are tested (`regionReviewModel.test.mts`).
 *
 * The plan the main process proposes is the default; the viewer's ticks are
 * kept as overrides by extension name, so changing a region re-plans without
 * losing what they already chose for the extensions both plans share.
 */

export type ReviewOverrides = ReadonlyMap<string, boolean>;

export interface ReviewGroup {
  /** ISO 639-1 code, `*` for multilingual and undeclared, `off` for video platforms. */
  key: string;
  label: string;
  items: RegionalPreviewExtension[];
  selected: number;
}

export function isTicked(item: RegionalPreviewExtension, overrides: ReviewOverrides): boolean {
  return overrides.get(item.internalName) ?? item.selected;
}

function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames(['en'], { type: 'language' }).of(code);
    if (name && name !== code) return name;
  } catch {
    // An unknown tag falls through to the code itself.
  }
  return code.toUpperCase();
}

/**
 * Groups by language, the viewer's own region's languages in the order the
 * plan ranked them (the order the items arrive in), multilingual after, and
 * video platforms last — they start off and need no reading unless wanted.
 */
export function groupReview(items: readonly RegionalPreviewExtension[], overrides: ReviewOverrides): ReviewGroup[] {
  const groups = new Map<string, ReviewGroup>();
  const order: string[] = [];
  for (const item of items) {
    const key = item.defaultOff ? 'off' : (item.language ?? '*');
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        label: key === 'off' ? 'Video platforms' : key === '*' ? 'Multilingual' : languageName(key),
        items: [],
        selected: 0,
      };
      groups.set(key, group);
      order.push(key);
    }
    group.items.push(item);
    if (isTicked(item, overrides)) group.selected += 1;
  }
  const rank = (key: string) => (key === 'off' ? 2 : key === '*' ? 1 : 0);
  return order
    .map((key, index) => ({ group: groups.get(key)!, index }))
    .sort((a, b) => rank(a.group.key) - rank(b.group.key) || a.index - b.index)
    .map(({ group }) => group);
}

export interface ReviewFilter {
  text: string;
  show: 'all' | 'selected' | 'not-selected';
  /** Empty for every repository. */
  repository: string;
}

export const NO_FILTER: ReviewFilter = { text: '', show: 'all', repository: '' };

/** What the search and the filter leave. A language finds its extensions too. */
export function narrowReview(
  items: readonly RegionalPreviewExtension[],
  overrides: ReviewOverrides,
  { text, show, repository }: ReviewFilter
): RegionalPreviewExtension[] {
  const wanted = text.trim().toLowerCase();
  return items.filter(
    (item) =>
      (!repository || item.repositoryName === repository) &&
      (show === 'all' || isTicked(item, overrides) === (show === 'selected')) &&
      (!wanted ||
        [item.name, item.repositoryName, item.language ? languageName(item.language) : ''].some((name) =>
          name.toLowerCase().includes(wanted)
        ))
  );
}

/** Video platforms are ticked one by one, or by their own heading: never by "Select all". */
export const selectable = (items: readonly RegionalPreviewExtension[]): RegionalPreviewExtension[] =>
  items.filter((item) => !item.defaultOff);

/** Ticks or unticks these, as overrides. The rest keep what they had. */
export function setTicked(
  overrides: ReviewOverrides,
  items: readonly RegionalPreviewExtension[],
  ticked: boolean
): Map<string, boolean> {
  const next = new Map(overrides);
  for (const item of items) next.set(item.internalName, ticked);
  return next;
}

/**
 * What the save sends: `include` names what the plan did not pick and the
 * viewer ticked (a video platform among them is the viewer turning it on),
 * `exclude` what it picked and they unticked. An override that matches the
 * plan sends nothing.
 */
export function reviewChanges(
  items: readonly RegionalPreviewExtension[],
  overrides: ReviewOverrides
): { include: string[]; exclude: string[] } {
  const include: string[] = [];
  const exclude: string[] = [];
  for (const item of items) {
    const ticked = overrides.get(item.internalName);
    if (ticked === undefined || ticked === item.selected) continue;
    (ticked ? include : exclude).push(item.internalName);
  }
  return { include, exclude };
}

/** "Hindi, Tamil, Telugu +4" — the languages that have something ticked. */
export function reviewSummary(groups: readonly ReviewGroup[]): { count: number; languages: string } {
  const withPicks = groups.filter((group) => group.key !== 'off' && group.selected > 0);
  const count = groups.reduce((total, group) => total + group.selected, 0);
  const named = withPicks.map((group) => group.label);
  const languages = named.length > 3 ? `${named.slice(0, 3).join(', ')} +${named.length - 3}` : named.join(', ');
  return { count, languages };
}
