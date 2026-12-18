/**
 * How the extensions screen *draws* a filter value: flags for languages, a
 * small icon for each content type, category and check, and chips in place of
 * plain text in table cells.
 *
 * The words come from `extensionFacets.ts` (pure, tested); this file only adds
 * the pictures, so the same value carries the same picture in a filter menu, a
 * table cell, a list row, a card and the details panel. Flags are the same
 * vector drawings the source picker uses (`FlagIcon`), because flag emoji do
 * not render on Windows.
 */
import React from 'react';
import {
  AudioLines,
  BadgeCheck,
  BookAudio,
  Clapperboard,
  Drama,
  Earth,
  Film,
  FolderOpen,
  Globe2,
  Magnet,
  Mic,
  Music,
  Package,
  Puzzle,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Sparkles,
  Tv,
  Users,
  Video,
  type LucideIcon,
} from 'lucide-react';
import { FlagIcon } from '../FlagIcon';
import { getLanguageFlag } from '../../utils/languageFlag';
import { canonicalLanguageCode } from './bulkSelection';
import { languageCodeForLabel, languageLabel, tagLabel } from './extensionFacets';
import type { DataColumn } from '../ui';

const ICON_SIZE = 13;

/** Languages that belong to no one country: a globe, not a guessed flag. */
const WORLD_LANGUAGES = new Set(['multi', 'universal', 'mul', 'und', '']);

/** A language's flag, from its code or its display label. */
export function languageIcon(codeOrLabel: string, size = 16): React.ReactNode {
  const code = codeOrLabel.length <= 3 || codeOrLabel === codeOrLabel.toLowerCase()
    ? canonicalLanguageCode(codeOrLabel)
    : languageCodeForLabel(codeOrLabel);
  if (WORLD_LANGUAGES.has(code)) return <Globe2 size={size - 2} className="facet-glyph" aria-hidden />;
  return <FlagIcon flag={getLanguageFlag(code, languageLabel(code))} fallback={code.slice(0, 2)} size={size} />;
}

/** Content types, keyed by their display label (what menus and cells hold). */
const CONTENT_ICONS: Record<string, LucideIcon> = {
  Movies: Film,
  'TV Series': Tv,
  Anime: Sparkles,
  'Anime Films': Clapperboard,
  ONA: Sparkles,
  OVA: Sparkles,
  Cartoons: Smile,
  Documentary: Video,
  'Asian Drama': Drama,
  'Live TV': Radio,
  Torrent: Magnet,
  '18+ Adult': ShieldAlert,
  Audiobooks: BookAudio,
  Audio: AudioLines,
  Podcasts: Mic,
  Music: Music,
  'Custom Media': FolderOpen,
  Other: Package,
};

/** A content type's icon, from its upstream tag (`TvSeries`) or its label (`TV Series`). */
export function contentIcon(tagOrLabel: string): React.ReactNode {
  const Icon = CONTENT_ICONS[tagOrLabel] ?? CONTENT_ICONS[tagLabel(tagOrLabel)] ?? Package;
  return <Icon size={ICON_SIZE} className="facet-glyph" aria-hidden />;
}

const CATEGORY_ICONS: Record<string, LucideIcon> = {
  regional: Earth,
  community: Users,
  'movies & shows': Clapperboard,
  adult: ShieldAlert,
  anime: Sparkles,
  official: BadgeCheck,
  compatibility: Puzzle,
};

export function categoryIcon(category: string): React.ReactNode {
  const Icon = CATEGORY_ICONS[category.trim().toLowerCase()] ?? FolderOpen;
  return <Icon size={ICON_SIZE} className="facet-glyph" aria-hidden />;
}

/** Yes/no and checked/unchecked values, as a mark rather than a word. */
export function verdictIcon(value: string): React.ReactNode {
  const v = value.trim().toLowerCase();
  if (v === 'verified' || v === 'yes' || v === 'catalogue') {
    return <ShieldCheck size={ICON_SIZE} className="facet-glyph facet-glyph--ok" aria-hidden />;
  }
  if (v === 'unverified') return <ShieldAlert size={ICON_SIZE} className="facet-glyph facet-glyph--warn" aria-hidden />;
  if (v === 'community directory') return <Users size={ICON_SIZE} className="facet-glyph" aria-hidden />;
  return null;
}

/**
 * A language cell: one flag and the name for a single language, the flags
 * alone (named in the tooltip) for several, so a row that speaks five
 * languages stays one line.
 */
export const LanguageFlags: React.FC<{ labels: readonly string[]; max?: number }> = ({ labels, max = 4 }) => {
  if (labels.length === 0) return <span className="dt__muted">—</span>;
  if (labels.length === 1) {
    return (
      <span className="facet-cell" title={labels[0]}>
        {languageIcon(labels[0])}
        <span>{labels[0]}</span>
      </span>
    );
  }
  const shown = labels.slice(0, max);
  return (
    <span className="facet-cell facet-cell--flags" title={labels.join(', ')}>
      {shown.map((label) => (
        <React.Fragment key={label}>{languageIcon(label)}</React.Fragment>
      ))}
      {labels.length > max ? <span className="facet-cell__more">+{labels.length - max}</span> : null}
    </span>
  );
};

/** Chips with an icon each: content types, a category. */
export const IconChips: React.FC<{
  values: readonly string[];
  icon: (value: string) => React.ReactNode;
  max?: number;
}> = ({ values, icon, max = 3 }) => {
  if (values.length === 0) return <span className="dt__muted">—</span>;
  const shown = values.slice(0, max);
  return (
    <span className="facet-chips" title={values.join(', ')}>
      {shown.map((value) => (
        <span key={value} className="facet-chip">
          {icon(value)}
          {value}
        </span>
      ))}
      {values.length > max ? <span className="facet-cell__more">+{values.length - max}</span> : null}
    </span>
  );
};

/** A single value with its mark: "Verified", "Catalogue", "Yes". */
export const Verdict: React.FC<{ value: string }> = ({ value }) => (
  <span className="facet-cell">
    {verdictIcon(value)}
    <span>{value}</span>
  </span>
);

type Decoratable<T> = Omit<DataColumn<T>, 'render'> & { render?: DataColumn<T>['render'] };

const valuesOf = <T,>(column: Decoratable<T>, row: T): string[] =>
  column.values ? [...column.values(row)] : [String(column.value(row) ?? '')].filter(Boolean);

/** A shared Language column, drawn with flags in cells and menus. */
export function withLanguageUi<T>(column: Decoratable<T>): DataColumn<T> {
  return {
    ...column,
    choiceIcon: (value) => languageIcon(value, 15),
    render: (row) => <LanguageFlags labels={valuesOf(column, row)} />,
  };
}

/** A shared Content column, drawn as icon chips. */
export function withContentUi<T>(column: Decoratable<T>): DataColumn<T> {
  return {
    ...column,
    choiceIcon: contentIcon,
    render: (row) => <IconChips values={valuesOf(column, row)} icon={contentIcon} />,
  };
}

/** A shared Category column, drawn as one icon chip. */
export function withCategoryUi<T>(column: Decoratable<T>): DataColumn<T> {
  return {
    ...column,
    choiceIcon: categoryIcon,
    render: (row) => <IconChips values={valuesOf(column, row)} icon={categoryIcon} max={1} />,
  };
}

/** A yes/no or checked/unchecked column, drawn as a mark and its word. */
export function withVerdictUi<T>(column: Decoratable<T>): DataColumn<T> {
  return {
    ...column,
    choiceIcon: verdictIcon,
    render: (row) => {
      const value = String(column.value(row) ?? '');
      return value ? <Verdict value={value} /> : <span className="dt__muted">—</span>;
    },
  };
}
