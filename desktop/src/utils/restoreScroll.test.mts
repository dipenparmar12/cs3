/**
 *   node --experimental-strip-types src/utils/restoreScroll.test.mts
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restoreScroll } from './restoreScroll.ts';

/** A 700 px window onto a page whose height the test sets; it clamps as a browser does. */
function page(height: number) {
  let top = 0;
  let clock = 0;
  let frames: Array<() => void> = [];
  const listeners = new Map<string, () => void>();
  const box = {
    scrollHeight: height,
    clientHeight: 700,
    get scrollTop() { return top; },
    set scrollTop(value: number) { top = Math.max(0, Math.min(value, this.scrollHeight - this.clientHeight)); },
    addEventListener: (type: string, run: () => void) => void listeners.set(type, run),
    removeEventListener: (type: string) => void listeners.delete(type),
  };
  const frame = (count = 1) => {
    for (let i = 0; i < count; i++) { clock += 16; const due = frames; frames = []; due.forEach((run) => run()); }
  };
  const restore = (target: number) => restoreScroll(() => box, target, (run) => frames.push(run), () => clock);
  return { box, frame, restore, listeners, waiting: () => frames.length };
}

test('a page that is already tall enough: once, after two frames', () => {
  const p = page(5000);
  p.restore(420);
  p.frame();
  assert.equal(p.box.scrollTop, 0);
  p.frame();
  assert.equal(p.box.scrollTop, 420);
  assert.equal(p.waiting(), 0);
});

test('a page that grows later is scrolled when it has grown', () => {
  const p = page(757);
  p.restore(420);
  p.frame(10);
  assert.equal(p.box.scrollTop, 57, 'as far as it goes meanwhile');
  p.box.scrollHeight = 5640;
  p.frame();
  assert.equal(p.box.scrollTop, 420);
  assert.equal(p.waiting() + p.listeners.size, 0);
});

test('the viewer moving the page, or another screen opening, ends it', () => {
  for (const end of ['wheel', 'keydown', 'cancel']) {
    const p = page(757);
    const cancel = p.restore(420);
    p.frame(3);
    if (end === 'cancel') cancel(); else p.listeners.get(end)!();
    p.box.scrollHeight = 5640;
    p.frame(2);
    assert.equal(p.box.scrollTop, 57, end);
    assert.equal(p.waiting() + p.listeners.size, 0);
  }
});

test('a page that stays short is left alone after three seconds', () => {
  const p = page(757);
  p.restore(420);
  p.frame(200);
  assert.equal(p.waiting() + p.listeners.size, 0);
  p.box.scrollHeight = 5640;
  p.frame();
  assert.equal(p.box.scrollTop, 57);
});

test('to the top, and with nothing to scroll', () => {
  const p = page(300);
  p.restore(0);
  p.frame(2);
  assert.equal(p.waiting(), 0);
  let frames: Array<() => void> = [];
  restoreScroll(() => null, 420, (run) => frames.push(run), () => 0);
  for (let i = 0; i < 3; i++) { const due = frames; frames = []; due.forEach((run) => run()); }
  assert.equal(frames.length, 0);
});
