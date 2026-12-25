import { randomUUID } from 'crypto';
import type { Datastore } from '../datastore';
import type {
  HistoryEvent,
  HistoryFilter,
  HistoryListResponse,
  HistoryStats,
} from '../../src/types/history';
import { canonicalKey } from './libraryStore.ts';
import { isPrivateSession } from './privacyMode.ts';
import { keptResolution } from '../../src/utils/sourceQuality.ts';
import { isRadioAddress, type LiveKind } from '../../src/types/live.ts';
import { episodeTerms, matchesScreenQuery } from '../../src/utils/screenSearch.ts';

const HISTORY_KEY = 'media_history_events_v1';
export const MAX_HISTORY_EVENTS = 10_000;

/**
 * Whether a history row answers the History screen's find query.
 *
 * The same rule the Library's find uses (`matchesScreenQuery`): every word of
 * the query somewhere in the row, so `dune 1080p` and `severance s1e2` find
 * what they name. Matches what the row already says — titles, the episode,
 * year, type, status, who served it, quality and the failure reason.
 */
export function historyEventMatches(item: HistoryEvent, query: string): boolean {
  const source = item.source;
  return matchesScreenQuery(query, [
    item.title,
    item.parentTitle,
    item.originalTitle,
    item.episodeTitle,
    episodeTerms(item.season, item.episode),
    item.year,
    item.type,
    item.status,
    source?.providerName,
    source?.indexerName,
    source?.extension,
    source?.repository,
    source?.sourceName,
    source?.quality,
    source?.resolution ? `${source.resolution}p` : undefined,
    source?.languages,
    item.failureReason,
  ]);
}

const isChannel = (event: HistoryEvent): boolean => String(event.type ?? '').toLowerCase() === 'live' && Boolean(event.mediaUrl);
const channelKind = (event: HistoryEvent): LiveKind => (isRadioAddress(event.mediaUrl) ? 'radio' : 'tv');

export class HistoryStore {
  private datastore: Datastore;
  private events: HistoryEvent[] = [];

  constructor(datastore: Datastore) {
    this.datastore = datastore;
    this.restore();
  }

  private restore(): void {
    const raw = this.datastore.getObject<HistoryEvent[]>(HISTORY_KEY, []);
    if (Array.isArray(raw)) {
      this.events = raw.filter((item) => item && typeof item.id === 'string' && item.title);
      for (const { source } of this.events) if (source) source.resolution = keptResolution(source.resolution, source.sourceName);
    }
  }

  private persist(): void {
    if (this.events.length > MAX_HISTORY_EVENTS) {
      this.events = this.events.slice(0, MAX_HISTORY_EVENTS);
    }
    this.datastore.setObject(HISTORY_KEY, this.events);
  }

  /**
   * Records a user interaction, playback attempt, failure, or download into history.
   * Chronologically preserves discrete attempts rather than overwriting previous logs.
   */
  public record(
    input: Omit<HistoryEvent, 'id' | 'timestamp' | 'mediaKey'> & {
      id?: string;
      timestamp?: number;
      mediaKey?: string;
    }
  ): HistoryEvent {
    const timestamp = input.timestamp ?? Date.now();
    const mediaKey = input.mediaKey ?? canonicalKey(input.title, input.year);
    const id = input.id ?? randomUUID();

    const event: HistoryEvent = {
      ...input,
      id,
      mediaKey,
      timestamp,
    };

    // Incognito: the event is answered to the caller and never kept.
    if (isPrivateSession()) return event;

    // Newest first
    this.events.unshift(event);
    this.persist();
    return event;
  }

  /**
   * Updates an existing live event (e.g. updating progress, duration, or completion status).
   */
  public update(id: string, updates: Partial<HistoryEvent>): HistoryEvent | null {
    if (isPrivateSession()) return null;
    const index = this.events.findIndex((e) => e.id === id);
    if (index < 0) return null;

    const existing = this.events[index];
    const updated: HistoryEvent = {
      ...existing,
      ...updates,
      id: existing.id,
      timestamp: existing.timestamp,
    };

    this.events[index] = updated;
    this.persist();
    return updated;
  }

  public get(id: string): HistoryEvent | null {
    return this.events.find((e) => e.id === id) ?? null;
  }

  public delete(id: string): boolean {
    const initialLen = this.events.length;
    this.events = this.events.filter((e) => e.id !== id);
    const removed = this.events.length < initialLen;
    if (removed) this.persist();
    return removed;
  }

  public deleteMany(ids: string[]): number {
    const idSet = new Set(ids);
    const initialLen = this.events.length;
    this.events = this.events.filter((e) => !idSet.has(e.id));
    const removed = initialLen - this.events.length;
    if (removed > 0) this.persist();
    return removed;
  }

  /**
   * The channels and stations played last, each once, newest first: up to
   * `limit` of television and as many of radio, so that a day of one never
   * empties the row of the other. A channel's newest event decides whether it
   * is shown; see `HistoryEvent.hiddenFromRecent`.
   */
  public recentChannels(limit: number): HistoryEvent[] {
    const seen = new Set<string>();
    const left: Record<LiveKind, number> = { tv: limit, radio: limit };
    return this.events.filter((event) => {
      if (!isChannel(event) || seen.has(event.mediaUrl)) return false;
      seen.add(event.mediaUrl);
      return !event.hiddenFromRecent && left[channelKind(event)]-- > 0;
    });
  }

  /** Takes one channel off the Recent row. History keeps every event of it. */
  public dismissRecentChannel(mediaUrl: string): boolean {
    return this.hideFromRecent((event) => event.mediaUrl === mediaUrl) > 0;
  }

  /** Empties the Recent row of these kinds, also of what did not fit in it. */
  public clearRecentChannels(kinds: LiveKind[]): number {
    return this.hideFromRecent((event) => kinds.includes(channelKind(event)));
  }

  private hideFromRecent(which: (event: HistoryEvent) => boolean): number {
    const channels = new Set<string>();
    this.events = this.events.map((event) => {
      if (!isChannel(event) || event.hiddenFromRecent || !which(event)) return event;
      channels.add(event.mediaUrl);
      return { ...event, hiddenFromRecent: true };
    });
    if (channels.size > 0) this.persist();
    return channels.size;
  }

  public clear(): void {
    this.events = [];
    this.persist();
  }

  public getStats(): HistoryStats {
    let played = 0;
    let failed = 0;
    let downloaded = 0;
    let attempted = 0;
    let unchecked = 0;

    for (const e of this.events) {
      if (e.status === 'Played') played++;
      else if (e.status === 'Failed') failed++;
      else if (e.status === 'Downloaded') downloaded++;
      else if (e.status === 'Attempted' || e.status === 'Download Failed') attempted++;
      else if (e.status === 'Unchecked' || e.status === 'Unknown') unchecked++;
    }

    return {
      total: this.events.length,
      played,
      failed,
      downloaded,
      attempted,
      unchecked,
    };
  }

  public list(filter?: HistoryFilter): HistoryListResponse {
    let result = [...this.events];

    if (filter) {
      // 1. Find on the History screen: every word somewhere in what the row says.
      if (filter.query && filter.query.trim()) {
        const query = filter.query;
        result = result.filter((item) => historyEventMatches(item, query));
      }

      // 2. Status filter
      if (filter.status && filter.status !== 'All') {
        result = result.filter((item) => item.status === filter.status);
      }

      // 3. Media Type filter
      if (filter.type && filter.type !== 'all') {
        const typeLower = filter.type.toLowerCase();
        result = result.filter((item) => {
          const itemType = String(item.type ?? '').toLowerCase();
          if (typeLower === 'movie') return itemType.includes('movie');
          if (typeLower === 'series') return itemType.includes('series') || itemType.includes('tv');
          if (typeLower === 'anime') return itemType.includes('anime');
          if (typeLower === 'live') return itemType === 'live';
          return true;
        });
      }

      // 4. Provider filter
      if (filter.provider && filter.provider.trim()) {
        const prov = filter.provider.trim().toLowerCase();
        result = result.filter((item) =>
          item.source?.providerName?.toLowerCase() === prov ||
          item.source?.indexerName?.toLowerCase() === prov
        );
      }

      // 5. Action filter
      if (filter.action) {
        result = result.filter((item) => item.action === filter.action);
      }

      // 6. Date range filter
      if (filter.startDate) {
        result = result.filter((item) => item.timestamp >= filter.startDate!);
      }
      if (filter.endDate) {
        result = result.filter((item) => item.timestamp <= filter.endDate!);
      }

      // 7. Sorting
      const sortBy = filter.sortBy || 'recent';
      if (sortBy === 'recent') {
        result.sort((a, b) => b.timestamp - a.timestamp);
      } else if (sortBy === 'oldest') {
        result.sort((a, b) => a.timestamp - b.timestamp);
      } else if (sortBy === 'played') {
        result.sort((a, b) => {
          if (a.status === 'Played' && b.status !== 'Played') return -1;
          if (b.status === 'Played' && a.status !== 'Played') return 1;
          return b.timestamp - a.timestamp;
        });
      } else if (sortBy === 'failed') {
        result.sort((a, b) => {
          if (a.status === 'Failed' && b.status !== 'Failed') return -1;
          if (b.status === 'Failed' && a.status !== 'Failed') return 1;
          return b.timestamp - a.timestamp;
        });
      } else if (sortBy === 'downloaded') {
        result.sort((a, b) => {
          if (a.status === 'Downloaded' && b.status !== 'Downloaded') return -1;
          if (b.status === 'Downloaded' && a.status !== 'Downloaded') return 1;
          return b.timestamp - a.timestamp;
        });
      }
    }

    const total = result.length;
    const offset = Math.max(0, filter?.offset ?? 0);
    const limit = Math.max(1, Math.min(filter?.limit ?? 50, 200));
    const paginated = result.slice(offset, offset + limit);

    return {
      items: paginated,
      total,
      hasMore: offset + limit < total,
    };
  }

  public exportAll(): HistoryEvent[] {
    return [...this.events];
  }

  /** Stores the whole list a backup restore decided on, newest first. */
  public replaceAll(events: HistoryEvent[]): void {
    this.events = events
      .filter((item) => item && typeof item.id === 'string' && item.title)
      .sort((a, b) => b.timestamp - a.timestamp);
    this.persist();
  }

  public importAll(imported: HistoryEvent[]): number {
    let count = 0;
    const existingIds = new Set(this.events.map((e) => e.id));

    for (const item of imported) {
      if (item && item.id && !existingIds.has(item.id)) {
        this.events.push(item);
        existingIds.add(item.id);
        count++;
      }
    }

    this.events.sort((a, b) => b.timestamp - a.timestamp);
    this.persist();
    return count;
  }
}
