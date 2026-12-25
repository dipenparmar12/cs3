import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { SearchResponse } from '../../types/api';
import type { TorrentResult } from '../../types/torrent';
import type { DownloadRequestResult, DownloadTask } from '../../types/download';
import type { PlaybackSnapshot, SourceExpansion } from '../../../electron/playbackSession';
import type { PlaybackSessionRequest } from '../../views/DetailView';
import { SourcePicker, type SourcePickerData } from '../SourcePicker';
import { buildDownloadTask } from '../../utils/downloadIdentity';
import { selectedProviderOf } from '../../utils/sourceFilter';

/**
 * A card's Ready mark, pressed: the title's sources, over the screen it is on.
 *
 * The mark says the cache can list this title's sources without asking
 * anyone (`electron/cs3/cacheServe.ts`), so the list it opens is the details
 * page's own picker, fed by the same discovery session, with no page in
 * between (PRD "Search Catalogue Reliability", §3). A pick hands that session
 * to the player, as the details page does, so nothing is searched twice.
 *
 * Offered through context rather than a prop on every grid: a Ready card can
 * be on the search screen, Home or the library, and each would otherwise
 * thread one more callback through two or three components to reach it.
 */
type OpenSources = (item: SearchResponse) => void;

const QuickSourcesContext = createContext<OpenSources | null>(null);

/** The opener, or `null` where no provider is mounted (the card then has no button). */
export function useQuickSources(): OpenSources | null {
  return useContext(QuickSourcesContext);
}

interface QuickSourcesProviderProps {
  children: React.ReactNode;
  onStartSession: (context: PlaybackSessionRequest, existing?: PlaybackSnapshot) => void;
  onEnqueueDownload: (task: DownloadTask) => Promise<DownloadRequestResult>;
}

export const QuickSourcesProvider: React.FC<QuickSourcesProviderProps> = ({
  children,
  onStartSession,
  onEnqueueDownload,
}) => {
  const [item, setItem] = useState<SearchResponse | null>(null);
  const [snapshot, setSnapshot] = useState<PlaybackSnapshot | null>(null);
  const [error, setError] = useState<string | undefined>();
  const [notice, setNotice] = useState<string | undefined>();
  const [starting, setStarting] = useState(false);
  const sessionRef = useRef<string | null>(null);
  const generation = useRef(0);
  /** Snapshots that arrive before the invoke resolves with their session's id. */
  const buffered = useRef(new Map<string, PlaybackSnapshot>());

  useEffect(() => {
    const dispose = window.cloudstream?.onPlaybackUpdate((update) => {
      buffered.current.set(update.sessionId, update);
      if (buffered.current.size > 8) buffered.current.delete(buffered.current.keys().next().value as string);
      if (update.sessionId === sessionRef.current) setSnapshot(update);
    });
    return () => {
      dispose?.();
    };
  }, []);

  /** Ends the running list's session, unless the player has taken it over. */
  const release = useCallback(() => {
    generation.current++;
    const id = sessionRef.current;
    sessionRef.current = null;
    if (id) void window.cloudstream?.stopPlayback(id, true);
  }, []);

  const request = useCallback(
    (target: SearchResponse) => ({ mediaUrl: target.url, titleOverride: target.name }),
    []
  );

  const start = useCallback(
    async (target: SearchResponse, options: { refresh?: boolean } = {}) => {
      if (!window.cloudstream) return;
      release();
      const mine = generation.current;
      setSnapshot(null);
      setError(undefined);
      const response = await window.cloudstream.startSourceDiscovery(
        request(target),
        target.name,
        undefined,
        { bypassCache: options.refresh }
      );
      if (mine !== generation.current) {
        if (response.snapshot) void window.cloudstream.stopPlayback(response.snapshot.sessionId, true);
        return;
      }
      if (!response.ok || !response.snapshot) {
        setError(response.error ?? 'Could not list the sources.');
        return;
      }
      const id = response.snapshot.sessionId;
      sessionRef.current = id;
      setSnapshot(buffered.current.get(id) ?? response.snapshot);
    },
    [release, request]
  );

  const open = useCallback<OpenSources>(
    (target) => {
      setItem(target);
      setNotice(undefined);
      void start(target);
    },
    [start]
  );

  const close = useCallback(() => {
    release();
    setItem(null);
    setSnapshot(null);
    setError(undefined);
    setNotice(undefined);
  }, [release]);

  // Nothing is left running when the app goes away.
  useEffect(() => release, [release]);

  const play = useCallback(
    async (source: TorrentResult, options?: { failover?: boolean }) => {
      const id = sessionRef.current;
      if (!window.cloudstream || !item || !id) return;
      setStarting(true);
      try {
        const answer = await window.cloudstream.playbackSelectSource(id, source.infoHash, options);
        if (sessionRef.current !== id) return;
        if (!answer.ok || !answer.snapshot?.handle || answer.snapshot.phase !== 'playing') {
          setNotice(answer.snapshot?.error ?? answer.error ?? 'Could not start this source.');
          return;
        }
        let existing = buffered.current.get(id) ?? answer.snapshot;
        if (existing.phase !== 'playing') existing = answer.snapshot;
        // The player owns the session now; closing the list must not stop it.
        sessionRef.current = null;
        setItem(null);
        setSnapshot(null);
        onStartSession(
          {
            request: request(item),
            title: item.name,
            originalTitle: item.originalTitle,
            providerProvenance: item.apiName ? { provider: item.apiName } : undefined,
            progress: { mediaUrl: item.url, year: item.year, posterUrl: item.posterUrl },
          },
          existing
        );
      } finally {
        setStarting(false);
      }
    },
    [item, onStartSession, request]
  );

  const download = useCallback(
    (source: TorrentResult) => {
      if (!item) return;
      const task = buildDownloadTask(source, {
        title: item.name,
        parentTitle: item.name,
        mediaUrl: item.url,
        parentMediaUrl: item.url,
        providerName: item.apiName || source.providerName || source.indexerName,
        posterUrl: item.posterUrl,
        mediaType: item.type,
        year: item.year,
        originalTitle: item.originalTitle,
        fallbackUrl: undefined,
      });
      if (!task) {
        setNotice('That source carries no address to download from.');
        return;
      }
      void onEnqueueDownload(task).then((result) => {
        setNotice(result?.message ?? `Added “${item.name}” to downloads.`);
      });
    },
    [item, onEnqueueDownload]
  );

  const refresh = useCallback(
    async (widen: boolean | SourceExpansion = false, origin?: string, removeOnly = false) => {
      const id = sessionRef.current;
      if (!window.cloudstream || !id) {
        if (item) void start(item, { refresh: true });
        return;
      }
      const answer = await window.cloudstream.playbackRefreshSources(id, widen, origin, removeOnly);
      if (sessionRef.current === id && !answer?.ok) setNotice(answer?.error ?? 'Could not search for more sources.');
    },
    [item, start]
  );

  const data: SourcePickerData | null = snapshot
    ? {
        sources: snapshot.sources,
        sourceStates: snapshot.sourceStates,
        filtered: [],
        indexerOutcomes: [],
        emptyReason: snapshot.searchDone ? snapshot.emptyReason : undefined,
        diagnosis: snapshot.searchDone ? snapshot.diagnosis : undefined,
        query: { title: snapshot.title },
        staleSources: snapshot.staleSources,
      }
    : null;

  const value = useMemo(() => open, [open]);

  return (
    <QuickSourcesContext.Provider value={value}>
      {children}
      {item && (
        <SourcePicker
          isOpen
          isLoading={starting}
          data={data}
          error={error}
          contextLabel={`${item.name}${item.year ? ` (${item.year})` : ''}`}
          searching={!error && !snapshot?.searchDone}
          searched={snapshot?.searched ?? 0}
          totalSources={snapshot?.totalIndexers ?? 0}
          cancelled={snapshot?.searchCancelled ?? false}
          onClose={close}
          onPlay={(source, options) => void play(source, options)}
          onDownload={download}
          onRetry={() => void refresh(false)}
          onRefreshOrigin={(origin) => void refresh(false, origin)}
          onRemoveOrigin={(origin) => void refresh(false, origin, true)}
          refreshingOrigin={snapshot?.refreshingOrigin}
          leadOrigin={selectedProviderOf(item.url)}
          notice={notice}
          onWiden={(count) => void refresh(count ?? true)}
          walk={snapshot?.walk}
          goal={snapshot?.goal}
          canWiden={snapshot?.canWiden ?? false}
          widened={snapshot?.widened ?? false}
          onCancelSearch={() => {
            if (sessionRef.current) void window.cloudstream?.playbackCancelSourceSearch(sessionRef.current);
          }}
        />
      )}
    </QuickSourcesContext.Provider>
  );
};
