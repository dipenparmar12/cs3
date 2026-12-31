import { test } from 'node:test';
import assert from 'node:assert/strict';

import { ExtensionUpdater } from './extensionUpdater.ts';
import { TRANSPORT_ERROR_KINDS, isTransportFailure } from './rpcResult.ts';
import type { DatastoreManager } from '../datastore.ts';
import type { PluginManager } from '../pluginManager.ts';
import type { SitePlugin } from '../../src/types/plugin.ts';

/**
 * Over-the-air extension updates, and the three ways they stopped working.
 *
 * All three were found by reading a real installation rather than a bug report,
 * and all three are silent — the UI reports a successful update in every one of
 * them:
 *
 * 1. **"Update all" read a stale cache.** Measured on that install: the stored
 *    list held 3 entries while a live check found 94. The button updated three
 *    extensions, said "Updated all 3", and left 91 out of date.
 * 2. **An update installed into the wrong directory.** One repository is known
 *    by two URL strings — the curated project page and the raw document it
 *    resolves to — and `installPathFor` keys the directory on the string. The
 *    same install had 311 archives on disk for 219 records, and no backup was
 *    taken for any extension whose record carried the other spelling.
 * 3. **A timeout was reported as a broken extension.** `inspect` turned every
 *    failed RPC into `T4_BLOCKED`, which the updater reads as "does not load"
 *    and rolls back — undoing an update that had downloaded, verified its
 *    SHA-256 and written cleanly.
 */

// --- fakes -----------------------------------------------------------------

function fakeDatastore(): DatastoreManager {
  const store = new Map<string, unknown>();
  return {
    getObject: <T,>(key: string, fallback: T): T => (store.get(key) as T) ?? fallback,
    setObject: (key: string, value: unknown) => store.set(key, value),
  } as unknown as DatastoreManager;
}

interface PluginsOptions {
  repositories: string[];
  /** repositoryUrl -> the plugins it publishes. */
  catalogue: Record<string, SitePlugin[]>;
  installed: Array<{ internalName: string; version: number; meta: SitePlugin }>;
  /** Archives that exist on disk, as `${repoUrl}|${internalName}`. */
  present?: Set<string>;
  verify?: (internalName: string) => { ok: boolean; message: string; tier?: string };
}

function fakePlugins(options: PluginsOptions) {
  const calls = {
    installed: [] as Array<{ internalName: string; repoUrl: string; version?: number; language?: string }>,
    saved: 0,
    preserved: [] as string[],
    rolledBack: [] as string[],
    fetched: [] as string[],
  };

  const present = options.present ?? new Set<string>();

  const plugins = {
    exclusionOf: () => null,
    persist: () => { calls.saved += 1; },
    getInstalledRepositories: () => options.repositories,
    getInstalledPluginRecords: () => options.installed,
    fetchRepository: async (url: string) => {
      calls.fetched.push(url);
      const list = options.catalogue[url];
      if (!list) throw new Error(`no such repository: ${url}`);
      return { repositoryUrl: url, name: url, plugins: list, warnings: [] };
    },
    preserveInstalledVersion: (repoUrl: string, internalName: string) => {
      calls.preserved.push(`${repoUrl}|${internalName}`);
      return present.has(`${repoUrl}|${internalName}`);
    },
    installPlugin: async (plugin: SitePlugin, repoUrl: string) => {
      calls.installed.push({
        internalName: plugin.internalName,
        repoUrl,
        version: plugin.version,
        language: plugin.language,
      });
      present.add(`${repoUrl}|${plugin.internalName}`);
      return { ok: true, message: 'installed' };
    },
    verifyInstalledPlugin: async (internalName: string) =>
      options.verify?.(internalName) ?? { ok: true, message: 'loads', tier: 'T1_DROPIN' },
    archivePathFor: (repoUrl: string, internalName: string) => `${repoUrl}/${internalName}.cs3`,
    rollbackPlugin: async (repoUrl: string, internalName: string) => {
      calls.rolledBack.push(`${repoUrl}|${internalName}`);
      return { ok: true, message: 'restored' };
    },
  };

  return { plugins: plugins as unknown as PluginManager, calls };
}

const RAW = 'https://raw.githubusercontent.com/owner/repo/builds/repo.json';
const PAGE = 'https://github.com/owner/repo';

const remote = (over: Partial<SitePlugin> = {}): SitePlugin => ({
  internalName: 'ShowBox',
  name: 'ShowBox',
  url: `${RAW}/ShowBox.cs3`,
  status: 1,
  version: 8,
  fileHash: 'bbbb',
  ...over,
});

const local = (over: Partial<SitePlugin> = {}) => ({
  internalName: 'ShowBox',
  version: 6,
  meta: { ...remote({ version: 6, fileHash: 'aaaa' }), repositoryUrl: RAW, ...over },
});

test('restoring an ignored update makes its cached candidate actionable immediately', async () => {
  const datastore = fakeDatastore();
  const { plugins } = fakePlugins({ repositories: [RAW], catalogue: { [RAW]: [remote()] }, installed: [local()] });
  const updater = new ExtensionUpdater(datastore, plugins);
  await updater.checkForUpdates();
  updater.ignoreUpdate('ShowBox');
  await updater.checkForUpdates();
  assert.equal(updater.getCachedUpdates()[0]?.ignored, true);
  updater.unignoreUpdate('ShowBox');
  assert.equal(updater.getIgnoredUpdates().ShowBox, undefined);
  assert.equal(updater.getCachedUpdates()[0]?.ignored, false);
});

// --- 1: "update everything" means everything out of date now ----------------

test('update-all re-checks rather than trusting a persisted snapshot', async () => {
  const datastore = fakeDatastore();
  // What a real install looked like: one stale entry cached, more available.
  datastore.setObject('extension_available_updates', [
    { internalName: 'Stale', name: 'Stale', installedVersion: 1, availableVersion: 2,
      repositoryUrl: RAW, downloadUrl: 'x', reason: 'newer' },
  ]);

  const { plugins, calls } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote(), remote({ internalName: 'Second', name: 'Second', version: 4 })] },
    installed: [
      local(),
      { internalName: 'Second', version: 3, meta: { ...remote({ internalName: 'Second', version: 3 }), repositoryUrl: RAW } },
    ],
  });

  const outcomes = await new ExtensionUpdater(datastore, plugins).updateAll();
  const names = calls.installed.map((c) => c.internalName).sort();

  assert.deepEqual(
    names,
    ['Second', 'ShowBox'],
    'the live check finds both; the cached snapshot named neither'
  );
  assert.ok(
    !names.includes('Stale'),
    'and the stale entry, which no repository still offers, is not attempted'
  );
  assert.equal(outcomes.length, 2);
});

// --- 2: install where the extension actually lives --------------------------

test('an update replaces the installed archive, not one beside it', async () => {
  // The record was stamped with the project-page URL — what the curated list
  // stores — while the check iterates the raw document it resolves to.
  const { plugins, calls } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote()] },
    installed: [local({ repositoryUrl: PAGE })],
    present: new Set([`${PAGE}|ShowBox`]),
  });

  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  const outcome = await updater.updatePlugin('ShowBox');

  assert.equal(outcome.ok, true);
  assert.equal(
    calls.installed[0].repoUrl,
    PAGE,
    'installing under the other spelling writes a second archive and orphans the first'
  );
  assert.deepEqual(
    calls.preserved,
    [`${PAGE}|ShowBox`],
    'and the backup has to be taken where the archive actually is, or there is none'
  );
});

test('an update keeps the language and content types the filters read', async () => {
  const known = local({ language: 'de', tvTypes: ['Anime'] });
  const publishes = fakePlugins({ repositories: [RAW], catalogue: { [RAW]: [remote({ language: 'fr' })] }, installed: [known] });
  await new ExtensionUpdater(fakeDatastore(), publishes.plugins).updatePlugin('ShowBox');
  assert.equal(publishes.calls.installed[0].language, 'fr', 'what is published now wins');

  const silent = fakePlugins({ repositories: [RAW], catalogue: { [RAW]: [remote({ language: undefined })] }, installed: [known] });
  await new ExtensionUpdater(fakeDatastore(), silent.plugins).updatePlugin('ShowBox');
  assert.equal(silent.calls.installed[0].language, 'de', 'a list that leaves it out does not erase it');
});

test('a check fills in the details an older update dropped, and saves once', async () => {
  const bare = local({ version: 8 });
  const { plugins, calls } = fakePlugins({
    repositories: [RAW], catalogue: { [RAW]: [remote({ language: 'de', tvTypes: ['Anime'] })] }, installed: [bare],
  });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  await updater.checkForUpdates();
  assert.equal(bare.meta.language, 'de');
  assert.deepEqual(bare.meta.tvTypes, ['Anime']);
  await updater.checkForUpdates();
  assert.equal(calls.saved, 1, 'nothing left to fill, nothing saved');
});

test('another repository listing the same extension does not describe the installed one', async () => {
  const bare = local({ version: 8, language: undefined });
  const mirror = 'https://raw.githubusercontent.com/other/mirror/builds/repo.json';
  const { plugins } = fakePlugins({
    repositories: [mirror], catalogue: { [mirror]: [remote({ language: 'fr' })] }, installed: [bare],
  });
  await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();
  assert.equal(bare.meta.language, undefined);
});

test('the new bytes still come from the repository that published them', async () => {
  const { plugins, calls } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote({ version: 9, url: `${RAW}/ShowBox-v9.cs3` })] },
    installed: [local({ repositoryUrl: PAGE })],
    present: new Set([`${PAGE}|ShowBox`]),
  });

  await new ExtensionUpdater(fakeDatastore(), plugins).updatePlugin('ShowBox');

  assert.ok(calls.fetched.includes(RAW), 'the download is resolved against the live repository');
  assert.equal(calls.installed[0].version, 9, 'and it is the version that repository publishes');
});

test('a rollback goes back to where the archive lives', async () => {
  const { plugins, calls } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote()] },
    installed: [local({ repositoryUrl: PAGE })],
    present: new Set([`${PAGE}|ShowBox`]),
    verify: () => ({ ok: false, message: 'missing classes', tier: 'T4_BLOCKED' }),
  });

  const outcome = await new ExtensionUpdater(fakeDatastore(), plugins).updatePlugin('ShowBox');

  assert.equal(outcome.ok, false);
  assert.deepEqual(
    calls.rolledBack,
    [`${PAGE}|ShowBox`],
    'a rollback aimed at the other spelling restores nothing and reports success'
  );
});

// --- 3: which repository supplies an update ---------------------------------

test('at equal standing the repository the extension came from wins', async () => {
  const OTHER = 'https://raw.githubusercontent.com/mirror/repo/repo.json';
  const { plugins } = fakePlugins({
    // The mirror is iterated first, so without the preference it would win on
    // arrival order alone.
    repositories: [OTHER, RAW],
    catalogue: {
      [OTHER]: [remote({ url: `${OTHER}/ShowBox.cs3` })],
      [RAW]: [remote({ url: `${RAW}/ShowBox.cs3` })],
    },
    installed: [local()],
  });

  const result = await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();

  assert.equal(result.updates.length, 1);
  assert.equal(
    result.updates[0].repositoryUrl,
    RAW,
    'which repository supplies an update must not depend on fetch ordering'
  );
});

test('a genuinely higher version still wins, wherever it is published', async () => {
  const OTHER = 'https://raw.githubusercontent.com/mirror/repo/repo.json';
  const { plugins } = fakePlugins({
    repositories: [RAW, OTHER],
    catalogue: {
      [RAW]: [remote({ version: 8 })],
      [OTHER]: [remote({ version: 12, url: `${OTHER}/ShowBox.cs3` })],
    },
    installed: [local()],
  });

  const result = await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();
  assert.equal(result.updates[0].availableVersion, 12);
  assert.equal(result.updates[0].repositoryUrl, OTHER, 'preference is a tie-break, not a veto');
});

// --- 4: a republished artifact is an update --------------------------------

test('the same version with different bytes is offered, and only with both hashes', async () => {
  const { plugins } = fakePlugins({
    repositories: [RAW],
    catalogue: {
      [RAW]: [
        remote({ version: 6, fileHash: 'sha256-BBBB' }),
        remote({ internalName: 'NoHashes', name: 'NoHashes', version: 3, fileHash: undefined }),
      ],
    },
    installed: [
      local(),
      { internalName: 'NoHashes', version: 3, meta: { ...remote({ internalName: 'NoHashes', version: 3, fileHash: undefined }), repositoryUrl: RAW } },
    ],
  });

  const result = await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();
  const names = result.updates.map((u) => u.internalName);

  assert.deepEqual(names, ['ShowBox']);
  assert.equal(result.updates[0].reason, 'republished');
  assert.ok(
    !names.includes('NoHashes'),
    'a repository publishing no hash gives nothing to compare; treating that as changed would re-download the catalogue forever'
  );
});

test('a mirror cannot claim your copy was republished', async () => {
  /**
   * The 2026-09-19 report: 60 extensions failing every update with a SHA-256
   * mismatch, permanently. Reproduced from the shape the log recorded — 61 of
   * 61 failures were same-version "republished" candidates supplied by
   * `xr3ed/xr3ed-Repo`, a mirror that points `url` at **phisher98's** artifacts
   * while publishing its own hashes and sizes. Its hash therefore describes a
   * build that is not at the address beside it, and no download can ever
   * satisfy it.
   */
  const MIRROR = 'https://raw.githubusercontent.com/mirror/repo/builds/plugins.json';
  const { plugins } = fakePlugins({
    repositories: [RAW, MIRROR],
    catalogue: {
      // The publisher agrees with what is installed: nothing to do.
      [RAW]: [remote({ version: 6, fileHash: 'aaaa' })],
      // The mirror serves the publisher's file under a hash of its own.
      [MIRROR]: [remote({ version: 6, fileHash: 'cccc', url: `${RAW}/ShowBox.cs3` })],
    },
    installed: [local({ version: 6 })],
  });

  const result = await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();

  assert.deepEqual(
    result.updates,
    [],
    'a differing hash at the same version from another repository is two builds, not an update'
  );
});

test('only the maintainer can mark their own extension as not working', async () => {
  /**
   * From the same screen as the mismatch above: `IdlixProvider is marked as not
   * working by its maintainer` was displayed while its own publisher had it at
   * `status: 1`. A third repository in the user's list carried a stale copy of
   * the entry, and any repository could raise the notice — so the app quoted a
   * maintainer who had said no such thing.
   */
  const MIRROR = 'https://raw.githubusercontent.com/mirror/repo/builds/plugins.json';
  const { plugins } = fakePlugins({
    repositories: [RAW, MIRROR],
    catalogue: {
      [RAW]: [remote({ version: 6, status: 1 })],
      [MIRROR]: [remote({ version: 6, status: 0, url: `${MIRROR}/ShowBox.cs3` })],
    },
    installed: [local({ version: 6 })],
  });

  const result = await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();
  assert.deepEqual(result.notices, []);
});

test('the publisher can still say it republished', async () => {
  // The other direction, and the reason this is a repository test rather than a
  // blanket refusal: a real republish from the extension's own repository is
  // exactly what `artifactChanged` exists to catch.
  const MIRROR = 'https://raw.githubusercontent.com/mirror/repo/builds/plugins.json';
  const { plugins } = fakePlugins({
    repositories: [RAW, MIRROR],
    catalogue: {
      [RAW]: [remote({ version: 6, fileHash: 'dddd' })],
      [MIRROR]: [remote({ version: 6, fileHash: 'cccc', url: `${MIRROR}/ShowBox.cs3` })],
    },
    installed: [local({ version: 6 })],
  });

  const result = await new ExtensionUpdater(fakeDatastore(), plugins).checkForUpdates();

  assert.equal(result.updates.length, 1);
  assert.equal(result.updates[0].reason, 'republished');
  assert.equal(result.updates[0].repositoryUrl, RAW);
});

test('updating one extension applies the same rule', async () => {
  // `resolveUpdate` is the other entry point — pressing Update on one row with
  // no cached check — and it carried its own copy of the comparison.
  const MIRROR = 'https://raw.githubusercontent.com/mirror/repo/builds/plugins.json';
  const { plugins, calls } = fakePlugins({
    repositories: [RAW, MIRROR],
    catalogue: {
      [RAW]: [remote({ version: 6, fileHash: 'aaaa' })],
      [MIRROR]: [remote({ version: 6, fileHash: 'cccc', url: `${RAW}/ShowBox.cs3` })],
    },
    installed: [local({ version: 6 })],
  });

  const outcome = await new ExtensionUpdater(fakeDatastore(), plugins).updatePlugin('ShowBox');

  assert.equal(outcome.ok, false);
  assert.deepEqual(calls.installed, [], 'nothing is downloaded for an update that cannot exist');
});

// --- 5: a transport failure is not a verdict --------------------------------

test('the runtime failing to answer is never the extension failing to load', () => {
  // `inspect` used to flatten all of these into `T4_BLOCKED`, which the updater
  // acts on by rolling back a good update.
  for (const kind of ['TIMEOUT', 'SIDECAR_UNAVAILABLE', 'SIDECAR_CRASHED', 'SIDECAR_STOPPED']) {
    assert.equal(isTransportFailure({ ok: false, errorKind: kind }), true, kind);
    assert.ok(TRANSPORT_ERROR_KINDS.has(kind));
  }
});

test('a verdict from the runtime is still a verdict', () => {
  // The sidecar answering "I looked and it does not link" must keep failing the
  // update — that check is the whole reason the backup is taken.
  assert.equal(isTransportFailure({ ok: false, errorKind: 'PROVIDER_NOT_LOADED' }), false);
  assert.equal(isTransportFailure({ ok: false, errorKind: undefined }), false);
  assert.equal(isTransportFailure({ ok: true }), false);
});

// --- 6: Android's defaults, and a scheduler that stops -----------------------

test('updates install automatically on every launch unless someone chose otherwise', () => {
  const datastore = fakeDatastore();
  // What every existing install holds: the old defaults, written back as a
  // side effect of recording `lastCheckedAt`, never chosen by anyone.
  datastore.setObject('extension_update_settings', {
    policy: 'daily',
    autoInstall: false,
    lastCheckedAt: 1,
  });
  const { plugins } = fakePlugins({ repositories: [], catalogue: {}, installed: [] });

  const settings = new ExtensionUpdater(datastore, plugins).getSettings();
  assert.equal(settings.autoInstall, true, "Android's auto_update_plugins defaults to true");
  assert.equal(settings.policy, 'startup', 'and runs on every launch');
});

test('a choice made in Settings is honoured over the default', () => {
  const datastore = fakeDatastore();
  const { plugins } = fakePlugins({ repositories: [], catalogue: {}, installed: [] });
  const updater = new ExtensionUpdater(datastore, plugins);
  updater.schedule = () => {};

  updater.saveSettings({ autoInstall: false, policy: 'manual' });
  // A later bookkeeping write must not turn the choice back into a default.
  updater.saveSettings({ lastCheckedAt: 5 });

  const settings = updater.getSettings();
  assert.equal(settings.autoInstall, false);
  assert.equal(settings.policy, 'manual');
});

test('a check records its time without re-arming the timer', async () => {
  /*
   * `doCheck` recorded `lastCheckedAt` through `saveSettings`, which re-armed
   * the schedule — and under `startup` that meant a thirty-second timer, so the
   * app re-fetched every repository every thirty seconds while it was open.
   */
  const { plugins } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote()] },
    installed: [local()],
  });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  let armed = 0;
  updater.schedule = () => {
    armed += 1;
  };

  await updater.checkForUpdates();
  await updater.updateAll();

  assert.equal(armed, 0, 'bookkeeping re-armed the scheduler');
  assert.ok(updater.getSettings().lastCheckedAt > 0, 'but the check time was still recorded');
});

test('a republish says what happened rather than "from v6 to v6"', async () => {
  const { plugins } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote({ version: 6, fileHash: 'dddd' })] },
    installed: [local({ version: 6 })],
  });

  const outcome = await new ExtensionUpdater(fakeDatastore(), plugins).updatePlugin('ShowBox');

  assert.equal(outcome.ok, true);
  assert.doesNotMatch(outcome.message, /from v6 to v6/);
  assert.match(outcome.message, /latest build/);
});

test('failed updates are auto-ignored so update-all does not hammer them', async () => {
  const ds = fakeDatastore();
  const { plugins, calls } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote({ version: 7 })] },
    installed: [local({ version: 6 })],
    verify: () => ({ ok: false, message: 'syntax error in bytecode', tier: 'T4_BLOCKED' }),
  });

  const updater = new ExtensionUpdater(ds, plugins);

  // First manual update fails
  const outcome = await updater.updatePlugin('ShowBox');
  assert.equal(outcome.ok, false);

  // Extension is now in ignored updates
  const ignored = updater.getIgnoredUpdates();
  assert.ok(ignored.ShowBox, 'ShowBox should be auto-ignored on failure');
  assert.equal(ignored.ShowBox.isAutoIgnored, true);
  assert.match(ignored.ShowBox.reason, /syntax error/);

  // Subsequent check annotates it as ignored
  const check = await updater.checkForUpdates();
  assert.equal(check.updates[0].ignored, true);

  // A subsequent updateAll skips it!
  const prevInstalledCount = calls.installed.length;
  const outcomes = await updater.updateAll();
  assert.equal(outcomes.length, 0, 'ignored update should be skipped by updateAll');
  assert.equal(calls.installed.length, prevInstalledCount, 'no install should have been attempted');
});

test('a failed update says nothing about the next version, or about another file under the same number', async () => {
  const ds = fakeDatastore();
  const catalogue = { [RAW]: [remote({ version: 7 })] };
  let loads = false;
  const { plugins } = fakePlugins({ repositories: [RAW], catalogue, installed: [local({ version: 6 })], verify: () => (loads ? { ok: true, message: 'loads' } : { ok: false, message: 'bad bytecode' }) });
  const updater = new ExtensionUpdater(ds, plugins);
  await updater.updateAll();
  assert.deepEqual((await updater.checkForUpdates()).updates.map((u) => [u.ignored, u.tryAgain]), [[true, false]]);
  assert.deepEqual(updater.failedUpdates().map((f) => [f.internalName, f.lasting, f.kind]), [['ShowBox', true, 'update']]);

  catalogue[RAW] = [remote({ version: 7, fileHash: 'cccc' })];
  assert.equal((await updater.checkForUpdates()).updates[0].ignored, false, 'a rebuilt file is a new chance');
  assert.deepEqual(updater.failedUpdates(), [], 'and no longer a problem');

  await updater.updatePlugin('ShowBox');
  catalogue[RAW] = [remote({ version: 8 })];
  loads = true;
  assert.equal((await updater.updateAll()).length, 1, 'so is the next version');
});

test('an update that could not be reached is tried again by the next run on many', async () => {
  const { plugins, calls } = fakePlugins({ repositories: [RAW], catalogue: { [RAW]: [remote({ version: 7 })] }, installed: [local({ version: 6 })] });
  let online = false;
  const install = plugins.installPlugin.bind(plugins);
  Object.assign(plugins, { installPlugin: async (p: SitePlugin, url: string) => (online ? install(p, url) : { ok: false, message: 'fetch failed' }) });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  await updater.updateAll();
  assert.deepEqual((await updater.checkForUpdates()).updates.map((u) => [u.ignored, u.tryAgain]), [[true, true]], 'under Problems until then');
  online = true;
  assert.deepEqual((await updater.updateAll()).map((o) => o.ok), [true]);
  assert.equal(calls.installed.length, 1);
  assert.deepEqual(updater.failedUpdates(), []);
});

test('a version the viewer skipped stays skipped, and the next one is offered', async () => {
  const catalogue = { [RAW]: [remote({ version: 7 })] };
  const { plugins } = fakePlugins({ repositories: [RAW], catalogue, installed: [local({ version: 6 })] });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  await updater.checkForUpdates();
  updater.ignoreUpdate('ShowBox');
  assert.equal((await updater.updateAll()).length, 0);
  assert.deepEqual(updater.failedUpdates(), [], 'a choice is not a problem');
  catalogue[RAW] = [remote({ version: 8 })];
  assert.equal((await updater.updateAll()).length, 1);
});

test('an update whose file is missing comes from another repository, and the missing file is not offered again', async () => {
  const OTHER = 'https://raw.example/other';
  const record = local({ version: 6 });
  const missing = remote({ version: 9, url: 'https://gone/ShowBox.cs3' });
  const there = remote({ version: 8, url: 'https://there/ShowBox.cs3' });
  const { plugins } = fakePlugins({ repositories: [RAW, OTHER], catalogue: { [RAW]: [missing], [OTHER]: [there] }, installed: [record] });
  Object.assign(plugins, {
    copiesOf: () => [{ plugin: missing, repositoryUrl: RAW }, { plugin: there, repositoryUrl: OTHER }],
    downloadPluginArtifact: async (p: SitePlugin) => (p.url === missing.url ? { ok: false, message: 'HTTP 404 Not Found' } : { ok: true, staged: { plugin: p } }),
    installStagedPlugin: async (staged: { plugin: SitePlugin }) => {
      record.version = staged.plugin.version;
      record.meta = { ...staged.plugin, repositoryUrl: RAW };
      return { ok: true, message: 'installed' };
    },
  });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  const [outcome] = await updater.updateAll();
  assert.deepEqual([outcome.ok, outcome.toVersion], [true, 8]);
  assert.deepEqual((await updater.checkForUpdates()).updates, [], 'version 9 is not there, so it is not an update');
});

test('ignored updates can be manually ignored and unignored', async () => {
  const ds = fakeDatastore();
  const { plugins } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote({ version: 7 })] },
    installed: [local({ version: 6 })],
  });

  const updater = new ExtensionUpdater(ds, plugins);
  updater.ignoreUpdate('ShowBox', 'Manual ignore');

  let ignored = updater.getIgnoredUpdates();
  assert.ok(ignored.ShowBox);
  assert.equal(ignored.ShowBox.isAutoIgnored, false);

  updater.unignoreUpdate('ShowBox');
  ignored = updater.getIgnoredUpdates();
  assert.equal(ignored.ShowBox, undefined);
});

test('dynamic directory sync and auto-add settings default to enabled and honour user toggles', async () => {
  const ds = fakeDatastore();
  const { plugins } = fakePlugins({
    repositories: [RAW],
    catalogue: { [RAW]: [remote({ version: 6, fileHash: 'aaaa' })] },
    installed: [local({ version: 6 })],
  });

  const updater = new ExtensionUpdater(ds, plugins);
  const defaults = updater.getSettings();
  assert.equal(defaults.autoInstall, true);
  assert.equal(defaults.autoInstallNewExtensions, true);
  assert.equal(defaults.syncCommunityDirectory, true);
  assert.equal(defaults.autoAddRepositories, true);

  const syncCalls: Array<{ autoAdd: boolean; adultAllowed: boolean }> = [];
  updater.setDirectorySyncer(async (options) => {
    syncCalls.push({ autoAdd: options.autoAdd, adultAllowed: options.adultAllowed });
    return {
      discovered: 3,
      added: options.autoAdd ? [{ name: 'PlavioHD', url: 'https://example.test/plavio.json', plugins: 46 }] : [],
      stale: false,
    };
  });

  // Default ON: checkForUpdates invokes syncer with autoAdd: true and reports added repositories.
  const first = await updater.checkForUpdates();
  assert.equal(syncCalls.length, 1);
  assert.equal(syncCalls[0].autoAdd, true);
  assert.equal(first.addedRepositories?.length, 1);
  assert.equal(first.discoveredRepositories, 3);

  // User disables autoAddRepositories while keeping syncCommunityDirectory enabled.
  updater.saveSettings({ autoAddRepositories: false });
  const second = await updater.checkForUpdates();
  assert.equal(syncCalls.length, 2);
  assert.equal(syncCalls[1].autoAdd, false);
  assert.equal(second.addedRepositories?.length, 0);

  // User disables syncCommunityDirectory: syncer is not called at all.
  updater.saveSettings({ syncCommunityDirectory: false });
  const third = await updater.checkForUpdates();
  assert.equal(syncCalls.length, 2);
  assert.equal(third.addedRepositories, undefined);
});

test('a check remembers how many repositories did not answer', async () => {
  const { plugins } = fakePlugins({
    repositories: ['https://a.test/repo.json', 'https://gone.test/repo.json'],
    catalogue: { 'https://a.test/repo.json': [] },
    installed: [],
  });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  await updater.checkForUpdates();
  assert.deepEqual(updater.getSettings().lastReach, { repositories: 2, unread: 1 });
});

test('bulk updateAll does not re-fetch the same repository per updated extension', async () => {
  const { plugins, calls } = fakePlugins({
    repositories: [RAW],
    catalogue: {
      [RAW]: [
        remote({ internalName: 'One', name: 'One', version: 2 }),
        remote({ internalName: 'Two', name: 'Two', version: 2 }),
        remote({ internalName: 'Three', name: 'Three', version: 2 }),
      ],
    },
    installed: [
      { internalName: 'One', version: 1, meta: { ...remote({ internalName: 'One', name: 'One', version: 1 }), repositoryUrl: RAW } },
      { internalName: 'Two', version: 1, meta: { ...remote({ internalName: 'Two', name: 'Two', version: 1 }), repositoryUrl: RAW } },
      { internalName: 'Three', version: 1, meta: { ...remote({ internalName: 'Three', name: 'Three', version: 1 }), repositoryUrl: RAW } },
    ],
  });
  const updater = new ExtensionUpdater(fakeDatastore(), plugins);
  const outcomes = await updater.updateAll();
  assert.equal(outcomes.length, 3);
  assert.ok(outcomes.every((o) => o.ok));
  assert.equal(calls.fetched.length, 1, 'repository fetched once during checkForUpdates, not N+1 times');
});
