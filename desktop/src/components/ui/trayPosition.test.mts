import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clampTrayOffset, DEFAULT_TRAY_OFFSET, dragTrayOffset, parseTrayOffset } from './trayPosition.ts';

const viewport = { width: 1200, height: 800 };
const tray = { width: 400, height: 300 };

test('a spot already on screen is kept', () => {
  assert.deepEqual(clampTrayOffset({ right: 100, bottom: 120 }, tray, viewport), { right: 100, bottom: 120 });
});

test('a spot saved on a bigger screen is pulled back fully on screen', () => {
  // Saved 1500px from the right edge on a wide monitor; this window is 1200 wide.
  assert.deepEqual(clampTrayOffset({ right: 1500, bottom: 900 }, tray, viewport), { right: 792, bottom: 492 });
});

test('dragging past an edge stops at the margin', () => {
  assert.deepEqual(clampTrayOffset({ right: -40, bottom: -5 }, tray, viewport), { right: 8, bottom: 8 });
});

test('a tray that grows when its list opens is moved so its top stays visible', () => {
  const open = { width: 400, height: 700 };
  assert.equal(clampTrayOffset({ right: 20, bottom: 200 }, open, viewport).bottom, 92);
});

test('a tray larger than the window keeps its margin rather than going negative', () => {
  assert.deepEqual(clampTrayOffset({ right: 50, bottom: 50 }, { width: 2000, height: 2000 }, viewport), { right: 8, bottom: 8 });
});

test('dragging right and down moves it toward the corner', () => {
  assert.deepEqual(dragTrayOffset({ right: 100, bottom: 100 }, 30, 40), { right: 70, bottom: 60 });
});

test('only a usable saved offset is read back', () => {
  assert.deepEqual(parseTrayOffset('{"right":40,"bottom":60}'), { right: 40, bottom: 60 });
  assert.equal(parseTrayOffset(null), null);
  assert.equal(parseTrayOffset('not json'), null);
  assert.equal(parseTrayOffset('{"right":"40"}'), null);
  assert.deepEqual(clampTrayOffset(DEFAULT_TRAY_OFFSET, tray, viewport), DEFAULT_TRAY_OFFSET);
});
