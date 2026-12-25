/**
 *   node --experimental-strip-types src/utils/resolveStage.test.mts
 */
import assert from 'node:assert/strict';
import { stageLabel } from './resolveStage.ts';

const tests: Array<[string, () => void]> = [
  ['a resume names the release that played last time', () => {
    assert.equal(stageLabel('starting', 3, true, { restoring: true }), 'Restoring previously played source…');
    assert.equal(stageLabel('starting', 3, false, { restoring: true }), 'Starting where you left off…');
  }],
  ['once it failed, the walk is counted instead', () => {
    assert.equal(stageLabel('starting', 3, false, { restoring: true, tried: 1 }), 'Trying link 2 of 3…');
  }],
  ['the saved sources are read before any provider is asked, and one that is asked is named', () => {
    assert.equal(stageLabel('searching', 0, true, { asked: 0 }), 'Checking cached sources…');
    assert.equal(stageLabel('searching', 0, true, { asked: 12 }), 'Searching for sources…');
    assert.equal(stageLabel('searching', 0, false, { asked: 1, asking: 'Asking Studio' }), 'Asking Studio…');
    assert.equal(stageLabel('searching', 3, false, { asked: 1, asking: 'Asking Studio' }), '3 links found');
    assert.equal(stageLabel('searching', 0, false), 'Finding links…');
  }],
  ['unchanged stages', () => {
    assert.equal(stageLabel('starting', 2, true), 'Connecting to the swarm…');
    assert.equal(stageLabel('searching', 1, false), '1 link found');
  }],
];
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); console.log(`  ok   ${name}`); } catch (error) { failed++; console.error(`  FAIL ${name}\n       ${(error as Error).message}`); }
}
console.log(`\n${tests.length - failed} passed${failed ? `, ${failed} failed` : ''}`);
if (failed) process.exit(1);
