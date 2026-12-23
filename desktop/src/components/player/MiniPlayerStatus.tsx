import React from 'react';
import { AlertTriangle, ListVideo, Loader2, Maximize2 } from 'lucide-react';
import { Poster } from '../Poster';
import { Button } from '../ui';
import type { MiniStatus } from './miniStatus';

interface MiniPlayerStatusProps {
  status: MiniStatus;
  title: string;
  /** Left out while privacy covers the video. */
  posterUrl?: string;
  /** Back to the full player, where the choices are. */
  onOpen?: () => void;
}

/** The small player while there is no picture: what it is doing, over the title's poster. */
export const MiniPlayerStatus: React.FC<MiniPlayerStatusProps> = ({ status: shown, title, posterUrl, onOpen }) => {
  const Icon = shown.tone === 'busy' ? Loader2 : shown.tone === 'error' ? AlertTriangle : ListVideo;

  const line = (
    <p className="player-mini__state">
      <Icon size={14} className={shown.tone === 'busy' ? 'spin' : undefined} aria-hidden />
      <span>{shown.label}</span>
    </p>
  );
  if (shown.overPicture) {
    return (
      <div className="player-mini__pill" role="status" aria-live="polite">
        {line}
      </div>
    );
  }

  return (
    <div className={`player-mini__status player-mini__status--${shown.tone}`} role="status" aria-live="polite">
      {posterUrl && (
        <>
          <div className="player-mini__backdrop" aria-hidden>
            <Poster src={posterUrl} title={title} decorative loading="eager" fallback={null} />
          </div>
          <div className="player-mini__poster" aria-hidden>
            <Poster src={posterUrl} title={title} decorative loading="eager" fallback={null} />
          </div>
        </>
      )}
      <div className="player-mini__status-text">
        {line}
        {shown.detail && <span className="player-mini__detail">{shown.detail}</span>}
        {shown.needsViewer && onOpen && (
          <Button size="compact" icon={Maximize2} onClick={onOpen}>
            Open player
          </Button>
        )}
      </div>
    </div>
  );
};
