import assert from 'node:assert/strict';
import path from 'node:path';
import { test } from 'node:test';
import { parsePlaylist } from './playlistParser.ts';

test('an HLS master or media playlist is classified as a manifest, never split into segments', () => {
  const hlsMaster = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000\n1080p.m3u8\n';
  const hlsMedia = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nseg0.ts\n';
  assert.deepEqual(parsePlaylist(hlsMaster, '/v/master.m3u8'), { kind: 'manifest' });
  assert.deepEqual(parsePlaylist(hlsMedia, '/v/index.m3u8'), { kind: 'manifest' });
  assert.deepEqual(parsePlaylist('<?xml version="1.0"?><MPD></MPD>', '/v/stream.mpd'), { kind: 'manifest' });
});

test('an IPTV/music M3U playlist preserves titles, posters, EXTVLCOPT headers, inline pipe headers and KODIPROP DRM', () => {
  const m3u = `#EXTM3U
#PLAYLIST:My Channels
#EXTINF:-1 tvg-logo="https://img.example/1.png",Channel One
#EXTVLCOPT:http-referrer=https://origin.example/
#EXTVLCOPT:http-user-agent=CustomUA/1.0
#KODIPROP:inputstream.adaptive.license_type=com.widevine.alpha
#KODIPROP:inputstream.adaptive.license_key=https://lic.example/wv|Authorization=Bearer%20tok|R{SSM}|
https://cdn.example/ch1.mpd
#EXTINF:180,Track Two
#KODIPROP:inputstream.adaptive.license_type=org.w3.clearkey
#KODIPROP:inputstream.adaptive.license_key=00112233445566778899aabbccddeeff:ffeeddccbbaa99887766554433221100
https://cdn.example/ch2.mpd|Origin=https://play.example
relative/song.flac
`;
  const parsed = parsePlaylist(m3u, path.join('/music', 'list.m3u8'));
  assert.equal(parsed.kind, 'playlist');
  assert.equal(parsed.title, 'My Channels');
  assert.equal(parsed.entries.length, 3);

  assert.equal(parsed.entries[0].title, 'Channel One');
  assert.equal(parsed.entries[0].posterUrl, 'https://img.example/1.png');
  assert.deepEqual(parsed.entries[0].headers, {
    Referer: 'https://origin.example/',
    'User-Agent': 'CustomUA/1.0',
  });
  assert.deepEqual(parsed.entries[0].drm, {
    scheme: 'widevine',
    licenseUrl: 'https://lic.example/wv',
    keyRequestParameters: { Authorization: 'Bearer tok' },
  });

  assert.equal(parsed.entries[1].durationSeconds, 180);
  assert.deepEqual(parsed.entries[1].headers, { Origin: 'https://play.example' });
  assert.deepEqual(parsed.entries[1].drm, {
    scheme: 'clearkey',
    kid: '00112233445566778899aabbccddeeff',
    key: 'ffeeddccbbaa99887766554433221100',
    clearKeys: { '00112233445566778899aabbccddeeff': 'ffeeddccbbaa99887766554433221100' },
  });

  assert.equal(parsed.entries[2].target, path.resolve('/music', 'relative/song.flac'));
});

test('PLS, XSPF and ASX playlists parse ordered entries and metadata', () => {
  const pls = '[playlist]\nNumberOfEntries=2\nFile2=http://radio.example/2\nTitle2=Two\nFile1=http://radio.example/1\nTitle1=One\nLength1=120\n';
  const rPls = parsePlaylist(pls, '/tmp/station.pls');
  assert.equal(rPls.kind, 'playlist');
  assert.deepEqual(rPls.entries.map((e) => e.title), ['One', 'Two']);
  assert.equal(rPls.entries[0].durationSeconds, 120);

  const xspf = `<?xml version="1.0"?><playlist version="1" xmlns="http://xspf.org/ns/0/"><title>Mix &amp; Match</title><trackList><track><location>https://a.example/1.opus</location><title>First &amp; Only</title><creator>Artist</creator><duration>245000</duration></track></trackList></playlist>`;
  const rXspf = parsePlaylist(xspf, '/tmp/mix.xspf');
  assert.equal(rXspf.kind, 'playlist');
  assert.equal(rXspf.title, 'Mix & Match');
  assert.equal(rXspf.entries[0].title, 'First & Only');
  assert.equal(rXspf.entries[0].artist, 'Artist');
  assert.equal(rXspf.entries[0].durationSeconds, 245);

  const asx = `<ASX version="3.0"><Entry><Title>Live Stream</Title><Ref href="mms://live.example/stream" /></Entry></ASX>`;
  const rAsx = parsePlaylist(asx, '/tmp/live.asx');
  assert.equal(rAsx.kind, 'playlist');
  assert.equal(rAsx.entries[0].target, 'mms://live.example/stream');
  assert.equal(rAsx.entries[0].title, 'Live Stream');
});

test('CUE sheets resolve single-file album tracks with Red Book 75-fps start offsets', () => {
  const cue = `PERFORMER "Pink Floyd"
TITLE "Dark Side"
FILE "Album.flac" WAVE
  TRACK 01 AUDIO
    TITLE "Speak to Me"
    INDEX 01 00:00:00
  TRACK 02 AUDIO
    TITLE "Breathe"
    INDEX 01 01:07:50
`;
  const parsed = parsePlaylist(cue, path.join('/albums', 'Album.cue'));
  assert.equal(parsed.kind, 'playlist');
  assert.equal(parsed.title, 'Dark Side');
  assert.equal(parsed.entries.length, 2);
  assert.equal(parsed.entries[0].target, path.resolve('/albums', 'Album.flac'));
  assert.equal(parsed.entries[0].startSeconds, 0);
  assert.ok(Math.abs((parsed.entries[1].startSeconds ?? 0) - (67 + 50 / 75)) < 0.001);
  assert.ok(Math.abs((parsed.entries[0].durationSeconds ?? 0) - (67 + 50 / 75)) < 0.001);
  assert.equal(parsed.entries[1].artist, 'Pink Floyd');
});

test('vacuous input produces an empty playlist without throwing', () => {
  assert.deepEqual(parsePlaylist(''), { kind: 'playlist', entries: [] });
});
