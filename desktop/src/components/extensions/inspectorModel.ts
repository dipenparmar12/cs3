import type {
  ProviderTreeExtension,
  ProviderTreeProvider,
  SitePlugin,
} from '../../types/plugin.ts';
import type { InventoryRepositoryRow, InventorySnapshot } from './inventoryView.ts';

/**
 * What the inspector currently shows. Identities are stable keys already used
 * by the inventory: repository key, extension internal name and registered
 * provider name. The inspector never finds a relative by copying its display
 * name into the search box.
 */
export type InspectorTarget =
  | { kind: 'repository'; repoKey: string }
  | { kind: 'extension'; repoKey: string; extensionInternalName: string }
  | { kind: 'provider'; repoKey: string; extensionInternalName: string; providerName: string };

export interface InspectorTrailStep {
  kind: InspectorTarget['kind'];
  label: string;
  target: InspectorTarget;
}

export interface ResolvedExtension {
  internalName: string;
  name: string;
  installed: boolean;
  /** Present when the extension is installed in the provider tree. */
  extension?: ProviderTreeExtension;
  /** Present when the repository's stored listing knows the extension. */
  plugin?: SitePlugin;
  providers: ProviderTreeProvider[];
}

export interface InspectorResolution {
  target: InspectorTarget;
  repository: InventoryRepositoryRow;
  extension?: ResolvedExtension;
  provider?: ProviderTreeProvider;
  trail: InspectorTrailStep[];
  /** Set when the target points below a part that is no longer present. */
  missing?: 'extension' | 'provider';
}

export function repositoryTarget(repoKey: string): InspectorTarget {
  return { kind: 'repository', repoKey };
}

export function extensionTarget(repoKey: string, extensionInternalName: string): InspectorTarget {
  return { kind: 'extension', repoKey, extensionInternalName };
}

export function providerTarget(
  repoKey: string,
  extensionInternalName: string,
  providerName: string
): InspectorTarget {
  return { kind: 'provider', repoKey, extensionInternalName, providerName };
}

export function targetKey(target: InspectorTarget): string {
  if (target.kind === 'repository') return `repo:${target.repoKey}`;
  if (target.kind === 'extension') {
    return `ext:${target.repoKey}:${target.extensionInternalName}`;
  }
  return `prov:${target.repoKey}:${target.extensionInternalName}:${target.providerName}`;
}

export function sameTarget(a: InspectorTarget | null | undefined, b: InspectorTarget | null | undefined): boolean {
  if (!a || !b) return false;
  return targetKey(a) === targetKey(b);
}

export interface InspectorHistory {
  entries: InspectorTarget[];
  index: number;
}

export const EMPTY_INSPECTOR_HISTORY: InspectorHistory = { entries: [], index: -1 };

export function currentInspectorTarget(history: InspectorHistory): InspectorTarget | null {
  return history.index >= 0 ? history.entries[history.index] ?? null : null;
}

/**
 * Push a target. A repeat of the current target does not add a history step,
 * and a new step after Back drops the old Forward branch.
 */
export function openInspectorTarget(history: InspectorHistory, target: InspectorTarget): InspectorHistory {
  const current = currentInspectorTarget(history);
  if (sameTarget(current, target)) return history;
  const entries = [...history.entries.slice(0, history.index + 1), target];
  const limited = entries.length > 50 ? entries.slice(entries.length - 50) : entries;
  return { entries: limited, index: limited.length - 1 };
}

export function stepInspectorHistory(
  history: InspectorHistory,
  delta: number
): { history: InspectorHistory; target: InspectorTarget | null } {
  if (history.entries.length === 0) {
    return { history, target: null };
  }
  const index = Math.max(0, Math.min(history.entries.length - 1, history.index + delta));
  if (index === history.index) return { history, target: currentInspectorTarget(history) };
  const next = { entries: history.entries, index };
  return { history: next, target: currentInspectorTarget(next) };
}

export function historyHasPrevious(history: InspectorHistory): boolean {
  return history.index > 0;
}

export function historyHasNext(history: InspectorHistory): boolean {
  return history.index >= 0 && history.index < history.entries.length - 1;
}

/**
 * Resolve a target against the joined inventory and, when available, the
 * repository's stored listing. Listing-only extensions resolve as not
 * installed; providers exist only when the installed runtime registered them.
 */
export function resolveInspectorTarget(
  inventory: Pick<InventorySnapshot, 'repositories'>,
  target: InspectorTarget,
  plugins: readonly SitePlugin[] = []
): InspectorResolution | null {
  const repository = inventory.repositories.find((row) => row.key === target.repoKey);
  if (!repository) return null;

  const trail: InspectorTrailStep[] = [
    { kind: 'repository', label: repository.name, target: repositoryTarget(repository.key) },
  ];
  if (target.kind === 'repository') {
    return { target, repository, trail };
  }

  const installed = repository.extensions.find(
    (entry) => entry.extension.internalName === target.extensionInternalName
  );
  const plugin = plugins.find((entry) => entry.internalName === target.extensionInternalName);
  if (!installed && !plugin) {
    return { target, repository, trail, missing: 'extension' };
  }

  const extension: ResolvedExtension = {
    internalName: target.extensionInternalName,
    name: plugin?.name ?? installed?.extension.name ?? target.extensionInternalName,
    installed: Boolean(installed),
    extension: installed?.extension,
    plugin,
    providers: installed?.providers ?? [],
  };
  const extTarget = extensionTarget(repository.key, extension.internalName);
  trail.push({ kind: 'extension', label: extension.name, target: extTarget });
  if (target.kind === 'extension') {
    return { target, repository, extension, trail };
  }

  const provider = installed?.providers.find((entry) => entry.name === target.providerName);
  if (!provider) {
    return { target, repository, extension, trail, missing: 'provider' };
  }
  trail.push({
    kind: 'provider',
    label: provider.name,
    target: providerTarget(repository.key, extension.internalName, provider.name),
  });
  return { target, repository, extension, provider, trail };
}

/** True when the exact target has a row in the current filtered inventory. */
export function targetInInventory(
  inventory: Pick<InventorySnapshot, 'repositories'>,
  target: InspectorTarget
): boolean {
  const row = inventory.repositories.find((entry) => entry.key === target.repoKey);
  if (!row) return false;
  if (target.kind === 'repository') return true;
  const extension = row.extensions.find(
    (entry) => entry.extension.internalName === target.extensionInternalName
  );
  if (!extension) return false;
  if (target.kind === 'extension') return true;
  return extension.providers.some((provider) => provider.name === target.providerName);
}

/** The compact state label shared by inventory rows and the inspector. */
export function repositoryState(row: InventoryRepositoryRow): {
  label: string;
  tone: 'success' | 'warning' | 'neutral';
} {
  if (!row.installed) return { label: 'Not added', tone: 'neutral' };
  if (row.installedRepository?.enabled === false) return { label: 'Off', tone: 'neutral' };
  if (!row.installedRepository) {
    return row.installedCount > 0
      ? { label: 'Installed', tone: 'success' }
      : { label: 'Added', tone: 'neutral' };
  }
  // What has not loaded yet has no providers to count: it is waiting, or switched off.
  const notLoaded = row.installedRepository.extensions.filter((extension) => extension.notLoaded);
  if (notLoaded.some((extension) => extension.effectivelyEnabled)) return { label: 'Getting ready', tone: 'neutral' };
  if (notLoaded.length > 0 || row.enabledProviderCount < row.providerCount) return { label: 'Some off', tone: 'neutral' };
  if (row.providerCount === 0) return { label: 'No providers', tone: 'warning' };
  return { label: 'On', tone: 'success' };
}
