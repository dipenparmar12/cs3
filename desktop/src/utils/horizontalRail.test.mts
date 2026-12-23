import assert from 'node:assert/strict';
import test from 'node:test';
import { computeRailOverflow, computeRailStep } from './horizontalRail.ts';

test('fits without overflow hides both arrows', () => {
  assert.deepEqual(computeRailOverflow(0, 800, 800), {
    overflows: false,
    canScrollPrev: false,
    canScrollNext: false,
  });
  assert.deepEqual(computeRailOverflow(0, 800, 801), {
    overflows: false,
    canScrollPrev: false,
    canScrollNext: false,
  });
});

test('overflowing rail reports start, middle, and end states accurately', () => {
  assert.deepEqual(computeRailOverflow(0, 800, 2000), {
    overflows: true,
    canScrollPrev: false,
    canScrollNext: true,
  });
  assert.deepEqual(computeRailOverflow(400, 800, 2000), {
    overflows: true,
    canScrollPrev: true,
    canScrollNext: true,
  });
  assert.deepEqual(computeRailOverflow(1200, 800, 2000), {
    overflows: true,
    canScrollPrev: true,
    canScrollNext: false,
  });
});

test('rail step is gap-aware and aligns to item stride', () => {
  // clientWidth=1000, itemWidth=180, gap=20 -> stride=200 -> 5 fit -> step 4 items = 800
  assert.equal(computeRailStep(1000, 180, 20), 800);
  assert.equal(computeRailStep(1000, 180), 720);
  assert.equal(computeRailStep(1000), 850);
  assert.equal(computeRailStep(0), 0);
});
