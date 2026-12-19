import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyNavigation, pop, push, reset, topOf } from './tabNavigation.ts';
import { overlayAnchor, pruneOverlays, takeOverlay, type OverlayAnchor } from './returnOverlays.ts';

type Item = { url: string };
const same = (a: Item, b: Item) => a.url === b.url;
const odyssey: Item = { url: 'odyssey' };
const other: Item = { url: 'other' };

test('a window opened over a title comes back when Back returns to that title', () => {
  const overlays = new Map<OverlayAnchor, string>();
  let nav = push(emptyNavigation<Item>(), 'home', odyssey, 30, same);
  // The cast window is open over The Odyssey; a title is opened from it.
  overlays.set(overlayAnchor(topOf(nav, 'home'), 'home'), 'cast:Matt Damon');
  nav = push(nav, 'home', other, 30, same);
  pruneOverlays(overlays, nav.stacks);
  // Nothing to reopen over the new title.
  assert.equal(takeOverlay(overlays, overlayAnchor(topOf(nav, 'home'), 'home')), undefined);
  nav = pop(nav, 'home');
  pruneOverlays(overlays, nav.stacks);
  assert.equal(takeOverlay(overlays, overlayAnchor(topOf(nav, 'home'), 'home')), 'cast:Matt Damon');
  // Shown once: a second visit to the same page is plain.
  assert.equal(takeOverlay(overlays, overlayAnchor(topOf(nav, 'home'), 'home')), undefined);
});

test('a plain Back with no window opened keeps nothing to restore', () => {
  const overlays = new Map<OverlayAnchor, string>();
  let nav = push(emptyNavigation<Item>(), 'home', odyssey, 30, same);
  nav = push(nav, 'home', other, 30, same);
  nav = pop(nav, 'home');
  pruneOverlays(overlays, nav.stacks);
  assert.equal(takeOverlay(overlays, overlayAnchor(topOf(nav, 'home'), 'home')), undefined);
});

test('a window opened at a screen root is kept against the screen', () => {
  const overlays = new Map<OverlayAnchor, string>();
  let nav = emptyNavigation<Item>();
  overlays.set(overlayAnchor(topOf(nav, 'search'), 'search'), 'person');
  nav = push(nav, 'search', odyssey, 30, same);
  pruneOverlays(overlays, nav.stacks);
  nav = pop(nav, 'search');
  assert.equal(takeOverlay(overlays, overlayAnchor(topOf(nav, 'search'), 'search')), 'person');
});

test('resetting a screen forgets its windows, other screens keep theirs', () => {
  const overlays = new Map<OverlayAnchor, string>();
  let nav = push(emptyNavigation<Item>(), 'home', odyssey, 30, same);
  overlays.set(overlayAnchor(topOf(nav, 'home'), 'home'), 'home window');
  overlays.set(overlayAnchor(null, 'home'), 'home root window');
  overlays.set(overlayAnchor(null, 'search'), 'search root window');
  nav = reset(nav, 'home');
  pruneOverlays(overlays, nav.stacks, ['home']);
  assert.deepEqual([...overlays.values()], ['search root window']);
});

test('the window stays with its title when push reorders the history', () => {
  const overlays = new Map<OverlayAnchor, string>();
  let nav = push(emptyNavigation<Item>(), 'home', odyssey, 30, same);
  nav = push(nav, 'home', other, 30, same);
  overlays.set(overlayAnchor(topOf(nav, 'home'), 'home'), 'over other');
  // Opening The Odyssey again moves it to the top; "other" is now beneath it.
  nav = push(nav, 'home', { url: 'odyssey' }, 30, same);
  pruneOverlays(overlays, nav.stacks);
  nav = pop(nav, 'home');
  assert.equal(topOf(nav, 'home')?.url, 'other');
  assert.equal(takeOverlay(overlays, overlayAnchor(topOf(nav, 'home'), 'home')), 'over other');
});

test('a page that left the history takes its window with it', () => {
  const overlays = new Map<OverlayAnchor, string>();
  let nav = push(emptyNavigation<Item>(), 'home', odyssey, 30, same);
  overlays.set(overlayAnchor(topOf(nav, 'home'), 'home'), 'stale');
  nav = pop(nav, 'home');
  pruneOverlays(overlays, nav.stacks);
  assert.equal(overlays.size, 0);
});
