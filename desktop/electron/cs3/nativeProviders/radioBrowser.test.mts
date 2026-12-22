import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { RadioBrowserProvider } from './radioBrowser.ts';

const STATIONS = [
  { stationuuid: 'a', name: '  Jazz\tOne ', url: 'http://old', url_resolved: 'http://jazz', favicon: 'j.png', tags: 'jazz,Smooth Jazz', countrycode: 'GB', language: 'english,welsh', codec: 'MP3', bitrate: 128, hls: 0 },
  { stationuuid: 'b', name: 'News', url_resolved: 'http://news.m3u8', favicon: '', tags: 'news', countrycode: 'GB', language: 'english', codec: 'UNKNOWN', bitrate: 0, hls: 1 },
];

const realFetch = globalThis.fetch;
let asked: URL[] = [];
let down: string[] = [];

beforeEach(() => {
  asked = [];
  down = [];
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input instanceof Request ? input.url : input));
    asked.push(url);
    if (down.includes(url.hostname)) return new Response('', { status: 503 });
    const tag = url.searchParams.get('tag');
    const uuid = url.pathname.split('/byuuid/')[1];
    const body = url.pathname.endsWith('countrycodes')
      ? [{ name: 'GB', stationcount: 2 }]
      : STATIONS.filter((s) => (!uuid || s.stationuuid === uuid) && (!tag || s.tags.includes(tag)));
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const searches = () => asked.filter((url) => url.pathname.endsWith('/search'));

test('a genre narrows the stations, not the genres and languages on offer', async () => {
  const page = await new RadioBrowserProvider().live({ kind: 'radio', country: 'GB', category: 'jazz', limit: 10 });
  assert.deepEqual(page.channels.map((c) => [c.name, c.language, c.posterUrl]), [['Jazz One', 'English', 'j.png']]);
  assert.deepEqual(page.categories.map((c) => c.value).sort(), ['jazz', 'news', 'smooth jazz']);
  assert.deepEqual(page.languages, [{ value: 'English', count: 2 }]);
  assert.ok(searches().every((url) => url.searchParams.get('countrycode') === 'GB'));
});

test('a name is looked for in every country, and a country with no stations is not asked for', async () => {
  const radio = new RadioBrowserProvider();
  await radio.live({ kind: 'radio', country: 'GB', text: 'jazz', limit: 10 });
  assert.equal((await radio.live({ kind: 'radio', country: 'ZZ', limit: 10 })).country, '');
  assert.ok(searches().every((url) => !url.searchParams.has('countrycode')));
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
