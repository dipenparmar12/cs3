import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlignLeft, ChevronDown, ChevronsDownUp, ChevronsUpDown, CircleDashed } from 'lucide-react';
import type { Episode } from '../../types/api';
import type { BatchLanguage } from '../../../electron/cs3/batchPlan';
import { Button, Checkbox, Input, SearchInput, Select, SelectionToolbar } from '../ui';
import {
  episodeKey,
  filterEpisodes,
  groupBySeason,
  invertSelection,
  rangeKeys,
  seasonState,
  setForSelected,
  toggleSeason,
  type EpisodeDownloadStatus,
} from './episodeSelection';

/**
 * Pick episodes for a batch download, across every season.
 *
 * Built for long series: seasons fold (the active one starts open), each with
 * a select-all; a filter takes a number, `s2`, `s2e3` or words of the name;
 * a range (`25-100`, `s1e5-s2e3`) ticks a run of episodes in one step;
 * Invert, Missing only, Expand all and Collapse all; a quality and a language
 * per episode over the run's defaults, set one row at a time or for every
 * selected episode at once; each episode's synopsis under its name (the filter
 * reads it too); and each episode's state in Downloads beside it.
 *
 * A season renders its first ROWS_PER_PAGE rows and adds more on request, so
 * a 1,000-episode season opened by Expand all does not mount a thousand rows
 * (each with a checkbox and a select) at once.
 */
const QUALITY_OPTIONS = [
  { value: '', label: 'Default' },
  { value: '2160', label: '4K' },
  { value: '1080', label: '1080p' },
  { value: '720', label: '720p' },
  { value: '480', label: '480p' },
  { value: '0', label: 'Best' },
];

/** Shared with the dialog's run-wide choice; `all` is an explicit "any". */
export const LANGUAGE_OPTIONS: { value: BatchLanguage; label: string }[] = [
  { value: 'all', label: 'Any language' },
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'dual_multi', label: 'Dual / multi audio' },
  { value: 'ja', label: 'Japanese' },
  { value: 'es', label: 'Spanish' },
  { value: 'fr', label: 'French' },
  { value: 'de', label: 'German' },
  { value: 'other', label: 'Other non-English' },
];

/** An ISO air date shown as its day; anything else as the provider gave it. */
const shortDate = (date: string) => (/^\d{4}-\d{2}-\d{2}/.test(date) ? date.slice(0, 10) : date);

/** A synopsis longer than this folds to two lines with More. */
const LONG_DESCRIPTION = 140;

const ROWS_PER_PAGE = 150;

const STATUS_LABEL: Record<EpisodeDownloadStatus, string> = {
  downloaded: 'Downloaded',
  downloading: 'Downloading',
  queued: 'Queued',
  paused: 'Paused',
  failed: 'Failed',
  missing: 'File missing',
};

/** No file yet and nothing on its way: what "Missing only" ticks. */
const isMissing = (status: EpisodeDownloadStatus | undefined) =>
  status === undefined || status === 'failed' || status === 'missing';

export const EpisodePicker: React.FC<{
  episodes: Episode[];
  activeSeason: number;
  selected: ReadonlySet<string>;
  onSelectedChange: (next: Set<string>) => void;
  quality: ReadonlyMap<string, number>;
  onQualityChange: (next: Map<string, number>) => void;
  language: ReadonlyMap<string, BatchLanguage>;
  onLanguageChange: (next: Map<string, BatchLanguage>) => void;
  /** Each episode's state in Downloads, by `episodeKey`. */
  statuses?: ReadonlyMap<string, EpisodeDownloadStatus>;
  /** The panel's defaults, named in each row's "Default" so it says what it means. */
  defaults?: { quality: number; language: BatchLanguage };
  /** Opened from one episode's button: that row is shown and scrolled into view. */
  focusKey?: string;
  disabled?: boolean;
}> = ({
  episodes,
  activeSeason,
  selected,
  onSelectedChange,
  quality,
  onQualityChange,
  language,
  onLanguageChange,
  statuses,
  defaults,
  focusKey,
  disabled,
}) => {
  const [query, setQuery] = useState('');
  const listRef = useRef<HTMLDivElement | null>(null);
  const [showDetails, setShowDetails] = useState(true);
  const [unfolded, setUnfolded] = useState<Set<string>>(() => new Set());
  const hasDescriptions = useMemo(() => episodes.some((e) => Boolean(e.description?.trim())), [episodes]);
  const [range, setRange] = useState('');
  const [rangeNote, setRangeNote] = useState<string | null>(null);
  const groups = useMemo(() => groupBySeason(episodes), [episodes]);
  // A focused episode past the first page opens enough pages to show it.
  const [pages, setPages] = useState<Record<number, number>>(() => {
    for (const group of groups) {
      const index = group.episodes.findIndex((e) => episodeKey(e) === focusKey);
      if (index >= ROWS_PER_PAGE) return { [group.season]: Math.ceil((index + 1) / ROWS_PER_PAGE) };
    }
    return {};
  });
  const total = episodes.length;
  const multiSeason = groups.length > 1;
  const shown = useMemo(() => filterEpisodes(groups, query), [groups, query]);
  const [open, setOpen] = useState<Set<number>>(() => new Set([activeSeason]));
  // A filter opens what it found; clearing it restores the folds.
  const isOpen = (season: number) => Boolean(query.trim()) || open.has(season);

  useEffect(() => {
    if (!focusKey) return;
    // Scrolls the list alone: scrollIntoView would also scroll the dialog and
    // push the defaults above out of sight.
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-episode-key="${CSS.escape(focusKey)}"]`);
    if (list && row) {
      const offset = row.getBoundingClientRect().top - list.getBoundingClientRect().top;
      list.scrollTop += offset - list.clientHeight / 3;
    }
    // Once, on opening: later ticks must not pull the list back.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const defaultQualityLabel = defaults
    ? `Default (${QUALITY_OPTIONS.find((o) => o.value === String(defaults.quality))?.label ?? 'Best'})`
    : 'Default';
  const defaultLanguageLabel = defaults
    ? `Default (${LANGUAGE_OPTIONS.find((o) => o.value === defaults.language)?.label ?? 'Any language'})`
    : 'Default';
  const rowQualityOptions = [{ value: '', label: defaultQualityLabel }, ...QUALITY_OPTIONS.slice(1)];
  const rowLanguageOptions = [{ value: '', label: defaultLanguageLabel }, ...LANGUAGE_OPTIONS];

  const setAll = (on: boolean) => {
    const next = new Set(selected);
    for (const group of shown) {
      for (const episode of group.episodes) {
        if (on) next.add(episodeKey(episode));
        else next.delete(episodeKey(episode));
      }
    }
    onSelectedChange(next);
  };

  /** Ticks exactly the shown episodes with no file and nothing on its way. */
  const selectMissing = () => {
    const next = new Set(selected);
    for (const group of shown) {
      for (const episode of group.episodes) {
        const key = episodeKey(episode);
        if (isMissing(statuses?.get(key))) next.add(key);
        else next.delete(key);
      }
    }
    onSelectedChange(next);
  };

  // Only worth offering once something of the show is in Downloads.
  const missingCount = useMemo(
    () =>
      statuses && statuses.size > 0 ? episodes.filter((e) => isMissing(statuses.get(episodeKey(e)))).length : null,
    [episodes, statuses]
  );

  const applyRange = () => {
    const keys = rangeKeys(groups, range, activeSeason);
    if (keys === null) {
      setRangeNote('Type a range such as 25-100, s1e5-s2e3 or s2-s4.');
      return;
    }
    if (keys.length === 0) {
      setRangeNote(`No episode in ${range.trim()}.`);
      return;
    }
    const next = new Set(selected);
    for (const key of keys) next.add(key);
    onSelectedChange(next);
    // Open the seasons the range reached, so the new ticks are in view.
    const seasons = new Set(open);
    for (const key of keys) seasons.add(Number(key.split(':')[0]));
    setOpen(seasons);
    setRangeNote(`Added ${keys.length} episode${keys.length === 1 ? '' : 's'}.`);
  };

  return (
    <div className="episode-picker">
      <SelectionToolbar
        count={selected.size}
        total={total}
        noun={['episode', 'episodes']}
        onSelectAll={() => setAll(true)}
        onInvert={() => onSelectedChange(invertSelection(shown, selected))}
        onSelectNone={() => setAll(false)}
        disabled={disabled}
      >
        {missingCount !== null && (
          <Button
            size="compact"
            variant="ambient"
            icon={CircleDashed}
            disabled={disabled}
            title="Select only episodes that are not downloaded and not on their way, failed ones included"
            onClick={selectMissing}
          >
            Missing only ({missingCount})
          </Button>
        )}
        <Select
          size="compact"
          aria-label="Quality for the selected episodes"
          value=""
          disabled={disabled || selected.size === 0}
          onChange={(e) => {
            const value = e.target.value;
            if (!value) return;
            onQualityChange(setForSelected(quality, selected, value === '__reset' ? undefined : Number(value)));
          }}
          options={[
            { value: '', label: 'Set quality…' },
            { value: '__reset', label: defaultQualityLabel },
            ...QUALITY_OPTIONS.filter((o) => o.value !== ''),
          ]}
        />
        <Select
          size="compact"
          aria-label="Language for the selected episodes"
          value=""
          disabled={disabled || selected.size === 0}
          onChange={(e) => {
            const value = e.target.value;
            if (!value) return;
            onLanguageChange(
              setForSelected(language, selected, value === '__reset' ? undefined : (value as BatchLanguage))
            );
          }}
          options={[
            { value: '', label: 'Set language…' },
            { value: '__reset', label: defaultLanguageLabel },
            ...LANGUAGE_OPTIONS,
          ]}
        />
      </SelectionToolbar>

      {(total > 12 || multiSeason || hasDescriptions) && (
        <div className="episode-picker__view">
          {total > 12 && (
            <SearchInput
              variant="compact"
              value={query}
              onChange={setQuery}
              label="Find an episode"
              placeholder="Find an episode: 3, s2, s2e3 or a name"
              meta={query ? `${shown.reduce((n, g) => n + g.episodes.length, 0)} shown` : undefined}
            />
          )}
          <div className="episode-picker__view-actions">
            {multiSeason && (
              <>
                <Button
                  size="compact"
                  variant="ambient"
                  icon={ChevronsUpDown}
                  onClick={() => setOpen(new Set(groups.map((g) => g.season)))}
                >
                  Expand all
                </Button>
                <Button size="compact" variant="ambient" icon={ChevronsDownUp} onClick={() => setOpen(new Set())}>
                  Collapse all
                </Button>
              </>
            )}
            {hasDescriptions && (
              <Button
                size="compact"
                variant="ambient"
                icon={AlignLeft}
                aria-pressed={showDetails}
                onClick={() => setShowDetails(!showDetails)}
              >
                {showDetails ? 'Hide descriptions' : 'Show descriptions'}
              </Button>
            )}
          </div>
        </div>
      )}

      {total > 24 && (
        <form
          className="episode-picker__range"
          onSubmit={(event) => {
            event.preventDefault();
            applyRange();
          }}
        >
          <Input
            size="compact"
            value={range}
            onChange={(e) => {
              setRange(e.target.value);
              setRangeNote(null);
            }}
            aria-label="Add a range of episodes"
            placeholder={`Add a range: 25-100 (season ${activeSeason}), s1e5-s2e3 or s2-s4`}
            disabled={disabled}
          />
          <Button size="compact" type="submit" disabled={disabled || !range.trim()}>
            Add range
          </Button>
          {rangeNote && (
            <span className="episode-picker__range-note" role="status">
              {rangeNote}
            </span>
          )}
        </form>
      )}

      <div className="episode-picker__list" ref={listRef}>
        {shown.length === 0 && <p className="settings-note">No episode matches “{query}”.</p>}
        {shown.map((group) => {
          const state = seasonState(group, selected);
          const picked = group.episodes.filter((e) => selected.has(episodeKey(e))).length;
          const expanded = isOpen(group.season);
          const limit = (pages[group.season] ?? 1) * ROWS_PER_PAGE;
          const rows = group.episodes.slice(0, limit);
          const hidden = group.episodes.length - rows.length;
          return (
            <section key={group.season} className="episode-picker__season">
              <header className="episode-picker__season-head">
                <button
                  type="button"
                  className="setting-group__toggle episode-picker__fold"
                  aria-expanded={expanded}
                  onClick={() => {
                    const next = new Set(open);
                    if (next.has(group.season)) next.delete(group.season);
                    else next.add(group.season);
                    setOpen(next);
                  }}
                >
                  <ChevronDown
                    size={15}
                    aria-hidden
                    className={`setting-group__chevron${expanded ? '' : ' setting-group__chevron--collapsed'}`}
                  />
                  Season {group.season}
                  <span className="episode-picker__count">
                    {picked} of {group.episodes.length}
                  </span>
                </button>
                <Checkbox
                  label={`All of season ${group.season}`}
                  checked={state === 'all'}
                  indeterminate={state === 'some'}
                  disabled={disabled}
                  onChange={() => onSelectedChange(toggleSeason(group, selected))}
                />
              </header>
              {expanded && (
                <ul className="episode-picker__episodes">
                  {rows.map((episode) => {
                    const key = episodeKey(episode);
                    const own = quality.get(key);
                    const ownLanguage = language.get(key);
                    const status = statuses?.get(key);
                    const description = showDetails ? episode.description?.trim() : undefined;
                    const long = Boolean(description && description.length > LONG_DESCRIPTION);
                    const full = unfolded.has(key);
                    return (
                      <li
                        key={key}
                        data-episode-key={key}
                        className={`episode-picker__row${key === focusKey ? ' episode-picker__row--focus' : ''}`}
                      >
                        <div className="episode-picker__main">
                          <Checkbox
                            label={
                              <>
                                <span className="episode-picker__num">E{episode.episode ?? '?'}</span>
                                <span className="episode-picker__name">{episode.name || `Episode ${episode.episode ?? ''}`}</span>
                                {episode.date && <span className="episode-picker__date">{shortDate(episode.date)}</span>}
                              </>
                            }
                            checked={selected.has(key)}
                            disabled={disabled}
                            onChange={(on) => {
                              const next = new Set(selected);
                              if (on) next.add(key);
                              else next.delete(key);
                              onSelectedChange(next);
                            }}
                          />
                          {description && (
                            <p className={`episode-picker__desc${long && !full ? ' episode-picker__desc--clamped' : ''}`}>
                              {description}
                            </p>
                          )}
                          {long && (
                            <Button
                              variant="ambient"
                              size="compact"
                              className="episode-picker__desc-toggle"
                              aria-expanded={full}
                              onClick={() => {
                                const next = new Set(unfolded);
                                if (full) next.delete(key);
                                else next.add(key);
                                setUnfolded(next);
                              }}
                            >
                              {full ? 'Less' : 'More'}
                            </Button>
                          )}
                        </div>
                        <div className="episode-picker__controls">
                          {status && (
                            <span className={`episode-picker__status episode-picker__status--${status}`}>
                              {STATUS_LABEL[status]}
                            </span>
                          )}
                          <Select
                            size="compact"
                            aria-label={`Quality for episode ${episode.episode ?? ''}`}
                            value={own === undefined ? '' : String(own)}
                            disabled={disabled || !selected.has(key)}
                            onChange={(e) => {
                              const next = new Map(quality);
                              if (e.target.value === '') next.delete(key);
                              else next.set(key, Number(e.target.value));
                              onQualityChange(next);
                            }}
                            options={rowQualityOptions}
                          />
                          <Select
                            size="compact"
                            aria-label={`Language for episode ${episode.episode ?? ''}`}
                            value={ownLanguage ?? ''}
                            disabled={disabled || !selected.has(key)}
                            onChange={(e) => {
                              const next = new Map(language);
                              if (e.target.value === '') next.delete(key);
                              else next.set(key, e.target.value as BatchLanguage);
                              onLanguageChange(next);
                            }}
                            options={rowLanguageOptions}
                          />
                        </div>
                      </li>
                    );
                  })}
                  {hidden > 0 && (
                    <li className="episode-picker__more">
                      <Button
                        size="compact"
                        variant="ambient"
                        onClick={() => setPages({ ...pages, [group.season]: (pages[group.season] ?? 1) + 1 })}
                      >
                        Show {Math.min(hidden, ROWS_PER_PAGE)} more of {hidden}
                      </Button>
                    </li>
                  )}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
};
