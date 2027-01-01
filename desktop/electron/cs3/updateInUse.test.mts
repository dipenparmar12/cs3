/**
 * Updating an extension that may be searched at that moment, run by the app's
 * own extension manager; only the Java runtime is played.
 *
 *   node --experimental-strip-types --test electron/cs3/updateInUse.test.mts
 */
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { SitePlugin } from '../../src/types/plugin.ts';
import '../testing/mainProcess.mts';
import { isLastingFailure } from './extensionFailures.ts';
import type { RpcResult } from './rpcResult.ts';

const { DatastoreManager } = await import('../datastore.ts');
const { PluginManager } = await import('../pluginManager.ts');
const { SidecarSupervisor } = await import('./sidecarSupervisor.ts');

const REPO = 'https://raw.test/home/repo.json';
const meta = (version: number) =>
  ({ url: 'https://h/Site.cs3', status: 1, version, name: 'Site', internalName: 'Site', language: 'en', tvTypes: ['Movie'] }) as SitePlugin;
const later = () => {
  let open!: () => void;
  return { promise: new Promise<void>((resolve) => { open = resolve; }), open: () => open() };
};

interface Runtime {
  /** What was asked, as `method version`. */
  asked: string[];
  /** The version that answers. */
  live: string | null;
  /** Counts up when it is started again, holding nothing. */
  run: number;
  inspect?: (version: string) => RpcResult;
  load?: (version: string) => Promise<RpcResult | void> | RpcResult | void;
  search?: () => Promise<void>;
}

/** v1 installed, its archive holding "v1". */
async function setUp() {
  const datastore = new DatastoreManager();
  for (const key of ['cs3_disabled_extensions', 'extension_displaced_archives']) datastore.setObject(key, null);
  const runtime: Runtime = { asked: [], live: null, run: 1 };
  const start = () => {
    const sidecar = new SidecarSupervisor();
    const call = async (method: string, params: Record<string, unknown> = {}): Promise<RpcResult> => {
      const version = typeof params.path === 'string' ? fs.readFileSync(params.path, 'utf8') : '';
      if (method !== 'providerSearch') runtime.asked.push(`${method} ${version}`.trim());
      if (method === 'inspect') return runtime.inspect?.(version) ?? { ok: true, result: { tier: 'T1_NATIVE' } };
      if (method === 'load') {
        const answer = await runtime.load?.(version);
        if (answer) return answer;
        runtime.live = version;
        return { ok: true, result: { tier: 'T1_NATIVE', tierReason: 'fine', providers: [{ name: 'Site', mainUrl: 'https://site.test', lang: 'en' }] } };
      }
      if (method === 'providerSearch') {
        const by = runtime.live;
        await runtime.search?.();
        return { ok: true, result: { byProvider: { Site: JSON.stringify({ ok: true, results: [{ name: `film by ${by}`, url: '/film', type: 'Movie' }] }) } } };
      }
      return { ok: true, result: {} };
    };
    Object.assign(sidecar, { ensureStarted: async () => true, currentRun: () => runtime.run, call });
    return new PluginManager(datastore, sidecar);
  };
  const plugins = start();
  const file = plugins.archivePathFor(REPO, 'Site');
  const folder = path.dirname(file);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(file, 'v1');
  datastore.setObject('installed_plugins_list', [{ internalName: 'Site', url: 'https://h/Site.cs3', filePath: file, version: 1, isEnabled: true, isOnline: true, meta: { ...meta(1), repositoryUrl: REPO } }]);
  const used = start();
  await used.warmProviders();
  const update = (version = 2) => {
    const buffer = Buffer.from(`v${version}`);
    return used.installStagedPlugin({
      plugin: meta(version), repoUrl: REPO, artifact: { url: 'https://h/Site.cs3' }, buffer,
      digest: crypto.createHash('sha256').update(buffer).digest('hex'),
    } as Parameters<typeof used.installStagedPlugin>[0]);
  };
  const record = () => used.getInstalledPluginRecords()[0]!;
  const search = async () => {
    const found: string[] = [];
    await used.searchEach('film', ['Site'], (answer) => void found.push(answer.error ?? answer.results.map((row) => row.name).join()));
    return found;
  };
  return { plugins: used, runtime, start, update, search, record, files: () => fs.readdirSync(folder).map((name) => fs.readFileSync(path.join(folder, name), 'utf8')) };
}

test('the version in use is searched until the new one has loaded, and is never unloaded first', async () => {
  const app = await setUp();
  assert.deepEqual(await app.search(), ['film by v1']);
  const loading = later();
  const begun = later();
  app.runtime.load = async () => { begun.open(); await loading.promise; };

  const updated = app.update();
  await begun.promise;
  assert.deepEqual(app.plugins.getProviders().map((provider) => provider.name), ['Site'], 'still offered');
  assert.deepEqual(await app.search(), ['film by v1'], 'answers, and does not wait for the update');
  assert.deepEqual([app.record().version, fs.readFileSync(app.record().filePath!, 'utf8')], [1, 'v1'], 'closing the app now changes nothing');

  // One that is inside the old version when the new one takes over.
  const site = later();
  app.runtime.search = () => site.promise;
  const underWay = app.search();
  await new Promise((resolve) => setTimeout(resolve, 20));
  loading.open();
  assert.equal((await updated).ok, true);
  site.open();
  assert.deepEqual(await underWay, ['film by v1'], 'a search finishes on the version it began with');

  app.runtime.search = undefined;
  assert.deepEqual(await app.search(), ['film by v2']);
  assert.deepEqual([app.record().version, app.files()], [2, ['v2']], 'the old archive is gone');
  assert.deepEqual(app.runtime.asked, ['load v1', 'inspect v2', 'load v2']);
  assert.equal((await app.plugins.verifyInstalledPlugin('Site', app.record().filePath!)).ok, true);

  assert.equal((await app.update(3)).ok, true);
  assert.deepEqual([app.record().version, app.files()], [3, ['v3']]);
});

test('a new version that does not load leaves the old one, its record and its file alone', async () => {
  const app = await setUp();
  app.runtime.inspect = () => ({ ok: true, result: { tier: 'T4_BLOCKED', reason: 'needs android.widget.ScrollView' } });
  const blocked = await app.update();
  assert.equal(blocked.message, 'Site v2 does not load (needs android.widget.ScrollView). The version you had is still in use.');
  assert.equal(isLastingFailure(blocked.message), true, 'not tried again until there is another file');

  app.runtime.inspect = undefined;
  for (const errorKind of ['PLUGIN_ERROR', 'TIMEOUT', 'SIDECAR_CRASHED']) {
    app.runtime.load = () => ({ ok: false, errorKind, error: 'its site did not answer' });
    const failed = await app.update();
    assert.equal(failed.ok, false);
    assert.equal(isLastingFailure(failed.message), false, 'tomorrow may go better');
  }
  app.runtime.load = undefined;
  assert.deepEqual([app.record().version, app.files()], [1, ['v1']]);
  assert.deepEqual(await app.search(), ['film by v1']);
  assert.ok(!app.runtime.asked.includes('unload'));
});

test('a search that loads the old version during the update does not put it back in use', async () => {
  const app = await setUp();
  app.runtime.run++;
  app.runtime.live = null;
  const loading = later();
  const begun = later();
  let first = true;
  app.runtime.load = async (version) => {
    if (version !== 'v2' || !first) return;
    first = false;
    begun.open();
    await loading.promise;
  };
  const updated = app.update();
  await begun.promise;
  assert.deepEqual(await app.search(), ['film by v1'], 'the one it has is loaded for it');
  loading.open();
  assert.equal((await updated).ok, true);
  assert.equal(app.runtime.live, 'v2');
  assert.deepEqual(await app.search(), ['film by v2']);
});

test('closed in the middle of an update, the app starts with the old version and clears up the new file', async () => {
  const app = await setUp();
  const begun = later();
  app.runtime.load = async (version) => { if (version === 'v2') { begun.open(); await new Promise(() => {}); } };
  void app.update();
  await begun.promise;
  assert.deepEqual(app.files().sort(), ['v1', 'v2']);
  // Another extension finishing its update must not take this one's new file.
  app.plugins.sweepDisplacedArchives();
  assert.deepEqual(app.files().sort(), ['v1', 'v2']);

  const next = app.start();
  next.sweepDisplacedArchives();
  assert.deepEqual([next.getInstalledPluginRecords()[0]!.version, app.files()], [1, ['v1']]);
});
