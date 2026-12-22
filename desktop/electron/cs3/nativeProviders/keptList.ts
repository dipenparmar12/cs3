import fs from 'node:fs';
import path from 'node:path';
import { JsonFileStore } from '../../util/jsonFileStore.ts';

/** Channel lists are rebuilt daily. An older copy is still answered from, and refreshed behind. */
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

interface Saved<T> {
  at: number;
  rows: T;
}

/**
 * A downloaded list: from memory, then from disk however old, then downloaded.
 *
 * One download serves every caller, so it runs without their signals: a search
 * given up after three keystrokes must not cancel it for the others.
 */
export class KeptList<T> {
  private readonly download: () => Promise<T>;
  /** Without a directory, memory only. */
  private readonly store: JsonFileStore<Saved<T> | null> | null;
  private saved: Saved<T> | null = null;
  private loading: Promise<T> | null = null;

  constructor(directory: string | undefined, file: string, download: () => Promise<T>) {
    this.download = download;
    this.store = directory ? new JsonFileStore(path.join(directory, file), 0, () => this.saved) : null;
  }

  /** Keeps a list that is already here. */
  put(rows: T): void {
    this.saved = { at: Date.now(), rows };
    this.store?.schedule();
  }

  /** Removes the copy on disk; a playlist's addresses can hold a password. */
  forget(): void {
    if (this.store) fs.rmSync(this.store.filePath, { force: true });
  }

  async get(signal: AbortSignal): Promise<T> {
    this.saved ??= this.store?.load() ?? null;
    if (this.saved && Date.now() - this.saved.at < REFRESH_AFTER_MS) return this.saved.rows;

    this.loading ??= this.download()
      .then((rows) => {
        this.put(rows);
        return rows;
      })
      .finally(() => {
        this.loading = null;
      });
    const loading = this.loading;
    if (this.saved) {
      // Refreshed behind; a failure keeps the list there is.
      loading.catch(() => undefined);
      return this.saved.rows;
    }

    return new Promise((resolve, reject) => {
      const giveUp = () => reject(signal.reason);
      if (signal.aborted) giveUp();
      signal.addEventListener('abort', giveUp, { once: true });
      loading.then(resolve, reject).finally(() => signal.removeEventListener('abort', giveUp));
    });
  }
}
