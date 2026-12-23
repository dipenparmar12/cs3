import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { addPlaylist, findChannel, joinChannels } from './iptvIndex.ts';
import { IptvOrgProvider } from './iptvOrg.ts';

const stream = (channel: string, feed: string | null, url: string, labels: string[] = []) => ({ channel, feed, url, labels });

const rows = joinChannels(
  [
    { id: 'F24.fr', name: 'France 24', country: 'FR', categories: ['news'] },
    { id: 'One.uk', name: 'One', country: 'UK' },
    { id: 'Gone.uk', name: 'Gone', closed: '2020-01-01' },
    { id: 'Silent.uk', name: 'Silent' },
  ],
  [
    { channel: 'F24.fr', id: 'Arabic', languages: ['ara'] },
    { channel: 'F24.fr', id: 'French', is_main: true, languages: ['fra'] },
    { channel: 'One.uk', id: 'SD', is_main: true, languages: ['eng'] },
  ],
  [
    { channel: 'F24.fr', feed: 'Arabic', in_use: true, url: 'arabic.png' },
    { channel: 'F24.fr', feed: null, in_use: false, url: 'retired.png' },
    { channel: 'F24.fr', feed: null, in_use: true, url: 'channel.png' },
  ],
  [
    stream('F24.fr', 'Arabic', 'ar'),
    stream('F24.fr', 'French', 'fr'),
    stream('F24.fr', null, 'unnamed'),
    { ...stream('F24.fr', null, 'sharp'), quality: '1080p' },
    stream('One.uk', 'SD', 'blocked', ['Geo-blocked']),
    stream('One.uk', 'SD', 'sometimes', ['Not 24/7']),
    stream('One.uk', 'SD', 'open.mpd'),
    stream('One.uk', 'SD', 'open'),
    stream('Gone.uk', null, 'dead'),
  ]
);

test('a channel is one row per language, its own language first', () => {
  assert.deepEqual(
    rows.map((r) => [r.id, r.name, r.language, r.streams.map((s) => s.url)]),
    [
      ['F24.fr@fra', 'France 24 (French)', 'fra', ['sharp', 'fr', 'unnamed']],
      ['F24.fr@ara', 'France 24 (Arabic)', 'ara', ['ar']],
      ['One.uk', 'One', 'eng', ['open', 'open.mpd', 'sometimes', 'blocked']],
    ]
  );
});

test('a row shows its own feed’s logo, then the channel’s current one', () => {
  assert.deepEqual(rows.map((r) => r.logo), ['channel.png', 'arabic.png', undefined]);
});

test('a link saved before the split opens the channel’s own language', () => {
  assert.equal(findChannel(rows, 'F24.fr')?.id, 'F24.fr@fra');
  assert.equal(findChannel(rows, 'F24.fr@ara')?.id, 'F24.fr@ara');
  assert.equal(findChannel(rows, 'F24.fr@deu')?.id, 'F24.fr@fra');
  assert.equal(findChannel(rows, 'Nobody.uk'), undefined);
});

test('one abandoned search does not cancel the list for another, and the next start reads it from disk', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'iptv-'));
  const realFetch = globalThis.fetch;
  let asked = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    asked++;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const url = String(input);
    const body = url.includes('channels.json')
      ? [{ id: 'One.uk', name: 'One' }]
      : url.includes('streams.json')
        ? [{ channel: 'One.uk', url: 'https://example.org/one.m3u8' }]
        : [];
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try {
    const options = { adultAllowed: () => false, directory };
    const provider = new IptvOrgProvider(options);
    const abandoned = new AbortController();
    const first = provider.search('one', abandoned.signal);
    const second = provider.search('one', new AbortController().signal);
    abandoned.abort(new Error('typed on'));
    await assert.rejects(first, /typed on/);
    assert.equal((await second).length, 1);
    assert.equal(asked, 6);

    await new Promise((resolve) => setTimeout(resolve, 20));
    const again = new IptvOrgProvider(options);
    assert.equal((await again.search('one', new AbortController().signal)).length, 1);
    assert.equal(asked, 6);
  } finally {
    globalThis.fetch = realFetch;
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('a second list adds addresses and channels, never one that was taken down', () => {
  const list = joinChannels([{ id: 'Rai1.it', name: 'Rai 1', country: 'IT' }, { id: 'One.de', name: 'ONE', country: 'DE' }], [], [], [
    { channel: 'Rai1.it', url: 'https://a/rai1.m3u8' }, { channel: 'One.de', url: 'https://a/one.m3u8' },
  ]);
  const entry = (name: string, url: string, country = 'IT', guideId?: string) => ({ name, url, country, guideId, groups: [] });
  addPlaylist(list, [
    entry('Rai Uno Ⓖ', 'https://b/rai1.m3u8', 'IT', 'Rai1.it@SD'),
    entry('One', 'https://b/one.m3u8', 'GB'),
    entry('RAI 1 Ⓢ', 'https://a/rai1.m3u8'),
    entry('Tele Golfo Ⓢ', 'https://b/golfo.m3u8'),
    entry('Tele Golfo', 'https://c/golfo.m3u8'),
    entry('Taken Down', 'https://b/taken.m3u8', 'IT', 'Taken.it'),
    entry('On a video site', 'https://www.youtube.com/watch?v=1'),
    entry('Nowhere', 'https://b/nowhere.m3u8', ''),
  ], new Set(['taken.it']));
  assert.deepEqual(list.map((row) => [row.name, row.country, row.streams.length]), [
    ['Rai 1', 'IT', 2], ['ONE', 'DE', 1], ['One', 'GB', 1], ['Tele Golfo', 'IT', 2],
  ]);
  assert.equal(list[0]!.streams[0]!.url, 'https://a/rai1.m3u8', 'its own address stays first');
  assert.equal(new Set(list.map((row) => row.id)).size, 4);
});
