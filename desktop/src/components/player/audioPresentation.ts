/**
 * Whether the player should look like a music player: a station, or a stream
 * that turned out to hold no picture. A picture, once there is one, wins over
 * what was expected.
 */
export function listensOnly(input: {
  /** `<video>.videoWidth` once the stream has loaded; null before. */
  videoWidth: number | null;
  /** What the probe read, once it has. */
  metadata?: { video: unknown; audio: readonly unknown[] } | null;
  transport?: string;
  /** The answer so far, kept while nothing says otherwise. It starts as "a station was asked for". */
  was: boolean;
}): boolean {
  const { videoWidth, metadata, transport, was } = input;
  if (videoWidth !== null) return videoWidth === 0;
  if (metadata?.video) return false;
  // A playlist's picture is not always listed before it plays; a file's is.
  if (transport === 'progressive' && metadata?.audio.length) return true;
  return was;
}
