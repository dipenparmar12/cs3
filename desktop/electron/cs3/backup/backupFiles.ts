import fs from 'node:fs';
import path from 'node:path';
import { BACKUP_FORMAT } from './envelope.ts';
import type { BackupFileInfo, BackupReason } from '../../../src/types/backup.ts';
import { describeError } from '../../../src/utils/errors.ts';

/**
 * Backup files on disk: written so that a file either is a whole backup or is
 * not there, found again later, and explained when something is wrong.
 */

/** What went wrong with a file, in words a viewer can act on. */
export function fileProblem(error: unknown, doing: 'read' | 'write'): string {
  const code = (error as NodeJS.ErrnoException | null)?.code;
  if (code === 'ENOSPC' || code === 'EDQUOT') return 'There is not enough space left on that drive.';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') {
    return doing === 'write' ? 'That folder does not allow files to be saved in it.' : 'That file is not allowed to be read.';
  }
  if (code === 'ENOENT') return doing === 'write' ? 'That folder no longer exists.' : 'That file is no longer there.';
  if (code === 'EBUSY') return 'That file is in use by another program.';
  if (error instanceof SyntaxError) return 'This file is damaged or is not a CloudStream backup.';
  return describeError(error);
}

/**
 * Writes beside the target, forces the bytes to the disk, puts the file in
 * place and reads it back. Nothing is left behind when any of that fails, and
 * an older file of the same name stays as it was.
 */
export function writeChecked(filePath: string, text: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const temp = `${filePath}.part`;
  try {
    const fd = fs.openSync(temp, 'w');
    try {
      fs.writeFileSync(fd, text, 'utf-8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.readFileSync(temp, 'utf-8') !== text) throw new Error('The file did not read back as it was written.');
    fs.renameSync(temp, filePath);
  } catch (error) {
    fs.rmSync(temp, { force: true });
    throw error;
  }
}

/** Enough for everything before the sections, which come last in the file. */
const HEAD_BYTES = 4_096;

const NAMES: Array<[RegExp, BackupReason]> = [
  [/^before-reset-/, 'reset'],
  [/^before-erase-/, 'erase'],
];

/**
 * What the first lines of a backup say, without reading the rest: a list of
 * ten backups must not parse ten large files. `null` for anything else.
 */
export function peekBackup(filePath: string): BackupFileInfo | null {
  let head: string;
  let stat: fs.Stats;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) return null;
    const fd = fs.openSync(filePath, 'r');
    try {
      const buffer = Buffer.alloc(HEAD_BYTES);
      head = buffer.toString('utf-8', 0, fs.readSync(fd, buffer, 0, HEAD_BYTES, 0));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const end = head.indexOf('"sections"');
  if (end >= 0) head = head.slice(0, end);
  if (!head.includes(`"${BACKUP_FORMAT}"`)) return null;
  const text = (pattern: RegExp): string | undefined => {
    const quoted = pattern.exec(head)?.[1];
    if (quoted === undefined) return undefined;
    try {
      return JSON.parse(quoted) as string;
    } catch {
      return undefined;
    }
  };
  const string = '"(?:[^"\\\\]|\\\\.)*"';
  const written = text(new RegExp(`"reason"\\s*:\\s*(${string})`));
  const named = NAMES.find(([pattern]) => pattern.test(path.basename(filePath)))?.[1];
  const profileName = text(new RegExp(`"profile"\\s*:\\s*\\{\\s*"name"\\s*:\\s*(${string})`));
  const profileId = text(new RegExp(`"profile"\\s*:\\s*\\{\\s*"name"\\s*:\\s*${string}\\s*,\\s*"id"\\s*:\\s*(${string})`));
  const appVersion = text(new RegExp(`"version"\\s*:\\s*(${string})`));
  return {
    path: filePath,
    createdAt: Number(/"createdAt"\s*:\s*(\d+)/.exec(head)?.[1]) || Math.round(stat.mtimeMs),
    bytes: stat.size,
    reason: written === 'reset' || written === 'erase' || written === 'manual' ? written : (named ?? 'manual'),
    ...(appVersion ? { appVersion } : {}),
    ...(profileName ? { profileName } : {}),
    ...(profileId ? { profileId } : {}),
  };
}

const SAVED_LIST = 'saved-elsewhere.json';
const MAX_SAVED = 10;

/**
 * The backups on this computer: those in the app's own backups folder, and the
 * ones the viewer saved elsewhere, as long as they are still there. The list
 * of the second kind is kept in the same folder, which a reset leaves alone.
 */
export function listBackups(directory: string, ignore: ReadonlySet<string>): BackupFileInfo[] {
  const found = new Map<string, BackupFileInfo>();
  let names: string[] = [];
  try {
    names = fs.readdirSync(directory);
  } catch {
    /* No folder yet: nothing was ever saved. */
  }
  const own = names.filter((name) => name.endsWith('.json') && !ignore.has(name) && name !== SAVED_LIST);
  for (const file of [...own.map((name) => path.join(directory, name)), ...readSaved(directory)]) {
    const info = found.has(file) ? null : peekBackup(file);
    if (info) found.set(file, info);
  }
  return [...found.values()].sort((a, b) => b.createdAt - a.createdAt);
}

function readSaved(directory: string): string[] {
  try {
    const rows = JSON.parse(fs.readFileSync(path.join(directory, SAVED_LIST), 'utf-8')) as unknown;
    return Array.isArray(rows) ? rows.filter((row): row is string => typeof row === 'string' && path.isAbsolute(row)) : [];
  } catch {
    return [];
  }
}

/** Remembers where the viewer saved a backup, so Restore can offer it. */
export function rememberSaved(directory: string, filePath: string): void {
  if (path.dirname(path.resolve(filePath)) === path.resolve(directory)) return;
  try {
    fs.mkdirSync(directory, { recursive: true });
    const next = [filePath, ...readSaved(directory).filter((row) => row !== filePath)].slice(0, MAX_SAVED);
    fs.writeFileSync(path.join(directory, SAVED_LIST), JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    // Only a shortcut is lost: the file can still be chosen by hand.
  }
}
