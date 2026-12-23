import { test } from 'node:test';
import assert from 'node:assert/strict';

import { clampTrayOffset, DEFAULT_TRAY_OFFSET, dragTrayOffset, parseTrayOffset, parseTraySize, resizeTray, TRAY_SIZE_LIMITS } from './trayPosition.ts';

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

test('a resized window grows when its top-left grip moves out, within limits and the app', () => {
  const viewport = { width: 1280, height: 800 };
  assert.deepEqual(resizeTray({ width: 400, height: 300 }, -100, -50, viewport), { width: 500, height: 350 });
  assert.deepEqual(resizeTray({ width: 400, height: 300 }, 300, 400, viewport), { width: TRAY_SIZE_LIMITS.minWidth, height: TRAY_SIZE_LIMITS.minHeight });
  assert.deepEqual(resizeTray({ width: 400, height: 300 }, -2000, -2000, viewport), { width: TRAY_SIZE_LIMITS.maxWidth, height: TRAY_SIZE_LIMITS.maxHeight });
  // A small app window caps it at the window, less the margin and the title bar.
  assert.deepEqual(resizeTray({ width: 400, height: 300 }, -2000, -2000, { width: 600, height: 500 }, 40), { width: 584, height: 444 });
  assert.deepEqual(resizeTray({ width: Number.NaN, height: 300 }, 0, 0, viewport), { width: TRAY_SIZE_LIMITS.minWidth, height: 300 });
});

test('a saved size is read back only when it is two numbers', () => {
  assert.deepEqual(parseTraySize('{"width":420,"height":260}'), { width: 420, height: 260 });
  assert.equal(parseTraySize(null), null);
  assert.equal(parseTraySize('{"width":"420"}'), null);
  assert.equal(parseTraySize('not json'), null);
});
