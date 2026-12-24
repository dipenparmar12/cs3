import { DEFAULT_PROVIDER_LIMIT, type ProviderMix, type ProviderOrder } from '../../types/api.ts';

/** Sent when the scores panel changes what is kept. */
export const SCORE_SETTINGS_CHANGED = 'cs3:score-settings-changed';

/** How a search goes about it, as the one choice a viewer makes. */
export type SearchStrategy = 'balanced' | 'reliable' | 'shuffle' | 'everything' | 'configured';

/** The three settings that choice stands for. */
export interface StrategySettings {
  order: ProviderOrder;
  /** How many sources a search asks. */
  limit: number | 'all';
  /** The scores decide who comes first. */
  scored: boolean;
}

export function strategyOf({ order, limit, scored }: StrategySettings): SearchStrategy {
  if (limit === 'all') return 'everything';
  return scored ? 'reliable' : order;
}

export function settingsFor(strategy: SearchStrategy, current: StrategySettings): StrategySettings {
  return {
    order: strategy === 'shuffle' || strategy === 'configured' ? strategy : 'balanced',
    limit: strategy === 'everything' ? 'all' : current.limit === 'all' ? DEFAULT_PROVIDER_LIMIT : current.limit,
    scored: strategy === 'reliable',
  };
}

/** Each kind's share in whole percent. */
export function mixShares(mix: ProviderMix): ProviderMix {
  const total = Object.values(mix).reduce((sum, places) => sum + places, 0);
  return Object.fromEntries(Object.entries(mix).map(([kind, places]) => [kind, Math.round((places / total) * 100)])) as ProviderMix;
}

/** The choices of a number menu, with the saved number among them. */
export function numberChoices(usual: number[], saved: number): number[] {
  return [...new Set([...usual, saved])].sort((a, b) => a - b);
}
