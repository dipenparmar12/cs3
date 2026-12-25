/**
 * The viewer's thumbs on the extensions screen (dpn, Dec 19).
 *
 * Thumbs are cast in the player, per provider; here they are seen and taken
 * back. A row shows a badge only when its thumbs actually move it in searches
 * (raised or lowered), so a table of a few hundred extensions stays quiet.
 * The details panel says what the thumbs are and offers "Clear".
 */
import React, { useState } from 'react';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import type { ViewerStanding } from '../../types/community';
import { Button, type DataColumn } from '../ui';
import { Badge } from './primitives';
import { clearViewerStanding, describeStanding, useViewerStandings } from '../feedback/viewerStandings';
import { rowTier } from '../feedback/standingText.ts';

type Standings = ReadonlyMap<string, ViewerStanding>;

/** One line per rated provider, for a badge's tooltip. */
function tooltip(providers: readonly string[], standings: Standings): string {
  return providers
    .map((name) => {
      const text = describeStanding(standings.get(name));
      return text ? `${name}: ${text}` : null;
    })
    .filter(Boolean)
    .join('\n');
}

export const ViewerRatingBadge: React.FC<{ providers: readonly string[]; standings: Standings }> = ({
  providers,
  standings,
}) => {
  const tier = rowTier(providers, standings);
  if (!tier) return null;
  return (
    <span className="ext-rating">
      <Badge tone={tier === 'Lowered' ? 'warning' : 'accent'} title={tooltip(providers, standings)}>
        {tier === 'Lowered' ? <ThumbsDown size={11} aria-hidden /> : <ThumbsUp size={11} aria-hidden />}
        {tier}
      </Badge>
    </span>
  );
};

/**
 * A "Your rating" column: sortable and filterable (Lowered, Raised), hidden
 * by default because the badge in the name cell already shows it.
 */
export function viewerRatingColumn<T>(
  providersOf: (row: T) => readonly string[],
  standings: Standings
): DataColumn<T> {
  return {
    id: 'viewer-rating',
    label: 'Your rating',
    filter: 'select',
    defaultVisible: false,
    value: (row) => rowTier(providersOf(row), standings),
    render: (row) => <ViewerRatingBadge providers={providersOf(row)} standings={standings} />,
  };
}

/**
 * The details panel's account of one provider's thumbs, with "Clear".
 * Draws nothing for a provider the viewer has not rated.
 */
export const ViewerRatingSection: React.FC<{ provider: string }> = ({ provider }) => {
  const standings = useViewerStandings();
  const standing = standings.get(provider);
  const [busy, setBusy] = useState(false);
  const text = describeStanding(standing);
  if (!standing || !text) return null;
  return (
    <section className="ext-inspector__section">
      <h4 className="ext-inspector__section-title">Your ratings</h4>
      <p className="ext-inspector__rating">
        {standing.tier ? (
          <Badge tone={standing.tier === 'penalised' ? 'warning' : 'accent'}>
            {standing.tier === 'penalised' ? 'Lowered in searches' : 'Raised in searches'}
          </Badge>
        ) : null}
        <span>{text}</span>
      </p>
      <Button
        size="compact"
        variant="ambient"
        loading={busy}
        onClick={async () => {
          setBusy(true);
          await clearViewerStanding(provider);
          setBusy(false);
        }}
        title={`Forget your thumbs on ${provider}; it is ordered like any other provider again`}
      >
        Clear ratings
      </Button>
    </section>
  );
};
