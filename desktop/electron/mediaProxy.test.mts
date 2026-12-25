/**
 * The proxy's manifest handling, against a stubbed origin.
 *
 *   bun run test:proxy
 *   node --experimental-strip-types electron/mediaProxy.test.mts
 *
 * This module earns tests because its failures are silent and are attributed to
 * the wrong thing. A DASH manifest served unmodified from loopback produces a
 * player asking this proxy for segment paths it has no route for — every segment
 * 404s, and the report that comes back is "the provider is broken". Nothing in
 * the manifest, the network log or the player says the rewriting is what went
 * wrong.
 *
 * The *origin* is a stub rather than a real server, and that is deliberate: a
 * real one would have to listen on 127.0.0.1, and `wrap` returns loopback URLs
 * untouched by design — so a socket-backed origin tests nothing, which is a
 * mistake worth only making once. Requests to the proxy itself are real HTTP.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { MediaProxy } from './mediaProxy.ts'
import { SourceLease } from './media/sourceLease.ts'
import { FRONT_ONLY_HEADER } from './media/mediaInspector.ts'

const MPD_RELATIVE = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static">
 <Period>
  <AdaptationSet mimeType="video/mp4">
   <Representation id="0" bandwidth="800000">
    <SegmentTemplate media="chunk-$RepresentationID$-$Number%05d$.m4s" initialization="init-$RepresentationID$.m4s" startNumber="1"/>
   </Representation>
  </AdaptationSet>
 </Period>
</MPD>`

const MPD_WITH_BASE = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
 <BaseURL>https://cdn.origin.test/v1/</BaseURL>
 <Period><AdaptationSet><Representation>
  <SegmentTemplate media="seg-$Number$.m4s" initialization="init.m4s"/>
 </Representation></AdaptationSet></Period>
</MPD>`

const MPD_ABSOLUTE = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
 <Period><AdaptationSet><Representation>
  <SegmentTemplate media="https://cdn.origin.test/abs/seg-$Number$.m4s" initialization="https://cdn.origin.test/abs/init.m4s"/>
 </Representation></AdaptationSet></Period>
</MPD>`

const MPD_FILE_BASE = `<?xml version="1.0"?>
<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">
 <Period><AdaptationSet><Representation id="v1">
  <BaseURL>video_1080_h265.mp4?exp=123&amp;sig=abc%2Bdef</BaseURL>
  <SegmentBase indexRange="800-1500"><Initialization range="0-799"/></SegmentBase>
 </Representation></AdaptationSet></Period>
</MPD>`

const HLS_PLAYLIST = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="key.bin"
#EXTINF:6.0,
seg1.ts
`

/**
 * An MPEG-TS segment the way Castle TV's CDN serves it: three aligned packets,
 * each opening with the sync byte, carrying 0x0A bytes and bytes above 0x7F —
 * the two things that make a body die if it is ever treated as text.
 */
const TS_SEGMENT = (() => {
  const bytes = new Uint8Array(188 * 6)
  for (let packet = 0; packet < 6; packet++) {
    bytes[packet * 188] = 0x47
    for (let i = 1; i < 188; i++) bytes[packet * 188 + i] = (packet * 188 + i) % 251
    bytes[packet * 188 + 40] = 0x0a // a newline where a text splitter would cut
  }
  return bytes
})()

/** What the stub origin was asked for, in order. */
const seen: Array<{ url: string; referer?: string }> = []

const bodies: Record<
  string,
  { body?: string; bytes?: Uint8Array; type?: string; length?: boolean }
> = {
  'https://cdn.origin.test/rel.mpd': { body: MPD_RELATIVE, type: 'application/dash+xml' },
  'https://cdn.origin.test/base.mpd': {
    body: MPD_WITH_BASE,
    type: 'application/octet-stream',
    length: true,
  },
  'https://cdn.origin.test/abs.mpd': { body: MPD_ABSOLUTE, type: 'application/dash+xml' },
  'https://cdn.origin.test/dash/index_web.mpd': {
    body: MPD_FILE_BASE,
    type: 'application/dash+xml',
  },
  'https://cdn.origin.test/noext': {
    body: MPD_RELATIVE,
    type: 'application/octet-stream',
    length: true,
  },
  'https://cdn.origin.test/subtitled.mpd': {
    body: '<?xml version="1.0"?><MPD><Period><AdaptationSet contentType="text"><Representation id="0" mimeType="text/vtt"><BaseURL>s-en.webvtt</BaseURL></Representation></AdaptationSet></Period></MPD>',
    type: 'application/dash+xml',
  },
  'https://cdn.origin.test/protected.m3u8': {
    body: '#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",URI="data:text/plain;base64,AAAA"\n#EXT-X-KEY:METHOD=SAMPLE-AES,KEYFORMAT="com.apple.streamingkeydelivery",URI="skd://asset"\n#EXTINF:6,\ns1.mp4\n',
    type: 'application/vnd.apple.mpegurl',
  },
  'https://cdn.origin.test/list.m3u8': {
    body: HLS_PLAYLIST,
    type: 'application/vnd.apple.mpegurl',
  },
  // Castle TV's shape, measured 2026-09-30 on img.klnwm.com: the playlist and
  // every segment live under `/hls/`, segments are named `.jpg` and served as
  // image/jpeg. A URL test that matches `/hls/` classifies every one of them
  // as a playlist.
  'https://img.origin.test/hls/abc123/720/index.m3u8': {
    body: '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6.0,\nhttps://img.origin.test/hls/abc123/720/s_0.jpg?t=1\n#EXTINF:6.0,\nhttps://img.origin.test/hls/abc123/720/s_1.jpg?t=1\n#EXT-X-ENDLIST\n',
    type: 'application/vnd.apple.mpegurl',
  },
  'https://img.origin.test/hls/abc123/720/s_0.jpg?t=1': {
    bytes: TS_SEGMENT,
    type: 'image/jpeg',
    length: true,
  },
  'https://img.origin.test/hls/abc123/720/s_1.jpg?t=1': {
    bytes: TS_SEGMENT,
    type: 'image/jpeg',
    length: true,
  },
  // A playlist whose origin will not say what it is; only the body can.
  'https://cdn.origin.test/octet.m3u8': {
    body: HLS_PLAYLIST,
    type: 'application/octet-stream',
    length: true,
  },
}

/**
 * The two shapes a real origin takes when handed a `Range`, as measured.
 *
 * `honours` is an ordinary CDN. `ignores` is `video-downloads.googleusercontent.com`
 * — the GDFlix "Instant Download" link — which answers **200 with the whole file
 * from byte zero** no matter what was asked for, and never sends `Accept-Ranges`.
 * Nothing in its reply says the range was refused; it simply is not there.
 */
const ENDLESS = 'https://cdn.origin.test/endless.mkv'
const FLAKY = 'https://cdn.origin.test/flaky.mkv'
const flaky = { calls: 0 }
/** What the endless body did, so a test can see the transfer actually stop. */
const endless = { pulls: 0, cancelled: false, aborted: false }

const RANGE_HONOURING = 'https://cdn.origin.test/seekable.mkv'
const RANGE_IGNORING = 'https://cdn.origin.test/unseekable.mkv'
const MATROSKA = 'https://cdn.origin.test/film-by-its-bytes'
const FILE_SIZE = 1_000_000

const stubFetch = (async (
  url: string,
  init?: { headers?: Record<string, string>; signal?: AbortSignal },
) => {
  seen.push({ url, referer: init?.headers?.Referer ?? init?.headers?.referer })

  if (url === ENDLESS) {
    // A film-sized body that never ends on its own, the way a 3.24 GB link does
    // not. `pull` is only called while something is still reading.
    init?.signal?.addEventListener('abort', () => {
      endless.aborted = true
    })
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        endless.pulls++
        controller.enqueue(new Uint8Array(64 * 1024))
      },
      cancel() {
        endless.cancelled = true
      },
    })
    return new Response(body, {
      status: 200,
      headers: new Headers({ 'Content-Type': 'video/x-matroska', 'Content-Length': String(5e9) }),
    })
  }

  if (url === FLAKY) {
    // Answers the first range, then throttles — the workers.dev mirror shape.
    flaky.calls++
    if (flaky.calls === 1) {
      return new Response('OK', {
        status: 206,
        headers: new Headers({
          'Content-Type': 'video/x-matroska',
          'Content-Length': '2',
          'Content-Range': 'bytes 0-1/1000000',
        }),
      })
    }
    return new Response('denied', { status: 403, headers: new Headers({ 'Content-Length': '6' }) })
  }

  if (url === MATROSKA) {
    return new Response(Buffer.from('\x1a\x45\xdf\xa3FILM', 'latin1'), { status: 206, headers: new Headers({ 'Content-Length': '8', 'Content-Range': 'bytes 0-7/8' }) })
  }

  if (url === RANGE_HONOURING || url === RANGE_IGNORING) {
    const asked = /bytes=(\d+)-/.exec(init?.headers?.Range ?? '')?.[1]
    const headers = new Headers({ 'Content-Type': 'video/x-matroska' })
    if (url === RANGE_IGNORING || asked === undefined) {
      // Whole file from zero, no Accept-Ranges — the header is simply ignored.
      // Content-Length matches the body so the client is not left waiting; the
      // sniff path is skipped anyway, because these requests carry a Range.
      headers.set('Content-Length', String(Buffer.byteLength('BODY-FROM-ZERO')))
      return new Response('BODY-FROM-ZERO', { status: 200, headers })
    }
    // Note: no `Accept-Ranges` here either. The gdflix workers.dev mirrors
    // answer 206 with a Content-Range and omit it, so a client reading only
    // that header concludes it cannot seek a source that seeks perfectly.
    headers.set('Content-Range', `bytes ${asked}-${FILE_SIZE - 1}/${FILE_SIZE}`)
    headers.set('Content-Length', String(Buffer.byteLength('BODY-FROM-OFFSET')))
    return new Response('BODY-FROM-OFFSET', { status: 206, headers })
  }

  const entry = bodies[url]
  const body = entry?.bytes ?? entry?.body ?? 'SEGMENT'
  const headers = new Headers({ 'Content-Type': entry?.type ?? 'video/mp4' })
  const length = typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength
  if (entry?.length || !entry) headers.set('Content-Length', String(length))
  return new Response(body, { status: 200, headers })
}) as never

const proxy = new MediaProxy(stubFetch)

const tests: Array<[string, () => Promise<void>]> = []
const test = (name: string, fn: () => Promise<void>) => tests.push([name, fn])

const baseUrlIn = (text: string): string => {
  const match = /<BaseURL>([^<]+)<\/BaseURL>/.exec(text)
  assert.ok(match, `no BaseURL in:\n${text}`)
  return match![1]
}

// --- DASH ------------------------------------------------------------------

test('a manifest with no BaseURL is given one pointing at the proxy', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/rel.mpd', {
    Referer: 'https://provider.test/',
  })
  const text = await (await fetch(wrapped)).text()
  assert.match(baseUrlIn(text), /^http:\/\/127\.0\.0\.1:\d+\/base\/[0-9a-f]{32}\/$/)
})

test('segment templates keep their placeholders — the player expands them', async () => {
  // This is why DASH needs a *directory* route where HLS did not: there is no
  // list of segment URLs to rewrite, only a base to redirect.
  const wrapped = await proxy.wrap('https://cdn.origin.test/rel.mpd', {})
  const text = await (await fetch(wrapped)).text()
  assert.match(text, /media="chunk-\$RepresentationID\$-\$Number%05d\$\.m4s"/)
})

test('a segment fetched through that base reaches the origin with the Referer', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/rel.mpd', {
    Referer: 'https://provider.test/',
  })
  const text = await (await fetch(wrapped)).text()
  seen.length = 0

  const segment = await fetch(`${baseUrlIn(text)}chunk-0-00001.m4s`)
  assert.equal(await segment.text(), 'SEGMENT')
  assert.equal(seen.at(-1)?.url, 'https://cdn.origin.test/chunk-0-00001.m4s')
  assert.equal(seen.at(-1)?.referer, 'https://provider.test/')
})

test('an existing BaseURL is replaced, not added to', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/base.mpd', {})
  const text = await (await fetch(wrapped)).text()
  assert.equal((text.match(/<BaseURL>/g) ?? []).length, 1)
  assert.doesNotMatch(text, /<BaseURL>https:\/\/cdn\.origin\.test/)
})

test('the replaced BaseURL still points at what it originally named', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/base.mpd', {})
  const text = await (await fetch(wrapped)).text()
  seen.length = 0
  await fetch(`${baseUrlIn(text)}seg-1.m4s`)
  // The manifest's own BaseURL was `/v1/`, so the segment lives under it.
  assert.equal(seen.at(-1)?.url, 'https://cdn.origin.test/v1/seg-1.m4s')
})

test('absolute segment URLs are rewritten, keeping the filename intact', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/abs.mpd', {})
  const text = await (await fetch(wrapped)).text()
  assert.doesNotMatch(text, /media="https:\/\/cdn\.origin\.test/)
  assert.match(text, /media="http:\/\/127\.0\.0\.1:\d+\/base\/[0-9a-f]{32}\/seg-\$Number\$\.m4s"/)
})

test('a manifest with no extension and no content type is recognised by its body', async () => {
  // Providers serve `.mpd` documents as octet-stream from extensionless URLs
  // routinely. The URL cannot answer this; the first bytes can.
  const wrapped = await proxy.wrap('https://cdn.origin.test/noext', {})
  const response = await fetch(wrapped)
  assert.equal(response.headers.get('content-type'), 'application/dash+xml')
  assert.match(await response.text(), /<BaseURL>http:\/\/127\.0\.0\.1/)
})

test('a directory route cannot be walked out of', async () => {
  // The suffix arrives from the renderer. Without the containment check a
  // directory route becomes the arbitrary-URL fetcher `wrap` deliberately is.
  const wrapped = await proxy.wrap('https://cdn.origin.test/rel.mpd', {})
  const text = await (await fetch(wrapped)).text()
  const escaped = await fetch(`${baseUrlIn(text)}../../secret`)
  assert.equal(escaped.status, 404)
})

test('one directory route is minted per base, not one per segment', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/rel.mpd', {})
  const base = baseUrlIn(await (await fetch(wrapped)).text())
  const again = baseUrlIn(await (await fetch(wrapped)).text())
  assert.equal(base, again)
})

test('a file BaseURL (SegmentBase DASH) is routed as a file with XML entities decoded, not a trailing-slash directory', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/dash/index_web.mpd', {
    Referer: 'https://moviebox.example/',
  })
  const text = await (await fetch(wrapped)).text()
  const repBase = /<Representation[^>]*>\s*<BaseURL>([^<]+)<\/BaseURL>/.exec(text)?.[1]
  assert.ok(repBase, `no Representation BaseURL in:\n${text}`)
  assert.match(repBase, /^http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}$/)

  seen.length = 0
  await fetch(repBase, { headers: { Range: 'bytes=0-799' } })
  assert.equal(
    seen.at(-1)?.url,
    'https://cdn.origin.test/dash/video_1080_h265.mp4?exp=123&sig=abc%2Bdef'
  )
  assert.equal(seen.at(-1)?.referer, 'https://moviebox.example/')
})

test('a subtitle file named by a DASH manifest is routed as a file', async () => {
  const text = await (await fetch(await proxy.wrap('https://cdn.origin.test/subtitled.mpd', {}))).text()
  assert.match(text, /<Representation[^>]*><BaseURL>http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}<\/BaseURL>/)
})

test('percent-encoded query parameters on /base/ DASH segments are preserved', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/base.mpd', {})
  const text = await (await fetch(wrapped)).text()
  seen.length = 0
  await fetch(`${baseUrlIn(text)}seg-1.m4s?sig=a%2Bb%3D`)
  assert.equal(seen.at(-1)?.url, 'https://cdn.origin.test/v1/seg-1.m4s?sig=a%2Bb%3D')
})

// --- HLS, unchanged --------------------------------------------------------

test('HLS playlists are still rewritten line by line', async () => {
  // DASH handling must not have displaced the playlist path it sits beside.
  const wrapped = await proxy.wrap('https://cdn.origin.test/list.m3u8', {})
  const text = await (await fetch(wrapped)).text()
  assert.match(text, /URI="http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}"/)
  assert.match(text, /^http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}$/m)
})

test('keys written into a playlist stay in it: a data: address is not a place to fetch from', async () => {
  const text = await (await fetch(await proxy.wrap('https://cdn.origin.test/protected.m3u8', {}))).text()
  assert.match(text, /URI="data:text\/plain;base64,AAAA"/)
  assert.match(text, /URI="skd:\/\/asset"/)
  assert.match(text, /^http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}$/m)
})

test('a loopback URL is returned untouched rather than wrapped again', async () => {
  const already = 'http://127.0.0.1:9/stream/1'
  assert.equal(await proxy.wrap(already, { Referer: 'x' }), already)
})

// --- segments whose URLs look like playlists -------------------------------
//
// Measured on Castle TV's CDN (img.klnwm.com, 2026-09-30): a film's 854
// segments are served from `…/hls/<id>/720/s_0.jpg`, so the URL pattern in
// `looksLikeHls` matched every one. Each segment was read as text and
// "rewritten" — split on its newline bytes, every binary chunk handed to
// `routeFor` — and the player received a body of loopback URLs where MPEG-TS
// belonged. hls.js answered fragParsingError, FFmpeg "Error when loading first
// segment", and downloading the same title worked because the downloader never
// asks this proxy to parse anything. The body, not the URL, decides.

test('a segment served from a /hls/ path is streamed untouched, not rewritten', async () => {
  const wrapped = await proxy.wrap('https://img.origin.test/hls/abc123/720/index.m3u8', {})
  const playlist = await (await fetch(wrapped)).text()
  const segment = playlist.split('\n').find((line) => line.startsWith('http://127.0.0.1'))
  assert.ok(segment, 'playlist was not rewritten')

  // The un-ranged fetch is what hls.js sends for a full segment.
  const full = await fetch(segment!)
  assert.equal(full.status, 200)
  const fullBody = Buffer.from(await full.arrayBuffer())
  assert.equal(fullBody.byteLength, TS_SEGMENT.byteLength, 'segment grew or shrank')
  assert.ok(fullBody.equals(Buffer.from(TS_SEGMENT)), 'segment bytes were altered')
})

test('the same holds for a ranged fetch, which is what ffmpeg sends', async () => {
  const wrapped = await proxy.wrap('https://img.origin.test/hls/abc123/720/s_0.jpg?t=1', {})
  const res = await fetch(wrapped, { headers: { Range: 'bytes=0-' } })
  const body = Buffer.from(await res.arrayBuffer())
  // The stub does not honour ranges; byte-zero-from-the-start is the honest 200.
  assert.ok(body.equals(Buffer.from(TS_SEGMENT)), 'ranged segment bytes were altered')
})

test('a playlist served as octet-stream is still rewritten — its body says so', async () => {
  // The other half of the rule: refusing to trust the URL must not stop
  // recognising a playlist whose origin will not name it.
  const wrapped = await proxy.wrap('https://cdn.origin.test/octet.m3u8', {})
  const text = await (await fetch(wrapped)).text()
  assert.equal(text.match(/#EXTM3U/g)?.length, 1, 'a peeked prefix must be replayed only once')
  assert.match(text, /URI="http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}"/)
  assert.match(text, /^http:\/\/127\.0\.0\.1:\d+\/stream\/[0-9a-f]{32}$/m)
})

test('an opaque DASH response is validated once per load and its segment stays on the original host', async () => {
  const calls: string[] = []
  const url = 'https://origin.test/film/cover.jpg'
  let body = MPD_RELATIVE
  const player = new MediaProxy(async (target, options) => {
    calls.push(target)
    assert.equal(new Headers(options?.headers).get('Authorization'), 'session')
    if (target === url) return new Response(body, { headers: { 'Content-Type': 'image/jpeg' } })
    assert.equal(options?.redirect, 'error')
    return new Response('segment')
  })
  try {
    const wrapped = await player.wrap(url, { Authorization: 'session' })
    const { evidence } = await player.observeProbe(wrapped, target => fetch(target, { headers: { Range: 'bytes=0-' } }))
    assert.ok(evidence && 'transport' in evidence && evidence.transport === 'dash')
    assert.deepEqual(calls, [url])
    const mpd = await (await fetch(wrapped)).text()
    const base = /<BaseURL>([^<]+)<\/BaseURL>/.exec(mpd)?.[1]
    assert.ok(base)
    assert.equal(await (await fetch(base + 'init-0.m4s')).text(), 'segment')
    assert.equal(calls.at(-1), 'https://origin.test/film/init-0.m4s')
    body = MPD_ABSOLUTE
    assert.equal((await fetch(wrapped)).status, 415, 'a changed manifest cannot introduce an untrusted origin')
    assert.equal(calls.length, 4)
  } finally {
    player.shutdown()
  }
})

test('a redirected envelope cannot mint routes on the new origin with the old credentials', async () => {
  const player = new MediaProxy(async () => {
    const response = Response.json({ manifest: MPD_RELATIVE })
    Object.defineProperty(response, 'url', { value: 'https://another.test/destination' })
    return response
  })
  try {
    const wrapped = await player.wrap('https://origin.test/source', { Authorization: 'session' })
    const { evidence } = await player.observeProbe(wrapped, target => fetch(target))
    assert.ok(evidence && 'failure' in evidence && evidence.failure.kind === 'unsupported-manifest')
  } finally { player.shutdown() }
})

test('recovered HLS masters load only requested renditions and check each child on every reload', async () => {
  const url = 'https://live.test/channel/data'
  const calls: string[] = []
  const master = ['#EXTM3U', '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="English",URI="audio/list"',
    '#EXT-X-STREAM-INF:BANDWIDTH=900000,AUDIO="a"', 'video/list',
    '#EXT-X-STREAM-INF:BANDWIDTH=300000,AUDIO="a"', 'low/list'].join('\n')
  const leaf = '#EXTM3U\n#EXT-X-TARGETDURATION:6\n#EXTINF:6,\npart.ts'
  let current = leaf
  let status = 200
  const player = new MediaProxy(async (target, options) => {
    calls.push(target)
    assert.equal(new Headers(options?.headers).get('Authorization'), 'session')
    if (target === url) return Response.json({ playlist: master })
    assert.equal(options?.redirect, 'error')
    if (target.endsWith('.ts')) return new Response('media')
    return new Response(current, { status, headers: { 'Content-Type': 'application/vnd.apple.mpegurl' } })
  })
  try {
    const wrapped = await player.wrap(url, { Authorization: 'session' })
    const { evidence } = await player.observeProbe(wrapped, target => fetch(target))
    assert.ok(evidence && 'transport' in evidence && evidence.transport === 'hls')
    const body = await (await fetch(wrapped)).text()
    assert.deepEqual(calls, [url, url])
    assert.ok(!body.includes('live.test'))
    const audio = /URI="([^"]+)"/.exec(body)![1]
    const video = body.split('\n')[3]
    for (const [name, path] of [['audio', audio], ['video', video]]) {
      const playlist = await (await fetch(path)).text()
      assert.equal(calls.at(-1), 'https://live.test/channel/' + name + '/list')
      const segment = playlist.trim().split('\n').at(-1)!
      assert.equal(await (await fetch(segment)).text(), 'media')
      assert.equal(calls.at(-1), 'https://live.test/channel/' + name + '/part.ts')
    }
    assert.equal((await fetch(video, { headers: { Range: 'bytes=5-' } })).status, 416)
    for (current of [master, leaf.replace('part.ts', '//other.test/f'), 'binary',
      leaf.replace('#EXTINF', '#EXT-X-KEY:METHOD=AES-128,URI="k"\n#EXTINF')]) {
      assert.equal((await fetch(video)).status, 415)
    }
    status = 403
    current = master
    const denied = await fetch(video)
    assert.equal(denied.status, 403)
    assert.equal(await denied.text(), '')
    assert.ok(calls.every(target => target.startsWith('https://live.test/channel/') && !target.includes('/low/')))
  } finally { player.shutdown() }
})

test('a JSON live playlist reloads a moving window and rejects a changed destination', async () => {
  const url = 'https://live.test/channel/data'
  const calls: string[] = []
  let segment = 'first.ts'
  let sequence = 10
  const player = new MediaProxy(async (target, options) => {
    calls.push(target)
    assert.equal(new Headers(options?.headers).get('Authorization'), 'session')
    if (target !== url) {
      assert.equal(options?.redirect, 'error')
      return new Response('media')
    }
    const manifest = ['#EXTM3U', '#EXT-X-TARGETDURATION:6', '#EXT-X-MEDIA-SEQUENCE:' + sequence,
      '#EXT-X-DISCONTINUITY', '#EXTINF:6,', segment].join('\n')
    return Response.json({ data: { type: 'hls', manifest } })
  })
  try {
    const wrapped = await player.wrap(url, { Authorization: 'session' })
    const { evidence } = await player.observeProbe(wrapped, target => fetch(target))
    assert.ok(evidence && 'transport' in evidence && evidence.transport === 'hls')
    assert.equal((await fetch(wrapped, { headers: { Range: 'bytes=50-' } })).status, 416)
    assert.equal(calls.length, 1, 'a subrange of the wrapper cannot represent a rewritten manifest')
    for (const name of ['first.ts', 'second.ts']) {
      segment = name
      sequence++
      const response = await fetch(wrapped)
      const manifest = await response.text()
      assert.equal(response.headers.get('content-type'), 'application/vnd.apple.mpegurl')
      assert.ok(manifest.includes('#EXT-X-MEDIA-SEQUENCE:' + sequence))
      assert.ok(manifest.includes('#EXT-X-DISCONTINUITY'))
      assert.ok(!manifest.includes('live.test'))
      const child = manifest.trim().split('\n').at(-1)!
      assert.equal(await (await fetch(child)).text(), 'media')
      assert.equal(calls.at(-1), 'https://live.test/channel/' + name)
    }
    segment = 'https://other.example/segment'
    assert.equal((await fetch(wrapped)).status, 415)
    assert.ok(calls.every(target => target.startsWith('https://live.test/')))
  } finally { player.shutdown() }
})

test('a dynamic inline MPD refreshes its segment numbers and keeps requests on the original route', async () => {
  const url = 'https://live.test/window/channel'
  let start = 20
  const player = new MediaProxy(async (target, options) => {
    assert.equal(new Headers(options?.headers).get('Authorization'), 'viewer')
    if (target !== url) {
      assert.equal(options?.redirect, 'error')
      assert.equal(target, 'https://live.test/window/init-0.m4s')
      return new Response('init')
    }
    const manifest = MPD_RELATIVE
      .replace('type="static"', 'type="dynamic" minimumUpdatePeriod="PT3S" availabilityStartTime="2026-01-01T00:00:00Z"')
      .replace('startNumber="1"', 'duration="3" startNumber="' + start + '"')
    return Response.json({ type: 'dash', manifest })
  })
  try {
    const wrapped = await player.wrap(url, { Authorization: 'viewer' })
    const { evidence } = await player.observeProbe(wrapped, target => fetch(target))
    assert.ok(evidence && 'transport' in evidence && evidence.transport === 'dash')
    for (start = 21; start <= 22; start++) {
      const mpd = await (await fetch(wrapped)).text()
      assert.match(mpd, /type="dynamic" minimumUpdatePeriod="PT3S"/)
      assert.ok(mpd.includes('startNumber="' + start + '"'))
      const base = /<BaseURL>([^<]+)<\/BaseURL>/.exec(mpd)?.[1]
      assert.ok(base)
      assert.equal(await (await fetch(base + 'init-0.m4s')).text(), 'init')
    }
  } finally { player.shutdown() }
})

test('binary that merely lives at an hls-patterned address is not a playlist either', async () => {
  // Wrapped directly rather than via a playlist, so this is the un-ranged
  // sniff path rather than a playlist-minted segment route.
  const wrapped = await proxy.wrap('https://img.origin.test/hls/abc123/720/s_1.jpg?t=1', {})
  const res = await fetch(wrapped)
  const body = Buffer.from(await res.arrayBuffer())
  assert.ok(body.equals(Buffer.from(TS_SEGMENT)), 'binary at a playlist-looking URL was rewritten')
})

// --- range semantics -------------------------------------------------------
//
// The proxy is the only component that sees how an origin answers a `Range`, so
// it is the only one that can tell the player. Passing the origin's headers
// through unexamined understated one shape and misreported the other, and both
// failures land on the player as something else entirely: a source that cannot
// be seeked, or a frozen timeline.

test('an origin that honours ranges is reported seekable even when it never says so', async () => {
  const wrapped = await proxy.wrap(RANGE_HONOURING, {})
  const res = await fetch(wrapped, { headers: { Range: 'bytes=0-' } })
  assert.equal(res.status, 206)
  // The origin sent Content-Range and no Accept-Ranges; we state it outright.
  assert.equal(res.headers.get('accept-ranges'), 'bytes')
  await res.arrayBuffer()
})

test('an origin that ignores ranges is reported unseekable rather than silently', async () => {
  const wrapped = await proxy.wrap(RANGE_IGNORING, {})
  const res = await fetch(wrapped, { headers: { Range: 'bytes=0-' } })
  assert.equal(res.status, 200)
  // Without this the player has nothing to read, assumes it may seek, and
  // satisfies the seek by reading the file from the beginning — which on a
  // multi-gigabyte link never arrives.
  assert.equal(res.headers.get('accept-ranges'), 'none')
  await res.arrayBuffer()
})

test('a first look at a Matroska file is not offered a way to the end of it', async () => {
  const wrapped = await proxy.wrap(MATROSKA, {})
  const ask = (headers: Record<string, string>) => fetch(wrapped, { headers })
  const look = await ask({ Range: 'bytes=0-', [FRONT_ONLY_HEADER]: '1' })
  assert.deepEqual([look.status, look.headers.get('accept-ranges'), look.headers.get('content-range')], [200, 'none', null])
  assert.equal(Buffer.from(await look.arrayBuffer()).toString('latin1'), '\x1a\x45\xdf\xa3FILM', 'and loses no byte')
  // The player that follows on the same address still seeks.
  const player = await ask({ Range: 'bytes=0-' })
  assert.deepEqual([player.status, player.headers.get('accept-ranges')], [206, 'bytes'])
  await player.arrayBuffer()
})

test('any other file keeps its seeking on the first look', async () => {
  const wrapped = await proxy.wrap(RANGE_HONOURING, {})
  const look = await fetch(wrapped, { headers: { Range: 'bytes=0-', [FRONT_ONLY_HEADER]: '1' } })
  assert.deepEqual([look.status, look.headers.get('accept-ranges')], [206, 'bytes'])
  assert.equal(await look.text(), 'BODY-FROM-OFFSET')
})

test('byte-zero data is never served as though it were a mid-file range', async () => {
  const wrapped = await proxy.wrap(RANGE_IGNORING, {})
  const res = await fetch(wrapped, { headers: { Range: 'bytes=500000-' } })
  // The origin answered 200 with the opening of the file. Forwarding that would
  // hand the player the start of the film labelled as its middle.
  assert.equal(res.status, 416)
  assert.equal(res.headers.get('accept-ranges'), 'none')
  assert.equal(await res.text(), '')
})

test('a client that walks away takes the upstream transfer with it', async () => {
  /**
   * `releaseLock()` detaches the reader and leaves the body running. On an
   * origin that ignores `Range` and answers everything with the whole file,
   * every abandoned probe was a multi-gigabyte download still in flight —
   * against a link the viewer is often already downloading. That is how a
   * source which probes in two seconds on an idle machine times out at twenty
   * in the app.
   */
  endless.pulls = 0
  endless.cancelled = false
  endless.aborted = false
  const wrapped = await proxy.wrap(ENDLESS, {})

  const controller = new AbortController()
  const res = await fetch(wrapped, { headers: { Range: 'bytes=0-' }, signal: controller.signal })
  const reader = res.body!.getReader()
  let got = 0
  while (got < 200_000) {
    const next = await reader.read()
    if (next.done) break
    got += next.value!.byteLength
  }
  controller.abort() // the viewer switched source, or ffprobe gave up
  await new Promise((r) => setTimeout(r, 200))

  const settled = endless.pulls
  await new Promise((r) => setTimeout(r, 400))

  assert.ok(endless.cancelled || endless.aborted, 'upstream body was neither cancelled nor aborted')
  assert.equal(endless.pulls, settled, 'upstream kept being read after the client left')
})

test('a throttled reply does not retract a proven range verdict', async () => {
  // A 403 declines the request, not the range. Recording "no" from one poisons
  // the route: every later response claims Accept-Ranges: none and the player
  // stops seeking a source that seeks perfectly.
  flaky.calls = 0
  const wrapped = await proxy.wrap(FLAKY, {})

  const first = await fetch(wrapped, { headers: { Range: 'bytes=0-' } })
  assert.equal(first.headers.get('accept-ranges'), 'bytes')
  await first.arrayBuffer()

  const denied = await fetch(wrapped, { headers: { Range: 'bytes=500-' } })
  assert.equal(denied.status, 403)
  await denied.arrayBuffer()

  const after = await fetch(wrapped, { headers: { Range: 'bytes=0-' } })
  assert.equal(after.headers.get('accept-ranges'), 'bytes', 'verdict was retracted by a 403')
  await after.arrayBuffer()
})

// --- route capacity --------------------------------------------------------

test('a route handed to the player survives a burst of newer ones', async () => {
  // Rewriting one HLS media playlist mints a route per segment — ~1200 for a
  // two-hour film, in a single burst. Under a plain LRU those evicted the
  // oldest routes, which are the master playlist and the video variants it had
  // just named: mpv read the master, asked for the variant, and got a 404 from
  // us. The variant is unfetched, not stale, and must outlive the segments.
  const variant = await proxy.wrap('https://cdn.origin.test/variant-playlist.m3u8', {})
  for (let i = 0; i < 3000; i++) {
    await proxy.wrap(`https://cdn.origin.test/seg-${i}.ts`, {})
  }
  const res = await fetch(variant)
  assert.notEqual(res.status, 404)
  await res.arrayBuffer()
})

// --- local files -----------------------------------------------------------
//
// A finished download is served over the same loopback origin a stream is, so
// ffprobe, the media element and mpv all reach it through one door. Range
// support is the whole point: without it the file plays and cannot be seeked,
// which reads as a corrupt download rather than a missing HTTP feature.

const localFixture = (() => {
  // A video file: media is served wherever it is kept (security/localFiles.ts).
  const file = path.join(os.tmpdir(), `cs3-proxy-local-${process.pid}.mkv`)
  // Recognisable bytes, so a wrong offset is visible rather than merely plausible.
  const bytes = Buffer.alloc(300_000)
  for (let i = 0; i < bytes.length; i++) bytes[i] = i % 251
  fs.writeFileSync(file, bytes)
  return { file, bytes }
})()

test('a local file is served whole, and says it accepts ranges', async () => {
  const url = await proxy.serveFile(localFixture.file)
  const response = await fetch(url)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('accept-ranges'), 'bytes')
  const body = Buffer.from(await response.arrayBuffer())
  assert.ok(body.equals(localFixture.bytes), 'body must match the file byte for byte')
})

test('a mid-file range returns those exact bytes — this is what seeking does', async () => {
  const url = await proxy.serveFile(localFixture.file)
  const response = await fetch(url, { headers: { Range: 'bytes=100000-100099' } })
  assert.equal(response.status, 206)
  assert.equal(
    response.headers.get('content-range'),
    `bytes 100000-100099/${localFixture.bytes.length}`,
  )
  const slice = Buffer.from(await response.arrayBuffer())
  assert.ok(
    slice.equals(localFixture.bytes.subarray(100000, 100100)),
    'ranged bytes must come from the requested offset',
  )
})

test('an open-ended range is honoured, which is the form ffmpeg sends', async () => {
  const url = await proxy.serveFile(localFixture.file)
  const response = await fetch(url, { headers: { Range: 'bytes=299900-' } })
  assert.equal(response.status, 206)
  assert.equal((await response.arrayBuffer()).byteLength, 100)
})

test('a range past the end is refused with the header a player can recover from', async () => {
  const url = await proxy.serveFile(localFixture.file)
  const response = await fetch(url, { headers: { Range: 'bytes=999999-' } })
  // Without `Content-Range` on a 416 a player retries the same bad range
  // forever instead of correcting itself.
  assert.equal(response.status, 416)
  assert.equal(response.headers.get('content-range'), `bytes */${localFixture.bytes.length}`)
})

test('one token is minted per file, not one per request', async () => {
  const first = await proxy.serveFile(localFixture.file)
  const second = await proxy.serveFile(localFixture.file)
  // Otherwise every re-open of the same download leaks another route for the
  // life of the process.
  assert.equal(first, second)
})

test('an unknown local token is a 404, not a way to read arbitrary files', async () => {
  const url = await proxy.serveFile(localFixture.file)
  const response = await fetch(url.replace(/\/local\/[0-9a-f]{32}$/, `/local/${'9'.repeat(32)}`))
  assert.equal(response.status, 404)
})

test('serving a file that does not exist fails now rather than at play time', async () => {
  await assert.rejects(() => proxy.serveFile(path.join(os.tmpdir(), 'cs3-absent-file.mkv')))
})

test('serving a file outside allowed directories is rejected for path traversal protection', async () => {
  // A path outside allowedDirectories (such as C:\Windows\System32\drivers\etc\hosts or /etc/passwd)
  const outsidePath =
    process.platform === 'win32' ? 'C:\\Windows\\System32\\drivers\\etc\\hosts' : '/etc/passwd'
  await assert.rejects(
    () => proxy.serveFile(outsidePath),
    /Access denied: .* is not a media file and is not in a download folder/,
  )
})

test('a non-media file is refused even in temp; a download folder serves any file (SEC-05)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cs3-dl-'))
  const secret = path.join(os.tmpdir(), `cs3-secret-${process.pid}.json`)
  const download = path.join(dir, 'Some Film')
  fs.writeFileSync(secret, '{"key":"jellyfin"}')
  fs.writeFileSync(download, 'bytes')
  try {
    await assert.rejects(() => proxy.serveFile(secret), /Access denied/)
    proxy.addAllowedDirectory(dir)
    assert.match(await proxy.serveFile(download), /\/local\/[0-9a-f]{32}$/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(secret, { force: true })
  }
})

test('header injection with CRLF is sanitized when forwarded', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/rel.mpd', {
    Referer: 'https://provider.test/\r\nInjected-Header: evil',
    'Bad\r\nHeader': 'value',
  })
  seen.length = 0
  await fetch(wrapped)
  assert.equal(seen.at(-1)?.referer, 'https://provider.test/Injected-Header: evil')
})

test('direct streams without Referer header do not inject synthetic Referer to origin', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/noext', {})
  seen.length = 0
  await fetch(wrapped)
  assert.equal(seen.at(-1)?.referer, undefined)
})

/**
 * Tokens are unguessable.
 *
 * They used to be `1`, `2`, `3`…, and every response carries
 * `Access-Control-Allow-Origin: *` so that ffprobe, hls.js, Shaka and an
 * external VLC can all read from the same door. Together those let any page in
 * the user's browser fetch `/stream/1` cross-origin, read the body, and walk the
 * integers to enumerate the session's viewing. The ephemeral port is a speed
 * bump, not a control.
 */
test('a route token cannot be guessed by counting', async () => {
  const a = await proxy.wrap('https://cdn.origin.test/a.mp4', { Referer: 'https://origin.test/' })
  const b = await proxy.wrap('https://cdn.origin.test/b.mp4', { Referer: 'https://origin.test/' })
  const tokenOf = (url: string) => url.match(/\/stream\/([^/]+)$/)?.[1] ?? ''

  for (const token of [tokenOf(a), tokenOf(b)]) {
    assert.match(token, /^[0-9a-f]{32}$/, 'a token is 16 random bytes, hex-encoded')
    assert.doesNotMatch(token, /^\d+$/, 'a purely numeric token is enumerable')
  }
  assert.notEqual(tokenOf(a), tokenOf(b))

  // The old shape must not resolve to anything, whatever else changes.
  const guessed = await fetch(a.replace(/\/stream\/[0-9a-f]{32}$/, '/stream/1'))
  assert.equal(guessed.status, 404)
})

/**
 * A `Host` header naming anything but loopback is refused.
 *
 * Binding to 127.0.0.1 stops a request arriving from off the machine and does
 * nothing about DNS rebinding, where a page resolves its own hostname to
 * 127.0.0.1 and reaches this server with that hostname in `Host`.
 */
test('a request whose Host is not loopback is refused', async () => {
  const wrapped = await proxy.wrap('https://cdn.origin.test/a.mp4', {})
  const target = new URL(wrapped)

  // `fetch` refuses to set Host — it is a forbidden header — so the rebinding
  // case is driven with a raw request, which is also what an attacker has.
  const statusWithHost = (hostHeader: string) =>
    new Promise<number>((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: Number(target.port),
          path: target.pathname,
          method: 'GET',
          headers: { Host: hostHeader },
        },
        (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
        },
      )
      req.on('error', reject)
      req.end()
    })

  assert.equal(await statusWithHost('evil.example.com'), 403)
  // …and the ordinary case still works, or the check is a denial of service.
  assert.equal(await statusWithHost(`127.0.0.1:${target.port}`), 200)
})


// --- bounded-range (windowed) streams ---------------------------------------

/**
 * An origin shaped like YouTube's DASH rungs: it refuses open-ended ranges and
 * answers bounded windows from `data`. `misbehave` decides, per window, whether
 * to refuse it or to break its body partway.
 */
function boundedOrigin(
  data: Uint8Array,
  misbehave: (window: number, start: number, target: string) => 'ok' | 'break' | number = () => 'ok',
) {
  const asked: Array<{ target: string; range: string }> = []
  let windows = 0
  const fetchImpl = async (target: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range') ?? ''
    asked.push({ target, range })
    const m = range.match(/^bytes=(\d+)-(\d+)$/)
    if (!m) return new Response('open-ended ranges are refused', { status: 403 })
    const from = Number(m[1])
    const to = Math.min(Number(m[2]), data.length - 1)
    if (from >= data.length) return new Response('', { status: 416 })
    windows++
    const verdict = misbehave(windows, from, target)
    if (typeof verdict === 'number') return new Response('refused', { status: verdict })
    const slice = data.slice(from, to + 1)
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        if (verdict === 'break') {
          controller.enqueue(slice.slice(0, Math.min(1000, slice.length)))
          setTimeout(() => controller.error(new Error('ECONNRESET')), 10)
        } else {
          controller.enqueue(slice)
          controller.close()
        }
      },
    })
    return new Response(body, {
      status: 206,
      headers: { 'Content-Range': `bytes ${from}-${to}/${data.length}`, 'Content-Type': 'video/mp4' },
    })
  }
  return { fetchImpl, asked }
}

function patterned(length: number): Uint8Array {
  const data = new Uint8Array(length)
  for (let i = 0; i < length; i++) data[i] = (i * 7 + (i >> 11)) & 0xff
  return data
}

/** Reads a whole response, or reports how it ended if it did not end cleanly. */
async function readAll(url: string, init?: RequestInit): Promise<{ status: number; bytes: Uint8Array; error?: string; ms: number }> {
  const started = Date.now()
  const controller = new AbortController()
  const guard = setTimeout(() => controller.abort(), 20_000)
  try {
    const response = await fetch(url, { ...init, signal: controller.signal })
    const parts: Uint8Array[] = []
    let error: string | undefined
    try {
      const reader = response.body!.getReader()
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        parts.push(value)
      }
    } catch (failure) {
      error = controller.signal.aborted ? 'hung' : String((failure as Error)?.name ?? failure)
    }
    const bytes = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
    let at = 0
    for (const part of parts) {
      bytes.set(part, at)
      at += part.length
    }
    return { status: response.status, bytes, error, ms: Date.now() - started }
  } finally {
    clearTimeout(guard)
  }
}

test('a windowed stream whose window breaks midway still delivers every byte, in order', async () => {
  // The trailer bug: one window's connection drops a minute in. The response
  // had promised the whole file, so it must still arrive — and arrive intact.
  const data = patterned(3 * 1024 * 1024 + 12345)
  const origin = boundedOrigin(data, (window) => (window === 3 || window === 4 ? 'break' : 'ok'))
  const player = new MediaProxy(origin.fetchImpl, { resumeDelayMs: 1 })
  try {
    const wrapped = await player.wrap('https://rr1.googlevideo.test/videoplayback?id=1', {}, { boundedRanges: true })
    const result = await readAll(wrapped)
    assert.equal(result.status, 200)
    assert.equal(result.error, undefined)
    assert.equal(result.bytes.length, data.length)
    assert.deepEqual(result.bytes, data)
  } finally {
    player.shutdown()
  }
})

test('a window refused midway is asked again from the byte it reached, and the stream continues', async () => {
  const data = patterned(2 * 1024 * 1024)
  let refusals = 0
  const origin = boundedOrigin(data, (_window, start) => {
    if (start > 0 && refusals < 6) {
      refusals++
      return 403
    }
    return 'ok'
  })
  const player = new MediaProxy(origin.fetchImpl, { resumeDelayMs: 1 })
  try {
    const wrapped = await player.wrap('https://rr1.googlevideo.test/videoplayback?id=2', {}, { boundedRanges: true })
    const result = await readAll(wrapped)
    assert.equal(result.error, undefined)
    assert.deepEqual(result.bytes, data)
  } finally {
    player.shutdown()
  }
})

test('a windowed stream that cannot continue fails the connection at once instead of leaving the client waiting', async () => {
  // Ending the response short of its Content-Length left the client blocked
  // until Node's keep-alive timer closed the socket. Destroying it tells the
  // client now, so ffmpeg's own reconnect can ask again from where it got to.
  const data = patterned(2 * 1024 * 1024)
  const origin = boundedOrigin(data, (_, start) => (start > 0 ? 403 : 'ok'))
  const player = new MediaProxy(origin.fetchImpl, { resumeDelayMs: 1 })
  try {
    const wrapped = await player.wrap('https://rr1.googlevideo.test/videoplayback?id=3', {}, { boundedRanges: true })
    const result = await readAll(wrapped)
    assert.equal(result.status, 200)
    assert.ok(result.error && result.error !== 'hung', `the client was told (${result.error})`)
    // Ended short instead, the socket stayed open until the 5 s keep-alive.
    assert.ok(result.ms < 2000, `and told at once, not after ${result.ms} ms`)
    assert.ok(result.bytes.length < data.length)
    assert.deepEqual(result.bytes, data.slice(0, result.bytes.length), 'what did arrive is a true prefix')
  } finally {
    player.shutdown()
  }
})

test('a window whose upstream goes silent is abandoned and asked again', async () => {
  const data = patterned(2 * 1024 * 1024)
  let silenced = false
  const base = boundedOrigin(data)
  const fetchImpl = async (target: string, init?: RequestInit) => {
    const range = new Headers(init?.headers).get('Range') ?? ''
    if (!silenced && /^bytes=[1-9]\d*-/.test(range)) {
      silenced = true
      // Headers arrive, then nothing ever again: no error, no end.
      return new Response(new ReadableStream({ start() {} }), {
        status: 206,
        headers: { 'Content-Range': `${range.replace('=', ' ')}/${data.length}` },
      })
    }
    return base.fetchImpl(target, init)
  }
  const player = new MediaProxy(fetchImpl, { resumeDelayMs: 1, windowStallMs: 200 })
  try {
    const wrapped = await player.wrap('https://rr1.googlevideo.test/videoplayback?id=6', {}, { boundedRanges: true })
    const result = await readAll(wrapped)
    assert.ok(silenced)
    assert.equal(result.error, undefined)
    assert.deepEqual(result.bytes, data)
  } finally {
    player.shutdown()
  }
})

test('a windowed stream refused before any byte answers with the refusal straight away', async () => {
  const origin = boundedOrigin(patterned(1024 * 1024), () => 403)
  const player = new MediaProxy(origin.fetchImpl)
  try {
    const wrapped = await player.wrap('https://rr1.googlevideo.test/videoplayback?id=4', {}, { boundedRanges: true })
    const result = await readAll(wrapped)
    assert.equal(result.status, 403)
    assert.equal(origin.asked.length, 1, 'a dead link costs one round trip, not five')
  } finally {
    player.shutdown()
  }
})

test('a leased windowed stream whose link stops working mid-stream is renewed and resumed at the same byte', async () => {
  const data = patterned(2 * 1024 * 1024 + 99)
  const stale = 'https://rr1.googlevideo.test/videoplayback?id=5&expire=old'
  const fresh = 'https://rr2.googlevideo.test/videoplayback?id=5&expire=new'
  const origin = boundedOrigin(data, (_, start, target) => (target === stale && start > 0 ? 403 : 'ok'))
  const lease = new SourceLease({
    initialSource: { url: stale, headers: {} },
    resolve: async () => ({ url: fresh, headers: {} }),
  })
  const player = new MediaProxy(origin.fetchImpl)
  try {
    const wrapped = await player.wrapLease(lease, { boundedRanges: true })
    const result = await readAll(wrapped)
    assert.equal(result.error, undefined)
    assert.deepEqual(result.bytes, data)
    const afterRefresh = origin.asked.filter((a) => a.target === fresh)
    assert.ok(afterRefresh.length > 0, 'the fresh link was used')
    assert.match(afterRefresh[0].range, /^bytes=65536-/, 'and picked up exactly where the stale one stopped')
  } finally {
    player.shutdown()
  }
})

// --- runner ----------------------------------------------------------------

let failed = 0
for (const [name, fn] of tests) {
  try {
    await fn()
    console.log(`  ok   ${name}`)
  } catch (error) {
    failed++
    console.log(`  FAIL ${name}`)
    console.log(`       ${error instanceof Error ? error.message : String(error)}`)
  }
}
proxy.shutdown()
fs.rmSync(localFixture.file, { force: true })
console.log(failed === 0 ? `\n${tests.length} passed` : `\n${failed} of ${tests.length} FAILED`)
process.exit(failed === 0 ? 0 : 1)
