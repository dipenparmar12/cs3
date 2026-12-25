/** What could not be installed or updated, as the main process keeps it (`electron/cs3/extensionFailures.ts`). */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExtensionFailure } from '../../../electron/cs3/extensionFailures';

export function useExtensionFailures(): ReadonlyMap<string, ExtensionFailure> {
  const [failures, setFailures] = useState<ExtensionFailure[]>([]);
  const asked = useRef(0);
  const read = useCallback(() => {
    const request = ++asked.current;
    void window.cloudstream?.getExtensionFailures?.()
      .then((found) => request === asked.current && setFailures(Array.isArray(found) ? found : []))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    read();
    return window.cloudstream?.onExtensionFailuresChanged?.(read);
  }, [read]);
  return useMemo(() => new Map(failures.map((failure) => [failure.internalName, failure])), [failures]);
}
