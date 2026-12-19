/**
 * What the viewer's thumbs mean, in words (dpn, Dec 19). Pure, so the player's
 * toast, the extension table and the details panel say the same thing, and
 * `standingText.test.mts` can check it under Node.
 */
import type { ViewerStanding } from '../../types/community';

type Vote = 'up' | 'down' | null;
type Standings = ReadonlyMap<string, ViewerStanding>;

/** What the vote did, in a sentence the toast can carry. */
export function voteMessage(provider: string, vote: Vote, standing: ViewerStanding): string {
  if (vote === null) {
    return standing.tier === 'penalised'
      ? `Rating removed. ${provider} is still asked after other providers.`
      : standing.tier === 'liked'
        ? `Rating removed. ${provider} is still asked before other providers.`
        : `Rating removed for ${provider}.`;
  }
  if (vote === 'down') {
    return standing.tier === 'penalised'
      ? `${provider} will be asked after other providers in your searches.`
      : `Noted. If ${provider} keeps missing, it will be asked later in your searches.`;
  }
  return standing.tier === 'liked'
    ? `${provider} will be asked before other providers in your searches.`
    : `Thanks. Good sources from ${provider} move it up in your searches.`;
}

/** The strongest verdict among a row's providers: any lowered one wins. */
export function rowTier(providers: readonly string[], standings: Standings): 'Lowered' | 'Raised' | '' {
  let liked = false;
  for (const name of providers) {
    const tier = standings.get(name)?.tier;
    if (tier === 'penalised') return 'Lowered';
    if (tier === 'liked') liked = true;
  }
  return liked ? 'Raised' : '';
}

const MONTH = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });

/**
 * One plain sentence about a standing, for a tooltip or a details panel.
 * `null` for a provider the viewer has not rated.
 */
export function describeStanding(standing: ViewerStanding | undefined): string | null {
  if (!standing || standing.up + standing.down === 0) return null;
  const titles = (n: number) => `${n} title${n === 1 ? '' : 's'}`;
  const votes =
    standing.down && standing.up
      ? `You rated it down on ${titles(standing.down)} and up on ${titles(standing.up)}.`
      : standing.down
        ? `You rated it down on ${titles(standing.down)}.`
        : `You rated it up on ${titles(standing.up)}.`;
  const fades = standing.lapsesAt ? ` This fades by ${MONTH.format(new Date(standing.lapsesAt))} unless you rate it again.` : '';
  if (standing.tier === 'penalised') return `${votes} Searches ask it after other providers.${fades}`;
  if (standing.tier === 'liked') return `${votes} Searches ask it before other providers.${fades}`;
  return `${votes} Not enough to move it in searches yet.`;
}
