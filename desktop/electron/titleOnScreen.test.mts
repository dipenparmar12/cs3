/**
 * The title on screen comes first in every queue, and one that was left stops.
 *
 *   node --experimental-strip-types --test electron/titleOnScreen.test.mts
 *
 * The app's own source finding, extension manager and runtime supervisor, with
 * only the Java process played by the test.
 */
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import type { TorrentEngine } from './torrent/torrentEngine.ts';
import { electron, FakeRuntime } from './testing/mainProcess.mts';

const { ContentService } = await import('./contentService.ts');
const { DatastoreManager } = await import('./datastore.ts');
const { PluginManager, buildExtensionUrl } = await import('./pluginManager.ts');
const { SidecarSupervisor } = await import('./cs3/sidecarSupervisor.ts');

const sites = Array.from({ length: 20 }, (_, i) => `Site ${i + 1}`);
/** Lets everything that can run without an answer or a timer do so. */
const settle = async () => { for (let i = 0; i < 40; i++) await turn(); };

/** `page` is what a site answers for a title's page; without it, that it has none. */
async function app(t: TestContext, page: (url: string) => object | undefined = () => ({ ok: true, found: false })) {
  const archive = join((electron.app as { getPath(): string }).getPath(), 'extension.cs3');
  writeFileSync(archive, '');
  const datastore = new DatastoreManager();
  datastore.setObject('installed_plugins_list', [
    { internalName: 'extension', filePath: archive, version: 1, isEnabled: true, isOnline: true, meta: { name: 'Extension', internalName: 'extension' } },
  ]);
  const supervisor = new SidecarSupervisor();
  t.after(() => supervisor.stop());
  // Searches and links stay open until a test answers them.
  const runtime = new FakeRuntime(supervisor, ({ method, params }) => {
    if (method === 'load') return { providers: sites.map((name) => ({ name, supportedTypes: ['Movie'] })) };
    const answer = method === 'providerLoad' ? page(String(params.url)) : undefined;
    return answer && { json: JSON.stringify(answer) };
  });
  const plugins = new PluginManager(datastore, supervisor);
  const content = new ContentService(datastore, plugins, {} as TorrentEngine);
  // Nothing here may reach a real torrent site.
  content.getRegistry().saveConfigs(content.getRegistry().getConfigs().map((config) => ({ ...config, enabled: false })));
  await plugins.ensureProviderActive('Site 1').then(settle);
  await plugins.listEnabledProviders('Site 1');
  const asked = (method: string, urgent?: boolean) =>
    runtime.asked.filter((call) => call.method === method && call.params.urgent === urgent);
  return { content, plugins, runtime, asked, datastore };
}

const film = { mediaUrl: buildExtensionUrl('Site 1', 'https://site.example/film'), titleOverride: 'Film' };

test('Play is asked for at once while another search holds every place', async (t) => {
  const { content, plugins, runtime, asked } = await app(t);
  void plugins.searchEach('Something else', undefined, () => {});
  await settle();
  const taken = asked('providerSearch').length;
  assert.equal(taken, plugins.searchConcurrency(), 'the other search has all of them');

  void content.getSources(film, undefined, { urgent: true });
  await settle();
  const [own] = asked('providerLoadLinks', true);
  assert.ok(own, 'the site the title was opened from');

  // It has nothing: the others are asked, as many at once as the setting says.
  runtime.say({ id: own.id, ok: true, result: { json: JSON.stringify({ ok: true, links: [] }) } });
  await settle();
  assert.equal(asked('providerSearch', true).length, plugins.searchConcurrency());
  assert.equal(asked('providerSearch').length, taken, 'the other search got no further meanwhile');
});

test('a title that was left is stopped a little later, and keeps what its site had given', async (t) => {
  const { content, runtime, asked } = await app(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const open = () => {
    const viewer = new AbortController();
    const rows: number[] = [];
    const run = content.getSources(film, (progress) => rows.push(progress.results.length), { urgent: true, signal: viewer.signal });
    run.catch(() => {});
    return { leave: () => viewer.abort(), rows, run };
  };

  const first = open();
  await settle();
  const [own] = asked('providerLoadLinks', true);
  runtime.say({ partOf: own.id, json: JSON.stringify({ source: 'Site 1', name: 'Film 1080p', url: 'https://cdn.example/film.mkv', quality: 1080, type: 'VIDEO' }) });
  await settle();
  first.leave();
  t.mock.timers.tick(4_000);
  await settle();
  assert.deepEqual(runtime.stopped, []);

  const second = open();
  t.mock.timers.tick(10_000);
  await settle();
  assert.deepEqual(runtime.stopped, [], 'back in time: still the same request');
  assert.equal(second.rows.at(-1), 1);
  assert.equal(asked('providerLoadLinks', true).length, 1);

  second.leave();
  t.mock.timers.tick(5_000);
  await settle();
  assert.deepEqual(runtime.stopped, [own.id]);
  await assert.rejects(second.run);

  const third = open();
  await settle();
  assert.equal(third.rows[0], 1, 'the link it had given is listed when the title is opened again');
});

test('an open page whose site has nothing asks a few others, and Play all of them', async (t) => {
  const { content, plugins, runtime, asked } = await app(t);
  plugins.setSearchConcurrency(4);
  const answerSearches = async () => {
    for (const call of asked('providerSearch', true)) runtime.say({ id: call.id, ok: true, result: { json: JSON.stringify({ ok: true, results: [] }) } });
    await settle();
  };
  const page = content.getSources(film, undefined, { urgent: true, browsing: true });
  await settle();
  runtime.say({ id: asked('providerLoadLinks', true)[0].id, ok: true, result: nothing });
  await settle();
  assert.equal(asked('providerSearch', true).length, 3, 'three at a time');
  for (let i = 0; i < 8; i++) await answerSearches();
  assert.equal((await page).walk?.stoppedBy, 'budget');
  assert.equal(asked('providerSearch', true).length, 18);

  const play = content.getSources(film, undefined, { urgent: true });
  for (let i = 0; i < 4; i++) { await settle(); await answerSearches(); }
  await play;
  assert.equal(new Set(asked('providerSearch', true).map((call) => String(call.params.providers))).size, 19);
  assert.equal(asked('providerSearch', true).length, 19, 'each of them once');
});

test('a link from a site that mostly sends something else does not end the search', async (t) => {
  const link = { source: 'Site 1', name: 'Film 1080p', url: 'https://cdn.example/notice.m3u8', quality: 1080, type: 'M3U8' };
  const othersAsked = async (wrong: boolean) => {
    const { content, runtime, asked } = await app(t);
    content.setOftenWrong((name) => wrong && name === 'Site 1');
    void content.getSources({ ...film, mediaUrl: buildExtensionUrl('Site 1', `https://site.example/${wrong}`) }, undefined, { urgent: true, browsing: true });
    await settle();
    runtime.say({ id: asked('providerLoadLinks', true)[0].id, ok: true, result: { json: JSON.stringify({ ok: true, links: [link] }) } });
    await settle();
    for (let i = 0; i < 8; i++) {
      for (const call of asked('providerSearch', true)) runtime.say({ id: call.id, ok: true, result: { byProvider: { [String(call.params.providers)]: JSON.stringify({ ok: true, results: [] }) } } });
      await settle();
    }
    assert.equal(asked('providerLoadLinks', true).length, 1, 'the site itself is asked once');
    return asked('providerSearch', true).length;
  };
  assert.equal(await othersAsked(false), 0);
  assert.ok((await othersAsked(true)) > 7, 'and more than the first group');
});

test('with the fallback off, a site that has nothing or stays silent is the end of it', async (t) => {
  const { content, runtime, asked, datastore } = await app(t);
  datastore.setString('cs3_source_fallback', 'false', true);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const play = content.getSources(film, undefined, { urgent: true });
  await settle();
  t.mock.timers.tick(9_000);
  await settle();
  runtime.say({ id: asked('providerLoadLinks', true)[0].id, ok: true, result: nothing });
  assert.equal((await play).canWiden, true, 'it can still be asked for');
  assert.equal(asked('providerSearch', true).length, 0);
});

test('links found before are used, unless that is off', async (t) => {
  const { content, runtime, asked, datastore } = await app(t);
  const link = { source: 'Site 1', name: 'Film 1080p', url: 'https://cdn.example/film.mkv', quality: 1080, type: 'VIDEO' };
  const play = async () => {
    const run = content.getSources(film, undefined, { urgent: true });
    await settle();
    for (const call of asked('providerLoadLinks', true)) runtime.say({ id: call.id, ok: true, result: { json: JSON.stringify({ ok: true, links: [link] }) } });
    assert.equal((await run).sources.length, 1);
    return asked('providerLoadLinks', true).length;
  };
  assert.equal(await play(), 1);
  assert.equal(await play(), 1);
  datastore.setString('cs3_reuse_sources', 'false', true);
  assert.equal(await play(), 2);
});

test('a search counts for a site when a row is what was searched for', async (t) => {
  const { plugins, runtime } = await app(t);
  const seen: string[] = [];
  plugins.setAnalytics({ observe: ({ provider, outcome }) => seen.push(`${provider} ${outcome}`), describe: () => {} });
  const search = plugins.searchEach('The Odyssey', ['Site 1', 'Site 2'], () => {});
  await settle();
  for (const [index, name] of ['The Odyssey (2026)', 'Something else'].entries()) {
    const provider = `Site ${index + 1}`;
    const call = runtime.asked.find((c) => c.method === 'providerSearch' && (c.params.providers as string[])[0] === provider)!;
    runtime.say({ id: call.id, ok: true, result: { byProvider: { [provider]: JSON.stringify({ ok: true, results: [{ name, url: 'https://site.example/1' }] }) } } });
  }
  await search;
  assert.deepEqual(seen.sort(), ['Site 1 success', 'Site 2 empty']);
});

test('the subtitles of a play come with its links, and the site is asked once', async (t) => {
  const { content, plugins, runtime, asked } = await app(t);
  const link = { source: 'Site 1', name: 'Film 1080p', url: 'https://cdn.example/subtitled.mkv', quality: 1080, type: 'VIDEO' };
  const play = content.getSources(film, undefined, { urgent: true });
  await settle();
  const early = plugins.loadSubtitles(film.mediaUrl);
  await settle();
  const answer = { ok: true, links: [link], subtitles: [{ lang: 'en', url: 'https://cdn.example/en.srt' }] };
  runtime.say({ id: asked('providerLoadLinks', true)[0].id, ok: true, result: { json: JSON.stringify(answer) } });
  const { sources } = await play;
  const handle = content.linkHandle(sources[0].directUrl);
  assert.equal(handle, film.mediaUrl);
  for (const subtitles of [await early, await plugins.loadSubtitles(handle!)]) {
    assert.deepEqual(subtitles, [{ lang: 'en', url: 'https://cdn.example/en.srt' }]);
  }
  assert.equal(runtime.asked.filter((call) => call.method === 'providerLoadLinks').length, 1);
});

test('asking for subtitles does not keep a title going that was left', async (t) => {
  const { content, plugins, runtime, asked } = await app(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const leave = new AbortController();
  const play = content.getSources(film, undefined, { urgent: true, signal: leave.signal }).catch(() => undefined);
  await settle();
  const subtitles = plugins.loadSubtitles(film.mediaUrl);
  await settle();
  leave.abort();
  t.mock.timers.tick(5_000);
  await settle();
  const { id } = asked('providerLoadLinks', true)[0];
  assert.ok(runtime.stopped.includes(id), 'the request is stopped');
  assert.deepEqual(await subtitles, []);
  await play;
});

test('Play lifts the limits of the search its page is still running', async (t) => {
  const { content, runtime, asked } = await app(t);
  const page = content.getSources(film, undefined, { urgent: true, browsing: true });
  await settle();
  runtime.say({ id: asked('providerLoadLinks', true)[0].id, ok: true, result: nothing });
  await settle();
  const play = content.getSources(film, undefined, { urgent: true });
  for (let i = 0; i < 12; i++) {
    for (const call of asked('providerSearch', true)) runtime.say({ id: call.id, ok: true, result: { json: JSON.stringify({ ok: true, results: [] }) } });
    await settle();
  }
  await Promise.all([page, play]);
  assert.equal(asked('providerSearch', true).length, 19, 'one search, everybody once');
});

test('a site that stays silent for 8 seconds no longer holds up the others, and its answer still counts', async (t) => {
  const { content, runtime, asked } = await app(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rows: number[] = [];
  content.getSources(film, (progress) => rows.push(progress.results.length), { urgent: true, browsing: true }).catch(() => {});
  await settle();
  t.mock.timers.tick(7_900);
  await settle();
  assert.equal(asked('providerSearch', true).length, 0);
  t.mock.timers.tick(100);
  await settle();
  assert.ok(asked('providerSearch', true).length > 0);
  const [own, ...again] = asked('providerLoadLinks', true);
  assert.equal(again.length, 0, 'it is not asked a second time');
  runtime.say({ id: own.id, ok: true, result: { json: JSON.stringify({ ok: true, links: [{ source: 'Site 1', name: 'Film 1080p', url: 'https://cdn.example/film.mkv', quality: 1080, type: 'VIDEO' }] }) } });
  await settle();
  assert.equal(rows.at(-1), 1);
});

const nothing = { json: JSON.stringify({ ok: true, links: [] }) };

test('an episode list is read once, and again only for an episode it does not have', async (t) => {
  const episodes = [1, 2].map((episode) => ({ name: `Episode ${episode}`, season: 1, episode, data: `s1e${episode}` }));
  const { content, runtime, asked } = await app(t, () => ({ ok: true, found: true, detail: { name: 'Show', type: 'TvSeries', episodes } }));
  const show = { mediaUrl: buildExtensionUrl('Site 1', 'https://site.example/show'), titleOverride: 'Show', season: 1 };
  const play = async (episode: number) => {
    content.getSources({ ...show, episode }, undefined, { urgent: true }).catch(() => {});
    await settle();
    return asked('providerLoadLinks', true).at(-1)?.params.data;
  };
  const reads = () => runtime.asked.filter((call) => call.method === 'providerLoad').length;

  assert.equal(await play(1), 's1e1');
  assert.equal(await play(2), 's1e2');
  assert.equal(reads(), 1);

  episodes.push({ name: 'Episode 3', season: 1, episode: 3, data: 's1e3' });
  assert.equal(await play(3), 's1e3', 'it came out since');
  assert.equal(reads(), 2);
});

test('a film page read for its link address is not read again to search the others', async (t) => {
  const { content, runtime, asked } = await app(t, () => ({ ok: true, found: true, detail: { name: 'Film', type: 'Movie', dataUrl: 'film-1' } }));
  content.getSources(film, undefined, { urgent: true }).catch(() => {});
  await settle();
  for (const _ of ['page address', 'link address']) {
    runtime.say({ id: asked('providerLoadLinks', true).at(-1)?.id, ok: true, result: nothing });
    await settle();
  }
  assert.deepEqual(asked('providerLoadLinks', true).map((call) => call.params.data), ['https://site.example/film', 'film-1']);
  assert.ok(asked('providerSearch', true).length > 0, 'the others are asked');
  assert.equal(runtime.asked.filter((call) => call.method === 'providerLoad').length, 1);
});

test('what another site gave for an episode is on that site\'s own page, and so is that it had nothing', async (t) => {
  const { content, runtime, asked } = await app(t, () => ({
    ok: true, found: true, detail: { name: 'Show', year: 2024, type: 'TvSeries', episodes: [{ name: 'Episode 2', episode: 2, data: 'e2' }] },
  }));
  const page = (site: string) => buildExtensionUrl(site, 'https://site.example/show');
  const rows = ['Site 1', 'Site 2', 'Site 3'].map((apiName) => ({ name: 'Show', year: 2024, type: 'TvSeries', apiName, url: page(apiName) }));
  content.rememberSearchRows(rows as never);
  // Opened as the series page does it: the page first, then the episode by its own address.
  await content.load(page('Site 1'));
  const run = content.getSources({ mediaUrl: buildExtensionUrl('Site 1', 'e2'), titleOverride: 'Show', episode: 2 }, undefined, { urgent: true, browsing: true });
  const link = { source: 'Site 2', name: 'Show 1080p', url: 'https://cdn.example/show.mkv', quality: 1080, type: 'VIDEO' };
  for (let i = 0; i < 12; i++) {
    await settle();
    for (const call of asked('providerSearch', true)) runtime.say({ id: call.id, ok: true, result: { json: JSON.stringify({ ok: true, results: [] }) } });
    for (const call of asked('providerLoadLinks', true)) {
      runtime.say({ id: call.id, ok: true, result: { json: JSON.stringify({ ok: true, links: call.params.provider === 'Site 2' ? [link] : [] }) } });
    }
  }
  await run;
  const links = () => asked('providerLoadLinks', true).map((call) => call.params.provider);
  assert.deepEqual(links().sort(), ['Site 1', 'Site 2', 'Site 3'], 'each once');
  const searched = asked('providerSearch', true).map((call) => (call.params.providers as string[])[0]);
  assert.ok(!searched.includes('Site 2') && !searched.includes('Site 3'), 'they had shown it: no need to search them');
  const before = links().length;

  // The episode as Site 2's own page names it: its address, and no season.
  const own = await content.getSources({ mediaUrl: buildExtensionUrl('Site 2', 'e2'), titleOverride: 'Show', episode: 2 }, undefined, { urgent: true, browsing: true });
  assert.equal(own.sources.length, 1);
  assert.equal(links().length, before, 'nobody is asked');

  // Site 3 is known to have nothing, and Site 2's link is still good: neither is asked again.
  await content.load(page('Site 3'));
  let shown = 0;
  content.getSources({ mediaUrl: buildExtensionUrl('Site 3', 'e2'), titleOverride: 'Show', episode: 2 },
    (progress) => { shown = progress.results.length; }, { urgent: true }).catch(() => {});
  await settle();
  assert.equal(shown, 1);
  assert.equal(links().length, before);
});

test('the others do not wait for the page of a site that is down', async (t) => {
  let reads = 0;
  const { content, runtime, asked } = await app(t, () => (reads++ === 0 ? { ok: false, error: 'timeout' } : undefined));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  content.getSources(film, undefined, { urgent: true }).catch(() => {});
  await settle();
  runtime.say({ id: asked('providerLoadLinks', true)[0].id, ok: true, result: nothing });
  await settle();
  assert.equal(reads, 2, 'it is asked for its page, and says nothing');
  t.mock.timers.tick(3_000);
  await settle();
  assert.ok(asked('providerSearch', true).length > 0);
});
