import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needsSharingNotice, sharedKinds, sharingLine } from './sharingLine.ts';

const all = { errors: true, usage: true, performance: true };
const none = { errors: false, usage: false, performance: false };

test('a new install of a published build is told about everything it shares', () => {
  const kinds = sharedKinds({ consent: all, available: all, told: false });
  assert.equal(sharingLine(kinds), 'CloudStream shares anonymous usage, crash reports and timings, never titles, searches or links.');
});

test('the line names only what is on and what this build can send', () => {
  assert.equal(sharingLine(sharedKinds({ consent: all, available: { ...none, usage: true }, told: false })),
    'CloudStream shares anonymous usage, never titles, searches or links.');
  assert.equal(sharingLine(sharedKinds({ consent: { ...none, errors: true, performance: true }, available: all, told: false })),
    'CloudStream shares crash reports and timings, never titles, searches or links.');
});

test('nothing is said when nothing is shared: a development build, or a viewer who said no before', () => {
  assert.deepEqual(sharedKinds({ consent: all, available: none, told: false }), []);
  assert.deepEqual(sharedKinds({ consent: none, available: all, told: false }), []);
});

test('someone who updated is told once, outside the first-run dialog', () => {
  const updated = { consent: all, available: all, told: false };
  assert.equal(needsSharingNotice(updated, false), true);
  assert.equal(needsSharingNotice({ ...updated, told: true }, false), false);
  assert.equal(needsSharingNotice(updated, true), false, 'the first-run dialog says it');
  assert.equal(needsSharingNotice({ ...updated, available: none }, false), false);
});
