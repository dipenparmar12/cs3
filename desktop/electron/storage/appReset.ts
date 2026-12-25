import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileProblem, writeChecked } from '../cs3/backup/backupFiles.ts';
import { OWNER_MARKER, isInside, markOwned, readMarker } from './appStorage.ts';
import { placeOf } from './dataInventory.ts';

/**
 * Puts the app back to how it is right after its first install.
 *
 * Not done while the app runs: thirty services hold their data in memory and
 * would write it back. The request is noted, the app closes in its usual order
 * and starts again, and **that** start does the work before anything reads.
 *
 * ## Either as it was, or fresh
 *
 * Nothing is deleted at that point. Each entry on the list
 * (`dataInventory.ts`) is renamed into one folder beside it, which is quick
 * and can be taken back; only when all of them moved is the note changed to
 * `moved`, and only a later step, with the window up, deletes the folder.
 *
 * | Cut off                | Next start                                      |
 * |------------------------|-------------------------------------------------|
 * | before the restart     | nothing has changed                             |
 * | while moving           | goes on moving; if it cannot, puts it all back  |
 * | before the deletion    | opens fresh and deletes the rest                |
 *
 * Runs only in the copy that holds the app's lock, and only for a request this
 * same app wrote: a development build and an installed one never act on each
 * other's.
 */

export const RESET_NOTE = 'reset-pending.json';
const ASIDE = 'reset-old-';
/** Entries that could not be put back are never in a folder that gets deleted. */
const LEFT = 'not-reset-';

interface ResetNote {
  version: 1;
  id: string;
  appId: string;
  keepTools: boolean;
  /** Folders never to touch: where the viewer's downloads are. */
  protect: string[];
  phase: 'asked' | 'moved';
}

export interface ResetRequest {
  appId: string;
  keepTools: boolean;
  protect: string[];
}

/** Notes that the next start is to reset. Throws when it cannot be written. */
export function requestReset(root: string, request: ResetRequest): void {
  const note: ResetNote = {
    version: 1,
    id: randomUUID().slice(0, 8),
    appId: request.appId,
    keepTools: request.keepTools,
    protect: request.protect.filter(Boolean).map((dir) => path.resolve(dir)),
    phase: 'asked',
  };
  writeChecked(path.join(root, RESET_NOTE), JSON.stringify(note));
}

export function withdrawReset(root: string): void {
  fs.rmSync(path.join(root, RESET_NOTE), { force: true });
}

export type ResetStart =
  | { state: 'none' }
  /** Moved aside just now, or by an earlier start; `tidyAfterReset` is still to run. */
  | { state: 'fresh'; now: boolean; unknown: string[] }
  /** Everything is where it was. */
  | { state: 'failed'; error: string; left?: string };

export interface ResetStartOptions {
  appId: string;
  /** Asked only when there is a reset to do. */
  holdsLock: () => boolean;
  /** How long to wait, in all, for files another program still holds. */
  patienceMs?: number;
  /** Test hook: stands in for the app going away between two moves. */
  beforeMove?: (relative: string) => void;
}

/** First thing at every start, before anything opens the data. Never throws. */
export function resetAtStart(root: string, options: ResetStartOptions): ResetStart {
  const file = path.join(root, RESET_NOTE);
  if (!fs.existsSync(file)) return { state: 'none' };
  const note = readNote(file);
  if (!note || note.appId !== options.appId) {
    withdrawReset(root);
    return { state: 'none' };
  }
  if (!options.holdsLock()) return { state: 'none' };
  if (note.phase === 'moved') return { state: 'fresh', now: false, unknown: [] };

  const aside = path.join(root, `${ASIDE}${note.id}`);
  const { moves, unknown } = planMoves(root, note);
  try {
    fs.mkdirSync(aside, { recursive: true });
    markOwned(aside, { kind: 'reset' });
    if (!readMarker(aside)) throw new Error('The folder to move things into could not be prepared.');
    const until = Date.now() + (options.patienceMs ?? 8_000);
    for (const relative of moves) {
      options.beforeMove?.(relative);
      moveInto(path.join(root, relative), path.join(aside, relative), until);
    }
    // The one line between "as it was" and "fresh".
    writeChecked(file, JSON.stringify({ ...note, phase: 'moved' } satisfies ResetNote));
  } catch (error) {
    const left = putBack(root, aside, note.id);
    withdrawReset(root);
    return { state: 'failed', error: fileProblem(error, 'write'), ...(left ? { left } : {}) };
  }
  return { state: 'fresh', now: true, unknown };
}

/** Deletes what was moved aside. Safe to run again; runs at a quiet moment. */
export async function tidyAfterReset(root: string): Promise<void> {
  const note = readNote(path.join(root, RESET_NOTE));
  // Never while a reset is still to be done or taken back.
  if (note && note.phase !== 'moved') return;
  for (const name of await fs.promises.readdir(root)) {
    const dir = path.join(root, name);
    if (!name.startsWith(ASIDE) || readMarker(dir)?.kind !== 'reset') continue;
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  }
  // Last: while it is here, the next start knows there is something to delete.
  withdrawReset(root);
}

function readNote(file: string): ResetNote | null {
  try {
    const note = JSON.parse(fs.readFileSync(file, 'utf-8')) as ResetNote;
    const valid =
      note.version === 1 &&
      /^[\w-]{4,40}$/.test(note.id) &&
      typeof note.appId === 'string' &&
      Array.isArray(note.protect) &&
      (note.phase === 'asked' || note.phase === 'moved');
    return valid ? note : null;
  } catch {
    return null;
  }
}

/** What to move, relative to the data folder, and the names nobody listed. */
export function planMoves(
  root: string,
  request: Pick<ResetRequest, 'keepTools' | 'protect'>
): { moves: string[]; unknown: string[] } {
  const moves: string[] = [];
  const unknown: string[] = [];
  const add = (relative: string): void => {
    const full = path.join(root, relative);
    if (!fs.existsSync(full)) return;
    if (request.protect.some((dir) => isInside(dir, full))) return;
    // The downloads are somewhere inside this one: take what is beside them.
    if (request.protect.some((dir) => isInside(full, dir))) {
      for (const name of fs.readdirSync(full)) add(path.join(relative, name));
      return;
    }
    moves.push(relative);
  };
  for (const name of fs.readdirSync(root)) {
    const place = placeOf(name);
    if (!place) unknown.push(name);
    else if (place.reset === 'remove' || (place.reset === 'tools' && !request.keepTools)) add(name);
    else if (place.reset === 'tools') for (const inner of place.alwaysRemove ?? []) add(path.join(name, inner));
  }
  return { moves, unknown };
}

/** Waits a little for a program that is still letting go: the runtime, a player, a virus scanner. */
function moveInto(from: string, to: string, until: number): void {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (fs.existsSync(to)) throw new Error('Something of an earlier reset is in the way.');
  for (;;) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      if (Date.now() >= until) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200);
    }
  }
}

/**
 * Returns every moved entry to its place, whichever start moved it. What
 * cannot go back stays in a folder that is never deleted, and is named.
 */
function putBack(root: string, aside: string, id: string): string | undefined {
  const back = (relative: string): boolean => {
    let clean = true;
    for (const name of fs.readdirSync(path.join(aside, relative))) {
      const inner = path.join(relative, name);
      if (relative === '' && name === OWNER_MARKER) continue;
      const home = path.join(root, inner);
      const from = path.join(aside, inner);
      try {
        if (!fs.existsSync(home)) fs.renameSync(from, home);
        else if (fs.statSync(from).isDirectory() && fs.statSync(home).isDirectory()) clean = back(inner) && clean;
        else clean = false;
      } catch {
        clean = false;
      }
    }
    return clean;
  };
  try {
    if (back('')) {
      fs.rmSync(aside, { recursive: true, force: true });
      return undefined;
    }
    // Without the mark it is nobody's to delete, also if the rename fails.
    fs.rmSync(path.join(aside, OWNER_MARKER), { force: true });
    const left = `${LEFT}${id}`;
    fs.renameSync(aside, path.join(root, left));
    return left;
  } catch {
    return fs.existsSync(aside) ? path.basename(aside) : undefined;
  }
}
