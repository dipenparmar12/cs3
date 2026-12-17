import React from 'react';
import { Button } from '../ui';
import { ChevronUp, X, Radio } from 'lucide-react';

/**
 * The marker for a player that is still running out of sight.
 *
 * Stepping out of the player to the Downloads screen deliberately does not end
 * the session — the whole point is to keep the stream, its position and its
 * buffer — but that leaves something playing with nothing on screen accounting
 * for it. Audio continuing from an invisible player with no way to reach it is
 * the kind of thing people describe as the app being haunted.
 *
 * So it stays visible and stays reachable. Both exits are offered, because after
 * walking off to Downloads "I am finished with this" is at least as likely as
 * "take me back", and making the second require a return trip through the player
 * would be a worse answer than the close button it replaced.
 */

interface MiniPlayerBarProps {
  title: string;
  episodeTitle?: string;
  onReturn: () => void;
  onStop: () => void;
}

export const MiniPlayerBar: React.FC<MiniPlayerBarProps> = ({
  title,
  episodeTitle,
  onReturn,
  onStop,
}) => (
  <div
    className="mini-player-bar"
    role="status"
    aria-label="Playback continues in the background"
    style={{
      position: 'fixed',
      bottom: '1.1rem',
      right: '1.4rem',
      zIndex: 55,
      display: 'flex',
      alignItems: 'center',
      gap: '0.85rem',
      padding: '0.6rem 0.7rem 0.6rem 0.95rem',
      maxWidth: 'min(30rem, calc(100vw - 3rem))',
      background: 'var(--overlay-solid)',
      backdropFilter: 'blur(12px)',
      border: '1px solid var(--border-default)',
      borderRadius: '10px',
      boxShadow: 'var(--shadow-lg)',
      color: 'var(--text-main)',
    }}
  >
    <Radio size={16} style={{ color: 'var(--accent-light, #60a5fa)', flexShrink: 0 }} />

    <div style={{ overflow: 'hidden', minWidth: 0 }}>
      <div
        style={{
          fontSize: '0.84rem',
          fontWeight: 600,
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
        title={title}
      >
        {title}
      </div>
      <div
        style={{
          fontSize: '0.72rem',
          color: 'var(--text-subtle, #888)',
          whiteSpace: 'nowrap',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
        }}
      >
        {episodeTitle ? `${episodeTitle} · still playing` : 'Still playing'}
      </div>
    </div>

    <Button variant="prominent" size="compact" icon={ChevronUp} onClick={onReturn} title="Back to the player">
      Return
    </Button>

    <Button variant="ambient" iconOnly icon={X} onClick={onStop} title="Stop playback and close" aria-label="Stop playback" />
  </div>
);
