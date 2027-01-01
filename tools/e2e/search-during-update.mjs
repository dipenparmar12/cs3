#!/usr/bin/env node
/**
 * How long a search takes while extensions update, against the same search with
 * nothing else going on. The real app, the real extension runtime.
 *
 *   cd desktop && node_modules/.bin/vite build
 *   node ../tools/e2e/search-during-update.mjs prepare --profile <a real install's user data>
 *   node ../tools/e2e/search-during-update.mjs run --scenario idle|update|own|startup [--out file.json]
 *
 * `prepare` copies the profile, adds 40 test sources that answer after a fixed
 * delay, and moves `--updates` (140) of the real extensions that are switched
 * on, and the test ones, one version back. Their new files are the real
 * archives with one entry added, so each is translated and loaded as a real
 * update is. Lists, files and search answers come from a server on this
 * computer: no site on the internet decides a number.
 *
 * idle: no update. update: Update all, 184 of them. own: only the sources that are
 * searched, so each is replaced while it is asked. startup: the daily update, 30 s
 * after the app opens.
 *
 * `--at-once` searches from the moment the window opens, `--only-search` leaves
 * out finding links and playing.
 * `--gap` is the pause between searches in ms (an update works at full speed in
 * it), `--cores 0,1` gives the app fewer processors than this computer has.
 *
 * Searches go the way the screen sends them, limited to the 40 test sources.
 * `first` is the first title on hand, `full` the end of the search; `lost` is
 * sources that did not answer. `app` is how long the main process took to
 * answer an empty question asked every 50 ms, and `window` the longest the
 * window could not draw: both are what "the app hangs" feels like.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [command, ...args] = process.argv.slice(2);
const flag = (name, or) => { const i = args.indexOf(name); return i < 0 ? or : args[i + 1]; };
const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const WORK = path.resolve(flag('--work', '/tmp/cs3-search-during-update'));
const PORT = 48231;
const DEBUG = 9444;
const SITES = 40;
/** Four more, whose load() waits 5 s on a site, as some real ones do. They are not searched.
 * The new build of a searched one waits 1.5 s, about what translating and loading a real one takes. */
const WAITERS = 4;
const ALL = SITES + WAITERS;
const HOST = `http://127.0.0.1:${PORT}`;
const TEST_REPO = `${HOST}/repo/test.json`;
const RUN = path.join(WORK, 'run');
const BASE = path.join(WORK, 'base');
const FILES = path.join(WORK, 'files');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const read = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const site = (i) => `Bench ${String(i + 1).padStart(2, '0')}`;

/* As PluginManager places an archive. */
const sanitize = (name) => name.replace(/[\\/:*?"<>|]/g, '').trim();
const hash = (text) => { let h = 0; for (let i = 0; i < text.length; i++) h = (Math.imul(31, h) + text.charCodeAt(i)) | 0; return h; };
const placeOf = (repository, name) =>
  path.join(RUN, 'extensions', `${sanitize(repository)}.${hash(repository)}`, `${sanitize(name)}.${hash(name)}.cs3`);

// --- the test sources -------------------------------------------------------

function buildSite(i, version) {
  const name = site(i);
  const dir = path.join(WORK, 'build', `${i}-${version}`);
  fs.mkdirSync(dir, { recursive: true });
  const source = fs.readFileSync(path.join(repo, 'tools/e2e/fixtures/SlowSite.java'), 'utf8')
    .replaceAll('NAME', name).replaceAll('PORT', String(PORT)).replaceAll('VERSION', String(version)).replaceAll('WAIT', i >= SITES ? '5000' : version === 1 ? '0' : '1500')
    .replace('package bench;', `package bench.s${i};`);
  fs.writeFileSync(path.join(dir, 'SlowSite.java'), source);
  return { dir, jar: path.join(FILES, `Bench${i + 1}-v${version}.cs3`), i };
}

function compileSites(list) {
  const runtime = path.join(repo, 'sidecar/runtime');
  const jars = ['library-jvm-4.8.0.jar', 'kotlin-stdlib-2.3.21.jar'].map((jar) => path.join(runtime, jar)).join(path.delimiter);
  const classes = path.join(WORK, 'classes');
  for (const group of [list.filter((s) => s.dir.endsWith('-1')), list.filter((s) => s.dir.endsWith('-2'))]) {
    fs.rmSync(classes, { recursive: true, force: true });
    execFileSync('javac', ['-nowarn', '-proc:none', '-cp', jars, '-d', classes, ...group.map((s) => path.join(s.dir, 'SlowSite.java'))], { stdio: ['ignore', 'ignore', 'inherit'] });
    for (const { jar, i } of group) execFileSync('jar', ['--create', '--file', jar, '-C', classes, `bench/s${i}`], { stdio: 'ignore' });
  }
}

// --- the profile ------------------------------------------------------------

const store = (dir) => path.join(dir, 'cs3_datastore.json');
function editStore(dir, edit) {
  const all = read(store(dir));
  const text = all.datastore._String;
  edit({
    plain: (key, value) => { all.settings._String[key] = value; },
    get: (key, or) => (text[key] === undefined ? or : JSON.parse(text[key])),
    set: (key, value) => { text[key] = JSON.stringify(value); },
  });
  fs.writeFileSync(store(dir), JSON.stringify(all));
}

async function prepare() {
  const from = path.resolve(flag('--profile'));
  const wanted = Number(flag('--updates', 140));
  fs.rmSync(RUN, { recursive: true, force: true });
  fs.mkdirSync(FILES, { recursive: true });
  execFileSync('cp', ['-a', '--reflink=auto', from, RUN]);
  for (const junk of ['Cache', 'Code Cache', 'GPUCache', 'logs', 'SingletonLock', 'SingletonSocket', 'SingletonCookie']) fs.rmSync(path.join(RUN, junk), { recursive: true, force: true });

  const sites = Array.from({ length: ALL }, (_, i) => i);
  compileSites([...sites.map((i) => buildSite(i, 1)), ...sites.map((i) => buildSite(i, 2))]);

  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=24', '-f', 'lavfi', '-i', 'sine=440', '-t', '600', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '40', '-c:a', 'aac', '-movflags', '+faststart', VIDEO]);
  const listings = read(path.join(from, 'cache/cs3-repository-listings.json')).entries;
  const entry = (file, plugin) => {
    const bytes = fs.readFileSync(path.join(FILES, file));
    return { ...plugin, url: `${HOST}/files/${file}`, jarUrl: undefined, jarHash: undefined, fileSize: bytes.length, fileHash: `sha256-${createHash('sha256').update(bytes).digest('hex')}` };
  };

  editStore(RUN, ({ get, set, plain }) => {
    plain('cs3_initial_provider_limit', 'all');
    const off = new Set([...get('cs3_disabled_extensions', []), ...get('cs3_language_off_extensions', [])]);
    const records = get('installed_plugins_list', []);
    // Each list under an address of this server, with the plugins it really names.
    const local = new Map();
    const lists = [];
    const addressOf = (url) => {
      if (!local.has(url)) {
        local.set(url, `${HOST}/repo/${local.size}.json`);
        lists.push({ name: url, plugins: structuredClone(listings[url]?.value?.plugins ?? []) });
      }
      return local.get(url);
    };
    for (const url of get('installed_repositories_urls', [])) addressOf(url);
    let picked = 0;
    for (const record of records) {
      const old = record.filePath.replace(from, RUN);
      const repository = addressOf(record.meta.repositoryUrl);
      record.filePath = placeOf(repository, record.internalName);
      record.meta.repositoryUrl = repository;
      fs.mkdirSync(path.dirname(record.filePath), { recursive: true });
      if (!fs.existsSync(old)) continue;
      const list = lists[[...local.values()].indexOf(repository)].plugins;
      // Every list says what is installed, so only the chosen ones are updates.
      for (const { plugins } of lists) for (const plugin of plugins) if (plugin.internalName === record.internalName) Object.assign(plugin, { version: record.version, fileHash: record.meta.fileHash, fileSize: record.meta.fileSize });
      if (!off.has(record.internalName) && picked < wanted) {
        picked += 1;
        const file = `${hash(record.internalName) >>> 0}.cs3`;
        fs.copyFileSync(old, path.join(FILES, file));
        fs.chmodSync(path.join(FILES, file), 0o644);
        execFileSync('python3', ['-Ic', 'import sys,zipfile; zipfile.ZipFile(sys.argv[1],"a").writestr("bench.txt","new build")', path.join(FILES, file)]);
        const found = list.findIndex((plugin) => plugin.internalName === record.internalName);
        const update = entry(file, { ...record.meta, version: Number(record.version) + 1 });
        if (found < 0) list.push(update); else list[found] = update;
      }
      fs.renameSync(old, record.filePath);
    }
    // Settled lists may name one that came later in the records.
    for (const record of records) for (const { plugins } of lists) for (const plugin of plugins) {
      if (plugin.internalName === record.internalName && !plugin.url.startsWith(HOST)) plugin.version = record.version;
    }
    const test = { name: 'Bench', plugins: [] };
    for (const i of sites) {
      // Spread over the alphabet, which is the order updates run in.
      const meta = { name: `${String.fromCharCode(65 + (i * 7) % 26)} ${site(i)}`, internalName: `Bench${i + 1}`, version: 1, apiVersion: 1, status: 1, language: 'en', tvTypes: ['Movie'], authors: [], repositoryUrl: TEST_REPO };
      const installed = entry(`Bench${i + 1}-v1.cs3`, meta);
      const filePath = placeOf(TEST_REPO, meta.internalName);
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.copyFileSync(path.join(FILES, `Bench${i + 1}-v1.cs3`), filePath);
      records.push({ internalName: meta.internalName, url: installed.url, isOnline: true, filePath, version: 1, isEnabled: true, meta: installed });
      test.plugins.push(entry(`Bench${i + 1}-v2.cs3`, { ...meta, version: 2 }));
    }
    fs.writeFileSync(path.join(WORK, 'lists.json'), JSON.stringify({ lists, test }));
    set('installed_plugins_list', records);
    set('installed_repositories_urls', [...local.values(), TEST_REPO]);
    set('cs3_search_scope', { providers: sites.slice(0, SITES).map(site), indexers: [] });
    set('extension_available_updates', []);
    set('extension_ignored_updates', {});
    set('cs3_extension_failures', []);
    set('extension_update_settings', { policy: 'manual', autoInstall: true, autoInstallNewExtensions: false, syncCommunityDirectory: false, autoAddRepositories: false, chosen: {} });
    console.log(`${records.length} installed, ${picked + ALL} updates, ${local.size + 1} lists`);
  });
  // Once with nothing to do, so what every launch has on hand is on hand.
  const app = await launch();
  await app.settled(240);
  await app.close();
  fs.rmSync(BASE, { recursive: true, force: true });
  execFileSync('cp', ['-a', '--reflink=auto', RUN, BASE]);
}

const VIDEO = path.join(WORK, 'video.mp4');
function sendVideo(request, response) {
  const size = fs.statSync(VIDEO).size;
  const [, from, to] = /bytes=(\d+)-(\d*)/.exec(request.headers.range ?? '') ?? [];
  const start = Number(from ?? 0), end = to ? Math.min(Number(to), size - 1) : size - 1;
  response.writeHead(from === undefined ? 200 : 206, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': end - start + 1, ...(from === undefined ? {} : { 'content-range': `bytes ${start}-${end}/${size}` }) });
  if (request.method === 'HEAD') return response.end();
  return fs.createReadStream(VIDEO, { start, end }).pipe(response);
}

// --- the server -------------------------------------------------------------

function serve() {
  const { lists, test } = read(path.join(WORK, 'lists.json'));
  const asked = [];
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, HOST);
    const json = (value) => { response.setHeader('content-type', 'application/json'); response.end(JSON.stringify(value)); };
    const [, kind, file] = url.pathname.split('/');
    if (['search', 'load', 'links', 'wait'].includes(kind)) {
      const name = url.searchParams.get('site');
      // 200 to 1,400 ms, the same every time for the same source and question.
      await sleep(kind === 'wait' ? Number(url.searchParams.get('ms')) : 200 + ((Math.abs(hash(kind + name)) * 7919) % 1200));
      asked.push({ kind, name, version: url.searchParams.get('v') });
      return response.end(url.searchParams.get('v'));
    }
    if (kind === 'video') return sendVideo(request, response);
    await sleep(150);
    if (kind === 'repo') {
      const list = file === 'test.json' ? test : lists[Number.parseInt(file, 10)];
      return list ? json({ name: list.name, manifestVersion: 1, pluginLists: [`${HOST}/plugins/${file}`] }) : response.writeHead(404).end();
    }
    if (kind === 'plugins') return json((file === 'test.json' ? test : lists[Number.parseInt(file, 10)]).plugins);
    const from = path.join(FILES, path.basename(file ?? ''));
    if (kind === 'files' && fs.existsSync(from)) return fs.createReadStream(from).pipe(response);
    response.writeHead(404).end();
  });
  return new Promise((done) => server.listen(PORT, '127.0.0.1', () => done({ server, asked })));
}

// --- the app ----------------------------------------------------------------

async function launch() {
  const { server, asked } = await serve();
  const binary = path.join(repo, 'desktop/node_modules/electron/dist/electron');
  const env = { ...process.env };
  delete env.NODE_OPTIONS;
  for (const key of Object.keys(env)) if (/^(https?|all)_proxy$/i.test(key)) delete env[key];
  const log = fs.openSync(path.join(WORK, 'app.log'), 'w');
  const began = Date.now();
  const cores = flag('--cores');
  const child = spawn(...(cores ? ['taskset', ['-c', cores, 'xvfb-run']] : ['xvfb-run', []]).flatMap((part, i) => (i ? [[...part, '-a', '-s', '-screen 0 1440x900x24', binary, path.join(repo, 'desktop'), '--no-sandbox', `--user-data-dir=${RUN}`, `--remote-debugging-port=${DEBUG}`, '--remote-allow-origins=*']] : [part])),
    { env, stdio: ['ignore', log, log], detached: true });
  const kill = () => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ } };
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { kill(); process.exit(1); });
  let page;
  for (let i = 0; i < 120 && !page; i++) {
    await sleep(250);
    page = (await fetch(`http://127.0.0.1:${DEBUG}/json`).then((r) => r.json()).catch(() => [])).find((p) => /dist\/index\.html/.test(p.url));
  }
  if (!page) throw new Error('The app did not open.');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => { ws.onopen = done; ws.onerror = fail; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = ({ data }) => { const m = JSON.parse(data); waiting.get(m.id)?.(m); waiting.delete(m.id); };
  const evaluate = async (body) => {
    const reply = await new Promise((done) => { waiting.set(++id, done); ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression: `(async()=>{${body}})()`, awaitPromise: true, returnByValue: true } })); });
    if (reply.result?.exceptionDetails) throw new Error(reply.result.exceptionDetails.exception?.description ?? 'evaluate failed');
    return reply.result?.result?.value;
  };
  for (let i = 0; i < 60; i++) { if (await evaluate('return Boolean(window.cloudstream?.startSearch && document.body.innerText.length > 50)').catch(() => false)) break; await sleep(250); }
  await evaluate(PROBE);
  return {
    began, asked, evaluate,
    settled: async (limit) => {
      const end = Date.now() + limit * 1000;
          while (Date.now() < end) {
        await sleep(2000);
        if (await evaluate('return window.__bench.loading === false || (window.__bench.loading === null && performance.now() > 15000)')) return;
      }
      throw new Error('Extensions were still loading.');
    },
    close: async () => {
      await evaluate('window.close(); return 1').catch(() => {});
      await sleep(2500);
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* gone */ }
      await sleep(1000);
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
      ws.close(); server.closeAllConnections(); server.close();
    },
  };
}

/** Lives in the window: times what the screen would see. */
const PROBE = `
const api = window.cloudstream;
const bench = window.__bench = { loading: null, done: 0, failed: 0, pings: [], frames: [], snapshots: 0, ended: null };
api.onProviderLoadProgress?.((p) => { bench.loading = p.running; });
api.onExtensionJobs?.((s) => { bench.jobs = s; });
(async () => { for (;;) { const t = performance.now(); await api.getSourceFix(); bench.pings.push([t, performance.now() - t]); await new Promise((r) => setTimeout(r, 50)); } })();
let last = performance.now();
setInterval(() => { const now = performance.now(); bench.frames.push([now, now - last - 20]); last = now; }, 20);
bench.search = (query) => new Promise((resolve) => {
  const began = performance.now(); let first = null; let searchId = null; const early = [];
  const take = (s) => {
    if (searchId === null) { early.push(s); return; }
    if (s.id !== searchId) return;
    if (first === null && s.results.length > 0) first = performance.now() - began;
    if (!s.done) return;
    off();
    const outcomes = s.outcomes.filter((o) => o.kind === 'provider');
    const within = (list) => list.filter(([at]) => at >= began - 200).map(([, ms]) => ms).sort((a, b) => a - b);
    const p = within(bench.pings), f = within(bench.frames);
    resolve({ first: Math.round(first ?? -1), full: Math.round(performance.now() - began), answered: outcomes.filter((o) => o.state === 'ok' || o.count > 0).length,
      lost: 40 - outcomes.filter((o) => o.state === 'ok' || o.count > 0).length, missing: s.scope.missingProviders, asked: outcomes.length, notOk: outcomes.filter((o) => !(o.state === 'ok' || o.count > 0)).map((o) => [o.name ?? o.label ?? o.id, o.state, o.error].filter(Boolean).join(', ')).slice(0, 5), errors: [...new Set(outcomes.filter((o) => o.error).map((o) => o.error))].slice(0, 3),
      app95: Math.round(p[Math.floor(p.length * 0.95)] ?? 0), appMax: Math.round(p.at(-1) ?? 0), windowMax: Math.round(f.at(-1) ?? 0) });
  };
  const off = api.onSearchUpdate(take);
  api.startSearch(query).then(({ snapshot }) => { searchId = snapshot.id; for (const e of [...early, snapshot]) take(e); });
});
bench.sources = (title, play) => new Promise((resolve) => {
  const began = performance.now(); let first = null, ready = null, most = 0, dropped = 0, id = null; const early = [];
  const at = () => Math.round(performance.now() - began);
  const take = (s) => {
    if (id === null) { early.push(s); return; }
    if (s.sessionId !== id) return;
    if (first === null && s.sources.length > 0) first = at();
    if (ready === null && s.handle) ready = at();
    dropped = Math.max(dropped, most - s.sources.length); most = Math.max(most, s.sources.length);
    bench.playing = s.phase;
    if (!(s.searchDone && (!play || ready !== null || s.phase === 'failed'))) return;
    off();
    resolve({ id, first, ...(play ? { ready } : {}), full: at(), links: s.sources.length, dropped, phase: s.phase, error: s.error, empty: s.emptyReason });
  };
  const off = api.onPlaybackUpdate(take);
  const request = { mediaUrl: 'cs3ext://' + encodeURIComponent('Bench 01') + '/' + encodeURIComponent('ADDRESS/t/' + encodeURIComponent(title)), titleOverride: title };
  (play ? api.startPlayback(request, title, undefined, { persistent: true }) : api.startSourceDiscovery(request, title)).then(({ snapshot, error }) => {
    if (!snapshot) { off(); resolve({ error }); return; }
    id = snapshot.sessionId; for (const e of [...early, snapshot]) take(e);
  });
  setTimeout(() => { off(); resolve({ id, first, ready, full: null, links: most, dropped, phase: bench.playing, error: 'over a minute' }); }, 60000);
});
return 1;`.replaceAll('ADDRESS', HOST);

async function run() {
  const scenario = flag('--scenario', 'update');
  const searches = Number(flag('--searches', 5));
  fs.rmSync(RUN, { recursive: true, force: true });
  execFileSync('cp', ['-a', '--reflink=auto', BASE, RUN]);
  if (scenario === 'startup') editStore(RUN, ({ get, set }) => set('extension_update_settings', { ...get('extension_update_settings'), policy: 'daily', lastAutoCheckAt: 0 }));
  const app = await launch();
  const out = { scenario, commit: execFileSync('git', ['-C', repo, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(), searches: [] };
  const progress = () => app.evaluate('const j = window.__bench.jobs; const u = (j?.jobs ?? []).filter((x) => x.kind === "update"); const b = j?.batches?.updates; return { done: b ? b.done + b.failed + (b.skipped ?? 0) : u.filter((x) => x.state === "done" || x.state === "failed").length, failed: b?.failed ?? 0, total: b?.total ?? u.length }');
  try {
    const atOnce = args.includes('--at-once');
    if (scenario !== 'startup' && !atOnce) await app.settled(120);
    let updating = null;
    if (scenario === 'update' || scenario === 'own') {
      updating = app.evaluate('const { result } = await window.cloudstream.checkExtensionUpdates(); await window.cloudstream.enqueueExtensionJobs(result.updates.filter((u) => ONLY || /Bench/.test(u.name)).map((u) => ({ kind: "update", internalName: u.internalName, name: u.name, bulk: true }))); return result.updates.length'.replace('ONLY', String(scenario === 'update'))).catch((e) => String(e));
      for (let i = 0; i < 120 && !(await progress()).total; i++) await sleep(250);
    }
    if (scenario === 'startup' && !atOnce) {
      // The daily pass starts 30 s after the app does.
      while (Date.now() - app.began < 33_000 || !(await progress()).total) { if (Date.now() - app.began > 90_000) break; await sleep(250); }
    }
    const began = Date.now();
    for (let n = 0; n < searches; n++) {
      const before = scenario === 'idle' ? null : await progress();
      const result = await app.evaluate(`return await window.__bench.search('film ${n} ${Date.now() % 100000}')`);
      const after = scenario === 'idle' ? null : await progress();
      out.searches.push({ ...result, ...(before ? { updates: `${before.done} to ${after.done} of ${after.total}` } : {}) });
      out.searches.at(-1).at = Math.round((Date.now() - app.began) / 1000);
      console.log('search ', JSON.stringify(out.searches.at(-1)));
      if (!args.includes('--only-search')) for (const play of [false, true]) {
        const found = await app.evaluate(`const r = await window.__bench.sources('title ${n} ${Date.now() % 100000}${play ? ' p' : ''}', ${play}); if (r.id) await window.cloudstream.stopPlayback(r.id); delete r.id; return r`);
        (out[play ? 'plays' : 'links'] ??= []).push(found);
        console.log(play ? 'play   ' : 'sources', JSON.stringify(found));
      }
      await sleep(Number(flag('--gap', 1500)));
    }
    if (scenario !== 'idle' && args.includes('--finish')) {
      for (let i = 0; i < 1200; i++) { const p = await progress(); if (i % 40 === 0) console.log('progress', Math.round((Date.now() - began) / 1000), JSON.stringify(p)); if (p.total && p.done >= p.total) { out.updates = p; break; } await sleep(500); }
      out.updatesTook = Math.round((Date.now() - began) / 1000);
      out.after = await app.evaluate('return await window.__bench.search("after")');
      console.log('updates', out.updates, 'after', out.updatesTook, 's', JSON.stringify(out.after));
    }
    out.versions = Object.fromEntries(['1', '2'].map((v) => [v, app.asked.filter((a) => a.version === v).length]));
    void updating;
  } finally {
    await app.close();
  }
  if (flag('--out')) fs.writeFileSync(flag('--out'), JSON.stringify(out, null, 2));
}

if (command === 'prepare') await prepare();
else if (command === 'run') await run();
else { console.error('prepare or run'); process.exit(1); }
process.exit(0);
