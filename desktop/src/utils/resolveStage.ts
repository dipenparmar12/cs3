/**
 * What the wait is called.
 *
 * The stages this app goes through are real and each one is a different thing
 * to be waiting on — a scope being resolved, fifteen scrapers answering, a
 * swarm producing leading bytes. Naming them is the right thing to do for
 * whoever is debugging a source and the wrong thing to put in front of someone
 * who pressed play: "Connecting to the swarm" asks them to know what a swarm
 * is in order to understand that the film is starting.
 *
 * So each stage has both spellings, and neither is a lie — the standard one is
 * the same fact at a coarser grain.
 *
 * Two stages of the recovery spec (section 9) are named here too: the saved
 * sources are read before any provider is asked (`asked` is 0 until then), and
 * a resume starts the release that played last time before anything else. When
 * one provider is asked, `asking` names it: "Asking <provider>".
 */
export function stageLabel(
  phase: 'searching' | 'starting',
  sourceCount: number,
  isDeveloper: boolean,
  options: { tried?: number; restoring?: boolean; asked?: number; asking?: string } = {}
): string {
  const { tried = 0, restoring = false, asked, asking } = options;
  if (phase === 'starting') {
    if (restoring && tried === 0) {
      return isDeveloper ? 'Restoring previously played source…' : 'Starting where you left off…';
    }
    if (isDeveloper) return 'Connecting to the swarm…';
    // The link being tried, as the Android player counts them. Once one has
    // failed this is what says the app is moving on rather than stuck.
    return tried > 0 && sourceCount > 0
      ? `Trying link ${Math.min(tried + 1, sourceCount)} of ${sourceCount}…`
      : 'Starting…';
  }
  if (sourceCount > 0) {
    return isDeveloper
      ? `${sourceCount} source${sourceCount === 1 ? '' : 's'} found`
      : `${sourceCount} link${sourceCount === 1 ? '' : 's'} found`;
  }
  if (asking) return `${asking}…`;
  if (asked === 0) return isDeveloper ? 'Checking cached sources…' : 'Checking saved links…';
  return isDeveloper ? 'Searching for sources…' : 'Finding links…';
}

/** Why the search ended with nothing playing. One wording for the full player and the small one. */
export function searchEndedLabel({ searchCancelled, canWiden }: { searchCancelled?: boolean; canWiden?: boolean }): string {
  if (searchCancelled) return 'Search stopped';
  return canWiden ? 'No working link yet' : 'This title would not play right now.';
}

/** One link was tried and does not play. */
export function linkFailedLabel(dead: boolean | undefined, isDeveloper: boolean): string {
  const what = isDeveloper ? 'source' : 'link';
  return dead ? `That ${what} is gone` : `This ${what} would not play`;
}

export const RETRYING_LABEL = 'Trying another way to play this…';
export const NEXT_LINK_LABEL = 'That link did not work — trying another one…';
