import React from 'react';
import { ChevronDown, ChevronUp, Heart, Pause, Play, Radio, SkipBack, SkipForward, Undo2, Volume2, VolumeX, X } from 'lucide-react';
import { Button } from '../ui';
import { Poster } from '../Poster';
import { formatTimecode } from '../../utils/format';
import type { LiveChannel } from '../../types/live';
import { useLiveFavourites } from '../live/useLiveFavourites';
import { clock, nowAndNext, useMinute } from '../live/programmes';
import './audioBar.css';

/**
 * The music player a sound-only stream plays in, along the bottom of the
 * content area. It draws what the player tells it and holds no state of its
 * own: the `<video>` element that makes the sound stays in `VideoPlayer`.
 */
export interface AudioBarProps {
  title: string;
  posterUrl?: string;
  sensitive?: boolean;
  /** The second line when there is nothing to report and no programme is on. */
  detail?: string;
  /** The channel or station being played: its programme is named and it can be a favourite. */
  channel?: LiveChannel;
  /** What is happening instead of playing; it takes the second line. */
  status?: { label: string; tone: 'busy' | 'waiting' | 'error' } | null;
  playing: boolean;
  live: boolean;
  /** Present only for what can be sought in: a file, or a broadcast that can be rewound. */
  timeline?: { at: number; start: number; end: number; onSeek: (seconds: number) => void } | null;
  volume: number;
  muted: boolean;
  onVolume: (volume: number) => void;
  onToggleMute: () => void;
  onTogglePlay: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  /** Back to the station before this one. */
  onLast?: () => void;
  onRetry?: () => void;
  onClose: () => void;
  /** Open upwards: the programme and the other streams. */
  expanded: boolean;
  onToggleExpanded: () => void;
  /** The list of streams to choose from, when there is more than one. */
  streams?: React.ReactNode;
}

export const AudioBar: React.FC<AudioBarProps> = ({
  title, posterUrl, sensitive, detail, channel, status, playing, live, timeline, volume, muted,
  onVolume, onToggleMute, onTogglePlay, onPrevious, onNext, onLast, onRetry, onClose, expanded, onToggleExpanded, streams,
}) => {
  const { isFavourite, toggleFavourite } = useLiveFavourites();
  const { on, next } = nowAndNext(channel?.programmes, useMinute());
  const favourite = Boolean(channel && isFavourite(channel));
  return (
    <section
      className={`audio-bar${expanded ? ' audio-bar--expanded' : ''}`}
      aria-label={`Now playing: ${title}`}
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && expanded && !e.defaultPrevented) {
          e.preventDefault();
          onToggleExpanded();
          return;
        }
        if (e.key === 'Backspace' && onLast && !e.ctrlKey && !e.altKey && !e.metaKey) {
          e.preventDefault();
          onLast();
          return;
        }
        // Space on the bar itself; a focused button or slider answers it on its own.
        if (e.key !== ' ' || (e.target as HTMLElement).closest('button, input')) return;
        e.preventDefault();
        onTogglePlay();
      }}
    >
      {expanded && (
        <div className="audio-bar__panel">
          {(on || next) && (
            <p className="audio-bar__guide">
              {on && <span><b>Now</b> {on.title}, until {clock(on.stop)}</span>}
              {next && <span><b>{clock(next.start)}</b> {next.title}</span>}
            </p>
          )}
          {streams ?? <p className="audio-bar__note">This is the only stream found.</p>}
        </div>
      )}
      <div className="audio-bar__row">
        <span className="audio-bar__logo">
          <Poster src={posterUrl} title={title} decorative sensitive={sensitive} fallback={<Radio size={20} aria-hidden />} />
        </span>
        <div className="audio-bar__words">
          <span className="audio-bar__title" title={title}>{title}</span>
          <span className={`audio-bar__detail${status?.tone === 'error' ? ' audio-bar__detail--error' : ''}`} aria-live="polite">
            {status?.label ?? on?.title ?? detail ?? (playing ? 'Playing' : 'Paused')}
          </span>
        </div>
        {onRetry && (
          <Button size="compact" onClick={onRetry}>Try again</Button>
        )}
        {live && !status && <span className="audio-bar__live">Live</span>}
        <div className="audio-bar__transport">
          {onPrevious && (
            <Button variant="ambient" iconOnly icon={SkipBack} className="audio-bar__step" aria-label="Previous" title="Previous" onClick={onPrevious} />
          )}
          <Button
            variant="default"
            iconOnly
            icon={playing ? Pause : Play}
            className="audio-bar__play"
            aria-label={playing ? 'Pause' : 'Play'}
            title={playing ? 'Pause (Space)' : 'Play (Space)'}
            onClick={onTogglePlay}
          />
          {onNext && (
            <Button variant="ambient" iconOnly icon={SkipForward} className="audio-bar__step" aria-label="Next" title="Next" onClick={onNext} />
          )}
          {onLast && (
            <Button variant="ambient" iconOnly icon={Undo2} className="audio-bar__step" aria-label="Last station" title="Last station (Backspace)" onClick={onLast} />
          )}
        </div>
        {channel && (
          <Button
            variant="ambient"
            iconOnly
            icon={Heart}
            className={`audio-bar__heart${favourite ? ' audio-bar__heart--on' : ''}`}
            aria-pressed={favourite}
            aria-label={favourite ? 'Remove from favourites' : 'Add to favourites'}
            title={favourite ? 'Remove from favourites' : 'Add to favourites'}
            onClick={() => toggleFavourite(channel)}
          />
        )}
        <div className="audio-bar__volume">
          <Button
            variant="ambient"
            iconOnly
            icon={muted || volume === 0 ? VolumeX : Volume2}
            aria-label={muted ? 'Unmute' : 'Mute'}
            title={muted ? 'Unmute' : 'Mute'}
            onClick={onToggleMute}
          />
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={muted ? 0 : volume}
            onChange={(e) => onVolume(Number(e.target.value))}
            aria-label="Volume"
          />
        </div>
        <Button
          variant="ambient"
          iconOnly
          icon={expanded ? ChevronDown : ChevronUp}
          aria-expanded={expanded}
          aria-label={expanded ? 'Show less' : 'Show more'}
          title={expanded ? 'Show less' : 'Streams and programme'}
          onClick={onToggleExpanded}
        />
        <Button variant="ambient" iconOnly icon={X} aria-label="Stop and close" title="Stop and close" onClick={onClose} />
      </div>
      {timeline && (
        <div className="audio-bar__timeline">
          <span>{formatTimecode(Math.max(0, timeline.at - timeline.start))}</span>
          <input
            type="range"
            min={timeline.start}
            max={timeline.end}
            step={1}
            value={Math.min(Math.max(timeline.at, timeline.start), timeline.end)}
            onChange={(e) => timeline.onSeek(Number(e.target.value))}
            aria-label="Seek"
          />
          <span>{formatTimecode(timeline.end - timeline.start)}</span>
        </div>
      )}
    </section>
  );
};
