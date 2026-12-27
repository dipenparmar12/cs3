/**
 * What playing a source says about it, without being asked (issue #38): it was
 * watched for a while, or left within a minute for another source of the same
 * title. Pure, tested; `useSourceUse.ts` keeps the time.
 */

/** Real playback, pauses left out. */
export const WATCHED_SECONDS = 300;
export const LEFT_SECONDS = 60;

export interface SourceUse {
  provider: string;
  /** The title. */
  work: string;
  streamUrl: string;
  seconds: number;
}

/** True once, at the moment it has been watched long enough. */
export const nowWatched = (before: number, after: number): boolean => before < WATCHED_SECONDS && after >= WATCHED_SECONDS;

/**
 * The next source is another provider's, for the same title, and this one had
 * hardly begun. One that never played is a failure, which is counted elsewhere;
 * another file of the same provider says nothing against the provider.
 */
export const leftEarly = (use: SourceUse, next: Pick<SourceUse, 'provider' | 'work'>): boolean =>
  use.work === next.work && use.provider !== next.provider && use.seconds > 0 && use.seconds < LEFT_SECONDS;
