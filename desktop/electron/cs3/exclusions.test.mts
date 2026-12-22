/**
 * What the viewer excluded is left alone by every bulk and automatic action.
 *
 *   node --experimental-strip-types --test electron/cs3/exclusions.test.mts
 *
 * The app's own extension manager, setup and updater; only the network and the
 * placing of an archive are played by the test.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { SitePlugin } from '../../src/types/plugin.ts';
import { electron } from '../testing/mainProcess.mts';

const { DatastoreManager } = await import('../datastore.ts');
const { PluginManager } = await import('../pluginManager.ts');
const { SidecarSupervisor } = await import('./sidecarSupervisor.ts');
const { BootstrapService } = await import('./bootstrap.ts');
const { ExtensionUpdater } = await import('./extensionUpdater.ts');
const { OFFICIAL_REPOSITORIES } = await import('../officialRepositories.ts');

/** Shared packs, which setup installs from whatever the language. */
const [HOME, GONE, OFF] = OFFICIAL_REPOSITORIES.filter((r) => r.verified !== false && !r.adult).map((r) => r.rawRepoUrl);
const plugin = (internalName: string, patch: Partial<SitePlugin> = {}): SitePlugin =>
  ({ url: `https://h/${internalName}.cs3`, status: 1, version: 2, name: internalName, internalName, language: 'en', tvTypes: ['Movie'], ...patch }) as SitePlugin;
const archive = join((electron.app as { getPath(): string }).getPath(), 'any.cs3');
writeFileSync(archive, '');

function setUp(installed: Array<{ name: string; repo: string; language?: string }> = []) {
  const datastore = new DatastoreManager();
  for (const key of ['cs3_disabled_extensions', 'cs3_uninstalled_extensions', 'cs3_bulk_excluded_extensions', 'cs3_language_off_extensions', 'cs3_disabled_repositories', 'cs3_removed_repositories', 'extension_update_settings', 'extension_known_plugins']) datastore.setObject(key, null);
  datastore.setObject('installed_repositories_urls', [HOME, OFF]);
  datastore.setObject('installed_plugins_list', installed.map(({ name, repo, language = 'en' }) => ({
    internalName: name, filePath: archive, version: 1, isEnabled: true, isOnline: true, meta: { ...plugin(name, { version: 1, language }), repositoryUrl: repo },
  })));
  const plugins = new PluginManager(datastore, new SidecarSupervisor());
  const lists: Record<string, SitePlugin[]> = {};
  const read: string[] = [];
  const placed: string[] = [];
  Object.assign(plugins, {
    fetchRepository: async (url: string) => (read.push(url), { repositoryUrl: url, name: url, plugins: lists[url] ?? [], warnings: [] }),
    installPlugin: async (p: SitePlugin) => (placed.push(p.internalName), { ok: true, message: 'installed' }),
  });
  const bootstrap = new BootstrapService(datastore, plugins);
  const queued: string[] = [];
  bootstrap.setServices({ peekListing: () => null, putListing() {}, enqueueInstalls: (items: Array<{ plugin: SitePlugin }>) => void queued.push(...items.map((i) => i.plugin.internalName)) } as never);
  return { datastore, plugins, lists, read, placed, bootstrap, queued };
}
const updaterFor = (app: ReturnType<typeof setUp>) =>
  Object.assign(new ExtensionUpdater(app.datastore, app.plugins), { prefetchUpdates() {} });
const done = (bootstrap: object) => (bootstrap as { running: Promise<void> | null }).running;

const REASONS = ['Off', 'Uninstalled', 'LeftOut', 'YouTube'];
function excludeAll(app: ReturnType<typeof setUp>) {
  app.plugins.setExtensionsEnabled(['Off'], false);
  app.datastore.setObject('cs3_uninstalled_extensions', ['Uninstalled']);
  app.plugins.addBulkExcluded(['LeftOut']);
  app.plugins.setRepositoryEnabled(OFF!, false);
  app.plugins.removeRepository(GONE!);
  app.lists[HOME!] = [...REASONS, 'Fine'].map((name) => plugin(name));
  app.lists[GONE!] = [plugin('FromRemoved')];
  app.lists[OFF!] = [plugin('Seen'), plugin('FromOff')];
}

test('every reason, against every bulk and automatic install', async () => {
  const app = setUp([{ name: 'Seen', repo: OFF! }, { name: 'Known', repo: HOME! }]);
  excludeAll(app);
  const { plugins, bootstrap } = app;
  assert.deepEqual([...REASONS, 'Fine'].map((name) => plugins.exclusionOf(plugin(name), HOME)), ['off', 'uninstalled', 'left-out', 'video-platform', null]);
  assert.equal(plugins.exclusionOf(plugin('FromOff'), OFF), 'repository-off');
  assert.equal(plugins.exclusionOf(plugin('FromRemoved'), GONE), 'repository-removed');

  const rest = await plugins.planRepositoryInstall(HOME!, {});
  assert.deepEqual([rest.plugins.map((p) => p.internalName), rest.userExcluded, rest.defaultOff], [['Fine'], 3, 1], 'install the rest');

  // Newly published: known before, except the ones that just appeared.
  app.datastore.setObject('extension_known_plugins', { [HOME!]: ['Known'], [OFF!]: ['Seen'] });
  const checked = await updaterFor(app).checkForUpdates();
  assert.deepEqual(checked.newExtensions?.map((e) => e.internalName), ['Fine'], 'newly published');

  app.read.length = 0;
  await (bootstrap as unknown as { downloadEverything(): Promise<unknown> }).downloadEverything();
  assert.deepEqual(app.queued, ['Fine'], 'download everything');
  assert.ok(!app.read.includes(GONE!) && !app.read.includes(OFF!), 'neither a removed nor a turned-off repository is read');

  app.read.length = 0;
  bootstrap.setRegions(['NA']);
  await done(bootstrap);
  assert.ok(app.read.length > 0 && !app.read.includes(GONE!), 'a change of region leaves a removed repository out');
  assert.deepEqual(app.placed.filter((name) => REASONS.includes(name) || name.startsWith('From')), []);
});

test('a turned-off extension is updated only when the setting says so, and stays off', async () => {
  const app = setUp([{ name: 'On', repo: HOME! }, { name: 'Off', repo: HOME! }, { name: 'RepoOff', repo: OFF! }]);
  app.lists[HOME!] = [plugin('On'), plugin('Off')];
  app.lists[OFF!] = [plugin('RepoOff')];
  app.plugins.setExtensionsEnabled(['Off'], false);
  app.plugins.setRepositoryEnabled(OFF!, false);
  const updater = updaterFor(app);
  const updated: string[] = [];
  updater.setInstaller(async (updates) => (updated.push(...updates.map((u) => u.internalName)), updates.map((u) => ({ internalName: u.internalName, ok: true, message: '' }))));
  const scheduled = async () => { updated.length = 0; await (updater as unknown as { runScheduledCheck(): Promise<void> }).runScheduledCheck(); updater.stop(); return [...updated].sort(); };

  assert.deepEqual(await scheduled(), ['On']);
  updater.saveSettings({ updateTurnedOff: true });
  assert.deepEqual(await scheduled(), ['Off', 'On', 'RepoOff']);
  assert.deepEqual(app.plugins.getDisabledExtensions(), ['Off']);
  // The switch is read when asked, not when checked.
  assert.deepEqual(updater.getCachedUpdates().filter((u) => u.turnedOff).map((u) => u.internalName), ['Off', 'RepoOff']);
  app.plugins.setExtensionEnabled('Off', true);
  assert.deepEqual(updater.getCachedUpdates().filter((u) => u.turnedOff).map((u) => u.internalName), ['RepoOff']);
});

test('adding a language turns on what setup kept off for it, and nothing the viewer turned off', async () => {
  const app = setUp([{ name: 'Kino', repo: HOME!, language: 'hi' }, { name: 'Mine', repo: HOME!, language: 'hi' }, { name: 'Cine', repo: HOME!, language: 'fr' }]);
  app.plugins.setOffForLanguage(['Kino', 'Mine', 'Cine']);
  app.plugins.setExtensionEnabled('Mine', true);
  app.plugins.setExtensionEnabled('Mine', false);
  assert.deepEqual(['Kino', 'Mine'].map((name) => app.plugins.exclusionOf({ internalName: name })), ['language', 'off']);
  app.bootstrap.setRegions(['IN']);
  await done(app.bootstrap);
  assert.deepEqual(app.plugins.getDisabledExtensions().sort(), ['Cine', 'Mine']);
});

test('an older list is told apart once: setup\'s language switches, and the viewer\'s own', async () => {
  const app = setUp([{ name: 'Mine', repo: HOME! }, { name: 'Kino', repo: HOME!, language: 'hi' }]);
  app.datastore.setObject('cs3_content_regions', null);
  app.bootstrap.setRegions(['GLOBAL']);
  await done(app.bootstrap);
  app.datastore.setString('cs3_language_off_extensions', '');
  app.datastore.setObject('cs3_disabled_extensions', ['Mine', 'Kino', 'NeverInstalled', 'Gone']);
  app.datastore.setObject('cs3_uninstalled_extensions', ['Gone']);
  app.bootstrap.start();
  assert.deepEqual(app.plugins.getLanguageOffExtensions(), ['Kino', 'NeverInstalled']);
  assert.deepEqual(app.plugins.getDisabledExtensions(), ['Mine', 'Kino', 'NeverInstalled', 'Gone'], 'and everything stays off');
  await done(app.bootstrap);
  app.plugins.setExtensionEnabled('Kino', true);
  app.plugins.setExtensionEnabled('Kino', false);
  app.bootstrap.start();
  assert.ok(!app.plugins.getLanguageOffExtensions().includes('Kino'), 'asked once: a later switch is the viewer\'s');
});

test('removing a repository is one decision: added back, its extensions are installed again', async () => {
  const app = setUp([{ name: 'A', repo: HOME! }]);
  app.lists[HOME!] = [plugin('A')];
  assert.deepEqual(app.plugins.removeRepository(HOME!), ['A']);
  assert.equal(app.plugins.exclusionOf(plugin('A'), HOME), 'repository-removed');
  assert.deepEqual((await app.plugins.planRepositoryInstall(HOME!, {})).plugins.map((p) => p.internalName), ['A']);
  assert.equal(app.plugins.exclusionOf(plugin('A'), HOME), null);
});
