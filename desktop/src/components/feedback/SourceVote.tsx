import React, { useEffect, useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { CommunityContentKind } from '../../types/community';
import { Button } from '../ui';
import { updateViewerStanding } from './viewerStandings';
import { voteMessage } from './standingText.ts';
import './SourceVote.css';

/**
 * Thumbs up or down on the provider that is playing (dpn, Dec 19).
 *
 * Sits right after the provider's name in the player's "what is playing" line,
 * so it is plainly a verdict on the source, not on the film. Quiet until
 * wanted, like the title's search button beside it: it shows only while the
 * player's header does, never takes focus, and never opens anything over the
 * picture. A second press on the same thumb takes the vote back; the other
 * thumb changes it. One vote per provider and title.
 *
 * What a vote does is the main process's business (`viewerStanding.ts`); this
 * only says it, through `onVoted`, in the player's own toast.
 */

export interface SourceVoteProps {
  provider: string;
  /** Anything that identifies the title on this machine. Hashed, never sent. */
  work: string;
  content?: CommunityContentKind;
  onVoted?: (message: string) => void;
}

type Vote = 'up' | 'down' | null;

export const SourceVote: React.FC<SourceVoteProps> = ({ provider, work, content, onVoted }) => {
  const [vote, setVote] = useState<Vote>(null);
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setAvailable(false);
    setVote(null);
    void (async () => {
      const cs = window.cloudstream;
      if (!cs?.setSourceVote || !cs.getSourceRating) return;
      // Incognito and adult content record nothing, so offer nothing.
      const state = await cs.getCommunityState?.();
      if (cancelled || (state?.ok && state.state.paused)) return;
      const current = await cs.getSourceRating(provider, work);
      if (cancelled) return;
      setVote(current?.ok ? current.vote : null);
      setAvailable(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [provider, work]);

  if (!available) return null;

  const press = async (pressed: 'up' | 'down') => {
    const next: Vote = vote === pressed ? null : pressed;
    setBusy(true);
    const result = await window.cloudstream?.setSourceVote?.({ provider, work, vote: next, content });
    setBusy(false);
    if (!result?.ok) {
      if (result?.reason === 'private') setAvailable(false);
      return;
    }
    setVote(result.vote);
    updateViewerStanding(result.standing);
    // Said once, to someone who has just rated: where the switch for sharing is.
    const community = await window.cloudstream?.getCommunityState?.();
    const tellSharing = Boolean(result.vote && community?.ok && community.state.configured && !community.state.settings.asked);
    if (tellSharing) void window.cloudstream?.setCommunitySettings?.({ asked: true });
    onVoted?.(voteMessage(provider, result.vote, result.standing) + (tellSharing ? ' You can share your ratings in Settings, Sources.' : ''));
  };

  return (
    <span className="source-vote" role="group" aria-label={`Rate ${provider} as a source`}>
      <Button
        variant="ambient"
        size="compact"
        iconOnly
        icon={ThumbsUp}
        className="source-vote__btn"
        aria-pressed={vote === 'up'}
        aria-label={vote === 'up' ? `Take back your thumbs up for ${provider}` : `Good source: rate ${provider} up`}
        title={vote === 'up' ? 'Rated up. Press again to take it back.' : `Good source: rate ${provider} up`}
        disabled={busy}
        onClick={() => void press('up')}
      />
      <Button
        variant="ambient"
        size="compact"
        iconOnly
        icon={ThumbsDown}
        className="source-vote__btn source-vote__btn--down"
        aria-pressed={vote === 'down'}
        aria-label={vote === 'down' ? `Take back your thumbs down for ${provider}` : `Wrong or poor source: rate ${provider} down`}
        title={
          vote === 'down'
            ? 'Rated down. Press again to take it back.'
            : `Wrong or poor source: rate ${provider} down. Two or more lower it in your searches.`
        }
        disabled={busy}
        onClick={() => void press('down')}
      />
    </span>
  );
};
