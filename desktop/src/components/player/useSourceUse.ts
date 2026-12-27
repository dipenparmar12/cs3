import { useCallback, useEffect, useRef } from 'react';
import type { CommunityContentKind, ImplicitSignal } from '../../types/community';
import { leftEarly, nowWatched, type SourceUse } from './sourceUse.ts';

const TICK_SECONDS = 5;

/**
 * Tells the main process how a source was used. That keeps it only while the
 * viewer shares their ratings, and never in Incognito (`communityFeedback.ts`).
 * Answers with what to call when the source turned out to be something else.
 */
export function useSourceUse(input: {
  /** Absent for a file, a torrent indexer, or while a source is being looked for. */
  provider?: string;
  work: string;
  streamUrl: string;
  playing: boolean;
  content: CommunityContentKind;
}): () => void {
  const { provider, work, streamUrl, playing } = input;
  const use = useRef<SourceUse | null>(null);
  const content = useRef(input.content);
  content.current = input.content;

  const tell = useCallback((about: string, signal: ImplicitSignal) => {
    void window.cloudstream?.observeSourceUse?.(about, signal, content.current);
  }, []);

  useEffect(() => {
    if (!provider || !streamUrl || use.current?.streamUrl === streamUrl) return;
    if (use.current && leftEarly(use.current, { provider, work })) tell(use.current.provider, 'abandoned');
    use.current = { provider, work, streamUrl, seconds: 0 };
  }, [provider, work, streamUrl, tell]);

  useEffect(() => {
    if (!playing) return;
    const timer = window.setInterval(() => {
      const now = use.current;
      if (!now) return;
      const before = now.seconds;
      now.seconds += TICK_SECONDS;
      if (nowWatched(before, now.seconds)) tell(now.provider, 'engaged');
    }, TICK_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, [playing, tell]);

  return useCallback(() => {
    if (use.current) tell(use.current.provider, 'clip');
  }, [tell]);
}
