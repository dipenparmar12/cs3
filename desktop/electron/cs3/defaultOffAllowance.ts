import type { DatastoreManager } from '../datastore.ts';
import { DisabledSet } from '../util/disabledSet.ts';
import { DEFAULT_OFF_ALLOWED_KEY } from '../../src/utils/defaultOff.ts';

/**
 * The video-platform extensions and providers the viewer has turned on
 * (`src/utils/defaultOff.ts`).
 *
 * Stored as the items *allowed*, the opposite of every other switch, because
 * the default is off: a platform added to the table later is off without
 * anyone opting out of it, and allowing one never edits the viewer's own
 * exclusions. Built on `DisabledSet` for its storage (one list, re-read after
 * every write, so `PluginManager` and `NativeProviderRegistry` holding one each
 * never disagree); "add" here is `set(ids, false)` there, which is why that
 * vocabulary stays inside this class.
 */
export class DefaultOffAllowance {
  private readonly store: DisabledSet;

  constructor(datastore: DatastoreManager) {
    this.store = new DisabledSet(datastore, DEFAULT_OFF_ALLOWED_KEY);
  }

  public list(): string[] {
    return this.store.list();
  }

  /** A fresh copy, for code that tests many items at once. */
  public snapshot(): Set<string> {
    return new Set(this.store.list());
  }

  public has(key: string): boolean {
    return this.store.has(key);
  }

  /** Allows (`true`) or withdraws (`false`) `keys`, and answers with the stored list. */
  public set(keys: string[], allowed: boolean): string[] {
    if (keys.length === 0) return this.list();
    return this.store.set(keys, !allowed);
  }
}
