import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EVIDENCE_LIMIT, unexpectedResponse, refusedInProbe, unansweredSource } from './responseEvidence.ts';

const base = new URL('https://cdn.example/video/poster.jpg');
const hls = '#EXTM3U\n#EXT-X-TARGETDURATION:5\n#EXTINF:5,\n0.ts\n#EXT-X-ENDLIST';
const dash = '<MPD><Period><AdaptationSet mimeType="video/mp4"><SegmentTemplate media="video-$Number$.m4s" initialization="init.mp4"/><Representation id="1" codecs="avc1.4d401e"/></AdaptationSet></Period></MPD>';

async function evidence(input: string) {
  const result = await unexpectedResponse(Buffer.from(input).subarray(0, 512), new Response(input).body!, base);
  if (!result) return null;
  return 'transport' in result ? result.transport : result.failure.kind;
}

test('binary bodies pass through intact, even when they contain manifest tags', async () => {
  assert.equal(await evidence(''), null);
  const bytes = Buffer.from('binary\0#EXTM3U\n<MPD>');
  const body = new Response(bytes).body!;
  assert.equal(await unexpectedResponse(bytes, body, base), null);
  assert.deepEqual(Buffer.from(await new Response(body).arrayBuffer()), bytes);
});

test('only structurally plausible, bounded media playlists are promoted', async () => {
  assert.equal(await evidence(hls), 'hls');
  assert.equal(await evidence('\uFEFF' + hls), 'hls');
  assert.equal(await evidence('#EXTM3U'), 'invalid-manifest');
  assert.equal(await evidence(hls.replace('0.ts', '')), 'invalid-manifest');
  assert.equal(await evidence(hls + ' '.repeat(EVIDENCE_LIMIT)), 'unsupported-manifest');
  for (const uri of ['poster.jpg', 'file:///etc/video', '//another.example/segment', 'http://127.0.0.1/']) {
    assert.equal(await evidence(hls.replace('0.ts', uri)), 'unsupported-manifest');
  }
  assert.equal(await evidence(hls.replace('#EXTINF', '#EXT-X-KEY:METHOD=UNKNOWN,URI="key"\n#EXTINF')), 'unsupported-manifest');
});

test('opaque masters require bounded, same-origin variants and declared rendition groups', async () => {
  const media = '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",URI="audio/list"';
  const variant = '#EXT-X-STREAM-INF:BANDWIDTH=700000,CODECS="avc1.42E01E,mp4a.40.2",AUDIO="a"\nvideo/list';
  const master = ['#EXTM3U', media, variant].join('\n');
  assert.equal(await evidence(master), 'hls');
  assert.equal(await evidence(JSON.stringify({ playlist: master })), 'hls');
  for (const bad of [
    master.replace('audio/list', '//other.test/a'), master.replace('video/list', 'poster.jpg'),
    master.replace('URI=', 'URI="bad",URI='), master.replace('URI=', 'X-URI='),
    master.replace('AUDIO="a"', 'AUDIO="missing"'), master.replace('700000', '0'),
    master.replace('video/list', ''), master + '\n' + variant,
    master + '\n#EXT-X-SESSION-KEY:METHOD=AES-128,URI="key"', master + '\n#EXTINF:6,\nx.ts',
    master + Array.from({ length: 65 }, (_, i) => '\n' + variant + i).join(''),
  ]) assert.match(String(await evidence(bad)), /^(?:unsupported|invalid)-manifest$/);
});

test('DASH requires a valid MPD, relative templates and no undeclared authority', async () => {
  assert.equal(await evidence(dash), 'dash');
  assert.equal(await evidence('<?xml version="1.0"?><error/>'), 'invalid-manifest');
  assert.equal(await evidence(dash.replace('</Period>', '')), 'invalid-manifest');
  assert.equal(await evidence(dash.replace('video-$Number$', 'https://another.example/$Number$')), 'unsupported-manifest');
  assert.equal(await evidence(dash.replace('<Period>', '<Period><ContentProtection/>')), 'unsupported-manifest');
  assert.equal(await evidence('<!DOCTYPE MPD>' + dash), 'unsupported-manifest');
});

test('the body distinguishes a sign-in page from a damaged stream', async () => {
  assert.equal(await evidence('<html><body>Sign in to watch</body></html>'), 'login');
});

test('an inline envelope delegates to the same bounded HLS and DASH validators', async () => {
  assert.equal(await evidence(JSON.stringify({ manifest: hls })), 'hls');
  assert.equal(await evidence(JSON.stringify({ data: { type: 'dash', manifest: dash } })), 'dash');
  assert.equal(await evidence(JSON.stringify({ type: 'hls', playlist: hls })), 'hls');
  const live = hls.replace('#EXT-X-ENDLIST', '#EXT-X-DISCONTINUITY\n#EXTINF:5,\nnext.ts');
  assert.equal(await evidence(JSON.stringify({ manifest: live })), 'hls');
  for (const manifest of [hls.replace('0.ts', 'https://other.example/a'), hls.replace('0.ts', base.href),
    dash.replace('<Period>', '<Period><ContentProtection/>'), hls.replace('0.ts', 'file:///media')]) {
    assert.equal(await evidence(JSON.stringify({ manifest })), 'unsupported-manifest');
  }
});

test('envelopes cannot supply executable instructions, redirect targets, duplicates or protection overrides', async () => {
  const quoted = JSON.stringify(hls);
  for (const raw of [
    JSON.stringify({ url: 'http://127.0.0.1/' }), JSON.stringify({ manifest: hls, headers: { Cookie: 'private' } }),
    JSON.stringify({ manifest: hls, drm: true }), JSON.stringify({ manifest: hls, type: 'dash' }),
    JSON.stringify({ playlist: hls, manifest: hls }), JSON.stringify({ manifest: hls, script: 'code' }),
    JSON.stringify({ manifest: JSON.stringify({ manifest: hls }) }),
    '{"manifest":false,"manifest":' + quoted + '}',
    '{"__proto__":{},"manifest":' + quoted + '}',
    '{"data":'.repeat(1000) + '{"manifest":' + quoted + '}' + '}'.repeat(1000),
    '{"data":[' + quoted + ']}', '{"manifest":' + quoted + '} trailing junk',
    JSON.stringify({ manifest: hls + ' '.repeat(EVIDENCE_LIMIT) }),
  ]) assert.match(String(await evidence(raw)), /^(unsupported|invalid)-manifest$/);
});

test('a refusal ffprobe named through our proxy is the answer; anything else is asked about', () => {
  const said = (error: string) => refusedInProbe(error)?.status;
  assert.equal(said('http://127.0.0.1:62046/stream/ab: Server returned 403 Forbidden (access denied)'), 403);
  assert.match(refusedInProbe('http://127.0.0.1:1/stream/ab: Server returned 404 Not Found')!.reason, /no longer exists/);
  // Another client may be let in where ffprobe was not, and these codes do not say which.
  assert.equal(said('http://cdn.example/a.m3u8: Server returned 403 Forbidden (access denied)'), undefined);
  assert.equal(said('http://127.0.0.1:1/stream/ab: Server returned 5XX Server Error reply'), undefined);
  assert.equal(said('http://127.0.0.1:1/stream/ab: Server returned 4XX Client Error, but not one of 40{0,1,3,4}'), undefined);
  assert.equal(refusedInProbe(undefined), null);
});

test('a torrent that has not sent its first piece is slow, not gone', () => {
  assert.equal(unansweredSource('http://127.0.0.1:6123/webtorrent/ab12/cafe/Film.mkv', 'timed out').dead, false);
  // A link through the media proxy, or straight to a host, still moves on.
  for (const url of ['http://127.0.0.1:6123/stream/ab12', 'https://cdn.example/webtorrent/film.mkv']) {
    assert.deepEqual(unansweredSource(url, 'timed out'), { dead: true, reason: 'The source could not be reached: timed out' });
  }
});
