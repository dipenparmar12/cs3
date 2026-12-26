/**
 * "Install everything", run by the app's own setup service, extension manager
 * and queue; only the network and the placing of an archive are played.
 *
 *   node --experimental-strip-types --test electron/cs3/installEverything.test.mts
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

const [HOME, GONE, OFF, OWN, DEAD] = ['home', 'gone', 'off', 'own', 'dead'].map((name) => `https://raw.test/${name}/repo.json`) as [string, string, string, string, string];
const plugin = (internalName: string, patch: Partial<SitePlugin> = {}): SitePlugin =>
  ({ url: `https://h/${internalName}.cs3`, status: 1, version: 2, name: internalName, internalName, language: 'en', tvTypes: ['Movie'], fileSize: 10, ...patch }) as SitePlugin;
const archive = join((electron.app as { getPath(): string }).getPath(), 'any.cs3');
writeFileSync(archive, '');

type Item = { plugin: SitePlugin; repositoryUrl: string; switchOn: boolean; adult: boolean };

function setUp(options: { adult?: boolean; installed?: Array<{ name: string; repo: string }> } = {}) {
  const datastore = new DatastoreManager();
  for (const key of ['cs3_disabled_extensions', 'cs3_uninstalled_extensions', 'cs3_bulk_excluded_extensions', 'cs3_language_off_extensions', 'cs3_default_off_allowed', 'cs3_disabled_repositories', 'cs3_removed_repositories', 'cs3_install_everything', 'cs3_adult_content_enabled']) datastore.setObject(key, null);
  datastore.setObject('cs3_content_regions', ['NA']);
  datastore.setObject('installed_repositories_urls', [HOME, GONE, OFF, OWN]);
  datastore.setObject('installed_plugins_list', (options.installed ?? []).map(({ name, repo }) => ({
    internalName: name, filePath: archive, version: 1, isEnabled: true, isOnline: true, meta: { ...plugin(name), repositoryUrl: repo },
  })));
  const plugins = new PluginManager(datastore, new SidecarSupervisor());
  const lists: Record<string, SitePlugin[]> = { [HOME]: [], [GONE]: [], [OFF]: [], [OWN]: [] };
  const read: string[] = [];
  Object.assign(plugins, {
    fetchRepository: async (url: string) => {
      read.push(url);
      if (!lists[url]) throw new Error('unreachable');
      return { repositoryUrl: url, name: url, plugins: lists[url], warnings: [] };
    },
  });
  const bootstrap = new BootstrapService(datastore, plugins);
  if (options.adult) bootstrap.setAdultAllowed(true, { doNotAskAgain: true });
  const queued: Item[] = [];
  const cache = new Map<string, { value: never; fetchedAt: number }>();
  bootstrap.setServices({
    peekListing: (url) => cache.get(url) ?? null,
    putListing: (url, value) => void cache.set(url, { value: value as never, fetchedAt: Date.now() }),
    enqueueInstalls: (items) => void queued.push(...items),
    catalogue: () => [HOME, GONE, OFF, DEAD].map((rawRepoUrl) => ({ id: rawRepoUrl, name: rawRepoUrl, rawRepoUrl, url: rawRepoUrl, verified: rawRepoUrl !== DEAD })) as never,
    sizeOf: (p) => p.fileSize,
  });
  return { datastore, plugins, lists, read, bootstrap, queued, names: () => queued.map((item) => item.plugin.internalName) };
}

/** One extension for each way of being held back, and an installed one of two. */
function excludeSome() {
  const app = setUp({ installed: [{ name: 'MineOff', repo: HOME }, { name: 'InOff', repo: OFF }, { name: 'MineTube YouTube', repo: HOME }] });
  app.plugins.setExtensionsEnabled(['MineOff', 'Off'], false);
  app.datastore.setObject('cs3_uninstalled_extensions', ['Uninstalled']);
  app.plugins.addBulkExcluded(['LeftOut']);
  app.plugins.setRepositoryEnabled(OFF, false);
  app.plugins.removeRepository(GONE);
  app.lists[HOME] = ['Fine', 'Off', 'Uninstalled', 'LeftOut', 'YouTube'].map((name) => plugin(name));
  app.lists[HOME].push(plugin('German', { language: 'de' }));
  app.lists[OWN] = [plugin('Added')];
  app.lists[GONE] = [plugin('FromRemoved')];
  app.lists[OFF] = [plugin('FromOff')];
  return app;
}

test('nothing ticked: every exclusion stands, and the offer said the same numbers', async () => {
  const app = excludeSome();
  const steps: number[] = [];
  const offer = await app.bootstrap.offerEverything((read) => steps.push(read));
  assert.deepEqual(steps, [1, 2, 3, 4, 5]);
  assert.deepEqual([offer.repositories, offer.excludedRepositories, offer.unread], [4, 2, [DEAD]]);
  const sum = (excluded: boolean, platform: boolean) => offer.slices.filter((s) => s.excluded === excluded && s.platform === platform).reduce((n, s) => n + s.count, 0);
  assert.deepEqual([sum(false, false), sum(true, false), sum(false, true)], [3, 5, 1]);
  assert.deepEqual(app.plugins.getInstalledRepositories().includes(GONE), false, 'looking adds nothing');

  assert.deepEqual(app.bootstrap.installEverything({}), { queued: 3, switchedOn: 0 });
  assert.deepEqual(app.names(), ['Fine', 'German', 'Added']);
  assert.deepEqual(app.plugins.getLanguageOffExtensions(), ['German'], 'another language is installed switched off');
  assert.equal(app.plugins.exclusionOf(plugin('MineOff')), 'off');
  assert.deepEqual([app.plugins.repositoryExclusion(OFF), app.plugins.repositoryExclusion(GONE)], ['repository-off', 'repository-removed']);
});

test('with what was excluded: installed ones are on at once, the rest only once they have arrived', async () => {
  const app = excludeSome();
  await app.bootstrap.offerEverything();
  assert.deepEqual(app.bootstrap.installEverything({ includeExcluded: true }), { queued: 8, switchedOn: 2 });
  assert.deepEqual(app.names().sort(), ['Added', 'Fine', 'FromOff', 'FromRemoved', 'German', 'LeftOut', 'Off', 'Uninstalled']);
  assert.deepEqual(app.queued.filter((item) => item.switchOn).map((item) => item.plugin.internalName), ['Off', 'Uninstalled', 'LeftOut']);
  assert.deepEqual([app.plugins.repositoryExclusion(OFF), app.plugins.repositoryExclusion(GONE)], [null, null]);
  assert.ok(app.plugins.getInstalledRepositories().includes(GONE));
  assert.deepEqual(['MineOff', 'InOff'].map((name) => app.plugins.exclusionOf(plugin(name))), [null, null]);
  assert.deepEqual(['Off', 'Uninstalled', 'LeftOut', 'YouTube'].map((name) => app.plugins.exclusionOf(plugin(name))), ['off', 'uninstalled', 'left-out', 'video-platform']);
  assert.equal(app.plugins.exclusionOf(plugin('MineTube YouTube')), 'video-platform', 'a platform nobody was asked about is not "excluded"');

  // The archive is what decides: refused, and the choice stands; here, and it is on.
  const staged = { downloadPluginArtifact: async (p: SitePlugin) => (p.internalName === 'Off' ? { ok: false, message: 'gone' } : { ok: true, staged: p }), installStagedPlugin: async (p: SitePlugin) => ({ ok: true, message: `held back when placed: ${app.plugins.getDisabledExtensions().includes(p.internalName)}` }) };
  Object.assign(app.plugins, staged);
  const counted: string[] = [];
  app.plugins.setSourceObserver({ repository: () => undefined, installed: (source, { ok }) => void counted.push(`${source.internalName} ${ok}`) });
  assert.equal((await app.plugins.installAndSwitchOn(plugin('Off'), HOME)).ok, false);
  assert.equal(app.plugins.exclusionOf(plugin('Off')), 'off');
  app.plugins.setExtensionsEnabled(['LeftOut'], false);
  assert.equal((await app.plugins.installAndSwitchOn(plugin('LeftOut'), HOME)).message, 'held back when placed: false');
  await app.plugins.installAndSwitchOn(plugin('YouTube'), HOME);
  assert.equal(app.plugins.exclusionOf(plugin('YouTube')), null);
  assert.deepEqual(counted, ['Off false', 'LeftOut true', 'YouTube true'], 'counted like any other install');
});

test('with video platforms: only those, installed ones included', async () => {
  const app = excludeSome();
  await app.bootstrap.offerEverything();
  assert.deepEqual(app.bootstrap.installEverything({ includeVideoPlatforms: true }), { queued: 4, switchedOn: 1 });
  assert.deepEqual(app.queued.filter((item) => item.switchOn).map((item) => item.plugin.internalName), ['YouTube']);
  assert.equal(app.plugins.exclusionOf(plugin('MineTube YouTube')), null);
  assert.equal(app.plugins.exclusionOf(plugin('MineOff')), 'off');
});

test('adult content off now is off for the run, even when the offer was made with it on', async () => {
  const app = setUp({ adult: true });
  app.lists[HOME] = [plugin('Fine'), plugin('Adult', { tvTypes: ['NSFW'] })];
  assert.equal((await app.bootstrap.offerEverything()).slices[0]!.adult, 1);
  app.bootstrap.setAdultAllowed(false);
  app.bootstrap.installEverything({ includeExcluded: true, includeVideoPlatforms: true });
  assert.deepEqual(app.names(), ['Fine']);
});

test('a repository that never answers holds nothing up, and Try again reads only what is missing', async (t) => {
  const app = setUp();
  app.lists[HOME] = [plugin('Fine')];
  let answer: (value: unknown) => void = () => {};
  const fetchRepository = app.plugins.fetchRepository;
  Object.assign(app.plugins, { fetchRepository: (url: string, options: object) => (url === DEAD ? new Promise((resolve) => (answer = resolve)) : fetchRepository.call(app.plugins, url, options as never)) });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const waiting = app.bootstrap.offerEverything();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  t.mock.timers.tick(10_000);
  assert.deepEqual((await waiting).unread, [DEAD]);

  // It answers after the numbers were shown: not part of what was agreed to.
  answer({ repositoryUrl: DEAD, name: DEAD, plugins: [plugin('Late')], warnings: [] });
  for (let i = 0; i < 20; i++) await Promise.resolve();
  app.bootstrap.installEverything({});
  assert.deepEqual(app.names(), ['Fine']);

  app.read.length = 0;
  assert.deepEqual((await app.bootstrap.offerEverything()).unread, []);
  assert.deepEqual(app.read, [], 'lists read just now are not read again');
});

test('a run cut short is remembered with its choices, one that finished is not', async () => {
  const app = setUp();
  app.lists[HOME] = [plugin('Fine')];
  await app.bootstrap.offerEverything();
  app.bootstrap.installEverything({ includeExcluded: true });
  const choices = { includeExcluded: true, includeVideoPlatforms: false, includeOtherLanguages: false };
  assert.deepEqual(new BootstrapService(app.datastore, app.plugins).unfinishedEverything(), choices, 'the app was closed halfway');

  app.bootstrap.everythingEnded(true);
  assert.deepEqual(app.bootstrap.unfinishedEverything(), choices, 'stopped: it can go on while the app is open');
  assert.equal(new BootstrapService(app.datastore, app.plugins).unfinishedEverything(), null, 'and is let go with it');

  app.bootstrap.installEverything({});
  app.bootstrap.everythingEnded(false);
  assert.equal(app.bootstrap.unfinishedEverything(), null);
});

test('other languages are switched on only when that is ticked, installed ones too', async () => {
  const app = setUp({ installed: [{ name: 'MineGerman', repo: HOME }] });
  app.plugins.setOffForLanguage(['MineGerman']);
  app.lists[HOME] = [plugin('Fine'), plugin('German', { language: 'de' })];
  const offer = await app.bootstrap.offerEverything();
  assert.equal(offer.languageOff, 1);
  assert.deepEqual(app.bootstrap.installEverything({ includeOtherLanguages: true }), { queued: 2, switchedOn: 1 });
  assert.deepEqual(app.plugins.getLanguageOffExtensions(), []);
  assert.equal(app.plugins.exclusionOf(plugin('MineGerman')), null);
});

/** Downloads as the network would answer, by address; what is placed is reported by its address. */
function serve(app: ReturnType<typeof setUp>, broken: Record<string, string>) {
  const placed: Array<{ plugin: SitePlugin; repositoryUrl: string }> = [];
  Object.assign(app.plugins, {
    downloadPluginArtifact: async (p: SitePlugin, repositoryUrl: string) =>
      broken[p.url] ? { ok: false, message: broken[p.url] } : { ok: true, staged: { plugin: p, repositoryUrl } },
    installStagedPlugin: async (staged: { plugin: SitePlugin; repositoryUrl: string }) => {
      placed.push(staged);
      return { ok: true, message: 'installed.' };
    },
  });
  return placed;
}
const MISSING = 'HTTP 404 Not Found';

test('a missing file is taken from another repository, and what failed is not offered again as an update', async () => {
  const app = setUp();
  const first = plugin('Anime', { version: 5, url: 'https://a/Anime.cs3' });
  const second = plugin('Anime', { version: 4, url: 'https://b/Anime.cs3' });
  app.plugins.setCopySource(() => [{ plugin: second, repositoryUrl: OWN }, { plugin: first, repositoryUrl: HOME }]);
  const placed = serve(app, { [first.url]: MISSING });

  const outcome = await app.plugins.installPlugin(second, OWN, { newest: true });
  assert.equal(outcome.ok, true);
  assert.deepEqual([placed[0].plugin.url, placed[0].repositoryUrl], [second.url, OWN]);
  assert.equal(placed[0].plugin.unavailableBuilds?.length, 1);
  assert.deepEqual(app.plugins.failures.list(), []);
});

test('one press installs what was pressed; a run on many takes the newest', async () => {
  const app = setUp();
  const old = plugin('Anime', { version: 1, url: 'https://a/Anime.cs3' });
  const fresh = plugin('Anime', { version: 9, url: 'https://b/Anime.cs3' });
  app.plugins.setCopySource(() => [{ plugin: old, repositoryUrl: HOME }, { plugin: fresh, repositoryUrl: OWN }]);
  const placed = serve(app, {});
  await app.plugins.installPlugin(old, HOME);
  await app.plugins.installPlugin(old, HOME, { newest: true });
  assert.deepEqual(placed.map((entry) => entry.plugin.version), [1, 9]);
});

test('what cannot be installed leaves the offer after one run, and comes back with a new file', async () => {
  const app = setUp();
  app.lists[HOME] = [plugin('Fine'), plugin('Gone'), plugin('Busy')];
  serve(app, { 'https://h/Gone.cs3': MISSING, 'https://h/Busy.cs3': 'HTTP 503 Service Unavailable' });
  await app.bootstrap.offerEverything();
  app.bootstrap.installEverything({});
  assert.deepEqual(app.names(), ['Fine', 'Gone', 'Busy']);
  for (const item of app.queued.splice(0)) await app.plugins.installPlugin(item.plugin, item.repositoryUrl, { newest: true });

  const offer = await app.bootstrap.offerEverything();
  assert.equal(offer.failedBefore, 1);
  app.bootstrap.installEverything({});
  assert.deepEqual(app.names(), ['Fine', 'Busy'], 'a site that was down is asked again, a missing file is not');

  app.queued.length = 0;
  app.lists[HOME] = [plugin('Gone', { version: 3 })];
  Object.assign(app.bootstrap, { services: { ...(app.bootstrap as never as { services: object }).services, peekListing: () => null } });
  await app.bootstrap.offerEverything();
  app.bootstrap.installEverything({});
  assert.deepEqual(app.names(), ['Gone']);
});
