/**
 * Persistence that must not lose what it cannot rebuild.
 *
 * Run: node --experimental-strip-types electron/util/jsonFileStore.test.mts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { JsonFileStore, readJsonOrSetAside } from './jsonFileStore.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-jsonstore-'));
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok ${name}`);
}

test('a damaged file is set aside with its bytes, never left to be overwritten', () => {
  const file = path.join(dir, 'damaged.json');
  fs.writeFileSync(file, '{"library": [1, 2');
  const read = readJsonOrSetAside(file, 42);
  assert.equal(read.value, null);
  assert.equal(read.setAside, `${file}.corrupt-42`);
  assert.equal(fs.existsSync(file), false);
  assert.equal(fs.readFileSync(`${file}.corrupt-42`, 'utf8'), '{"library": [1, 2');
});

test('an empty file (power loss after rename) is set aside too', () => {
  const file = path.join(dir, 'empty.json');
  fs.writeFileSync(file, '');
  assert.equal(readJsonOrSetAside(file, 7).setAside, `${file}.corrupt-7`);
});

test('no file yet is the first run: nothing set aside, nothing created', () => {
  const file = path.join(dir, 'absent.json');
  assert.deepEqual(readJsonOrSetAside(file), { value: null, setAside: null });
  assert.equal(fs.readdirSync(dir).some((name) => name.startsWith('absent')), false);
});

test('a good file is read and left in place', () => {
  const file = path.join(dir, 'good.json');
  fs.writeFileSync(file, '{"a":1}');
  assert.deepEqual(readJsonOrSetAside(file), { value: { a: 1 }, setAside: null });
  assert.equal(fs.existsSync(file), true);
});

test('a flush replaces the file whole and leaves no temp file behind', () => {
  const file = path.join(dir, 'store.json');
  let state = { n: 1 };
  const store = new JsonFileStore(file, 1_000, () => state);
  store.flush();
  state = { n: 2 };
  store.flush();
  assert.deepEqual(store.load(), { n: 2 });
  assert.equal(fs.existsSync(`${file}.tmp`), false);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`\n${passed} passed`);
