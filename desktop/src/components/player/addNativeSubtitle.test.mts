import assert from 'node:assert/strict';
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
    assert.deepEqual(calls, [[vtt, 'English', 'en'], ['https://subs.example/captions.vtt', 'French', undefined]]);
  } finally {
    URL.revokeObjectURL(blob);
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
