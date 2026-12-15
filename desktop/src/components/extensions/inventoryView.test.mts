import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInventory,
  EXTENSION_VIEW_STORAGE_KEY,
  readStoredExtensionView,
  storeExtensionView,
} from './inventoryView.ts';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin.ts';
import type { OfficialRepository } from '../../../electron/officialRepositories.ts';

const NONE = {
  query: '',
  tags: new Set<string>(),
  languages: new Set<string>(),
  categories: new Set<string>(),
  status: 'all',
};

function official(patch: Partial<OfficialRepository>): OfficialRepository {
  return {
    id: 'repo-a',
    name: 'Repo A',
    internalName: 'rep_a',
    description: 'A repository',
    url: 'https://github.com/owner/repo-a',
    rawRepoUrl: 'https://raw.githubusercontent.com/owner/repo-a/main/plugins.json',
    category: 'Community',
    language: 'English',
    verified: true,
    documentKind: 'pluginList',
    ...patch,
  };
}

function plugin(name: string, patch: Partial<SitePlugin> = {}): SitePlugin {
  return {
    url: `https://example.test/${name}.cs3`,
    status: 1,
    version: 1,
    name,
    internalName: name,
    ...patch,
  };
}

function tree(): ProviderTreeRepository[] {
  return [
    {
      url: 'https://raw.githubusercontent.com/owner/repo-a/main/plugins.json',
      name: 'Repo A',
      category: 'Community',
      language: 'English',
      extensions: [
        {
          internalName: 'AnimeExt',
          name: 'Anime Ext',
          providers: [
            {
              name: 'Gogo',
              lang: 'en',
              supportedTypes: ['ANIME'],
              enabled: true,
              effectivelyEnabled: true,
              extensionName: 'Anime Ext',
            },
          ],
        },
        {
          internalName: 'EmptyExt',
          name: 'Empty Ext',
          providers: [],
          unavailableReason: 'failed to load',
        },
      ],
    },
  ];
}

test('installed and catalogue entries with alias addresses are one row', () => {
  const inventory = buildInventory({
    tree: tree(),
    official: [official({})],
    adultAllowed: true,
    filters: NONE,
  });
  assert.equal(inventory.repositories.length, 1);
  const row = inventory.repositories[0];
  assert.equal(row.installed, true);
  assert.equal(row.officialEntry, true);
  assert.equal(row.installedCount, 2);
  assert.equal(row.providerCount, 1);
  assert.equal(row.enabledProviderCount, 1);
  assert.equal(row.listedCount, null, 'never read is unknown, not zero');
});

test('a stored listing gives a listed count; no listing remains null', () => {
  const listings = new Map<string, SitePlugin[] | null>([
    [
      'https://raw.githubusercontent.com/owner/repo-a/main/plugins.json',
      [plugin('AnimeExt'), plugin('NewExt'), plugin('OtherExt')],
    ],
  ]);
  const inventory = buildInventory({
    tree: tree(),
    official: [official({})],
    listings,
    adultAllowed: true,
    filters: NONE,
  });
  assert.equal(inventory.repositories[0].listedCount, 3);
  const unread = buildInventory({
    tree: [],
    official: [official({ id: 'repo-b', name: 'Repo B', rawRepoUrl: 'https://raw.githubusercontent.com/owner/repo-b/main/plugins.json', url: 'https://github.com/owner/repo-b' })],
    adultAllowed: true,
    filters: NONE,
  });
  assert.equal(unread.repositories[0].listedCount, null);
  assert.equal(unread.uncheckedCount, 0, 'an uninstalled unread repository is not an installed stale row');
});

test('a repository name match shows the parent collapsed and keeps its children available', () => {
  const inventory = buildInventory({
    tree: tree(),
    official: [official({})],
    adultAllowed: true,
    filters: { ...NONE, query: 'repo a' },
  });
  const row = inventory.repositories[0];
  assert.equal(row.matchedItself, true);
  assert.equal(row.autoExpand, false);
  assert.deepEqual(row.extensions.map((entry) => entry.extension.internalName), ['AnimeExt', 'EmptyExt']);
});

test('a provider query shows only the matching path and opens it', () => {
  const inventory = buildInventory({
    tree: tree(),
    official: [official({})],
    adultAllowed: true,
    filters: { ...NONE, query: 'gogo' },
  });
  const row = inventory.repositories[0];
  assert.equal(row.matchedItself, false);
  assert.equal(row.matchedBelow, true);
  assert.equal(row.autoExpand, true);
  assert.deepEqual(row.extensions.map((entry) => entry.extension.internalName), ['AnimeExt']);
  assert.deepEqual(row.extensions[0].providers.map((provider) => provider.name), ['Gogo']);
});

test('a listing-only match opens the repository and counts the listed matches', () => {
  const listings = new Map<string, SitePlugin[] | null>([
    [
      'https://raw.githubusercontent.com/owner/repo-a/main/plugins.json',
      [plugin('NewExt')],
    ],
  ]);
  const inventory = buildInventory({
    tree: tree(),
    official: [official({})],
    listings,
    adultAllowed: true,
    filters: { ...NONE, query: 'newext' },
  });
  const row = inventory.repositories[0];
  assert.equal(row.autoExpand, true);
  assert.equal(row.matchingListingCount, 1);
});

test('available rows include uninstalled catalogue repositories; installed filter excludes them', () => {
  const second = official({
    id: 'repo-b',
    name: 'Repo B',
    url: 'https://github.com/owner/repo-b',
    rawRepoUrl: 'https://raw.githubusercontent.com/owner/repo-b/main/plugins.json',
  });
  const all = buildInventory({
    tree: tree(),
    official: [official({}), second],
    adultAllowed: true,
    filters: NONE,
  });
  assert.deepEqual(all.repositories.map((row) => row.name), ['Repo A', 'Repo B']);
  assert.equal(all.repositories[1].installed, false);

  const installedOnly = buildInventory({
    tree: tree(),
    official: [official({}), second],
    adultAllowed: true,
    filters: { ...NONE, status: 'installed' },
  });
  assert.deepEqual(installedOnly.repositories.map((row) => row.name), ['Repo A']);

  const availableOnly = buildInventory({
    tree: tree(),
    official: [official({}), second],
    adultAllowed: true,
    filters: { ...NONE, status: 'available' },
  });
  assert.deepEqual(availableOnly.repositories.map((row) => row.name), ['Repo B']);
});

test('an adult repository is absent while the adult gate is off and present when on', () => {
  const adultRepo = official({ id: 'adult', name: 'Adult Repo', adult: true });
  const off = buildInventory({
    tree: [],
    official: [adultRepo],
    adultAllowed: false,
    filters: NONE,
  });
  assert.equal(off.repositories.length, 0);
  const on = buildInventory({
    tree: [],
    official: [adultRepo],
    adultAllowed: true,
    filters: NONE,
  });
  assert.equal(on.repositories.length, 1);
});

test('an empty inventory is empty, not an error', () => {
  const inventory = buildInventory({ tree: [], official: [], adultAllowed: true, filters: NONE });
  assert.deepEqual(inventory.repositories, []);
  assert.equal(inventory.repositoryCount, 0);
  assert.equal(inventory.uncheckedCount, 0);
});

test('the remembered view rejects unknown values and survives unavailable storage', () => {
  const memory = new Map<string, string>();
  const storage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
  };
  storeExtensionView(storage, 'repositories');
  assert.equal(memory.get(EXTENSION_VIEW_STORAGE_KEY), 'repositories');
  assert.equal(readStoredExtensionView(storage), 'repositories');
  memory.set(EXTENSION_VIEW_STORAGE_KEY, 'bogus');
  assert.equal(readStoredExtensionView(storage), null);
  assert.equal(
    readStoredExtensionView({
      getItem: () => {
        throw new Error('blocked');
      },
    }),
    null
  );
});
