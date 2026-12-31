/**
 * Why an install or update failed, in words a viewer can use. The message as
 * written stays in the row's tooltip.
 *
 * Not `plainMessage`, which speaks about playing something: a missing extension
 * file was told as "That source is no longer available. Another one should
 * work", which is not true of an update. Pure, tested (`jobFailure.test.mts`).
 */
const CAUSES: Array<[RegExp, string]> = [
  // First: these quote what the extension said, which can hold any of the words below.
  [/does not load.*has been restored/is, 'The new version does not run here. The one you had is back.'],
  [/does not load|NoClassDefFound|LinkageError|T4_BLOCKED/i, 'It downloaded, but it does not run here.'],
  [/SHA-256|hash/i, 'The file is not the one its repository describes, so it was not installed.'],
  [/\b(404|410)\b|no longer lists|not found/i, 'Its repository names a file that is not there. Only its maker can put that right.'],
  [/\b(403|429)\b|rate.?limit/i, 'The site it comes from is refusing downloads just now. Try again later.'],
  [/\bHTTP 5\d\d\b/i, 'The site it comes from is not working just now. Try again later.'],
  [/ENOSPC|no space/i, 'The disk is full.'],
  [/EPERM|EBUSY|EACCES/, 'Its old file is still in use. Restart CloudStream and try again.'],
  [/time(d )?\s?out|ENOTFOUND|EAI_AGAIN|ECONN|ENETUNREACH|EHOSTUNREACH|fetch failed|offline|socket|network/i, 'The download did not finish. Check the connection and try again.'],
];

export function plainJobFailure(message: string | undefined): string {
  const text = (message ?? '').trim();
  if (!text) return 'It did not work, and gave no reason.';
  return CAUSES.find(([pattern]) => pattern.test(text))?.[1] ?? text;
}
