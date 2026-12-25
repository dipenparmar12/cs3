import React from 'react';
import { Heart, X } from 'lucide-react';
import { Poster } from '../Poster';
import type { LiveChannel } from '../../types/live';
import { clock, nowAndNext } from './programmes';

interface ChannelCardProps {
  channel: LiveChannel;
  now: number;
  /** The line under the name when no programme is on: language, platform, country. */
  detail: string;
  favourite: boolean;
  onPlay: () => void;
  onToggleFavourite: () => void;
  /** On the Recent row: takes the card off it. */
  onRemove?: () => void;
  /** In a grid only one card is a Tab stop; the arrow keys go to the others. */
  tabIndex?: number;
}

export const ChannelCard: React.FC<ChannelCardProps> = ({ channel, now, detail, favourite, onPlay, onToggleFavourite, onRemove, tabIndex }) => {
  const { on, next } = nowAndNext(channel.programmes, now);
  const guide = [on && `${on.title}, until ${clock(on.stop)}`, next && `${clock(next.start)} ${next.title}`]
    .filter(Boolean)
    .join('\n');
  return (
    <div className="channel-card">
      <button
        type="button"
        className="channel-card__play"
        tabIndex={tabIndex}
        onClick={onPlay}
        aria-label={`Play ${channel.name}${on ? `, now ${on.title}` : detail ? `, ${detail}` : ''}`}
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
        </span>
        <span className="channel-card__name" title={channel.name}>{channel.name}</span>
        <span className="channel-card__detail" title={guide || detail || undefined}>{on?.title ?? detail}</span>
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
export const ChannelPlace: React.FC = () => (
  <div className="channel-card channel-card--place" aria-hidden>
    <span className="channel-card__logo" />
    <span className="channel-card__name" />
    <span className="channel-card__detail" />
  </div>
);
