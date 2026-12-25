import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BackupService, type BackupSection } from '../backupService.ts';
import { fileProblem, listBackups, peekBackup, writeChecked } from './backupFiles.ts';

/**
 * Backup files on disk: whole or not there, found again, explained when they
 * are not right, and a restore that was cut off found at the next visit.
 */

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-files-'));
let n = 0;
const folder = () => fs.mkdtempSync(path.join(tmp, `${n++}-`));

function list(id: string, rows: string[], commit?: (next: string[]) => Promise<void> | void) {
  const state = { rows };
  const section: BackupSection = {
    id,
    label: id,
    description: '',
    group: 'content',
    schemaVersion: 1,
    parts: [
      {
        id: 'rows',
        label: 'rows',
        local: () => state.rows.map((name) => ({ name })),
        identify: (row: { name: string }) => row?.name ?? null,
        describe: (row: { name: string }) => row.name,
        commit: async ({ next }) => {
          const names = (next as Array<{ name: string }>).map((row) => row.name);
          await commit?.(names);
          state.rows = names;
        },
      },
    ],
  };
  return { section, state };
}
const serviceIn = (directory: string, sections: BackupSection[], profile?: { name: string; id: string }) =>
  new BackupService(sections, '1.2.3', 'win32 10.0', { recoveryDir: directory, profile: () => profile });

test('a write that fails leaves the older file as it was and nothing beside it', () => {
  const directory = folder();
  const file = path.join(directory, 'a.json');
  writeChecked(file, 'old');
  // The name is taken by a folder, so putting the new file in place fails.
  const blocked = path.join(directory, 'blocked');
  fs.mkdirSync(path.join(blocked, 'inside'), { recursive: true });
  assert.throws(() => writeChecked(blocked, 'new'));
  assert.equal(fs.readFileSync(file, 'utf-8'), 'old');
  assert.deepEqual(fs.readdirSync(directory).sort(), ['a.json', 'blocked']);
});

test('what is wrong with a file is said in words, without a path or a code', () => {
  const problem = (code: string) => Object.assign(new Error(`${code}: /home/me/secret`), { code });
  assert.equal(fileProblem(problem('ENOSPC'), 'write'), 'There is not enough space left on that drive.');
  assert.match(fileProblem(problem('EPERM'), 'write'), /does not allow files/);
  assert.match(fileProblem(problem('ENOENT'), 'read'), /no longer there/);
  assert.match(fileProblem(new SyntaxError('Unexpected token'), 'read'), /damaged/);
});

test('a backup says when, by which version, of which profile and why, from its first lines', () => {
  const directory = folder();
  const service = serviceIn(directory, [list('s', ['a', 'b']).section], { name: 'Asha "the first" }', id: 'p1' });
  const file = path.join(directory, 'x.json');
  const written = service.write(file, { reason: 'reset' });
  assert.equal(written.ok, true);
  assert.equal(written.items, 2);
  assert.equal(written.bytes, fs.statSync(file).size);
  const info = peekBackup(file);
  assert.deepEqual([info?.reason, info?.appVersion, info?.profileName, info?.bytes], ['reset', '1.2.3', 'Asha "the first" }', written.bytes]);
  assert.equal(info?.profileId, 'p1');
  assert.ok(Math.abs((info?.createdAt ?? 0) - Date.now()) < 5_000);
  fs.writeFileSync(path.join(directory, 'other.json'), '{"format":"something-else","createdAt":5}');
  assert.equal(peekBackup(path.join(directory, 'other.json')), null);
});

test('backups are listed newest first, with those saved elsewhere, and without the app’s own copies', () => {
  const directory = folder();
  const elsewhere = path.join(folder(), 'mine.json');
  const { section, state } = list('s', ['a']);
  const service = serviceIn(directory, [section]);
  service.write(path.join(directory, 'before-reset-1.json'), { reason: 'reset' });
  service.write(path.join(directory, 'before-restore.json'));
  service.save(elsewhere);
  const names = () => service.files().map((row) => path.basename(row.path));
  assert.deepEqual(names().sort(), ['before-reset-1.json', 'mine.json']);
  fs.rmSync(elsewhere);
  assert.deepEqual(names(), ['before-reset-1.json'], 'a file that was moved away is not offered');
  assert.deepEqual(listBackups(path.join(directory, 'nowhere'), new Set()), []);
  assert.equal(state.rows.length, 1);
});

test('a part that cannot be read is named in the answer, and the rest is saved', () => {
  const directory = folder();
  const broken = list('broken', []).section;
  broken.parts[0].local = () => {
    throw new Error('unreadable');
  };
  const written = serviceIn(directory, [broken, list('fine', ['a']).section]).write(path.join(directory, 'a.json'));
  assert.equal(written.ok, true);
  assert.deepEqual(written.missing, ['broken']);
});

test('a restore cut off half way is found again, and can be finished or undone', async () => {
  for (const choice of ['finish', 'undo'] as const) {
    const directory = folder();
    const file = path.join(folder(), 'b.json');
    serviceIn(folder(), [list('one', ['1']).section, list('two', ['2']).section]).write(file);

    const one = list('one', ['mine']);
    // The app goes away while the second category is being written.
    const stuck = list('two', ['mine too'], () => new Promise<void>(() => undefined));
    const cut = serviceIn(directory, [one.section, stuck.section]);
    void cut.restore(file, { mode: 'replace', sections: ['one', 'two'] });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(one.state.rows, ['1']);
    assert.equal(cut.interrupted(), null, 'a restore still at work is not a cut-off one');

    const two = list('two', ['mine too']);
    const next = serviceIn(directory, [one.section, two.section]);
    assert.deepEqual(next.interrupted(), { kind: 'restore', canFinish: true, fileName: 'b.json' });
    if (choice === 'finish') {
      assert.equal((await next.finish()).ok, true);
      assert.deepEqual([one.state.rows, two.state.rows], [['1'], ['2']]);
      assert.equal(next.interrupted(), null);
    }
    // Undo goes back to before the first attempt, also after finishing it.
    assert.equal((await next.undo()).ok, true);
    assert.deepEqual([one.state.rows, two.state.rows], [['mine'], ['mine too']]);
    assert.equal(next.interrupted(), null);
  }
});

test('a cut-off restore whose file is gone can only be undone or left', async () => {
  const directory = folder();
  const file = path.join(folder(), 'gone.json');
  serviceIn(folder(), [list('one', ['1']).section]).write(file);
  const stuck = list('one', ['mine'], () => new Promise<void>(() => undefined));
  void serviceIn(directory, [stuck.section]).restore(file, { mode: 'replace', sections: ['one'] });
  await new Promise((resolve) => setTimeout(resolve, 20));
  fs.rmSync(file);
  const next = serviceIn(directory, [list('one', ['mine']).section]);
  assert.equal(next.interrupted()?.canFinish, false);
  next.dismissInterrupted();
  assert.equal(next.interrupted(), null);
  assert.equal(next.hasUndo(), true);
});

test('nothing is restored when part of what is here cannot be copied first', async () => {
  const directory = folder();
  const file = path.join(folder(), 'b.json');
  serviceIn(folder(), [list('one', ['1']).section]).write(file);
  const one = list('one', ['mine']);
  let reads = 0;
  const local = one.section.parts[0].local;
  one.section.parts[0].local = () => {
    // The comparison and the plan read it; the copy after them cannot.
    if (++reads === 3) throw new Error('unreadable');
    return local();
  };
  const summary = await serviceIn(directory, [one.section]).restore(file, { mode: 'replace', sections: ['one'] });
  assert.equal(summary.ok, false);
  assert.match(summary.error ?? '', /Nothing was restored/);
  assert.deepEqual(one.state.rows, ['mine']);
});

test('undo belongs to the profile the restore was made in', async () => {
  const directory = folder();
  const file = path.join(folder(), 'b.json');
  serviceIn(folder(), [list('one', ['1']).section]).write(file);
  const asha = { name: 'Asha', id: 'asha' };
  await serviceIn(directory, [list('one', ['mine']).section], asha).restore(file, { mode: 'replace', sections: ['one'] });
  const other = list('one', ['of someone else']);
  const theirs = serviceIn(directory, [other.section], { name: 'Ravi', id: 'ravi' });
  assert.equal(theirs.undoAt(), undefined);
  assert.equal((await theirs.undo()).ok, false);
  assert.deepEqual(other.state.rows, ['of someone else']);
  const back = list('one', ['1']);
  assert.equal((await serviceIn(directory, [back.section], asha).undo()).ok, true);
  assert.deepEqual(back.state.rows, ['mine']);
});
