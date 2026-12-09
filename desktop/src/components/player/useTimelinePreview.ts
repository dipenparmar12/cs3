import Hls from 'hls.js';
import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Frame previews for the seek bar, of the kind YouTube shows on hover.
 *
 * There is no thumbnail sprite to fetch here — streams come from arbitrary
 * providers and torrents — so frames are decoded locally from a second, hidden
 * video element that seeks independently of the one being watched. Driving the
 * visible element would yank playback around under the user's cursor.
 *
 * Three things keep that affordable:
 *
 * - **Bucketing.** Requests snap to a coarse time grid, so sweeping across the
 *   bar reuses frames instead of decoding one per pixel.
 * - **One seek in flight.** A seek issued while another is pending replaces it,
 *   rather than queueing a backlog the user has already scrubbed past.
 * - **A cache**, since scrubbing back and forth revisits the same buckets.
 *
 * For torrent-backed playback there is a further constraint: seeking into a
 * region that has not been downloaded stalls rather than returning a frame.
 * `availableFraction` bounds previews to what actually exists on disk.
 */

interface Options {
  streamUrl: string;
  mimeType: string;
  duration: number;
  /** 0–1 fraction of the file available locally; 1 for direct HTTP sources. */
  availableFraction?: number;
  enabled?: boolean;
}

/** Seconds per cache bucket. Coarse enough to be cheap, fine enough to be useful. */
const BUCKET_SECONDS = 10;
const THUMB_WIDTH = 208;
const MAX_CACHED_FRAMES = 60;

export function useTimelinePreview({
  streamUrl,
  mimeType,
  duration,
  availableFraction = 1,
  enabled = true,
}: Options) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const cacheRef = useRef<Map<number, string>>(new Map());
  const pendingRef = useRef<number | null>(null);
  const seekingRef = useRef(false);
  const readyRef = useRef(false);

  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // --- frame capture -------------------------------------------------------

  const capture = useCallback((bucket: number) => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA || !video.videoWidth) return null;

    const ratio = video.videoHeight / video.videoWidth;
    canvas.width = THUMB_WIDTH;
    canvas.height = Math.round(THUMB_WIDTH * ratio) || 117;

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    let image: string;
    try {
      image = canvas.toDataURL('image/jpeg', 0.6);
    } catch {
      // A cross-origin source without permissive CORS taints the canvas and
      // makes export throw. Previews are optional, so give up quietly rather
      // than surfacing an error over a working player.
      return null;
    }

    const cache = cacheRef.current;
    cache.set(bucket, image);
    if (cache.size > MAX_CACHED_FRAMES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    return image;
  }, []);

  const runSeek = useCallback(
    (bucket: number) => {
      const video = videoRef.current;
      if (!video || !readyRef.current) return;

      seekingRef.current = true;
      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        if (videoRef.current !== video) return;
        const image = capture(bucket);
        seekingRef.current = false;

        // Only paint if this is still the bucket the pointer is over; the user
        // may have moved on while the seek completed.
        if (pendingRef.current === bucket) {
          setPreviewImage(image);
          pendingRef.current = null;
        } else if (pendingRef.current !== null) {
          runSeek(pendingRef.current);
        }
      };

      video.addEventListener('seeked', onSeeked);
      try {
        video.currentTime = bucket;
      } catch {
        video.removeEventListener('seeked', onSeeked);
        seekingRef.current = false;
      }
    },
    [capture]
  );

  // --- hidden decoder ------------------------------------------------------

  useEffect(() => {
    if (!enabled || !streamUrl) return;

    const video = document.createElement('video');
    video.preload = 'auto';
    video.muted = true;
    video.crossOrigin = 'anonymous';
    video.playsInline = true;
    videoRef.current = video;
    canvasRef.current = document.createElement('canvas');

    const cache = cacheRef.current;
    cache.clear();
    readyRef.current = false;
    setPreviewImage(null);

    let hls: Hls | null = null;
    const isHls = /\.m3u8(\?|$)/i.test(streamUrl) || mimeType === 'application/x-mpegURL';

    if (isHls && Hls.isSupported()) {
      // Pin the preview decoder to the smallest rendition. Thumbnails are 208px
      // wide; fetching 1080p segments to shrink them would compete for the same
      // bandwidth the stream itself needs.
      hls = new Hls({ startLevel: 0, capLevelToPlayerSize: false, maxBufferLength: 4 });
      hls.loadSource(streamUrl);
      hls.attachMedia(video);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (hls) hls.currentLevel = 0;
      });
    } else {
      video.src = streamUrl;
    }

    const onReady = () => {
      readyRef.current = true;
      if (pendingRef.current !== null && !seekingRef.current) runSeek(pendingRef.current);
    };
    video.addEventListener('loadeddata', onReady);

    return () => {
      video.removeEventListener('loadeddata', onReady);
      hls?.destroy();
      video.removeAttribute('src');
      video.load();
      videoRef.current = null;
      canvasRef.current = null;
      cache.clear();
      pendingRef.current = null;
      seekingRef.current = false;
    };
  }, [streamUrl, mimeType, enabled, runSeek]);

  /** Called as the pointer moves along the seek bar. */
  const requestPreview = useCallback(
    (time: number) => {
      if (!enabled || !duration || !Number.isFinite(time)) return;

      // Refuse positions the torrent has not downloaded: seeking there stalls
      // the decoder and returns nothing anyway.
      if (availableFraction < 1 && time > duration * availableFraction) {
        pendingRef.current = null;
        setPreviewImage(null);
        return;
      }

      const bucket = Math.max(0, Math.floor(time / BUCKET_SECONDS) * BUCKET_SECONDS);
      const cached = cacheRef.current.get(bucket);
      if (cached) {
        setPreviewImage(cached);
        pendingRef.current = null;
        return;
      }

      if (pendingRef.current === bucket) return;
      pendingRef.current = bucket;
      setPreviewImage(null);
      if (!seekingRef.current) runSeek(bucket);
    },
    [enabled, duration, availableFraction, runSeek]
  );

  const clearPreview = useCallback(() => {
    pendingRef.current = null;
    setPreviewImage(null);
  }, []);

  return { previewImage, requestPreview, clearPreview };
}
