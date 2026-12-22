import path from 'node:path';
import { SHARE_SCHEME } from '../../src/utils/shareLink.ts';
import { isPlayableFile } from '../../src/utils/mediaContainers.ts';

/**
 * What the app was asked to open at start: a video, a `.torrent`, a magnet or a
 * share link, from the command line, a file association or "Open with".
 *
 * Windows passes all of them as ordinary `argv` entries, so this is one scan.
 * Electron's own switches are skipped: `--inspect` and the rest are not files,
 * and a naive "last argument" read opens whatever flag the launcher happened to
 * append. `cwd` is where the command was typed, for a name without a folder.
 */
export function openableFromArgv(argv: readonly string[], cwd: string): string | null {
  for (const argument of argv.slice(1)) {
    if (argument.startsWith('-')) continue;
    if (/^magnet:\?/i.test(argument)) return argument;
    if (new RegExp(`^${SHARE_SCHEME}://`, 'i').test(argument)) return argument;
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(argument)) continue;
    if (/\.torrent$/i.test(argument) || isPlayableFile(argument)) return path.resolve(cwd, argument);
  }
  return null;
}
