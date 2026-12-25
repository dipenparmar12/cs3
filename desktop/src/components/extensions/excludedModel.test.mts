import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildExcludedEntries, excludedGroup } from './excludedModel.ts';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin';

const tree: ProviderTreeRepository[] = [
  {
    id: 'https://repo.test/one',
    name: 'Repo One',
    url: 'https://repo.test/one',
    enabled: false,
    extensions: [
      {
        internalName: 'ExtDisabled',
        name: 'Disabled Extension',
        enabled: false,
        providers: [
          { name: 'ProvDisabled', enabled: false, effectivelyEnabled: false, supportedTypes: [] },
          { name: 'ProvNormal', enabled: true, effectivelyEnabled: false, supportedTypes: [] },
        ],
      },
      {
        internalName: 'ExtInstalled',
        name: 'Installed Extension',
        enabled: true,
        providers: [],
      },
    ],
  },
];

const plugin = (internalName: string, name: string): SitePlugin =>
  ({ internalName, name, url: `https://repo.test/${internalName}.cs3`, status: 1, version: 1 }) as SitePlugin;

test('collects disabled repositories, extensions, providers, uninstalled and bulk-excluded items', () => {
  const listings = new Map<string, SitePlugin[] | null>([
    ['https://repo.test/one', [plugin('ExtRemoved', 'Removed Ext'), plugin('ExtSkipped', 'Skipped Ext')]],
  ]);
  const repoNames = new Map([['https://repo.test/one', 'Repo One']]);

  const entries = buildExcludedEntries({
    tree,
    uninstalledExtensions: ['ExtRemoved', 'ExtInstalled'],
    bulkExcludedExtensions: ['ExtSkipped'],
    catalogListings: listings,
    repositoryNames: repoNames,
  });

  assert.deepEqual(
    entries.map((e) => `${e.entityKind}:${e.reason}:${e.id}`),
    [
      'repository:disabled:https://repo.test/one',
      'extension:disabled:ExtDisabled',
      'provider:disabled:ProvDisabled',
      'extension:uninstalled:ExtRemoved',
      'extension:bulk-excluded:ExtSkipped',
    ]
  );
  assert.equal(entries[3].name, 'Removed Ext');
  assert.equal(entries[3].parent, 'Repo One');
  assert.equal(entries[3].repositoryUrl, 'https://repo.test/one');
});

test('what setup or a default turned off is told apart from what the viewer did', () => {
  const entries = buildExcludedEntries({
    tree,
    uninstalledExtensions: [],
    bulkExcludedExtensions: [],
    languageOffExtensions: ['ExtDisabled'],
    removedRepositories: ['https://repo.test/gone'],
  });
  assert.deepEqual(entries.map((e) => [e.id, excludedGroup(e)]), [
    ['https://repo.test/gone', 'yours'],
    ['https://repo.test/one', 'yours'],
    ['ExtDisabled', 'language'],
    ['ProvDisabled', 'yours'],
  ]);
});

test('vacuous input produces empty exclusion list', () => {
  assert.deepEqual(
    buildExcludedEntries({ tree: [], uninstalledExtensions: [], bulkExcludedExtensions: [] }),
    []
  );
});

test('a source excluded in Search is listed even when nothing installed has it', () => {
  const entries = buildExcludedEntries({ tree, uninstalledExtensions: [], bulkExcludedExtensions: [], disabledProviders: ['ProvDisabled', 'NotHere'] });
  assert.deepEqual(entries.filter((e) => e.entityKind === 'provider').map((e) => e.id), ['ProvDisabled', 'NotHere'], 'each once');
});

test('a video platform nobody turned on is listed before it is installed, with the copy that works', () => {
  const listings = new Map<string, SitePlugin[] | null>([
    ['https://a', [{ ...plugin('YouTube', 'YouTube'), status: 0 }, plugin('Plain', 'Plain'), { ...plugin('Twitch', 'Twitch'), status: 0 }]],
    ['https://b', [plugin('YouTube', 'YouTube')]],
  ]);
  const list = (defaultOffAllowed: Set<string>) =>
    buildExcludedEntries({ tree: [], uninstalledExtensions: [], bulkExcludedExtensions: [], catalogListings: listings, defaultOffAllowed });
  assert.deepEqual(list(new Set()).map((e) => [e.id, e.reason, e.repositoryUrl]), [['YouTube', 'default-off', 'https://b']]);
  assert.deepEqual(list(new Set(['ext:YouTube'])), []);
});
