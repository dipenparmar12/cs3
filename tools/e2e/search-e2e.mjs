#!/usr/bin/env node
/**
 * Does every installed extension still load, and does every provider still
 * answer a real search?
 *
 * Loads every enabled extension in an app profile into one runtime, started as
 * the app starts it (inside the Windows sandbox when
 * `sidecar/target/cs3-sandbox.exe` exists), then searches each provider, 8 at
 * once, one RPC per provider as `PluginManager.searchEach` does. Each provider
 * ends as:
 *   results      answered with something
 *   empty        answered with nothing for this query (working)
 *   unsupported  has no search (a catalogue-only provider)
 *   failed       with a cause from the app's own `classifyFailure`
 * The run is compared with the previous one for the same query, so a provider
 * that stopped answering, or an extension that stopped loading, is named.
 *
 * This tests the repository's build (`sidecar/target`, `sidecar/runtime`),
 * never the app's provisioned copy, and reads the profile's archives without
 * changing anything in it. It reaches live sites, so it is not a CI gate.
 *
 * Usage, after `mvn -f sidecar/pom.xml package`:
 *   desktop/: bun run e2e:search [-- --query "One Piece"]
 *   root:     node --experimental-strip-types tools/e2e/search-e2e.mjs
 *             [--query Avengers] [--profile <userData dir>] [--only name,name]
 *             [--concurrency 8] [--no-sandbox]
 *
 * Writes tools/e2e/runs/search-<time>.json; translations stay in
 * tools/e2e/runs/cache, so a second run starts in seconds. Exits 1 when the
 * runtime died during the run.
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Sidecar, resolveJava } from './catalogue-e2e.mjs';
import { classifyFailure, FAILURE_KIND_LABELS } from '../../desktop/electron/cs3/failureTaxonomy.ts';
import { jvmHeapMb } from '../../desktop/electron/cs3/jvmHeap.ts';
import { planSandbox } from '../../desktop/electron/cs3/extensionSandbox.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const RUNS = path.join(HERE, 'runs');
const CACHE = path.join(RUNS, 'cache');
const LAUNCHER = path.join(REPO_ROOT, 'sidecar', 'target', 'cs3-sandbox.exe');
// A cold cache translates first: StreamPlay alone took over two minutes.
const LOAD_TIMEOUT_MS = 300_000;
const SEARCH_TIMEOUT_MS = 45_000;

function parseArgs(argv) {
  const args = { query: 'Avengers', profile: null, only: [], concurrency: 8, sandbox: true };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--query') args.query = argv[++i];
    else if (arg === '--profile') args.profile = argv[++i];
    else if (arg === '--only') args.only = argv[++i].split(',').map(fold).filter(Boolean);
    else if (arg === '--concurrency') args.concurrency = Math.max(1, Number(argv[++i]) || 8);
    else if (arg === '--no-sandbox') args.sandbox = false;
  }
  return args;
}

const fold = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function findProfile(explicit) {
  const base = process.env.APPDATA ?? path.join(os.homedir(), '.config');
  const candidates = explicit
    ? [explicit]
    : ['CloudStream 3 Desktop', 'CloudStream 3 Desktop (Dev)'].map((name) => path.join(base, name));
  const found = candidates.find((dir) => fs.existsSync(path.join(dir, 'cs3_datastore.json')));
  if (!found) throw new Error(`No app profile with cs3_datastore.json in: ${candidates.join(', ')}`);
  return found;
}

/** Enabled extensions whose archive is on disk, as the app lists them. */
function enabledExtensions(profile) {
  const store = JSON.parse(fs.readFileSync(path.join(profile, 'cs3_datastore.json'), 'utf8'));
  const list = JSON.parse(store.datastore?._String?.installed_plugins_list ?? '[]');
  return list.filter((p) => p.isEnabled !== false && p.filePath && fs.existsSync(p.filePath));
}

/** The newest earlier report for the same query, if any. */
function previousRun(query) {
  if (!fs.existsSync(RUNS)) return null;
  const files = fs.readdirSync(RUNS).filter((f) => /^search-.*\.json$/.test(f)).sort().reverse();
  for (const file of files) {
    try {
      const report = JSON.parse(fs.readFileSync(path.join(RUNS, file), 'utf8'));
      if (fold(report.query) === fold(query)) return { file, report };
    } catch {
      // A run cut short leaves no valid report; skip it.
    }
  }
  return null;
}

function compare(before, now) {
  const loadedBefore = new Map(before.loads.map((l) => [l.plugin, l.ok]));
  const answeredBefore = new Map(before.searches.map((s) => [s.provider, s.outcome]));
  const answeredNow = new Map(now.searches.map((s) => [s.provider, s.outcome]));
  const stoppedLoading = now.loads.filter((l) => !l.ok && loadedBefore.get(l.plugin) === true).map((l) => l.plugin);
  const nowLoading = now.loads.filter((l) => l.ok && loadedBefore.get(l.plugin) === false).map((l) => l.plugin);
  // A provider whose extension is still installed but no longer registers it counts as stopped.
  const stillInstalled = new Set(now.loads.map((l) => l.plugin));
  const stoppedAnswering = before.searches
    .filter((s) => s.outcome === 'results' && stillInstalled.has(s.plugin))
    .filter((s) => answeredNow.get(s.provider) !== 'results' && answeredNow.get(s.provider) !== 'empty')
    .map((s) => s.provider);
  const nowAnswering = now.searches
    .filter((s) => s.outcome === 'results' && answeredBefore.get(s.provider) !== 'results' && answeredBefore.get(s.provider) !== 'empty')
    .map((s) => s.provider);
  return { stoppedLoading, nowLoading, stoppedAnswering, nowAnswering };
}

const list = (names, max = 12) =>
  names.length <= max ? names.join(', ') : `${names.slice(0, max).join(', ')} and ${names.length - max} more`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const profile = findProfile(args.profile);
  let extensions = enabledExtensions(profile);
  if (args.only.length > 0) extensions = extensions.filter((p) => args.only.some((w) => fold(p.internalName).includes(w)));
  const java = resolveJava();
  const dataDir = path.join(CACHE, 'runtime');

  let wrap = null;
  let sandboxed = false;
  if (args.sandbox && process.platform === 'win32') {
    const plan = (_java, javaArgs) =>
      planSandbox({
        platform: process.platform,
        turnedOff: false,
        packaged: false,
        launcher: LAUNCHER,
        launcherExists: fs.existsSync(LAUNCHER),
        java,
        javaArgs,
        read: [
          path.dirname(path.dirname(java)),
          path.join(REPO_ROOT, 'sidecar', 'target'),
          path.join(REPO_ROOT, 'sidecar', 'runtime'),
          path.join(profile, 'extensions'),
        ],
        write: [dataDir],
      });
    const probe = plan(java, []);
    if (!probe.ok) throw new Error(`${probe.reason} (or pass --no-sandbox)`);
    wrap = (_java, javaArgs) => {
      const result = plan(java, javaArgs);
      return { command: result.command, args: result.args };
    };
    sandboxed = true;
  }

  console.log(
    `Profile ${profile}: ${extensions.length} enabled extensions · ` +
      `${sandboxed ? 'sandboxed' : 'not sandboxed'} · query "${args.query}"`
  );
  const startedAt = new Date();
  const t0 = Date.now();
  const secs = () => Math.round((Date.now() - t0) / 1000);
  const sidecar = new Sidecar(java, dataDir, { heapMb: jvmHeapMb(os.totalmem()), wrap });
  sidecar.start();

  const report = {
    query: args.query,
    startedAt: startedAt.toISOString(),
    profile,
    sandboxed,
    loads: [],
    searches: [],
    runtime: { exitCode: null, crashReports: [] },
  };

  // Loads are serial on purpose: providers self-register into a global (AGENTS.md §5).
  const providers = [];
  for (const ext of extensions) {
    const reply = await sidecar.call('load', { pluginId: ext.internalName, path: ext.filePath }, LOAD_TIMEOUT_MS);
    const names = reply.ok ? (reply.result?.providers ?? []).map((p) => p.name) : [];
    report.loads.push({
      plugin: ext.internalName,
      ok: Boolean(reply.ok),
      providers: names,
      error: reply.ok ? undefined : String(reply.error ?? '').split('\n')[0].slice(0, 240),
    });
    for (const name of names) providers.push({ name, plugin: ext.internalName });
    if (report.loads.length % 50 === 0) console.log(`  loaded ${report.loads.length}/${extensions.length} (${secs()} s)`);
  }
  const loaded = report.loads.filter((l) => l.ok).length;
  console.log(`Loaded ${loaded} of ${extensions.length} extensions: ${providers.length} providers (${secs()} s)`);

  let next = 0;
  const lane = async () => {
    while (next < providers.length) {
      const { name, plugin } = providers[next++];
      const started = Date.now();
      const reply = await sidecar.call('providerSearch', { providers: [name], query: args.query }, SEARCH_TIMEOUT_MS);
      let answer = reply.ok ? reply.result?.byProvider?.[name] : undefined;
      if (typeof answer === 'string') {
        try {
          answer = JSON.parse(answer);
        } catch {
          answer = { ok: false, error: 'unparsable reply' };
        }
      }
      const error = reply.ok ? (answer?.ok ? undefined : String(answer?.error ?? 'no answer')) : String(reply.error);
      const count = Array.isArray(answer?.results) ? answer.results.length : 0;
      const cause = error ? classifyFailure(error) : undefined;
      const outcome = !error ? (count > 0 ? 'results' : 'empty') : cause === 'unsupported-operation' ? 'unsupported' : 'failed';
      report.searches.push({ provider: name, plugin, ms: Date.now() - started, outcome, results: count, cause, error: error?.slice(0, 240) });
    }
  };
  await Promise.all(Array.from({ length: args.concurrency }, lane));

  report.runtime.exitCode = sidecar.exitCode;
  const tmp = path.join(dataDir, 'tmp');
  report.runtime.crashReports = fs
    .readdirSync(tmp)
    .filter((f) => f.startsWith('hs_err') && fs.statSync(path.join(tmp, f)).mtimeMs >= startedAt.getTime());
  await sidecar.stop();

  const by = (outcome) => report.searches.filter((s) => s.outcome === outcome);
  console.log(
    `Searched ${providers.length} providers (${secs()} s): ${by('results').length} with results · ` +
      `${by('empty').length} empty · ${by('unsupported').length} without search · ${by('failed').length} failed`
  );
  const notLoaded = report.loads.filter((l) => !l.ok);
  if (notLoaded.length > 0) {
    console.log(`\nNot loaded (${notLoaded.length}):`);
    for (const l of notLoaded) console.log(`  ${l.plugin.padEnd(28)} ${l.error}`);
  }
  const silent = report.loads.filter((l) => l.ok && l.providers.length === 0).map((l) => l.plugin);
  if (silent.length > 0) console.log(`\nLoaded, registered no provider (${silent.length}): ${list(silent)}`);
  const causes = new Map();
  for (const s of by('failed')) causes.set(s.cause, [...(causes.get(s.cause) ?? []), s.provider]);
  if (causes.size > 0) {
    console.log('\nFailed searches by cause:');
    for (const [cause, names] of [...causes].sort((a, b) => b[1].length - a[1].length)) {
      console.log(`  ${String(names.length).padStart(4)}  ${FAILURE_KIND_LABELS[cause]?.label ?? cause}: ${list(names, 8)}`);
    }
  }

  const crashed = report.runtime.exitCode !== null || report.runtime.crashReports.length > 0;
  console.log(
    crashed
      ? `\nRUNTIME DIED: exit code ${report.runtime.exitCode}; crash reports ${report.runtime.crashReports.join(', ') || 'none'} in ${tmp}`
      : '\nRuntime stayed up; no crash report.'
  );

  const previous = previousRun(args.query);
  if (previous) {
    const diff = compare(previous.report, report);
    console.log(`\nSince ${previous.file}:`);
    console.log(`  stopped loading (${diff.stoppedLoading.length}): ${list(diff.stoppedLoading) || '-'}`);
    console.log(`  stopped answering (${diff.stoppedAnswering.length}): ${list(diff.stoppedAnswering) || '-'}`);
    console.log(`  now loading (${diff.nowLoading.length}): ${list(diff.nowLoading) || '-'}`);
    console.log(`  now answering (${diff.nowAnswering.length}): ${list(diff.nowAnswering) || '-'}`);
  }

  fs.mkdirSync(RUNS, { recursive: true });
  const out = path.join(RUNS, `search-${startedAt.toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(out, JSON.stringify(report, null, 1));
  console.log(`\nReport: ${out}`);
  process.exitCode = crashed ? 1 : 0;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
});
