import React from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '../ui';
import { useSourceSite } from './useSourceSite';

/** Beside a source that failed in a search: its site may be asking for a person, or for a sign-in. */
export const OpenSiteButton: React.FC<{ provider: string; onVisited?: () => void }> = ({ provider, onVisited }) => {
  const { site, error, visiting, visit } = useSourceSite(provider);
  if (!site) return null;
  return (
    <Button
      size="compact"
      variant="ambient"
      icon={ExternalLink}
      loading={visiting}
      title={error ?? `Open ${site.site} to pass its check or sign in. Close the window when you are done, and the source is asked again.`}
      onClick={async () => {
        if ((await visit())?.kept) onVisited?.();
      }}
    >
      {error ? 'Could not open' : 'Open its site'}
    </Button>
  );
};

/**
 * The source's own site in a window of its own: for a check the app could not
 * pass by itself, or to sign in. Draws nothing for a source that names no site.
 */
export const SiteSection: React.FC<{ provider: string }> = ({ provider }) => {
  const { site, error, visiting, visit, forget } = useSourceSite(provider);
  if (!site) return null;
  return (
    <section className="ext-inspector__section">
      <h4 className="ext-inspector__section-title">Its site</h4>
      <p className="ext-inspector__rating">
        {site.kept
          ? `Your visit to ${site.site} is kept, and only ${provider} uses it. If you signed in, it sees the site as you do. Not used in Incognito.`
          : site.elsewhere
            ? `Another source uses your visit to ${site.site}. Open it here to let ${provider} use it too.`
            : `If ${site.site} asks to prove you are human, or to sign in, do it here, then close the window and search again.`}
      </p>
      <div className="ext-inspector__actions">
        <Button
          size="compact"
          icon={ExternalLink}
          loading={visiting}
          onClick={() => void visit()}
        >
          Open {site.site}
        </Button>
        {site.kept && !visiting && (
          <Button size="compact" variant="ambient" onClick={() => void forget()}>
            Forget this visit
          </Button>
        )}
      </div>
      {error && <p className="ext-inspector__blocked" role="alert">{error}</p>}
    </section>
  );
};
