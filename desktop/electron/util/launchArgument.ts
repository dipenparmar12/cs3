import path from 'node:path';
import { SHARE_SCHEME } from '../../src/utils/shareLink.ts';
import { isPlayableFile } from '../../src/utils/mediaContainers.ts';

export interface LaunchArgOptions {
  /**
   * Optional predicate returning true when a resolved path is an existing media
   * folder the user asked to open (e.g. via "Play with CloudStream 3 Desktop").
   * Never invoked for `.` or `..` so dev-mode `electron .` is ignored.
   */
  isMediaDirectory?: (resolvedPath: string) => boolean;
}

/**
 * Every openable item given at launch or via Explorer "Open with" / context
 * menu: one or more videos/audio/playlists, a media folder, `.torrent` files,
 * magnets, or `cloudstream://` share links.
 *
 * Electron's own switches (`--inspect`, etc.) and `.`/`..` dev entry points are
 * skipped. `cwd` resolves relative paths typed in a shell.
 */
export function openablesFromArgv(
  argv: readonly string[],
  cwd: string,
  options: LaunchArgOptions = {}
): string[] {
  const results: string[] = [];
  for (const argument of argv.slice(1)) {
    if (!argument || argument.startsWith('-')) continue;
    if (argument === '.' || argument === '..') continue;
    if (/^magnet:\?/i.test(argument)) {
      results.push(argument);
      continue;
    }
    if (new RegExp(`^${SHARE_SCHEME}://`, 'i').test(argument)) {
      results.push(argument);
      continue;
    }
    if (/^[a-z][a-z0-9+.-]+:\/\//i.test(argument)) continue;
    if (/\.torrent$/i.test(argument) || isPlayableFile(argument)) {
      results.push(path.resolve(cwd, argument));
      continue;
    }
    if (options.isMediaDirectory) {
      const resolved = path.resolve(cwd, argument);
      if (options.isMediaDirectory(resolved)) {
        results.push(resolved);
      }
    }
  }
  return results;
}

/** First openable item from `argv`, or `null`. */
export function openableFromArgv(
  argv: readonly string[],
  cwd: string,
  options?: LaunchArgOptions
): string | null {
  return openablesFromArgv(argv, cwd, options)[0] ?? null;
}
