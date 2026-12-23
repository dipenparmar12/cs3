import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  actionLabel,
  backupToOffer,
  buildPlan,
  changeWords,
  countsFor,
  defaultSelection,
  offered,
  openQuestions,
  preview,
  removedHere,
  systemName,
  type RestoreChoices,
} from './restoreModel.ts';
import type { BackupAnalysis, BackupOverview, BackupPartAnalysis, BackupSectionAnalysis } from '../../types/backup.ts';

/**
 * The restore dialog's forecast. A preview that says "3 updated" and a restore
 * that updates thirty is the failure: the reader confirmed something else.
 */

const zero = { add: 0, update: 0, remove: 0, keep: 0, same: 0, invalid: 0, leftOut: 0 };
const part = (extra: Partial<BackupPartAnalysis> = {}): BackupPartAnalysis => ({
  id: 'p', label: 'rows', backupCount: 1, localCount: 1, counts: {} as never, newSamples: [], removedSamples: [], ...extra,
});

function section(overrides: Partial<BackupSectionAnalysis> = {}): BackupSectionAnalysis {
  return {
    id: 's',
    label: 'S',
    description: '',
    group: 'content',
    status: 'ok',
    backupCount: 10,
    localCount: 10,
    counts: {} as never,
    projection: { smart: { ...zero, add: 2 }, merge: { ...zero }, replace: { ...zero } },
    conflicts: [],
    conflictTotal: 0,
    canKeepBoth: false,
    canRemove: true,
    parts: [],
    restartAfterRestore: false,
    ...overrides,
  };
}
const file = (...sections: BackupSectionAnalysis[]) => ({ sections }) as BackupAnalysis;
const choose = (extra: Partial<RestoreChoices> = {}): RestoreChoices => ({
  mode: 'smart',
  selected: new Set(['s']),
  settings: 'local',
  items: {},
  bringBack: false,
  ...extra,
});
const item = (key: string) => ({ key, label: key, backup: '', current: '' });

test('settings that differ are kept as they are here until the reader says otherwise', () => {
  const s = section({ conflictTotal: 3 });
  assert.deepEqual(countsFor(s, choose()), { ...zero, add: 2, keep: 3 });
  assert.deepEqual(countsFor(s, choose({ settings: 'backup' })), { ...zero, add: 2, update: 3 });
});

test('a choice for one setting stands beside the one for all, also for those not listed', () => {
  const s = section({ conflictTotal: 5, conflicts: [item('p:a'), item('p:b')] });
  const counts = countsFor(s, choose({ settings: 'backup', items: { s: { 'p:a': 'local', 'p:gone': 'local' } } }));
  assert.equal(counts.update, 4);
  assert.equal(counts.keep, 1, 'an unknown key is ignored');
});

test('replace and the first run never ask, and count what the main process says', () => {
  const s = section({
    conflictTotal: 4,
    projection: { smart: zero, merge: { ...zero, update: 4 }, replace: { ...zero, update: 4, remove: 1 } },
  });
  assert.equal(openQuestions(file(s), choose({ mode: 'replace' })).total, 0);
  assert.equal(countsFor(s, choose({ mode: 'merge' })).update, 4);
  assert.equal(countsFor(s, choose({ mode: 'replace', settings: 'backup' })).update, 4);
  assert.equal(countsFor(s, choose({ mode: 'replace' })).remove, 1);
});

test('the preview adds up the chosen categories and names what is new', () => {
  const a = section({ id: 'a', label: 'Library', parts: [part({ newSamples: ['Arrival', 'RRR'] })] });
  const same = section({ id: 'b', projection: { smart: { ...zero, same: 9 }, merge: zero, replace: zero } });
  const other = section({ id: 'c' });
  const found = preview(file(a, same, other), choose({ selected: new Set(['a', 'b']) }));
  assert.equal(found.changes, 2);
  assert.equal(found.total.same, 9);
  assert.deepEqual(found.lines.map((line) => [line.id, line.names]), [['a', ['Arrival', 'RRR']]]);
});

test('what was removed here is offered back, counted only once ticked, and not a matter under Replace', () => {
  const s = section({
    projection: { smart: { ...zero, leftOut: 2 }, merge: zero, replace: { ...zero, add: 2 } },
    parts: [part({ removedSamples: ['Lagaan', 'Arrival'] })],
  });
  assert.deepEqual(removedHere(file(s), choose()), { count: 2, names: ['Lagaan', 'Arrival'] });
  assert.equal(preview(file(s), choose()).changes, 0);
  const back = preview(file(s), choose({ bringBack: true }));
  assert.equal(back.changes, 2);
  assert.deepEqual(back.lines[0].names, ['Lagaan', 'Arrival']);
  assert.equal(removedHere(file(s), choose({ mode: 'replace' })).count, 0);
});

test('categories with something in them start ticked; an empty one is offered under Replace only', () => {
  const analysis = file(
    section({ id: 'a' }),
    section({ id: 'empty', backupCount: 0, projection: { smart: zero, merge: zero, replace: { ...zero, remove: 7 } } }),
    section({ id: 'future', status: 'unsupported' })
  );
  assert.deepEqual([...defaultSelection(analysis)], ['a']);
  assert.deepEqual(offered(analysis, 'smart').map((s) => s.id), ['a']);
  assert.deepEqual(offered(analysis, 'replace').map((s) => s.id), ['a', 'empty']);
});

test('the plan holds the choices for a merge, and none for a replace', () => {
  const items = { a: { 'p:x': 'backup' as const } };
  assert.deepEqual(buildPlan(choose({ selected: new Set(['a', 'b']), items })), {
    mode: 'smart',
    sections: ['a', 'b'],
    resolutions: { a: { default: 'local', items: items.a } },
  });
  assert.deepEqual(buildPlan(choose({ settings: 'backup', bringBack: true })), {
    mode: 'smart',
    sections: ['s'],
    bringBack: true,
    resolutions: { s: { default: 'backup' } },
  });
  assert.deepEqual(buildPlan(choose({ mode: 'replace', items })), { mode: 'replace', sections: ['s'] });
});

test('the button says what pressing it does', () => {
  const found = (total: object) => ({ total: { ...zero, ...total }, changes: Object.values(total).reduce((a: number, b) => a + (b as number), 0), lines: [] });
  assert.equal(actionLabel(found({ add: 13, update: 1 }), 'smart'), 'Merge 14 items');
  assert.equal(actionLabel(found({ add: 1 }), 'smart'), 'Merge 1 item');
  assert.equal(actionLabel(found({ add: 1, remove: 5 }), 'replace'), 'Replace, removing 5');
  assert.equal(actionLabel(found({ update: 2 }), 'replace'), 'Replace 2 items');
  assert.equal(actionLabel(found({ add: 1300 }), 'merge', true), `Restore ${(1300).toLocaleString()} items`);
  assert.equal(actionLabel(found({}), 'smart'), 'Nothing to restore');
});

test('words leave out what does not happen', () => {
  assert.equal(changeWords({ add: 3, update: 0, remove: 1 }), '3 added, 1 removed');
  assert.equal(changeWords(zero), '');
  assert.equal(systemName('win32 10.0.26100'), 'Windows');
  assert.equal(systemName('unknown'), 'another system');
});

test('a first run offers the newest backup, the list when a reset left several, and never another person\u2019s', () => {
  const at = 10_000_000;
  const row = (path: string, createdAt: number, reason = 'reset') => ({ path, createdAt, reason, bytes: 1 });
  const found = (files: object[], otherProfiles = 0) => backupToOffer({ files, otherProfiles } as BackupOverview);
  assert.equal(found([]), null);
  assert.equal(found([row('a', at), row('b', at - 3_600_000)])?.path, 'a');
  assert.equal(found([row('a', at), row('b', at - 900)])?.path, undefined, 'one for each profile');
  assert.equal(found([row('a', at), row('b', at - 900)])?.file.path, 'a');
  assert.equal(found([row('a', at, 'manual'), row('b', at - 900)])?.path, 'a');
  assert.equal(found([row('a', at)], 1), null);
});
