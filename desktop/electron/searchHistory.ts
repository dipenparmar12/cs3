import type { SearchHistoryEntry, SearchHistorySources } from '../src/types/api';
import type { DatastoreManager } from './datastore';
import { isPrivateSession } from './cs3/privacyMode.ts';

/**
 * Past searches, so watching something again tomorrow costs one click.
 *
 * Deliberately a list of *queries*, not of results. A query is stable and
 * re-runnable — re-running it picks up sources that appeared since — whereas a
 * cached result set goes stale silently and would show the viewer a title that
 * no longer has anything behind it.
 *
 * Stored through the datastore's object bucket rather than as its own file so
 * it travels with the existing backup/restore path for free.
 */

const KEY = 'search_history';

/** Long enough to cover "what was I watching last week", short enough to scan. */
export const MAX_ENTRIES = 50;

/** Names kept for a narrowed search; the rest are counted. */
const NARROWED_NAMES = 12;

export class SearchHistoryStore {
  private datastore: DatastoreManager;

  constructor(datastore: DatastoreManager) {
    this.datastore = datastore;
  }

  public list(limit = MAX_ENTRIES): SearchHistoryEntry[] {
    const stored = this.datastore.getObject<SearchHistoryEntry[]>(KEY, []);
    if (!Array.isArray(stored)) return [];
    return stored
      .filter((entry) => entry && typeof entry.query === 'string')
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, limit);
  }

  /**
   * Records a search, collapsing a repeat onto the existing row.
   *
   * Searching "dune" three times should leave one recent entry, not three
   * identical ones — the list is for recall, and repetition is noise in it.
   */
  public record(query: string, resultCount?: number): SearchHistoryEntry[] {
    const trimmed = query.trim();
    if (!trimmed || isPrivateSession()) return this.list();

    // Pasted magnets and URLs are not things anyone wants to re-run from a
    // history list, and they push real searches out of it.
    if (/^(magnet:|https?:\/\/)/i.test(trimmed)) return this.list();

    const existing = this.list(MAX_ENTRIES);
    const withoutDuplicate = existing.filter(
      (entry) => entry.query.toLowerCase() !== trimmed.toLowerCase()
    );

    const next: SearchHistoryEntry[] = [
      { query: trimmed, at: Date.now(), resultCount },
      ...withoutDuplicate,
    ].slice(0, MAX_ENTRIES);

    this.datastore.setObject(KEY, next);
    return next;
  }

  /**
   * Fills in how many results a query turned out to have.
   *
   * Deliberately does not re-order: the entry's position records when the
   * search was *started*, and a slow search finishing should not jump ahead of
   * a faster one the user ran afterwards.
   */
  public setResultCount(query: string, resultCount: number, sources?: SearchHistorySources): SearchHistoryEntry[] {
    if (isPrivateSession()) return this.list();
    const trimmed = query.trim().toLowerCase();
    const entries = this.list(MAX_ENTRIES);
    const next = entries.map((entry) => {
      if (entry.query.toLowerCase() !== trimmed) return entry;
      return sources ? { ...entry, resultCount, sources } : { ...entry, resultCount };
    });
    this.datastore.setObject(KEY, next);
    return next;
  }

  /** The per-source line for a finished search, in the shape history keeps. */
  public static summarise(snapshot: {
    outcomes: Array<{ state: string; count: number }>;
    scope: { active: boolean; providers: string[]; indexers: string[] };
  }): SearchHistorySources {
    const asked = snapshot.outcomes.filter((outcome) => outcome.state !== 'pending');
    const narrowed = snapshot.scope.active ? [...snapshot.scope.providers, ...snapshot.scope.indexers] : [];
    return {
      checked: asked.length,
      answered: asked.filter((outcome) => outcome.state === 'ok' && outcome.count > 0).length,
      ...(snapshot.scope.active ? { narrowedTo: narrowed.slice(0, NARROWED_NAMES) } : {}),
      ...(narrowed.length > NARROWED_NAMES ? { narrowedCount: narrowed.length } : {}),
    };
  }

  public remove(query: string): SearchHistoryEntry[] {
    const next = this.list(MAX_ENTRIES).filter(
      (entry) => entry.query.toLowerCase() !== query.trim().toLowerCase()
    );
    this.datastore.setObject(KEY, next);
    return next;
  }

  /** Stores the list a backup restore decided on, newest first, within the cap. */
  public replaceAll(rows: SearchHistoryEntry[]): void {
    const next = rows
      .filter((entry) => entry && typeof entry.query === 'string' && entry.query.trim())
      .sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
      .slice(0, MAX_ENTRIES);
    this.datastore.setObject(KEY, next);
  }

  public clear(): SearchHistoryEntry[] {
    this.datastore.setObject(KEY, []);
    return [];
  }
}
