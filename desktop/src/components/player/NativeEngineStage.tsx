import React, { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Captions, Cpu, Loader2, Maximize, RotateCcw, Video, Volume2 } from 'lucide-react';
import type { MpvSnapshot, MpvTrack } from '../../types/mpv';
import type { SourceCapabilityModel } from '../../types/media';
import { addNativeSubtitle } from './addNativeSubtitle';
import { trackMpvViewport } from './mpvViewport';
import { getLanguageFlag } from '../../utils/languageFlag';

/**
 * The player surface for a stream the browser cannot decode.
 *
 * When `media:prepare` answers `NATIVE_MPV` there is no `<video>` element in the
 * picture at all — mpv has the stream, on the GPU, in its own window. What is
 * left in the app is everything a `<video>` would have given us for free and now
 * has to arrive over IPC: the timeline, the buffer, the track lists, and the
 * knowledge that playback ended so the next episode can start.
 *
 * That is why this renders from {@link MpvSnapshot} pushes rather than local
 * state. The engine is the authority on where playback is — it has the decoder's
 * own clock — and a UI keeping its own position would drift against it within a
 * minute and disagree with it after every seek.
 *
 * **Nothing here can start playback from a raw URL.** The `url` prop is whatever
 * `media:prepare` returned, which is the proxied loopback address of a source
 * that has already been inspected. Adding a path that opened an unclassified
 * link would reintroduce PRD-37's original race in a new engine.
 */

interface NativeEngineStageProps {
  /** The prepared playback URL — proxied, inspected, and never a raw provider link. */
  url: string;
  headers?: Record<string, string>;
  title: string;
  onSnapshot: (snapshot: MpvSnapshot) => void;
  videoCovered: boolean;
  capability: SourceCapabilityModel;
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
  /** Position reporting, so watch progress survives a stream we do not render. */
  onProgress?: (positionSeconds: number, durationSeconds: number) => void;
  onEnded?: () => void;
  /** "Play it here instead" — the ffmpeg ladder, forced. */
  onFallbackToBuiltIn?: () => void;
  /** Opens the player's online subtitle search. */
  onFindSubtitles?: () => void;
  onError?: (message: string) => void;
  /**
   * The engine started playing after having reported a failure.
   *
   * Separate from `onPausedChange` because the player must distinguish
   * "playing" from "playing, and the message on screen is now a lie" — only
   * the second one may retire an error panel that some other rung of the
   * ladder raised.
   */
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
  headers,
  title,
  capability,
  startSeconds,
  startProtected,
  audioLanguage,
  initialVolume,
  initialMuted,
  externalSubtitles,
  onProgress,
  onEnded,
  onFallbackToBuiltIn,
  onFindSubtitles,
  onError,
  onRecovered,
}) => {
  const [snapshot, setSnapshot] = useState<MpvSnapshot | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const endedRef = useRef(false);

  const stage = useRef<HTMLDivElement>(null);
  const [embeddedSession, setEmbeddedSession] = useState<string>();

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
    endedRef.current = false;
    setOpenError(null);

    void (async () => {
      const result = await window.cloudstream?.openInNativeEngine({
        url,
        embed: true,
        headers,
        title,
        startSeconds,
        startProtected,
        audioLanguage,
        volume: initialMuted ? 0 : Math.round(initialVolume * 100),
      });
      if (cancelled) return;
      if (!result?.ok) {
        const message = result?.error ?? 'The native playback engine could not be started.';
        setOpenError(message);
        onError?.(message);
        return;
      }
      sessionId = result.sessionId;
      if (result.embedded) setEmbeddedSession(sessionId);
      const snapshotAtOpen = updates;
      const current = await window.cloudstream?.getMpvSnapshot();
      if (current?.snapshot && updates === snapshotAtOpen) accept(current.snapshot);
      /**
       * Subtitles are attached after the load rather than folded into it because
       * there can be several, and `sub-file` names one. The first is selected;
       * the rest sit in the menu.
       */
      for (const subtitle of externalSubtitles ?? []) {
        if (cancelled) break;
        await addNativeSubtitle(subtitle.url, subtitle.name, subtitle.language).catch(() => undefined);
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
  }, [url]);

  // Progress and end-of-file, reported up so the library and next-episode logic
  // behave exactly as they do for a stream we render ourselves.
  const reportSnapshot = useEffectEvent((snapshot: MpvSnapshot) => {
    onSnapshot(snapshot);

    if (snapshot.state === 'error' && snapshot.error) {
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

  const video = capability.metadata?.video;
  const decoderNote = useMemo(() => {
    if (!snapshot || !snapshot.videoCodec) return null;
    const bits = [
      snapshot.width && snapshot.height ? `${snapshot.width}×${snapshot.height}` : null,
      snapshot.videoCodec,
      snapshot.pixelFormat?.includes('10') ? '10-bit' : null,
      snapshot.colorTransfer === 'pq' || snapshot.colorTransfer === 'hlg' ? 'HDR' : null,
      snapshot.audioCodec || null,
      /**
       * The decoder actually chosen, not the setting. `auto-safe` falls back to
       * software without saying so, and that fallback is the first thing worth
       * knowing when someone reports that a 4K file stutters.
       */
      snapshot.hardwareDecoder && snapshot.hardwareDecoder !== 'no'
        ? `${snapshot.hardwareDecoder} (GPU)`
        : 'software decoding',
    ].filter(Boolean);
    return bits.join(' · ');
  }, [snapshot]);

  /**
   * A failed engine renders nothing, and that is the fix rather than an
   * omission.
   *
   * This used to draw its own full-bleed `.player__overlay` *and* report the
   * same failure through `onError`, so `VideoPlayer` drew one too: two
   * translucent black panels stacked, each dimming the other, with two
   * different sentences about a single failure showing through each other. The
   * player owns the error surface now — one message, and every action that
   * might actually help beside it.
   */
  useLayoutEffect(() => {
    if (!embeddedSession || !stage.current) return;
    return trackMpvViewport(stage.current, embeddedSession, videoCovered || Boolean(openError));
  }, [embeddedSession, videoCovered, openError]);

  if (openError) return null;

  return (
    <div ref={stage} className={embeddedSession ? 'native-stage native-stage--embedded' : 'native-stage'}>
      <div className="native-stage__surface">
        {embeddedSession && <div className="native-stage__picture">{loading && <span role="status">Getting video ready…</span>}</div>}
        {!embeddedSession && (loading ? (
          <>
            <Loader2 className="spin" size={36} />
            <p>Opening video…</p>
          </>
        ) : (
          <>
            <Cpu size={34} />
            <p>Video is open in a separate window</p>
          </>
        ))}
        {!embeddedSession && <span className="muted native-stage__detail">
          {decoderNote ??
            (video
              ? `${video.codec.toUpperCase()} ${video.bitDepth > 8 ? `${video.bitDepth}-bit ` : ''}${video.width}×${video.height}`
              : capability.explanation)}
        </span>}
        {!embeddedSession && <span className="muted native-stage__why">
          {/**
           * Why the video is not in this window is the question a viewer will
           * actually have, so it is answered on the surface rather than in a
           * tooltip. Nothing re-encodes here, which is the whole benefit.
           */}
          Use the controls below to pause, seek or change tracks.
        </span>}

        {/*
          Only what the player's own control bar cannot do.

          There used to be a full transport row along the bottom of this stage —
          play, seek, volume, mute, tracks, fullscreen — and it was a duplicate
          of the player's, which already routes every one of those to mpv (see
          `togglePlay`, `seekTo` and the volume effect in `VideoPlayer`). Worse,
          it was *unusable*: `.player__controls` is `z-index: 5` and pinned to
          the bottom, this stage is `z-index: 3`, so the whole row sat underneath
          it, swallowing nothing and receiving no clicks — the reported
          "controls that cannot be clicked". Its overflow is also what produced
          the horizontal scrollbar with nothing to scroll to.

          What is genuinely mpv-only is track selection and fullscreening mpv's
          own window, so that is all that is left, and it sits in the surface
          where nothing covers it.
        */}
        {!loading && (
          <div className="native-stage__tracks">
            {(snapshot?.videoTracks?.length ?? 0) > 1 && (
              <label className="native-stage__field">
                <Video size={13} />
                <select
                  className="native-stage__select"
                  value={snapshot?.selectedVideoId ?? ''}
                  onChange={(event) =>
                    void window.cloudstream?.mpvSetVideoTrack(Number(event.target.value))
                  }
                  aria-label="Video track"
                >
                  {snapshot?.videoTracks.map((track, index) => (
                    <option key={track.id} value={track.id}>
                      {trackLabel(track, index)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(snapshot?.audioTracks.length ?? 0) > 1 && (
              <label className="native-stage__field">
                <Volume2 size={13} />
                <select
                  className="native-stage__select"
                  value={snapshot?.selectedAudioId ?? ''}
                  onChange={(event) =>
                    void window.cloudstream?.mpvSetAudioTrack(Number(event.target.value))
                  }
                  aria-label="Audio track"
                >
                  {snapshot?.audioTracks.map((track, index) => (
                    <option key={track.id} value={track.id}>
                      {trackLabel(track, index)}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {(snapshot?.subtitleTracks.length ?? 0) > 0 && (
              <label className="native-stage__field">
                <Captions size={13} />
                <select
                  className="native-stage__select"
                  value={snapshot?.selectedSubtitleId ?? ''}
                  onChange={(event) =>
                    void window.cloudstream?.mpvSetSubtitleTrack(
                      event.target.value === '' ? null : Number(event.target.value)
                    )
                  }
                  aria-label="Subtitles"
                >
                  <option value="">Subtitles off</option>
                  {snapshot?.subtitleTracks.map((track, index) => {
                    const label = trackLabel(track, index);
                    const flag = getLanguageFlag(track.language || '', track.title || label);
                    const display = flag && flag !== '🌐' ? `${flag} ${label}` : label;
                    return (
                      <option key={track.id} value={track.id}>
                        {display}
                        {track.external ? ' (added)' : ''}
                      </option>
                    );
                  })}
                </select>
              </label>
            )}

            {/*
              Always offered, not only when the stream carries a track: a stream
              with no subtitles is exactly when someone needs to search for one,
              and that search lives in this window, not mpv's. The same panel is
              reachable from mpv's window with `s`.
            */}
            {onFindSubtitles && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onFindSubtitles}
                title="Search subtitles online and load one into the native engine (S in its window)"
              >
                <Captions size={14} /> Find subtitles
              </button>
            )}

            {!embeddedSession && <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() =>
                void window.cloudstream?.mpvSetFullscreen(!(snapshot?.fullscreen ?? false))
              }
              title="Fullscreen the engine's own window"
            >
              <Maximize size={14} /> Fullscreen
            </button>}

            {onFallbackToBuiltIn && !embeddedSession && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={onFallbackToBuiltIn}
                title="Convert this stream and play it inside the app window instead"
              >
                <RotateCcw size={14} /> Play in this window
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
