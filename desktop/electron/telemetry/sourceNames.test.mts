import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSourceNamer } from './sourceNames.ts';

const unlisted = { repository: 'unlisted', extension: 'unlisted', provider: 'unlisted' };
const repositories = [
  { rawRepoUrl: 'https://raw.githubusercontent.com/Phisher98/cloudstream-extensions-phisher/refs/heads/builds/repo.json', url: 'https://github.com/phisher98/cloudstream-extensions-phisher', category: 'Community' as const },
  { rawRepoUrl: 'https://extensions.example.org/repo.json', url: 'https://extensions.example.org/repo.json', category: 'Community' as const },
  { rawRepoUrl: 'https://raw.githubusercontent.com/someone/grown-up/main/repo.json', url: 'https://github.com/someone/grown-up', category: 'Adult' as const },
];
const name = createSourceNamer({ repositories: () => repositories, isBuiltIn: (value) => value === 'PeerTube' });

test('a repository on a public list is named under any of its addresses', () => {
  const expected = { repository: 'phisher98/cloudstream-extensions-phisher', extension: 'Movies', provider: 'Movies HD', version: 7 };
  for (const repositoryId of [repositories[0].rawRepoUrl, repositories[0].url,
    'https://cdn.jsdelivr.net/gh/phisher98/cloudstream-extensions-phisher@builds/repo.json']) {
    assert.deepEqual(name({ provider: 'Movies HD', repositoryId, extensionInternalName: 'Movies', version: 7 }), expected);
  }
  assert.equal(name({ repositoryId: repositories[1].url }).repository, 'extensions.example.org/repo.json');
});

test('anything a viewer added by hand is counted without a name', () => {
  for (const repositoryId of [
    'https://raw.githubusercontent.com/jane-doe/my-private-repo/main/repo.json', 'https://jane:secret@home.example/repo.json',
    'http://192.168.1.20/repo.json', 'https://extensions.example.org/other.json?token=abc', 'C:\\Users\\Jane\\ext.cs3',
    'sideloaded', repositories[2].url,
  ]) {
    assert.deepEqual(name({ provider: 'Jane TV', repositoryId, extensionInternalName: 'JaneTv', version: 1 }), unlisted, repositoryId);
  }
});

test('sources of the app are named, an addon or server the viewer added is not', () => {
  assert.deepEqual(name({ provider: 'PeerTube' }), { repository: 'built-in', extension: 'PeerTube', provider: 'PeerTube' });
  assert.deepEqual(name({ provider: 'Jane’s Jellyfin' }), unlisted);
  assert.deepEqual(name({}), unlisted);
});

test('a provider name that looks like an address falls back to its extension', () => {
  const origin = { repositoryId: repositories[0].url, extensionInternalName: 'Movies' };
  assert.equal(name({ ...origin, provider: 'https://x.example/?user=1' }).provider, 'Movies');
  assert.equal(name({ ...origin, provider: 'x'.repeat(200) }).provider, 'Movies');
});

test('the list is read again when the directory has grown', () => {
  let clock = 0;
  const list = [...repositories];
  const growing = createSourceNamer({ repositories: () => list, isBuiltIn: () => false, now: () => clock });
  const added = 'https://github.com/new/repo';
  assert.equal(growing({ repositoryId: added }).repository, 'unlisted');
  list.push({ rawRepoUrl: added, url: added, category: 'Community' });
  assert.equal(growing({ repositoryId: added }).repository, 'unlisted');
  clock = 11 * 60_000;
  assert.equal(growing({ repositoryId: added }).repository, 'new/repo');
});
