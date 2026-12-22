import { orderByViewerTier, type TierInput } from './community/viewerStanding.ts';

/**
 * Which provider a search asks *first*.
 *
 * A search across a large install fans out to eight providers at a time and
 * works through the rest as lanes free up. Which eight go first was, until
 * this, whatever order the provider registry happened to hold — effectively
 * the order archives were installed in. That decides how long the screen stays
 * empty: a lane spent on a provider that will take twenty seconds to time out
 * is a lane not spent on one that answers in three hundred milliseconds, and
 * the user is watching the first screen of results either way.
 *
 * The app already measures this. `ProviderAnalytics` counts every provider's
 * success rate and latency and `ProviderRanking` turns them into an order,
 * which until now only a settings panel read. Using it here costs nothing, is
 * not a filter, and cannot change *what* a search asks — only the sequence, and
 * therefore when the first rows land.
 *
 * The guard below is the whole reason this is a module rather than one line at
 * the call site.
 */

/**
 * Applies an ordering, or refuses it.
 *
 * A ranking is scored from noisy third-party measurements and reads user
 * preferences, stored weights and a smoothing prior; it is far more machinery
 * than a search needs to trust with the question "which providers am I
 * searching". If it ever answers with a different *set* — one name missing, one
 * added, one duplicated — the search would silently ask fewer sources than the
 * user selected and report the difference as "no results", which is the single
 * worst failure this app has, arrived at through an optimisation.
 *
 * So the set is checked, and a disagreement falls back to the original order.
 * Slightly slower is a trade anyone would take; silently searching less is not.
 */
export function applySearchOrder(
  targets: string[],
  order: ((names: string[]) => string[]) | null | undefined
): string[] {
  if (!order || targets.length < 2) return targets;

  let ranked: string[];
  try {
    ranked = order([...targets]);
  } catch {
    // A ranking that throws must not take the search with it.
    return targets;
  }

  if (!Array.isArray(ranked) || ranked.length !== targets.length) return targets;

  const wanted = new Set(targets);
  const seen = new Set<string>();
  for (const name of ranked) {
    // Unknown or repeated: the two ways a same-length array can still be a
    // different set.
    if (!wanted.has(name) || seen.has(name)) return targets;
    seen.add(name);
  }

  return ranked;
}

export interface ProviderOrderInput {
  preference?: 'preferred' | 'blocked';
  score: number;
  confidence: number;
  /**
   * The viewer's own thumbs, as a tier (`cs3/community/viewerStanding.ts`).
   * Between pins and the neutral middle (`liked`), or between the middle and
   * blocks (`penalised`), in both modes. A pin or block outranks it.
   */
  tier?: 'liked' | 'penalised' | null;
  /** Net faded thumbs-down; orders providers within one tier. */
  tierPoints?: number;
}

/** Pins, liked, neutral, penalised, blocks. */
function orderRank(input: Pick<ProviderOrderInput, 'preference' | 'tier'>): number {
  if (input.preference === 'preferred') return 0;
  if (input.preference === 'blocked') return 4;
  if (input.tier === 'liked') return 1;
  if (input.tier === 'penalised') return 3;
  return 2;
}

/** Give providers with no observations one in ten neutral slots. Never move a
 * viewer's pins or blocks. Once a provider answers, the next one gets a turn. */
export function exploreProviders(ranked: string[], state: (name: string) => 'fixed' | 'new' | 'known'): string[] {
  if (ranked.length <= 10) return ranked;
  const result = [...ranked];
  const neutral: number[] = [];
  const fresh: string[] = [];
  const known: string[] = [];
  ranked.forEach((name, i) => {
    const kind = state(name);
    if (kind === 'fixed') return;
    neutral.push(i);
    (kind === 'new' ? fresh : known).push(name);
  });
  let nextNew = 0;
  let nextKnown = 0;
  for (const [i, index] of neutral.entries()) {
    result[index] = nextKnown === known.length || (i % 10 === 9 && nextNew < fresh.length)
      ? fresh[nextNew++] : known[nextKnown++];
  }
  return result;
}

/**
 * Pure ordering decision for provider lists.
 *
 * When `applyScores` is false (the default), caller order is preserved for
 * neutral providers while explicit user pin (`preferred`) and block (`blocked`)
 * preferences, and the viewer's thumbs tiers, still take effect. When `applyScores` is true, neutral providers
 * are sorted by score descending, then confidence, then name.
 */
export function orderProviders(
  providers: string[],
  applyScores: boolean,
  describe: (provider: string) => ProviderOrderInput,
): string[] {
  const info = new Map(providers.map((p) => [p, describe(p)]));
  const tierPoints = (input: ProviderOrderInput) =>
    input.tier === 'liked' || input.tier === 'penalised' ? input.tierPoints ?? 0 : 0;

  if (!applyScores) {
    const indexOf = new Map(providers.map((p, i) => [p, i]));
    return [...providers].sort((a, b) => {
      const sa = info.get(a)!;
      const sb = info.get(b)!;
      const pa = orderRank(sa);
      const pb = orderRank(sb);
      if (pa !== pb) return pa - pb;
      // Within a tier, the lighter verdict first: most liked, least penalised.
      if (tierPoints(sa) !== tierPoints(sb)) return tierPoints(sa) - tierPoints(sb);
      return (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0);
    });
  }

  return [...providers].sort((a, b) => {
    const sa = info.get(a)!;
    const sb = info.get(b)!;
    const pa = orderRank(sa);
    const pb = orderRank(sb);
    if (pa !== pb) return pa - pb;
    if (tierPoints(sa) !== tierPoints(sb)) return tierPoints(sa) - tierPoints(sb);
    if (sb.score !== sa.score) return sb.score - sa.score;
    if (sb.confidence !== sa.confidence) return sb.confidence - sa.confidence;
    return a.localeCompare(b);
  });
}

/** Fisher–Yates: every order equally likely. */
function shuffled(names: string[], random: () => number): string[] {
  const result = [...names];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/** How many of every so many providers are asked for which reason. */
export type ProviderMix = Record<'reliable' | 'random' | 'fits' | 'recent' | 'fresh', number>;
export const DEFAULT_MIX: ProviderMix = { reliable: 4, random: 4, fits: 3, recent: 2, fresh: 2 };

/** What a mix needs to know of one provider. */
export interface MixFacts {
  /** Observations of any kind. */
  samples: number;
  /** 0–100, as measured here. Read only for a provider with enough observations. */
  score: () => number;
  /** When it last gave links or played. */
  lastUsefulAt?: number;
  /** Declares one of the viewer's languages, or the kind of title looked for. */
  fits: boolean;
}

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * An order in which every stretch has the same shares of reliable, random,
 * fitting, recently useful and little-tried providers (the default order).
 *
 * Each kind is shuffled, so the reliable places do not go to the same few every
 * time. A provider is dealt once, for the first of its kinds that comes up; the
 * places of a kind that has run out go to the random one, which holds everybody.
 */
export function mixProviders(
  providers: string[],
  facts: (provider: string) => MixFacts,
  mix: ProviderMix = DEFAULT_MIX,
  random: () => number = Math.random,
  now = Date.now(),
): string[] {
  const everybody = shuffled(providers, random);
  const decks: Record<keyof ProviderMix, string[]> = { reliable: [], random: everybody, fits: [], recent: [], fresh: [] };
  for (const name of everybody) {
    const { samples, score, lastUsefulAt, fits } = facts(name);
    if (samples >= 8 && score() >= 60) decks.reliable.push(name);
    if (fits) decks.fits.push(name);
    if (lastUsefulAt !== undefined && now - lastUsefulAt < WEEK_MS) decks.recent.push(name);
    if (samples < 5) decks.fresh.push(name);
  }

  const kinds = Object.keys(decks) as Array<keyof ProviderMix>;
  const total = kinds.reduce((sum, kind) => sum + mix[kind], 0);
  if (total <= 0) return everybody;
  const next = { reliable: 0, random: 0, fits: 0, recent: 0, fresh: 0 };
  const places = { ...next };
  const dealt = new Set<string>();
  const deal = (kind: keyof ProviderMix): string | undefined => {
    while (next[kind] < decks[kind].length) {
      const name = decks[kind][next[kind]++];
      if (!dealt.has(name)) return name;
    }
    return undefined;
  };
  while (dealt.size < everybody.length) {
    // The kind furthest behind its share.
    const behind = (kind: keyof ProviderMix) => (mix[kind] * (dealt.size + 1)) / total - places[kind];
    const kind = kinds.reduce((most, one) => (behind(one) > behind(most) ? one : most));
    places[kind]++;
    dealt.add((deal(kind) ?? deal('random'))!);
  }
  return [...dealt];
}

/**
 * A new order for every search (Settings → Provider order: Balanced, Shuffle).
 *
 * Pinned providers still lead and blocked ones still trail, each group in the
 * order it came; only the neutral middle is dealt afresh (`deal`). Providers the
 * viewer's thumbs liked or penalised (`standing`) are not dealt either: they
 * sit just after the pins and just before the blocks. The same set always
 * comes back, so `applySearchOrder` accepts it. `random` is injectable for
 * tests and must return a number in [0, 1).
 */
export function shuffleProviders(
  providers: string[],
  preference: (provider: string) => 'preferred' | 'blocked' | undefined,
  random: () => number = Math.random,
  standing?: (provider: string) => TierInput | undefined,
  deal: (neutral: string[], random: () => number) => string[] = shuffled,
): string[] {
  const pinned: string[] = [];
  const neutral: string[] = [];
  const rated: string[] = [];
  const blocked: string[] = [];
  for (const name of providers) {
    const pref = preference(name);
    if (pref === 'preferred') pinned.push(name);
    else if (pref === 'blocked') blocked.push(name);
    else if (standing?.(name)?.tier) rated.push(name);
    else neutral.push(name);
  }
  // The viewer's thumbs are not dealt: liked lead the deck, penalised trail it.
  const tiered = orderByViewerTier([...rated, ...deal(neutral, random)], (name) => standing?.(name));
  return [...pinned, ...tiered, ...blocked];
}
