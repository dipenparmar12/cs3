import { test } from 'node:test';
import assert from 'node:assert/strict';

import { isAppPage } from './ipcSender.ts';

const packaged = 'file:///C:/Users/Me/AppData/Local/Programs/cs3/resources/app.asar/dist/index.html';
const dev = 'http://localhost:5173';

test('the packaged page and the floating player (same page, a query) are the app', () => {
  assert.equal(isAppPage(packaged, packaged, true), true);
  assert.equal(isAppPage(`${packaged}?floatingPlayer=1`, packaged, true), true);
  assert.equal(isAppPage(`${packaged}#/search`, packaged, true), true);
});

test('a drive letter in another case is the same file on Windows only', () => {
  const lower = packaged.replace('file:///C:', 'file:///c:');
  assert.equal(isAppPage(lower, packaged, true), true);
  assert.equal(isAppPage(lower, packaged, false), false);
});

test('a remote page, another local file or a data URL is not the app', () => {
  assert.equal(isAppPage('https://evil.example/index.html', packaged, true), false);
  assert.equal(isAppPage('file:///C:/Users/Me/Downloads/index.html', packaged, true), false);
  assert.equal(isAppPage('file:///C:/Users/Me/AppData/Local/Programs/cs3/resources/app.asar/dist/other.html', packaged, true), false);
  assert.equal(isAppPage('data:text/html,<script></script>', packaged, true), false);
  // The same path on another machine's share is another file.
  assert.equal(isAppPage(packaged.replace('file:///', 'file://server/'), packaged, true), false);
});

test('in development any path on the dev server is the app; another port is not', () => {
  assert.equal(isAppPage('http://localhost:5173/?floatingPlayer=1', dev, true), true);
  assert.equal(isAppPage('http://localhost:5174/', dev, true), false);
  assert.equal(isAppPage('http://127.0.0.1:5173/', dev, true), false);
});

test('no frame (destroyed or navigated away) is refused, as is garbage', () => {
  assert.equal(isAppPage(null, packaged, true), false);
  assert.equal(isAppPage(undefined, packaged, true), false);
  assert.equal(isAppPage('', packaged, true), false);
  assert.equal(isAppPage('not a url', packaged, true), false);
});
