import React, { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { MpvCommandResult, MpvExternalAudioTrack, MpvOpenRequest, MpvSnapshot, MpvTrack } from '../../types/mpv';
import { addNativeSubtitle } from './addNativeSubtitle';
import { trackMpvViewport } from './mpvViewport';
import { describeError } from '../../utils/errors';

/** Owns one prepared mpv session and its surface. React controls share the decoder's snapshot. */
interface NativeEngineStageProps {
  /** The prepared playback URL — proxied, inspected, and never a raw provider link. */
  url: string;
  headers?: Record<string, string>;
  title: string;
  /** Widevine or PlayReady: opened by the protected player, not mpv. */
  protection?: MpvOpenRequest['protection'];
  onSnapshot: (snapshot: MpvSnapshot) => void;
  videoCovered: boolean;
  composited: boolean;
  separate: boolean;
  paused?: boolean;
  speed?: number;
  audioTrackId?: number;
  subtitleTrackId?: number | null;
  onEmbedded: (embedded: boolean) => void;
  onPointerActivity: () => void;
  /** Resume point, applied at load so the first frame is already in place. */
  startSeconds?: number;
  /** Privacy has the stream protected: opened paused with no video track. */
  startProtected?: boolean;
  /** The audio language the viewer wants; read once, when the stream opens. */
  audioLanguage?: string;
  initialVolume: number;
  initialMuted: boolean;
  /** Subtitles chosen in the app, attached to the engine as external tracks. */
  externalSubtitles?: Array<{ name: string; url: string; language?: string }>;
  /** Separate audio files supplied by the provider (`ExtractorLink.audioTracks`). */
  externalAudioTracks?: MpvExternalAudioTrack[];
  /** The one of them to show; the rest only join the menu. */
  selectedSubtitle?: string | null;
  /** Position reporting, so watch progress survives a stream we do not render. */
  onProgress?: (positionSeconds: number, durationSeconds: number) => void;
  onEnded?: () => void;
  onError?: (message: string) => void;
  /** mpv could not open the stream at all, so nothing is on screen. */
  onOpenFailed: (message: string) => void;
  /** Clear the error panel once the same session plays again. */
  onRecovered?: () => void;
}

/** mpv gives a track a title, a language, both or neither. All four read badly raw. */
export function trackLabel(track: MpvTrack, index: number): string {
  const parts = [
    track.title,
    track.language && track.language !== 'und' ? track.language.toUpperCase() : null,
    track.channels ? `${track.channels}ch` : null,
    track.codec,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : `Track ${index + 1}`;
}

export const NativeEngineStage: React.FC<NativeEngineStageProps> = ({
  url,
  onSnapshot,
  videoCovered,
  composited,
  headers,
  title,
  protection,
  separate,
  paused,
  speed,
  audioTrackId,
  subtitleTrackId,
  onEmbedded,
  onPointerActivity,
  startSeconds,
  startProtected,
  audioLanguage,
  initialVolume,
  initialMuted,
  externalSubtitles,
  externalAudioTracks,
  selectedSubtitle,
  onProgress,
  onEnded,
  onError,
  onOpenFailed,
  onRecovered,
}) => {
  const [snapshot, setSnapshot] = useState<MpvSnapshot | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const endedRef = useRef(false);

  const stage = useRef<HTMLDivElement>(null);
  const [embeddedSession, setEmbeddedSession] = useState<string>();

  // Read once the file is open: by then the player has chosen one and let go of the last title's.
  const subtitleState = useEffectEvent((url: string) => ({
    offered: Boolean(externalSubtitles?.some((subtitle) => subtitle.url === url)),
    selected: url === selectedSubtitle,
  }));

  useEffect(() => {
    let cancelled = false;
    let sessionId: string | undefined;
    let updates = 0;
    const accept = (next: MpvSnapshot) => {
      if (!cancelled && sessionId && next.sessionId === sessionId && next.url === url) {
        updates++;
        setSnapshot(next);
      }
    };
    const unsubscribe = window.cloudstream?.onMpvUpdate(accept);
    setSnapshot(null);
    setEmbeddedSession(undefined);
    onEmbedded(false);
    endedRef.current = false;
    setOpenError(null);

    void (async () => {
      const result = await window.cloudstream?.openInNativeEngine({
        url,
        embed: !separate,
        protection,
        paused,
        speed,
        muted: initialMuted,
        audioTrackId,
        subtitleTrackId,
        headers,
        title,
        startSeconds,
        startProtected,
        audioLanguage,
        externalAudioTracks,
        volume: Math.round(initialVolume * 100),
      }).catch((error: unknown): MpvCommandResult => ({
        ok: false,
        error: describeError(error),
      }));
      if (cancelled) return;
      if (!result?.ok) {
        const message = result?.error ?? 'The native playback engine could not be started.';
        setOpenError(message);
        onOpenFailed(message);
        return;
      }
      sessionId = result.sessionId;
      if (result.embedded) setEmbeddedSession(sessionId);
      onEmbedded(Boolean(result.embedded));
      const snapshotAtOpen = updates;
      const current = await window.cloudstream?.getMpvSnapshot().catch(() => undefined);
      if (current?.snapshot && updates === snapshotAtOpen) accept(current.snapshot);
      /**
       * Subtitles are attached after the load rather than folded into it because
       * there can be several, and `sub-file` names one. The chosen one is
       * selected; the rest sit in the menu.
       */
      for (const subtitle of externalSubtitles ?? []) {
        if (cancelled) break;
        const { offered, selected } = subtitleState(subtitle.url);
        if (offered) await addNativeSubtitle(subtitle.url, subtitle.name, subtitle.language, selected).catch(() => undefined);
      }
    })();

    return () => {
      cancelled = true;
      unsubscribe?.();
      /**
       * Quit, not merely stopped. mpv renders into its own OS window, so an
       * idle process leaves a blank window floating over the app for every
       * source that is *not* routed here — and for the player being closed.
       * The cost is a cold start on the next file; `MpvEngine` serialises the
       * quit against the open that follows it so the two cannot interleave.
       */
      void window.cloudstream?.mpvStop();
    };
    // Re-opening on a volume change would restart the film.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, separate]);

  // Progress and end-of-file, reported up so the library and next-episode logic
  // behave exactly as they do for a stream we render ourselves.
  const reportSnapshot = useEffectEvent((snapshot: MpvSnapshot) => {
    onSnapshot(snapshot);

    // A late one describes the source before this, which has been left already.
    if (snapshot.state === 'error' && snapshot.error && (!snapshot.url || snapshot.url === url)) {
      setOpenError(snapshot.error);
      onError?.(snapshot.error);
      return;
    }

    /**
     * An engine that is playing has un-failed, and both surfaces have to hear it.
     *
     * This stage renders `null` for as long as `openError` is set (see the
     * comment on that branch), and the player keeps whatever message it was
     * given until something clears it — so a failure on the way to playback left
     * a blank stage under an error panel, over a film mpv had gone on to play.
     * The snapshot's `url` is what was handed to `mpv:open`, so it is checked:
     * a late snapshot describing the *previous* source must not retire this
     * one's failure.
     */
    if (openError && snapshot.url === url && snapshot.state === 'playing') {
      setOpenError(null);
      onRecovered?.();
    }

    if (snapshot.state !== 'loading' && snapshot.state !== 'idle' && snapshot.positionSeconds >= 0) {
      onProgress?.(snapshot.positionSeconds, snapshot.durationSeconds);
    }

    if (snapshot.state === 'ended' && !endedRef.current) {
      endedRef.current = true;
      onEnded?.();
    }
  });
  useEffect(() => {
    if (snapshot?.url === url) reportSnapshot(snapshot);
  }, [snapshot, url]);

  const loading = !snapshot || snapshot.state === 'loading' || snapshot.state === 'buffering';

  const opening = !snapshot || snapshot.state === 'loading';
  useLayoutEffect(() => {
    if (!embeddedSession || !stage.current) return;
    return trackMpvViewport(stage.current, embeddedSession, videoCovered || opening || Boolean(openError), composited);
  }, [embeddedSession, videoCovered, opening, openError, composited]);

  const revealOnPointer = useEffectEvent(onPointerActivity);
  useEffect(() => {
    if (!embeddedSession) return;
    return window.cloudstream?.onMpvPointerActivity(session => {
      if (session === embeddedSession) revealOnPointer();
    });
  }, [embeddedSession]);

  if (openError) return null;
  return (
    <div ref={stage} className={embeddedSession ? 'native-stage native-stage--embedded' : 'native-stage'}>
      {loading ? <span className="native-stage__status" role="status"><Loader2 size={18} className="spin" /> Getting video ready…</span>
        : !embeddedSession ? <span className="native-stage__status" role="status">Playing in a separate window</span> : null}
    </div>
  );
};
