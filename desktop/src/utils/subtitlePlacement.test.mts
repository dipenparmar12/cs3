/**
 * Subtitle placement: centred means centred, and a dragged line lands where it
 * was dropped.
 *
 * The bug this pins: "Center" drew the line 5% left of the middle, because the
 * cue box was capped at 90% width while still anchored at the left edge, and
 * the Left / Right choices shifted that already-off box by a share of the frame,
 * which could push text off screen.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  alignChoiceFor,
  boxOrigin,
  clampSubtitleLift,
  clampSubtitleX,
  dragBoxOrigin,
  mpvHorizontalPlacement,
  placementFromBox,
  subtitleBoxStyle,
  xForAlignChoice,
  SUBTITLE_SNAP_PX,
  type Rect,
} from './subtitlePlacement.ts';

const area: Rect = { left: 100, top: 50, width: 1000, height: 500 };

test('the centred placement draws the box centred on the frame', () => {
  assert.deepEqual(subtitleBoxStyle({ x: 0.5, lift: 0 }), {
    left: '50%',
    top: '100%',
    transform: 'translate(-50%, -100%)',
  });
  // Any width: the box centre equals the area centre.
  for (const width of [80, 300, 999]) {
    const origin = boxOrigin(area, { width, height: 40 }, { x: 0.5, lift: 0 });
    assert.equal(origin.left + width / 2, area.left + area.width / 2);
    assert.equal(origin.top + 40, area.top + area.height);
  }
});

test('left and right keep a line of any width on screen', () => {
  for (const width of [50, 400, 1000]) {
    const left = boxOrigin(area, { width, height: 30 }, { x: 0, lift: 0 });
    const right = boxOrigin(area, { width, height: 30 }, { x: 1, lift: 0 });
    assert.equal(left.left, area.left);
    assert.equal(right.left + width, area.left + area.width);
  }
  const top = boxOrigin(area, { width: 200, height: 60 }, { x: 0.5, lift: 100 });
  assert.equal(top.top, area.top);
});

test('reading a box back gives the placement that drew it', () => {
  const size = { width: 260, height: 48 };
  for (const placement of [
    { x: 0.2, lift: 30 },
    { x: 0.8, lift: 70 },
    { x: 0, lift: 100 },
    { x: 1, lift: 55 },
  ]) {
    const origin = boxOrigin(area, size, placement);
    const read = placementFromBox(area, { ...origin, ...size });
    assert.ok(Math.abs(read.x - placement.x) < 0.001, `x ${read.x} vs ${placement.x}`);
    assert.ok(Math.abs(read.lift - placement.lift) < 0.11, `lift ${read.lift} vs ${placement.lift}`);
  }
});

test('a drop near the centre line snaps onto it, and near the bottom onto the resting line', () => {
  const size = { width: 300, height: 40 };
  const centredLeft = area.left + (area.width - size.width) / 2;
  const near = placementFromBox(area, { left: centredLeft + SUBTITLE_SNAP_PX - 1, top: 200, ...size });
  assert.equal(near.x, 0.5);
  assert.equal(near.snappedX, true);
  const far = placementFromBox(area, { left: centredLeft + SUBTITLE_SNAP_PX + 10, top: 200, ...size });
  assert.notEqual(far.x, 0.5);
  assert.equal(far.snappedX, false);

  const resting = placementFromBox(area, { left: centredLeft, top: area.top + area.height - size.height - 5, ...size });
  assert.equal(resting.lift, 0);
});

test('a drag follows the hand from where the line was grabbed and stays inside the area', () => {
  const size = { width: 200, height: 40 };
  const grab = { x: 30, y: 10 };
  assert.deepEqual(dragBoxOrigin(area, size, { x: 400, y: 300 }, grab), { left: 370, top: 290 });
  assert.deepEqual(dragBoxOrigin(area, size, { x: -500, y: -500 }, grab), { left: area.left, top: area.top });
  assert.deepEqual(dragBoxOrigin(area, size, { x: 5000, y: 5000 }, grab), {
    left: area.left + area.width - size.width,
    top: area.top + area.height - size.height,
  });
});

test('stored values outside the range are pulled back in', () => {
  assert.equal(clampSubtitleX(-3), 0);
  assert.equal(clampSubtitleX(7), 1);
  assert.equal(clampSubtitleX('0.3'), 0.5);
  assert.equal(clampSubtitleX(Number.NaN), 0.5);
  assert.equal(clampSubtitleLift(150), 100);
  assert.equal(clampSubtitleLift(-1), 0);
  assert.equal(clampSubtitleLift(undefined), 0);
});

test('the panel chips match the three fixed placements and nothing else', () => {
  assert.equal(alignChoiceFor(xForAlignChoice('left')), 'left');
  assert.equal(alignChoiceFor(xForAlignChoice('center')), 'center');
  assert.equal(alignChoiceFor(xForAlignChoice('right')), 'right');
  assert.equal(alignChoiceFor(0.31), 'custom');
});

test('mpv gets the side and margin nearest the placement', () => {
  assert.equal(mpvHorizontalPlacement(0.5).align, 'center');
  assert.deepEqual(mpvHorizontalPlacement(0), { align: 'left', margin: 25 });
  assert.deepEqual(mpvHorizontalPlacement(1), { align: 'right', margin: 25 });
  const l = mpvHorizontalPlacement(0.25);
  const r = mpvHorizontalPlacement(0.75);
  assert.equal(l.align, 'left');
  assert.equal(r.align, 'right');
  assert.equal(l.margin, r.margin);
  assert.ok(l.margin > 25);
});

test('the native cue box is not capped at 90% from the left edge', () => {
  // Chromium lays each cue's display box out absolutely from `left: 0` across
  // the full width. A `max-width` below 100% with `margin: 0 auto` cannot
  // centre an absolutely positioned box, so the cap left every centred line
  // 5% left of the middle (verified by rendering it in Electron).
  const here = path.dirname(fileURLToPath(import.meta.url));
  const css = fs.readFileSync(path.join(here, '..', 'sources.css'), 'utf8');
  const rules = [...css.matchAll(/::-webkit-media-text-track-display\s*\{([^}]*)\}/g)].map((m) => m[1]);
  assert.ok(rules.length > 0);
  for (const body of rules) {
    assert.doesNotMatch(body, /max-width\s*:\s*(?!100%|none)/, 'cue display box must not be width-capped');
  }
});
