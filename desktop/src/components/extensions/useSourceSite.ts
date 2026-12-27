import { useEffect, useState } from 'react';
import type { SiteState } from '../../../electron/cs3/siteWindow';

type Answer = { ok: boolean; error?: string; state?: SiteState | null };

/** A source's own site: what is kept of the viewer's visit, and opening it. `site` is null for a source that names none. */
export function useSourceSite(provider: string) {
  const [site, setSite] = useState<SiteState | null>(null);
  const [error, setError] = useState<string>();
  const [visiting, setVisiting] = useState(false);

  useEffect(() => {
    let current = true;
    setSite(null);
    setError(undefined);
    void window.cloudstream?.getSiteState?.(provider).then((answer) => current && setSite(answer.state ?? null));
    return () => {
      current = false;
    };
  }, [provider]);

  const take = (answer: Answer | undefined): SiteState | null => {
    setError(answer?.error);
    if (answer?.state) setSite(answer.state);
    return answer?.state ?? null;
  };

  return {
    site,
    error,
    visiting,
    /** Answers when the viewer has closed the window. */
    visit: async () => {
      setVisiting(true);
      const state = take(await window.cloudstream?.openSite?.(provider));
      setVisiting(false);
      return state;
    },
    forget: async () => take(await window.cloudstream?.forgetSite?.(provider)),
  };
}
