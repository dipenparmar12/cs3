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

test('a repository name match shows the parent collapsed and keeps its working children available', () => {
  const inventory = buildInventory({
    tree: tree(),
    official: [official({})],
    adultAllowed: true,
    filters: { ...NONE, query: 'repo a' },
  });
  const row = inventory.repositories[0];
  assert.equal(row.matchedItself, true);
  assert.equal(row.autoExpand, false);
  assert.deepEqual(row.extensions.map((entry) => entry.extension.internalName), ['AnimeExt']);
  assert.equal(row.hiddenUnavailableCount, 1);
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
  storeExtensionView(storage, 'installed');
  assert.equal(memory.get(EXTENSION_VIEW_STORAGE_KEY), 'installed');
  assert.equal(readStoredExtensionView(storage), 'installed');
  memory.set(EXTENSION_VIEW_STORAGE_KEY, 'repositories');
  assert.equal(readStoredExtensionView(storage), 'available', 'the old Browse tab opens what is not installed');
  storeExtensionView(storage, 'excluded');
  assert.equal(readStoredExtensionView(storage), 'excluded');
  memory.set(EXTENSION_VIEW_STORAGE_KEY, 'sources');
  assert.equal(readStoredExtensionView(storage), 'all');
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

test('non-working extensions with unavailableReason are filtered out by default and shown on request', () => {
  const tree: ProviderTreeRepository[] = [
    {
      id: 'r1',
      name: 'Community Repo',
      url: 'https://example.com/community.json',
      enabled: true,
      extensions: [
        {
          internalName: 'working_ext',
          name: 'WorkingExt',
          enabled: true,
          providers: [{ name: 'WorkingWatch', supportedTypes: [], enabled: true, effectivelyEnabled: true }],
        },
        {
          internalName: 'dup_ext',
          name: 'NekokunDup',
          enabled: true,
          unavailableReason:
            'Its provider name is already registered by another extension: Nekokun (held by NekokunProvider).',
          providers: [],
        },
      ],
    },
  ];

  const defaultView = buildInventory({
    tree,
    official: [],
    adultAllowed: true,
    filters: NONE,
  });
  assert.equal(defaultView.hiddenUnavailableCount, 1);
  assert.deepEqual(
    defaultView.repositories[0].extensions.map((e) => e.extension.internalName),
    ['working_ext']
  );

  const revealedView = buildInventory({
    tree,
    official: [],
    adultAllowed: true,
    filters: { ...NONE, includeUnavailable: true },
  });
  assert.equal(revealedView.hiddenUnavailableCount, 0);
  assert.deepEqual(
    revealedView.repositories[0].extensions.map((e) => e.extension.internalName),
    ['working_ext', 'dup_ext']
  );

  const problemsView = buildInventory({
    tree,
    official: [],
    adultAllowed: true,
    filters: { ...NONE, status: 'problems' },
  });
  assert.equal(problemsView.hiddenUnavailableCount, 0);
  assert.deepEqual(
    problemsView.repositories[0].extensions.map((e) => e.extension.internalName),
    ['dup_ext']
  );
});

test('invertMatch excludes matching repositories, extensions and providers', () => {
  const tree: ProviderTreeRepository[] = [
    {
      id: 'anime-repo',
      name: 'Anime Hub',
      url: 'https://example.com/anime.json',
      enabled: true,
      extensions: [
        {
          internalName: 'ani_ext',
          name: 'AniWatch',
          enabled: true,
          providers: [{ name: 'AniWatch', supportedTypes: ['Anime'], enabled: true, effectivelyEnabled: true }],
        },
      ],
    },
    {
      id: 'mixed-repo',
      name: 'General Media',
      url: 'https://example.com/general.json',
      enabled: true,
      extensions: [
        {
          internalName: 'anime_ext',
          name: 'AnimeStream',
          enabled: true,
          providers: [{ name: 'AnimeStream', supportedTypes: ['Anime'], enabled: true, effectivelyEnabled: true }],
        },
        {
          internalName: 'movie_ext',
          name: 'MovieBox',
          enabled: true,
          providers: [{ name: 'MovieBox', supportedTypes: ['Movie'], enabled: true, effectivelyEnabled: true }],
        },
      ],
    },
  ];

  const excludedByQuery = buildInventory({
    tree,
    official: [],
    adultAllowed: true,
    filters: { ...NONE, query: 'anime', invertMatch: true },
  });
  assert.deepEqual(
    excludedByQuery.repositories.map((r) => r.name),
    ['General Media']
  );
  assert.deepEqual(
    excludedByQuery.repositories[0].extensions.map((e) => e.extension.internalName),
    ['movie_ext']
  );

  const excludedByTag = buildInventory({
    tree,
    official: [],
    adultAllowed: true,
    filters: { ...NONE, tags: new Set(['ANIME']), invertMatch: true },
  });
  assert.deepEqual(
    excludedByTag.repositories.map((r) => r.name),
    ['General Media']
  );
  assert.deepEqual(
    excludedByTag.repositories[0].extensions.map((e) => e.extension.internalName),
    ['movie_ext']
  );
});

test('language filtering treats English/ENGLISH/en and Hindi/HIDHI/Hi as the same language', () => {
  const repos = [
    official({ id: 'r-en1', name: 'EN Code Repo', language: 'en', rawRepoUrl: 'https://example.com/en1.json', url: 'https://example.com/en1' }),
    official({ id: 'r-en2', name: 'ENGLISH Repo', language: 'ENGLISH', rawRepoUrl: 'https://example.com/en2.json', url: 'https://example.com/en2' }),
    official({ id: 'r-hi1', name: 'Hi Repo', language: 'Hi', rawRepoUrl: 'https://example.com/hi1.json', url: 'https://example.com/hi1' }),
    official({ id: 'r-hi2', name: 'HIDHI Repo', language: 'HIDHI', rawRepoUrl: 'https://example.com/hi2.json', url: 'https://example.com/hi2' }),
    official({ id: 'r-tr', name: 'Turkish Repo', language: 'Turkish (TR) / Multilingual', rawRepoUrl: 'https://example.com/tr.json', url: 'https://example.com/tr' }),
  ];

  const enMatches = buildInventory({
    tree: [],
    official: repos,
    adultAllowed: true,
    filters: { ...NONE, languages: new Set(['en']) },
  });
  assert.deepEqual(
    enMatches.repositories.map((r) => r.name),
    ['EN Code Repo', 'ENGLISH Repo']
  );

  const hiMatches = buildInventory({
    tree: [],
    official: repos,
    adultAllowed: true,
    filters: { ...NONE, languages: new Set(['hi']) },
  });
  assert.deepEqual(
    hiMatches.repositories.map((r) => r.name),
    ['Hi Repo', 'HIDHI Repo']
  );

  const trMatches = buildInventory({
    tree: [],
    official: repos,
    adultAllowed: true,
    filters: { ...NONE, languages: new Set(['tr']) },
  });
  assert.deepEqual(
    trMatches.repositories.map((r) => r.name),
    ['Turkish Repo']
  );
});

test('repositories present in installedRepositories or with installed extensions are not marked Not added', () => {
  const addedEmpty = official({
    id: 'added-empty',
    name: 'Added Empty Repo',
    rawRepoUrl: 'https://raw.githubusercontent.com/owner/empty/main/plugins.json',
    url: 'https://github.com/owner/empty',
  });
  const mirrorInstalled = official({
    id: 'dogior',
    name: 'doGiors Repo',
    rawRepoUrl: 'https://raw.githubusercontent.com/doGior/doGiors-Repo/builds/plugins.json',
    url: 'https://github.com/doGior/doGiors-Repo',
  });
  const genuinelyNotAdded = official({
    id: 'unadded',
    name: 'Unadded Repo',
    rawRepoUrl: 'https://raw.githubusercontent.com/owner/unadded/main/plugins.json',
    url: 'https://github.com/owner/unadded',
  });

  const listings = new Map<string, SitePlugin[] | null>([
    [
      mirrorInstalled.rawRepoUrl,
      [
        { internalName: 'AltaDefinizione', name: 'AltaDefinizione', url: 'https://example.com/a.cs3', status: 1, version: 8 },
        { internalName: 'AnimeUnity', name: 'AnimeUnity', url: 'https://example.com/b.cs3', status: 1, version: 30 },
      ],
    ],
  ]);

  const all = buildInventory({
    tree: [],
    official: [addedEmpty, mirrorInstalled, genuinelyNotAdded],
    installedRepositories: ['https://github.com/owner/empty'],
    installedNames: new Set(['AltaDefinizione', 'AnimeUnity']),
    listings,
    adultAllowed: true,
    filters: NONE,
  });

  const byName = new Map(all.repositories.map((r) => [r.name, r]));
  assert.equal(byName.get('Added Empty Repo')?.installed, true);
  assert.equal(byName.get('doGiors Repo')?.installed, true);
  assert.equal(byName.get('doGiors Repo')?.installedCount, 2);
  assert.equal(byName.get('Unadded Repo')?.installed, false);

  const notInstalledOnly = buildInventory({
    tree: [],
    official: [addedEmpty, mirrorInstalled, genuinelyNotAdded],
    installedRepositories: ['https://github.com/owner/empty'],
    installedNames: new Set(['AltaDefinizione', 'AnimeUnity']),
    listings,
    adultAllowed: true,
    filters: { ...NONE, status: 'available' },
  });
  assert.deepEqual(
    notInstalledOnly.repositories.map((r) => r.name),
    ['Unadded Repo']
  );
});

test('mixed repositories stay visible when adult is off, hiding only adult-only listed extensions', () => {
  const mixedRepo: OfficialRepository = {
    id: 'mixed_repo',
    name: 'Mixed Repo',
    internalName: 'MixedRepo',
    description: 'Movies and some adult extensions',
    url: 'https://github.com/owner/mixed',
    rawRepoUrl: 'https://raw.githubusercontent.com/owner/mixed/builds/repo.json',
    category: 'Community',
    language: 'Multilingual',
    verified: true,
    documentKind: 'repository',
  };
  const listings = new Map<string, SitePlugin[] | null>([
    [
      mixedRepo.rawRepoUrl,
      [
        { internalName: 'GeneralMovies', name: 'GeneralMovies', url: 'https://example.com/a.cs3', status: 1, version: 1, tvTypes: ['Movie'] },
        { internalName: 'MixedMovies', name: 'MixedMovies', url: 'https://example.com/b.cs3', status: 1, version: 1, tvTypes: ['Movie', 'NSFW'] },
        { internalName: 'AdultOnly', name: 'AdultOnly', url: 'https://example.com/c.cs3', status: 1, version: 1, tvTypes: ['NSFW'] },
      ],
    ],
  ]);

  const hidden = buildInventory({
    tree: [],
    official: [mixedRepo],
    listings,
    adultAllowed: false,
    filters: NONE,
  });
  assert.equal(hidden.repositories.length, 1);
  assert.equal(hidden.repositories[0].listedCount, 2);

  const searchAdultOff = buildInventory({
    tree: [],
    official: [mixedRepo],
    listings,
    adultAllowed: false,
    filters: { ...NONE, query: 'adultonly' },
  });
  assert.equal(searchAdultOff.repositories.length, 0);

  const revealed = buildInventory({
    tree: [],
    official: [mixedRepo],
    listings,
    adultAllowed: true,
    filters: NONE,
  });
  assert.equal(revealed.repositories.length, 1);
  assert.equal(revealed.repositories[0].listedCount, 3);
});

test('a repository added by its address is listed with nothing installed, and one only looked at is not added', () => {
  const added = 'https://raw.githubusercontent.com/someone/mine/main/plugins.json';
  const looked = 'https://raw.githubusercontent.com/someone/maybe/main/plugins.json';
  const { repositories } = buildInventory({
    tree: [],
    official: [official({})],
    installedRepositories: [added],
    lookedAt: [looked, added],
    installedNames: new Set(),
    listings: new Map([[added, [plugin('One')]], [looked, [plugin('Two')]]]),
    adultAllowed: true,
    filters: NONE,
  });
  const byUrl = new Map(repositories.map((row) => [row.fetchUrl, row]));
  assert.equal(repositories.length, 3);
  assert.deepEqual([byUrl.get(added)!.name, byUrl.get(added)!.installed, byUrl.get(added)!.userAdded, byUrl.get(added)!.listedCount], ['someone/mine', true, true, 1]);
  assert.deepEqual([byUrl.get(looked)!.installed, byUrl.get(looked)!.userAdded], [false, false]);
});
