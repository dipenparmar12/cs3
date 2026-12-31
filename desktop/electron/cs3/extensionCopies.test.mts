/**
 *   node --experimental-strip-types --test electron/cs3/extensionCopies.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SitePlugin } from '../../src/types/plugin.ts';
import { buildOf, copiesToTry, rankCopies, type ExtensionCopy } from './extensionCopies.ts';

const copy = (repositoryUrl: string, version: number, patch: Partial<SitePlugin> = {}): ExtensionCopy => ({
  repositoryUrl,
  plugin: { internalName: 'Anime', name: 'Anime', status: 1, version, url: `https://${repositoryUrl}/Anime.cs3`, ...patch },
});
const from = (copies: ExtensionCopy[]) => copies.map((entry) => entry.repositoryUrl);

test('the newest copy comes first, one marked down last, and a tie keeps the order of the lists', () => {
  assert.deepEqual(
    from(rankCopies([copy('old', 3), copy('down', 9, { status: 0 }), copy('new', 5), copy('new-too', 5), copy('no-file', 7, { url: '' })])),
    ['new', 'new-too', 'old', 'down']
  );
});

test('two repositories pointing at one file are one copy', () => {
  const shared = { url: 'https://host/Anime.cs3', fileHash: 'sha256-AB' };
  assert.deepEqual(from(rankCopies([copy('a', 5, shared), copy('b', 5, { ...shared, fileHash: 'ab' })])), ['a']);
  assert.notEqual(buildOf(copy('a', 5, shared).plugin), buildOf(copy('a', 5, { ...shared, fileHash: 'cd' }).plugin));
});

test('a run on many takes the best copy; one press starts with the one that was pressed', () => {
  const asked = copy('asked', 3);
  const others = [asked, copy('newer', 5), copy('down', 9, { status: 0 })];
  assert.deepEqual(from(copiesToTry(asked, others, { newestFirst: true })), ['newer', 'asked']);
  assert.deepEqual(from(copiesToTry(asked, others, { newestFirst: false })), ['asked', 'newer']);
});

test('one marked down is tried when it was asked for, and never instead of another', () => {
  const down = copy('down', 9, { status: 0 });
  assert.deepEqual(from(copiesToTry(down, [copy('works', 1)], { newestFirst: false })), ['down', 'works']);
  assert.deepEqual(from(copiesToTry(down, [copy('works', 1)], { newestFirst: true })), ['works']);
  assert.deepEqual(from(copiesToTry(down, [], { newestFirst: true })), ['down']);
});
