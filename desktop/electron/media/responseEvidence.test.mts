import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EVIDENCE_LIMIT, unexpectedResponse } from './responseEvidence.ts';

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
