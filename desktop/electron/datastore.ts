import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import {
  DATASTORE_VALUE_TYPES,
  rowsFromBuckets,
  type DatastoreRow,
} from './cs3/backup/datastoreCategories.ts';
import { currentProfileId, DEFAULT_PROFILE_ID } from './profiles/profileContext.ts';
import { profileKeyPrefix, storedKey, visibleEntries } from './profiles/profileKeys.ts';
import { readJsonOrSetAside } from './util/jsonFileStore.ts';

export interface DatastoreBucket {
  _Bool?: Record<string, boolean>;
  _Int?: Record<string, number>;
  _String?: Record<string, string>;
  _Float?: Record<string, number>;
  _Long?: Record<string, number>;
  _StringSet?: Record<string, string[]>;
}

export interface DatastoreBackup {
  datastore: DatastoreBucket;
  settings: DatastoreBucket;
  version?: number;
  exportTimestamp?: number;
}

/** The key-value accessors, as a store sees them — the manager itself or a {@link DatastoreManager.forProfile} view. */
export type Datastore = Pick<
  DatastoreManager,
  | 'getString'
  | 'setString'
  | 'getBool'
  | 'setBool'
  | 'getBoolean'
  | 'setBoolean'
  | 'getInt'
  | 'setInt'
  | 'getObject'
  | 'setObject'
>;

export interface ImportBackupResult {
  success: boolean;
  importedKeysCount: number;
  report: string[];
}

/**
 * How long a change waits for the next one before the file is written.
 *
 * Long enough to collapse a burst — a search caching thirty results, a download
 * ticking progress — and short enough that a user who changes a setting and
 * pulls the plug loses nothing they would notice.
 */
const SAVE_DEBOUNCE_MS = 250;

export class DatastoreManager {
  private dataDir: string;
  private dbFile: string;
  private backupSnapshotFile: string;
  private data: DatastoreBackup;
  /** Where a damaged file was kept at launch, so the viewer can be told (`main.ts`). */
  public setAsideFile: string | null = null;
  private dirty = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private writing: Promise<void> = Promise.resolve();

  // Non-transferable Android key grammar patterns (tokens, ephemeral state, device IDs)
  private nonTransferableKeyPatterns: RegExp[] = [
    /token/i,
    /session_id/i,
    /device_id/i,
    /auth_bearer/i,
    /ephemeral_/i,
    /cache_path/i,
    // A folder on this machine; on another it names nothing, or someone else's.
    /download_directory/i,
    // Paths on this machine awaiting deletion; on another machine they name
    // nothing, or something that is not ours to delete.
    /displaced_archives/i,
    // The profile list carries lock hashes, and a backup carries one profile
    // (`visible`), so the list of the others means nothing where it lands.
    /user_profile/i,
    // Turning the extension sandbox off is a choice made on this machine,
    // never one a restored backup makes for it.
    /extension_sandbox/i
  ];

  constructor() {
    this.dataDir = app ? app.getPath('userData') : path.join(process.cwd(), 'data');
    if (!fs.existsSync(this.dataDir)) {
      fs.mkdirSync(this.dataDir, { recursive: true });
    }
    this.dbFile = path.join(this.dataDir, 'cs3_datastore.json');
    this.backupSnapshotFile = path.join(this.dataDir, 'cs3_datastore_snapshot.json');
    this.data = this.loadFromFile();
  }

  private loadFromFile(): DatastoreBackup {
    const read = readJsonOrSetAside<DatastoreBackup>(this.dbFile);
    if (read.setAside) console.error(`Datastore file could not be read; kept as ${read.setAside}`);
    this.setAsideFile = read.setAside;
    if (read.value) return read.value;
    return {
      datastore: { _Bool: {}, _Int: {}, _String: {}, _Float: {}, _Long: {}, _StringSet: {} },
      settings: { _Bool: {}, _Int: {}, _String: {}, _Float: {}, _Long: {}, _StringSet: {} },
      version: 1
    };
  }

  /**
   * Marks the store dirty. The bytes reach disk shortly afterwards.
   *
   * This used to be `writeFileSync(JSON.stringify(everything))`, called from
   * **every setter**. Measured on the development install — 7.10 MB across 52
   * keys, of which `source_cache_v1` alone is 3.18 MB and
   * `media_history_events_v1` 2.15 MB — that is ~29ms of serialisation plus the
   * write, on the main thread, for a single `setBool`. A search that caches its
   * results, a download that ticks progress, or a window drag that settles all
   * paid it, and several in a row is a visible freeze.
   *
   * Two changes, and the second is the one that matters:
   *
   * **Coalesced.** A burst of setters costs one write of the final state rather
   * than one write each. Same argument as `util/jsonFileStore.ts`, which five
   * other stores in this codebase already went through — this was simply the
   * largest store and the one that never did.
   *
   * **Asynchronous, and atomic.** Written to a sibling temp file and renamed,
   * because a 7 MB write interrupted by a crash or a power loss previously left
   * a truncated file, and a truncated datastore is every preference, the whole
   * library and the watch history. `rename` within a directory is atomic on
   * both NTFS and POSIX, so a reader sees the old file or the new one.
   *
   * Durability points call {@link flush} explicitly: a backup, an import, and
   * `before-quit`. Everything else is a cache or a preference, for which losing
   * the last {@link SAVE_DEBOUNCE_MS} on a hard kill is the right trade.
   */
  public save(): void {
    this.dirty = true;
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.writeNow();
    }, SAVE_DEBOUNCE_MS);
    // A pending write must never be the reason the process stays alive; quit
    // flushes explicitly instead.
    this.saveTimer.unref?.();
  }

  /**
   * Writes any pending change and waits for it.
   *
   * Awaits an in-flight write before starting its own, or two overlapping
   * renames onto one path race and the loser's bytes are the ones that survive.
   */
  public async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    await this.writing;
    if (this.dirty) await this.writeNow();
  }

  /**
   * The last-resort write, for paths that cannot await.
   *
   * Only `before-quit`'s final teardown and the snapshot/import routines reach
   * this. It is the old behaviour, deliberately — at that point the process is
   * going away and a blocked main thread costs nothing.
   */
  public flushSync(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (!this.dirty) return;
    try {
      const temp = `${this.dbFile}.tmp`;
      const fd = fs.openSync(temp, 'w');
      try {
        fs.writeFileSync(fd, JSON.stringify(this.data, null, 2), 'utf-8');
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(temp, this.dbFile);
      this.dirty = false;
    } catch (e) {
      console.error('Failed to save datastore:', e);
    }
  }

  private async writeNow(): Promise<void> {
    await this.writing;
    if (!this.dirty) return;
    // Snapshotted before the await, so a setter running while the write is in
    // flight marks the store dirty again rather than having its value silently
    // folded into a write that had already serialised.
    const payload = JSON.stringify(this.data, null, 2);
    this.dirty = false;
    const temp = `${this.dbFile}.tmp`;
    this.writing = (async () => {
      try {
        /*
         * On disk before the rename (AUDIT-0003a): a power cut after a rename
         * whose bytes were still cached is how the file came back zero-filled.
         * Off the main thread, so the sync costs no frame.
         */
        const handle = await fs.promises.open(temp, 'w');
        try {
          await handle.writeFile(payload, 'utf-8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fs.promises.rename(temp, this.dbFile);
      } catch (e) {
        // Put the flag back: the state in memory is still unwritten, and the
        // next setter should try again rather than assume this succeeded.
        this.dirty = true;
        console.error('Failed to save datastore:', e);
      }
    })();
    await this.writing;
  }

  public createSnapshot(): void {
    try {
      fs.writeFileSync(this.backupSnapshotFile, JSON.stringify(this.data, null, 2), 'utf-8');
    } catch (e) {
      console.error('Failed to create datastore snapshot:', e);
    }
  }

  public rollbackSnapshot(): boolean {
    try {
      if (fs.existsSync(this.backupSnapshotFile)) {
        const raw = fs.readFileSync(this.backupSnapshotFile, 'utf-8');
        this.data = JSON.parse(raw);
        // Durable immediately: this is the recovery path from a failed import,
        // and leaving the rescued state only in memory means a crash in the
        // next 250ms loses the thing that was just rescued.
        this.save();
        this.flushSync();
        return true;
      }
    } catch (e) {
      console.error('Failed to rollback datastore snapshot:', e);
    }
    return false;
  }

  private isKeyTransferable(key: string): boolean {
    return !this.nonTransferableKeyPatterns.some((pattern) => pattern.test(key));
  }

  // --- Key Value Getter/Setters ---
  //
  // Every accessor takes the key's plain name and answers for the current
  // viewer profile (`profiles/profileContext.ts`): a per-person key resolves to
  // that profile's copy, an installation key to the shared one. Callers never
  // see the difference, which is why no store had to learn profiles exist.

  public setString(key: string, value: string, isSetting = false): void {
    this.putString(currentProfileId(), key, value, isSetting);
  }

  public getString(key: string, defaultValue = '', isSetting = false): string {
    return this.readString(currentProfileId(), key, defaultValue, isSetting);
  }

  public setBool(key: string, value: boolean, isSetting = false): void {
    this.putBool(currentProfileId(), key, value, isSetting);
  }

  public getBool(key: string, defaultValue = false, isSetting = false): boolean {
    return this.readBool(currentProfileId(), key, defaultValue, isSetting);
  }

  public setBoolean(key: string, value: boolean, isSetting = false): void {
    this.setBool(key, value, isSetting);
  }

  public getBoolean(key: string, defaultValue = false, isSetting = false): boolean {
    return this.getBool(key, defaultValue, isSetting);
  }

  public setInt(key: string, value: number, isSetting = false): void {
    this.putInt(currentProfileId(), key, value, isSetting);
  }

  public getInt(key: string, defaultValue = 0, isSetting = false): number {
    return this.readInt(currentProfileId(), key, defaultValue, isSetting);
  }

  public setObject<T>(key: string, value: T, isSetting = false): void {
    this.setString(key, JSON.stringify(value), isSetting);
  }

  public getObject<T>(key: string, defaultValue: T | null = null, isSetting = false): T | null {
    return this.readObject(currentProfileId(), key, defaultValue, isSetting);
  }

  /**
   * The same accessors, always answering for one profile.
   *
   * For a store that holds a profile's state in memory: built once per profile
   * (`profiles/perProfile.ts`), it must keep reading and writing that profile
   * even when a write lands after the window has switched to another — the
   * current-profile answer could otherwise change between its read and its
   * write.
   */
  public forProfile(profileId: string): Datastore {
    return {
      getString: (key, defaultValue = '', isSetting = false) => this.readString(profileId, key, defaultValue, isSetting),
      setString: (key, value, isSetting = false) => this.putString(profileId, key, value, isSetting),
      getBool: (key, defaultValue = false, isSetting = false) => this.readBool(profileId, key, defaultValue, isSetting),
      setBool: (key, value, isSetting = false) => this.putBool(profileId, key, value, isSetting),
      getBoolean: (key, defaultValue = false, isSetting = false) => this.readBool(profileId, key, defaultValue, isSetting),
      setBoolean: (key, value, isSetting = false) => this.putBool(profileId, key, value, isSetting),
      getInt: (key, defaultValue = 0, isSetting = false) => this.readInt(profileId, key, defaultValue, isSetting),
      setInt: (key, value, isSetting = false) => this.putInt(profileId, key, value, isSetting),
      getObject: <T>(key: string, defaultValue: T | null = null, isSetting = false) =>
        this.readObject<T>(profileId, key, defaultValue, isSetting),
      setObject: <T>(key: string, value: T, isSetting = false) =>
        this.putString(profileId, key, JSON.stringify(value), isSetting),
    };
  }

  /** Copies one profile's values for `keys` onto another, replacing what it had. */
  public copyProfileKeys(from: string, to: string, keys: Iterable<string>): void {
    for (const key of keys) {
      const source = storedKey(key, from);
      const target = storedKey(key, to);
      if (source === null || target === null) continue;
      for (const bucket of [this.data.datastore, this.data.settings]) {
        for (const type of DATASTORE_VALUE_TYPES) {
          const values = bucket[type] as Record<string, unknown> | undefined;
          if (values?.[source] !== undefined) values[target] = values[source];
        }
      }
    }
    this.save();
  }

  /** Removes every value a (non-default) profile stored. */
  public removeProfileKeys(profileId: string): number {
    if (profileId === DEFAULT_PROFILE_ID) return 0;
    const prefix = profileKeyPrefix(profileId);
    let removed = 0;
    for (const bucket of [this.data.datastore, this.data.settings]) {
      for (const type of DATASTORE_VALUE_TYPES) {
        const values = bucket[type] as Record<string, unknown> | undefined;
        if (!values) continue;
        for (const stored of Object.keys(values)) {
          if (!stored.startsWith(prefix)) continue;
          delete values[stored];
          removed++;
        }
      }
    }
    if (removed > 0) this.save();
    return removed;
  }

  private bucket(isSetting: boolean): DatastoreBucket {
    return isSetting ? this.data.settings : this.data.datastore;
  }

  private putString(profileId: string, key: string, value: string, isSetting: boolean): void {
    const stored = storedKey(key, profileId);
    if (stored === null) return;
    const target = this.bucket(isSetting);
    if (!target._String) target._String = {};
    target._String[stored] = value;
    this.save();
  }

  private readString(profileId: string, key: string, defaultValue: string, isSetting: boolean): string {
    const stored = storedKey(key, profileId);
    if (stored === null) return defaultValue;
    const target = this.bucket(isSetting);
    if (target._String && target._String[stored] !== undefined) return target._String[stored];
    if (target._Bool && target._Bool[stored] !== undefined) return String(target._Bool[stored]);
    return defaultValue;
  }

  private putBool(profileId: string, key: string, value: boolean, isSetting: boolean): void {
    const stored = storedKey(key, profileId);
    if (stored === null) return;
    const target = this.bucket(isSetting);
    if (!target._Bool) target._Bool = {};
    target._Bool[stored] = value;
    this.save();
  }

  private readBool(profileId: string, key: string, defaultValue: boolean, isSetting: boolean): boolean {
    const stored = storedKey(key, profileId);
    if (stored === null) return defaultValue;
    return this.bucket(isSetting)._Bool?.[stored] ?? defaultValue;
  }

  private putInt(profileId: string, key: string, value: number, isSetting: boolean): void {
    const stored = storedKey(key, profileId);
    if (stored === null) return;
    const target = this.bucket(isSetting);
    if (!target._Int) target._Int = {};
    target._Int[stored] = Math.floor(value);
    this.save();
  }

  private readInt(profileId: string, key: string, defaultValue: number, isSetting: boolean): number {
    const stored = storedKey(key, profileId);
    if (stored === null) return defaultValue;
    return this.bucket(isSetting)._Int?.[stored] ?? defaultValue;
  }

  private readObject<T>(profileId: string, key: string, defaultValue: T | null, isSetting: boolean): T | null {
    const raw = this.readString(profileId, key, '', isSetting);
    if (!raw) return defaultValue;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return defaultValue;
    }
  }

  /**
   * What the current profile can see, under plain names: the installation's
   * keys plus its own copy of the per-person ones. Backups, exports and the
   * settings rows are built from this, so a backup carries the profile it was
   * taken in and never another profile's history.
   */
  private visible(bucket: DatastoreBucket): DatastoreBucket {
    const profileId = currentProfileId();
    return Object.fromEntries(
      Object.entries(bucket)
        .filter(([, entries]) => entries)
        .map(([type, entries]) => [type, visibleEntries(entries as Record<string, unknown>, profileId)])
    ) as DatastoreBucket;
  }

  // --- Robust Key-Grammar Android Backup Import & Export ---

  public importBackupFile(filePath: string): ImportBackupResult {
    const report: string[] = [];
    let importedKeysCount = 0;

    try {
      this.createSnapshot();

      const content = fs.readFileSync(filePath, 'utf-8');
      const backupData = JSON.parse(content) as DatastoreBackup;

      report.push(`Starting import from: ${path.basename(filePath)}`);

      const mergeBucket = (source?: DatastoreBucket, target?: DatastoreBucket, bucketName = 'datastore') => {
        if (!source || !target) return;

        // Process 6 canonical Android CS3 data buckets
        const types: Array<keyof DatastoreBucket> = ['_Bool', '_Int', '_String', '_Float', '_Long', '_StringSet'];

        for (const t of types) {
          const sObj = source[t] as Record<string, any> | undefined;
          if (sObj) {
            if (!target[t]) target[t] = {} as any;
            const tObj = target[t] as Record<string, any>;

            for (const [key, val] of Object.entries(sObj)) {
              // A phone's library lands in the profile the import was run in.
              const stored = storedKey(key, currentProfileId());
              if (stored !== null && this.isKeyTransferable(key)) {
                tObj[stored] = val;
                importedKeysCount++;
              } else {
                report.push(`Skipped non-transferable key [${bucketName}.${t}]: ${key}`);
              }
            }
          }
        }
      };

      mergeBucket(backupData.datastore, this.data.datastore, 'datastore');
      mergeBucket(backupData.settings, this.data.settings, 'settings');

      this.save();
      this.flushSync();
      report.push(`Successfully imported ${importedKeysCount} keys into local Datastore.`);

      return {
        success: true,
        importedKeysCount,
        report
      };
    } catch (e: any) {
      this.rollbackSnapshot();
      report.push(`Import failed, rolled back snapshot: ${e.message}`);
      return {
        success: false,
        importedKeysCount: 0,
        report
      };
    }
  }

  public exportBackup(): string {
    // The import on the other end drops these keys anyway; writing them down
    // only put a token or a lock hash in someone's Downloads folder.
    const transferable = (bucket: DatastoreBucket): DatastoreBucket =>
      Object.fromEntries(
        Object.entries(bucket).map(([type, entries]) => [
          type,
          Object.fromEntries(Object.entries(entries ?? {}).filter(([key]) => this.isKeyTransferable(key))),
        ])
      );
    const exported: DatastoreBackup = {
      datastore: transferable(this.visible(this.data.datastore)),
      settings: transferable(this.visible(this.data.settings)),
      version: this.data.version,
      exportTimestamp: Date.now(),
    };
    return JSON.stringify(exported, null, 2);
  }

  /**
   * Every stored key and value, for a whole-app backup.
   *
   * Distinct from `exportBackup` above, which produces the **Android** wire
   * format so a backup can move between the phone app and this one. This one
   * feeds `BackupService`, whose job is different: capture this installation so
   * it can be restored onto another machine.
   *
   * Non-transferable keys are filtered here rather than at restore, and the
   * distinction matters — a session token or a device id in an exported file is
   * a credential sitting in a user's Downloads folder. Filtering on the way out
   * means it was never written down.
   */
  public snapshot(): DatastoreBucket & { settings: DatastoreBucket } {
    const strip = (bucket: DatastoreBucket): DatastoreBucket => {
      const out: DatastoreBucket = {};
      for (const [name, entries] of Object.entries(bucket) as Array<
        [keyof DatastoreBucket, Record<string, unknown> | undefined]
      >) {
        if (!entries) continue;
        const kept: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(entries)) {
          if (this.isKeyTransferable(key)) kept[key] = value;
        }
        (out as Record<string, unknown>)[name] = kept;
      }
      return out;
    };
    return {
      ...strip(this.visible(this.data.datastore)),
      settings: strip(this.visible(this.data.settings)),
    };
  }

  /**
   * Every transferable key as one row each, for the backup's settings
   * categories. Same filter as {@link snapshot}: a token never leaves.
   */
  public rows(): DatastoreRow[] {
    return rowsFromBuckets({
      datastore: this.visible(this.data.datastore),
      settings: this.visible(this.data.settings),
    }).filter((row) => this.isKeyTransferable(row.key));
  }

  /**
   * Writes and removes individual keys, durably, for a restore.
   *
   * A put removes the key from the bucket's other value types first: a value
   * stored as `_String` here and `_Bool` in the backup must not end up as
   * both, or which one a reader sees depends on the order it asks in.
   */
  public writeRows(put: DatastoreRow[], remove: Array<Pick<DatastoreRow, 'bucket' | 'key'>>): void {
    const bucketOf = (name: DatastoreRow['bucket']): DatastoreBucket =>
      name === 'settings' ? this.data.settings : this.data.datastore;
    const profileId = currentProfileId();
    const clear = (bucket: DatastoreBucket, stored: string) => {
      for (const type of DATASTORE_VALUE_TYPES) delete bucket[type]?.[stored];
    };
    for (const row of remove) {
      const stored = storedKey(row.key, profileId);
      if (stored !== null) clear(bucketOf(row.bucket), stored);
    }
    for (const row of put) {
      const stored = storedKey(row.key, profileId);
      if (stored === null || !this.isKeyTransferable(row.key)) continue;
      const bucket = bucketOf(row.bucket);
      clear(bucket, stored);
      const values = (bucket[row.type] ??= {}) as Record<string, unknown>;
      values[stored] = row.value;
    }
    this.save();
    this.flushSync();
  }

  /**
   * Puts a snapshot back, merging rather than replacing.
   *
   * Merge is deliberate. A restore onto a *running* installation must not drop
   * keys the backup predates — a preference added since it was taken would
   * silently revert to its default, which reads as the restore having broken
   * something rather than as it not having covered it.
   */
  public restore(snapshot: (DatastoreBucket & { settings?: DatastoreBucket }) | null): number {
    if (!snapshot || typeof snapshot !== 'object') return 0;
    let restored = 0;
    const profileId = currentProfileId();

    const merge = (target: DatastoreBucket, source: DatastoreBucket | undefined) => {
      if (!source) return;
      for (const [name, entries] of Object.entries(source)) {
        if (name === 'settings' || !entries || typeof entries !== 'object') continue;
        const bucket = (target as Record<string, Record<string, unknown>>);
        bucket[name] ??= {};
        for (const [key, value] of Object.entries(entries as Record<string, unknown>)) {
          const stored = storedKey(key, profileId);
          if (stored === null || !this.isKeyTransferable(key)) continue;
          bucket[name][stored] = value;
          restored++;
        }
      }
    };

    const { settings, ...rest } = snapshot;
    merge(this.data.datastore, rest as DatastoreBucket);
    merge(this.data.settings, settings);
    this.save();
    this.flushSync();
    return restored;
  }
}
