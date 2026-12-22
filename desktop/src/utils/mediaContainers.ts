/**
 * File extensions CloudStream treats as video, in one place.
 *
 * Issue #64 ("Legacy and uncommon container detection"): the torrent file
 * picker, the download name and the resume check each kept their own list, and
 * they disagreed. A `.3gp` was the feature in a torrent but downloaded as
 * `.mp4`; a `.vob` or `.ogv` could not be resumed safely. Both players read
 * every container here through FFmpeg, so the lists only decide which file is
 * the video and what to call it on disk.
 *
 * Disc images (`.iso`) are left out on purpose: they are not playable as a
 * file here, and treating one as the feature would pick a file nothing opens.
 * Lower case, no dot.
 *
 * With {@link AUDIO_EXTENSIONS} it is also what the player opens from disk: the
 * open dialog, a dropped file, a file given at start, the local file server and
 * Windows' list of players all read these.
 */
export const VIDEO_CONTAINER_EXTENSIONS: readonly string[] = [
  // Common
  'mp4', 'm4v', 'mkv', 'webm', 'mov', 'avi', 'ts', 'm2ts', 'mts',
  // Older or regional
  'wmv', 'asf', 'flv', 'f4v', 'mpg', 'mpeg', 'vob', 'ogv', 'ogm', '3gp', '3g2', 'divx',
  // Uncommon but still found in old releases and archives
  'rm', 'rmvb', 'mxf', 'nut', 'm2v',
];

const KNOWN = new Set(VIDEO_CONTAINER_EXTENSIONS);

/**
 * The video container a file name or URL ends in, lower case and without the
 * dot, or null. A query string or fragment is ignored, because signed URLs put
 * the extension before `?Expires=…`.
 */
export function videoContainerOf(nameOrUrl: string): string | null {
  const withoutQuery = nameOrUrl.split(/[?#]/)[0];
  const match = /\.([a-z0-9]{2,5})$/i.exec(withoutQuery);
  if (!match) return null;
  const extension = match[1].toLowerCase();
  return KNOWN.has(extension) ? extension : null;
}

/** Audio files the player opens from disk. */
export const AUDIO_EXTENSIONS: readonly string[] = [
  'mp3', 'm4a', 'm4b', 'aac', 'flac', 'opus', 'ogg', 'oga', 'wav', 'mka', 'wma', 'ac3', 'eac3', 'dts', 'thd',
  'ape', 'wv', 'amr', 'dsf', 'dff', 'aiff',
];

const PLAYABLE = new Set([...VIDEO_CONTAINER_EXTENSIONS, ...AUDIO_EXTENSIONS]);

export function extensionOf(filePath: string): string {
  const name = filePath.split(/[\\/]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

/** A video or audio file, by its name. */
export function isPlayableFile(filePath: string): boolean {
  return PLAYABLE.has(extensionOf(filePath));
}
