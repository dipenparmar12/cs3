import React from 'react';
import { Play, X } from 'lucide-react';
import type { WatchProgress } from '../../../electron/cs3/libraryStore';
import { Poster } from '../Poster';
import { Button } from '../ui';

/**
 * One Continue watching card: the poster resumes, the title opens the details.
 *
 * Shared by the home rail and its "Show all" grid, so the two cannot drift —
 * they used to be one inline block in `HomeView`.
 */
export const ContinueWatchingCard: React.FC<{
  row: WatchProgress;
  adult: boolean;
  onResume: (row: WatchProgress) => void;
  onOpenDetails: (row: WatchProgress) => void;
  onDismiss: (row: WatchProgress) => void;
}> = ({ row, adult, onResume, onOpenDetails, onDismiss }) => {
  const percent = row.durationSeconds ? (row.positionSeconds / row.durationSeconds) * 100 : 0;
  const minutesLeft = Math.round(Math.max(0, row.durationSeconds - row.positionSeconds) / 60);

  return (
    <div className="poster-card">
      {/*
        The poster is the resume target, as on every streaming app's Continue
        row; the title opens the details. The Play button here used to have no
        handler at all, so the press fell through to "open the detail page" and
        the viewer had to pick a provider and a source again for something they
        were halfway through.
      */}
      <div
        className="poster-container"
        role="button"
        tabIndex={0}
        aria-label={`Resume ${row.title}`}
        onClick={(event) => {
          (event.currentTarget as HTMLElement)?.blur();
          onResume(row);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onResume(row);
          }
        }}
      >
        <Poster
          src={row.posterUrl}
          title={row.title}
          decorative
          sensitive={adult}
          itemKey={row.mediaUrl || row.key}
          allowIndividualReveal={adult}
          fallback={<div className="poster-image poster-image--empty">{row.title.slice(0, 1)}</div>}
        />
        <div className="poster-overlay">
          <span className="play-button-overlay" aria-hidden>
            <Play size={17} fill="#fff" />
          </span>
        </div>
        {/*
          Removes the title from this row and nothing else. The position is
          kept, so opening it again still resumes — and watching more of it
          brings the card back, which is what someone who removed it by
          accident would expect. `stopPropagation` because the whole card is a
          play target.
        */}
        <Button
          variant="ambient"
          iconOnly
          icon={X}
          className="poster-dismiss"
          title="Remove from Continue watching (your position is kept)"
          aria-label={`Remove ${row.title} from Continue watching`}
          onClick={(event) => {
            event.stopPropagation();
            onDismiss(row);
          }}
        />
        <div className="poster-progress">
          <div style={{ width: `${Math.min(100, percent)}%` }} />
        </div>
      </div>

      <div className="poster-info">
        <h4 className="poster-title" title={`Open ${row.title}`} onClick={() => onOpenDetails(row)}>
          {row.title}
        </h4>
        <div className="poster-meta">
          <span>
            {row.season != null && row.episode != null
              ? `S${row.season}E${row.episode}`
              : `${Math.round(percent)}% watched`}
          </span>
          <span className="poster-meta__accent">{minutesLeft} min left</span>
        </div>
      </div>
    </div>
  );
};

export function continueWatchingKey(row: WatchProgress): string {
  return `${row.key}-${row.season ?? ''}-${row.episode ?? ''}`;
}
