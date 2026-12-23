import { createHash, randomUUID } from 'node:crypto';

/**
 * What the viewer removed here on purpose, so a merge does not bring it back.
 *
 * Without this, a title taken out of the library last week returns with every
 * merge of a backup made before that. Only a removal *after* the backup was
 * made says anything about it; the comparison checks the time.
 *
 * Kept as marks, never as names: a scrambled value and a time. The list says
 * that something was removed, to the app that already knows what it is looking
 * for, and to nobody else. It is not part of a backup.
 *
 * Noted where one thing is removed. Emptying a whole list clears its marks:
 * after that, a restore is meant to bring things back.
 */
export type RemovalKind = 'library' | 'progress' | 'history' | 'bookmark' | 'search' | 'savedSearch';

export const REMOVALS_KEY = 'cs3_removed_since';
/** Oldest go first. A mark is under fifty bytes. */
export const MAX_REMOVALS = 2_000;

interface Store {
  getString(key: string): string;
  setObject(key: string, value: unknown): void;
}

interface Stored {
  salt: string;
  /** Kind, then mark, then when. */
  marks: Partial<Record<RemovalKind, Record<string, number>>>;
}

export class RemovalLedger {
  private readonly datastore: Store;
  private readonly now: () => number;
  private raw: string | null = null;
  private value: Stored = { salt: '', marks: {} };

  constructor(datastore: Store, now: () => number = Date.now) {
    this.datastore = datastore;
    this.now = now;
  }

  public note(kind: RemovalKind, keys: string[]): void {
    if (keys.length === 0) return;
    const { salt, marks } = this.read();
    const next: Stored = { salt: salt || randomUUID(), marks: { ...marks } };
    const own = { ...next.marks[kind] };
    const at = this.now();
    for (const key of keys) own[mark(next.salt, kind, key)] = at;
    next.marks[kind] = own;
    this.write(trimmed(next));
  }

  /** When this was last removed here, or undefined. */
  public at(kind: RemovalKind, key: string): number | undefined {
    const { salt, marks } = this.read();
    return salt ? marks[kind]?.[mark(salt, kind, key)] : undefined;
  }

  /** Forgets one kind, after the viewer emptied the whole list. */
  public clear(...kinds: RemovalKind[]): void {
    const { salt, marks } = this.read();
    if (!kinds.some((kind) => marks[kind])) return;
    const kept = { ...marks };
    for (const kind of kinds) delete kept[kind];
    this.write({ salt, marks: kept });
  }

  /** Read from the store each time: another profile has its own list. */
  private read(): Stored {
    const raw = this.datastore.getString(REMOVALS_KEY);
    if (raw === this.raw) return this.value;
    this.raw = raw;
    this.value = { salt: '', marks: {} };
    try {
      const parsed = JSON.parse(raw) as Partial<Stored>;
      if (typeof parsed.salt === 'string' && parsed.marks && typeof parsed.marks === 'object') {
        this.value = { salt: parsed.salt, marks: parsed.marks };
      }
    } catch {
      /* Nothing removed yet, or a damaged list: a restore brings rows back. */
    }
    return this.value;
  }

  private write(value: Stored): void {
    this.datastore.setObject(REMOVALS_KEY, value);
  }
}

function mark(salt: string, kind: RemovalKind, key: string): string {
  return createHash('sha256').update(`${salt}\u0000${kind}\u0000${key}`).digest('hex').slice(0, 20);
}

function trimmed(value: Stored): Stored {
  const all = Object.entries(value.marks).flatMap(([kind, marks]) =>
    Object.entries(marks ?? {}).map(([id, at]) => ({ kind: kind as RemovalKind, id, at }))
  );
  if (all.length <= MAX_REMOVALS) return value;
  const marks: Stored['marks'] = {};
  for (const row of all.sort((a, b) => b.at - a.at).slice(0, MAX_REMOVALS)) (marks[row.kind] ??= {})[row.id] = row.at;
  return { salt: value.salt, marks };
}

/** `key|season|episode`, the slot one watch-progress or source row occupies. */
export function slotOf(row: { key: string; season?: number; episode?: number }): string {
  return `${row.key}|${row.season ?? ''}|${row.episode ?? ''}`;
}

/** One address taken off a title is remembered under both. */
export const addressMark = (key: string, url: string): string => `${key}\n${url}`;

interface LibraryRows {
  entries: Array<{ key: string; urls?: string[] }>;
  progress: Array<{ key: string; season?: number; episode?: number }>;
}

/**
 * Runs a removal and notes what it took away. Compared before and after,
 * because removing one provider's page may take one address, a title, or a
 * title with twenty positions, and only the library knows which.
 */
export function noteLibraryRemovals<T>(
  ledger: RemovalLedger,
  library: { exportAll(): LibraryRows },
  remove: () => T
): T {
  const before = library.exportAll();
  const addresses = new Map(before.entries.map((row) => [row.key, [...(row.urls ?? [])]]));
  const slots = before.progress.map(slotOf);
  const answer = remove();
  const after = library.exportAll();
  const kept = new Map(after.entries.map((row) => [row.key, new Set(row.urls ?? [])]));
  const gone: string[] = [];
  for (const [key, urls] of addresses) {
    const left = kept.get(key);
    if (!left) gone.push(key);
    else gone.push(...urls.filter((url) => !left.has(url)).map((url) => addressMark(key, url)));
  }
  ledger.note('library', gone);
  const still = new Set(after.progress.map(slotOf));
  ledger.note('progress', slots.filter((slot) => !still.has(slot)));
  return answer;
}
