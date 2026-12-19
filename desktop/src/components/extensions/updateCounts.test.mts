/**
 * Opening the Updates tab must not loop.
 *
 *   node --experimental-strip-types src/components/extensions/updateCounts.test.mts
 *
 * 2026-12-19: the Extensions screen threw "Maximum update depth exceeded" as
 * soon as Updates opened. The tab reported its tally from an effect that
 * listed the screen's callback as a dependency; the screen passed an inline
 * arrow that stored a new object; the new state re-rendered the screen, which
 * made a new arrow, which re-ran the effect. Reproduced by rendering the
 * screen under happy-dom (not committed; tests here run under plain Node).
 * Either rule below breaks the cycle; both are pinned.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NO_UPDATE_COUNTS, sameUpdateCounts, settleUpdateCounts } from './updateCounts.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const source = (relative: string) => fs.readFileSync(path.join(here, relative), 'utf8');

test('the same numbers settle to the same object, so React skips the render', () => {
  const prev = { pending: 2, ignored: 1, failed: 0 };
  assert.equal(settleUpdateCounts(prev, { pending: 2, ignored: 1, failed: 0 }), prev);
  assert.equal(settleUpdateCounts(prev, { pending: 2 }), prev, 'a partial report that changes nothing');
  assert.equal(settleUpdateCounts(NO_UPDATE_COUNTS, { pending: 0, ignored: 0, failed: 0 }), NO_UPDATE_COUNTS, 'first report of nothing');
});

test('a changed number is a new object with the rest kept', () => {
  const prev = { pending: 2, ignored: 1, failed: 0 };
  const next = settleUpdateCounts(prev, { failed: 1 });
  assert.notEqual(next, prev);
  assert.deepEqual(next, { pending: 2, ignored: 1, failed: 1 });
  assert.equal(sameUpdateCounts(next, { pending: 2, ignored: 1, failed: 1 }), true);
  assert.equal(sameUpdateCounts(next, prev), false);
});

/** Every dependency array (`}, [ … ]);`) in a file. */
const dependencyArrays = (text: string) => [...text.matchAll(/\},\s*\[([^\]]*)\]\s*\)/g)].map((m) => m[1]);

test("the Updates tab never re-runs an effect because the screen's callback is a new function", () => {
  const tab = source('../ExtensionUpdates.tsx');
  const arrays = dependencyArrays(tab);
  assert.ok(arrays.length > 5, 'the dependency arrays were found');
  for (const deps of arrays) {
    assert.doesNotMatch(deps, /\bonCountsChange\b|\bonUpdated\b/, `a callback prop in [${deps}]`);
  }
  assert.match(tab, /callbacks\.current\.onCountsChange\?\.\(/, 'the tally is reported through the ref');
});

test('the screen hands the Updates tab a stable reporter that keeps equal counts', () => {
  const screen = source('ExtensionsScreen.tsx');
  assert.doesNotMatch(screen, /onCountsChange=\{\s*\(/, 'no inline arrow');
  assert.match(screen, /onCountsChange=\{reportUpdateCounts\}/);
  assert.match(screen, /const reportUpdateCounts = useCallback\(/);
  assert.match(screen, /settleUpdateCounts\(prev, counts\)/);
});
