import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyViewPrefs, readViewPrefs } from './viewPrefs.ts';
import { parseAppearanceChoices, serializeAppearanceChoices } from '../theme/appearanceModel.ts';

function memory(start: Record<string, string> = {}) {
  const map = new Map(Object.entries(start));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
    key: (index: number) => [...map.keys()][index] ?? null,
    get length() { return map.size; },
  };
}

const THEME = 'cs3.appearance.v1';
const classic = JSON.stringify({ version: 1, appearance: 'dark', style: 'classic' });

test('each profile gets its own back, and the theme is one for all', () => {
  const storage = memory();
  applyViewPrefs({ [THEME]: classic, home_hidden_rows: '["a"]', 'not-listed': 'x' }, storage, '@kid');
  assert.equal(storage.getItem(THEME), classic);
  assert.equal(storage.getItem('home_hidden_rows@kid'), '["a"]');
  assert.equal(storage.length, 2);
  assert.deepEqual(readViewPrefs(storage, '@kid'), { [THEME]: classic, home_hidden_rows: '["a"]' });
});

test('a restored theme is heard by the window, so moving the sidebar keeps it', () => {
  const storage = memory();
  // The theme as `AppearanceContext` holds it: choices in memory, all of them written on a change.
  let choices = parseAppearanceChoices(storage.getItem(THEME));
  applyViewPrefs({ [THEME]: classic }, storage, '', (key, value) => {
    if (key === THEME) choices = parseAppearanceChoices(value);
  });
  storage.setItem(THEME, serializeAppearanceChoices({ ...choices, sidebarMode: 'compact' })!);
  assert.deepEqual(parseAppearanceChoices(storage.getItem(THEME)), { appearance: 'dark', style: 'classic', sidebarMode: 'compact' });
});

test('one put back to its default is announced as gone', () => {
  const storage = memory({ [THEME]: classic });
  const heard: Array<[string, string | null]> = [];
  applyViewPrefs({ [THEME]: null }, storage, '', (key, value) => void heard.push([key, value]));
  assert.equal(storage.getItem(THEME), null);
  assert.deepEqual(heard, [[THEME, null]]);
});
