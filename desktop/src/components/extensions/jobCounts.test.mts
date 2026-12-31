import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countJobs, jobsLine } from './jobCounts.ts';
import type { ExtensionJob } from '../../../electron/cs3/extensionJobs.ts';

const job = (state: ExtensionJob['state'], percent = 0, kind: ExtensionJob['kind'] = 'install') => ({ state, percent, kind });

test('a file on its way and one being checked are counted apart, a removal is neither', () => {
  const counts = countJobs([job('running', 40), job('running', 84), job('running', 85), job('running', 0, 'uninstall'), job('queued'), job('done', 100), job('failed', 12)]);
  assert.equal(jobsLine(counts), 'Downloading 2 · Installing 1 · Working on 1 · 1 waiting · 1 done · 1 failed');
});

test('the whole is finished work and the parts under way; a cancelled job is no part of it', () => {
  assert.equal(countJobs([job('done', 100), job('running', 50), job('queued'), job('failed', 10)]).percent, 63);
  assert.equal(countJobs([job('done', 100), job('cancelled', 20)]).percent, 100);
  assert.equal(countJobs([]).percent, 0);
});

test('when it is over it says so, and a failure is not "all done"', () => {
  assert.equal(jobsLine(countJobs([job('done', 100), job('done', 100)])), 'All done: 2 finished');
  assert.equal(jobsLine(countJobs([job('done', 100), job('failed')])), '1 done · 1 failed');
  assert.equal(jobsLine(countJobs([job('cancelled')])), 'Nothing running');
});
