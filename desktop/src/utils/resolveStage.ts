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
 * sources are read before any provider is asked, and a resume starts the
 * release that played last time before anything else.
 */
export function stageLabel(
  phase: 'searching' | 'starting',
  sourceCount: number,
  isDeveloper: boolean,
  options: { tried?: number; restoring?: boolean; searched?: number } = {}
): string {
  const { tried = 0, restoring = false, searched } = options;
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
  // Before the first provider answers, the saved sources are what is being read.
  if (searched === 0) return isDeveloper ? 'Checking cached sources…' : 'Checking saved links…';
  return isDeveloper ? 'Searching for sources…' : 'Finding links…';
}
