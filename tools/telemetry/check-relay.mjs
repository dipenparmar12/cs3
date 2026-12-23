#!/usr/bin/env node
/**
 * Is the analytics relay up, set up, and as new as this code?
 *
 *   node tools/telemetry/check-relay.mjs https://script.google.com/macros/s/<id>/exec
 *
 * Reads the address from CS3_ANALYTICS_URL when none is given. Sends no usage
 * event: it asks the relay what it is, then posts one empty batch, which the
 * relay must refuse. Exits 1 with the reason and what to do. `release.yml`
 * runs it on every build and turns a failure into a warning.
 *
 * It cannot see Google Analytics itself. For that, open Reports > Realtime.
 */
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

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problem = await relayProblem(process.argv[2] ?? process.env.CS3_ANALYTICS_URL);
  // `::warning::` shows on the run's own page in GitHub Actions.
  if (problem) console.log(`${process.env.GITHUB_ACTIONS ? '::warning title=Usage analytics::' : ''}${problem}`);
  else console.log(`The relay is up, set up and current (version ${relayVersion}).`);
  process.exitCode = problem ? 1 : 0;
}
