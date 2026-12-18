/**
 * Asking providers again when the links they gave have gone stale.
 *
 * Pure so the policy can be tested without a runtime: order (what played last
 * goes first), bounded concurrency, and answering as soon as one provider has
 * produced a link rather than when all of them have.
 */

/** The provider that last played first; everything else keeps its order. */
export function orderStaleProviders(names: string[], lastPlayed?: string, selected?: string): string[] {
  if (!lastPlayed && !selected) return names;
  // The provider the viewer opened the title from goes before the one that
  // played last: a past success elsewhere does not override their choice.
  const rank = (name: string) => (name === selected ? 2 : name === lastPlayed ? 1 : 0);
  return [...names].sort((a, b) => rank(b) - rank(a));
}

/**
 * Runs `ask` for each provider, at most `concurrency` at once. Resolves true the
 * moment one returns true; the others are left to finish (they write the cache
 * when they land). Resolves false once every provider has answered false or
 * thrown. A thrown error is reported, never propagated: one dead provider must
 * not end the others' turn.
 */
export function refreshUntilFirst(
  providers: string[],
  ask: (provider: string) => Promise<boolean>,
  concurrency: number,
  onError?: (provider: string, error: unknown) => void
): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (providers.length === 0) return resolve(false);
    let next = 0;
    let running = 0;
    let done = false;
    const finish = (value: boolean) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const launch = () => {
      if (done) return;
      if (next >= providers.length) {
        if (running === 0) finish(false);
        return;
      }
      const provider = providers[next++];
      running++;
      ask(provider)
        .then((ok) => {
          if (ok) finish(true);
        })
        .catch((error) => onError?.(provider, error))
        .finally(() => {
          running--;
          launch();
        });
    };
    for (let i = 0; i < Math.min(concurrency, providers.length); i++) launch();
  });
}
