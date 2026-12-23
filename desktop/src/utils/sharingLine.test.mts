import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sharedKinds, sharingLine } from './sharingLine.ts';

const all = { errors: true, usage: true, performance: true };
const none = { errors: false, usage: false, performance: false };

test('a new install of a published build is told about everything it shares', () => {
  const kinds = sharedKinds({ consent: all, available: all });
  assert.equal(sharingLine(kinds), 'CloudStream shares anonymous usage, crash reports and timings, never titles, searches or links.');
});

test('the line names only what is on and what this build can send', () => {
  assert.equal(sharingLine(sharedKinds({ consent: all, available: { ...none, usage: true } })),
    'CloudStream shares anonymous usage, never titles, searches or links.');
  assert.equal(sharingLine(sharedKinds({ consent: { ...none, errors: true, performance: true }, available: all })),
    'CloudStream shares crash reports and timings, never titles, searches or links.');
});

test('nothing is said when nothing is shared: a development build, or a viewer who said no before', () => {
  assert.deepEqual(sharedKinds({ consent: all, available: none }), []);
  assert.deepEqual(sharedKinds({ consent: none, available: all }), []);
});
