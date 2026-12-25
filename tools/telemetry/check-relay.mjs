#!/usr/bin/env node
/**
 * Is the analytics relay up, set up, and as new as this code?
 *
 *   node tools/telemetry/check-relay.mjs https://script.google.com/macros/s/<id>/exec
 *
 * Reads the address from CS3_ANALYTICS_URL when none is given. Sends no usage
 * event: it asks the relay what it is, then posts one empty batch, which the
 * relay must refuse. Exits 1 with the reason and what to do.
 *
 * `--warn` is for `release.yml`: the same answer as a warning and a note on the
 * run's page, and exit 0. A build never waits for the relay. `continue-on-error`
 * alone was not enough: the job still showed as failed, and beta run 13 was
 * read as stopped by it (2026-12-23; the cause was a missing macOS runner).
 *
 * It cannot see Google Analytics itself. For that, open Reports > Realtime.
 */
import { appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { relayVersion } from '../../desktop/src/types/telemetry.ts';

const redeploy = 'Generate it again (node tools/telemetry/apps-script.mjs > Code.gs), paste it into the Apps Script project, then Deploy > Manage deployments > Edit > New version.';

/** Null when the relay is fine, otherwise one sentence with the way out. */
export async function relayProblem(address, request = fetch, expected = relayVersion) {
  if (!address) return 'No relay address (CS3_ANALYTICS_URL). A build made now sends no usage analytics at all.';
  let url;
  try { url = new URL(address); } catch { return 'CS3_ANALYTICS_URL is not a web address.'; }
  if (url.protocol !== 'https:' || url.search || url.hash) return 'CS3_ANALYTICS_URL must be a plain https address ending in /exec. The build ignores any other.';
  const text = async (init) => {
    const response = await request(url, { ...init, signal: AbortSignal.timeout(20_000) });
    return (await response.text()).trim();
  };
  let about;
  try { about = await text({}); } catch (error) { return `The relay did not answer (${error?.cause?.code ?? error?.name ?? 'error'}).`; }
  let relay;
  try { relay = JSON.parse(about); } catch { /* Not ours, or from before it could say. */ }
  if (relay?.relay !== 'cs3-analytics') {
    return /doGet/.test(about)
      ? `The relay is running, but it is the first version and refuses what this build sends. ${redeploy}`
      : 'The address answers with a page that is not the relay. Check that the deployment is a web app with access set to Anyone.';
  }
  if (!relay.configured) return 'The relay is running without GA4_API_SECRET in its Script properties, so nothing reaches Google Analytics.';
  if (relay.version < expected) return `The relay is version ${relay.version} and this build needs ${expected}. ${redeploy}`;
  try {
    // An empty batch is refused before anything is recorded.
    const answer = await text({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"events":[]}' });
    if (answer !== 'invalid') return `The relay answered ${JSON.stringify(answer.slice(0, 40))} to an empty batch; "invalid" was expected.`;
  } catch { return 'The relay says what it is but did not answer a post.'; }
  return null;
}

/** The note for the run's page (GITHUB_STEP_SUMMARY): what is missing, and that the build goes on. */
export function relayNote(problem) {
  return problem
    ? `### Usage analytics: to set up\n\n${problem}\n\nThe build goes on and the app works without it. What to do: \`docs/release/distribution.md\`, section 2, *Google Analytics*.\n`
    : `### Usage analytics: ready\n\nThe relay is up, set up and current (version ${relayVersion}).\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const warn = args.includes('--warn');
  const problem = await relayProblem(args.find((arg) => !arg.startsWith('--')) ?? process.env.CS3_ANALYTICS_URL);
  // `::warning::` shows on the run's own page in GitHub Actions.
  if (problem) console.log(`${process.env.GITHUB_ACTIONS ? '::warning title=Usage analytics::' : ''}${problem}`);
  else console.log(`The relay is up, set up and current (version ${relayVersion}).`);
  if (warn && process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, relayNote(problem));
  process.exitCode = problem && !warn ? 1 : 0;
}
