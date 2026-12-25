import { isPrivateSession } from './privacyMode.ts';
import { parseExtensionUrl } from './extensionAddress.ts';
import type { ProviderAttemptOutcome } from '../../src/types/interactions.ts';

/**
 * What each provider answered the last time a work was looked for through it
 * (Playback Source Resolution, Phase 2, PRD §7.6–7.7).
 *
 * Keyed on the work (`canonicalKey`) and the provider, never on a title string
 * alone. Personal data: it says what this viewer looked for, so the key is in
 * `profiles/profileKeys.ts` (per profile), writes are refused in a private
 * session, it is bounded and expiring, and Settings' "Viewed titles and
 * results" erases it. A `wrong-match` describes one provider's candidate, not
 * the work: it is never a title outcome and never hides a card.
 */

export type { ProviderAttemptOutcome };

export interface ProviderAttempt {
  work: string;
  provider: string;
  outcome: ProviderAttemptOutcome;
  at: number;
  /** The exact work/episode and installed provider build this answer describes. */
  identity?: string;
  revision?: string;
  /** A confirmed catalogue match is useful even when extraction was empty. */
  matched?: boolean;
  page?: string;
  /** The provider's own words, or why its hit was refused. */
  detail?: string;
}

const KEY = 'cs3_provider_attempts';
const MAX_ENTRIES = 3000;
const PAGE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const EMPTY_LINKS_MS = 60 * 60 * 1000;

/** Never retain opaque loadLinks data, credentials, query strings or fragments. */
export function reusablePage(provider: string, route: string): string | undefined {
  if (route.length > 2048) return;
  try {
    const ref = parseExtensionUrl(route);
    if (ref?.provider !== provider) return;
    const url = new URL(ref.target);
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password && !url.search && !url.hash) return route;
  } catch {
    // A provider may use a non-URL handle. Only the outcome is reusable then.
  }
}

/**
 * How long each answer is believed (PRD §7.7). Found links have their own
 * deadlines in the source cache; this only says the provider had the work. An
 * empty answer is believed for less time than that, a failure for minutes, and
 * a wrong match longest, because it is evidence about the provider's search.
 */
const TTL_MS: Record<ProviderAttemptOutcome, number> = {
  sources: 6 * 60 * 60 * 1000,
  'no-sources': 24 * 60 * 60 * 1000,
  'wrong-match': 7 * 24 * 60 * 60 * 1000,
  error: 10 * 60 * 1000,
};

interface Backing {
  getObject<T>(key: string, fallback: T): T | null;
  setObject(key: string, value: unknown): void;
}

function fresh(answer: ProviderAttempt, now: number): boolean {
  const ttl = answer.outcome === 'no-sources' && answer.matched ? EMPTY_LINKS_MS : TTL_MS[answer.outcome];
  return now - answer.at < ttl;
}

function key(answer: Omit<ProviderAttempt, 'at'>): string {
  return JSON.stringify([answer.identity ?? answer.work, answer.provider]);
}

export class ProviderAttemptStore {
  private readonly backing: Backing;
  private readonly now: () => number;
  private privateAnswers: ProviderAttempt[] = [];

  constructor(backing: Backing, now: () => number = Date.now) {
    this.backing = backing;
    this.now = now;
  }

  private retained(): ProviderAttempt[] {
    const stored = isPrivateSession() ? this.privateAnswers : this.backing.getObject<ProviderAttempt[]>(KEY, []);
    const now = this.now();
    return Array.isArray(stored) ? stored.filter((a) => a && (
      fresh(a, now) || (a.page && now - a.at < PAGE_TTL_MS)
    )) : [];
  }

  public resetPrivate(): void {
    this.privateAnswers = [];
  }

  /** Older mappings can refresh a link but cannot suppress a retry. */
  public forDiscovery(identity: string, revision: (provider: string) => string) {
    const answers = new Map<string, ProviderAttempt>();
    const pages = new Map<string, string>();
    const now = this.now();
    for (const answer of this.retained()) {
      if (answer.identity !== identity || answer.revision !== revision(answer.provider)) continue;
      if (fresh(answer, now)) answers.set(answer.provider, answer);
      if (answer.page && reusablePage(answer.provider, answer.page)) pages.set(answer.provider, answer.page);
    }
    return { answers, pages };
  }

  private save(answers: ProviderAttempt[]): void {
    if (isPrivateSession()) this.privateAnswers = answers;
    else this.backing.setObject(KEY, answers);
  }

  /** The newest answer per work and provider replaces the older one. */
  public record(attempts: Array<Omit<ProviderAttempt, 'at'>>): void {
    if (attempts.length === 0) return;
    const at = this.now();
    const updates = new Map(attempts.map((a) => [key(a), { ...a, at }]));
    const kept = this.retained().filter((a) => !updates.has(key(a)));
    this.save([...updates.values(), ...kept].slice(0, MAX_ENTRIES));
  }

  /**
   * One read for a whole screen of cards: the stored list is parsed once here,
   * never once per card (§12, "Nothing asked once per card may parse").
   */
  public lookup(): (work: string, provider: string | undefined) => ProviderAttempt | undefined {
    const now = this.now();
    const index = new Map(this.retained().reverse().filter((a) => fresh(a, now)).map((a) => [`${a.work}\u0000${a.provider}`, a]));
    return (work, provider) => (provider ? index.get(`${work}\u0000${provider}`) : undefined);
  }

  /**
   * Drops one provider's answer for one work, so the card stops saying what it
   * said and the next look asks it fresh (the card's "Ask again", PRD §7.6).
   */
  public forget(work: string, provider: string): boolean {
    const stored = this.retained();
    const kept = stored.filter((a) => !(a.work === work && a.provider === provider));
    if (kept.length === stored.length) return false;
    this.save(kept);
    return true;
  }

  public count(): number {
    return isPrivateSession() ? 0 : this.retained().length;
  }

  public clear(): void {
    this.resetPrivate();
    this.backing.setObject(KEY, []);
  }
}
