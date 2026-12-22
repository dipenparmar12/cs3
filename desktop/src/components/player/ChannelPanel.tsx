import React, { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { Button, SearchInput } from '../ui';
import { Poster } from '../Poster';
import { clock, nowAndNext, useMinute } from '../live/programmes';
import type { LiveChannel } from '../../types/live';

interface ChannelPanelProps {
  channels: LiveChannel[];
  currentUrl?: string;
  onClose: () => void;
  onPick: (channel: LiveChannel) => void;
}

/** The list a channel was opened from, over the picture. */
export const ChannelPanel: React.FC<ChannelPanelProps> = ({ channels, currentUrl, onClose, onPick }) => {
  const [text, setText] = useState('');
  const now = useMinute();
  const currentRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    // In braces: scrollIntoView answers a promise, which React would call as a cleanup.
    currentRef.current?.scrollIntoView({ block: 'center' });
  }, []);

  const wanted = text.trim().toLowerCase();
  const shown = channels.filter((channel) => channel.name.toLowerCase().includes(wanted));

  return (
    <aside className="player-panel" aria-label="Channels">
      <header className="player-panel__head">
        <SearchInput value={text} onChange={setText} label="Find a channel" />
        <Button variant="ambient" iconOnly icon={X} onClick={onClose} aria-label="Close channel list" />
      </header>
      <ul className="player-panel__episodes">
        {shown.map((channel) => {
          const isCurrent = channel.url === currentUrl;
          const { on, next } = nowAndNext(channel.programmes, now);
          return (
            <li key={channel.url}>
              <button
                ref={isCurrent ? currentRef : undefined}
                className={`player-panel__episode${isCurrent ? ' player-panel__episode--current' : ''}`}
                onClick={() => onPick(channel)}
                aria-current={isCurrent || undefined}
              >
                <Poster
                  src={channel.posterUrl}
                  title={channel.name}
                  decorative
                  className="channel-logo"
                  sensitive={channel.adult}
                  fallback={<div className="player-panel__episode-fallback">{channel.name.charAt(0)}</div>}
                />
                <div className="player-panel__episode-text">
                  <strong>{channel.name}</strong>
                  {on && <span>{on.title}</span>}
                  {next && <em>{clock(next.start)} {next.title}</em>}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </aside>
  );
};
