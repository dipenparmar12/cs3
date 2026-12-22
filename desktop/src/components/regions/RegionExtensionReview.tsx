import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Filter, Loader2, Puzzle } from 'lucide-react';
import type { RegionalPreview, RegionalPreviewExtension } from '../../../electron/cs3/bootstrap';
import type { RegionId } from '../../../electron/cs3/regions';
import { defaultOffLabel } from '../../utils/defaultOff';
import { describeError } from '../../utils/errors';
import { InfoHint } from '../settings/InfoHint';
import { Button, Checkbox, Menu, SearchInput, type MenuItem } from '../ui';
import {
  groupReview, isTicked, narrowReview, NO_FILTER, reviewSummary, selectable, setTicked,
  type ReviewFilter, type ReviewOverrides,
} from './regionReviewModel';

/** Upstream's status codes, as the viewer would say them. Working (1) needs no label. */
const STATUS_LABEL: Record<number, string> = { 2: 'slow', 3: 'beta' };

/**
 * Which extensions the chosen regions install, before anything does.
 *
 * Collapsed to one line by default ("38 extensions in Hindi, Tamil, Telugu +6"),
 * so pressing Continue without looking is still the right answer; opened, it
 * lists them by language, folded, with a search, one filter and a tick for all
 * that is shown, and the video platforms (off by default) last.
 *
 * The plan comes from the main process (`regions:preview`) and is re-read when
 * the regions change; the viewer's ticks are kept by name across re-reads.
 */
export const RegionExtensionReview: React.FC<{
  selected: RegionId[];
  crossRegion: boolean;
  overrides: ReviewOverrides;
  onOverridesChange: (next: Map<string, boolean>) => void;
  onPreview?: (preview: RegionalPreview | null) => void;
  disabled?: boolean;
}> = ({ selected, crossRegion, overrides, onOverridesChange, onPreview, disabled }) => {
  const [preview, setPreview] = useState<RegionalPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (open) section.current?.scrollIntoView({ block: 'start' });
  }, [open]);
  const [filter, setFilter] = useState(NO_FILTER);
  /** Languages the viewer folded or opened themselves; the rest follow `isOpen`. */
  const [folds, setFolds] = useState<ReadonlyMap<string, boolean>>(new Map());
  const key = `${[...selected].sort().join(',')}|${crossRegion}`;

  useEffect(() => {
    const api = window.cloudstream;
    if (!api?.previewRegions || selected.length === 0) {
      setPreview(null);
      onPreview?.(null);
      return;
    }
    let live = true;
    setLoading(true);
    setError(null);
    // A short pause, so ticking three regions in a row reads the lists once.
    const timer = window.setTimeout(() => {
      api
        .previewRegions(selected, { crossRegion })
        .then((result) => {
          if (!live) return;
          if (!result.ok) throw new Error(result.error);
          setPreview(result);
          onPreview?.(result);
        })
        .catch((cause) => {
          if (live) setError(describeError(cause));
        })
        .finally(() => {
          if (live) setLoading(false);
        });
    }, 350);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const all = useMemo(() => preview?.extensions ?? [], [preview]);
  const summary = reviewSummary(useMemo(() => groupReview(all, overrides), [all, overrides]));
  // Not re-read on every tick: a row unticked under "Selected" stays where it is.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shown = useMemo(() => narrowReview(all, overrides, filter), [all, filter]);
  const groups = groupReview(shown, overrides);

  if (selected.length === 0) return null;

  const toggle = (item: RegionalPreviewExtension, ticked: boolean) => {
    const next = new Map(overrides);
    next.set(item.internalName, ticked);
    onOverridesChange(next);
  };

  const searching = filter.text.trim() !== '';
  const narrowed = searching || filter.show !== 'all' || filter.repository !== '';
  const isOpen = (group: string, index: number) => folds.get(group) ?? (searching || index === 0);
  const allOpen = groups.every((group, index) => isOpen(group.key, index));
  const narrow = (change: Partial<ReviewFilter>) => {
    setFilter({ ...filter, ...change });
    if (change.text !== undefined) setFolds(new Map());
  };

  const ordinary = selectable(shown);
  const ticked = ordinary.filter((item) => isTicked(item, overrides)).length;

  const option = (label: string, on: boolean, change: Partial<ReviewFilter>, heading?: string): MenuItem => ({
    label, heading, icon: on ? Check : undefined, onSelect: () => narrow(change),
  });
  const repositories = [...new Set(all.map((item) => item.repositoryName))].sort((a, b) => a.localeCompare(b));
  const filterItems = [
    option('All', filter.show === 'all', { show: 'all' }, 'Show'),
    option('Selected', filter.show === 'selected', { show: 'selected' }),
    option('Not selected', filter.show === 'not-selected', { show: 'not-selected' }),
    option('Every repository', filter.repository === '', { repository: '' }, 'Repository'),
    ...repositories.map((name) => option(name, filter.repository === name, { repository: name })),
  ];
  const filterLabel = [
    filter.show === 'selected' ? 'Selected' : filter.show === 'not-selected' ? 'Not selected' : '',
    filter.repository,
  ].filter(Boolean).join(', ');

  const headline = loading
    ? 'Finding extensions for your regions…'
    : error
      ? 'The extension list could not be read just now'
      : open
        ? `${summary.count} of ${all.length} extensions selected`
      : summary.count === 0
        ? 'No new extensions to install'
        : `${summary.count} extension${summary.count === 1 ? '' : 's'} to install${summary.languages ? ` · ${summary.languages}` : ''}`;

  return (
    <section ref={section} className="region-review" aria-label="Extensions to install">
      <button
        type="button"
        className="region-review__summary"
        aria-expanded={open}
        disabled={loading || Boolean(error) || !preview || preview.extensions.length === 0}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="region-review__icon">
          {loading ? <Loader2 size={14} className="spin" /> : <Puzzle size={14} />}
        </span>
        <span className="region-review__headline">{headline}</span>
        {preview && preview.extensions.length > 0 && !loading && (
          <span className="region-review__action">
            {open ? 'Done' : 'Review'}
            <ChevronDown size={14} className={open ? 'region-review__chevron is-open' : 'region-review__chevron'} />
          </span>
        )}
      </button>

      {error && (
        <p className="region-review__note">
          They are still set up in the background after you continue. ({error})
        </p>
      )}
      {preview && preview.unread.length > 0 && !loading && (
        <p className="region-review__note">
          {preview.unread.length} repositor{preview.unread.length === 1 ? 'y' : 'ies'} did not answer; their
          extensions are added in the background.
        </p>
      )}

      {open && preview && (
        <div className="region-review__tools">
          <SearchInput value={filter.text} onChange={(text) => narrow({ text })} label="Find an extension or language" />
          <Menu
            label="Filter the list"
            className="region-review__filter-menu"
            items={filterItems}
            trigger={(props) => (
              <Button {...props} size="compact" icon={Filter} className="region-review__filter">{filterLabel || 'Filter'}</Button>
            )}
          />
          <Button
            size="compact"
            variant="ambient"
            className="region-review__expand"
            disabled={groups.length === 0}
            onClick={() => setFolds(new Map(groups.map((group) => [group.key, !allOpen])))}
          >
            {allOpen ? 'Collapse all' : 'Expand all'}
          </Button>
        </div>
      )}

      {open && preview && (
        <div className="region-review__body">
          {ordinary.length > 0 && (
            <Checkbox
              checked={ticked === ordinary.length}
              indeterminate={ticked > 0 && ticked < ordinary.length}
              disabled={disabled}
              onChange={(on) => onOverridesChange(setTicked(overrides, ordinary, on))}
              label={`Select all ${ordinary.length}${narrowed ? ' shown' : ''}`}
            />
          )}
          {groups.length === 0 && (
            <p className="region-review__note">
              Nothing matches.{' '}
              <Button size="compact" variant="ambient" onClick={() => { setFilter(NO_FILTER); setFolds(new Map()); }}>Show all</Button>
            </p>
          )}
          {groups.map((group, index) => (
            <div className="region-review__group" key={group.key}>
              <div className="region-review__group-head">
                <Button
                  size="compact"
                  variant="ambient"
                  iconOnly
                  icon={isOpen(group.key, index) ? ChevronDown : ChevronRight}
                  aria-expanded={isOpen(group.key, index)}
                  aria-label={`${isOpen(group.key, index) ? 'Fold' : 'Open'} ${group.label}`}
                  onClick={() => setFolds(new Map(folds).set(group.key, !isOpen(group.key, index)))}
                />
                <Checkbox
                  checked={group.selected === group.items.length}
                  indeterminate={group.selected > 0 && group.selected < group.items.length}
                  disabled={disabled}
                  onChange={(ticked) => onOverridesChange(setTicked(overrides, group.items, ticked))}
                  label={
                    <span className="region-review__group-label">
                      {group.label}
                      <span className="region-review__count">
                        {group.selected} of {group.items.length}
                      </span>
                    </span>
                  }
                />
                {group.key === 'off' && (
                  <InfoHint label="Why video platforms start off">
                    YouTube, Dailymotion, PeerTube and similar platforms answer every search with clips,
                    trailers and uploads, which crowds out the films and series you are looking for. They
                    start off; tick one to include it. You can also turn them on later in Extensions.
                  </InfoHint>
                )}
              </div>
              {isOpen(group.key, index) && <ul className="region-review__list">
                {group.items.map((item) => (
                  <li key={item.internalName}>
                    <Checkbox
                      checked={isTicked(item, overrides)}
                      disabled={disabled}
                      onChange={(ticked) => toggle(item, ticked)}
                      label={
                        <span className="region-review__item">
                          <span className="region-review__name">{item.name}</span>
                          {item.defaultOff && <span className="region-review__tag">{defaultOffLabel(item.defaultOff)}</span>}
                          {item.status !== undefined && STATUS_LABEL[item.status] && (
                            <span className="region-review__tag">{STATUS_LABEL[item.status]}</span>
                          )}
                          <span className="region-review__repo">{item.repositoryName}</span>
                        </span>
                      }
                    />
                  </li>
                ))}
              </ul>}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
