import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin';

export type ExcludedEntityKind = 'repository' | 'extension' | 'provider';
/** `default-off`: a video platform the viewer has not turned on (`utils/defaultOff.ts`). */
export type ExcludedReason = 'disabled' | 'uninstalled' | 'bulk-excluded' | 'removed' | 'default-off' | 'language';

/** Whose choice a row is. Only the viewer's own count as what they excluded. */
export type ExcludedGroup = 'yours' | 'language' | 'default-off';
export const excludedGroup = (entry: ExcludedEntry): ExcludedGroup =>
  entry.reason === 'language' || entry.reason === 'default-off' ? entry.reason : 'yours';

export interface ExcludedEntry {
  key: string;
  entityKind: ExcludedEntityKind;
  reason: ExcludedReason;
  appliesTo: string;
  id: string;
  name: string;
  parent?: string;
  plugin?: SitePlugin;
  repositoryUrl?: string;
}

export function buildExcludedEntries(input: {
  tree: readonly ProviderTreeRepository[];
  uninstalledExtensions: readonly string[];
  bulkExcludedExtensions: readonly string[];
  /** Turned off by setup because they speak none of the chosen languages. */
  languageOffExtensions?: readonly string[];
  removedRepositories?: readonly string[];
  catalogListings?: ReadonlyMap<string, SitePlugin[] | null>;
  repositoryNames?: ReadonlyMap<string, string>;
}): ExcludedEntry[] {
  const entries: ExcludedEntry[] = [];
  const installedSet = new Set<string>();
  const languageOff = new Set(input.languageOffExtensions ?? []);

  for (const url of input.removedRepositories ?? []) {
    entries.push({
      key: `removed:${url}`,
      entityKind: 'repository',
      reason: 'removed',
      appliesTo: 'Automatic adding',
      id: url,
      name: input.repositoryNames?.get(url) ?? url,
      repositoryUrl: url,
    });
  }

  for (const repo of input.tree) {
    if (repo.enabled === false) {
      const repoId = repo.id || repo.url || repo.name || '';
      entries.push({
        key: `repo:${repoId}`,
        entityKind: 'repository',
        reason: 'disabled',
        appliesTo: 'Search, activation & bulk install',
        id: repoId,
        name: repo.name || repo.url || repoId,
        parent: repo.url,
      });
    }
    for (const ext of repo.extensions) {
      installedSet.add(ext.internalName);
      if (ext.enabled === false) {
        entries.push({
          key: `ext:${ext.internalName}`,
          entityKind: 'extension',
          reason: ext.defaultOff ? 'default-off' : languageOff.has(ext.internalName) ? 'language' : 'disabled',
          appliesTo: 'Search, activation & bulk install',
          id: ext.internalName,
          name: ext.name || ext.internalName,
          parent: repo.name,
        });
      }
      for (const prov of ext.providers) {
        // A video-platform extension's providers come and go with it: one row, not one per provider.
        if (prov.enabled === false && !(ext.defaultOff && prov.defaultOff)) {
          entries.push({
            key: `prov:${prov.name}`,
            entityKind: 'provider',
            reason: prov.defaultOff ? 'default-off' : 'disabled',
            appliesTo: 'Search & playback',
            id: prov.name,
            name: prov.name,
            parent: `${ext.name || ext.internalName} · ${repo.name}`,
          });
        }
      }
    }
  }

  // Index known catalogue plugins by internalName so uninstalled / bulk-excluded
  // rows can display their human-readable name, parent repository, and Reinstall action.
  const catalogByInternalName = new Map<string, { plugin: SitePlugin; repoUrl: string; repoName?: string }>();
  if (input.catalogListings) {
    for (const [repoUrl, plugins] of input.catalogListings.entries()) {
      if (!plugins) continue;
      const repoName = input.repositoryNames?.get(repoUrl);
      for (const plugin of plugins) {
        if (!catalogByInternalName.has(plugin.internalName)) {
          catalogByInternalName.set(plugin.internalName, { plugin, repoUrl, repoName });
        }
      }
    }
  }

  const seenUninstalled = new Set<string>();
  for (const internalName of input.uninstalledExtensions) {
    if (!internalName || installedSet.has(internalName) || seenUninstalled.has(internalName)) continue;
    seenUninstalled.add(internalName);
    const known = catalogByInternalName.get(internalName);
    entries.push({
      key: `uninstalled:${internalName}`,
      entityKind: 'extension',
      reason: 'uninstalled',
      appliesTo: 'Bulk install',
      id: internalName,
      name: known?.plugin.name || internalName,
      parent: known?.repoName ?? known?.repoUrl,
      plugin: known?.plugin,
      repositoryUrl: known?.repoUrl,
    });
  }

  const seenBulk = new Set<string>();
  for (const internalName of input.bulkExcludedExtensions) {
    if (!internalName || installedSet.has(internalName) || seenBulk.has(internalName)) continue;
    seenBulk.add(internalName);
    const known = catalogByInternalName.get(internalName);
    entries.push({
      key: `bulk:${internalName}`,
      entityKind: 'extension',
      reason: 'bulk-excluded',
      appliesTo: 'Bulk install',
      id: internalName,
      name: known?.plugin.name || internalName,
      parent: known?.repoName ?? known?.repoUrl,
      plugin: known?.plugin,
      repositoryUrl: known?.repoUrl,
    });
  }

  return entries;
}
