import React from 'react';
import { AudioLines, Heart, X } from 'lucide-react';
import { Poster } from '../Poster';
import type { LiveChannel } from '../../types/live';
import { blocksIn, clock, nowAndNext, placeOf, type GuideWindow } from './programmes';

interface ChannelCardProps {
  channel: LiveChannel;
  now: number;
  /** The line under the name when no programme is on: language, platform, country. */
  detail: string;
  favourite: boolean;
  /** The one that is on in the player now. */
  playing?: boolean;
  /** One line across, with what comes next at its end. */
  line?: boolean;
  /** With `line`: its programmes in these hours instead of what comes next. */
  hours?: GuideWindow;
  onPlay: () => void;
  onToggleFavourite: () => void;
  /** On the Recent row: takes the card off it. */
  onRemove?: () => void;
  /** In a grid only one card is a Tab stop; the arrow keys go to the others. */
  tabIndex?: number;
}

export const ChannelCard: React.FC<ChannelCardProps> = ({ channel, now, detail, favourite, playing = false, line = false, hours, onPlay, onToggleFavourite, onRemove, tabIndex }) => {
  const { on, next } = nowAndNext(channel.programmes, now);
  const guide = [on && `${on.title}, until ${clock(on.stop)}`, next && `${clock(next.start)} ${next.title}`]
    .filter(Boolean)
    .join('\n');
  return (
    <div className={['channel-card', line && 'channel-card--line', hours && 'channel-card--guide', playing && 'channel-card--playing'].filter(Boolean).join(' ')}>
      <button
        type="button"
        className="channel-card__play"
        tabIndex={tabIndex}
        onClick={onPlay}
        aria-current={playing || undefined}
        aria-label={`${playing ? 'Playing: ' : 'Play '}${channel.name}${on ? `, now ${on.title}` : detail ? `, ${detail}` : ''}${hours && next ? `, ${clock(next.start)} ${next.title}` : ''}`}
        aria-keyshortcuts="F"
      >
        <span className="channel-card__logo">
          <Poster
            src={channel.posterUrl}
            title={channel.name}
            decorative
            sensitive={channel.adult}
            fallback={<span className="channel-card__initial">{channel.name.charAt(0)}</span>}
          />
          {playing && <span className="channel-card__playing" aria-hidden><AudioLines size={13} /> Playing</span>}
        </span>
        <span className="channel-card__name" title={channel.name}>{channel.name}</span>
        <span className="channel-card__detail" title={guide || detail || undefined}>{hours ? detail : on?.title ?? detail}</span>
        {hours && (
          <span className="channel-card__hours" aria-hidden>
            {/* First, so that the titles are drawn over it. */}
            {now >= hours.from && now < hours.to && <span className="guide-now" style={{ left: `${placeOf(now, hours)}%` }} />}
            {blocksIn(channel.programmes, hours).map(({ programme, left, width, begun }) => (
              <span
                key={programme.start}
                className={['guide-block', programme === on && 'guide-block--on', begun && 'guide-block--begun'].filter(Boolean).join(' ')}
                style={{ left: `${left}%`, width: `${width}%` }}
                title={`${programme.title}\n${clock(programme.start)} to ${clock(programme.stop)}`}
              >
                {programme.title}
              </span>
            ))}
          </span>
        )}
        {line && !hours && <span className="channel-card__next">{next && `${clock(next.start)} ${next.title}`}</span>}
      </button>
      <button
        type="button"
        className={`channel-card__heart${favourite ? ' channel-card__heart--on' : ''}`}
        tabIndex={tabIndex}
        aria-pressed={favourite}
        aria-label={`${favourite ? 'Remove' : 'Add'} ${channel.name} ${favourite ? 'from' : 'to'} favourites`}
        title={favourite ? 'Remove from favourites (F)' : 'Add to favourites (F)'}
        onClick={onToggleFavourite}
      >
        <Heart size={15} aria-hidden fill={favourite ? 'currentColor' : 'none'} />
      </button>
      {onRemove && (
        <button
          type="button"
          className="channel-card__remove"
          aria-label={`Remove ${channel.name} from Recent`}
          title="Remove from Recent (it stays in History)"
          onClick={onRemove}
        >
          <X size={15} aria-hidden />
        </button>
      )}
    </div>
  );
};

/** A place whose channel is on its way: the same size, so nothing moves when it comes. */
export const ChannelPlace: React.FC<{ line?: boolean }> = ({ line = false }) => (
  <div className={`channel-card channel-card--place${line ? ' channel-card--line' : ''}`} aria-hidden>
    <span className="channel-card__play">
      <span className="channel-card__logo" />
      <span className="channel-card__name" />
      <span className="channel-card__detail" />
    </span>
  </div>
);
