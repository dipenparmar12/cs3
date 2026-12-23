import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildInventory } from './inventoryView.ts';
import {
  currentInspectorTarget,
  EMPTY_INSPECTOR_HISTORY,
  extensionTarget,
  historyHasNext,
  historyHasPrevious,
  openInspectorTarget,
  providerTarget,
  repositoryState,
  repositoryTarget,
  resolveInspectorTarget,
  sameTarget,
  stepInspectorHistory,
  targetInInventory,
  targetKey,
} from './inspectorModel.ts';
import type { ProviderTreeRepository, SitePlugin } from '../../types/plugin.ts';

const NONE = {
  query: '',
  tags: new Set<string>(),
  languages: new Set<string>(),
  categories: new Set<string>(),
  status: 'all',
};

function tree(): ProviderTreeRepository[] {
  return [
    {
      url: 'https://example.test/repo/plugins.json',
      name: 'Repo A',
      extensions: [
        {
          internalName: 'ExtA',
          name: 'Extension A',
          version: 2,
          enabled: true,
          effectivelyEnabled: true,
          providers: [
            {
              name: 'Provider One',
              lang: 'en',
              supportedTypes: ['MOVIE'],
              enabled: true,
              effectivelyEnabled: true,
              extensionName: 'Extension A',
            },
          ],
        },
      ],
    },
  ];
}

function inventory(query = '') {
  return buildInventory({
    tree: tree(),
    official: [],
    adultAllowed: true,
    filters: { ...NONE, query },
  });
}

function plugin(name: string): SitePlugin {
  return {
    url: `https://example.test/${name}.cs3`,
    status: 1,
    version: 3,
    name,
    internalName: name,
    language: 'en',
  };
}

test('repository, extension and provider targets resolve with a relationship trail', () => {
  const inv = inventory();
  const key = inv.repositories[0].key;

  const repo = resolveInspectorTarget(inv, repositoryTarget(key));
  assert.equal(repo?.repository.name, 'Repo A');
  assert.deepEqual(repo?.trail.map((step) => step.kind), ['repository']);

  const ext = resolveInspectorTarget(inv, extensionTarget(key, 'ExtA'));
  assert.equal(ext?.extension?.installed, true);
  assert.deepEqual(ext?.trail.map((step) => step.label), ['Repo A', 'Extension A']);
  assert.equal(ext?.extension?.providers[0].name, 'Provider One');

  const provider = resolveInspectorTarget(inv, providerTarget(key, 'ExtA', 'Provider One'));
  assert.equal(provider?.provider?.name, 'Provider One');
  assert.deepEqual(provider?.trail.map((step) => step.kind), ['repository', 'extension', 'provider']);
});

test('a listing-only extension resolves as not installed and carries its plugin data', () => {
  const inv = inventory();
  const key = inv.repositories[0].key;
  const resolved = resolveInspectorTarget(
    inv,
    extensionTarget(key, 'OnlyListed'),
    [plugin('OnlyListed')]
  );
  assert.equal(resolved?.extension?.installed, false);
  assert.equal(resolved?.extension?.plugin?.version, 3);
  assert.equal(resolved?.extension?.name, 'OnlyListed');
});

test('a missing extension or provider keeps the parent trail and marks what is missing', () => {
  const inv = inventory();
  const key = inv.repositories[0].key;
  const missingExt = resolveInspectorTarget(inv, extensionTarget(key, 'Gone'));
  assert.equal(missingExt?.missing, 'extension');
  assert.deepEqual(missingExt?.trail.map((step) => step.kind), ['repository']);

  const missingProvider = resolveInspectorTarget(inv, providerTarget(key, 'ExtA', 'Gone'));
  assert.equal(missingProvider?.missing, 'provider');
  assert.equal(missingProvider?.extension?.name, 'Extension A');
  assert.deepEqual(missingProvider?.trail.map((step) => step.kind), ['repository', 'extension']);
});

test('a target outside the current filter does not exist in the filtered inventory', () => {
  const all = inventory();
  const filtered = inventory('no-such-match');
  const key = all.repositories[0].key;
  const target = providerTarget(key, 'ExtA', 'Provider One');
  assert.equal(targetInInventory(all, target), true);
  assert.equal(targetInInventory(filtered, target), false, 'filtered inventory is empty');
  assert.equal(targetInInventory(all, extensionTarget(key, 'Gone')), false);
});

test('history pushes, deduplicates the current target and drops the old forward branch', () => {
  let history = EMPTY_INSPECTOR_HISTORY;
  const repo = repositoryTarget('repo');
  const ext = extensionTarget('repo', 'ExtA');
  const provider = providerTarget('repo', 'ExtA', 'Provider One');

  history = openInspectorTarget(history, repo);
  history = openInspectorTarget(history, repo);
  assert.equal(history.entries.length, 1, 'repeating the current target adds no step');

  history = openInspectorTarget(history, ext);
  history = openInspectorTarget(history, provider);
  assert.equal(history.entries.length, 3);
  assert.equal(historyHasPrevious(history), true);
  assert.equal(historyHasNext(history), false);

  const back = stepInspectorHistory(history, -1);
  assert.ok(sameTarget(back.target, ext));
  assert.equal(historyHasNext(back.history), true);

  const branched = openInspectorTarget(back.history, repo);
  assert.equal(branched.entries.length, 3, 'new target after Back keeps the past and drops Forward');
  assert.deepEqual(branched.entries.map(targetKey), [targetKey(repo), targetKey(ext), targetKey(repo)]);
  assert.equal(branched.entries.some((entry) => sameTarget(entry, provider)), false);
  assert.equal(historyHasNext(branched), false);
  assert.ok(sameTarget(currentInspectorTarget(branched), repo));
});

test('history steps stay inside the list and return the same history at an edge', () => {
  let history = openInspectorTarget(EMPTY_INSPECTOR_HISTORY, repositoryTarget('repo'));
  const before = stepInspectorHistory(history, -1);
  assert.equal(before.history, history);
  const after = stepInspectorHistory(history, 1);
  assert.equal(after.history, history);
  assert.ok(sameTarget(after.target, repositoryTarget('repo')));
});

test('provider targets and repository keys are stable strings', () => {
  assert.equal(targetKey(repositoryTarget('r')), 'repo:r');
  assert.equal(targetKey(extensionTarget('r', 'E')), 'ext:r:E');
  assert.equal(targetKey(providerTarget('r', 'E', 'P')), 'prov:r:E:P');
});

test('repository state labels distinguish not added, off, no providers, mixed and on', () => {
  const base = inventory().repositories[0];
  assert.equal(repositoryState(base).label, 'On');
  assert.equal(repositoryState({ ...base, installed: false }).label, 'Not added');
  assert.equal(
    repositoryState({ ...base, installedRepository: { ...base.installedRepository!, enabled: false } }).label,
    'Off'
  );
  assert.equal(repositoryState({ ...base, providerCount: 0 }).label, 'No providers');
  assert.equal(repositoryState({ ...base, enabledProviderCount: 0 }).label, 'Some off');
});

test('a repository whose extensions have not loaded yet is not one without providers', () => {
  const base = inventory().repositories[0];
  const waiting = (effectivelyEnabled: boolean) => ({
    ...base,
    providerCount: 0,
    enabledProviderCount: 0,
    installedRepository: {
      ...base.installedRepository!,
      extensions: [{ internalName: 'New', name: 'New', providers: [], notLoaded: true, effectivelyEnabled }],
    },
  });
  assert.deepEqual(repositoryState(waiting(true)), { label: 'Getting ready', tone: 'neutral' });
  assert.equal(repositoryState(waiting(false)).label, 'Some off');
});
