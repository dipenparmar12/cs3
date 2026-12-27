import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, test } from 'node:test';
import { gzipSync } from 'node:zlib';
import { nowAndNext } from '../../../src/components/live/programmes.ts';
import { downloadGuide, guideTime, readGuide } from './tvGuide.ts';
import { PlaylistProvider } from './yourChannels.ts';

const HOUR = 3_600_000;
const stamp = (at: number) => `${new Date(at).toISOString().replace(/[-:T]/g, '').slice(0, 14)} +0000`;
const programme = (channel: string, from: number, to: number, title: string) =>
  `<programme start="${stamp(from)}" stop="${stamp(to)}" channel="${channel}">\n<title lang="en">${title}</title><desc>x</desc></programme>`;
const now = Math.floor(Date.now() / 1000) * 1000;
const XML = `<?xml version="1.0"?><tv><channel id="One.uk"><display-name>One</display-name></channel>${[
  programme('One.uk', now + HOUR, now + 2 * HOUR, 'Caf&#233; &amp; Friends'),
  programme('One.uk', now - HOUR, now + HOUR, '<![CDATA[News <live>]]>'),
  programme('One.uk', now - 3 * HOUR, now - HOUR, 'Over'),
  programme('One.uk', now + 60 * HOUR, now + 61 * HOUR, 'Too far'),
  programme('Two.uk', now - HOUR, now + HOUR, 'Not asked for'),
].join('\n')}</tv>`;

async function* inPieces(text: string, size: number) {
  const bytes = Buffer.from(text);
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
}

test('a guide is read in pieces: what is on and coming, for the channels asked for, in order', async () => {
  for (const size of [7, 100_000]) {
    const guide = await readGuide(inPieces(XML, size), new Set(['one.uk']), now);
    assert.deepEqual(Object.keys(guide), ['one.uk']);
    assert.deepEqual(guide['one.uk']!.map((p) => p.title), ['News <live>', 'Café & Friends']);
  }
});

test('guide times carry their offset', () => {
  assert.equal(guideTime('20261222183000 +0530'), Date.UTC(2026, 11, 22, 13, 0));
  assert.equal(guideTime('20261222183000 -0100'), Date.UTC(2026, 11, 22, 19, 30));
  assert.equal(guideTime('202612221830'), Date.UTC(2026, 11, 22, 18, 30));
  assert.ok(Number.isNaN(guideTime('soon')));
});

test('what is on now changes with the clock; a gap shows only what is next', () => {
  const a = { title: 'A', start: 0, stop: 10 };
  const b = { title: 'B', start: 20, stop: 30 };
  assert.deepEqual(nowAndNext([a, b], 5), { on: a, next: b });
  assert.deepEqual(nowAndNext([a, b], 15), { on: undefined, next: b });
  assert.deepEqual(nowAndNext([a, b], 20), { on: b, next: undefined });
  assert.deepEqual(nowAndNext(undefined, 5), { on: undefined, next: undefined });
});

let server: http.Server;
let base = '';
let asked = 0;
before(async () => {
  server = http.createServer((request, response) => {
    if (request.url === '/guide.xml.gz') return void response.end(gzipSync(XML));
    if (request.url === '/broken.xml') return void (asked++, response.writeHead(500).end());
    response.end(
      `#EXTM3U url-tvg="${base}/${request.url === '/a.m3u' ? 'guide.xml.gz' : 'broken.xml'}"\n#EXTINF:-1 tvg-id="ONE.uk",One\nhttp://h/1\n#EXTINF:-1,Other\nhttp://h/2`
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => void server.close());

const page = async (provider: PlaylistProvider) => provider.withGuide([...(await provider.channels(new AbortController().signal))]);

test('a packed guide reaches its channel', async () => {
  assert.equal((await downloadGuide(`${base}/guide.xml.gz`, new Set(['one.uk'])))['one.uk']!.length, 2);
  const { rows: channels } = await page(new PlaylistProvider({ localId: 'playlist:a', name: 'A', source: `${base}/a.m3u`, addedAt: 0 }));
  assert.deepEqual(channels.map((c) => c.programmes?.[0]?.title), ['News <live>', undefined]);
});

test('a guide that fails leaves the channels, and is not asked for again at once', async () => {
  const provider = new PlaylistProvider({ localId: 'playlist:b', name: 'B', source: `${base}/b.m3u`, addedAt: 0 });
  for (let i = 0; i < 3; i++) {
    const answer = await page(provider);
    assert.equal(answer.rows.length, 2);
    assert.ok(!answer.pending);
  }
  assert.equal(asked, 1);
});

test('the guide view gets only channels the guide knows, the same rows until something changes', async () => {
  const provider = new PlaylistProvider({ localId: 'playlist:c', name: 'C', source: `${base}/a.m3u`, addedAt: 0 });
  const signal = new AbortController().signal;
  await provider.guideRows(signal);
  assert.equal(provider.namesGuide, true);
  const { rows } = await provider.guideRows(signal);
  assert.deepEqual(rows.map((r) => [r.name, r.programmes!.length]), [['One', 2]]);
  assert.equal((await provider.guideRows(signal)).rows, rows, 'a new array would make every page a new list');
});
