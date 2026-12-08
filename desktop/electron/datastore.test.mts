import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// The datastore resolves its directory through Electron. Supply a temp profile
// while running the real datastore and filesystem code under the Node runner.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'electron') {
      return {
        url: 'data:text/javascript,export const app = { getPath: () => process.env.CS3_TEST_DATASTORE };',
        shortCircuit: true,
      };
    }
    return nextResolve(specifier === './profiles/profileKeys' ? specifier + '.ts' : specifier, context);
  },
});
const { DatastoreManager } = await import('./datastore.ts').finally(() => hooks.deregister());

function gate() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => { open = resolve; });
  return { promise, open };
}

for (const changeWhileWriting of [false, true]) {
  const scenario = changeWhileWriting ? 'with a newer value' : 'without a newer value';
  test(`synchronous flush persists during a pending background write ${scenario}`, async (t) => {
    const dir = fs.mkdtempSync(join(tmpdir(), 'cs3-datastore-'));
    process.env.CS3_TEST_DATASTORE = dir;
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const store = new DatastoreManager();
    const started = gate();
    const resume = gate();
    const writeFile = fs.promises.writeFile;
    t.mock.method(fs.promises, 'writeFile', async (...args: Parameters<typeof writeFile>) => {
      started.open();
      await resume.promise;
      return writeFile(...args);
    });

    const readValue = () => JSON.parse(fs.readFileSync(join(dir, 'cs3_datastore.json'), 'utf8')).datastore._String.setting;
    store.setString('setting', 'background');
    const background = store.flush();
    try {
      await started.promise;
      if (changeWhileWriting) store.setString('setting', 'latest');
      store.flushSync();
      assert.equal(readValue(), changeWhileWriting ? 'latest' : 'background');
    } finally {
      resume.open();
      await background;
    }
    assert.equal(readValue(), changeWhileWriting ? 'latest' : 'background');
  });
}

test('an Android import reports failure and restores the previous state if its database write fails', async (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'cs3-datastore-import-'));
  process.env.CS3_TEST_DATASTORE = dir;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new DatastoreManager();
  const backup = join(dir, 'backup.json');
  fs.writeFileSync(backup, JSON.stringify({ datastore: { _String: { setting: 'incoming' } } }));
  store.setString('setting', 'previous');
  store.flushSync();

  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === join(dir, 'cs3_datastore.json')) throw new Error('database replacement denied');
    rename(from, to);
  });
  const result = store.importBackupFile(backup);
  assert.equal(result.success, false);
  assert.equal(store.getString('setting'), 'previous');
  assert.equal(new DatastoreManager().getString('setting'), 'previous');
  t.mock.restoreAll();
  await store.flush();
  assert.equal(new DatastoreManager().getString('setting'), 'previous');

  assert.equal(store.importBackupFile(backup).success, true);
  assert.equal(new DatastoreManager().getString('setting'), 'incoming');
});

test('an Android import leaves the database alone when its recovery snapshot cannot be written', (t) => {
  const dir = fs.mkdtempSync(join(tmpdir(), 'cs3-datastore-snapshot-'));
  process.env.CS3_TEST_DATASTORE = dir;
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new DatastoreManager();
  const backup = join(dir, 'backup.json');
  fs.writeFileSync(backup, JSON.stringify({ datastore: { _String: { setting: 'incoming' } } }));
  fs.mkdirSync(join(dir, 'cs3_datastore_snapshot.json'));
  store.setString('setting', 'previous');
  store.flushSync();

  assert.equal(store.importBackupFile(backup).success, false);
  assert.equal(store.getString('setting'), 'previous');
  assert.equal(new DatastoreManager().getString('setting'), 'previous');
});
