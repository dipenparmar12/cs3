import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildDirectoryRepository,
  canonicalRepoAddress,
  inferRepositoryLanguage,
  isAdultRepository,
  mergeCatalogueRepositories,
  planDirectoryAutoAdd,
  projectUrlFromRaw,
  repositoryIdentity,
} from './newRepositories.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';

const plugin = (name: string, extra: Partial<SitePlugin> = {}): SitePlugin =>
  ({ internalName: name, name, url: `https://example.test/${name}.cs3`, status: 1, version: 1, ...extra }) as SitePlugin;

test('vacuous cases return empty plans and safe defaults', () => {
  assert.deepEqual(
    planDirectoryAutoAdd({
      directoryAddresses: [],
      installedRepositories: [],
      removedRepositories: [],
      officialRepositories: [],
      adultAllowed: false,
    }),
    { toProbe: [], skipped: [] }
  );
  assert.deepEqual(inferRepositoryLanguage([]), { language: 'Multilingual', languages: ['mul'] });
  assert.deepEqual(mergeCatalogueRepositories([], [], false), []);
});

test('repositoryIdentity collapses GitHub raw, project, refs/heads and jsDelivr spellings', () => {
  const raw = 'https://raw.githubusercontent.com/Owner/MyRepo/refs/heads/builds/repo.json';
  const project = 'https://github.com/owner/myrepo/';
  const cdn = 'https://cdn.jsdelivr.net/gh/owner/myrepo@builds/repo.json';

  assert.equal(repositoryIdentity(raw), 'owner/myrepo');
  assert.equal(repositoryIdentity(project), 'owner/myrepo');
  assert.equal(repositoryIdentity(cdn), 'owner/myrepo');
  assert.equal(canonicalRepoAddress(raw), 'https://raw.githubusercontent.com/owner/myrepo/builds/repo.json');
  assert.equal(projectUrlFromRaw(raw), 'https://github.com/Owner/MyRepo');
});

test('planDirectoryAutoAdd skips installed, user-removed, adult (when gated), and unverified repos', () => {
  const installed = 'https://raw.githubusercontent.com/alice/one/builds/repo.json';
  const removed = 'https://raw.githubusercontent.com/bob/two/master/repo.json';
  const adult = 'https://raw.githubusercontent.com/carol/xxx-repo/builds/repo.json';
  const unverified = 'https://raw.githubusercontent.com/dave/dead/builds/repo.json';
  const fresh = 'https://raw.githubusercontent.com/erin/fresh/builds/repo.json';

  const plan = planDirectoryAutoAdd({
    directoryAddresses: [installed, removed, adult, unverified, fresh, fresh],
    installedRepositories: ['https://github.com/alice/one'],
    removedRepositories: ['https://github.com/bob/two'],
    officialRepositories: [
      { url: 'https://github.com/dave/dead', rawRepoUrl: unverified, verified: false },
    ],
    adultAllowed: false,
  });

  assert.deepEqual(plan.toProbe, [fresh]);
  assert.equal(plan.skipped.length, 4);
  assert.ok(plan.skipped.some((s) => s.url === installed && s.reason === 'already installed'));
  assert.ok(plan.skipped.some((s) => s.url === removed && s.reason === 'removed by user'));
  assert.ok(plan.skipped.some((s) => s.url === adult && s.reason.includes('adult')));
  assert.ok(plan.skipped.some((s) => s.url === unverified && s.reason.includes('unverified')));
});

test('isAdultRepository flags only all-adult plugin lists and adult names, keeping mixed repos visible', () => {
  assert.equal(
    isAdultRepository({
      name: 'MixedRepo',
      plugins: [plugin('A', { tvTypes: ['NSFW'] as never }), plugin('B', { tvTypes: ['Movie'] as never })],
    }),
    false
  );
  assert.equal(
    isAdultRepository({
      name: 'MixedPluginRepo',
      plugins: [plugin('A', { tvTypes: ['Movie', 'TvSeries', 'NSFW'] as never })],
    }),
    false
  );
  assert.equal(
    isAdultRepository({
      name: 'AllAdultRepo',
      plugins: [plugin('A', { tvTypes: ['NSFW'] as never }), plugin('B', { tvTypes: ['NSFW', 'Others'] as never })],
    }),
    true
  );
  assert.equal(
    isAdultRepository({
      name: 'NormalRepo',
      plugins: [plugin('A', { tvTypes: ['Movie'] as never }), plugin('B', { tvTypes: ['TvSeries'] as never })],
    }),
    false
  );
  assert.equal(isAdultRepository({ name: 'Special 18+ Repo', plugins: [plugin('A')] }), true);
});

test('buildDirectoryRepository and mergeCatalogueRepositories deduplicate and enforce adult gate', () => {
  const dirOk = buildDirectoryRepository({
    url: 'https://raw.githubusercontent.com/org/fresh/builds/repo.json',
    name: 'Fresh Repo',
    plugins: [plugin('A', { language: 'es' }), plugin('B', { language: 'es' })],
  });
  const dirAdult = buildDirectoryRepository({
    url: 'https://raw.githubusercontent.com/org/adult/builds/repo.json',
    name: 'Adult Repo',
    plugins: [plugin('X', { tvTypes: ['NSFW'] as never })],
  });
  const dirDup = buildDirectoryRepository({
    url: 'https://raw.githubusercontent.com/org/curated/master/repo.json',
    name: 'Curated Copy',
    plugins: [plugin('C', { language: 'en' })],
  });

  assert.equal(dirOk.source, 'directory');
  assert.equal(dirOk.language, 'Spanish');
  assert.equal(dirAdult.adult, true);
  assert.equal(dirAdult.category, 'Adult');

  const curated = [
    {
      id: 'curated',
      name: 'Curated',
      internalName: 'curated',
      description: 'Already curated',
      url: 'https://github.com/org/curated',
      rawRepoUrl: 'https://raw.githubusercontent.com/org/curated/builds/repo.json',
      category: 'Community' as const,
      language: 'English',
      verified: true,
      documentKind: 'repository' as const,
    },
  ];

  const gated = mergeCatalogueRepositories(curated, [dirOk, dirAdult, dirDup], false);
  assert.deepEqual(
    gated.map((r) => r.id),
    ['curated', dirOk.id]
  );

  const ungated = mergeCatalogueRepositories(curated, [dirOk, dirAdult, dirDup], true);
  assert.deepEqual(
    ungated.map((r) => r.id),
    ['curated', dirOk.id, dirAdult.id]
  );
});
