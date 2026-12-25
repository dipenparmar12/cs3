import assert from 'node:assert/strict';
import test from 'node:test';
import { windowsPlayerRegistry } from './windowsPlayer.ts';

const entries = windowsPlayerRegistry(['C:\\Program Files\\CS3\\CS3.exe', 'D:\\dev app']).split('\r\n');

test('Windows is told how to open a file, each part in its own quotes', () => {
  assert.ok(entries.includes('@="\\"C:\\\\Program Files\\\\CS3\\\\CS3.exe\\" \\"D:\\\\dev app\\" \\"%1\\""'));
});

test('CloudStream is offered for a type, never made its default', () => {
  assert.ok(entries.includes('".vob"="CloudStream3.Media"'));
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\.mkv\\OpenWithProgids]'));
  assert.ok(!entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\.mkv]'), 'a type’s own key is left alone');
  assert.ok(entries.filter((line) => line.startsWith('[')).every((line) => line.startsWith('[HKEY_CURRENT_USER\\Software\\')));
});
