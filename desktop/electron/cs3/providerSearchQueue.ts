import type { ProviderSearchOutcome } from '../pluginManager.ts';
import { currentProfileId } from '../profiles/profileContext.ts';
import { SharedDiscovery } from '../sharedDiscovery.ts';
import { isPrivateSession } from './privacyMode.ts';
import { ProviderSlots } from './providerSlots.ts';

/**
 * A title search and the player's search for the same work can overlap. Share
 * only the provider RPC, then let each subscriber process the answer separately.
 * A slow extraction must hold its own worker, never a global search slot.
 */
export class ProviderSearchQueue {
  private readonly slots: ProviderSlots;
  private readonly shared = new SharedDiscovery<ProviderSearchOutcome | null, never>();
  private readonly concurrency: () => number;

  constructor(concurrency: () => number) {
    this.concurrency = concurrency;
    this.slots = new ProviderSlots(concurrency);
  }

  async each(
    query: string,
    names: string[],
    context: {
      adult: boolean;
      revision: (name: string) => string;
      enabled?: (name: string) => boolean;
      /** True while the caller is the search on screen; read at every request. */
      front?: () => boolean;
      /** The open title's own search: it waits for no other. */
      urgent?: boolean;
    },
    search: (name: string, signal: AbortSignal) => Promise<ProviderSearchOutcome | null>,
    onProvider: (answer: ProviderSearchOutcome) => void | Promise<void>,
    signal?: AbortSignal,
  ): Promise<void> {
    const scope = [currentProfileId(), isPrivateSession(), context.adult, query];
    let next = 0;
    const worker = async () => {
      while (!signal?.aborted && next < names.length) {
        const name = names[next++];
        const revision = context.revision(name);
        const key = JSON.stringify([...scope, name, revision]);
        // Switched off meanwhile, its answer is not wanted. Updated meanwhile, it
        // is: it came from the version this search began with, and dropping it
        // left the source waiting for ever (2027-01-01).
        const wanted = () => context.enabled?.(name) !== false;
        const answer = await this.shared.run(
          key, '', () => true,
          (_, sharedSignal) => this.slots.run('search', async () =>
            sharedSignal.aborted || !wanted() ? null : search(name, sharedSignal),
          { front: context.front?.() ?? false, urgent: context.urgent }),
          { signal },
        );
        if (answer && !signal?.aborted && wanted()) await onProvider(answer);
      }
    };
    const lanes = Math.min(this.concurrency(), names.length);
    await Promise.all(Array.from({ length: lanes }, worker));
  }
}
