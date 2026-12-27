import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { placeOf } from './dataInventory.ts';

/**
 * Every file the app names in its data folder is on the reset's list.
 *
 * Read from the sources, as `ipcSurface.test.mts` does: a store added next
 * month and not listed would survive a reset without a word.
 */

const electronDir = path.resolve(import.meta.dirname, '..');
const sources = fs
  .readdirSync(electronDir, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'))
  .map((name) => ({ name, text: fs.readFileSync(path.join(electronDir, name), 'utf8') }));

/** Names that are not directly inside the data folder, each with where they are. */
const ELSEWHERE: Record<string, string> = {
  'subtitles.index.json': 'the download folder, with the subtitles',
  '.info.json': 'the download folder, beside the film',
  'runtime-stamp.json': 'cs3-runtime/',
  'saved-elsewhere.json': 'backups/',
  'restore-running.json': 'backups/',
  'before-restore.json': 'backups/',
  'dht-nodes.json': 'cache/torrent-state/',
  'iptv-channels.json': 'cache/',
  'manifest.json': 'the bundled runtime, read only',
  'result.json': 'the audit tool’s own folder',
  'official_repositories.json': 'an address, not a file',
  'channels.json': 'an address, not a file',
  'repo.json': 'an address, not a file',
  'repos.json': 'an address, not a file',
  'plugins.json': 'an address, not a file',
  'CS.json': 'an address, not a file',
  'package.json': 'the app itself',
  '.cs3-owned.json': 'inside folders the app owns',
};

test('every JSON file the main process names has a place in the inventory', () => {
  const missing = new Set<string>();
  for (const { name, text } of sources) {
    for (const [, file] of text.matchAll(/['"`]([\w.-]+\.json)['"`]/g)) {
      if (!placeOf(file) && !(file in ELSEWHERE)) missing.add(`${file} (${name})`);
    }
  }
  assert.deepEqual([...missing], [], 'add it to DATA_PLACES, or to ELSEWHERE with where it is');
});

test('every folder made directly in the data folder has a place in the inventory', () => {
  const named = new Set<string>();
  const patterns = [
    /path\.join\(\s*app\.getPath\('userData'\),\s*'([^']+)'/g,
    /path\.join\(\s*(?:this\.root|this\.dataDir|storage\.dataDir|appDir)\s*,\s*'([^']+)'/g,
  ];
  for (const { name, text } of sources) {
    // The runtime's own `dataDir` is `cs3-runtime/`.
    if (/sidecarSupervisor|runtimeProvisioner/.test(name)) continue;
    for (const pattern of patterns) for (const [, folder] of text.matchAll(pattern)) named.add(folder);
  }
  assert.ok(named.size >= 8, [...named].join(', '));
  assert.deepEqual([...named].filter((name) => !placeOf(name)), []);
});

test('what must stay stays, and what a person did goes', () => {
  for (const name of ['backups', 'lockfile', 'SingletonLock', 'Local State', 'reset-pending.json', 'reset-old-1234abcd']) {
    assert.equal(placeOf(name)?.reset, 'keep', name);
  }
  for (const name of [
    'cs3_datastore.json', 'cs3_datastore.json.tmp', 'cs3_datastore.json.corrupt-1', 'profiles', 'Local Storage', 'Partitions',
    'extensions', 'cs3-community.json', 'cs3-tool-probes.json', 'Network', 'cs3-ratings-cache.json',
  ]) {
    assert.equal(placeOf(name)?.reset, 'remove', name);
  }
  assert.equal(placeOf('bin')?.reset, 'tools');
  for (const name of ['CloudStream', 'My films', 'Downloads', 'holiday.mp4', 'cs3-notes.txt']) assert.equal(placeOf(name), undefined, name);
});
