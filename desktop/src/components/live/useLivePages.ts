import { useCallback, useEffect, useRef, useState } from 'react';
import type { LiveKind, LivePage, LiveQuery } from '../../types/live';
import { useSessionState } from '../../utils/useSessionState';
import { firstResults, missingPages, PAGE, withPage, type LiveResults } from './livePages';

/** A name is asked for once the typing pauses; a choice from a menu at once. */
const TYPING_MS = 150;
/** While somebody scrolls, what is in view is asked for this often. */
const SCROLL_MS = 40;
const POLL_MS = 4_000;
const RETURN_MS = 300;
/** Asked for this far around the view, so that a normal scroll meets no gaps. */
const MARGIN = 60;

const LOST = 'The list could not be read.';

export interface LivePages {
  /** The last results there were, also while the next are on their way. */
  results: LiveResults | null;
  /** `results` answer an earlier question. */
  old: boolean;
  /** Nothing could be shown, or the list stops where the connection did. */
  error: string | null;
  retry: () => void;
  /** The list changed while somebody was further down in it. */
  changed: { total: number } | null;
  showChanged: () => void;
  /** Called as the view moves: the places drawn, and whether the list is at its start. */
  onView: (from: number, to: number, atStart: boolean) => void;
}

/** One endless list. `query` null is a list that is not shown. */
export function useLivePages(kind: LiveKind, query: Omit<LiveQuery, 'kind' | 'limit' | 'offset' | 'revision'> | null): LivePages {
  const question = query && JSON.stringify(query);
  const [held, setHeld] = useSessionState<{ question: string; results: LiveResults } | null>(`live.${kind}.results`, null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<LivePage | null>(null);
  const [attempt, setAttempt] = useState(0);

  const newest = useRef({ question, held, stopped: false });
  newest.current = { question, held, stopped: error !== null };
  const view = useRef({ from: 0, to: 0, atStart: true });
  const asking = useRef(new Set<string>());

  const ask = useCallback(
    async (index: number, revision?: string) => {
      const { question: asked } = newest.current;
      if (asked === null) return;
      const tag = `${asked}#${index}#${revision ?? ''}`;
      if (asking.current.has(tag)) return;
      asking.current.add(tag);
      const answer = await window.cloudstream
        ?.getLiveChannels({ kind, ...(JSON.parse(asked) as object), offset: index * PAGE, limit: PAGE, revision })
        .catch(() => undefined);
      asking.current.delete(tag);
      const now = newest.current;
      if (now.question !== asked) return; // something else is asked for by now
      const page = answer?.page;
      if (!page) {
        // A list on screen is not taken away by a poll that failed.
        if (now.held?.question !== asked || revision) setError(answer?.error ?? LOST);
        return;
      }
      setError(null);
      const results = now.held?.question === asked ? now.held.results : null;
      if (results && !revision && results.revision !== page.revision && !view.current.atStart) {
        setFresh(page);
        return;
      }
      setHeld((last) => ({ question: asked, results: last?.question === asked ? withPage(last.results, page) : firstResults(page) }));
    },
    [kind, setHeld]
  );

  /** Asks for what is in view and not there. */
  const fill = useCallback(() => {
    const { held: now, question: asked, stopped } = newest.current;
    if (!now || now.question !== asked || stopped) return;
    const { from, to } = view.current;
    for (const page of missingPages(now.results, from - MARGIN, to + MARGIN)) void ask(page, now.results.revision);
  }, [ask]);

  const settled = held?.question === question;
  const typing = Boolean(query?.text);
  useEffect(() => {
    if (question === null) return;
    setFresh(null);
    setError(null);
    if (settled && attempt === 0) {
      // Come back to: what was there is drawn, and read again once the view has its place.
      // The region, the extensions and the programmes may be others by now.
      fill();
      const again = window.setTimeout(() => void ask(Math.floor(view.current.from / PAGE)), RETURN_MS);
      return () => window.clearTimeout(again);
    }
    const timer = window.setTimeout(() => void ask(0), typing ? TYPING_MS : 0);
    return () => window.clearTimeout(timer);
    // `settled` is read when the question changes; its own change is the answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [question, attempt, ask, fill]);

  // An answer can bring further places into view: a directory that has more.
  useEffect(fill, [held, fill]);

  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null; // Strict mode mounts twice with the same refs.
    },
    []
  );
  const onView = useCallback(
    (from: number, to: number, atStart: boolean) => {
      view.current = { from, to, atStart };
      timer.current ??= window.setTimeout(() => {
        timer.current = null;
        fill();
      }, SCROLL_MS);
    },
    [fill]
  );

  const pending = settled && Boolean(fresh ? fresh.pending : held?.results.about.pending);
  useEffect(() => {
    if (!pending) return;
    const poll = window.setInterval(() => void ask(Math.floor(view.current.from / PAGE)), POLL_MS);
    return () => window.clearInterval(poll);
  }, [pending, ask]);

  return {
    results: held?.results ?? null,
    old: !settled,
    error,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
    changed: fresh,
    showChanged: useCallback(() => {
      setFresh(null);
      view.current = { ...view.current, atStart: true };
      void ask(0);
    }, [ask]),
    onView,
  };
}
