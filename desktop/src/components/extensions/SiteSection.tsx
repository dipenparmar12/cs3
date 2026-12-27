import React, { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import type { SiteState } from '../../../electron/cs3/siteWindow';
import { Button } from '../ui';

type Answer = { ok: boolean; error?: string; state?: SiteState | null };

/**
 * The source's own site in a window of its own: for a check the app could not
 * pass by itself, or to sign in. Draws nothing for a source that names no site.
 */
export const SiteSection: React.FC<{ provider: string }> = ({ provider }) => {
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

  const take = (answer: Answer | undefined) => {
    setError(answer?.error);
    if (answer?.state) setSite(answer.state);
  };

  if (!site) return null;
  return (
    <section className="ext-inspector__section">
      <h4 className="ext-inspector__section-title">Its site</h4>
      <p className="ext-inspector__rating">
        {site.kept
          ? `Your visit to ${site.site} is kept. It is used when the site checks for a person, or when a source opens it in the background, by any extension that reads the site.`
          : `If ${site.site} asks to prove you are human, or to sign in, do it here, then close the window and search again.`}
      </p>
      <div className="ext-inspector__actions">
        <Button
          size="compact"
          icon={ExternalLink}
          loading={visiting}
          onClick={async () => {
            setVisiting(true);
            take(await window.cloudstream?.openSite?.(provider));
            setVisiting(false);
          }}
        >
          Open {site.site}
        </Button>
        {site.kept && !visiting && (
          <Button size="compact" variant="ambient" onClick={async () => take(await window.cloudstream?.forgetSite?.(provider))}>
            Forget this visit
          </Button>
        )}
      </div>
      {error && <p className="ext-inspector__blocked" role="alert">{error}</p>}
    </section>
  );
};
