import type { OfficialRepository } from '../officialRepositories.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';
import {
  buildDirectoryRepository,
  canonicalRepoAddress,
  planDirectoryAutoAdd,
  repositoryIdentity,
} from './newRepositories.ts';

const INDEX = 'https://raw.githubusercontent.com/recloudstream/cs-repos/master/repos-db.json';
const REFRESH_MS = 6 * 60 * 60 * 1000;
const DEAD_PROBE_TTL_MS = 6 * 60 * 60 * 1000;
const PROBE_CONCURRENCY = 8;
const DEFAULT_PROBE_LIMIT = 20;

export const DIRECTORY_REPOSITORIES_KEY = 'cs3_directory_repositories';
export const REMOVED_REPOSITORIES_KEY = 'cs3_removed_repositories';

export interface DirectoryDatastore {
  getObject<T>(key: string, defaultValue?: T): T | null;
  setObject<T>(key: string, value: T): void;
}

export interface DirectoryPluginAdapter {
  getInstalledRepositories(): string[];
  fetchRepository(
    url: string,
    options?: { remember?: boolean }
  ): Promise<{
    repositoryUrl: string;
    name: string;
    description?: string;
    iconUrl?: string;
    plugins: SitePlugin[];
  }>;
  addRepository(url: string): Promise<{ ok: boolean; message: string; name?: string; plugins?: number }>;
}

export interface DirectorySyncOutcome {
  discovered: number;
  added: Array<{ name: string; url: string; plugins: number }>;
  stale: boolean;
}

export function directoryAddresses(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 500) throw new Error('Invalid repository directory.');
  const urls = new Set<string>();
  for (const item of value) {
    const address = typeof item === 'string' ? item : item?.url;
    if (typeof address !== 'string') continue;
    try {
      const url = new URL(address);
      if (url.protocol !== 'https:' || url.username || url.password) continue;
      url.hash = '';
      if (url.hostname === 'raw.githubusercontent.com') url.pathname = url.pathname.replace('/refs/heads/', '/');
      urls.add(url.href);
    } catch {
      // One malformed entry should not hide the rest of the directory.
    }
  }
  return [...urls];
}

export function recordRemovedRepository(datastore: DirectoryDatastore, repoUrl: string): void {
  const canon = canonicalRepoAddress(repoUrl);
  if (!canon) return;
  const current = datastore.getObject<string[]>(REMOVED_REPOSITORIES_KEY, []);
  const safe = Array.isArray(current) ? current : [];
  if (safe.some((entry) => canonicalRepoAddress(entry) === canon)) return;
  datastore.setObject(REMOVED_REPOSITORIES_KEY, [...safe, repoUrl]);
}

/** Whether the viewer removed this repository, under any of its addresses. */
export function isRemovedRepository(datastore: DirectoryDatastore, repoUrl: string): boolean {
  const removed = datastore.getObject<string[]>(REMOVED_REPOSITORIES_KEY, []);
  if (!Array.isArray(removed) || removed.length === 0) return false;
  const canon = canonicalRepoAddress(repoUrl);
  const id = repositoryIdentity(repoUrl);
  return removed.some((entry) => canonicalRepoAddress(entry) === canon || (id !== '' && repositoryIdentity(entry) === id));
}

export function clearRemovedRepository(datastore: DirectoryDatastore, repoUrl: string): void {
  const canon = canonicalRepoAddress(repoUrl);
  const id = repositoryIdentity(repoUrl);
  if (!canon) return;
  const current = datastore.getObject<string[]>(REMOVED_REPOSITORIES_KEY, []);
  if (!Array.isArray(current) || current.length === 0) return;
  const next = current.filter(
    (entry) => canonicalRepoAddress(entry) !== canon && (!id || repositoryIdentity(entry) !== id)
  );
  if (next.length !== current.length) datastore.setObject(REMOVED_REPOSITORIES_KEY, next);
}

export class RepositoryDirectory {
  private last?: { addresses: string[]; expires: number };
  private inFlight?: Promise<string[]>;
  private syncInFlight?: Promise<DirectorySyncOutcome>;
  /** Unreachable or empty community directory entries skipped until cooldown expires. */
  private readonly deadProbes = new Map<string, number>();

  public async read(
    fetchIndex: typeof fetch,
    options: { force?: boolean } = {}
  ): Promise<{ addresses: string[]; stale: boolean }> {
    if (!options.force && this.last && Date.now() < this.last.expires) {
      return { addresses: this.last.addresses, stale: false };
    }
    this.inFlight ??= this.refresh(fetchIndex).finally(() => { this.inFlight = undefined; });
    try {
      return { addresses: await this.inFlight, stale: false };
    } catch {
      return { addresses: this.last?.addresses ?? [], stale: true };
    }
  }

  public needsRefresh(): boolean {
    return !this.last || Date.now() >= this.last.expires;
  }

  public getCachedRepositories(datastore: DirectoryDatastore): OfficialRepository[] {
    const stored = datastore.getObject<OfficialRepository[]>(DIRECTORY_REPOSITORIES_KEY, []);
    return Array.isArray(stored) ? stored : [];
  }

  /**
   * Refreshes the upstream directory index, resolves metadata for newly seen
   * repositories so Browse displays them dynamically, and (when `autoAdd` is
   * enabled) adds eligible non-removed repositories to the user's list.
   */
  public async sync(deps: {
    fetchIndex: typeof fetch;
    datastore: DirectoryDatastore;
    plugins: DirectoryPluginAdapter;
    officialRepositories: readonly OfficialRepository[];
    autoAdd: boolean;
    adultAllowed: boolean;
    force?: boolean;
    probeLimit?: number;
  }): Promise<DirectorySyncOutcome> {
    if (this.syncInFlight) return this.syncInFlight;
    this.syncInFlight = this.doSync(deps).finally(() => {
      this.syncInFlight = undefined;
    });
    return this.syncInFlight;
  }

  private async doSync(deps: {
    fetchIndex: typeof fetch;
    datastore: DirectoryDatastore;
    plugins: DirectoryPluginAdapter;
    officialRepositories: readonly OfficialRepository[];
    autoAdd: boolean;
    adultAllowed: boolean;
    force?: boolean;
    probeLimit?: number;
  }): Promise<DirectorySyncOutcome> {
    const { addresses, stale } = await this.read(deps.fetchIndex, { force: deps.force });
    const cached = this.getCachedRepositories(deps.datastore);
    if (addresses.length === 0) {
      return { discovered: cached.length, added: [], stale: true };
    }

    const officialKeys = new Set<string>();
    for (const repo of deps.officialRepositories) {
      officialKeys.add(canonicalRepoAddress(repo.rawRepoUrl));
      officialKeys.add(repositoryIdentity(repo.rawRepoUrl));
      officialKeys.add(repositoryIdentity(repo.url));
    }

    const cachedByKey = new Map<string, OfficialRepository>();
    for (const repo of cached) {
      const key = repositoryIdentity(repo.rawRepoUrl) || canonicalRepoAddress(repo.rawRepoUrl);
      if (key && !officialKeys.has(key) && !officialKeys.has(canonicalRepoAddress(repo.rawRepoUrl))) {
        cachedByKey.set(key, repo);
      }
    }

    const removed = deps.datastore.getObject<string[]>(REMOVED_REPOSITORIES_KEY, []);
    const autoAddPlan = deps.autoAdd
      ? planDirectoryAutoAdd({
          directoryAddresses: addresses,
          installedRepositories: deps.plugins.getInstalledRepositories(),
          removedRepositories: Array.isArray(removed) ? removed : [],
          officialRepositories: deps.officialRepositories,
          adultAllowed: deps.adultAllowed,
        })
      : { toProbe: [], skipped: [] };

    const now = Date.now();
    if (deps.force) this.deadProbes.clear();

    const autoAddSet = new Set(autoAddPlan.toProbe.map(canonicalRepoAddress));
    const probeQueue: string[] = [];
    const queuedKeys = new Set<string>();
    const enqueue = (url: string) => {
      const key = repositoryIdentity(url) || canonicalRepoAddress(url);
      if (!key || queuedKeys.has(key)) return;
      const cooldownUntil = this.deadProbes.get(key);
      if (!deps.force && cooldownUntil !== undefined && now < cooldownUntil) return;
      queuedKeys.add(key);
      probeQueue.push(url);
    };

    // Prioritize auto-add candidates, then any directory URL not yet cached or curated.
    for (const url of autoAddPlan.toProbe) enqueue(url);
    for (const url of addresses) {
      const canon = canonicalRepoAddress(url);
      const id = repositoryIdentity(url);
      if (officialKeys.has(canon) || (id && officialKeys.has(id))) continue;
      if (cachedByKey.has(id || canon)) continue;
      enqueue(url);
    }

    const limit = deps.probeLimit ?? DEFAULT_PROBE_LIMIT;
    const targets = probeQueue.slice(0, limit);
    const added: Array<{ name: string; url: string; plugins: number }> = [];

    let cursor = 0;
    const workers = Array.from({ length: Math.min(PROBE_CONCURRENCY, targets.length) }, async () => {
      while (cursor < targets.length) {
        const url = targets[cursor++];
        const probeKey = repositoryIdentity(url) || canonicalRepoAddress(url);
        try {
          const listing = await deps.plugins.fetchRepository(url, { remember: false });
          if (!listing || listing.plugins.length === 0) {
            if (probeKey) this.deadProbes.set(probeKey, Date.now() + DEAD_PROBE_TTL_MS);
            continue;
          }
          if (probeKey) this.deadProbes.delete(probeKey);

          const entry = buildDirectoryRepository({
            url: listing.repositoryUrl || url,
            name: listing.name,
            description: listing.description,
            iconUrl: listing.iconUrl,
            plugins: listing.plugins,
          });
          const key = repositoryIdentity(entry.rawRepoUrl) || canonicalRepoAddress(entry.rawRepoUrl);
          if (key && !officialKeys.has(key) && !officialKeys.has(canonicalRepoAddress(entry.rawRepoUrl))) {
            cachedByKey.set(key, entry);
          }

          if (
            deps.autoAdd &&
            autoAddSet.has(canonicalRepoAddress(url)) &&
            (!entry.adult || deps.adultAllowed)
          ) {
            const outcome = await deps.plugins.addRepository(listing.repositoryUrl || url);
            if (outcome.ok) {
              added.push({
                name: outcome.name || entry.name,
                url: listing.repositoryUrl || url,
                plugins: outcome.plugins ?? listing.plugins.length,
              });
            }
          }
        } catch {
          if (probeKey) this.deadProbes.set(probeKey, Date.now() + DEAD_PROBE_TTL_MS);
          // One unreachable or malformed community repo must never abort the sync.
        }
      }
    });
    await Promise.all(workers);

    const nextCached = [...cachedByKey.values()];
    deps.datastore.setObject(DIRECTORY_REPOSITORIES_KEY, nextCached);
    return { discovered: nextCached.length, added, stale };
  }

  private async refresh(fetchIndex: typeof fetch): Promise<string[]> {
    const response = await fetchIndex(INDEX, { signal: AbortSignal.timeout(8000), redirect: 'error' });
    if (!response.ok) throw new Error('Could not read the CloudStream repository directory.');
    const addresses = directoryAddresses(await response.json());
    if (!addresses.length) throw new Error('The CloudStream repository directory was empty.');
    this.last = { addresses, expires: Date.now() + REFRESH_MS };
    return addresses;
  }
}
