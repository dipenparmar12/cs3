import { useCallback, useEffect, useState } from 'react';

const KEY = 'live_beta';
const CHANGED = 'cs3:live-beta';

/** After something else wrote it, like a restore: every reader looks again. */
export const rereadLiveBeta = () => void window.dispatchEvent(new Event(CHANGED));

/**
 * On unless it was turned off; null, not read yet. `off` is also what "No
 * thanks" to the old notice left, and it stands. Main reads the same key
 * (`nativeProviderRegistry.ts`).
 */
export function useLiveBeta(): [boolean | null, (on: boolean) => Promise<void>] {
  const [state, setState] = useState<boolean | null>(null);
  useEffect(() => {
    const read = () => void window.cloudstream?.getSetting?.(KEY, '').then((saved) => setState(saved !== 'off'));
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
