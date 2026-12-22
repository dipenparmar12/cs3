import { useCallback, useEffect, useState } from 'react';

const KEY = 'live_beta';
const CHANGED = 'cs3:live-beta';

/** '' is never asked; null, not read yet. Main reads the same key (`nativeProviderRegistry.ts`). */
export type LiveBeta = 'on' | 'off' | '' | null;

export function useLiveBeta(): [LiveBeta, (on: boolean) => Promise<void>] {
  const [state, setState] = useState<LiveBeta>(null);
  useEffect(() => {
    const read = () => void window.cloudstream?.getSetting?.(KEY, '').then((saved) => setState(saved as LiveBeta));
    read();
    window.addEventListener(CHANGED, read);
    return () => window.removeEventListener(CHANGED, read);
  }, []);
  const set = useCallback(async (on: boolean) => {
    await window.cloudstream?.setSetting?.(KEY, on ? 'on' : 'off');
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return [state, set];
}
