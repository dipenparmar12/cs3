import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { isStreamAddress } from '../../media/networkStream.ts';
import { nameOfAddress, parseChannelPlaylist } from './channelPlaylist.ts';
import { PlaylistProvider, playlistName, readPlaylist, StreamAddressProvider } from './yourChannels.ts';

const LIST = `\uFEFF#EXTM3U x-tvg-url="http://guide/a.xml,http://guide/b.xml"\r
#PLAYLIST:Home\r
#EXTINF:-1 tvg-id="one.uk" tvg-logo="http://l/1.png" tvg-country="gb" tvg-language="English;Welsh" group-title="News;Late, Night",One, the first\r
#EXTVLCOPT:http-user-agent=VLC/3\r
#EXTVLCOPT:http-referrer=http://site/\r
http://host/one.m3u8\r
#EXTINF:-1,Camera\r
#EXTGRP:Garden\r
rtsp://user:secret@10.0.0.5/stream1\r
#EXTINF:-1,One, the first\r
http://host/one-b.ts|User-Agent=Box&Referer=http%3A%2F%2Fb%2F\r
#EXTINF:-1,Not allowed\r
file:///C:/secret.txt\r
#EXTINF:-1,A film\r
http://host/film.mkv\r
`;

test('a playlist gives names, groups, logos, headers and its guide', () => {
  const playlist = parseChannelPlaylist(LIST)!;
  assert.equal(playlist.name, 'Home');
  assert.equal(playlist.guide, 'http://guide/a.xml');
  assert.deepEqual(playlist.entries.map((e) => e.name), ['One, the first', 'Camera', 'One, the first', 'A film']);
  assert.deepEqual(playlist.entries[0], {
    name: 'One, the first',
    url: 'http://host/one.m3u8',
    logo: 'http://l/1.png',
    groups: ['News', 'Late, Night'],
    language: 'English',
    country: 'GB',
    guideId: 'one.uk',
    headers: { 'User-Agent': 'VLC/3', Referer: 'http://site/' },
  });
  assert.deepEqual(playlist.entries[1]!.groups, ['Garden']);
  assert.equal(playlist.entries[1]!.headers, undefined);
  assert.deepEqual(playlist.entries[2]!.headers, { 'User-Agent': 'Box', Referer: 'http://b/' });
  assert.equal(playlist.entries[2]!.url, 'http://host/one-b.ts');
});

test('PLS and a bare list are read; a stream’s own playlist and a page are not lists', () => {
  assert.deepEqual(
    parseChannelPlaylist('[playlist]\nFile1=http://r/1\nTitle1=Radio\nFile2=http://r/2\nLength1=-1')!.entries.map((e) => e.name),
    ['Radio', 'r / 2']
  );
  assert.equal(parseChannelPlaylist('http://r/1\nhttp://r/2')!.entries.length, 2);
  assert.equal(parseChannelPlaylist('#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\nhttp://h/a.ts'), null);
  assert.equal(parseChannelPlaylist('<!doctype html><a href="http://h/">'), null);
  assert.equal(parseChannelPlaylist(''), null);
});

test('only stream addresses are accepted, and a name never shows a password', () => {
  for (const url of ['http://h/a', 'https://h', 'rtsp://h/1', 'rtmps://h/a', 'srt://h:9', 'udp://@239.0.0.1:1234', 'mms://h/a']) {
    assert.ok(isStreamAddress(url), url);
  }
  for (const url of ['file:///c:/x', 'C:\\x.m3u', 'av://lavfi:testsrc', 'edl://x', 'javascript:1', 'rtsp://h/a\nfile:///x']) {
    assert.ok(!isStreamAddress(url), url);
  }
  assert.equal(nameOfAddress('rtsp://user:secret@10.0.0.5/live/stream1'), '10.0.0.5 / stream1');
});

let server: http.Server;
let base = '';
let directory = '';
before(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-playlist-'));
  server = http.createServer((request, response) => {
    if (request.url === '/list.m3u') return void response.end(LIST);
    if (request.url === '/gone') return void response.writeHead(404).end();
    // A station: sound without an end.
    const timer = setInterval(() => response.write(Buffer.alloc(8192, 0xff)), 5);
    response.on('close', () => clearInterval(timer));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(directory, { recursive: true, force: true });
});

test('an address is told from a list without reading a stream that never ends', async () => {
  assert.equal(await readPlaylist(`${base}/radio`), null);
  assert.equal((await readPlaylist(`${base}/list.m3u`))!.entries.length, 4);
  await assert.rejects(readPlaylist(`${base}/gone`), /404/);
  const file = path.join(directory, 'home.m3u');
  fs.writeFileSync(file, LIST);
  assert.equal((await readPlaylist(file))!.entries.length, 4);
  assert.equal(playlistName({ entries: [] }, file), 'home');
  assert.equal(playlistName({ entries: [] }, 'http://tv.example/get/uk.m3u?token=x'), 'uk (tv.example)');
});

test('a channel named twice is one channel with two streams', async () => {
  const provider = new PlaylistProvider({ localId: 'playlist:1', name: 'Home', source: `${base}/list.m3u`, addedAt: 0 });
  const signal = new AbortController().signal;
  const channels = await provider.channels(signal);
  assert.deepEqual(channels.map((c) => c.name).sort(), ['A film', 'Camera', 'One, the first']);
  assert.deepEqual(channels.find((c) => c.name.startsWith('One'))!.categories, ['news', 'Late, Night']);
  assert.equal(await provider.channels(signal), channels, 'the same list is the same array');
  assert.deepEqual((await provider.search('CAM', signal)).map((c) => c.name), ['Camera']);
  assert.deepEqual((await provider.loadLinks('One, the first')).map((l) => [l.url, l.linkType]), [
    ['http://host/one.m3u8', 'M3U8'],
    ['http://host/one-b.ts', 'VIDEO'],
  ]);
  assert.equal((await provider.load('Camera')).isLive, true);
  assert.equal((await provider.load('A film')).isLive, false);
  await assert.rejects(provider.load('Two'), /no longer in Home/);
});

test('an address opened once can be opened again from history', async () => {
  const provider = new StreamAddressProvider();
  const channel = provider.channel({ name: 'Cam', url: 'rtsp://h/1', groups: [] });
  const handle = decodeURIComponent(channel.url.split('/').pop()!);
  assert.equal((await provider.loadLinks(handle))[0]!.url, 'rtsp://h/1');
  await assert.rejects(provider.loadLinks(JSON.stringify(['file:///c:/x', 'x'])), /not the address/);
});
