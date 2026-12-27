/**
 * A search for something to play pauses once there are enough links, and goes
 * on from there when somebody asks (dpn, 2026-12-25).
 *
 *   node --experimental-strip-types --test electron/pauseSourceSearch.test.mts
 *
 * The app's own source finding and playback session, with only the Java process
 * played by the test.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { TorrentEngine } from './torrent/torrentEngine.ts';
import { FakeRuntime, freshUserData } from './testing/mainProcess.mts';

const { ContentService } = await import('./contentService.ts');
const { DatastoreManager } = await import('./datastore.ts');
const { PluginManager, buildExtensionUrl } = await import('./pluginManager.ts');
const { SidecarSupervisor } = await import('./cs3/sidecarSupervisor.ts');
const { PlaybackSessionManager } = await import('./playbackSession.ts');

const COUNT = 60;
const sites = Array.from({ length: COUNT }, (_, i) => `Site ${i + 1}`);
const settle = async () => { for (let i = 0; i < 60; i++) await turn(); };

interface Answers {
  /** Links a site gives; the one the title was opened from has none. */
  links?: (site: string) => number;
  quality?: number;
  /** The number the provider gives, when it is not the one in the name. 400 is the library's "unknown". */
  declared?: number;
  language?: string;
  /** Every link is a magnet. */
  torrents?: boolean;
  /** Sites that never answer. */
  silent?: string[];
  /** Asked at the same time. */
  lanes?: number;
}

async function app(t: TestContext, { links = () => 10, quality = 1080, declared = quality, language, torrents, silent = [], lanes = 8 }: Answers = {}) {
  const archive = join(freshUserData(), 'extension.cs3');
  writeFileSync(archive, '');
  const datastore = new DatastoreManager();
  datastore.setObject('installed_plugins_list', [
    { internalName: 'extension', filePath: archive, version: 1, isEnabled: true, isOnline: true, meta: { name: 'Extension', internalName: 'extension' } },
  ]);
  const supervisor = new SidecarSupervisor();
  t.after(() => supervisor.stop());
  // Searches stay open while a test holds them back.
  const held: Array<() => void> = [];
  const gate = { left: Infinity, open: () => { gate.left = Infinity; for (const answer of held.splice(0)) answer(); } };
  const runtime = new FakeRuntime(supervisor, ({ id, method, params }) => {
    if (method === 'load') return { providers: sites.map((name) => ({ name, supportedTypes: ['Movie'] })) };
    if (method === 'providerSearch') {
      const [name] = params.providers as string[];
      const result = { byProvider: { [name]: JSON.stringify({ ok: true, results: [{ name: 'Film', type: 'Movie', url: `https://${name.replace(' ', '')}.example/film` }] }) } };
      if (silent.includes(name)) return undefined;
      if (gate.left-- > 0) return result;
      held.push(() => runtime.say({ id, ok: true, result }));
      return undefined;
    }
    if (method === 'providerLoadLinks') {
      const site = String(params.provider);
      const count = site === 'Site 1' ? 0 : links(site);
      return { json: JSON.stringify({ ok: true, links: Array.from({ length: count }, (_, i) => ({
        source: site, name: `Film ${quality}p ${language ?? ''}`, quality: declared,
        ...(torrents
          ? { url: `magnet:?xt=urn:btih:${Buffer.from(`${site}-${i}`).toString('hex').padEnd(40, '0').slice(0, 40)}`, type: 'MAGNET' }
          : { url: `https://cdn.example/${site}/${i}.mkv`, type: 'VIDEO' }),
      })) }) };
    }
    return { json: JSON.stringify({ ok: true, found: false }) };
  });
  const plugins = new PluginManager(datastore, supervisor);
  const content = new ContentService(datastore, plugins, { stopStream: async () => {} } as unknown as TorrentEngine);
  content.getRegistry().saveConfigs(content.getRegistry().getConfigs().map((config) => ({ ...config, enabled: false })));
  await plugins.ensureProviderActive('Site 1').then(settle);
  await plugins.listEnabledProviders('Site 1');
  plugins.setSearchConcurrency(lanes);
  const searched = () => runtime.asked.filter((call) => call.method === 'providerSearch').map((call) => (call.params.providers as string[])[0]);
  return { content, plugins, datastore, searched, gate };
}

const film = { mediaUrl: buildExtensionUrl('Site 1', 'https://site.example/film'), titleOverride: 'Film' };
const noRepeats = (names: string[]) => assert.equal(new Set(names).size, names.length, 'nobody is asked twice');

test('the search pauses at enough links, and Resume asks only the others', async (t) => {
  const { content, searched } = await app(t);
  const { sources, walk } = await content.getSources(film, undefined, { urgent: true });
  assert.equal(walk?.stoppedBy, 'enough');
  assert.ok(sources.length >= 100 && sources.length <= 180, `${sources.length} links: the number, and what the last ones gave`);
  assert.ok(searched().length < 20, `${searched().length} of ${COUNT} asked`);
  assert.equal(walk.checked! + walk.remaining, COUNT);

  const before = searched().length;
  const known = new Set(sources.map((source) => source.infoHash));
  const more = await content.getSources({ ...film, scope: 'all', continuation: 'more' }, undefined, { urgent: true, ruledOut: [known] });
  assert.equal(more.walk?.stoppedBy, 'enough', 'and pauses again');
  assert.ok(more.sources.filter((source) => !known.has(source.infoHash)).length >= 100, 'a hundred new ones');
  assert.ok(searched().length > before);
  noRepeats(searched());
});

test('fifteen at once do not take the list far past the pause', async (t) => {
  const { sources, walk } = await (await app(t, { lanes: 15, links: () => 20 })).content.getSources(film, undefined, { urgent: true });
  assert.equal(walk?.stoppedBy, 'enough');
  assert.ok(sources.length <= 200, `${sources.length} links`);
});

test('links listed before do not count towards the next pause', async (t) => {
  const { content, searched } = await app(t);
  await content.getSources(film, undefined, { urgent: true });
  const ruledOut = { has: () => true } as unknown as Set<string>;
  const more = await content.getSources({ ...film, scope: 'all', continuation: 'more' }, undefined, { urgent: true, ruledOut: [ruledOut] });
  assert.equal(more.walk?.stoppedBy, 'finished');
  noRepeats(searched());
  assert.equal(searched().length, COUNT - 1);
});

test('too few links: everybody is asked', async (t) => {
  const { content, searched } = await app(t, { links: () => 1 });
  const { walk, sources } = await content.getSources(film, undefined, { urgent: true });
  assert.equal(walk?.stoppedBy, 'finished');
  assert.equal(sources.length, COUNT - 1);
  assert.equal(searched().length, COUNT - 1);
});

test('torrents do not count', async (t) => {
  const { content } = await app(t, { torrents: true, links: () => 40 });
  const { walk, sources } = await content.getSources(film, undefined, { urgent: true });
  assert.ok(sources.length > 300 && sources.every((source) => !source.directUrl), `${sources.length} torrents`);
  assert.equal(walk?.stoppedBy, 'finished');
});

test('a lower quality goes on to 150, another language to 300', async (t) => {
  const low = await (await app(t, { quality: 480 })).content.getSources(film, undefined, { urgent: true });
  assert.ok(low.sources.length >= 150 && low.sources.length < 230, `${low.sources.length} links`);
  const { content } = await app(t, { language: 'Italian' });
  content.savePreferences({ preferredLanguages: ['hi'] });
  const other = await content.getSources(film, undefined, { urgent: true });
  assert.ok(other.sources.length >= 300 && other.sources.length < 380, `${other.sources.length} links`);
  assert.equal(other.walk?.stoppedBy, 'enough');
});

test('a link is as sharp as its name says, and "unknown" is not 400p', async (t) => {
  const { sources, walk } = await (await app(t, { declared: 400, lanes: 1 })).content.getSources(film, undefined, { urgent: true });
  assert.ok(sources.length > 0 && sources.every((source) => source.parsed.resolution === 1080), String(sources[0]?.parsed.resolution));
  assert.equal(walk?.stoppedBy, 'enough');
  assert.ok(sources.length < 130, `${sources.length} links: they fit, so the search pauses at the first number`);
});

test('the number is a setting, and Never asks everybody', async (t) => {
  const small = await app(t);
  small.datastore.setString('cs3_pause_after_links', '50', true);
  assert.ok((await small.content.getSources(film, undefined, { urgent: true })).sources.length < 130);
  const never = await app(t);
  never.datastore.setString('cs3_pause_after_links', '0', true);
  assert.equal((await never.content.getSources(film, undefined, { urgent: true })).walk?.stoppedBy, 'finished');
  assert.equal(never.searched().length, COUNT - 1);
});

test('a caller that needs one release, and "All remaining providers", do not pause', async (t) => {
  const exact = await app(t);
  assert.equal((await exact.content.getSources({ ...film, pauseAfter: 0 }, undefined, { urgent: true })).walk?.stoppedBy, 'finished');
  const all = await app(t);
  await all.content.getSources(film, undefined, { urgent: true });
  assert.equal((await all.content.getSources({ ...film, scope: 'all', continuation: 'all' }, undefined, { urgent: true })).walk?.stoppedBy, 'finished');
  noRepeats(all.searched());
});

test('a silent provider holds the pause for 8 seconds, and Resume asks it again', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { content, searched } = await app(t, { silent: sites.slice(1, 60).filter((_, i) => i % 12 === 0) });
  const goals: Array<number | undefined> = [];
  let done = false;
  const run = content.getSources(film, (progress) => goals.push(progress.goal?.finishing), { urgent: true }).finally(() => { done = true; });
  await settle();
  const waiting = goals.at(-1);
  if (!waiting) return t.skip('the mix put no silent provider before the pause this time');
  assert.equal(done, false);
  t.mock.timers.tick(7_900);
  await settle();
  assert.equal(done, false);
  t.mock.timers.tick(100);
  await settle();
  assert.equal(done, true);
  const { walk } = await run;
  const silentAsked = searched().filter((name) => sites.indexOf(name) % 12 === 1).length;
  assert.equal(walk?.stoppedBy, 'enough');
  assert.equal(walk.checked, searched().length + 1 - silentAsked, 'the silent ones count as not asked');
});

test('saved links open as the pause they were', async (t) => {
  const { content, searched } = await app(t);
  await content.getSources(film, undefined, { urgent: true });
  const before = searched().length;
  const again = await content.getSources(film, undefined, { urgent: true });
  assert.equal(again.fromCache, true);
  assert.equal(again.walk?.stoppedBy, 'enough');
  assert.equal(searched().length, before);
});

test('the session keeps the list in order, and Stop then Resume goes on', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { content, searched, gate } = await app(t);
  const sessions = new PlaybackSessionManager(content);
  const { sessionId } = sessions.startDiscovery(film, 'Film');
  await settle(); await settle();
  const paused = sessions.get(sessionId)!;
  assert.equal(paused.searchDone, true);
  assert.equal(paused.walk?.stoppedBy, 'enough');
  const first = paused.sources.map((source) => source.infoHash);

  const resumed = (await sessions.refresh(sessionId, { widen: 'more' }))!;
  assert.deepEqual(resumed.sources.slice(0, first.length).map((source) => source.infoHash), first, 'what was listed stays where it was');
  assert.ok(resumed.sources.length >= first.length + 100);
  assert.equal(resumed.widened, paused.widened, 'the same search, not a wider one');
  noRepeats(searched());

  gate.left = 4;
  const going = sessions.refresh(sessionId, { widen: 'more' });
  await settle(); await settle();
  assert.equal(sessions.get(sessionId)!.goal?.found, 40);
  const stopped = sessions.cancelDiscovery(sessionId)!;
  assert.equal(stopped.walk?.stoppedBy, 'cancelled');
  assert.ok(stopped.walk!.remaining > 0 && stopped.walk!.total === COUNT);
  // At once, while the stopped search has not saved its answers yet.
  void going.catch(() => {});
  const again = sessions.refresh(sessionId, { widen: 'more' });
  await settle();
  t.mock.timers.tick(6_000);
  gate.open();
  const last = (await again)!;
  assert.ok(last.sources.length > stopped.sources.length);
  noRepeats(searched());
});

test('when every link of a paused search fails, Play goes on by itself with providers not asked yet', async (t) => {
  const { content, searched } = await app(t);
  let open!: () => void;
  const paused = new Promise<void>((resolve) => { open = resolve; });
  let listed = new Set<string>();
  Object.assign(content, {
    startBestStream: async (candidates: Array<{ infoHash: string }>) => {
      await paused;
      const [first] = candidates;
      if (!listed.has(first.infoHash)) return { handle: { infoHash: first.infoHash }, source: first, attempts: [] };
      throw Object.assign(new Error('HTTP 404'), { attempts: [{ title: '', indexerName: '', infoHash: first.infoHash, error: 'HTTP 404' }] });
    },
  });
  const sessions = new PlaybackSessionManager(content);
  const { sessionId } = sessions.start(film, 'Film', undefined, { persistent: true });
  await settle(); await settle();
  const before = sessions.get(sessionId)!;
  assert.equal(before.walk?.stoppedBy, 'enough');
  listed = new Set(before.sources.map((source) => source.infoHash));
  open();
  for (let i = 0; i < 40 && sessions.get(sessionId)!.phase !== 'playing'; i++) await settle();
  const after = sessions.get(sessionId)!;
  assert.equal(after.phase, 'playing');
  assert.ok(!listed.has(after.activeInfoHash!), 'a link found after the pause');
  noRepeats(searched());
});

test('ten seconds of playback pause a search and say how far it was; Stop right after Resume does too', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { content, gate } = await app(t);
  Object.assign(content, {
    startBestStream: async ([first]: Array<{ infoHash: string }>) => ({ handle: { infoHash: first.infoHash }, source: first, attempts: [] }),
  });
  const sessions = new PlaybackSessionManager(content);
  gate.left = 5;
  const { sessionId } = sessions.start(film, 'Film', undefined, { persistent: true });
  await settle(); await settle();
  t.mock.timers.tick(2_000);
  await settle();
  sessions.recordPlayed(sessionId, sessions.get(sessionId)!.activeInfoHash!);
  const { walk, searchDone } = sessions.get(sessionId)!;
  assert.equal(searchDone, true);
  assert.equal(walk?.stoppedBy, 'playing');
  // Progress is sent at most every 100 ms, so the last one or two may be missing.
  assert.ok(walk.checked! >= 2 && walk.checked! <= 6, `${walk.checked} asked`);
  assert.equal(walk.remaining, COUNT - walk.checked!);

  void sessions.refresh(sessionId, { widen: 'more' }).catch(() => {});
  assert.equal(sessions.cancelDiscovery(sessionId)!.walk?.remaining, walk.remaining);
});

test('the links arrive in the viewer\'s order of preference, while the search runs and at its end', async (t) => {
  const { content } = await app(t, { quality: 2160, links: () => 1 });
  content.savePreferences({ preferredResolution: 1080 });
  const seen: number[] = [];
  const { sources } = await content.getSources(film, (progress) => { if (progress.results[0]) seen.push(progress.results[0].score); }, { urgent: true });
  assert.ok(sources.length > 0 && sources.every((source) => source.score < 1080 && source.score > 720), String(sources[0]?.score));
  assert.ok(seen.length > 0 && seen.every((score) => score < 1080), 'Play starts from these, not from the final list');
});

test('a namesake without a year is marked, so that it is not started first', async (t) => {
  const { content } = await app(t, { links: () => 1 });
  content.setTitleResolver(async () => ({ title: 'Film', year: 2026 }));
  const { sources } = await content.getSources(film, undefined, { urgent: true });
  assert.ok(sources.length > 0 && sources.every((source) => source.uncertainMatch));
});
