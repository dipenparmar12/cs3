/**
 *   node --experimental-strip-types src/utils/failureSummary.test.mts
 */
import assert from 'node:assert/strict';
import { failureSummary } from './failureSummary.ts';

const tests: Array<[string, () => void]> = [
  ['Home Alone: one refused link under 143 is not "None of the 143"', () => {
    const { heading, untried } = failureSummary({ listed: 143, tried: 1, attempts: 1 });
    assert.equal(heading, 'That source did not start, 142 not tried yet');
    assert.equal(untried, 142);
  }],
  ['every listed source tried', () => {
    assert.equal(failureSummary({ listed: 4, tried: 4, attempts: 4 }).heading, 'None of the 4 sources started');
    assert.equal(failureSummary({ listed: 1, tried: 1, attempts: 1 }).heading, 'The only source did not start');
  }],
  ['nothing attempted', () => {
    assert.equal(failureSummary({ listed: 0, tried: 0, attempts: 0 }).heading, 'Could not start playback');
  }],
  ['attempts stand in for a tried count the renderer has not received', () => {
    assert.deepEqual(failureSummary({ listed: 10, tried: 0, attempts: 3 }), { heading: '3 sources did not start, 7 not tried yet', untried: 7 });
  }],
];
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`  ok   ${name}`); } catch (error) { failed++; console.error(`  FAIL ${name}\n       ${(error as Error).message}`); }
}
console.log(`\n${tests.length - failed} passed${failed ? `, ${failed} failed` : ''}`);
if (failed) process.exit(1);
