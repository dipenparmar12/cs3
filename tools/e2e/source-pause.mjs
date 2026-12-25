#!/usr/bin/env node
/**
 * What one Play costs: providers asked, links found, time to the first link
 * and time until the search is over.
 *
 *   cd desktop
 *   node --experimental-strip-types ../tools/e2e/source-pause.mjs            # 400 providers
 *   node --experimental-strip-types ../tools/e2e/source-pause.mjs --providers 100 --never
 *
 * The app's own search (ContentService, PluginManager, the ranked mix) over
 * simulated providers: no network, no JVM. Every provider answers after a delay
 * drawn from a fixed seed, so two versions of the app see the same providers.
 * Delays run 20 times faster than life and are printed in real seconds.
 */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const flag = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args[i + 1]; };
const PROVIDERS = Number(flag('--providers', 400));
const TITLES = Number(flag('--titles', 5));
const SPEED = 20;

const electron = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'desktop', 'electron');
const load = (file) => import(pathToFileURL(path.join(electron, file)).href);
const { FakeRuntime, freshUserData } = await load('testing/mainProcess.mts');
const { ContentService } = await load('contentService.ts');
const { DatastoreManager } = await load('datastore.ts');
const { PluginManager, buildExtensionUrl } = await load('pluginManager.ts');
const { SidecarSupervisor } = await load('cs3/sidecarSupervisor.ts');

const names = Array.from({ length: PROVIDERS }, (_, i) => `Site ${i + 1}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
/** 0 to 1, the same every run for the same words. */
const chance = (...words) => {
  let h = 2166136261;
  for (const c of words.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
/** Search p50 1.2 s and links p50 2.5 s with a long tail; 1 in 20 takes 15 s. */
const delay = (name, what, median) =>
  (chance(name, what, 'dead') < 0.05 ? 15 : median * Math.exp((chance(name, what) - 0.5) * 2.4)) * 1000 / SPEED;

async function prepare(title) {
  const archive = path.join(freshUserData(), 'extension.cs3');
  writeFileSync(archive, '');
  const datastore = new DatastoreManager();
  datastore.setObject('installed_plugins_list', [
    { internalName: 'extension', filePath: archive, version: 1, isEnabled: true, isOnline: true, meta: { name: 'Extension', internalName: 'extension' } },
  ]);
  if (args.includes('--never')) datastore.setString('cs3_pause_after_links', '0', true);
  const supervisor = new SidecarSupervisor();
  const runtime = new FakeRuntime(supervisor, ({ id, method, params }) => {
    if (method === 'load') return { providers: names.map((name) => ({ name, supportedTypes: ['Movie'] })) };
    const later = (name, median, result) => { setTimeout(() => runtime.say({ id, ok: true, result }), delay(name, `${title}${method}`, median)); };
    if (method === 'providerSearch') {
      const [name] = params.providers;
      // 3 in 10 have the title.
      const results = chance(name, title, 'has') < 0.3 ? [{ name: title, year: 2024, type: 'Movie', url: `https://${name.replace(' ', '')}.example/film` }] : [];
      later(name, 1.2, { byProvider: { [name]: JSON.stringify({ ok: true, results }) } });
    } else if (method === 'providerLoadLinks') {
      const name = params.provider;
      // The provider it was opened from has nothing, which is when everybody is asked.
      const count = name === names[0] ? 0 : 1 + Math.floor(chance(name, title, 'n') * 4);
      const links = Array.from({ length: count }, (_, i) => ({
        source: name, name: `${title} ${[2160, 1080, 1080, 720, 480][i % 5]}p`, url: `https://cdn.example/${name}/${title}/${i}.mkv`, quality: [2160, 1080, 1080, 720, 480][i % 5], type: 'VIDEO',
      }));
      later(name, 2.5, { json: JSON.stringify({ ok: true, links }) });
    } else return { json: JSON.stringify({ ok: true, found: false }) };
    return undefined;
  });
  const plugins = new PluginManager(datastore, supervisor);
  const content = new ContentService(datastore, plugins, {});
  content.getRegistry().saveConfigs(content.getRegistry().getConfigs().map((config) => ({ ...config, enabled: false })));
  await plugins.ensureProviderActive(names[0]);
  await sleep(50);
  await plugins.listEnabledProviders(names[0]);
  return () => play(title, { content, runtime, supervisor });
}

async function play(title, { content, runtime, supervisor }) {
  const started = performance.now();
  const seconds = () => ((performance.now() - started) * SPEED) / 1000;
  let first;
  const answer = await content.getSources(
    { mediaUrl: buildExtensionUrl(names[0], `https://site.example/${title}`), titleOverride: title },
    (progress) => { if (progress.results.length) first ??= seconds(); },
    { urgent: true },
  );
  const over = seconds();
  supervisor.stop();
  return {
    providersAsked: new Set(runtime.asked.filter((call) => call.method === 'providerSearch').map((call) => call.params.providers[0])).size,
    requests: runtime.asked.filter((call) => /^provider(Search|LoadLinks)$/.test(call.method)).length,
    links: answer.sources.length, firstLink: first, over, stoppedBy: answer.walk?.stoppedBy,
  };
}

const plays = [];
for (let i = 1; i <= TITLES; i++) plays.push(await prepare(`Film ${i}`));
const rows = await Promise.all(plays.map((start) => start()));
const middle = (key) => rows.map((row) => row[key]).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
console.table(rows.map((row) => ({ ...row, firstLink: +row.firstLink.toFixed(1), over: +row.over.toFixed(0) })));
console.log(`median of ${rows.length}, ${PROVIDERS} providers: ${middle('providersAsked')} asked, ${middle('requests')} requests, ` +
  `${middle('links')} links, first link after ${middle('firstLink').toFixed(1)} s, over after ${middle('over').toFixed(0)} s`);
process.exit(0);
