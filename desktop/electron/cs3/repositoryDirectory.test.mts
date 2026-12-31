import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clearRemovedRepository,
  directoryAddresses,
  recordRemovedRepository,
  RepositoryDirectory,
  type DirectoryDatastore,
} from './repositoryDirectory.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';

function fakeDatastore(): DirectoryDatastore {
  const map = new Map<string, unknown>();
  return {
    getObject: <T,>(key: string, fallback?: T): T | null => (map.has(key) ? (map.get(key) as T) : (fallback ?? null)),
    setObject: (key: string, value: unknown) => { map.set(key, value); },
  };
}

const plugin = (name: string, extra: Partial<SitePlugin> = {}): SitePlugin =>
  ({ internalName: name, name, url: `https://repo.test/${name}.cs3`, status: 1, version: 1, ...extra }) as SitePlugin;

test('validates both directory document shapes and collapses raw GitHub aliases', () => {
  const address = 'https://raw.githubusercontent.com/owner/repo/main/repo.json';
  assert.deepEqual(directoryAddresses([
    address, { url: address.replace('/main/', '/refs/heads/main/'), verified: true },
    'http://repo.test', 'https://user:pass@repo.test', {}, null,
  ]), [address]);
  assert.deepEqual(directoryAddresses([]), []);
});

test('concurrent requests share a fetch and an unavailable first load stays retryable', async () => {
  const directory = new RepositoryDirectory();
  let sends = 0;
  const address = 'https://repo.test/repo.json';
  const fetchIndex = async () => {
    sends++;
    return sends === 1 ? new Response(null, { status: 503 }) : Response.json([address]);
  };
  assert.deepEqual(await Promise.all([directory.read(fetchIndex), directory.read(fetchIndex)]), [
    { addresses: [], stale: true }, { addresses: [], stale: true },
  ]);
  assert.deepEqual(await directory.read(fetchIndex), { addresses: [address], stale: false });
  assert.deepEqual(await directory.read(fetchIndex), { addresses: [address], stale: false });
  assert.equal(sends, 2);
});

test('sync caches discovered repos, auto-adds eligible ones, and respects adult gate and user removals', async () => {
  const goodUrl = 'https://raw.githubusercontent.com/alice/good/builds/repo.json';
  const adultUrl = 'https://raw.githubusercontent.com/bob/spicy/builds/repo.json';
  const removedUrl = 'https://raw.githubusercontent.com/carol/removed/builds/repo.json';

  const ds = fakeDatastore();
  recordRemovedRepository(ds, removedUrl);

  const installed: string[] = [];
  const addedCalls: string[] = [];
  const listings: Record<string, { name: string; plugins: SitePlugin[] }> = {
    [goodUrl]: { name: 'Good Repo', plugins: [plugin('P1', { language: 'en' })] },
    [adultUrl]: { name: 'Spicy Repo', plugins: [plugin('A1', { tvTypes: ['NSFW'] as never })] },
    [removedUrl]: { name: 'Removed Repo', plugins: [plugin('R1', { language: 'en' })] },
  };

  const directory = new RepositoryDirectory();
  const fetchIndex = (async () => Response.json([goodUrl, adultUrl, removedUrl])) as unknown as typeof fetch;

  const plugins = {
    getInstalledRepositories: () => [...installed],
    fetchRepository: async (url: string) => ({
      repositoryUrl: url,
      name: listings[url].name,
      plugins: listings[url].plugins,
    }),
    addRepository: async (url: string) => {
      installed.push(url);
      addedCalls.push(url);
      return { ok: true, message: 'added', name: listings[url].name, plugins: listings[url].plugins.length };
    },
  };

  const outcome = await directory.sync({
    fetchIndex,
    datastore: ds,
    plugins,
    officialRepositories: [],
    autoAdd: true,
    adultAllowed: false,
  });

  assert.equal(outcome.stale, false);
  assert.deepEqual(addedCalls, [goodUrl]);
  assert.equal(outcome.added.length, 1);
  assert.equal(outcome.added[0].name, 'Good Repo');
  assert.equal(directory.getCachedRepositories(ds).length, 3);

  // Turning autoAdd off does not add anything even if the user clears the removal mark.
  clearRemovedRepository(ds, removedUrl);
  const noAuto = await directory.sync({
    fetchIndex,
    datastore: ds,
    plugins,
    officialRepositories: [],
    autoAdd: false,
    adultAllowed: true,
  });
  assert.equal(noAuto.added.length, 0);
  assert.deepEqual(addedCalls, [goodUrl]);

  // Turning autoAdd back on after clearing removal picks up the previously removed repo + adult repo when allowed.
  const withAdult = await directory.sync({
    fetchIndex,
    datastore: ds,
    plugins,
    officialRepositories: [],
    autoAdd: true,
    adultAllowed: true,
  });
  assert.deepEqual(withAdult.added.map((entry) => entry.url).sort(), [adultUrl, removedUrl].sort());
});

test('sync remembers unreachable and empty directory repos so subsequent checks skip them until forced', async () => {
  const deadUrl = 'https://raw.githubusercontent.com/dead/repo/builds/repo.json';
  const emptyUrl = 'https://raw.githubusercontent.com/empty/repo/builds/repo.json';
  const ds = fakeDatastore();
  const probed: string[] = [];

  const directory = new RepositoryDirectory();
  const fetchIndex = (async () => Response.json([deadUrl, emptyUrl])) as unknown as typeof fetch;
  const plugins = {
    getInstalledRepositories: () => [],
    fetchRepository: async (url: string) => {
      probed.push(url);
      if (url === deadUrl) throw new Error('HTTP 404');
      return { repositoryUrl: url, name: 'Empty', plugins: [] };
    },
    addRepository: async () => ({ ok: true, message: 'added' }),
  };

  await directory.sync({
    fetchIndex,
    datastore: ds,
    plugins,
    officialRepositories: [],
    autoAdd: false,
    adultAllowed: false,
  });
  assert.deepEqual(probed.sort(), [deadUrl, emptyUrl].sort());

  // Second non-forced sync skips both dead/empty URLs immediately.
  probed.length = 0;
  await directory.sync({
    fetchIndex,
    datastore: ds,
    plugins,
    officialRepositories: [],
    autoAdd: false,
    adultAllowed: false,
  });
  assert.deepEqual(probed, []);

  // Explicit `force: true` clears cooldown and retries them.
  await directory.sync({
    fetchIndex,
    datastore: ds,
    plugins,
    officialRepositories: [],
    autoAdd: false,
    adultAllowed: false,
    force: true,
  });
  assert.deepEqual(probed.sort(), [deadUrl, emptyUrl].sort());
});
