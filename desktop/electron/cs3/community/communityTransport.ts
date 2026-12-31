import type {
  CommunityProviderAggregate,
  CommunityRatingsSnapshot,
  CommunityStageCounts,
  DownReason,
  FeedbackBatch,
} from '../../../src/types/community.ts';
import { isDownReason, shareableName } from './feedbackModel.ts';

/**
 * The two calls the app makes to the community backend, and nothing else.
 *
 * Written against Supabase's REST interface (PostgREST): two database
 * functions, `submit_feedback` and `get_provider_ratings`, called with the
 * project's **publishable** key. That key is public by design (it is the
 * "anon" role); everything it can do is decided by the functions and grants in
 * `tools/community/supabase/schema.sql`, which allow exactly these two calls
 * and no table access at all. No privileged key ships in the app.
 *
 * The interface is small on purpose so another backend (a Cloudflare Worker,
 * a static JSON file for reads) can stand in without touching the service.
 */
export interface CommunityTransport {
  submit(batch: FeedbackBatch): Promise<SubmitResult>;
  fetchRatings(): Promise<CommunityRatingsSnapshot>;
}

export type SubmitResult =
  /** Stored, or already stored under this batch id (a retry). */
  | { ok: true; status: 'accepted' | 'duplicate' }
  /** Refused for good (validation, daily cap): drop the batch, do not retry. */
  | { ok: false; retry: false; reason: string }
  /** Transient (network, 5xx, paused project): keep the batch and retry later. */
  | { ok: false; retry: true; reason: string };

export interface CommunityEndpoint {
  /** `https://<project>.supabase.co` */
  url: string;
  /** Publishable (anon) key. */
  key: string;
}

const TIMEOUT_MS = 10_000;
/** A ratings file larger than this is refused rather than parsed. */
const MAX_RATINGS_BYTES = 8 * 1024 * 1024;

/** The endpoint this build was configured with, or null when unusable. */
export function parseEndpoint(url: unknown, key: unknown): CommunityEndpoint | null {
  if (typeof url !== 'string' || typeof key !== 'string') return null;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (!/^[\w.-]{20,400}$/.test(key)) return null;
    return { url: parsed.origin, key };
  } catch {
    return null;
  }
}

export class SupabaseTransport implements CommunityTransport {
  private readonly endpoint: CommunityEndpoint;
  private readonly request: typeof fetch;

  constructor(endpoint: CommunityEndpoint, request: typeof fetch = fetch) {
    this.endpoint = endpoint;
    this.request = request;
  }

  private async call(fn: string, body: unknown): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      return await this.request(`${this.endpoint.url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: {
          apikey: this.endpoint.key,
          // A publishable key (`sb_publishable_…`) goes on `apikey` only: the
          // platform parses `Authorization` as a JWT and refuses a non-JWT key.
          // The legacy anon key is a JWT and is sent on both, as before.
          ...(this.endpoint.key.startsWith('eyJ') ? { authorization: `Bearer ${this.endpoint.key}` } : {}),
          'content-type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify(body),
        signal: controller.signal,
        // Never send cookies or follow a redirect to another host with the key.
        credentials: 'omit',
        redirect: 'error',
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async submit(batch: FeedbackBatch): Promise<SubmitResult> {
    let response: Response;
    try {
      response = await this.call('submit_feedback', { batch });
    } catch (error) {
      return { ok: false, retry: true, reason: error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'network' };
    }
    if (response.ok) {
      const status = await response.json().catch(() => null);
      return { ok: true, status: status === 'duplicate' ? 'duplicate' : 'accepted' };
    }
    // 429 and 5xx are the server or its free tier being busy or paused.
    if (response.status === 429 || response.status >= 500 || response.status === 408) {
      return { ok: false, retry: true, reason: `http ${response.status}` };
    }
    // PostgREST answers a RAISE in the function with 400 and a message; the
    // message names the rule (e.g. "daily limit") and contains nothing of ours.
    const message = await response
      .json()
      .then((body: unknown) => {
        const text = (body as { message?: unknown } | null)?.message;
        return typeof text === 'string' ? text.slice(0, 120) : '';
      })
      .catch(() => '');
    return { ok: false, retry: false, reason: message || `http ${response.status}` };
  }

  async fetchRatings(): Promise<CommunityRatingsSnapshot> {
    const response = await this.call('get_provider_ratings', {});
    if (!response.ok) throw new Error(`community ratings: http ${response.status}`);
    const length = Number(response.headers.get('content-length') ?? 0);
    if (length > MAX_RATINGS_BYTES) throw new Error('community ratings: too large');
    const text = await response.text();
    if (text.length > MAX_RATINGS_BYTES) throw new Error('community ratings: too large');
    return parseRatings(JSON.parse(text));
  }
}

function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : 0;
}

function stageCounts(value: unknown): CommunityStageCounts | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  return { success: count(raw.success), empty: count(raw.empty), failure: count(raw.failure) };
}

/**
 * Reads the server's answer defensively: it decides the ranking, so a field of
 * the wrong type is zero, an unknown reason is ignored and a provider name the
 * app would never send is skipped.
 */
export function parseRatings(raw: unknown): CommunityRatingsSnapshot {
  const source = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const providers: CommunityProviderAggregate[] = [];
  for (const entry of Array.isArray(source.providers) ? source.providers : []) {
    if (!entry || typeof entry !== 'object') continue;
    const value = entry as Record<string, unknown>;
    const provider = shareableName(value.provider);
    if (!provider) continue;
    const reasons: Partial<Record<DownReason, number>> = {};
    if (value.reasons && typeof value.reasons === 'object') {
      for (const [reason, n] of Object.entries(value.reasons as Record<string, unknown>)) {
        if (isDownReason(reason)) reasons[reason] = count(n);
      }
    }
    const stages: CommunityProviderAggregate['stages'] = {};
    if (value.stages && typeof value.stages === 'object') {
      for (const stage of ['search', 'detail', 'links', 'playback', 'download'] as const) {
        const counts = stageCounts((value.stages as Record<string, unknown>)[stage]);
        if (counts) stages[stage] = counts;
      }
    }
    providers.push({
      provider,
      extension: shareableName(value.extension),
      repository: typeof value.repository === 'string' ? value.repository.slice(0, 200) : undefined,
      installs: count(value.installs),
      up: count(value.up),
      down: count(value.down),
      reasons,
      engaged: count(value.engaged),
      abandoned: count(value.abandoned),
      clip: count(value.clip),
      stages,
      lastDay: typeof value.lastDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value.lastDay) ? value.lastDay : undefined,
    });
  }
  return {
    generatedAt: typeof source.generatedAt === 'string' ? source.generatedAt : new Date(0).toISOString(),
    windowDays: count(source.windowDays) || 90,
    providers,
  };
}
