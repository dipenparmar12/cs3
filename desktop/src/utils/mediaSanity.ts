import { validateContent } from './contentValidation.ts';

/**
 * Whether a stream is plainly not the title it was offered as.
 *
 * Some providers answer a link request with something that *plays*: a
 * thirty-second "update your app" clip, an advert, a looping placeholder. It
 * passes every check upstream — the URL responds, the bytes decode — and the
 * viewer is left watching a warning card instead of their film.
 *
 * Length is the one fact that gives it away, and it is only trusted when both
 * sides are known: the stream's own duration, and how long the title is
 * expected to be (the catalogue runtime, or what this exact release measured
 * last time it played). A short *film* is fine; a two-minute stream for a
 * two-hour film is not. The thresholds are deliberately loose — a wrong
 * verdict skips a working source, which is worse than letting a bad one play.
 *
 * Applied after the stream has started and reported a duration, and before it
 * when the probe already measured the source (`wrongMediaBeforePlay`); never
 * by asking for a length nothing has measured, so it never delays a working
 * source.
 */
export interface MediaSanityInput {
  /** The stream's duration in seconds, as the player reports it. */
  actualSeconds: number;
  /** How long the title should be, in seconds. */
  expectedSeconds?: number;
  isLive?: boolean;
}

/**
 * The confirmed-mismatch half of `contentValidation.ts`, whose movie row holds
 * this rule's thresholds (judged from 20 min expected; under 6 min and under
 * 15%). Kind is always "movie" here so an episode is judged as it always was.
 */
export function looksLikeWrongMedia(input: MediaSanityInput): boolean {
  if (input.isLive) return false;
  if (
    validateContent({ kind: 'movie', expectedSeconds: input.expectedSeconds, detectedSeconds: input.actualSeconds })
      .identity === 'confirmed-mismatch'
  ) {
    return true;
  }
  // A feature-length film is not a documentary, a making-of or a trailer reel:
  // 22 minutes against a 2 h 30 film played "The Odyssey" from a source named
  // for it. The band between the placeholder ceiling and a different cut is
  // judged only for long films, where nothing legitimate is that short.
  const { actualSeconds: actual, expectedSeconds: expected } = input;
  return (
    expected !== undefined &&
    Number.isFinite(actual) &&
    actual > 0 &&
    expected >= FEATURE_MINUTES * 60 &&
    actual < EXTRA_CEILING_MINUTES * 60 &&
    actual < expected * EXTRA_RATIO
  );
}

const FEATURE_MINUTES = 75;
const EXTRA_CEILING_MINUTES = 40;
const EXTRA_RATIO = 0.3;

/**
 * The length a stream may be judged by — `undefined` when nothing measured it.
 *
 * The element's `duration` is the source's length only when the element plays
 * the source itself. On a conversion it is what ffmpeg has muxed so far (8 s,
 * one second in), and on a live playlist it is the current window. Judging
 * either called every converted Castle TV episode "an 8 s clip" and skipped it
 * — taking the audio track the viewer had just chosen with it, and dropping
 * them onto whichever source came next, in its default language.
 */
export function judgeableDuration(input: {
  /** What the player reports: the element's duration, or mpv's. */
  reportedSeconds: number;
  /** The element is playing ffmpeg's live output, not the source. */
  converted: boolean;
  /** The source's own length, from the inspection. */
  sourceSeconds?: number;
  isLive?: boolean;
}): number | undefined {
  if (input.isLive) return undefined;
  const seconds = input.converted ? input.sourceSeconds : input.reportedSeconds;
  return seconds !== undefined && Number.isFinite(seconds) && seconds > 0 ? seconds : undefined;
}

/** Whether a site swapped the picture for a short notice and left the title's own sound. */
export function pictureReplaced(meta: { durationSeconds?: number; soundSeconds?: number } | null | undefined): boolean {
  return Boolean(meta?.durationSeconds && meta.soundSeconds && meta.durationSeconds < meta.soundSeconds / 2);
}

/**
 * The same verdict before anything is attached, from the length the probe
 * measured while preparing (ffprobe's format duration, or a finished HLS
 * playlist's `#EXTINF` sum). That measurement was already paid for, so a clip
 * is skipped without the viewer watching its first seconds (Content Validation
 * PRD §5.4: never probe again just to learn a length). `null` when either
 * length is missing or the stream is not plainly wrong; the after-start check
 * still runs.
 */
export function wrongMediaBeforePlay(input: {
  sourceSeconds?: number;
  /** The length of the stream's own sound, when that is separate. */
  soundSeconds?: number;
  expectedSeconds?: number;
}): string | null {
  const actual = judgeableDuration({ reportedSeconds: 0, converted: true, sourceSeconds: input.sourceSeconds });
  if (actual === undefined) return null;
  // Needs no expected length, so it holds for an episode and an unknown title too.
  if (pictureReplaced({ durationSeconds: actual, soundSeconds: input.soundSeconds })) {
    return `The site sent a ${minutes(actual)} notice in place of the picture, usually "too many requests, wait a few minutes". Asking again at once does not help; another source may.`;
  }
  if (input.expectedSeconds === undefined) return null;
  return looksLikeWrongMedia({ actualSeconds: actual, expectedSeconds: input.expectedSeconds })
    ? wrongMediaReason(actual, input.expectedSeconds)
    : null;
}

function minutes(seconds: number): string {
  return seconds < 90 ? `${Math.round(seconds)} s` : `${Math.round(seconds / 60)} min`;
}

/** The sentence shown on the source that was skipped. */
export function wrongMediaReason(actualSeconds: number, expectedSeconds: number): string {
  return `This source plays a ${minutes(actualSeconds)} clip, not the ${minutes(expectedSeconds)} title — likely an advert, a trailer or an extra, not the film.`;
}
