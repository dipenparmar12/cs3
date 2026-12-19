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
 * preferences still take effect. When `applyScores` is true, neutral providers
 * are sorted by score descending, then confidence, then name.
 */
export function orderProviders(
  providers: string[],
  applyScores: boolean,
  describe: (provider: string) => ProviderOrderInput,
): string[] {
  const prefRank = (pref?: 'preferred' | 'blocked') =>
    pref === 'preferred' ? 0 : pref === 'blocked' ? 2 : 1;

  if (!applyScores) {
    const indexOf = new Map(providers.map((p, i) => [p, i]));
    return [...providers].sort((a, b) => {
      const pa = prefRank(describe(a).preference);
      const pb = prefRank(describe(b).preference);
      if (pa !== pb) return pa - pb;
      return (indexOf.get(a) ?? 0) - (indexOf.get(b) ?? 0);
    });
  }

  const info = new Map(providers.map((p) => [p, describe(p)]));
  return [...providers].sort((a, b) => {
    const sa = info.get(a)!;
    const sb = info.get(b)!;
    const pa = prefRank(sa.preference);
    const pb = prefRank(sb.preference);
    if (pa !== pb) return pa - pb;
    if (sb.score !== sa.score) return sb.score - sa.score;
    if (sb.confidence !== sa.confidence) return sb.confidence - sa.confidence;
    return a.localeCompare(b);
  });
}

/**
 * A new random order for every search (Settings → Provider order: Shuffle).
 *
 * Pinned providers still lead and blocked ones still trail, each group in the
 * order it came; only the neutral middle is dealt afresh. The same set always
 * comes back, so `applySearchOrder` accepts it. `random` is injectable for
 * tests and must return a number in [0, 1).
 */
export function shuffleProviders(
  providers: string[],
  preference: (provider: string) => 'preferred' | 'blocked' | undefined,
  random: () => number = Math.random,
): string[] {
  const pinned: string[] = [];
  const neutral: string[] = [];
  const blocked: string[] = [];
  for (const name of providers) {
    const pref = preference(name);
    (pref === 'preferred' ? pinned : pref === 'blocked' ? blocked : neutral).push(name);
  }
  // Fisher–Yates: every order equally likely.
  for (let i = neutral.length - 1; i > 0; i--) {
    const j = Math.min(i, Math.floor(random() * (i + 1)));
    [neutral[i], neutral[j]] = [neutral[j], neutral[i]];
  }
  return [...pinned, ...neutral, ...blocked];
}
