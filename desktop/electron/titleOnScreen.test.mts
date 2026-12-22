/**
 * The title on screen comes first in every queue, and one that was left stops.
 *
 *   node --experimental-strip-types --test electron/titleOnScreen.test.mts
 *
 * The app's own source finding, extension manager and runtime supervisor, with
 * only the Java process played by the test.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { TorrentEngine } from './torrent/torrentEngine.ts';
import { electron, FakeRuntime } from './testing/mainProcess.mts';

const { ContentService } = await import('./contentService.ts');
const { DatastoreManager } = await import('./datastore.ts');
const { PluginManager, buildExtensionUrl } = await import('./pluginManager.ts');
const { SidecarSupervisor } = await import('./cs3/sidecarSupervisor.ts');
const { discoveryBudget } = await import('./cs3/discoveryWalk.ts');

const sites = Array.from({ length: 20 }, (_, i) => `Site ${i + 1}`);
/** Lets everything that can run without an answer or a timer do so. */
const settle = async () => { for (let i = 0; i < 40; i++) await turn(); };

async function app(t: TestContext) {
  const archive = join((electron.app as { getPath(): string }).getPath(), 'extension.cs3');
  writeFileSync(archive, '');
  const datastore = new DatastoreManager();
  datastore.setObject('installed_plugins_list', [
    { internalName: 'extension', filePath: archive, version: 1, isEnabled: true, isOnline: true, meta: { name: 'Extension', internalName: 'extension' } },
  ]);
  const supervisor = new SidecarSupervisor();
  t.after(() => supervisor.stop());
  // Its sites list no page of the title; searches and links stay open until a test answers them.
  const runtime = new FakeRuntime(supervisor, ({ method }) =>
    method === 'load' ? { providers: sites.map((name) => ({ name, supportedTypes: ['Movie'] })) }
      : method === 'providerLoad' ? { json: JSON.stringify({ ok: true, found: false }) } : undefined);
  const plugins = new PluginManager(datastore, supervisor);
  const content = new ContentService(datastore, plugins, {} as TorrentEngine);
  // Nothing here may reach a real torrent site.
  content.getRegistry().saveConfigs(content.getRegistry().getConfigs().map((config) => ({ ...config, enabled: false })));
  await plugins.ensureProviderActive('Site 1').then(settle);
  await plugins.listEnabledProviders('Site 1');
  const asked = (method: string, urgent?: boolean) =>
    runtime.asked.filter((call) => call.method === method && call.params.urgent === urgent);
  return { content, plugins, runtime, asked };
}

const film = { mediaUrl: buildExtensionUrl('Site 1', 'https://site.example/film'), titleOverride: 'Film' };

test('Play is asked for at once while another search holds every place', async (t) => {
  const { content, plugins, runtime, asked } = await app(t);
  void plugins.searchEach('Something else', undefined, () => {});
  await settle();
  const taken = asked('providerSearch').length;
  assert.equal(taken, plugins.searchConcurrency(), 'the other search has all of them');

  void content.getSources(film, undefined, { urgent: true });
  await settle();
  const [own] = asked('providerLoadLinks', true);
  assert.ok(own, 'the site the title was opened from');

  // It has nothing: the first group of the others is asked, all of it at once.
  runtime.say({ id: own.id, ok: true, result: { json: JSON.stringify({ ok: true, links: [] }) } });
  await settle();
  assert.equal(asked('providerSearch', true).length, discoveryBudget(sites.length, plugins.searchConcurrency()).initial);
  assert.equal(asked('providerSearch').length, taken, 'the other search got no further meanwhile');
});

test('a title that was left is stopped a little later, and keeps what its site had given', async (t) => {
  const { content, runtime, asked } = await app(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const open = () => {
    const viewer = new AbortController();
    const rows: number[] = [];
    const run = content.getSources(film, (progress) => rows.push(progress.results.length), { urgent: true, signal: viewer.signal });
    run.catch(() => {});
    return { leave: () => viewer.abort(), rows, run };
  };

  const first = open();
  await settle();
  const [own] = asked('providerLoadLinks', true);
  runtime.say({ partOf: own.id, json: JSON.stringify({ source: 'Site 1', name: 'Film 1080p', url: 'https://cdn.example/film.mkv', quality: 1080, type: 'VIDEO' }) });
  await settle();
  first.leave();
  t.mock.timers.tick(4_000);
  await settle();
  assert.deepEqual(runtime.stopped, []);

  const second = open();
  t.mock.timers.tick(10_000);
  await settle();
  assert.deepEqual(runtime.stopped, [], 'back in time: still the same request');
  assert.equal(second.rows.at(-1), 1);
  assert.equal(asked('providerLoadLinks', true).length, 1);

  second.leave();
  t.mock.timers.tick(5_000);
  await settle();
  assert.deepEqual(runtime.stopped, [own.id]);
  await assert.rejects(second.run);

  const third = open();
  await settle();
  assert.equal(third.rows[0], 1, 'the link it had given is listed when the title is opened again');
});
