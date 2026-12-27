import React, { useMemo, useState } from 'react';
import type { LivePage } from '../../types/live';
import { FacetMenu } from '../FacetMenu';
import { sourcesOf, together, type GroupedBy, type KeptFilters, type PassingFilters } from './liveFilters';
import { categoryLabel, countryName } from './liveLabels';

/** What the list shows: all channels, or one of the viewer's own two rows. */
export type LivePlace = 'all' | 'favourites' | 'recent';

/** So many groups fit without a wait; the rest is behind "Show all". */
const FIRST = 40;
const GROUPINGS: Record<GroupedBy, string> = { categories: 'By category', countries: 'By country', languages: 'By language', sources: 'By source' };

/**
 * The groups beside the list, as on a television box. Choosing one sets the
 * filter of that name to it alone, so the menus above and the groups can never
 * disagree. Up and Down move through them.
 */
export const LiveGroups: React.FC<{
  pages: Array<Pick<LivePage, 'options' | 'region'> | undefined>;
  place: LivePlace;
  onPlace: (place: LivePlace) => void;
  favourites: number;
  recent: number;
  kept: KeptFilters;
  passing: PassingFilters;
  onKept: (kept: KeptFilters) => void;
  onPassing: (passing: PassingFilters) => void;
  grouping: GroupedBy;
  onGrouping: (grouping: GroupedBy) => void;
  /** The other half, television or radio, when both are chosen above. */
  other?: { label: string; onOpen: () => void };
}> = ({ pages, place, onPlace, favourites, recent, kept, passing, onKept, onPassing, grouping, onGrouping, other }) => {
  const [open, setOpen] = useState(false);
  const chosen = grouping === 'countries' || grouping === 'languages' ? kept[grouping] : passing[grouping];
  const choose = (values: string[]) => {
    onPlace('all');
    if (grouping === 'countries' || grouping === 'languages') onKept({ ...kept, [grouping]: values });
    else onPassing({ ...passing, [grouping]: values });
  };

  const groups = useMemo(() => {
    if (grouping === 'sources') return sourcesOf(pages).filter(({ count }) => count > 0).map(({ value, name, count }) => ({ value, label: name, count }));
    const label = { categories: categoryLabel, countries: countryName, languages: (value: string) => value }[grouping];
    return together(pages.map((page) => page?.options[grouping] ?? []), chosen).map(({ value, count }) => ({ value, count, label: label(value) }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...pages, pages.length, grouping, chosen]);
  const shown = open ? groups : groups.filter(({ value }, index) => index < FIRST || chosen.includes(value));

  const region = pages.find((page) => page)?.region ?? [];
  const inRegion = region.length > 0 && kept.countries.length === region.length && region.every((country) => kept.countries.includes(country));

  const entry = (key: string, label: string, on: boolean, onChoose: () => void, count?: number) => (
    <button key={key} type="button" className="live-groups__group" aria-current={on || undefined} onClick={onChoose}>
      <span>{label}</span>
      {count !== undefined && <span className="live-groups__count">{count.toLocaleString()}</span>}
    </button>
  );
  const whole = place === 'all' && chosen.length === 0;

  return (
    <nav
      className="live-groups"
      aria-label="Groups"
      onKeyDown={(event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        const all = [...event.currentTarget.querySelectorAll<HTMLElement>('.live-groups__group')];
        const at = all.indexOf(document.activeElement as HTMLElement);
        if (at < 0) return;
        event.preventDefault();
        all[at + (event.key === 'ArrowDown' ? 1 : -1)]?.focus();
      }}
    >
      {entry('all', 'All channels', whole && !inRegion, () => {
        choose([]);
        if (inRegion) onKept({ ...kept, countries: [] });
      })}
      {region.length > 0 && grouping !== 'countries' && entry('region', region.length === 1 ? countryName(region[0]!) : 'Your region', whole && inRegion, () => {
        choose([]);
        onKept({ ...kept, countries: region });
      })}
      {favourites > 0 && entry('favourites', 'Favourites', place === 'favourites', () => onPlace('favourites'), favourites)}
      {recent > 0 && entry('recent', 'Recent', place === 'recent', () => onPlace('recent'), recent)}
      {other && entry('other', other.label, false, other.onOpen)}
      <div className="live-groups__by">
        <FacetMenu
          // The one in force stands as the menu's "all", so it is never a filter to clear.
          label={GROUPINGS[grouping]}
          allLabel={GROUPINGS[grouping]}
          allValue={grouping}
          options={(Object.keys(GROUPINGS) as GroupedBy[]).filter((value) => value !== grouping).map((value) => ({ value, label: GROUPINGS[value] }))}
          value={grouping}
          onChange={(value) => onGrouping(value as GroupedBy)}
        />
      </div>
      {shown.map(({ value, label, count }) => entry(`by ${value}`, label, place === 'all' && chosen.length === 1 && chosen[0] === value, () => choose([value]), count || undefined))}
      {shown.length < groups.length && entry('more', `Show all ${groups.length}`, false, () => setOpen(true))}
    </nav>
  );
};
