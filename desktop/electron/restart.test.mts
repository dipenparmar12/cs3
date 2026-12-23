import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { RESTART_EXIT_CODE, relaunchOptions } from './restart.ts';

/** A restart that starts nothing is an app that closes by itself. */

test('an installed app starts itself again, without the file it was opened with', () => {
  assert.deepEqual(relaunchOptions({}, ['app.exe', '--hidden', 'C:\\film.mkv', 'magnet:?x']), { args: ['--hidden'] });
});

test('a portable build and an AppImage start the file the viewer started, not the unpacked copy', () => {
  assert.equal(relaunchOptions({ PORTABLE_EXECUTABLE_FILE: 'D:\\cs3.exe' }, ['C:\\Temp\\x\\cs3.exe']).execPath, 'D:\\cs3.exe');
  assert.equal(relaunchOptions({ APPIMAGE: '/home/me/cs3.AppImage' }, ['/tmp/.mount_x/cs3']).execPath, '/home/me/cs3.AppImage');
});

test('every restart closes in the usual order, and the dev server starts the app again', () => {
  const main = fs.readFileSync(path.join(import.meta.dirname, 'main.ts'), 'utf8');
  assert.equal(main.match(/app\.relaunch\(/g)?.length, 1, 'only `restartApp` relaunches');
  assert.match(main, /app\.exit\(exitCode\)/);
  const vite = fs.readFileSync(path.join(import.meta.dirname, '../vite.config.ts'), 'utf8');
  assert.match(vite, /RESTART_EXIT_CODE/);
  assert.notEqual(RESTART_EXIT_CODE, 0);
});
