# Universal media support: what ships in the box, and how

**Status:** plan only, 2026-12-24. Nothing here is built. Builds on [the format catalogue](../../desktop/electron/media/formatCatalog.ts), [any-file-player-plan](./2026-12-22-any-file-player-plan.md), [live-tv-and-radio-plan](./2026-12-22-live-tv-and-radio-plan.md), [universal_playback](./universal_playback.md) and [the compatibility PRD](./2026-12-16%20CS3-PRD-Universal-Media-Compatibility.md). Open work is listed in [ROADMAP](./ROADMAP.md) §2.

**Goal:** a fresh install plays every format that can legally and technically be played, on Windows, macOS and Linux, with no extra downloads and no user setup. The app always says honestly what it played, what it could not, and why.

---

## 1. What "out of the box" means

Three layers must all work for a stream or file to play:

1. **Demux:** open the container (MKV, MP4, MPEG-TS, AVI, FLV, MXF, RM, …).
2. **Decode:** turn video and audio codecs into pictures and sound (H.264, HEVC, AV1, VVC, AC-3, DTS, TrueHD, …).
3. **Present:** draw the picture in our window with controls on top, and send sound to the right device (stereo, 5.1, receiver bitstream).

The app already ships FFmpeg, FFprobe and mpv in `resources/media/` (`tools/package/build-media-runtime.mjs`). mpv plays nearly every row of the catalogue when it runs as its own window (measured 2026-12-22: 31 of 31 samples played, `any-file-player-plan.md`). What is missing is layer 3 inside our window, plus a set of codecs no bundled build carries yet, plus licensed DRM, which no build can ship.

Two rules follow, and the plan obeys both:

- **No promise of "all media".** DRM needs a licence. Disc menus, Flash and some broadcast codecs need work or rights we do not have. The compatibility page must say what works on this machine, and the release notes must say the same.
- **One player, chosen by evidence.** The page engine (Chromium + hls.js + Shaka) stays for what it plays well. mpv is the universal engine. FFmpeg conversion is the last fallback, never the plan.

---

## 2. What is built today, and what is missing

Evidence lives in the files named. Code wins over this table.

| Area | Works today | Missing |
|---|---|---|
| File open, drop, `Open with` | One file list, start-up file, Windows default-player registration (any-file plan §2) | — |
| Containers and codecs through mpv | MKV, MP4/MOV, AVI, FLV, ASF, TS, MPG, OGG, 3GP, RM, VOB, MXF, NUT; H.264, HEVC, VP8/9, AV1, MPEG-1/2/4, VC-1, WMV, Theora, MJPEG, ProRes, DNxHD, FFV1; AAC, MP3, Opus, Vorbis, FLAC, PCM, AC-3, E-AC-3, DTS, TrueHD, ALAC, WMA, AMR | Rows marked `not-integrated` in the catalogue; rows marked `unverified` never played through the app |
| In-window video | Chromium path fills the window; mpv plays in its **own** window (`electron/media/mpvEngine.ts`) | mpv video inside the app window (the main gap) |
| HDR | mpv `gpu-next` can pass through or tone-map | No app profile or setting; no test on a real HDR screen |
| Subtitles | Text formats beside the film and online; ASS in mpv; bitmap tracks listed but never offered in the page player | PGS, VobSub, DVB only through mpv; TTML only in DASH; CEA-608/708 and teletext never tried |
| Streaming protocols | HTTP, HLS, DASH, RTSP, RTMP, SRT, UDP, Icecast, torrents (live TV step 5) | RTP, RTMPS not tried; MMS, RIST, LL-HLS, LL-DASH, WebRTC/WHEP, Smooth Streaming, HDS not supported |
| DRM | ClearKey; HLS AES-128/SAMPLE-AES through hls.js | Widevine, PlayReady, FairPlay (licence required) |
| Tools in the box | ffmpeg 9.0.2 and mpv 0.41.0 downloaded and staged at build time | Bundled versions differ by platform; no guarantee the same codecs on all three |

The catalogue rows `not-integrated` are: **Widevine, PlayReady, FairPlay, Marlin/Adobe/other DRM, disc DRM; DVD ISO / VIDEO_TS; Blu-ray ISO / BDMV; SWF; Smooth Streaming; HDS/F4M; WebRTC/WHEP; WebTransport/MoQ; LCEVC; 3D; 180°/360° VR; alpha-channel video.**

`unverified` rows (tool may read it, the app never proved it): VVC, EVC, AVS/AVS2/AVS3; AC-4, MPEG-H 3D, xHE-AAC/USAC, IAMF; CEA-608/708, teletext; LL-HLS, LL-DASH, RTP/SRTP, RIST, MMS; HLS SAMPLE-AES.

---

## 3. Target: the full support inventory

Every format family the app should play, with how, and priority. P0 = main films, series and live; P1 = common enough to see in reports; P2 = rare, professional or legacy; No = refused with a clear reason.

### 3.1 Containers (demux)

| Format | Priority | Engine | How |
|---|---|---|---|
| MP4 / M4V, MOV | P0 | page / mpv | Already routed |
| MKV / WebM | P0 | mpv (in window) | mpv demuxes everything; page only WebM subset |
| MPEG-TS / M2TS / MTS, MPG/MPEG, VOB | P0 | mpv | Already routed; needs in-window video |
| AVI, FLV/F4V, WMV/ASF | P0 | mpv | Already routed |
| OGG/OGV/OGM, 3GP/3G2, RM/RMVB, MXF, NUT, DivX | P1 | mpv | Catalogue says routed, some never tried; add samples (see §6) |
| BLU-RAY folder / ISO, DVD ISO / VIDEO_TS | No | mpv can open `bluray://` | Disc menus have no place in the app. Leave refused; say "disc menus are not supported" |
| SWF, HDS, Smooth Streaming | No | — | Dead or near-dead formats; no runtime exists |
| LCEVC (enhancement layer) | P2 | — | No decoder in FFmpeg or mpv; base layer still plays, which is the honest result |
| 3D, 180°/360° VR, alpha video | P2 | — | No layout, projection or transparency handling. Play 3D as 2D (mpv default); read alpha as plain video |

### 3.2 Video codecs

| Codec | Priority | Engine | How |
|---|---|---|---|
| H.264/AVC and Hi10P, HEVC and Main 10, VP8, VP9 and Profile 2, AV1 (8/10-bit), MPEG-1/2/4, VC-1, WMV1/2/3, H.263, FLV1, RealVideo, Theora, MJPEG, ProRes, DNxHD/DNxHR, CineForm, FFV1, HuffYUV/Lagarith | P0–P2 | mpv | Already listed by the bundled tools. Needs in-window video and samples for the "not tried" ones |
| H.266 / VVC | P1 | mpv | Bundled ffmpeg lists native `vvc` and mpv lists `vvc`. Test; optionally build mpv with Fraunhofer `libvvdec` (faster; some builds carry it) |
| MPEG-5 EVC | P2 | mpv | No decoder on this machine; needs libxevd in the build. Low priority |
| AVS / AVS2 / AVS3 | P2 | mpv | mpv lists `cavs` (AVS1), `libdavs2` (AVS2), `libuavs3d` (AVS3) on this build. Test |
| AV2 | P2 | mpv | Not in any release build; experimental decoders exist (`dav2d`). Track only |

### 3.3 Audio codecs

| Codec | Priority | Engine | How |
|---|---|---|---|
| AAC/HE-AAC, MP3, MP2, Opus, Vorbis, FLAC, PCM, AC-3, E-AC-3, DTS, DTS-HD, TrueHD, ALAC, WMA/WMA Pro, WavPack, AMR, APE, Cook, DSD | P0–P2 | mpv | Already listed. DTS-HD/TrueHD full quality needs bitstream to a receiver; otherwise decode to PCM |
| Dolby Atmos (E-AC-3 or TrueHD) | P0 | mpv | Decode keeps the bed (5.1/7.1); objects need receiver passthrough (`audio-spdif=ac3,eac3,dts,dts-hd,truehd`). Say that in Settings |
| DTS:X | P0 | mpv | Same passthrough rule |
| Dolby AC-4 | P1 | mpv | **Not in any standard build.** Playback of broadcasts (ATSC 3.0, some DVB) needs a build with the AC-4 decoder (e.g. ffmpeg patch from librempeg). Check licence before shipping |
| MPEG-H 3D Audio | P1 | mpv | Same: broadcast and some live streams; needs `libmpeghdec` in the build |
| xHE-AAC / USAC | P1 | mpv | Needs FDK-AAC, which is **non-free** (cannot be redistributed in a bundled FFmpeg). Either omit with a clear message or link the system's copy when present. Decide with the owner |
| IAMF | P2 | mpv | YouTube spatial audio; demuxer present, decoder not yet in release builds. Track |

### 3.4 Subtitles

| Format | Priority | How |
|---|---|---|
| SRT, WebVTT, ASS/SSA, MicroDVD, MPL2, SAMI, LRC, TTML (inside DASH, or extracted) | P0 | Already routed; ASS styling only in mpv |
| PGS, VobSub (`.idx`/`.sub`), DVB bitmap | P0 | Shown **only when mpv plays the film**. With in-window mpv this becomes normal. `.idx/.sub` beside a film must be read from the subtitle-sidecar list |
| CEA-608/708 captions | P1 | ffmpeg has `cc_dec`; hls.js and Shaka read them in manifests; mpv shows them in TS. Test in both engines |
| Teletext | P2 | mpv with `libzvbi`. Test only |

### 3.5 Streaming and transports

| Protocol | Priority | How |
|---|---|---|
| HTTP(S) with Range, HLS, HLS fMP4/CMAF, HLS AES-128, DASH, torrent/magnet, local files, Icecast | P0 | Already routed |
| RTSP, RTMP, RTMPS, SRT, UDP, RTP | P0–P1 | mpv; RTSP, RTMP, SRT, UDP are used by live TV; RTMPS/RTP are in mpv's protocol list on this build — test |
| LL-HLS, LL-DASH | P1 | hls.js and Shaka carry them; test a low-latency stream |
| RIST, MMS/MMSH | P2 | mpv lists RIST and MMS; test or mark unsupported |
| HLS SAMPLE-AES | P1 | hls.js handles it ("identity" fMP4); verify |
| WebRTC/WHEP | P2 | No player in the app. Needed only for some cameras and sports; do not promise |
| WebTransport/MoQ | No | Experimental; no content corpus |

### 3.6 HDR, colour and picture levels

| Feature | Priority | How |
|---|---|---|
| HDR10, HLG | P0 | mpv `vo=gpu-next`, `target-colorspace-hint=auto` (Windows D3D11 and Wayland support it). On an HDR display, pass metadata through; on SDR, tone-map with libplacebo. One setting: "Auto (HDR pass-through when the display supports it)" |
| HDR10+ | P0 | Dynamic metadata read by mpv/libplacebo. Output is HDR10-style dynamic hints, not native HDR10+ — say so |
| Dolby Vision profile 5, 8, 9 | P0 | mpv `gpu-next` reads the RPU and converts to HDR10-style output; it is **not** licensed Dolby Vision output. Profile 7 MEL works in current builds; FEL needs mpv 0.42+ |
| 10/12-bit, 4:2:2/4:4:4, high frame rate, interlaced, 4K/8K | P0–P1 | GPU decode and display; `bwdif`/`yadif` for interlaced already present. Tone-map and deinterlace need the same single `-vf` chain in ffmpeg fallback (already handled) |
| HDR re-encode through FFmpeg | P0 | Already requires `zscale`; tested in the catalogue. Keep "no tone-map rather than bad tone-map" |

### 3.7 Encryption and DRM (the part with a licence gate)

| System | Can ship? | How |
|---|---|---|
| ClearKey, HLS AES-128/SAMPLE-AES | Yes, today | Chromium EME / hls.js |
| **Widevine** | With agreement | **castLabs Electron for Content Security (ECS)**: a drop-in Electron fork. Call `components.whenReady()` before opening a window; the CDM is installed by Google's updater at first run, not bundled. Production builds are VMP-signed through castLabs EVS (free, signup). A Widevine licence agreement with Google is required (no fee). Linux has no VMP. Persistent offline licences are no longer supported by current Chromium CDMs — streaming only |
| **PlayReady** | Licence required | EME on Windows through the OS. Shaka configures it (`com.microsoft.playready.recommendation`); needs a Microsoft licence and, in stock Electron, a CDM that is not there. Treat as "not supported" unless a partner provides it |
| FairPlay | Mac only, licence required | Not applicable to Windows-first app |
| Marlin, Adobe Access, AACS, BD+, DVD CSS | No | No licensed path; refuse clearly |

**Decision needed from the owner:** adopting ECS changes the Electron binary for every build, adds a first-run CDM download, and needs the Google agreement. Until then, DRM stays "not supported" with a clear message. Do not claim Netflix, Prime Video or Disney+ in any copy: those are licensed services with paid terms.

---

## 4. Architecture: what changes in the app

### 4.1 Put mpv inside the window (the main work)

```
src/ player  ──►  playback:start (as today)
                    │
             PlaybackEngine.prepare ──► choose engine (as today: DIRECT page, HLS, DASH, mpv, EME)
                    │
          mpv engine (in process or utility process, libmpv)
                    │  render API:  D3D11 (Windows) · OpenGL/ANGLE or IOSurface (macOS) · EGL (Linux)
                    ▼
          shared texture / native child surface ──► <canvas> or GPU video frame in React
```

Why not keep spawning `mpv.exe --wid=<handle>`:

- The native child window paints **above** the web page. React controls cannot sit over the picture, and z-index does not help.
- ipv6.tv's shipping app (IPTVnator) tried `--wid` on macOS and got audio with a black picture; it now uses libmpv with its own render view. Many projects report the same.
- Wayland has no `wid`.
- A 2026 ecosystem exists: `libmpv` render API, mpv's new D3D11 render backend (April 2026), Electron's `sharedTexture` API (Electron 40+), and packages such as `electron-libmpv`, `electron-mpv-video` and `empv`. All are young; none is a drop-in for all three platforms.

Plan, in two steps so something ships early:

**Step A — Windows child window (`--wid`) in the app window.** Quickest proof that in-window mpv works. Create a frameless child window inside the BrowserWindow, pass its HWND to mpv, track its rect on move/resize/fullscreen (the IPC already carries window bounds in the mini-player work), and keep our React controls in a separate dock or a second transparent window above it. This is a week or two of work. It unblocks every codec on Windows, which is the main platform.

**Step B — libmpv render API with a GPU texture.** The final path on all three platforms.

| OS | Render path | Notes |
|---|---|---|
| Windows | libmpv render API with `MPV_RENDER_API_TYPE_D3D11` into a texture → Electron `sharedTexture` → `VideoFrame`/WebGPU, or ANGLE/OpenGL + shared handle | Hardware decode stays on the GPU (`d3d11va`). HDR needs a 10/16-bit texture and `vo=gpu-next` |
| macOS | libmpv `vo=libmpv` with CGL OpenGL into an IOSurface pool → CALayer presenter (empv's shape) | VideoToolbox decode with the videotoolbox-gl patch; `--wid` is not reliable here |
| Linux | Headless EGL/GBM or X11/Xwayland child window; Wayland-native later | Wayland has no `wid`. Keep the process-isolated `mpv --wid` path as fallback on X11 |

Build the addon in **C or Rust (N-API)**, kept small: create session, load URL with headers, commands/properties, track list, snapshot, render surface. Run it in an **Electron utility process** so an mpv crash costs the player, not the app (empv does this). Keep the existing `mpvEngine.ts` JSON-RPC contract as the interface; replace the transport (stdio to spawned `mpv.exe`) with the addon, so `playbackEngine`, snapshots, tracks and tests do not change shape. When the addon cannot load, fall back to the separate-window `mpv.exe` as today.

Hard rule from `AGENTS.md` §4.1: any new channel or service crosses four places together (`electron/`, `main.ts`, `preload.ts`, `src/`) and `bun run test ipc` must pass.

### 4.2 One page player policy

- Keep the page player for what Chromium decodes directly: H.264/VP9/AV1 + AAC/Opus/MP3/FLAC in MP4/WebM, HLS (hls.js), DASH (Shaka already wired as `DASH_NATIVE`) and ClearKey.
- Fix the known page gaps: **DASH audio selection** (the roadmap notes Shaka has no audio picker yet), **separate audio files** (`ExtractorLink.audioTracks`, read but never played), **TTML/IMSC1** through Shaka, and **CEA-608/708** through Shaka/hls.js.
- When a source is anything else (MKV in the page, AC-3/E-AC-3/DTS, HEVC without a platform decoder, MPEG-2, VC-1, bitmap subtitles), route to the in-window mpv engine by the existing `shouldRouteToNativeEngine` decision. Do not add a new policy; extend the same pure decision (`decisionEngine.ts`).

### 4.3 The FFmpeg fallback

Keep as is: remux with `-c:v copy`, audio transcode for the page player, 1080p downscale only when the host cannot keep real time, HDR tone-map only with `zscale`. It is the safety net when mpv cannot start or the stream is unstable in mpv.

### 4.4 What ships in `resources/media/`

Built by `tools/package/build-media-runtime.mjs`, verified by `verify-package.mjs` and checked in `smoke-package.mjs`. Today it downloads ffmpeg/ffprobe and mpv per platform. Required changes:

1. **Pin versions, verify SHA-256, record the build's codec list in the release notes.** The compatibility page reads the installed binaries anyway, but two users on two platforms should get the same result.
2. **Use the same codec set on every platform.** Prefer builds that carry `zscale`, `libdav1d`, `dca`, `truehd`, `vvc`, `libvvdec` if licence allows, `libdavs2`, `libuavs3d`, `cc_dec`, `bwdif`, `yadif`.
3. **Add a libmpv runtime** (`libmpv-2.dll`, `libmpv.2.dylib`, `libmpv.so.2`) for the render API, plus the addon binary. Keep `mpv.exe` as the fallback.
4. **Licence review per artefact.** FFmpeg and mpv are LGPL unless built with GPL parts. This app is GPL-3.0, so GPL binaries are compatible; **non-free** parts (FDK-AAC for xHE-AAC, some AC-4 patches) are not redistributable and must be excluded or resolved by a lawyer. Update `THIRD-PARTY-NOTICES.md` with every binary.
5. **No Widevine CDM in the package.** The CDM is downloaded by Google's updater at run time.

### 4.5 HDR and audio output settings (one page in Settings)

Add a small Playback → "Picture and sound" section, with safe defaults:

| Setting | Default | Effect |
|---|---|---|
| HDR | Auto | HDR10/HLG pass-through when the display is HDR; otherwise tone-map to SDR. "Always tone-map" and "Always pass through" as overrides |
| Dolby Vision | Let mpv handle (no RPU = green/magenta; never fall back to a decoder that ignores the RPU) | `gpu-next` reads the RPU and outputs HDR10-style; the page says "not licensed Dolby Vision" |
| Audio channels | Keep source layout | 5.1/7.1 stays when the output supports it; one click for "stereo downmix" |
| Audio passthrough | Off | `audio-spdif=ac3,eac3,dts,dts-hd,truehd` for a receiver (AC-3/E-AC-3/DTS/TrueHD/Atmos/DTS:X full quality) |
| Hardware decoding | Auto-safe | `hwdec=auto-safe` (d3d11va / VideoToolbox / NVDEC); never `auto` unsafe |

These follow mpv's current options: `--vo=gpu-next`, `--target-colorspace-hint=auto`, `--target-colorspace-hint-mode` (default `target` = mpv tone-maps; `source`/`source-dynamic` = pass-through). Do not hard-code a `mpv.conf`: pass `--no-config` and set only what the app decides, as the code already does.

---

## 5. Work plan

Each phase is independently shippable. None needs a provider-specific branch.

| Phase | Work | Exit check |
|---|---|---|
| 0. Samples | Generate a local sample set (FFmpeg + small public files) for every row in §3, stored outside git with a script to rebuild. Fill the "no sample could be made" list from the any-file plan: RMVB, RV30/40, Lagarith, VVC, AVS, DTS-HD, Atmos, APE, DSD, Cook, xHE-AAC, IAMF, PGS, CEA-608/708, Dolby Vision, HDR10+ | Every catalogue row has a sample or is marked impossible, with a reason |
| 1. Catalogue truth | Make `formatInventory` mark a row `ready` only after that sample played in **both** the page and mpv paths; add a "works in the app window" flag; show last-played date in Settings → Help → Media compatibility | The page never says "ready" for something untested (today's "not tried" notes become real states) |
| 2. Windows in-window mpv (Step A) | Child window + mpv `--wid`, rect tracking, controls in a predictable place, fullscreen, mini player, audio-only | Real film and 3 live channels play inside the window; controls usable; no black frames on resize/fullscreen |
| 3. Render API and addon (Step B) | N-API addon, D3D11 first, then macOS IOSurface, then Linux; utility-process isolation; keep `mpvEngine.ts` contract; fall back to spawned mpv | On all three OSes video is a texture/child view inside the React layout; an mpv crash is recovered; tests of the contract pass |
| 4. HDR and audio settings | Picture-and-sound section; mpv profiles for HDR/SDR/passthrough; Windows HDR test on a real display | Checked on an HDR display and an SDR display; 5.1 and bitstream checked on a receiver or a second machine |
| 5. Codec additions | AC-4, MPEG-H, VVC/libvvdec, AV2 decision per licence; build or source the binaries; re-probe; remove the "unverified" statuses | Samples of each play in the app; the compatibility page says how |
| 6. Page fixes | DASH audio picker; separate audio-file tracks; CEA-608/708; TTML; SAMPLE-AES | Each checked in the page player |
| 7. DRM decision | Measure how many enabled providers actually serve Widevine or PlayReady (provider audit stage S0–S10). If real demand: adopt ECS, sign the Google agreement, EVS signing, CDM wait before window. Otherwise close with a clear unsupported message | A decision note; if adopted, one Widevine test stream plays, and a non-DRM install still starts with no CDM download |
| 8. Docs and copy | Update `AGENTS.md`, `docs/agents/media.md`, `docs/PRD/20-limitations-and-constraints.md`, the compatibility page and README with the measured support matrix per OS | No sentence claims more than a test proved |

Not to build: disc menus, Flash, Smooth Streaming/HDS, WebRTC/WHEP, MoQ, 3D/VR/alpha, a second transcoder, ffmpeg.wasm, WebCodecs. Each is refused in §3 with a reason, and that is the correct end state.

---

## 6. Tests and evidence

- **Sample corpus:** a script in `tools/` builds every sample deterministically (FFmpeg) and records its expected tracks; a few public-domain files cover what FFmpeg cannot encode (Dolby Vision, HDR10+, xHE-AAC, AC-4, IAMF, DTS:X, Atmos, PGS/VobSub/DVB). Keep the corpus out of git; keep the script and the manifest in.
- **Playback matrix test:** for each sample, open it the way a dropped file is opened, assert movement, audio progress and decoded tracks within 5 s, on both engines where both apply. Extend the existing per-preset tests (`media`, `native`, `pipeline`) rather than adding a suite beside them.
- **Fail-with-bug rule:** every new decision rule gets a `*.test.mts` beside it and must be seen to fail when the bug is restored (`AGENTS.md` §3.2). "A decoder is listed" never counts as "it plays" — this is the catalogue's own rule too.
- **Packaged smoke:** `verify-package.mjs` must name the libmpv runtime and addon for the target CPU, the same way it names ffmpeg and mpv now; `smoke-package.mjs --deep` plays one MKV+E-AC-3 and one 10-bit HEVC sample end to end.
- **Real hardware only:** HDR, Dolby Vision, 5.1/bitstream passthrough, hardware decoding and fullscreen on multiple displays cannot be checked in CI or a headless session. List them as "not checked" until someone runs them, as the any-file plan already does.

---

## 7. Risks and open decisions

| Risk | Mitigation |
|---|---|
| Native addon breaks builds, packaging or signatures on each OS | Small addon, utility process, spawned-mpv fallback, build in CI on all three OSes before adding to release |
| A bundled GPL or non-free binary changes licence duties | Per-binary audit; LGPL builds where simple; no FDK-AAC/AC-4 in the bundle unless a licence allows; update `THIRD-PARTY-NOTICES.md` |
| HDR "looks washed out" on mixed systems | Default Auto; test on real screens; `target-colorspace-hint=auto` with `gpu-next`; never call Dolby Vision output "Dolby Vision" |
| Widevine adoption changes the runtime for everyone | Decision gate §5 phase 7; measure first; keep the app usable with no CDM |
| "Universal" marketing promise creates bug reports for DRM and disc content | Publish the measured matrix per OS; compatibility page says what works on this machine; errors name the real reason |
| Catalogue and reality drift again | Phase 1 stops marking rows `ready` without a played sample; the page reads the installed binaries every time the binary changes |

Decisions for the owner: (1) adopt castLabs ECS and the Google Widevine agreement, yes or no; (2) allow non-free decoders (FDK-AAC for xHE-AAC, AC-4 patch) or ship without them; (3) accept a native addon in the release matrix (three extra builds and a crash-recovery path).

---

## Sources

- mpv libmpv embedding and render API: <https://github.com/mpv-player/mpv-examples/blob/master/libmpv/README.md>, <https://github.com/mpv-player/mpv/blob/master/include/mpv/render.h>, D3D11 backend <https://github.com/mpv-player/mpv/blob/master/include/mpv/render_d3d11.h>
- HDR pass-through and tone mapping: <https://mpv.io/manual/stable> (`--target-colorspace-hint`), <https://cfelicio.com/mpv-hdr-guide-2026>, <https://r-htpc.github.io/wiki/hdr>
- Embedded libmpv in Electron: <https://github.com/linmi/empv>, <https://github.com/REVENGE977/electron-libmpv>, <https://github.com/RisingCloud-ui/electron-mpv-canvas>, <https://github.com/4gray/iptvnator/blob/master/docs/architecture/embedded-mpv-native.md>, Electron shared textures <https://www.electronjs.org/docs/latest/api/shared-texture>
- Widevine in Electron: <https://github.com/castlabs/electron-releases>, <https://github.com/castlabs/electron-releases/blob/master/docs/api/components.md>, EVS <https://github.com/castlabs/electron-releases/wiki/EVS>
- Shaka Player DRM and formats: <https://github.com/shaka-project/shaka-player/blob/main/README.md>, <https://shaka-project.github.io/shaka-player/docs/api/tutorial-drm-config.html>
- VVC, AC-4, AV2 in mpv builds: <https://github.com/AdventurerRussia/mpv-ac4-nvJPEG2000-VVdeC-AV2>, <https://github.com/MartinEesmaa/VVCEasy/blob/master/MPV.md>, <https://github.com/gianni-rosato/mpv-build-vvc>
- FFmpeg licence: <https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md>
