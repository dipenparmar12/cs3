/**
 *   node --experimental-strip-types --test electron/cs3/extensionFailures.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SitePlugin } from '../../src/types/plugin.ts';
import { buildOf, type ExtensionCopy } from './extensionCopies.ts';
import { ExtensionFailures, FAILURES_KEY, firstThatDownloads, isLastingFailure, worthTrying } from './extensionFailures.ts';

const MISSING = 'HTTP 404 Not Found';
const OFFLINE = 'fetch failed';
const plugin = (version = 1, patch: Partial<SitePlugin> = {}): SitePlugin => ({
  internalName: 'Anime', name: 'Anime TV', status: 1, version, url: `https://host/${version}.cs3`, ...patch,
});
const copy = (repositoryUrl: string, version: number): ExtensionCopy => ({ repositoryUrl, plugin: plugin(version) });
function store() {
  const data = new Map<string, unknown>();
  return { data, getObject: <T,>(key: string, fallback: T) => (data.get(key) as T) ?? fallback, setObject: (key: string, value: unknown) => void data.set(key, value) };
}

test('a missing or wrong file lasts; a connection or a refusal may pass', () => {
  for (const message of [MISSING, 'HTTP 410 Gone', 'SHA-256 mismatch — host did not match', 'Anime v3 does not load (NoClassDefFoundError)']) {
    assert.equal(isLastingFailure(message), true, message);
  }
  for (const message of [OFFLINE, 'HTTP 403 Forbidden', 'HTTP 429 Too Many Requests', 'HTTP 503 Service Unavailable', 'EPERM: operation not permitted', '']) {
    assert.equal(isLastingFailure(message), false, message);
  }
});

test('a file that is not there is taken from the next repository, and remembered as gone', async () => {
  const asked: string[] = [];
  const result = await firstThatDownloads([copy('a', 3), copy('b', 2), copy('c', 1)], async ({ repositoryUrl }) => {
    asked.push(repositoryUrl);
    return repositoryUrl === 'a' ? { ok: false, message: MISSING } : { ok: true };
  });
  assert.deepEqual(asked, ['a', 'b'], 'and stops at the first that arrives');
  assert.equal(result.found?.copy.repositoryUrl, 'b');
  assert.deepEqual(result.gone, [buildOf(plugin(3))]);
});

test('with several reasons, the one that may pass decides', async () => {
  const messages: Record<string, string> = { a: MISSING, b: OFFLINE, c: MISSING };
  const result = await firstThatDownloads([copy('a', 3), copy('b', 2), copy('c', 1)], async ({ repositoryUrl }) => ({ ok: false, message: messages[repositoryUrl] }));
  assert.equal(result.found, null);
  assert.equal(result.message, OFFLINE);
  assert.equal(result.tried.length, 3);
});

test('a failure outlives the app, counts its attempts and goes when the extension installs', () => {
  const disk = store();
  const first = new ExtensionFailures(disk, () => 100);
  first.record('install', plugin(), { message: MISSING, tried: [plugin()] });
  first.record('install', plugin(), { message: MISSING, tried: [plugin()] });

  const reopened = new ExtensionFailures(disk);
  const [entry] = reopened.list();
  assert.deepEqual([entry.name, entry.count, entry.lasting, entry.at], ['Anime TV', 2, true, 100]);
  reopened.clear(['Anime']);
  assert.deepEqual(disk.data.get(FAILURES_KEY), []);
});

test('a run on many passes by a lasting failure until there is a file it has not tried', () => {
  const failures = new ExtensionFailures(store());
  failures.record('install', plugin(), { message: MISSING, tried: [plugin()] });
  assert.equal(worthTrying(failures.get('Anime'), [plugin()]), false, 'the same file would fail again');
  assert.equal(worthTrying(failures.get('Anime'), [plugin(), plugin(2)]), true);
  assert.equal(worthTrying(undefined, [plugin()]), true);

  failures.record('install', plugin(), { message: OFFLINE, tried: [plugin()] });
  assert.equal(worthTrying(failures.get('Anime'), [plugin()]), true, 'the connection may be back');
});

test('a new file on the lists takes the extension out of the failures', () => {
  let told = 0;
  const failures = new ExtensionFailures(store());
  failures.record('install', plugin(), { message: MISSING, tried: [plugin()] });
  failures.setListener(() => told++);
  failures.reconsider(new Map([['Anime', [plugin()]]]));
  assert.equal(failures.list().length, 1);
  assert.equal(told, 0, 'nothing changed, so nobody is told');
  failures.reconsider(new Map([['Anime', [plugin(), plugin(2)]]]));
  assert.equal(failures.list().length, 0);
  assert.equal(told, 1);
});

test('stored rubbish is not a failure', () => {
  const disk = store();
  disk.data.set(FAILURES_KEY, [null, { internalName: 'x' }, 'y']);
  assert.deepEqual(new ExtensionFailures(disk).list(), []);
});
