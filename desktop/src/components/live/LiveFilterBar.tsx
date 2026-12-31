import React, { useMemo } from 'react';
import { ArrowDownAZ, CalendarClock, LayoutGrid, Loader2, Rows3, X } from 'lucide-react';
import type { LivePage } from '../../types/live';
import { getLanguageFlag } from '../../utils/languageFlag';
import { FacetMenu, type FacetOption } from '../FacetMenu';
import { FlagIcon } from '../FlagIcon';
import { Button, Chip } from '../ui';
import { sourcesOf, together, type KeptFilters, type LiveLook, type PassingFilters } from './liveFilters';
import { categoryLabel, countryName } from './liveLabels';

interface LiveFilterBarProps {
  /** The newest answer for television and for radio, of those that are shown. */
  pages: Array<Pick<LivePage, 'options' | 'region' | 'pending'> | undefined>;
  searching: boolean;
  kept: KeptFilters;
  passing: PassingFilters;
  onKept: (kept: KeptFilters) => void;
  onPassing: (passing: PassingFilters) => void;
  /** Set when something is chosen. */
  onReset?: () => void;
  look: LiveLook;
  /** A playlist names a programme guide. */
  hasGuide: boolean;
  onLook: (look: LiveLook) => void;
}

const LAYOUTS = [
  { value: 'grid', label: 'Grid', icon: LayoutGrid },
  { value: 'list', label: 'List', icon: Rows3 },
  { value: 'guide', label: 'Guide', icon: CalendarClock },
] as const;

const SECTIONS = { yours: 'Your playlists', extension: 'Extensions', open: 'Open lists' } as const;

/** Four menus of several choices each; within one any matches, between them all must. */
export const LiveFilterBar: React.FC<LiveFilterBarProps> = ({ pages, searching, kept, passing, onKept, onPassing, onReset, look, hasGuide, onLook }) => {
  const answered = pages.find((page) => page);
  const countries = searching ? passing.searchCountries : kept.countries;
  const onCountries = (next: string[]) => (searching ? onPassing({ ...passing, searchCountries: next }) : onKept({ ...kept, countries: next }));
  const onLanguages = (languages: string[]) => onKept({ ...kept, languages });
  const onCategories = (categories: string[]) => onPassing({ ...passing, categories });
  const onSources = (sources: string[]) => onPassing({ ...passing, sources });

  const options = useMemo(() => {
    const of = (pick: 'countries' | 'languages' | 'categories', chosen: string[]) => together(pages.map((page) => page?.options[pick] ?? []), chosen);
    const region = new Set(answered?.region);
    const byName = (a: FacetOption, b: FacetOption) => a.label.localeCompare(b.label);
    return {
      countries: of('countries', countries)
        .map(({ value, count }): FacetOption => ({ value, count, label: countryName(value), icon: <FlagIcon country={value} fallback={value} size={16} /> }))
        .sort((a, b) => Number(region.has(b.value)) - Number(region.has(a.value)) || byName(a, b)),
      languages: of('languages', kept.languages)
        .map(({ value, count }): FacetOption => ({ value, count, label: value, icon: <FlagIcon flag={getLanguageFlag('', value)} fallback={value.slice(0, 2)} size={16} /> })),
      categories: of('categories', passing.categories).map(({ value, count }): FacetOption => ({ value, count, label: categoryLabel(value) })),
      sources: sourcesOf(pages.map((page) => page)).map(({ value, name, count, origin }): FacetOption => ({ value, count: count || undefined, label: name, section: SECTIONS[origin] })),
    };
    // The arrays below are new only when a choice or an answer is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...pages, pages.length, kept, passing, searching]);

  // A menu with one choice names it itself; with more it only counts them, so they are listed.
  const chosen = [
    { of: options.countries, values: countries, set: onCountries },
    { of: options.languages, values: kept.languages, set: onLanguages },
    { of: options.categories, values: passing.categories, set: onCategories },
    { of: options.sources, values: passing.sources, set: onSources },
  ].flatMap(({ of, values, set }, menu) =>
    values.length < 2
      ? []
      : values.map((value) => ({
          key: `${menu} ${value}`,
          label: of.find((option) => option.value === value)?.label ?? value,
          onRemove: () => set(values.filter((each) => each !== value)),
        }))
  );

  return (
    <div className="live-filters">
      <FacetMenu
        multiple
        label="Country"
        allLabel="Every country"
        title={searching ? 'A name is looked for in every country, yours first' : undefined}
        options={options.countries}
        value={countries}
        onChange={onCountries}
      />
      <FacetMenu multiple label="Language" allLabel="Any language" options={options.languages} value={kept.languages} onChange={onLanguages} />
      <FacetMenu multiple label="Category" allLabel="Every category" options={options.categories} value={passing.categories} onChange={onCategories} />
      {options.sources.length > 1 && (
        <FacetMenu multiple label="Source" allLabel="Every source" options={options.sources} value={passing.sources} onChange={onSources} />
      )}
      {pages.some((page) => page?.pending) && (
        <span className="live-filters__reading" role="status">
          <Loader2 className="spin" size={13} aria-hidden /> Reading more sources
        </span>
      )}
      {onReset && (
        <Button size="compact" variant="ambient" onClick={onReset}>
          Clear filters
        </Button>
      )}
      <span className="live-filters__gap" />
      <FacetMenu
        label="My region first"
        allLabel="My region first"
        allValue="region"
        icon={<ArrowDownAZ size={12} />}
        title="Radio stations come by how much they are played, your region first or not"
        options={[
          { value: 'name', label: 'By name' },
          { value: 'country', label: 'By country' },
        ]}
        value={look.order}
        onChange={(order) => onLook({ ...look, order: order as LiveLook['order'] })}
      />
      <div className="ext-view-switch" role="group" aria-label="View">
        {LAYOUTS.filter(({ value }) => value !== 'guide' || hasGuide).map(({ value, label, icon: Icon }) => (
          <button key={value} type="button" aria-pressed={look.layout === value || (value === 'list' && look.layout === 'guide' && !hasGuide)} onClick={() => onLook({ ...look, layout: value })}>
            <Icon size={13} aria-hidden /> {label}
          </button>
        ))}
      </div>
      {chosen.length > 0 && (
        <div className="live-filters__chosen" role="group" aria-label="Chosen filters">
          {chosen.map(({ key, label, onRemove }) => (
            <Chip key={key} size="compact" icon={X} onClick={onRemove} aria-label={`Remove ${label}`}>{label}</Chip>
          ))}
        </div>
      )}
    </div>
  );
};
