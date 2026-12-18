/**
 *   node --experimental-strip-types src/utils/staleSources.test.mts
 */
import assert from 'node:assert/strict';
import { staleBadge } from './staleSources.ts';

const tests: Array<[string, () => void]> = [];
const test = (name: string, fn: () => void) => tests.push([name, fn]);

test('each stale lifecycle has words a viewer can act on', () => {
  assert.equal(staleBadge('expired')?.label, 'Link expired');
  assert.equal(staleBadge('temporarily-unavailable')?.label, 'Unavailable');
  assert.equal(staleBadge('failed')?.label, 'Failed before');
  assert.equal(staleBadge('failed')?.tone, 'danger');
});

test('a played row is named; a plain row gets no badge at all', () => {
  assert.equal(staleBadge('previously-played')?.label, 'Played before');
  assert.equal(staleBadge('available'), null);
  assert.equal(staleBadge('discovered'), null);
  assert.equal(staleBadge(undefined), null);
});

let failed = 0;
for (const [name, fn] of tests) {
  try {
    fn();
    console.log(`  ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`  FAIL ${name}`);
    console.log(error);
  }
}
console.log(`\n${tests.length - failed} passed${failed ? `, ${failed} failed` : ''}`);
if (failed) process.exit(1);
