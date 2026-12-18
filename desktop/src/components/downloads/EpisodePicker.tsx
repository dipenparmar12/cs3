import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Episode } from '../../types/api';
import { Button, Checkbox, Input, SearchInput, Select } from '../ui';
import {
  episodeKey,
  filterEpisodes,
  groupBySeason,
  invertSelection,
  rangeKeys,
  seasonState,
  toggleSeason,
  type EpisodeDownloadStatus,
} from './episodeSelection';

/**
 * Pick episodes for a batch download, across every season.
 *
 * Built for long series: seasons fold (the active one starts open), each with
 * a select-all; a filter takes a number, `s2`, `s2e3` or words of the name;
 * a range (`25-100`, `s1e5-s2e3`) ticks a run of episodes in one step;
 * Invert, Missing only, Expand all and Collapse all; a quality per episode
 * over the run's default; and each episode's state in Downloads beside it.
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
  /** Each episode's state in Downloads, by `episodeKey`. */
  statuses?: ReadonlyMap<string, EpisodeDownloadStatus>;
  disabled?: boolean;
}> = ({ episodes, activeSeason, selected, onSelectedChange, quality, onQualityChange, statuses, disabled }) => {
  const [query, setQuery] = useState('');
  const [range, setRange] = useState('');
  const [rangeNote, setRangeNote] = useState<string | null>(null);
  const [pages, setPages] = useState<Record<number, number>>({});
  const groups = useMemo(() => groupBySeason(episodes), [episodes]);
  const shown = useMemo(() => filterEpisodes(groups, query), [groups, query]);
  const [open, setOpen] = useState<Set<number>>(() => new Set([activeSeason]));
  // A filter opens what it found; clearing it restores the folds.
  const isOpen = (season: number) => Boolean(query.trim()) || open.has(season);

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
      <div className="episode-picker__toolbar">
        <SearchInput
          variant="compact"
          value={query}
          onChange={setQuery}
          label="Find an episode"
          placeholder="Find an episode: 3, s2, s2e3 or a name"
          meta={query ? `${shown.reduce((n, g) => n + g.episodes.length, 0)} shown` : undefined}
        />
        <Button size="compact" variant="ambient" disabled={disabled} onClick={() => setAll(true)}>
          Select all{query ? ' shown' : ''}
        </Button>
        <Button size="compact" variant="ambient" disabled={disabled} onClick={() => setAll(false)}>
          None
        </Button>
        <Button
          size="compact"
          variant="ambient"
          disabled={disabled}
          title="Tick what is unticked and untick the rest"
          onClick={() => onSelectedChange(invertSelection(shown, selected))}
        >
          Invert
        </Button>
        {missingCount !== null && (
          <Button
            size="compact"
            variant="ambient"
            disabled={disabled}
            title="Only episodes not downloaded and not on their way, failed ones included"
            onClick={selectMissing}
          >
            Missing only ({missingCount})
          </Button>
        )}
        <Button size="compact" variant="ambient" onClick={() => setOpen(new Set(groups.map((g) => g.season)))}>
          Expand all
        </Button>
        <Button size="compact" variant="ambient" onClick={() => setOpen(new Set())}>
          Collapse all
        </Button>
      </div>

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

      <div className="episode-picker__list">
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
                  className="episode-picker__fold"
                  aria-expanded={expanded}
                  onClick={() => {
                    const next = new Set(open);
                    if (next.has(group.season)) next.delete(group.season);
                    else next.add(group.season);
                    setOpen(next);
                  }}
                >
                  {expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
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
                    const status = statuses?.get(key);
                    return (
                      <li key={key} className="episode-picker__row">
                        <Checkbox
                          label={
                            <>
                              <span className="episode-picker__num">E{episode.episode ?? '?'}</span>
                              {episode.name && <span className="episode-picker__name">{episode.name}</span>}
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
                          options={QUALITY_OPTIONS}
                        />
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
