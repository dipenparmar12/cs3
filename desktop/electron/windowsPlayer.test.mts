import assert from 'node:assert/strict';
import test from 'node:test';
import { windowsPlayerRegistry, windowsPlayerUnregisterRegistry } from './windowsPlayer.ts';

const entries = windowsPlayerRegistry(['C:\\Program Files\\CS3\\CS3.exe', 'D:\\dev app']).split('\r\n');

test('Windows is told how to open a file, each part in its own quotes', () => {
  assert.ok(entries.includes('@="\\"C:\\\\Program Files\\\\CS3\\\\CS3.exe\\" \\"D:\\\\dev app\\" \\"%1\\""'));
});

test('CloudStream is offered for video, audio, and playlist types, never made default', () => {
  assert.ok(entries.includes('".vob"="CloudStream3.Media"'));
  assert.ok(entries.includes('".m3u8"="CloudStream3.Media"'));
  assert.ok(entries.includes('".flac"="CloudStream3.Media"'));
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\.mkv\\OpenWithProgids]'));
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\.m3u\\OpenWithProgids]'));
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\Applications\\CS3.exe\\SupportedTypes]'));
  assert.ok(!entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\.mkv]'), 'a type’s own key is left alone');
  assert.ok(entries.filter((line) => line.startsWith('[')).every((line) => line.startsWith('[HKEY_CURRENT_USER\\Software\\')));
});

test('Explorer context menu is registered for video, audio, and folders under HKCU', () => {
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\SystemFileAssociations\\video\\shell\\PlayWithCloudStream]'));
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\SystemFileAssociations\\audio\\shell\\PlayWithCloudStream]'));
  assert.ok(entries.includes('[HKEY_CURRENT_USER\\Software\\Classes\\Directory\\shell\\PlayWithCloudStream]'));
  assert.ok(entries.includes('@="\\"C:\\\\Program Files\\\\CS3\\\\CS3.exe\\" \\"D:\\\\dev app\\" \\"%V\\""'));
});

test('unregister script cleans up all per-user keys without touching HKLM', () => {
  const unreg = windowsPlayerUnregisterRegistry('C:\\Program Files\\CS3\\CS3.exe').split('\r\n');
  assert.ok(unreg.includes('[-HKEY_CURRENT_USER\\Software\\Classes\\CloudStream3.Media]'));
  assert.ok(unreg.includes('[-HKEY_CURRENT_USER\\Software\\Classes\\Applications\\CS3.exe]'));
  assert.ok(unreg.includes('[-HKEY_CURRENT_USER\\Software\\Classes\\Directory\\shell\\PlayWithCloudStream]'));
  assert.ok(unreg.includes('"CloudStream 3 Desktop"=-'));
  assert.ok(
    unreg
      .filter((line) => line.startsWith('['))
      .every((line) => line.startsWith('[HKEY_CURRENT_USER\\Software\\') || line.startsWith('[-HKEY_CURRENT_USER\\Software\\'))
  );
});
