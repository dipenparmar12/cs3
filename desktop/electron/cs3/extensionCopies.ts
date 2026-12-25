/**
 * Which copy of an extension to install when several repositories list it.
 *
 * Measured on the live catalogue, 2026-12-25: of 2,960 entries 1,167 are an
 * extension that another repository lists too. Taking the first one listed
 * meant a file its publisher no longer has for 82 extensions (another
 * repository had one that downloads for 31 of them), and an older version for
 * 161, which then asked for an update seconds after they were installed.
 *
 * So: the newest that its maker does not mark as not working, the asked or
 * first-listed one winning a tie, and the next one when that cannot be had.
 * Pure (`extensionCopies.test.mts`).
 */
import type { SitePlugin } from '../../src/types/plugin.ts';

export interface ExtensionCopy {
  plugin: SitePlugin;
  /** The address its list was read from, which the extension is filed under. */
  repositoryUrl: string;
}

/** The maker's own mark for "not working" (`status: 0`). */
export const isMarkedDown = (plugin: SitePlugin): boolean => Number(plugin.status) === 0;

const versionOf = (plugin: SitePlugin): number => {
  const version = Number(plugin.version ?? 0);
  return Number.isFinite(version) ? version : 0;
};

/**
 * The published file an entry stands for. A new version, another hash or
 * another address is another file, and a failure says nothing about it.
 */
export const buildOf = (plugin: Pick<SitePlugin, 'version' | 'url' | 'fileHash'>): string =>
  [plugin.version ?? '', (plugin.fileHash ?? '').replace(/^sha256-/i, '').toLowerCase(), plugin.url ?? ''].join('|');

/** Best first: working before marked down, then newest, then as given. The same file listed twice is one copy. */
export function rankCopies(copies: readonly ExtensionCopy[]): ExtensionCopy[] {
  const seen = new Set<string>();
  return copies
    .filter(({ plugin }) => {
      if (!plugin.url) return false;
      const build = buildOf(plugin);
      if (seen.has(build)) return false;
      seen.add(build);
      return true;
    })
    .map((copy, index) => ({ copy, index }))
    .sort(
      (a, b) =>
        Number(isMarkedDown(a.copy.plugin)) - Number(isMarkedDown(b.copy.plugin)) ||
        versionOf(b.copy.plugin) - versionOf(a.copy.plugin) ||
        a.index - b.index
    )
    .map(({ copy }) => copy);
}

/**
 * The order an install tries them in. One the viewer pressed starts with what
 * they pressed; a run on many starts with the best. One marked down is only
 * ever tried when it was asked for by itself.
 */
export function copiesToTry(
  asked: ExtensionCopy,
  others: readonly ExtensionCopy[],
  options: { newestFirst: boolean; limit?: number }
): ExtensionCopy[] {
  const ranked = rankCopies([asked, ...others]);
  const rest = ranked.filter(({ plugin }) => !isMarkedDown(plugin));
  const ordered = options.newestFirst
    ? rest
    : [asked, ...rest.filter(({ plugin }) => buildOf(plugin) !== buildOf(asked.plugin))];
  // Marked down everywhere, and still asked for.
  return (ordered.length > 0 ? ordered : [asked]).slice(0, options.limit ?? MAX_COPIES);
}

/** A guard: no extension is listed by this many repositories. */
const MAX_COPIES = 12;
