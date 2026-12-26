import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { addressMark, MAX_REMOVALS, REMOVALS_KEY, RemovalLedger, noteLibraryRemovals } from './removals.ts';
import { classifyKey } from './datastoreCategories.ts';
import { isProfileKey } from '../../profiles/profileKeys.ts';

/** What was removed on purpose: remembered long enough, readable by nobody else. */

function store() {
  const values = new Map<string, string>();
  return {
    values,
    getString: (key: string) => values.get(key) ?? '',
    setObject: (key: string, value: unknown) => void values.set(key, JSON.stringify(value)),
  };
}

test('a removal is remembered with its time, per kind, and after a restart', () => {
  const datastore = store();
  let now = 100;
  const ledger = new RemovalLedger(datastore, () => now);
  assert.equal(ledger.at('library', 'dune|2021'), undefined);
  ledger.note('library', ['dune|2021']);
  now = 200;
  ledger.note('history', ['dune|2021']);
  assert.equal(ledger.at('library', 'dune|2021'), 100);
  assert.equal(new RemovalLedger(datastore).at('history', 'dune|2021'), 200);
});

test('no name is stored, and the list stays on this computer and with its profile', () => {
  const datastore = store();
  new RemovalLedger(datastore).note('library', ['a very private title|1999']);
  assert.doesNotMatch(datastore.values.get(REMOVALS_KEY)!, /private/);
  assert.equal(classifyKey(REMOVALS_KEY), 'excluded');
  assert.equal(isProfileKey(REMOVALS_KEY), true);
});

test('another profile reads its own list from the same ledger', () => {
  const datastore = store();
  const ledger = new RemovalLedger(datastore, () => 1);
  ledger.note('search', ['mine']);
  const first = datastore.values.get(REMOVALS_KEY)!;
  datastore.values.delete(REMOVALS_KEY);
  assert.equal(ledger.at('search', 'mine'), undefined);
  datastore.values.set(REMOVALS_KEY, first);
  assert.equal(ledger.at('search', 'mine'), 1);
});

test('emptying a list forgets its marks and keeps the others', () => {
  const ledger = new RemovalLedger(store(), () => 5);
  ledger.note('history', ['1']);
  ledger.note('library', ['a']);
  ledger.clear('history');
  assert.equal(ledger.at('history', '1'), undefined);
  assert.equal(ledger.at('library', 'a'), 5);
});

test('the list does not grow without end: the oldest marks go first', () => {
  let now = 0;
  const datastore = store();
  const ledger = new RemovalLedger(datastore, () => ++now);
  ledger.note('library', ['first']);
  ledger.note('history', Array.from({ length: MAX_REMOVALS }, (_, i) => String(i)));
  assert.equal(ledger.at('library', 'first'), undefined);
  assert.equal(ledger.at('history', '0'), 2);
  assert.ok(datastore.values.get(REMOVALS_KEY)!.length < 80_000);
});

test('a damaged list is an empty one', () => {
  const datastore = store();
  datastore.values.set(REMOVALS_KEY, '{"salt":');
  const ledger = new RemovalLedger(datastore, () => 3);
  assert.equal(ledger.at('library', 'a'), undefined);
  ledger.note('library', ['a']);
  assert.equal(ledger.at('library', 'a'), 3);
});

test('taking a title out of the library notes the title, its positions, or only the one address', () => {
  const ledger = new RemovalLedger(store(), () => 9);
  let entries = [{ key: 'a', urls: ['1', '2'] }, { key: 'b', urls: ['3'] }];
  let progress = [{ key: 'a', season: 1, episode: 2 }, { key: 'b' }];
  const library = { exportAll: () => ({ entries, progress }) };
  const answer = noteLibraryRemovals(ledger, library, () => {
    entries = [{ key: 'a', urls: ['1'] }];
    progress = [{ key: 'a', season: 1, episode: 2 }];
    return true;
  });
  assert.equal(answer, true);
  assert.equal(ledger.at('library', 'b'), 9);
  assert.equal(ledger.at('progress', 'b||'), 9);
  assert.equal(ledger.at('library', addressMark('a', '2')), 9);
  assert.equal(ledger.at('library', 'a'), undefined);
  assert.equal(ledger.at('progress', 'a|1|2'), undefined);
});

test('every place that removes one thing notes it', () => {
  // The failure is silent: the title goes, and the next merge brings it back.
  const main = fs.readFileSync(path.join(import.meta.dirname, '../../main.ts'), 'utf8');
  for (const channel of [
    'library:removeEntry',
    'library:clearProgress',
    'history:deleteItem',
    'history:deleteItems',
    'bookmarks:remove',
    'bookmarks:toggle',
    'api:removeSearchHistory',
    'search:removeSaved',
  ]) {
    const start = main.indexOf(`'${channel}'`);
    assert.ok(start > 0, channel);
    const handler = main.slice(start, main.indexOf('ipcMain.handle(', start));
    assert.match(handler, /removals\.note\(|noteLibraryRemovals\(removals/, channel);
  }
});
