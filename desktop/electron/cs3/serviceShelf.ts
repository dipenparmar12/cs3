import type { OttPlatformView } from './ottPlatforms.ts';

/**
 * What the viewer did with their streaming services: pinned them, hid them,
 * opened them (issue #103). Whether a service is installed is another matter;
 * hiding one leaves its extension on and its own page reachable.
 *
 * `ott_enabled_platforms` is older than this: `false` still means hidden, and
 * `true` was "shown in the sidebar", which pinning now says.
 */
const SHOWN_KEY = 'ott_enabled_platforms';
/** Ids in the viewer's own order. */
const PINNED_KEY = 'ott_pinned_platforms';
/** Ids, the latest first. */
const RECENT_KEY = 'ott_recent_platforms';
const MOST_RECENT = 30;
/** A sidebar with more hand-picked services than this is the long list again. */
const MOST_CARRIED_OVER = 15;

export interface ShelfStore {
  getObject<T>(key: string, fallback: T): T | null;
  setObject(key: string, value: unknown): void;
}

const strings = (value: unknown): string[] => [...new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string' && id !== '') : [])];

export class ServiceShelf {
  private readonly store: ShelfStore;

  constructor(store: ShelfStore) {
    this.store = store;
  }

  private shown(): Record<string, boolean> {
    return this.store.getObject<Record<string, boolean>>(SHOWN_KEY, {}) ?? {};
  }

  private pinned(): string[] {
    return strings(this.store.getObject<string[]>(PINNED_KEY, []));
  }

  /** Every service with what the viewer did to it, pinned ones first in their order. */
  public arrange(views: readonly OttPlatformView[]): OttPlatformView[] {
    this.carryOver();
    const pinned = this.pinned();
    const recent = strings(this.store.getObject<string[]>(RECENT_KEY, []));
    const shown = this.shown();
    const rank = (list: string[], id: string) => (list.includes(id) ? list.indexOf(id) : undefined);
    return views
      .map((view) => ({ ...view, pinned: pinned.includes(view.id), recent: rank(recent, view.id), hidden: shown[view.id] === false }))
      .sort((a, b) => (rank(pinned, a.id) ?? pinned.length) - (rank(pinned, b.id) ?? pinned.length));
  }

  /**
   * Once: the sidebar listed every service and now lists the pinned and recent
   * ones, so those switched on by hand are pinned rather than gone from it.
   */
  private carryOver(): void {
    if (this.store.getObject<string[] | null>(RECENT_KEY, null)) return;
    this.store.setObject(RECENT_KEY, []);
    const pinned = this.pinned();
    const picked = Object.entries(this.shown()).flatMap(([id, on]) => (on === true && !pinned.includes(id) ? [id] : []));
    if (picked.length > 0 && pinned.length + picked.length <= MOST_CARRIED_OVER) this.store.setObject(PINNED_KEY, [...pinned, ...picked]);
  }

  /** The whole list in order: pinning, unpinning and moving are this one write. A pinned service is not hidden. */
  public setPinned(ids: readonly string[]): void {
    const next = strings(ids);
    this.store.setObject(PINNED_KEY, next);
    const shown = this.shown();
    const back = next.filter((id) => shown[id] === false);
    if (back.length > 0) this.store.setObject(SHOWN_KEY, { ...shown, ...Object.fromEntries(back.map((id) => [id, true])) });
  }

  /** Hides or shows many at once. A hidden service gives up its pin. */
  public setHidden(ids: readonly string[], hidden: boolean): void {
    const changed = strings(ids);
    this.store.setObject(SHOWN_KEY, { ...this.shown(), ...Object.fromEntries(changed.map((id) => [id, !hidden])) });
    if (hidden) this.store.setObject(PINNED_KEY, this.pinned().filter((id) => !changed.includes(id)));
  }

  public opened(id: string): void {
    const recent = strings(this.store.getObject<string[]>(RECENT_KEY, []));
    if (id && recent[0] !== id) this.store.setObject(RECENT_KEY, [id, ...recent.filter((each) => each !== id)].slice(0, MOST_RECENT));
  }

  public forgetOpened(): void {
    this.store.setObject(RECENT_KEY, []);
  }

  /** Nothing pinned and nothing hidden. What was opened lately is not a setting and stays. */
  public restoreDefaults(): void {
    this.store.setObject(PINNED_KEY, []);
    this.store.setObject(SHOWN_KEY, {});
  }
}
