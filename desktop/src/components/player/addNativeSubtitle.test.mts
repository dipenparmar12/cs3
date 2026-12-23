import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addNativeSubtitle } from './addNativeSubtitle.ts';

test('passes subtitle text from a renderer blob and preserves ordinary URLs', async () => {
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHello';
  const blob = URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' }));
  const calls: unknown[][] = [];
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { cloudstream: { mpvAddSubtitle(...args: unknown[]) { calls.push(args); return { ok: true }; } } },
  });
  try {
    await addNativeSubtitle(blob, 'English', 'en');
    await addNativeSubtitle('https://subs.example/captions.vtt', 'French');
    assert.deepEqual(calls, [[vtt, 'English', 'en', true], ['https://subs.example/captions.vtt', 'French', undefined, true]]);
  } finally {
    URL.revokeObjectURL(blob);
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

test('the page may read back its own subtitle blobs, or mpv never gets them', () => {
  const page = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8');
  assert.match(page, /connect-src[^;]* blob:/);
});
