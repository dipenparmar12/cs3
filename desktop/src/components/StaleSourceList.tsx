import React, { useState } from 'react';
import { ChevronDown, ChevronRight, RefreshCw } from 'lucide-react';
import type { TorrentResult } from '../types/torrent';
import { groupSourcesByOrigin } from '../utils/sourceFilter';
import { staleBadge } from '../utils/staleSources';
import { resolveSourceSize } from '../utils/format';
import { SourceQuality, SourceSize } from './SourceQuality';
import { Button } from './ui';

/**
 * Rows this title had before whose links went stale, under the live list.
 *
 * Listed so a release that played last week is not simply gone when its link
 * runs out, and never playable as they are: the only action is per provider,
 * "Find fresh links", which asks that provider again. The same release under
 * a fresh link then appears in the live list above, and this row goes away.
 * Folded by default: the live list is what most people came for.
 */
export interface StaleSourceListProps {
  sources: TorrentResult[];
  /** Asks one provider again; the session merges what it answers. */
  onRefreshOrigin?: (origin: string) => void;
  refreshingOrigin?: string;
  className?: string;
}

export const StaleSourceList: React.FC<StaleSourceListProps> = ({
  sources,
  onRefreshOrigin,
  refreshingOrigin,
  className,
}) => {
  const [open, setOpen] = useState(false);
  if (sources.length === 0) return null;
  const groups = groupSourcesByOrigin(sources);

  return (
    <section className={`stale-sources${className ? ` ${className}` : ''}`} aria-label="Older sources">
      <button
        type="button"
        className="stale-sources__head"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <span>Older sources</span>
        <span className="stale-sources__count">{sources.length}</span>
      </button>
      {open && (
        <>
          <p className="stale-sources__note muted">
            These played or were found before, and their links have gone stale. They are never started as they are.
          </p>
          {groups.map((group) => {
            const refreshing = refreshingOrigin?.toLowerCase() === group.origin.toLowerCase();
            return (
              <div key={group.origin} className="stale-sources__group">
                <div className="stale-sources__bar">
                  <span className="stale-sources__origin">{group.origin}</span>
                  {onRefreshOrigin && (
                    <Button
                      variant="ambient"
                      icon={RefreshCw}
                      className={refreshing ? 'stale-sources__refresh spin' : 'stale-sources__refresh'}
                      onClick={() => onRefreshOrigin(group.origin)}
                      disabled={Boolean(refreshingOrigin)}
                      title={`Ask ${group.origin} for fresh links to these releases`}
                    >
                      {refreshing ? 'Finding…' : 'Find fresh links'}
                    </Button>
                  )}
                </div>
                <ul className="stale-sources__list">
                  {group.sources.map((source) => {
                    const badge = staleBadge(source.lifecycle);
                    const size = resolveSourceSize(source);
                    return (
                      <li key={source.infoHash} className="stale-sources__row">
                        <span className="stale-sources__title" title={source.title}>{source.title}</span>
                        <SourceQuality source={source} chip />
                        <SourceSize bytes={size} />
                        {badge && (
                          <span className={`stale-sources__badge stale-sources__badge--${badge.tone}`} title={badge.detail}>
                            {badge.label}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </>
      )}
    </section>
  );
};
