# Playback and the media engine

Domain notes for CloudStream 3 Desktop, covering §6 — inspection, decision, transcode, mpv, DRM, subtitles.

**Read `AGENTS.md` first.** It carries the repository map, the build and test commands, the
IPC contract, the service table and the rules that cut across every area. This file assumes it.

Section numbers here match `AGENTS.md`'s, so a cross-reference like `§6.10` resolves whichever
file you are in. **If this contradicts the code, the code wins — fix this file in the same commit.**

---

## 6. Playback and the media engine

For an opaque JSON response, `responseEvidence.ts` recognizes exactly one inline `manifest` or `playlist` string, optionally accompanied by `type` (`hls` or `dash`). One outer `data` object is allowed. The ordinary 64 KiB evidence limit, HLS and DASH structural gates and same-origin child checks all apply. No URL indirection, script execution or credential configuration is accepted. Playback revalidates each load of the original endpoint so a moving live window can change without storing the body. A cross-origin final URL cannot mint child routes. Nonzero byte offsets into a recovered wrapper are refused.

`PlaybackPreparation` gives each player or trailer operation its own ID. `media:cancelPreparation` is scoped to the sending window. `SharedDiscovery` keeps a physical inspection alive until its last subscriber leaves. The final cancellation reaches manifest and segment reads, retry delays, unreadable-source checks and ffprobe. A cancelled preparation must never attach, cache a late result or skip a source. If a conversion opens during cancellation, the main process or the renderer that received the late reply closes it. `inspectMultiple` uses at most eight workers per batch. `probeInput.ts` cancels the body reader at the requested byte limit even for HTTP 200.

For measured, clear progressive audio under the compatibility flag, `audioOnly` keeps the selected track through initial conversion, renderer retry and track switches. The transcoder uses `-vn`, requires the selected audio stream and flushes one-second fragments without video keyframes. The local proxy uses the measured audio MIME type. `audioContainer.ts` examines at most 64 KiB for FLAC STREAMINFO, Ogg Opus/Vorbis, PCM/float WAV or consecutive MPEG Layer III frames. ffprobe must still find usable tracks. Audio verification uses actual playhead movement without a video frame requirement.

`InspectionStore.recoveries` records one preference under the compatibility flag. On forced progressive renderer retries with automatic engine selection, a previously verified in-app conversion may take priority over mpv. Initial preparation, explicit player choices and protected media bypass this preference. Only opted-in trials sample actual movement and presented frames in `PlaybackStats`. An eligible report needs five seconds each of playing time and forward media progress, video frames when applicable, and no fatal error or unresolved mismatch. The seven-day cache holds at most 128 hashes and counters. Profile and privacy transitions discard outstanding trials. The runtime fingerprint includes the tool revisions and renderer capabilities. Keep this machine-local cache excluded from backups.

### 6.1 Chromium cannot decode much of what people actually stream

Measured with `canPlayType`. Audio: AAC/MP3/FLAC/Opus fine; **AC-3, E-AC-3, DTS return `""`** in both MP4 and MKV. Worst failure mode: bare `video/x-matroska` reports `"maybe"` — container opens, video decodes, **audio silently dropped** (measured: 65,397 bytes video / 0 bytes audio, correct duration, no `error` event). Hits **series** hardest (HDTV/WEB-DL carries broadcast AC-3/E-AC-3 where film web-rips carry AAC) — the provider was never the variable. Video: H.264/VP8/VP9/AV1 only; no HEVC without platform decoders, no MPEG-2, VC-1, MPEG-4 Part 2, WMV. Android has none of this (ExoPlayer → hardware decoders).

### 6.2 Inspect, decide, execute — in that order

The developer opt-in `CS3_MEDIA_COMPATIBILITY=1` checks opaque responses using bytes from the existing proxy request. `media/responseEvidence.ts` bounds inspection to 64 KiB and accepts same-origin clear HLS playlists and a restricted DASH SegmentTemplate subset. The proxy rechecks recovered playlists on playback. Unsupported structures, genuine images and HTML yield a failure. Unset the variable and restart for the normal route. Declared DRM stays on the licensed path even on a forced retry. `DASH_NATIVE` goes directly to Shaka.

Recovered HLS masters can name up to 64 distinct same-origin playlists. Each selected variant or rendition uses a dedicated route that requires a validated media playlist on every load. No child prefetch occurs during preparation. A protected rendition, redirect or nested master stops that route. Keep segment and rendition tokens separate even when the upstream path matches.

The same flag lets `PlaybackEngine.prepare` consult `media/completedMedia.ts` on eligible range or transport failures. Keep this out of background inspection and the remote measurement cache. The audit sniffer selects candidates. Validate MP4 boxes or the Matroska/WebM track table under a 2 MiB structural read budget before choosing a built-in demuxer. Unknown EBML lengths, linked segments and track encodings are excluded. At most two local inspections run at once, one per origin. Identical receipts share a probe and each caller chooses tracks independently. The five-second budget includes one ffprobe. The proxy checks ownership and revision on the open descriptor for each range. See [recovery checks](../troubleshooting/completed-media-recovery.md).

Measurement version 5 uses a digest over viewer, full origin URL, request headers, manifest hints and the feature switch. Compatible concurrent inspections share work. Private measurements stay in memory. Recovered playlists must be examined again and do not enter the persistent store.

| File | Role |
|---|---|
| `media/mediaInspector.ts` | ffprobe → `MediaMetadata`; transport from the manifest **body**; reads DRM |
| `media/decisionEngine.ts` | Pure `(metadata, transport, rendererCaps, hostEncoder) → TransformationPlan`. No I/O |
| `mediaTranscoder.ts` | Executes a plan as live fragmented-MP4 on loopback |
| `media/playbackEngine.ts` | Assembles them, caches capability records per URL, owns telemetry |

Types in `src/types/media.ts`. The decision is pure so it can be tested against an expensive-to-reproduce matrix (a real 25GB file behind a now-expired link): `decisionEngine.test.mts` (35 cases), `pipeline.test.mts` (13 cases, real ffmpeg, skips itself without it).

**Ordering is the bug fix.** Playback used to attach on mount while a probe ran beside it; Chromium's parser failed within ~150ms, `error` fired with the probe still in flight, and the fallback ran `-c:v copy` on unknown video — re-wrapping undecodable HEVC and failing identically. **`media:prepare` is the only source of a URL; assigning `video.src` from anything else reintroduces this.**

| ID | Rule | Enforced in |
|---|---|---|
| INV-RACE-1 | Nothing attached before inspection completes | `VideoPlayer` — no `?? streamUrl` fallback |
| INV-RACE-2 | The gate is visible ("Inspecting media…") | `VideoPlayer`, `isInspecting` |
| INV-RACE-3 | `-c:v copy` never on unverified codec info | `blindFallbackPlan` re-encodes |
| INV-RACE-4 | Renderer capabilities registered before playback | `App.tsx` mount → `media:setCapabilities` |

**Nothing is decided from the URL.** The old implementation searched filenames for `hevc`/`x265`/`10bit` — wrong in both directions. Transport is classified from the first 64KB of body (`#EXTM3U`/`<MPD`), not the URL or content-type.

### 6.3 Plan details that are load-bearing

- **The software 4K guard is arithmetic, not heuristic.** Measured: 3840×2160 10-bit HEVC, libx264 `veryfast` native res = 11–13 FPS (0.47× realtime — Chromium drains the buffer in ~3s then stalls forever); `scale=-2:1080` = 26–28 FPS. Software-only hosts downscale above 1080p; GPU-encoder or 16-thread hosts keep full res. Threshold is **pixels per second**, not height (8K is 4× 4K's pixels and a height-only guard waved it through), `Math.max(1,…)`-clamped so every ≤4K verdict is unchanged.
- **A track switch re-derives the plan, never re-indexes it.** Pointing a copy-audio plan at a 6-channel AC-3 track makes ffmpeg fail outright (`Cannot write moov atom before AC3 packets`). `planForAudioTrack` is the only correct way.
- **Unplayable default audio is swapped only for a track in the same language** (Movies4u ships 3× E-AC-3 5.1 beside AAC stereo of the same film — never swap languages for cost).
- **The hardware encoder is chosen by test-encoding**, never `ffmpeg -encoders` (that lists what the binary was built with; the bundled build advertises nvenc/qsv/amf everywhere and only QSV opens without an NVIDIA GPU). Each candidate encodes one real frame with the exact args it will be used with, which also catches AMF's missing `-preset`.
- **Decodability is measured in the renderer** (`App.tsx` runs `canPlayType` over `VIDEO_CODEC_PROBES`), overriding the static `UNSUPPORTED_VIDEO` table **in both directions**. Chromium is launched with `PlatformHEVCDecoderSupport`.
- **HDR re-encode needs tone-mapping.** `-pix_fmt yuv420p` converts storage format, not transfer function, so PQ/HLG re-encoded to 8-bit keeps HDR-referred values displayed as SDR — washed out, no error. Measured first-frame SATAVG: SDR reference 112.6 · no tone-map 22.8 · zscale chain **63.0** · `tonemap` without `zscale` **6.3**. **That last number is why there is no degraded fallback** — `tonemap` alone on PQ is measurably worse than nothing. `toneMapFilters()` returns the chain only when `zscale` (zimg) is detected at startup. Trap: ffmpeg takes **one** `-vf`, so tone-map and downscale must share a chain.
- Stereo downmix is deliberate (5.1→5.1 AAC decodes but routes to the wrong outputs on most desktop setups).
- `-user_agent` is HTTP-demuxer-only — fatal on local paths, so applied only to http(s) inputs.
- Seeking restarts ffmpeg at the target time (fragmented MP4 has no index; accuracy bounded by keyframe interval).
- Embedded text subtitles extracted on demand, bounded 3 min, cached (reads the whole file — packets are interleaved). Bitmap tracks (PGS/DVB/VOBSUB) listed but never offered. No ffprobe means the app cannot even *list* a Japanese AC-3 dub.
- **FFmpeg 7.1 silently broke the image-segment fix.** `-allowed_extensions ALL` (for Hdmovie2 serving MPEG-TS from `.png` URLs) stopped working when 7.1 added `-extension_picky`, evaluated **before** the allow-list — with no repo-side change on the day it broke. Only `-extension_picky 0` fixes it, and adding it unconditionally is fatal on 7.0. `detectExtensionPicky` probes `-h demuxer=hls` at startup and after any ffmpeg install; `hlsDemuxerOptions()` includes it only if present.

### 6.4 DRM

HLS AES-128 and SAMPLE-AES are **not** DRM here (hls.js handles them in JS). ClearKey/Widevine/PlayReady/unrecognised set `requiresEmeDecryption` and **bypass FFmpeg entirely** — measured: ffprobe reads a synthesised CENC file and reports **correct codec names**, then decode produces `non-existing PPS`. The probe succeeds with a lie, so encrypted streams were reported as "file is corrupt".

1. **ClearKey + browser-decodable payload** → `EME_NATIVE` via `src/utils/clearKeySession.ts`.
2. **ClearKey + browser-undecodable payload** → the ordinary ladder plus `-decryption_keys`. **Progressive only** — the DASH demuxer's `Option decryption_key not found` is fatal to the whole command line.
3. **Widevine/PlayReady** → `PROTECTED` on Windows: `media/protectedEngine.ts` runs `cs3-protected-player.exe`, which opens `src/protected/` (Shaka) in Microsoft Edge WebView2 inside mpv's child window. Same `mpv:*` calls and `MpvSnapshot`; `nativePlayer()` in `main.ts` picks the running one, and `hasOwnSurface()` is the test for "not the video element". Official Electron stays: no castLabs, no signing. Elsewhere refused by name in `prepare`. [Spec](../roadmap/2026-12-25-protected-streams-widevine-playready.md)
4. **Keyless ClearKey/unrecognised** → named as unplayable.

Hazards in `src/utils/clearKey.ts`: hex vs base64url told apart **by length only** (16 bytes = 32 hex or 22 base64url, unambiguous); EME wants base64url and FFmpeg wants hex, so both conversions live in one file and are tested against each other. `DrmType.unknown` is kept distinct from `none` — folding them sends it back to be misdiagnosed.

**Not built: DASH under any DRM** (Chromium can't demux `.mpd` without MSE+JS; FFmpeg refuses the keys). Reported by name, not as corrupt.

### 6.5 DASH is played, not remuxed

Shaka Player (Apache-2.0) takes any DASH manifest the browser can decode (`DASH_NATIVE`); remux is the fallback. Buys the full adaptive ladder (remux flattens it to one rendition) and is the only strategy that can play encrypted DASH.

**The proxy had to learn DASH first, which fixed an existing bug**: manifests name segments relative to their own address, so serving one unmodified from loopback breaks resolution for **both** Shaka and ffmpeg's DASH demuxer — the remux path was already broken for any manifest not spelling segments out in full. `MediaProxy` rewrites MPDs with **directory routes** (`/base/<token>/<rest>`, because `SegmentTemplate` uses player-expanded `$Number$` placeholders, unlike HLS which lists every segment); `<BaseURL>` inserted/replaced; absolute `media`/`initialization`/`sourceURL` rewritten; suffix origin-checked (`resolvePrefixed` refuses cross-origin, else a directory route becomes an arbitrary-URL fetcher); manifest sniffing bounded to 4MB declared length.

### 6.6 The media proxy

A browser cannot send the provider's `Referer` (a forbidden fetch/XHR header), which broke `<video>`, hls.js and ffprobe with two different symptoms (HLS `manifestLoadError`; progressive "could not decode"). `mediaProxy.ts` serves from loopback with headers applied, fixing all three at once.

- **HLS playlists are rewritten, not forwarded** — segments, keys and variant playlists would otherwise hit the host with no headers. Covers bare URI lines and quoted `EXT-X-KEY`/`EXT-X-MAP`/`EXT-X-MEDIA` attributes; relative URIs resolve against the **final** (post-redirect) upstream URL.
- **A loopback URL returned from `wrap` is untouched**, else torrent/transcoder output gets double-wrapped, growing a hop per call.
- **A 4xx source fails over immediately** rather than being handed to ffmpeg, saving a wasted startup and timeout per expired URL.
- **Tokens are 16 random bytes**, not sequential integers. With `Access-Control-Allow-Origin: *` (needed for ffprobe/hls.js/Shaka/mpv/VLC), integer tokens let any page in the user's browser enumerate the session's viewing by walking them. A `Host` header not naming loopback is refused — binding to 127.0.0.1 doesn't prevent DNS rebinding.
- **`Accept-Ranges` is stated, not forwarded**; byte-zero data is never served as a mid-file range.
- **Any un-Ranged body under 4MB was once corrupted** — the manifest-sniffing branch did `.text()` then `res.end(body)`, UTF-8-mangling binary bytes (704KB segment → 1.27MB garbage). It survived because media requests almost always carry Range. Read as bytes; decode only to sniff.
- **Abandoned probe requests kept downloading the whole file.** `reader.releaseLock()` detaches but does not stop — under Electron's `net.fetch` the request lives in Chromium's network service. On Range-ignoring hosts, 3 aborted probes × 3 sources = 9 concurrent full-file downloads competing with the real one. The reader is cancelled and every upstream fetch carries an `AbortSignal` tied to the client socket (guarded on `writableEnded`, since close fires on normal finish too).
- **Segments disguised as images**: HDHub4U's playlists point at TikTok's image CDN — each segment is a real 70-byte PNG header with MPEG-TS glued behind it. No demuxer option helps; detection is PNG magic + a sync-byte run at 188-byte stride, only on routes minted by a playlist rewrite.
- **Route eviction is scheduled, not per-mint** (§6.10).

Test traps: **`MediaProxy.wrap` returns loopback URLs untouched**, so a 127.0.0.1 test origin is never proxied and tests nothing real. Regression tests must be verified to FAIL with the bug restored — a stub that ends its own body passes trivially.

### 6.7 The native engine: mpv

4K HEVC 10-bit has exactly one browser path (re-encode to 8-bit H.264 — a whole CPU core, discards HDR, flattens 5.1, downscales under 16 threads). mpv carries its own FFmpeg and hands bitstreams to D3D11VA/NVDEC/Vulkan/VideoToolbox: the same file plays untouched, full resolution, a couple of percent of one core.

**Routing is a decision, not a mode** — `shouldRouteToNativeEngine` runs *after* the browser-side decision, so removing mpv reverts every verdict exactly. Policy (`native_engine_policy`): `off`; `auto` (default — anything the browser path would re-encode or downmix: above-stereo, or lossless/object-based audio at any channel count); `aggressive`. **The channel rule replaced a codec rule** after a lossless-only rule pushed nearly all TV (modal E-AC-3 5.1 WEB-DL) to software re-encode when the GPU decodes it free.

**A stream never reaches mpv without inspection** — no raw-URL entry point, and `VideoPlayer` refuses to assign a `NATIVE_MPV` URL to the element.

- The URL handed over is the **proxied** one; headers go per-file via `loadfile`'s option map (one process serves a whole series and headers differ per episode).
- `--no-config` (a user's own config would silently change behaviour); `--ytdl=no` (wastes ~8s on failures already diagnosed).
- `video-params/pixelformat` reports the **GPU surface type** once hardware decoding runs — read `hw-pixelformat` for the real format.
- **`mpv.com`, not `.exe`** — the GUI-subsystem binary has no stdout. The Windows build is pinned to mpv's own `mingw32-full` release, which needs only Windows' own libraries (`platform/binarySources.ts`). Copies in the app's `bin` are used because they exist, so one that does not start is deleted (`discardDeadMpv`, at start-up and after a failed install). mpv is wired into `before-quit`, else it outlives the app.
- **mpv draws its own window**, so `--osc=yes`/`--osd-level=1`/`--input-vo-keyboard=yes`. But **`--input-default-bindings` stays `no`**: defaults quit on `q`/`Q`/`Ctrl+q`, and mpv exiting while playing reports `ended` → advances to the next episode. Bindings enumerated manually (`NATIVE_KEY_BINDINGS`) to match `VideoPlayer`'s (`SKIP_SECONDS` = 10 in both). `end-file` reason `quit` reports `idle`, not `ended`.
- **`--force-seekable=yes` is removed.** Three host shapes: (a) 206 + `Content-Range` + `Accept-Ranges`; (b) 206 + `Content-Range`, no `Accept-Ranges` (honest but silent); (c) `video-downloads.googleusercontent.com` — **200 and the whole file from byte 0 regardless of the Range asked**. On (c) mpv accepted the seek and satisfied it by reading-and-discarding from 0, so the timeline never moved — and **every Continue-Watching resume hit this, since resume is a seek before the first frame**. Measured: the flag never helps and actively hangs.
- **`--volume-max=100`.** mpv's default is 130 and VLC's scale goes to 512; a >100 value divided by 100 and assigned to `HTMLMediaElement.volume` throws `IndexSizeError` **inside a `useEffect`, unmounting the player**. `clampVolume` is a second line of defence in both `VideoPlayer` and `mpvEngine`.
- Echo suppression needs **two** rules: a 700ms window (`AUDIO_ECHO_MS`) ignoring incoming values while a local change settles, **and** a value record (`engineAudio`) so an engine-originated value is never pushed back to that engine. Cleared on engine change, else the first push to a fresh player is suppressed.
- **Windows embedding.** The main process gives mpv a dedicated Win32 child HWND via `--wid`. The standard React controls render through a portal into a transparent window owned by the app's main window. The owner keeps the frame, taskbar entry and fullscreen state. Mini mode and a failed overlay launch use picture cutouts in the main window. The window's fullscreen, control layout and scaling are independent. The native-window action switches presentation at the current position. Settings → Playback → Where it plays (`player_native_own_window`, this computer's, not a profile's) makes its own window the start for every film (`player/nativeWindow.ts`); never for a protected stream. The app owns the in-window timeline preview. Standalone mpv owns its own timeline.

- **An option mpv does not know ends mpv.** `--video-rotate=auto` (Dec 24) made it exit on each start, so everything meant for mpv failed or was re-encoded. `mpvOptions.ts` reads the refused option from mpv's own message; the ones in the optional group are left out and remembered, the rest still fail. `mpvMediaProfile.test.mts` hands every option the settings can produce to a real mpv (0.40 or later); a new setting goes in its list.
- **`sub-add`/`audio-add` wait for `file-loaded`.** Sent while the file is still opening, they are lost.
- **Light drawing** (`mpvMediaProfile.ts` `LIGHT_DRAWING`, `smoothPlayback.ts`). mpv's default scaling and HDR peak detection cost 5–6 times more than its `fast` profile. On Automatic the engine counts drops in 2 s windows and, after two bad ones (1 in 12 frames), sets the light options live and remembers it for this computer (`mpv_light_drawing`). Still dropping after that sets `fallingBehind`, which the player shows.

`mpvEngine.test.mts` (19 cases, real mpv against a synthesised HEVC10/AC-3-5.1 MKV) is deliberately impure — the failures live in the inter-process seam.

### 6.8 The failure ladder

element `error` → re-decide with `force` → route to mpv → skip the source.

- **The forced pass must still ask mpv.** `PlaybackEngine.prepare` once hard-set `FULL_TRANSCODE` on the forced pass, bypassing `shouldRouteToNativeEngine` — so exactly when the native engine was most needed it was guaranteed to re-encode. Traced: `hev1` 1080p probed `dash`/`hevc`, remuxed, failed in the element, re-encoded frame by frame; the same URL to mpv opens `d3d11va` in ~1s. Exclusions: `EME_NATIVE`/`requiresEmeDecryption` (mpv has no CDM). **The returned capability is rewritten** — `VideoPlayer` reads `capability.requiredStrategy`, and handing back the pre-force model loops the element on a source mpv could already play.
- **The ladder was wired to `<video>` only.** hls.js's fatal handler was one `setError()` line and Shaka's `.catch` the same shape, so `Playback error: fragParsingError` was the whole of what a viewer got from an HLS stream whose segments had downloaded intact — mpv idle, ffmpeg untried, next candidate never reached. **This is the reported "it downloads but it will not stream".** `player/playbackRecovery.ts` (pure, 16 tests) decides by *what would change the outcome*: nothing arrived → fetch again within a budget; bytes arrived and could not be read → hand to another engine (re-fetching identical bytes produces an identical refusal); budget spent → genuinely unplayable. `fragParsingError` escalates on sight; `bufferStalledError` gets one `recoverMediaError()` first. 403 retried, 404 not — same rule as `SourceCache`.
- **Three "the error outlived the failure" bugs**, all producing "it says it cannot stream while mpv is playing": `setError(null)` sat *below* the `NATIVE_MPV` early return in the attach effect (clear before the branch); `NativeEngineStage` renders `null` while holding an error and had no way to clear one — it now clears on `state === 'playing'` **for its own `url`**, since a late snapshot describing the previous source must not retire this one's failure; and the `[streamUrl]` reset effect reset every ref except the error. A `playing` listener on the element clears the error — `play` fires when `play()` is *called*, only `playing` means frames are presented.

`SourceCache.recordFailure`: **definitive** (404/410/"file is gone") drops immediately; **counted** (timeout/reset/5xx/403) needs 3 strikes, cleared by `recordSuccess`. **403 is specifically not definitive** — expired signed URLs and hotlink protection both answer 403 and both recover by re-resolving.

Genuinely dead hosts (recognise, don't re-debug): `workers.dev` 500/403, `r2.cloudflarestorage` 403 NotEntitled, pixeldrain 404, `hcdn3.hakunaymatata.com` DNS failure. Measurement trap: probing a manifest with `Range: bytes=1000000-` returns 416 (the file is a few KB) — ask for a satisfiable range or none.

### 6.9 The vendor coverage matrix — `tools/e2e/native-engine-matrix.mjs`

```
node --experimental-strip-types tools/e2e/native-engine-matrix.mjs
  [--plugins 12] [--links 2] [--only Cinefreak,HDhub4u] [--titles hindi-movie,english-series]
```

Answers "given what extensions hand back, can this app put it on screen?" Imports the shipping `MediaInspector`/`decideStrategy` (not a reimplementation), then **actually plays** each candidate via headless mpv (`--vo=null --ao=null`, full demux/decode) for a few seconds, recording playhead progress and dropped frames. **`--untimed` deliberately not passed** — it would hide sustained-realtime failures. Records **both** verdicts (with and without the native engine); a differing row is a stream that used to be re-encoded and now isn't. Hindi-title coverage is deliberate (dual-audio MKV, per-language 5.1 AC-3/E-AC-3, 10-bit HEVC cluster there).

### 6.10 The window stopped answering while a film played

Windows marks a window whose message loop has stalled 5s as "not responding"; in Electron that loop is the **main process's**. Two independent costs were paid there, both only reachable while playing + searching + mpv open.

**1. The proxy swept its whole route table on every mint.** Rewriting one HLS media playlist mints a route **per segment** (~1300 in one synchronous burst), and each mint re-swept everything; past `MAX_ROUTES` each also took the `O(n log n)` sort path. One playlist rewrite:

| routes held | before | after |
|---|---|---|
| 1,000 | 306 ms | 8 ms |
| 5,000 | 800 ms | 2 ms |
| 15,000 | 1,202 ms | 2 ms |
| **20,000 (cap)** | **6,654 ms** | **9 ms** |

The table only grows within a session (every source probed adds to it) while `ROUTE_TTL_MS` is an hour — so once a session crossed the cap it **stayed** broken, which is why it reads as "searching causes it". Fixed by changing *when*, never *which*: the expiry sweep runs at most every `SWEEP_INTERVAL_MS` (30s, against a 1h TTL), and a trim goes down to `ROUTE_LOW_WATER` (90% of cap) — trimming *to* the cap leaves the table one mint over it, so the next mint sorts again.

**2. mpv pushed a snapshot per presented frame.** Observing `time-pos` delivers a `property-change` **per frame**, not once a second. Measured (1080p25, 15s, real mpv): 451 property changes — 375 `time-pos` (25/s), 56 `demuxer-cache-time` — so 30 `emit()`/s and **60 `webContents.send`/s** (main sends `mpv:update` and `external:update` for each); 60fps doubles it. Each push re-rendered a 4,020-line `VideoPlayer` plus `NativeEngineStage`, whose snapshot effect depends on five callbacks that are fresh closures every render.

`media/mpvEmitPolicy.ts` (pure, 14 tests): state change, error, pause, track selection, volume or a different file go **immediately**; only playhead, buffer, frame rate, dropped frames and startup latency may wait `COALESCE_MS` (200ms ≈ `<video>`'s own `timeupdate` rate). Measured after: **60/s → 10/s**.

Two rules: **`COALESCEABLE` is an opt-out, not an opt-in** — a new `MpvSnapshot` field defaults to being delivered, and a test enumerates every field of the type and fails if one is neither named coalesceable nor able to make a change significant. And **the timer re-reads `snapshot()` when it fires** rather than closing over the one that started it. `teardown` clears the timer and drops `lastDelivered`, so a new session's first snapshot is always significant.

Known, not changed: `WebViewHost`'s `MAX_CONCURRENT` of 3 — three hidden Chromium windows running ad-heavy resolve pages with `backgroundThrottling: false` are a real CPU cost during playback, but they are separate processes and were not the stall.

### 6.11 PRD-40.1 Tier 1 is half-built — and it looks finished

`docs/roadmap/40.1` is **"Approved — frozen for implementation"**. Two of its Tier 1 modules were written and tested. Their wiring was re-checked on 2026-10-20:

| Module | State (2026-10-20) | Evidence |
|---|---|---|
| `media/sourceLease.ts` (`bun run test lease`) | **Wired, inert.** `PlaybackEngine.prepare` builds a `SourceLease` for each prepare and passes it to `MediaProxy.wrapLease`; `MediaProxy` keeps leases in `this.leases` and would refresh expired signed URLs through `refreshSource()`, which needs a resolver that is **never supplied** (`new SourceLease({ initialSource })` only, `playbackEngine.ts:235`): it throws "not refreshable" and a 401/403 falls through unrefreshed (checked 2026-10-21) | `playbackEngine.ts` (`new SourceLease`, `wrapLease`); `mediaProxy.ts` (`leases`) |
| `media/playbackTelemetry.ts` (`bun run test telemetry`) | **Wired.** one record per session (2026-10-23). `PlaybackEngine` opens it at prepare (a failed prepare is recorded at once, `fatal-error`). `VideoPlayer` measures the element with `player/playbackStats.ts` (first frame, play time, seeks, stalls; a wait after a seek is not a stall) and sends `media:reportPlayback(telemetryId, report)` once when the stream is left; that ends the record (`completed` if the film ended, else `user-abort`). Without a report, `close` ends it (`user-abort`) or the next prepare does (`engine-switch`); a report arriving after that amends the closed record and keeps its state. Logged as `playback_session_telemetry` and `playback_session_runtime`. Not filled: lease refreshes, reconnects, mpv runtime (mpv fires no element events). Read through `media:getPlaybackDiagnostics` (`telemetry`, `summary`) and Settings → Help → Reports for troubleshooting → **Playback sessions** (`settings/PlaybackTelemetryPanel.tsx`); `media:getPlaybackDiagnostics` still returns the ring buffer | `playbackEngine.test.mts` (one record per session; a late report amends) and `playbackStats.test.mts` |

Remaining 40.1 work: the §6 Definition of Done is not checked (the 2-hour playback with zero 403s is not measured); telemetry has no lease-refresh or mpv runtime figures (ROADMAP H2).

`§4.2` (container-aware inspection) *is* built — `mediaInspector` dispatches on `InspectionStrategyType`.

### 6.12 Probes remembered, verdicts recomputed

`media/inspectionStore.ts` is keyed on the **origin** URL, never the proxied one (a per-session token would always miss on restart). The **measurement** (codecs, bit depth, tracks) is a fact about the file and is cached; the **verdict** depends on this machine's decoders/GPU/mpv/policy and is always recomputed — caching it would be the stale-cache bug's most expensive form (install mpv, everything keeps re-encoding per a week-old record). Query strings are **not** stripped, which would merge distinct signed-URL films' codec lists.

The cache was once keyed on the loopback address (`/stream/1`, a token minted per process), so **the second film was decided from the first film's codecs**. `MediaProxy.getTargetRoute` unwraps to the upstream URL; the store refuses and prunes loopback keys.

### 6.13 Player behaviour

- **The mini player never remounts `<video>`.** Minimising is a CSS geometry change (unmounting stops the stream, loses position, renegotiates the swarm). Chrome hidden with CSS, not conditional rendering. Shortcuts disarmed in mini mode. Drag/resize is owned, not `resize:both` (can't hold aspect ratio); resizing supports Windows-style 4-corner (`nw`, `ne`, `se`, `sw`) and 4-edge handles (`n`, `s`, `e`, `w`) with 16:9 aspect locking and viewport clamping (`src/components/player/useMiniFrame.ts`).
- **Mini player mode is sticky across stream lifecycles.** Minimising persists through source resolution, failover, and episode autoplay — `startSession` and stream loaders never reset `playerMini`, so playback stays docked until the viewer explicitly clicks Expand or Close. Entering mini mode while in OS fullscreen exits fullscreen first; `toggleFullscreen` is disarmed while mini.
- **Minimise always has somewhere to go** (2026-12-23). `C`, the button and its tooltip ask `minimizeTarget` (`player/miniPlayerModel.ts`): the separate window only for a stream that has started, is not covered by a search, switch, error or privacy, and is not in mpv; the in-app corner in every other state. Each used to decide alone, and with "Separate small window" chosen both did nothing until the film played, because the window's opener needs a prepared stream. A film minimised that way starts in the corner and floats when the viewer leaves the app. Without a picture the corner shows `miniStatus` (one line, `MiniPlayerStatus.tsx`) in place of the full overlays, which stay mounted and hidden. A resume asks `PendingStart` before it opens a session, so a player closed while getting ready stays closed.
- **Player shortcuts are centralized and documented in Settings.** Keys as handled in `VideoPlayer.tsx` (2026-12-17): Play/Pause (`Space`, `K`), Fullscreen (`F`; `Esc` leaves fullscreen only when nothing else consumes it), Mute (`M`), Volume (`↑`, `↓`), Seeking (`←`, `→`, `J`, `L`, `0`–`9`, `Home`, `End`), Subtitles (`V` cycles tracks, `S` opens the subtitles panel), Mini player (`C`), Speed faster (`>`, `.`, `]`) and slower (`<`, `,`, `[`), Sources (`O` opens and closes the sources panel, which then takes the arrows and Enter), Episodes (`E` opens the episode panel, `N` next, `P` previous). Focus blurs range/button controls on shortcut keypresses to prevent focus loss. _Doc correction: earlier text listed `C` as subtitles and `>`/`<` only; the code maps `C` to the mini player._ Documented and searchable in Settings ▸ Player (`src/components/settings/PlayerShortcutsPanel.tsx`).
- **Floating playback is two mechanisms, not a scale**: in-app mini (CSS, always works), native PiP (moves the `<video>` surface; **unavailable for exactly what this app most often plays**, since mpv/VLC render in their own windows; mpv minimises to the in-app corner instead). The CloudStream window itself is never pinned (`codeRules.test.mts`): it covered whatever the viewer switched to. `isPipSupported` checks readiness *and* that the native engine isn't holding the stream. Audio-only hides the picture via `visibility`, not `display` — layout removal can stop decoding on some builds; it genuinely stops decoding on mpv (`vid=no`) but is a no-op on the element, and says so in its own help text. PiP rejection reasons are surfaced as sentences — a silent no-op button is the worst outcome.
- **Volume/mute/speed/track languages persist by language, never index** — track 2 is a different thing on every release.
- **Controls hide from one place** — a pure state machine (`player/controlsVisibility.ts`, 14 tests) polled on a timer, not `setTimeout` chains (2026-12-29). Zero-`movementX/Y` `mousemove` is never activity whether controls are visible or hidden (fixes the synthetic-event bounce loop). Fullscreen auto-hides controls and cursor (`.player--cursor-hidden`) after `1.5 s`; windowed mode hides controls after `3 s` while keeping the cursor visible (2027-01-02; were 2.5 and 5). Both are settings (Playback → Hide controls…, `player/useControlsHideDelays.ts`, per profile; `0` = never), and a change reaches an open player at once. A pointer resting on the bars doubles the timeout and never holds them for good: that kept them up after a click on the fullscreen button. Two-tier pinning keeps errors, open panels/menus (`HoverMenu`, `Menu`, `[data-popover][data-on-media]`), active drags (window/overlay `pointerup`/`pointercancel`/`blur` release guard) and windowed docked layout visible while holding already-visible controls on focus/pause without forcing hidden controls open on Spacebar/`K` or canvas click/double-click. Shared by `VideoPlayer` and `TrailerPopup`; `FloatingPlayerWindow` uses only the pointer filter and keeps its own 2.5 s timer.
- **One failure surface**: `player/PlaybackErrorPanel.tsx` (`.player__overlay` z-index 4, above `.native-stage` 3, below `.player__top` 5 and `.player-panel` 7); two stacking overlays used to render through each other. **The first action offered is Download** — decoding and fetching are different capabilities, and a 10-bit HEVC file can be undecodable here and download fine. Suppressed only when the source is dead (`describeUnreadableSource`).
- Messages flow in two columns (`.player__messages--top`/`--bottom`) with `pointer-events:none` on the stack and `auto` per child.
- `NativeEngineStage` keeps only mpv track selection and fullscreen. It once drew a duplicate transport row under `z-index:3`, beneath `.player__controls` — unclickable, and its flex overflow caused a scrollbar with nothing to scroll to (**a flex item never shrinks below its content unless told to**). `NativeEngineStage` receives the engine's own `paused` as a prop (`src/components/player/NativeEngineStage.tsx`); the element's events never fire for mpv. _Doc correction (2026-12-17): the earlier name `onPausedChange` does not exist in the code._ Buffering is deliberately **not** forwarded — that overlay's copy is torrent-specific and would lie about an HTTP stream.
- **The preparation effect keys on a serialised `activeSourceKey`, not object identity.** `activeSource?.directHeaders`/`.drm` are new objects on every `playback:update`, causing stall→teardown→re-prepare→stall loops. **Add new source fields to the key, not the dependency array.**
- **`MpvEngine.serialize` queues `open`/`stop`/`shutdown`.** `mpv:stop` (cleanup) and `mpv:open` (new mount) once fired in the same tick unordered, so the old kill landed on the newly-started process. `shutdownNow` awaits the child's actual `exit`. **`playback:stop` no longer stops mpv at all** — not every session owns a stream, and the detail page's picker starting a scrape used to kill the mini-player's film. Closing the player closes mpv. Idle mpv (`--idle=yes`) left a blank window after `stop()`; it now quits.
- **Seeking is immediate on the leading edge and coalesced on bursts** (`src/components/player/seekController.ts`, 8 tests; 2026-12-16). Single clicks and skips on direct/HLS/DASH/mpv dispatch at 0 ms (50 ms trailing coalesce for rapid bursts; 100 ms debounce for live FFmpeg transcodes). Skips `|delta| >= 5 s` and live scrubbing use mpv `absolute+keyframes` (`mode: 'fast'`), while fine ±3 s nudges and final drops use `absolute` (`mode: 'exact'`). `MpvEngine.seek` coalesces in-flight seeks, runs `--demuxer-max-back-bytes=128MiB`, applies subtitle styles on `file-loaded` only (not every `playback-restart`), and delivers `playback-restart` snapshots immediately via `deliver()`.
- **Minimal player toolbar controlled from the Options (`...`) menu** (`PlayerCopyMenu.tsx`, 2026-12-16): Playback speed, Aspect ratio, Player switcher button, and Buffered time default to off (`false`); Download button defaults to on (`true`). All five persist to settings and toggle live without closing the menu. External media apps appear in a dedicated **Open in player** section with app icons.

### 6.14 Subtitles

Android always had SubRip + WebVTT + SubStation Alpha through `juniversalchardet`; desktop had neither. `.ass`/`.ssa` went through the SubRip converter (emitting `[Script Info]`/`Dialogue:` as cues), and every download decoded as UTF-8 unconditionally, so Windows-1252/GBK subtitles got correct timing and black-diamond garbage per accent.

`electron/subtitles/convert.ts`: **UTF-8 is checked (fatal-mode `TextDecoder`), not detected** — the statistical detector only sees provably-non-UTF-8 files. **A UTF-8 detection is rejected if the decode produces U+FFFD**: `chardet` false-positives on 4-byte Windows-1252 strings, and non-fatal `TextDecoder` substitutes rather than throwing, so the substitution char *is* the error signal. ASS conversion reads the `Format:` line (order is per-file), bounds the `Dialogue:` split (commas in text), drops `\p1` drawing commands.

**Provider subtitles are a real source** — `loadLinks` returns them and `subtitles:search` merges them **ahead of** OpenSubtitles, critical for extension-sourced content with no IMDb id. Appearance is one record, two renderers (`src/utils/subtitleStyle.ts` → `::cue` vars and mpv properties; `sub-pos` counts down from 100 where the CSS lift counts up).

### 6.15 External players

| Player | Channel | Capability |
|---|---|---|
| mpv | JSON IPC via `MpvEngine` | `full` |
| VLC | built-in HTTP interface | `full` |
| MPC-HC/BE | web UI, off unless user-enabled | `none` |
| PotPlayer, IINA, Celluloid, SMPlayer | none | `none` |

VLC is launched `--extraintf http` on an OS-assigned loopback port behind a per-session password (unauthenticated by default otherwise). **Capability can downgrade at runtime** — a VLC build without its HTTP module plays fine and answers nothing, so it reports `none` after a grace period rather than offering dead controls. `transport` in `VideoPlayer` is the single "who holds this stream" answer (element/native/external); volume/mute/speed apply to all engines so a handoff-and-back doesn't reset.

The URL handed over is **proxied** (headers pre-applied — each player has an incompatible or absent way to set `Referer`). Nothing is downloaded on the user's behalf; if no player is found, official download pages open. Suppressed when the source is dead — a 404 plays no better in VLC.

### 6.16 The codec tables failed open, and Dolby Vision was invisible (2026-09-20)

Found by auditing two real source exports (273 rows, 2 titles) against the shipped
classifier rather than from a bug report. Five defects, all silent, all in the direction
that hands an undecodable stream to the `<video>` element — where the failure arrives as a
bare `error` event and the ladder attributes it to the *source*.

1. **`canPlayVideo` and `isPlayableAudioCodec` ended in `!UNSUPPORTED.has(name)`** — so a
   codec neither list had heard of was reported **playable**. The doctrine written directly
   above those sets says the opposite, and `canPlayContainer` had failed closed all along.
   Both now consult allowlists (`PLAYABLE_VIDEO` = h264/vp8/vp9/av1, `PLAYABLE_AUDIO` =
   aac/mp3/opus/vorbis/flac). **An *absent* codec still answers `true`** — "no information"
   and "declared something we cannot read" are different questions, and only the second is
   a reason to be pessimistic. A measured renderer capability still overrides in both
   directions; the allowlist is a fallback, never a veto.
2. **A manifest whose `CODECS` this build could not parse kept the `h264`/`aac` defaults.**
   `normalizeCodecFromRfc6381` returned `undefined` for anything unrecognised and both
   parsers treated that as "no CODECS attribute". So a playlist plainly announcing Dolby
   Vision or DTS was recorded as the two codecs the browser is guaranteed to accept. It
   reports `UNKNOWN_CODEC` now, which fails closed by construction.
3. **`mp4a` is a namespace, not a synonym for AAC.** The object type indication names the
   codec: `mp4a.a5` is AC-3, `mp4a.a6` is E-AC-3, `mp4a.69`/`.6b` are MP3. Collapsing the
   prefix reported the *modal provider audio* as playable — the silent-dialogue failure.
4. **Dolby Vision appeared nowhere in the pipeline.** ffprobe reports DV as plain `hevc`
   and puts the configuration record in `side_data_list`, so DV and ordinary HEVC were
   identical by name. Read from side data first, `codec_tag_string` (`dvh1`/`dvhe`/`dav1`)
   as fallback — both, because a remuxed MKV keeps the RPU and loses the tag while a
   partial-range fMP4 does the reverse. `dolbyVision` is its own field, not a flavour of
   `isHdr`: HDR10 decodes correctly and merely wants tone-mapping on a re-encode, while
   **DV profile 5 decoded by anything that ignores the RPU comes out green and magenta**
   with nothing reporting a fault. It also forces `isHdr` — profile 5 signals its transfer
   inside the RPU, so `color_transfer` is routinely `unknown`, which left `isHdr` false and
   `withFfmpegExtras` tone-maps only when `isHdr` is true. A DV release re-encoded on a
   machine without mpv therefore skipped the tone-map and came out grey: the exact failure
   §6.3's chain exists to prevent, reached through the one path that never checked.
5. **`isHdr` in the manifest parsers was `bitDepth > 8`.** 10-bit SDR is ordinary — most
   HEVC WEB-DL is exactly that — so every 10-bit playlist was HDR, and the re-encode path
   tone-mapped a picture that did not need it. Flattening a correct picture is the same
   size of error as omitting the chain on a real HDR one.

Also: the DASH rescue branch tested `avc1|hvc1|vp09|av01`, so a DV or VVC manifest laid out
that way reported `video: null` — worse than unplayable, *absent*.

**Rules:**
- **A codec name neither list recognises is undecodable.** Being wrong costs CPU; being
  wrong the other way costs the viewer the film. An absent codec is not a named unknown.
- **Never widen a codec prefix to a family.** `mp4a`, `dts*` and `dv*` each cover codecs
  with opposite playability.
- **DV is read from side data or the codec tag, never from the codec name.**
- **Bit depth is not a transfer function**, in either direction.

Verified: `bun run test container` (13 cases), **mutation-verified in all five directions** —
restoring any one fix fails at least one test. `isDolbyVisionTag` and the fail-closed
fallbacks were also exercised against a real `ffprobe` 7.1 with a `dvh1`-tagged fixture.
Full matrix (both files' formats plus MPEG-2/Xvid/VC-1/ProRes/TrueHD/8K/Hi10P) resolves to
a working strategy in every row, with and without mpv — nothing falls through.

### 6.17 Format compatibility: the catalogue and the tool inventory (issue #64)

Issue #64 asked what CloudStream can play, per container, codec, subtitle, protocol, video
technology and protection, and asked that the answer come from the binaries actually
installed, not from a hand-kept table. Three pieces, all under `electron/media/`:

- **`formatCatalog.ts`** — one row per format from the issue's tables: what the format needs
  from a tool (any-of: `decoder vvc` or `decoder libvvdec`), which engines play it, and how
  CloudStream routes it (`routed`, `unverified`, `conditional`, `not-integrated`). Adding a
  format is one row. The catalogue says what CloudStream *does*; the tools say what they *can*.
- **`formatInventory.ts`** — parsers for `ffmpeg -decoders/-demuxers/-protocols/-filters/-hwaccels`
  and `mpv --vd=help/--ad=help/--hwdec=help/--list-protocols`, and `decideFormat`, which joins
  a row with the inventories. Order matters and is tested: `not-integrated` first; then
  **`unknown` when no tool that answers that kind of question answered** (mpv does not list
  demuxers or filters, and a timed-out tool is incomplete) — never `missing`, which would tell
  the viewer to install a decoder they already have; then `missing` with the names lacking.
  Parsers are pinned to real output from ffmpeg 6.1.1 and mpv 0.37.0 in `fixtures/tool-help/`.
- **`formatSupportService.ts`** — asks each tool once (off the main thread, 15 s each), caches
  in `cs3-media-format-inventory.json` keyed by the binary's path, size and mtime, and only
  keeps complete answers, so a timeout is asked again next time. IPC
  `media:getFormatSupport({refresh?})`; Settings → Help → **Media compatibility**
  (`settings/MediaCompatibilityPanel.tsx`, words in `mediaCompatibilityModel.ts`). The group
  is folded, so nothing is asked until someone opens it.

**Listed is not played.** `ready` means the tools can read it and the route exists; real
playback of each format is the fixture matrix #64 still asks for. Hardware decoders come
from mpv's `--hwdec=help`, which lists what mpv was built with, not what this GPU does.

**Played through the app, 2026-12-22**: 31 short samples made with FFmpeg 9.1, first movement 0.25 to 2 s.
Those rows are `routed` now, and a row whose family was only partly tried says which part was not
(RMVB, RV30/40, Lagarith, WMA Pro, AMR-WB). The rest of the list still needs real files.

Subtitles reach mpv as text: the renderer reads its own `blob:` and passes the contents over IPC, so
`index.html` must keep `blob:` in `connect-src`. Without it every online, saved or neighbouring
subtitle failed silently in mpv (fixed 2026-12-22, pinned by `addNativeSubtitle.test.mts`). The stage
attaches the stream's own subtitles and selects only the chosen one.

The torrent file picker, the download filename, the resume check and everything that opens a local
file share one extension list, `src/utils/mediaContainers.ts`; before, they disagreed (a `.3gp` feature
downloaded as `.mp4`). `.iso` stays out: no player here opens a disc image as a file.

Verified: `bun run test formatInventory formatSupport mediaCompatibilityModel mediaContainers`, mutation-checked (dropping
the `unknown` branch, the demuxer family split, the complete-only cache filter or the shared
in-flight promise each fails a test).

### 6.18 Bundled media runtime per OS & universal format gaps

`tools/package/build-media-runtime.mjs` stages `desktop/media-runtime/` → `resources/media/` per target platform (resolved System-First, App-Fallback via `electron/platform/toolResolver.ts`, PRD-57):

- **Windows x64:** bundles **FFmpeg 9.1** (`ffmpeg.exe`, `ffprobe.exe`) and **mpv v0.42.0** (`mpv.exe`, `mpv.com`). In-window presentation uses Win32 child HWND (`mpvWindowsSurface.ts`) + transparent owned overlay (`mpvOverlayWindow.ts`).
- **macOS (`darwin-x64`, `darwin-arm64`):** bundles signed/notarized **FFmpeg 9.1 + FFprobe** (Martin Riedl static builds); **mpv is not bundled yet** (`required: false`; falls back to Homebrew/in-app download).
- **Linux (`linux-x64`, `linux-arm64`):** bundles BtbN GPL **FFmpeg + FFprobe**; **mpv is not bundled yet** (`required: false`; relies on distro `mpv` for VA-API/VDPAU).

**Codec & licensing facts (FFmpeg 7.1+ / mpv 0.42+):**
- **H.266 / VVC**, **xHE-AAC / USAC** (inside native `aac`), and **IAMF** demuxing are **native LGPL v2.1+** in FFmpeg 7.1+ (xHE-AAC does *not* require non-free FDK-AAC).
- **mpv 0.42+** adds native `libmpv` D3D11 render API, Dolby Vision Profile 7 enhancement layer in `vo=gpu-next`, zero-copy 4:4:4/10-bit D3D11VA, and `target-colorspace-hint=auto` by default.
- **`libmpeghdec` (MPEG-H 3D Audio)** and **`libfdk_aac`** require `--enable-nonfree` and **must never be bundled** in redistributed builds.

**Unified extension list (`src/utils/mediaContainers.ts`):** 31 video container extensions (`VIDEO_CONTAINER_EXTENSIONS`), 32 audio extensions (`AUDIO_EXTENSIONS`), 7 playlist/manifest extensions (`PLAYLIST_EXTENSIONS`: `m3u`, `m3u8`, `pls`, `xspf`, `asx`, `cue`, `mpd`), and 13 subtitle extensions (`SUBTITLE_EXTENSIONS`); `.iso` stays excluded.

**Built out-of-the-box universal media additions (2026-12-24):**
- **Playlists & Live Stream Drops (`media/playlistParser.ts`, `utils/dropSupport.ts`):** Local `.m3u`/`.m3u8` (distinguishing HLS manifests from channel/track lists with `#EXTVLCOPT` headers and `#KODIPROP` Widevine/PlayReady/ClearKey DRM), `.pls`, `.xspf`, `.asx`, and `.cue` sheets (75-fps track offsets), plus drag-and-drop for `rtsp://`, `rtmp(s)://`, `srt://`, `udp://`, `rtp://`, `mms://`, and `icecast://`.
- **Subtitles & Bitmap Sidecars (`subtitles/convert.ts`, `companion.ts`, `companionReader.ts`):** Native TTML/DFXP/IMSC1 → WebVTT conversion (`ttmlToVtt`), companion VobSub (`.idx`+`.sub`) and PGS (`.sup`) discovery via session-scoped `cs3-local-sub:` tokens for `mpv`, `hls.js` CEA-708/IMSC1 enabled, and automatic routing of bitmap-only/forced-bitmap containers to `NATIVE_MPV` under `auto` policy (`decisionEngine.ts`).
- **Shaka Multi-DRM, DASH Multi-Audio & ECS CDM (`utils/shakaConfig.ts`, `shakaSession.ts`, `media/drmRuntime.ts`):** Fixed Shaka `RequestType.LICENSE` custom header injection, added PlayReady (`com.microsoft.playready.recommendation` + legacy), Widevine `SW_SECURE_CRYPTO` + `serverCertificate`, DASH audio-track & text-track switching, non-blocking castLabs ECS `components.whenReady()` initialization, and live renderer EME key-system probing (`RendererCapabilities.eme`) reflected in `formatInventory.ts` (alongside FFmpeg 7.1+ native USAC/xHE-AAC detection).
- **Picture & Sound Profile, External Audio, Chapters, ICY & Display Sleep (`media/mpvMediaProfile.ts`, `mpvEngine.ts`, `PlayerSettings.tsx`):** Settings → Playback → **Picture and sound** (`mpv:getPictureAndSound`/`mpv:setPictureAndSound`: HDR `auto`/`tonemap`/`passthrough`, `hwdec`, surround/stereo, HDMI/S/PDIF `audio-spdif` + Windows WASAPI exclusive passthrough for Atmos/TrueHD/DTS:X, `deinterlace`, `replayGain`, `--embeddedfonts=yes`, `--gapless-audio=yes`), `ExtractorLink.audioTracks` proxied and attached via `audio-add`, `chapter-list` + live radio ICY `streamTitle` forwarded to `MpvSnapshot` and OS Media Session, `powerSaveBlocker` tied to active `mpv` playback, `win32-arm64` + `--enable-nonfree`/P0 decoder verification in `build-media-runtime.mjs`, and Linux XDG MIME types in `electron-builder.yml`.

**Corrections (2026-12-25, played in the real app):**
- **4K the renderer cannot decode in hardware goes to mpv.** `App.tsx` asks `mediaCapabilities.decodingInfo().powerEfficient` per codec (`uhdInHardware`); above 1440p, "not efficient" routes to mpv. Without mpv, 4K HDR is converted to 1080p on machines under 16 threads, and **scaled before it is tone-mapped** (0.88x to 1.68x realtime on 4 cores).
- **`-extension_picky` belongs to the HLS demuxer only.** Passed to a DASH input, FFmpeg 7.1+ refuses to start.
- **Encrypted streams never go to mpv**: it has no CDM and plays noise. ClearKey films are inspected with their key, so the sound is converted too. When the built-in player refuses such a film, the forced retry decrypts and converts it; any other encrypted stream still ends there. One key uses `-decryption_key`; several use `-decryption_keys k=v:k=v`, which older FFmpeg lacks.
- **Widevine and PlayReady do not play in the renderer.** Official Electron has neither module; on Windows they go to the protected player (section 6.4).
- **Never hide the protected player's surface; put it on standby.** Chromium loads no media in a page that was never visible, and says nothing: the stream stays on "Getting video ready". `mpvWindowsSurface.standby()` keeps it shown outside the window until there is a picture. mpv does not care.
- **PlayReady cannot be tested in CI**: Windows offers it only with a graphics chip. `node tools/e2e/format-matrix.mjs --protected` on a real PC is the test.
- **An unnamed codec is not a playable codec.** ffprobe older than the codec returns an empty name; that used to pass and played as sound over black.

**Remaining universal-player roadmap:** macOS/Linux bundled `mpv`/`libmpv` binaries, Step B `libmpv` N-API addon + Electron `sharedTexture` (`utilityProcess`), deterministic fixture corpus runner, and castLabs ECS / EVS release-fork decision gate are specified in [`docs/roadmap/2026-12-24-universal-media-support-plan.md`](../roadmap/2026-12-24-universal-media-support-plan.md).

---
