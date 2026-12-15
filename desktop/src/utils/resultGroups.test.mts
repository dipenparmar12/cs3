/**
 * Result grouping and collapsed non-matching handling.
 *
 *   node --experimental-strip-types src/utils/resultGroups.test.mts
 */
import assert from 'node:assert/strict';
import { groupResults, isBareGroup } from './resultGroups.ts';
import type { SearchResponse } from '../types/api.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

const item = (name: string, apiName = 'ProviderA', extra: Partial<SearchResponse> = {}): SearchResponse => ({
  name,
  url: `https://example.test/${encodeURIComponent(name)}`,
  apiName,
  ...extra,
});

test('a single matching group renders as a bare grid', () => {
  const groups = groupResults([item('The Matrix'), item('The Matrix Reloaded')], 'The Matrix');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'matches');
  assert.equal(isBareGroup(groups), true);
});

test('a single non-matching group never bypasses the collapsed disclosure', () => {
  // Filtering to a source that returned only unrelated catalogue rows leaves
  // only the `other` group; it must remain collapsed instead of cluttering the grid.
  const groups = groupResults([item('Unrelated Show'), item('Front Page Drama')], 'The Matrix');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].id, 'other');
  assert.equal(groups[0].defaultOpen, false);
  assert.equal(isBareGroup(groups), false);
});

test('mixed matched and non-matched results from one source stay separated', () => {
  const groups = groupResults([item('The Matrix'), item('Random Front Page')], 'The Matrix');
  assert.deepEqual(
    groups.map((g) => g.id),
    ['matches', 'other']
  );
  assert.equal(isBareGroup(groups), false);
});

test('empty groups are not bare', () => {
  assert.equal(isBareGroup([]), false);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(`       ${error instanceof Error ? error.message : String(error)}`);
  }
}
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`);
process.exit(failed === 0 ? 0 : 1);
