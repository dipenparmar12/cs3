import React, { useEffect, useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { CommunityContentKind, DownReason } from '../../types/community';
import { Button, Chip } from '../ui';
import './SourceRating.css';

/**
 * "Was this source right?" — a thumbs up or down on one provider for one title
 * (issue #38). Deliberately small and quiet: it never takes focus, never opens
 * by itself over the picture, and goes away once answered.
 *
 * Not mounted yet. The player and the source picker are being changed in
 * another branch; once they land, mount it where a source has been watched for
 * a while or has just been left, for example:
 *
 *   <SourceRating provider={source.provider} work={media.url} content="movie" />
 *
 * `work` is anything that identifies the title on this machine (its URL or an
 * IMDb id). It is hashed before it is stored and never sent.
 */

const REASONS: { id: DownReason; label: string }[] = [
  { id: 'wrong_title', label: 'Wrong title' },
  { id: 'advert', label: 'Advert or clip' },
  { id: 'wrong_language', label: 'Wrong language' },
  { id: 'poor_quality', label: 'Poor quality' },
  { id: 'broken', label: 'Stopped working' },
];

export interface SourceRatingProps {
  provider: string;
  work: string;
  content?: CommunityContentKind;
  /** Called once the vote is recorded, or when it cannot be (already rated, private). */
  onDone?: (vote: 'up' | 'down' | null) => void;
}

type Phase = 'loading' | 'ask' | 'reason' | 'offer' | 'done' | 'hidden';

export const SourceRating: React.FC<SourceRatingProps> = ({ provider, work, content, onDone }) => {
  const [phase, setPhase] = useState<Phase>('loading');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setPhase('loading');
    void window.cloudstream?.getSourceRating?.(provider, work).then((response) => {
      if (cancelled) return;
      setPhase(response?.ok && response.vote ? 'hidden' : 'ask');
    });
    return () => {
      cancelled = true;
    };
  }, [provider, work]);

  const submit = async (vote: 'up' | 'down', reason?: DownReason) => {
    setBusy(true);
    const result = await window.cloudstream?.rateSource?.({ provider, work, vote, reason, content });
    setBusy(false);
    if (!result?.ok) {
      setPhase('hidden');
      onDone?.(null);
      return;
    }
    onDone?.(vote);
    // Offer sharing once, after a first vote, when the build can share and the
    // viewer has never been asked. Never before: a question about sharing
    // ratings means nothing to someone who has not rated anything.
    const state = await window.cloudstream?.getCommunityState?.();
    if (state?.ok && state.state.configured && !state.state.settings.asked && !state.state.paused) {
      setPhase('offer');
    } else {
      setPhase('done');
    }
  };

  const answerOffer = async (share: boolean) => {
    await window.cloudstream?.setCommunitySettings?.({ share, asked: true });
    setPhase('done');
  };

  if (phase === 'loading' || phase === 'hidden') return null;

  if (phase === 'done') {
    return (
      <div className="source-rating source-rating--done" role="status">
        Thanks. Your rating helps order your sources.
      </div>
    );
  }

  if (phase === 'offer') {
    return (
      <div className="source-rating" role="group" aria-label="Share ratings">
        <span className="source-rating__question">Share your ratings to help other viewers?</span>
        <span className="source-rating__hint">
          Only the source and your thumbs, never what you watched. You can change this in Settings.
        </span>
        <div className="source-rating__actions">
          <Button size="compact" onClick={() => void answerOffer(true)}>
            Share
          </Button>
          <Button size="compact" variant="ambient" onClick={() => void answerOffer(false)}>
            Not now
          </Button>
        </div>
      </div>
    );
  }

  if (phase === 'reason') {
    return (
      <div className="source-rating" role="group" aria-label="What was wrong">
        <span className="source-rating__question">What was wrong? (optional)</span>
        <div className="source-rating__actions">
          {REASONS.map((reason) => (
            <Chip key={reason.id} size="compact" disabled={busy} onClick={() => void submit('down', reason.id)}>
              {reason.label}
            </Chip>
          ))}
          <Button size="compact" variant="ambient" disabled={busy} onClick={() => void submit('down')}>
            Skip
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="source-rating" role="group" aria-label={`Rate ${provider}`}>
      <span className="source-rating__question">Was {provider} the right video?</span>
      <div className="source-rating__actions">
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={ThumbsUp}
          aria-label="Yes, it was right"
          disabled={busy}
          onClick={() => void submit('up')}
        />
        <Button
          size="compact"
          variant="ambient"
          iconOnly
          icon={ThumbsDown}
          aria-label="No, something was wrong"
          disabled={busy}
          onClick={() => setPhase('reason')}
        />
      </div>
    </div>
  );
};
