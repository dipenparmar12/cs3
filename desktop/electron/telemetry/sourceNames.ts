import type { OfficialRepository } from '../officialRepositories.ts';
import { repositoryIdentity } from '../cs3/newRepositories.ts';
import { sourceNamePattern, unlistedSource } from '../../src/types/telemetry.ts';
import type { NamedSource } from './usageCounts.ts';

/**
 * Which sources may be named in usage analytics.
 *
 * A repository that a viewer added by hand can carry their name, their server
 * or their friends' in its address, and an extension from it can be the only
 * copy in the world. So a source is named only when its repository is on a
 * list anyone can read: the app's own catalogue, or the community directory.
 * Everything else is one word, `unlisted`: counted, never named.
 */

const unlisted: NamedSource = Object.freeze({
  repository: unlistedSource, extension: unlistedSource, provider: unlistedSource,
});
/** The repository shown for sources that are part of the app. */
export const builtInSource = 'built-in';

export interface SourceOrigin {
  provider?: string;
  /** The address the repository was added from; absent for a source that is not an extension. */
  repositoryId?: string;
  extensionInternalName?: string;
  version?: number;
}

export interface SourceNamerOptions {
  /** Every public list, read again now and then because the directory grows. */
  repositories: () => readonly Pick<OfficialRepository, 'rawRepoUrl' | 'url' | 'adult' | 'category'>[];
  /** Whether a source of this name ships with the app. */
  isBuiltIn: (name: string) => boolean;
  now?: () => number;
}

const refreshMs = 10 * 60 * 1000;

function safeName(value: string | undefined): string | undefined {
  const name = value?.trim();
  return name && sourceNamePattern.test(name) ? name : undefined;
}

/** `owner/repo` on a Git host, otherwise the address without its scheme. */
function publicName(url: string): string | undefined {
  return safeName(repositoryIdentity(url).replace(/^https?:\/\//, ''));
}

export function createSourceNamer(options: SourceNamerOptions): (origin: SourceOrigin) => NamedSource {
  const now = options.now ?? Date.now;
  let listed = new Set<string>();
  let readAt = -Infinity;

  const isListed = (name: string): boolean => {
    if (now() - readAt > refreshMs) {
      readAt = now();
      listed = new Set();
      for (const repository of options.repositories()) {
        if (repository.adult || repository.category === 'Adult') continue;
        for (const url of [repository.rawRepoUrl, repository.url]) {
          const known = url && publicName(url);
          if (known) listed.add(known);
        }
      }
    }
    return listed.has(name);
  };

  return ({ provider, repositoryId, extensionInternalName, version }) => {
    if (!repositoryId) {
      const name = safeName(provider);
      return name && options.isBuiltIn(name)
        ? { repository: builtInSource, extension: name, provider: name } : unlisted;
    }
    const repository = publicName(repositoryId);
    if (!repository || !isListed(repository)) return unlisted;
    // No extension: the attempt was on the repository itself (its list, an install run).
    const extension = safeName(extensionInternalName) ?? 'none';
    return {
      repository, extension, provider: safeName(provider) ?? extension,
      ...(Number.isSafeInteger(version) && version! >= 0 ? { version } : {}),
    };
  };
}
