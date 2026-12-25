import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  initialQuickSettingsPage,
  isQuickSettingsPage,
  isQuickSettingsShortcut,
  QUICK_SETTINGS_PAGES,
} from './quickSettings.ts';

const keys = (over: Partial<Parameters<typeof isQuickSettingsShortcut>[0]>) => ({
  key: ',',
  code: 'Comma',
  ctrlKey: true,
  metaKey: false,
  shiftKey: true,
  altKey: false,
  ...over,
});

test('the first time, with nothing playing, quick settings opens on Appearance', () => {
  assert.equal(initialQuickSettingsPage({ playerOnScreen: false }), 'appearance');
  assert.equal(initialQuickSettingsPage({ playerOnScreen: false, last: null }), 'appearance');
});

test('it reopens on the page used last', () => {
  assert.equal(initialQuickSettingsPage({ playerOnScreen: false, last: 'privacy' }), 'privacy');
});

test('a stored page that is not a quick settings page is ignored', () => {
  assert.equal(initialQuickSettingsPage({ playerOnScreen: false, last: 'downloads' }), 'appearance');
  assert.equal(initialQuickSettingsPage({ playerOnScreen: false, last: 42 }), 'appearance');
  assert.equal(isQuickSettingsPage('storage'), false);
});

test('with a video on screen it opens on Subtitles, or Playback if that was last', () => {
  assert.equal(initialQuickSettingsPage({ playerOnScreen: true }), 'subtitles');
  assert.equal(initialQuickSettingsPage({ playerOnScreen: true, last: 'appearance' }), 'subtitles');
  assert.equal(initialQuickSettingsPage({ playerOnScreen: true, last: 'player' }), 'player');
});

test('every listed page is a quick settings page', () => {
  assert.ok(QUICK_SETTINGS_PAGES.length > 0);
  for (const id of QUICK_SETTINGS_PAGES) assert.equal(isQuickSettingsPage(id), true);
});

test('Ctrl+Shift+, and Cmd+Shift+, open quick settings, whatever the comma key reports', () => {
  assert.equal(isQuickSettingsShortcut(keys({})), true);
  assert.equal(isQuickSettingsShortcut(keys({ key: '<' })), true);
  assert.equal(isQuickSettingsShortcut(keys({ key: '<', code: undefined })), true);
  assert.equal(isQuickSettingsShortcut(keys({ ctrlKey: false, metaKey: true })), true);
});

test('Ctrl+, without Shift is left to the Settings screen, and Alt does not count', () => {
  assert.equal(isQuickSettingsShortcut(keys({ shiftKey: false })), false);
  assert.equal(isQuickSettingsShortcut(keys({ altKey: true })), false);
  assert.equal(isQuickSettingsShortcut(keys({ ctrlKey: false })), false);
  assert.equal(isQuickSettingsShortcut(keys({ key: '.', code: 'Period' })), false);
});
