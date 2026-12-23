import { useSyncExternalStore } from 'react';
import { getLiveSearch, subscribeLiveSearch, type LiveSearch } from './liveSearch';

export function useLiveSearch(): LiveSearch {
  return useSyncExternalStore(subscribeLiveSearch, getLiveSearch, getLiveSearch);
}
