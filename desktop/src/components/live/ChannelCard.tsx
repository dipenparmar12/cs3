import React from 'react';
import { Heart } from 'lucide-react';
import { Poster } from '../Poster';
import type { LiveChannel } from '../../types/live';
import { languageBeside } from './liveLabels';
import { clock, nowAndNext } from './programmes';

interface ChannelCardProps {
  channel: LiveChannel;
  now: number;
  favourite: boolean;
  onPlay: () => void;
  onToggleFavourite: () => void;
}

export const ChannelCard: React.FC<ChannelCardProps> = ({ channel, now, favourite, onPlay, onToggleFavourite }) => {
  const { on, next } = nowAndNext(channel.programmes, now);
  const guide = [on && `${on.title}, until ${clock(on.stop)}`, next && `${clock(next.start)} ${next.title}`]
    .filter(Boolean)
    .join('\n');
  return (
  <div className="channel-card">
    <button type="button" className="channel-card__play" onClick={onPlay} aria-label={`Play ${channel.name}${on ? `, now ${on.title}` : ''}`}>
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
      <span className="channel-card__detail" title={guide || undefined}>
        {on?.title ?? languageBeside(channel.name, channel.language)}
      </span>
    </button>
    <button
      type="button"
      className={`channel-card__heart${favourite ? ' channel-card__heart--on' : ''}`}
      aria-pressed={favourite}
      aria-label={`${favourite ? 'Remove' : 'Add'} ${channel.name} ${favourite ? 'from' : 'to'} favourites`}
      title={favourite ? 'Remove from favourites' : 'Add to favourites'}
      onClick={onToggleFavourite}
    >
      <Heart size={15} aria-hidden fill={favourite ? 'currentColor' : 'none'} />
    </button>
  </div>
  );
};
