import { useEffect, useState } from 'react';
import type { LiveChannel, LiveKind } from '../../types/live';

const TYPING_MS = 150;
/** In all; a kind with few leaves its room to the other. */
const ROWS = 8;

/** Channels and stations for the box under a film screen, as they are typed. */
export function useLiveSuggestions(text: string, kinds: readonly LiveKind[]): { channels: LiveChannel[]; loading: boolean } {
  const words = text.trim();
  const question = words && kinds.length > 0 ? JSON.stringify([words, kinds]) : '';
  const [answer, setAnswer] = useState<{ question: string; channels: LiveChannel[] }>({ question: '', channels: [] });

  useEffect(() => {
    if (!question) return;
    let left = false;
    const timer = window.setTimeout(async () => {
      const [asked, of] = JSON.parse(question) as [string, LiveKind[]];
      const pages = await Promise.all(
        of.map((kind) => window.cloudstream?.getLiveChannels({ kind, text: asked, limit: ROWS }).catch(() => undefined))
      );
      const [first = [], second = []] = pages.map((answered) => answered?.page?.channels ?? []);
      const lead = first.slice(0, Math.max(ROWS / 2, ROWS - second.length));
      if (!left) setAnswer({ question, channels: [...lead, ...second.slice(0, ROWS - lead.length)] });
    }, TYPING_MS);
    return () => {
      left = true;
      window.clearTimeout(timer);
    };
  }, [question]);

  // The last rows stay until the next are there; without a question there are none.
  return { channels: question ? answer.channels : [], loading: question !== '' && answer.question !== question };
}
