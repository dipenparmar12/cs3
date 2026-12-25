import React, { useMemo } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import type { LivePage } from '../../types/live';
import { getLanguageFlag } from '../../utils/languageFlag';
import { FacetMenu, type FacetOption } from '../FacetMenu';
import { FlagIcon } from '../FlagIcon';
import { Button } from '../ui';
import { sourcesOf, together, type KeptFilters, type PassingFilters } from './liveFilters';
import { categoryLabel, countryName } from './liveLabels';

interface LiveFilterBarProps {
  /** The newest answer for television and for radio, of those that are shown. */
  pages: Array<Pick<LivePage, 'options' | 'countries' | 'region' | 'pending'> | undefined>;
  searching: boolean;
  kept: KeptFilters;
  passing: PassingFilters;
  onKept: (kept: KeptFilters) => void;
  onPassing: (passing: PassingFilters) => void;
  /** Set when there is something to go back from. */
  onReset?: () => void;
}

const SECTIONS = { yours: 'Your playlists', extension: 'Extensions', open: 'Open lists' } as const;

/** Four menus of several choices each; within one any matches, between them all must. */
export const LiveFilterBar: React.FC<LiveFilterBarProps> = ({ pages, searching, kept, passing, onKept, onPassing, onReset }) => {
  const answered = pages.find((page) => page);
  const countries = searching ? passing.searchCountries : (kept.countries ?? answered?.countries ?? []);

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

  return (
    <div className="live-filters">
      <FacetMenu
        multiple
        label="Country"
        allLabel="Every country"
        title={searching ? 'A name is looked for in every country, yours first' : undefined}
        options={options.countries}
        value={countries}
        onChange={(next) => (searching ? onPassing({ ...passing, searchCountries: next }) : onKept({ ...kept, countries: next }))}
      />
      <FacetMenu multiple label="Language" allLabel="Any language" options={options.languages} value={kept.languages} onChange={(languages) => onKept({ ...kept, languages })} />
      <FacetMenu multiple label="Category" allLabel="Every category" options={options.categories} value={passing.categories} onChange={(categories) => onPassing({ ...passing, categories })} />
      {options.sources.length > 1 && (
        <FacetMenu multiple label="Source" allLabel="Every source" options={options.sources} value={passing.sources} onChange={(sources) => onPassing({ ...passing, sources })} />
      )}
      {pages.some((page) => page?.pending) && (
        <span className="live-filters__reading" role="status">
          <Loader2 className="spin" size={13} aria-hidden /> Reading more sources
        </span>
      )}
      {onReset && (
        <Button size="compact" variant="ambient" icon={RotateCcw} onClick={onReset} title="Back to the channels of your region">
          Reset
        </Button>
      )}
    </div>
  );
};
