import {
  DOWN_REASONS,
  type CommunityContentKind,
  type CommunitySignal,
  type DownReason,
  type FeedbackBatch,
  type FeedbackRow,
} from '../../../src/types/community.ts';

/**
 * What may leave the machine, decided in one place (issue #38 §10–§11).
 *
 * The server validates the same rules (`tools/community/supabase/schema.sql`),
 * because anyone can post to a public endpoint. They are repeated here so the
 * app never even queues a row the server would refuse, and so a mistake in a
 * caller (a title passed where a provider name was expected) is dropped on the
 * viewer's machine rather than discovered in the database.
 */

export const SCHEMA_VERSION = 1 as const;

/** Rows in one batch. The server refuses more. */
export const MAX_ROWS_PER_BATCH = 200;
/** One signal for one provider on one day, from one installation. */
export const MAX_IMPLICIT_PER_DAY = 200;
/** Rows held while offline or unconfigured; oldest days go first. */
export const MAX_PENDING_ROWS = 1_000;
/** Rows older than this are dropped rather than sent late. */
export const MAX_PENDING_AGE_DAYS = 14;

const MEASURED_STAGES = ['search', 'detail', 'links', 'playback', 'download'] as const;
const MEASURED_OUTCOMES = ['success', 'empty', 'failure'] as const;

export const SIGNALS: readonly CommunitySignal[] = [
  'up',
  'down',
  'engaged',
  'abandoned',
  'clip',
  ...MEASURED_STAGES.flatMap((stage) =>
    MEASURED_OUTCOMES.map((outcome) => `${stage}_${outcome}` as CommunitySignal)
  ),
];

const CONTENT_KINDS: readonly CommunityContentKind[] = ['movie', 'series', 'anime', 'live', 'other'];

/**
 * Provider and extension names as extensions register them: letters, digits,
 * spaces and a little punctuation. Deliberately no `/`, `?`, `=` or `%`, so a
 * URL can never pass as a name.
 */
const NAME = /^[\p{L}\p{N} ._+()&'!-]{1,80}$/u;
/** `host/path` of a repository URL: no scheme, query, user or port. */
const REPOSITORY = /^[a-z0-9.-]{1,100}(\/[\w.~-]{1,100}){0,6}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

export function isSignal(value: unknown): value is CommunitySignal {
  return SIGNALS.includes(value as CommunitySignal);
}

export function isDownReason(value: unknown): value is DownReason {
  return DOWN_REASONS.includes(value as DownReason);
}

export function isContentKind(value: unknown): value is CommunityContentKind {
  return CONTENT_KINDS.includes(value as CommunityContentKind);
}

/** A provider or extension name that is safe to share, or undefined. */
export function shareableName(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return NAME.test(trimmed) ? trimmed : undefined;
}

/**
 * A repository id reduced to the `host/path` of its public https address.
 *
 * Repository ids in this app are the URL the repository was added from, or a
 * sentinel for side-loaded archives. A local file path, a sentinel, a URL with
 * credentials, a query or a non-default port is personal or useless, and is
 * dropped. The `.json` index name is cut, so two mirrors of one index land on
 * one key.
 */
export function shareableRepository(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  if (url.username || url.password || url.port || url.search || url.hash) return undefined;
  const host = url.hostname.toLowerCase();
  // Loopback and private addresses are someone's own machine or network.
  if (host === 'localhost' || /^(\d+\.){3}\d+$/.test(host) || host.endsWith('.local')) return undefined;
  const path = url.pathname.replace(/\/+$/, '').replace(/\.json$/i, '');
  const key = `${host}${path}`;
  return REPOSITORY.test(key) ? key : undefined;
}

/** UTC calendar day of a timestamp. */
export function utcDay(at: number): string {
  return new Date(at).toISOString().slice(0, 10);
}

function dayNumber(day: string): number {
  return Math.floor(Date.parse(`${day}T00:00:00Z`) / 86_400_000);
}

/** Days between two `YYYY-MM-DD` dates (b − a). */
export function daysBetween(a: string, b: string): number {
  return dayNumber(b) - dayNumber(a);
}

export interface RowInput {
  provider: unknown;
  extension?: unknown;
  repository?: unknown;
  signal: unknown;
  reason?: unknown;
  content?: unknown;
  count?: number;
  at: number;
}

/**
 * Builds one shareable row, or nothing.
 *
 * A row the server would refuse, or one carrying anything but provider
 * provenance, is dropped whole rather than trimmed: a half-valid row is the
 * kind that hides a caller passing the wrong field.
 */
export function makeRow(input: RowInput): FeedbackRow | null {
  const provider = shareableName(input.provider);
  if (!provider || !isSignal(input.signal)) return null;
  const count = input.count ?? 1;
  if (!Number.isInteger(count) || count < 1) return null;
  const row: FeedbackRow = { day: utcDay(input.at), provider, signal: input.signal, count };
  const extension = shareableName(input.extension);
  if (extension) row.extension = extension;
  const repository = shareableRepository(input.repository);
  if (repository) row.repository = repository;
  if (input.signal === 'down' && isDownReason(input.reason)) row.reason = input.reason;
  if (isContentKind(input.content)) row.content = input.content;
  return row;
}

/** The identity that one day's counts are summed under. */
export function rowKey(row: FeedbackRow): string {
  return [row.day, row.provider, row.extension ?? '', row.repository ?? '', row.signal, row.reason ?? '', row.content ?? ''].join('\u0001');
}

/** Most a single row may count, matching the server's clamp. */
export function rowCap(signal: CommunitySignal): number {
  return signal === 'up' || signal === 'down' ? 1 : MAX_IMPLICIT_PER_DAY;
}

/**
 * Adds a row into the pending day-buckets, clamped to the server's caps.
 *
 * Counts are summed per day rather than sent per event, which does three
 * things at once: a search across two hundred providers becomes a handful of
 * requests a day instead of two hundred, the server never sees when anything
 * happened within a day, and the daily caps are enforced before sending.
 */
export function addRow(pending: Map<string, FeedbackRow>, row: FeedbackRow): void {
  const key = rowKey(row);
  const existing = pending.get(key);
  const cap = rowCap(row.signal);
  if (existing) existing.count = Math.min(cap, existing.count + row.count);
  else pending.set(key, { ...row, count: Math.min(cap, row.count) });
}

/**
 * Drops what is too old to send and keeps the queue bounded.
 *
 * Oldest days go first when the cap is reached; an offline week of heavy use
 * costs some old counts, never memory or disk without limit.
 */
export function prunePending(pending: Map<string, FeedbackRow>, today: string): number {
  let dropped = 0;
  for (const [key, row] of pending) {
    if (daysBetween(row.day, today) > MAX_PENDING_AGE_DAYS) {
      pending.delete(key);
      dropped++;
    }
  }
  if (pending.size > MAX_PENDING_ROWS) {
    const ordered = [...pending.entries()].sort((a, b) => a[1].day.localeCompare(b[1].day));
    for (const [key] of ordered.slice(0, pending.size - MAX_PENDING_ROWS)) {
      pending.delete(key);
      dropped++;
    }
  }
  return dropped;
}

/**
 * Validates a batch the way the server will (shape, caps, allow-lists).
 * Used on rows read back from disk, which another build may have written.
 */
export function validBatch(batch: unknown): batch is FeedbackBatch {
  if (!batch || typeof batch !== 'object') return false;
  const value = batch as Partial<FeedbackBatch>;
  if (value.schema !== SCHEMA_VERSION) return false;
  if (typeof value.id !== 'string' || !/^[0-9a-f-]{36}$/.test(value.id)) return false;
  if (typeof value.install !== 'string' || !/^[0-9a-f-]{36}$/.test(value.install)) return false;
  if (typeof value.appVersion !== 'string' || !/^[\w.+-]{1,40}$/.test(value.appVersion)) return false;
  if (!['win32', 'darwin', 'linux', 'other'].includes(value.platform as string)) return false;
  if (!Array.isArray(value.rows) || value.rows.length === 0 || value.rows.length > MAX_ROWS_PER_BATCH) return false;
  return value.rows.every(validRow);
}

export function validRow(row: unknown): row is FeedbackRow {
  if (!row || typeof row !== 'object') return false;
  const value = row as FeedbackRow;
  if (typeof value.day !== 'string' || !DAY.test(value.day)) return false;
  if (shareableName(value.provider) !== value.provider) return false;
  if (value.extension !== undefined && shareableName(value.extension) !== value.extension) return false;
  if (value.repository !== undefined && (typeof value.repository !== 'string' || !REPOSITORY.test(value.repository))) return false;
  if (!isSignal(value.signal)) return false;
  if (value.reason !== undefined && (value.signal !== 'down' || !isDownReason(value.reason))) return false;
  if (value.content !== undefined && !isContentKind(value.content)) return false;
  return Number.isInteger(value.count) && value.count >= 1 && value.count <= rowCap(value.signal);
}

/** A row with only the known fields, for rows read back from disk. */
export function pickRow(row: FeedbackRow): FeedbackRow {
  const picked: FeedbackRow = { day: row.day, provider: row.provider, signal: row.signal, count: row.count };
  if (row.extension !== undefined) picked.extension = row.extension;
  if (row.repository !== undefined) picked.repository = row.repository;
  if (row.reason !== undefined) picked.reason = row.reason;
  if (row.content !== undefined) picked.content = row.content;
  return picked;
}

/** Splits pending rows into batches of at most `MAX_ROWS_PER_BATCH`, oldest first. */
export function takeRows(pending: Map<string, FeedbackRow>, limit = MAX_ROWS_PER_BATCH): FeedbackRow[] {
  return [...pending.values()]
    .sort((a, b) => a.day.localeCompare(b.day))
    .slice(0, limit)
    .map(pickRow);
}
