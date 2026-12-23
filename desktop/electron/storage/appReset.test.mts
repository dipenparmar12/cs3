import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RESET_NOTE, planMoves, requestReset, resetAtStart, tidyAfterReset } from './appReset.ts';

/**
 * A reset ends in one of two states: as it was, or fresh. Every test compares
 * the whole folder, byte for byte, because the failure is a file nobody was
 * looking at.
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-reset-'));
let n = 0;
const APP = 'app.dev';

/** A data folder as a used app leaves it. */
function used(extra: Record<string, string> = {}): string {
  const root = path.join(tmp, String(n++));
  const files: Record<string, string> = {
    'cs3_datastore.json': 'library',
    'saved-searches.json': 'searches',
    'profiles/p2/saved-searches.json': 'theirs',
    'extensions/a.cs3': 'code',
    'cs3-runtime/runtime/java': 'java',
    'cs3-runtime/runtime-stamp.json': 'stamp',
    'cs3-runtime/translated/a.jar': 'jar',
    'cs3-runtime/plugin-data/a': 'signed in',
    'bin/mpv': 'mpv',
    'cache/x.json': 'cache',
    'logs/app.log': 'log',
    'Local Storage/leveldb/1': 'theme',
    'Network/Cookies': 'cookies',
    'Local State': 'engine',
    lockfile: '',
    'backups/mine.json': 'backup',
    'holiday.mp4': 'a film',
    ...extra,
  };
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  return root;
}

/** Every file with its content. */
function contents(root: string): Record<string, string> {
  return Object.fromEntries(
    fs
      .readdirSync(root, { recursive: true, encoding: 'utf8' })
      .filter((name) => fs.statSync(path.join(root, name)).isFile())
      .sort()
      .map((name) => [name.split(path.sep).join('/'), fs.readFileSync(path.join(root, name), 'utf8')])
  );
}

const start = (root: string, extra: object = {}) =>
  resetAtStart(root, { appId: APP, holdsLock: () => true, patienceMs: 0, ...extra });
const ask = (root: string, extra: object = {}) => requestReset(root, { appId: APP, keepTools: false, protect: [], ...extra });

const STAYS = { 'Local State': 'engine', lockfile: '', 'backups/mine.json': 'backup', 'holiday.mp4': 'a film' };

test('after a reset only backups, what the engine holds open and unknown files are left', async () => {
  const root = used();
  ask(root);
  const result = start(root);
  assert.deepEqual(result, { state: 'fresh', now: true, unknown: ['holiday.mp4'] });
  // Moved aside, not deleted: nothing of it is where the app looks.
  assert.equal(fs.existsSync(path.join(root, 'cs3_datastore.json')), false);
  await tidyAfterReset(root);
  assert.deepEqual(contents(root), STAYS);
  assert.deepEqual(start(root), { state: 'none' }, 'the next start is an ordinary one');
});

test('kept tools stay with the runtime, and what extensions stored still goes', async () => {
  const root = used();
  ask(root, { keepTools: true });
  start(root);
  await tidyAfterReset(root);
  assert.deepEqual(contents(root), {
    ...STAYS,
    'bin/mpv': 'mpv',
    'cs3-runtime/runtime/java': 'java',
    'cs3-runtime/runtime-stamp.json': 'stamp',
  });
});

test('downloads are never touched, not even inside a folder that is removed', async () => {
  const root = used({ 'cache/films/a.mkv': 'film', 'cache/films/.sub/b.vtt': 'text' });
  ask(root, { protect: [path.join(root, 'cache/films')] });
  start(root);
  await tidyAfterReset(root);
  assert.deepEqual(contents(root), { ...STAYS, 'cache/films/a.mkv': 'film', 'cache/films/.sub/b.vtt': 'text' });
});

test('a download folder that is the data folder itself keeps everything', () => {
  const root = used();
  assert.deepEqual(planMoves(root, { keepTools: false, protect: [root] }).moves, []);
});

test('when one entry cannot be moved, everything goes back and the app says why', () => {
  const root = used();
  const before = contents(root);
  ask(root, { keepTools: true });
  const result = start(root, {
    beforeMove: (name: string) => {
      if (name === 'logs') throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
    },
  });
  assert.deepEqual(result, { state: 'failed', error: 'That file is in use by another program.' });
  assert.deepEqual(contents(root), before);
  assert.deepEqual(start(root), { state: 'none' }, 'it is not tried again by itself');
});

test('cut off at every single move, the next start goes on and ends fresh', async () => {
  const count = planMoves(used(), { keepTools: false, protect: [] }).moves.length;
  assert.ok(count >= 8);
  const module = pathToFileURL(path.join(import.meta.dirname, 'appReset.ts')).href;
  // Each cut is a process that is gone between two moves: no catch, no cleanup.
  const results = Array.from({ length: count }, (_, at) => {
    const root = used();
    ask(root);
    const code = `import { writeSync } from 'node:fs';
      import { resetAtStart } from ${JSON.stringify(module)};
      let n = 0;
      const cut = () => { writeSync(1, 'cut'); process.kill(process.pid, 'SIGKILL'); };
      resetAtStart(${JSON.stringify(root)}, { appId: '${APP}', holdsLock: () => true, beforeMove: () => { if (n++ === ${at}) cut(); } });`;
    const run = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', code], { encoding: 'utf8' });
    // Windows has no signals: a killed process only ends with code 1, as a crashed one does. So the cut says it was reached.
    assert.equal(run.stdout, 'cut', run.stderr);
    assert.notEqual(run.status, 0, 'it went on after the cut');
    return root;
  });
  for (const root of results) {
    assert.equal(start(root).state, 'fresh');
    await tidyAfterReset(root);
    assert.deepEqual(contents(root), STAYS);
  }
});

test('cut off while moving and then impossible: what an earlier start moved goes back too', () => {
  const root = used();
  const before = contents(root);
  ask(root, { keepTools: true });
  const note = JSON.parse(fs.readFileSync(path.join(root, RESET_NOTE), 'utf8'));
  // An earlier start got this far.
  const aside = path.join(root, `reset-old-${note.id}`);
  fs.mkdirSync(path.join(aside, 'cs3-runtime'), { recursive: true });
  fs.renameSync(path.join(root, 'extensions'), path.join(aside, 'extensions'));
  fs.renameSync(path.join(root, 'cs3-runtime/translated'), path.join(aside, 'cs3-runtime/translated'));
  const result = start(root, {
    beforeMove: () => {
      throw new Error('no');
    },
  });
  assert.equal(result.state, 'failed');
  assert.deepEqual(contents(root), before);
});

test('what cannot go back is kept in a folder of its own, named, and never deleted', async () => {
  const root = used();
  ask(root);
  const result = start(root, {
    beforeMove: (name: string) => {
      // Something writes the library again behind the move, then the move fails.
      if (name !== 'logs') return;
      fs.writeFileSync(path.join(root, 'cs3_datastore.json'), 'written meanwhile');
      throw new Error('no');
    },
  });
  assert.equal(result.state, 'failed');
  assert.ok(result.state === 'failed' && result.left);
  const left = result.state === 'failed' ? result.left! : '';
  assert.equal(fs.existsSync(path.join(root, left, '.cs3-owned.json')), false, 'nothing marks it as deletable');
  assert.equal(fs.readFileSync(path.join(root, left, 'cs3_datastore.json'), 'utf8'), 'library');
  ask(root);
  start(root);
  await tidyAfterReset(root);
  assert.equal(fs.readFileSync(path.join(root, left, 'cs3_datastore.json'), 'utf8'), 'library');
});

test('cut off before the deletion, the next start opens fresh and finishes it', async () => {
  const root = used();
  ask(root);
  start(root);
  // The app was used a moment and went away; its new data must survive.
  fs.writeFileSync(path.join(root, 'cs3_datastore.json'), 'new library');
  assert.deepEqual(start(root), { state: 'fresh', now: false, unknown: [] });
  await tidyAfterReset(root);
  assert.deepEqual(contents(root), { ...STAYS, 'cs3_datastore.json': 'new library' });
});

test('only the copy that holds the lock acts, and only on its own app’s request', () => {
  const root = used();
  ask(root);
  const before = contents(root);
  assert.deepEqual(start(root, { holdsLock: () => false }), { state: 'none' });
  assert.deepEqual(contents(root), before, 'a second copy leaves the request for the first');
  assert.deepEqual(start(root, { appId: 'app.installed' }), { state: 'none' });
  assert.equal(fs.existsSync(path.join(root, RESET_NOTE)), false);
  assert.equal(fs.existsSync(path.join(root, 'cs3_datastore.json')), true);
});

test('a damaged request is dropped, and tidying never deletes a folder without the app’s mark', async () => {
  const root = used({ [RESET_NOTE]: '{"version":1,', 'reset-old-mine/film.mkv': 'a film' });
  assert.deepEqual(start(root), { state: 'none' });
  await tidyAfterReset(root);
  assert.equal(contents(root)['reset-old-mine/film.mkv'], 'a film');
  assert.equal(contents(root)['cs3_datastore.json'], 'library');
});

test('nothing is asked of the lock when there is no request', () => {
  const root = used();
  start(root, {
    holdsLock: () => {
      throw new Error('asked');
    },
  });
});

test('tidying waits while a reset is still to be done', async () => {
  const root = used();
  ask(root);
  const before = contents(root);
  const note = JSON.parse(before[RESET_NOTE]);
  const aside = path.join(root, `reset-old-${note.id}`);
  fs.mkdirSync(aside);
  fs.writeFileSync(path.join(aside, '.cs3-owned.json'), JSON.stringify({ app: 'cloudstream-desktop', kind: 'reset', createdAt: 1 }));
  fs.renameSync(path.join(root, 'extensions'), path.join(aside, 'extensions'));
  await tidyAfterReset(root);
  assert.equal(fs.readFileSync(path.join(aside, 'extensions/a.cs3'), 'utf8'), 'code');
  assert.equal(fs.existsSync(path.join(root, RESET_NOTE)), true);
});

test('the app resets before it opens anything in the data folder', () => {
  const main = fs.readFileSync(path.join(import.meta.dirname, '../main.ts'), 'utf8');
  const at = main.indexOf('= resetAtStart(');
  assert.ok(at > 0);
  for (const opener of ['configureAppStorage({', 'new DatastoreManager()', 'new Logger(', 'new UserProfileService(']) {
    assert.ok(main.indexOf(opener) > at, opener);
  }
});
