/**
 * Whether mpv stopped because the film is over, or because the link was cut.
 *
 * mpv reports both as the end of the file. Taken at its word, an episode whose
 * link died after ten minutes rolled on to the next one. Lengths are estimates
 * for some formats, so the last tenth counts as the end; a position or length
 * that is not known is no reason to doubt it.
 */
export function reachedTheEnd(positionSeconds: number, durationSeconds: number): boolean {
  if (!(positionSeconds > 0) || !(durationSeconds > 0)) return true;
  return positionSeconds >= durationSeconds * 0.9;
}
