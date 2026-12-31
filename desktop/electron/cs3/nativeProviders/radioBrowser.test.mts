import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { RadioBrowserProvider } from './radioBrowser.ts';

const STATIONS = [
  { stationuuid: 'a', name: '  Jazz\tOne ', url: 'http://old', url_resolved: 'http://jazz', favicon: 'j.png', tags: 'jazz,Smooth Jazz', countrycode: 'GB', language: 'english,welsh', codec: 'MP3', bitrate: 128, hls: 0 },
  { stationuuid: 'b', name: 'News', url_resolved: 'http://news.m3u8', favicon: '', tags: 'news', countrycode: 'GB', language: 'english', codec: 'UNKNOWN', bitrate: 0, hls: 1 },
];

const many = (count: number, country: string, first: number) =>
  Array.from({ length: count }, (_, i) => ({ stationuuid: `${country}${i}`, name: `${country} ${i}`, url_resolved: 'http://x', tags: 'pop', countrycode: country, language: 'hindi', clickcount: first - i * 2 }));

const NOWHERE = { countries: [], languages: [] };
const realFetch = globalThis.fetch;
let stations: Array<(typeof STATIONS)[number] | ReturnType<typeof many>[number]> = STATIONS;
let asked: URL[] = [];
let down: string[] = [];

beforeEach(() => {
  asked = [];
  stations = STATIONS;
  down = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    asked.push(url);
    if (down.includes(url.hostname)) return new Response('', { status: 503 });
    const wants = (name: string) => url.searchParams.get(name);
    const uuid = url.pathname.split('/byuuid/')[1];
    const offset = Number(wants('offset') ?? 0);
    const body = url.pathname.endsWith('countrycodes')
      ? [{ name: 'GB', stationcount: 2 }]
      : stations
          .filter((s) => (!uuid || s.stationuuid === uuid) && (!wants('tag') || s.tags.includes(wants('tag')!)))
          .filter((s) => !wants('countrycode') || s.countrycode === wants('countrycode'))
          .filter((s) => !wants('language') || s.language.split(',').includes(wants('language')!))
          .slice(offset, offset + Number(wants('limit') ?? 1_000));
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const searches = () => asked.filter((url) => url.pathname.endsWith('/search'));

test('a genre narrows the stations, not the genres and languages on offer', async () => {
  const page = await new RadioBrowserProvider().live({ kind: 'radio', countries: ['GB'], categories: ['jazz'], limit: 10 }, NOWHERE);
  assert.deepEqual(page.channels.map((c) => [c.name, c.language, c.posterUrl]), [['Jazz One', 'English', 'j.png']]);
  assert.deepEqual(page.options.categories.map((c) => c.value).sort(), ['jazz', 'news', 'smooth jazz']);
  assert.deepEqual(page.options.languages, [{ value: 'English', count: 2 }]);
  assert.ok(searches().every((url) => url.searchParams.get('countrycode') === 'GB'));
});

test('several countries are one list, most played first, and it goes on as far as asked', async () => {
  stations = [...many(700, 'IN', 2_000), ...many(20, 'PK', 1_999)];
  const radio = new RadioBrowserProvider();
  const page = (offset: number) => radio.live({ kind: 'radio', countries: ['IN', 'PK'], offset, limit: 60 }, NOWHERE);
  const first = await page(0);
  assert.deepEqual(first.channels.slice(0, 4).map((c) => c.name), ['IN 0', 'PK 0', 'IN 1', 'PK 1']);
  assert.deepEqual([first.channels.length, first.more], [60, true]);
  const seen = new Set<string>();
  for (let offset = 0; ; offset += 60) {
    const { channels, more, total } = await page(offset);
    for (const channel of channels) {
      assert.ok(!seen.has(channel.url), 'never twice');
      seen.add(channel.url);
    }
    if (offset + channels.length >= total && !more) break;
  }
  assert.equal(seen.size, 720);
  assert.equal(searches().filter((url) => url.searchParams.get('countrycode') === 'IN').length, 3, 'each step is asked for once');
});

test('the viewer’s country to its last station, then the rest of the world without it', async () => {
  stations = [...many(700, 'US', 9_000), ...many(70, 'IN', 5_000)];
  const radio = new RadioBrowserProvider();
  const names: string[] = [];
  let near: number | undefined;
  for (let offset = 0; offset < 300; offset += 60) {
    const page = await radio.live({ kind: 'radio', offset, limit: 60 }, { countries: ['IN'], languages: ['Hindi'] });
    names.push(...page.channels.map((c) => c.name));
    near = page.near;
    assert.ok(page.more);
  }
  assert.deepEqual([names[0], names[69], names[70], names[299]], ['IN 0', 'IN 69', 'US 0', 'US 229'], 'no gap at the join');
  assert.equal(new Set(names).size, 300);
  assert.equal(near, 70);
  const plain = await radio.live({ kind: 'radio', order: 'name', limit: 60 }, { countries: ['IN'], languages: [] });
  assert.equal(plain.channels[0]?.name, 'US 0', 'the region first can be turned off');
});

test('a list that ends says so, home stations included', async () => {
  stations = [...many(30, 'US', 9_000), ...many(5, 'IN', 5_000)];
  const page = await new RadioBrowserProvider().live({ kind: 'radio', limit: 60 }, { countries: ['IN'], languages: [] });
  assert.deepEqual([page.channels.length, page.more, page.near], [35, false, 5]);
});

test('many choices at once are one question, sorted out here', async () => {
  stations = [...many(400, 'DE', 9_000), ...many(5, 'IN', 100)];
  const radio = new RadioBrowserProvider();
  const countries = ['IN', 'PK', 'BD', 'LK', 'NP', 'BT', 'MV', 'AF', 'IR'];
  const page = await radio.live({ kind: 'radio', countries, limit: 60 }, NOWHERE);
  assert.deepEqual([page.channels.length, page.more], [5, false]);
  assert.ok(searches().every((url) => !url.searchParams.has('countrycode')));
});

test('without a country every country is asked, and one without stations gives none', async () => {
  const radio = new RadioBrowserProvider();
  assert.equal((await radio.live({ kind: 'radio', text: 'jazz', countries: [], limit: 10 }, NOWHERE)).total, 2);
  assert.ok(searches().every((url) => !url.searchParams.has('countrycode')));
  assert.equal((await radio.live({ kind: 'radio', countries: ['ZZ'], limit: 10 }, NOWHERE)).total, 0);
});

test('the next mirror is asked when one is down, and a failure is not kept', async () => {
  const radio = new RadioBrowserProvider();
  down = ['de1.api.radio-browser.info'];
  assert.equal((await radio.loadLinks('a')).length, 1);
  down = ['de1', 'fi1', 'all'].map((name) => `${name}.api.radio-browser.info`);
  await assert.rejects(radio.loadLinks('b'));
  down = [];
  assert.equal((await radio.loadLinks('b')).length, 1);
});

test('a station’s link is the address the directory resolved', async () => {
  const radio = new RadioBrowserProvider();
  const [jazz] = await radio.loadLinks('a');
  assert.deepEqual([jazz.url, jazz.name, jazz.linkType], ['http://jazz', 'Jazz One · MP3 · 128 kbps', 'VIDEO']);
  const [news] = await radio.loadLinks('b');
  assert.deepEqual([news.name, news.linkType], ['News', 'M3U8']);
  await assert.rejects(radio.load('nobody'), /no longer/);
});
