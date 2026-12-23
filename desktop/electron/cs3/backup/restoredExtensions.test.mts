import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { createBackupSections, restoreExtensions, type KnownPluginRow } from '../backupSections.ts';
import { ExtensionJobQueue, type ExtensionJobRequest, type JobOutcome } from '../extensionJobs.ts';
import { DATASTORE_CATEGORIES } from './datastoreCategories.ts';
import { RESTORED_EXTENSIONS_KEY, RestoredExtensions, type RestoredExtension } from './restoredExtensions.ts';

const REPO = 'https://repo.example/repo.json';
const plugin = (internalName: string) => ({ internalName, name: internalName, version: 1, url: `https://repo.example/${internalName}.cs3` });
const install = (internalName: string, repositoryUrl = REPO) =>
  ({ kind: 'install', plugin: plugin(internalName), repositoryUrl }) as unknown as ExtensionJobRequest;
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** What stays on disk between launches. */
class Disk {
  values = new Map<string, string>();
  installed = new Set<string>();
  getObject<T>(key: string, fallback: T | null = null): T | null {
    return this.values.has(key) ? (JSON.parse(this.values.get(key)!) as T) : fallback;
  }
  setObject(key: string, value: unknown): void { this.values.set(key, JSON.stringify(value)); }
  get waiting(): string[] {
    return this.getObject<{ extensions: RestoredExtension[] }>(RESTORED_EXTENSIONS_KEY)?.extensions.map((row) => row.internalName) ?? [];
  }
}

/** One launch of the app: installs wait until `finish` lets them end. */
function launch(disk: Disk, options: { offline?: string[]; gone?: string[]; concurrency?: number } = {}) {
  const running = new Map<string, (outcome: JobOutcome) => void>();
  const queue = new ExtensionJobQueue({
    concurrency: options.concurrency ?? 2,
    run: (request) => new Promise((resolve) => {
      if (request.kind === 'install') running.set(request.plugin.internalName, resolve);
      else resolve({ ok: true, message: '' });
    }),
  });
  const restored = new RestoredExtensions({ store: disk, queue });
  const target = {
    plugins: {
      getInstalledPlugins: () => [...disk.installed].map(plugin),
      rememberKnownPlugins: () => 0,
      fetchRepository: async (url: string) => {
        if (options.offline?.includes(url)) throw new Error('offline');
        return { plugins: ['a', 'b', 'c', 'd'].filter((name) => !options.gone?.includes(name)).map(plugin) };
      },
    },
    enqueueExtensionJobs: (requests: ExtensionJobRequest[]) => restored.queue(requests),
    isAdultAllowed: () => false,
  } as unknown as Parameters<typeof restoreExtensions>[0];
  return {
    queue,
    restored,
    running,
    resume: () => restored.resume(async (rows) => (await restoreExtensions(target, rows as KnownPluginRow[])).unanswered as RestoredExtension[]),
    finish: async (name: string, ok = true) => {
      if (ok) disk.installed.add(name);
      running.get(name)!({ ok, message: '' });
      running.delete(name);
      await settle();
    },
    /** As `shutdownServices` does it. */
    quit: async () => { restored.hold(); queue.cancelQueued(); for (const end of running.values()) end({ ok: false, message: 'closing' }); await settle(); },
  };
}

test('"Restart now" right after a restore loses no extension', async () => {
  const disk = new Disk();
  const first = launch(disk);
  first.restored.queue([install('a'), install('b'), install('c'), install('d')]);
  await first.finish('a');
  await first.quit();
  assert.deepEqual(disk.waiting, ['b', 'c', 'd']);

  const second = launch(disk, { concurrency: 5 });
  await second.resume();
  assert.deepEqual([...second.running.keys()], ['b', 'c', 'd']);
  for (const name of ['b', 'c', 'd']) await second.finish(name);
  assert.deepEqual(disk.waiting, []);

  const third = launch(disk);
  await third.resume();
  assert.equal(third.running.size, 0);
});

test('a crash is as good as a restart', async () => {
  const disk = new Disk();
  launch(disk).restored.queue([install('a'), install('b'), install('c')]);
  assert.deepEqual(disk.waiting, ['a', 'b', 'c']);
});

test('what failed or was stopped by the viewer does not come back', async () => {
  const disk = new Disk();
  const app = launch(disk, { concurrency: 1 });
  app.restored.queue([install('a'), install('b'), install('c')]);
  await app.finish('a', false);
  assert.deepEqual(disk.waiting, ['b', 'c']);
  app.queue.cancelQueued();
  await settle();
  assert.deepEqual(disk.waiting, ['b']);
  await app.finish('b');
  assert.deepEqual(disk.waiting, []);
});

test('a repository that does not answer is asked again, five launches long', async () => {
  const disk = new Disk();
  const other = 'https://other.example/repo.json';
  const first = launch(disk);
  first.restored.queue([install('a'), install('b', other)]);
  await first.quit();
  const second = launch(disk, { offline: [other] });
  await second.resume();
  await second.finish('a');
  assert.deepEqual(disk.waiting, ['b']);
  for (let turn = 0; turn < 5; turn++) {
    assert.deepEqual(disk.waiting, ['b'], `launch ${turn}`);
    await launch(disk, { offline: [other] }).resume();
  }
  await launch(disk, { offline: [other] }).resume();
  assert.deepEqual(disk.waiting, []);
});

test('one its repository no longer has is let go, and one already here is not installed again', async () => {
  const disk = new Disk();
  const first = launch(disk);
  first.restored.queue([install('a'), install('b'), install('c')]);
  await first.quit();
  disk.installed.add('a');
  const second = launch(disk, { gone: ['b'] });
  await second.resume();
  assert.deepEqual(disk.waiting, ['c']);
  assert.deepEqual([...second.running.keys()], ['c']);
});

test('nothing to go on with asks nobody; a damaged record does no harm', async () => {
  const disk = new Disk();
  for (const saved of [undefined, null, 'x', { extensions: 'x' }, { extensions: [null, { internalName: 'a' }, { internalName: 'a', repositoryUrl: '' }] }]) {
    if (saved !== undefined) disk.setObject(RESTORED_EXTENSIONS_KEY, saved);
    await new RestoredExtensions({ store: disk, queue: launch(disk).queue }).resume(async () => assert.fail('asked'));
  }
});

test('the app uses it: queued through it, held before the queue is cancelled, resumed at start, in no backup', () => {
  const main = readFileSync(new URL('../../main.ts', import.meta.url), 'utf8');
  assert.match(main, /enqueueExtensionJobs: \(requests: ExtensionJobRequest\[\]\) => restoredExtensions\.queue\(requests\)/);
  assert.match(main, /restoredExtensions\.hold\(\);\s*extensionJobs\.cancelQueued\(\);/);
  assert.match(main, /restoredExtensions\.resume\(/);
  assert.equal(DATASTORE_CATEGORIES.some((category) => category.keys?.includes(RESTORED_EXTENSIONS_KEY)), false);
  assert.match(readFileSync(new URL('./datastoreCategories.ts', import.meta.url), 'utf8'), new RegExp(`'${RESTORED_EXTENSIONS_KEY}',`));
  assert.equal(typeof createBackupSections, 'function');
});
