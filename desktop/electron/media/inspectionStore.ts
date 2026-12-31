import { createHash } from 'node:crypto';
import type { DatastoreManager } from '../datastore.ts';
import type { DrmConfiguration, MediaMetadata, MediaTransport } from '../../src/types/media.ts';
import { isPrivateSession } from '../cs3/privacyMode.ts';
import { currentProfileId } from '../profiles/profileContext.ts';
import { RecoveryHistory } from './recoveryHistory.ts';

/**
 * Remembers what is *inside* a stream, so opening it again does not re-measure it.
 *
 * The distinction that makes this safe is between a **measurement** and a
 * **verdict**. What ffprobe reports — container, codecs, bit depth, resolution,
 * the track list — is a fact about the file, and files do not change. Which
 * strategy that implies is a function of the measurement *and* this machine:
 * the renderer's decoders, whether a GPU encoder exists, whether mpv is
 * installed, which routing policy is set. All four of those move.
 *
 * So only the measurement is stored, and `decideStrategy` runs again on every
 * play. Caching the verdict instead would be the classic stale-cache bug in its
 * most expensive form: install mpv, and every previously-played title keeps
 * being re-encoded because a record from last week says so.
 *
 * What this buys is the probe itself, which is the slow part. Measured against
 * real provider streams in `native-engine-matrix.mjs`: 1.6–1.7 seconds per
 * source, on a remote file, before a single frame can be attached. That is paid
 * once per link now rather than once per play.
 */

const KEY = 'media_inspection_v1';

/**
 * Thirty days, and the number is about the *link*, not the file.
 *
 * A file's codecs never change, so the measurement never goes stale on its own.
 * What ages is the assumption that this URL still addresses that file — hosts
 * re-use paths, and a provider can repoint one at a different encode. A month
 * is long enough that a rewatched series is free and short enough that a
 * repointed URL corrects itself without anyone having to know why.
 */
const TTL_MS = 30 * 24 * 60 * 60 * 1000;

/**
 * What the inspector knew how to measure when an entry was written.
 *
 * A file's codecs never change, but what we can *see* of them does: before 2
 * an HLS media playlist without `#EXT-X-MEDIA` was recorded as one audio
 * track, and a cached record would go on hiding the other three languages for
 * a month; before 3 an HLS playlist had no duration, so a converted HLS title
 * had no length at all; before 4 a segment read that failed (4 s deadline, slow
 * origin) was stored as a measurement of one audio track and no video, which
 * hid Castle TV's four languages on every later play. Entries from an older
 * measurement are misses, and re-probed. Version 5 binds measurements to the
 * viewer, request context and manifest hints without storing credentials.
 */
const MEASUREMENT = 5;

/** Bounded like every other cache here; this one holds a few KB per entry. */
const MAX_ENTRIES = 400;

function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '::1' || host === '[::1]';
  } catch {
    return false;
  }
}

/** Keep the entire signed query in the identity, never in the persisted key. */
export function inspectionKey(
  originUrl: string,
  headers: Record<string, string>,
  isM3u8: boolean,
  isDash: boolean,
  compatibility: boolean,
): string | null {
  if (!originUrl || isLoopback(originUrl)) return null;
  return createHash('sha256').update(JSON.stringify([
    currentProfileId(), originUrl, Object.entries(headers).sort(), isM3u8, isDash, compatibility,
  ])).digest('hex');
}

interface StoredInspection {
  key: string;
  metadata: MediaMetadata;
  transport: MediaTransport;
  drm: DrmConfiguration;
  at: number;
  lastUsedAt: number;
  /** {@link MEASUREMENT} when written; absent on entries older than it. */
  v?: number;
}

export class InspectionStore {
  readonly recoveries: RecoveryHistory;
  private datastore: DatastoreManager;
  private volatile = new Map<string, StoredInspection>();

  constructor(datastore: DatastoreManager) {
    this.datastore = datastore;
    this.recoveries = new RecoveryHistory(datastore);
  }

  public clearVolatile(): void {
    this.volatile.clear();
  }

  private load(): StoredInspection[] {
    const stored = this.datastore.getObject<StoredInspection[]>(KEY, []);
    if (!Array.isArray(stored)) return [];
    return stored.filter((entry) => entry?.v === MEASUREMENT);
  }

  private save(entries: StoredInspection[]): void {
    const now = Date.now();
    const live = entries.filter((entry) => now - entry.at < TTL_MS);
    const pruned =
      live.length > MAX_ENTRIES
        ? [...live].sort((a, b) => b.lastUsedAt - a.lastUsedAt).slice(0, MAX_ENTRIES)
        : live;
    this.datastore.setObject(KEY, pruned);
  }

  public read(
    key: string
  ): { metadata: MediaMetadata; transport: MediaTransport; drm: DrmConfiguration } | null {
    if (isPrivateSession()) {
      const v = this.volatile.get(key);
      if (v && v.v === MEASUREMENT && Date.now() - v.at < TTL_MS) {
        return { metadata: v.metadata, transport: v.transport, drm: v.drm };
      }
      return null;
    }
    const entries = this.load();
    const entry = entries.find((candidate) => candidate.key === key);
    if (!entry) return null;
    if (Date.now() - entry.at >= TTL_MS) return null;

    entry.lastUsedAt = Date.now();
    this.save(entries);
    return { metadata: entry.metadata, transport: entry.transport, drm: entry.drm };
  }

  public write(
    key: string,
    metadata: MediaMetadata,
    transport: MediaTransport,
    drm: DrmConfiguration
  ): void {
    /**
     * Only a successful measurement is stored. A failed probe says nothing
     * about the file — it says the link was refused, timed out, or expired —
     * and remembering that for a month would keep a working source unplayable
     * long after the host recovered. Loopback URLs are never stored.
     */
    if (!metadata || !/^[a-f0-9]{64}$/.test(key) || drm.type !== 'none') return;
    const now = Date.now();
    if (isPrivateSession()) {
      if (this.volatile.size >= MAX_ENTRIES) this.volatile.delete(this.volatile.keys().next().value!);
      this.volatile.set(key, { key, metadata, transport, drm, at: now, lastUsedAt: now, v: MEASUREMENT });
      return;
    }
    const entries = this.load().filter((entry) => entry.key !== key);
    entries.push({ key, metadata, transport, drm, at: now, lastUsedAt: now, v: MEASUREMENT });
    this.save(entries);
  }

  /** Drops one entry, for a link that turned out not to be what it claimed. */
  public invalidate(key: string): void {
    if (isPrivateSession()) {
      this.volatile.delete(key);
      return;
    }
    this.save(this.load().filter((entry) => entry.key !== key));
  }

  public clear(): void {
    this.recoveries.clear();
    this.datastore.setObject(KEY, []);
  }

  public stats(): { entries: number } {
    return { entries: this.load().length };
  }
}
