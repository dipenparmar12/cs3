import assert from 'node:assert/strict';
import { test } from 'node:test';
import { opensInOwnWindow } from './nativeWindow.ts';

const film = { windows: true, protectedStream: false, chosen: undefined, remembered: false };

test('mpv plays inside the player unless its own window was asked for', () => {
  assert.equal(opensInOwnWindow(film), false);
  assert.equal(opensInOwnWindow({ ...film, remembered: true }), true);
});

test('the button wins over the setting, both ways', () => {
  assert.equal(opensInOwnWindow({ ...film, remembered: true, chosen: false }), false);
  assert.equal(opensInOwnWindow({ ...film, remembered: false, chosen: true }), true);
});

test('the setting never reaches a protected stream or a system that cannot embed', () => {
  assert.equal(opensInOwnWindow({ ...film, remembered: true, protectedStream: true }), false);
  assert.equal(opensInOwnWindow({ ...film, remembered: true, windows: false }), false);
});
