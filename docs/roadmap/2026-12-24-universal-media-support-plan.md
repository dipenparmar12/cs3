# Universal Media Support: Out-of-the-Box Architecture, Format Matrix & Implementation Guide

**Status:** Expanded specification & implementation blueprint, 2026-12-24. Builds on [the format catalogue](../../desktop/electron/media/formatCatalog.ts), [domain media notes](../agents/media.md), [any-file-player-plan](./2026-12-22-any-file-player-plan.md), [live-tv-and-radio-plan](./2026-12-22-live-tv-and-radio-plan.md), [audio-player-plan](./2026-12-24-audio-player-sidebar-services-live-ux.md), [universal_playback](./universal_playback.md), and [the compatibility PRD](./2026-12-16%20CS3-PRD-Universal-Media-Compatibility.md). Open work is tracked in [ROADMAP](./ROADMAP.md) §2.

**Goal:** A fresh install of CloudStream 3 Desktop plays every video, audio, live stream, subtitle, and playlist format that can legally and technically be played—on **Windows, macOS, and Linux**—with **zero extra downloads and zero user setup**. Where a format cannot be played due to DRM licensing, missing hardware, or unsupported legacy runtimes, the app explains the exact reason honestly and never silently drops audio, garbles colors, or hangs.

---

## 1. Core Principles & What "Out of the Box" Actually Means

For any local file, remote URL, torrent, live broadcast, or extension link to play cleanly, **five layers** must succeed end-to-end:

1. **Ingest & Transport:** Resolve the source and deliver bytes reliably—HTTP(S) with `Range` and custom headers (`Referer`/`User-Agent`/`Cookie`), HLS, MPEG-DASH, RTSP/RTMP/SRT/UDP/RTP/Icecast, BitTorrent/Magnet, local files, or playlist files (`.m3u`, `.m3u8`, `.pls`, `.xspf`, `.cue`).
2. **Demux & Container Parsing:** Open the container and read streams, chapters, attachments (embedded fonts, cover art), and side data (HDR10+, Dolby Vision RPU, rotation matrices).
3. **Decode:** Turn compressed video, audio, and subtitle bitstreams into uncompressed frames, PCM/bitstream audio, and timed cues—preferring GPU hardware decoding (`D3D11VA`/`NVDEC`/`VideoToolbox`/`VA-API`/`Vulkan`) with automatic software fallback.
4. **Color, Audio & Subtitle Processing:** Handle HDR10/HLG/HDR10+/Dolby Vision (pass-through on HDR displays, `libplacebo` tone-mapping on SDR displays), deinterlacing (`bwdif`/`yadif`), multi-channel layout or HDMI/S/PDIF bitstream passthrough (`audio-spdif`), and styled/bitmap subtitles (`libass`, PGS/VobSub/DVB).
5. **Present:** Composite the video surface **inside the CloudStream window** with our React controls, OSD, mini-player, and OS media controls (SMTC / MPRIS / Now Playing)—never breaking z-order, fullscreen, or keyboard focus.

### Non-negotiable rules

- **Never transcode when native decode is available.** Re-encoding 4K 10-bit HEVC in software runs at 0.47× realtime on ordinary CPUs, discards HDR, and flattens 5.1/7.1 audio. FFmpeg transcoding is strictly the **last-resort safety net**, never the primary path.
- **No false "plays everything" marketing.** Licensed DRM (Widevine L1/L3, PlayReady, FairPlay), encrypted optical disc menus (AACS/BD+/CSS), Flash (`.swf`), and non-free redistributable decoders (`--enable-nonfree`) have hard legal or technical gates. Every limitation is disclosed clearly in Settings → Help → **Media compatibility** and in release notes.
- **"Listed by a tool" is not "Verified playback."** A format row is marked `verified` only after an actual media fixture has been opened through CloudStream's shipping pipeline and produced real playhead movement and decoded audio/video frames.
- **One decision engine, driven by measured facts.** Never guess codecs from URLs or file extensions. Always inspect (`MediaInspector` + `ffprobe` / manifest body) and decide purely (`decisionEngine.ts`).

---

## 2. Current Baseline vs. Gaps (Audited 2026-12-24)

Code is the source of truth (`docs/agents/media.md`, `desktop/electron/media/`, `tools/package/build-media-runtime.mjs`).

| Area | Built & Shipped Today | Remaining Gaps to Close |
|---|---|---|
| **Bundled runtime (`resources/media/`)** | Windows x64 bundles **FFmpeg 9.1** (`ffmpeg.exe`, `ffprobe.exe`) and **mpv v0.42.0** (`mpv.exe`, `mpv.com`). macOS (`darwin-x64`, `darwin-arm64`) bundles FFmpeg 9.1 + FFprobe. Linux (`linux-x64`, `linux-arm64`) bundles BtbN GPL FFmpeg + FFprobe. | **macOS and Linux do not bundle `mpv` yet** (`required: false` in `build-media-runtime.mjs`). Codec/filter parity across all 3 OSes is not enforced by a CI manifest check. `libmpv` shared libraries are not yet bundled. |
| **In-window mpv presentation** | **Windows Step A is built** (`mpvWindowsSurface.ts` + `mpvOverlayWindow.ts`): dedicated Win32 child HWND (`--wid`) with a transparent owned overlay window for React controls, cutouts for mini-mode, and standalone-window toggle. | **Cross-platform Step B (`libmpv` render API + GPU shared textures)** is not yet built. macOS (`--wid` produces black frames) and Linux Wayland (no `wid`) still fall back to standalone mpv windows. |
| **Containers & Codecs (via mpv)** | 31 of 31 FFmpeg-generated fixtures played in 0.25–2 s (`any-file-player-plan.md`). Covers MP4/MOV/MKV/WebM/AVI/FLV/ASF/TS/MPG/VOB/OGV/3GP/RM/MXF/NUT/DivX; H.264/HEVC/AV1/VP8/VP9/MPEG-1/2/4/VC-1/WMV/Theora/ProRes/DNxHD/FFV1; AAC/MP3/Opus/Vorbis/FLAC/PCM/AC-3/E-AC-3/DTS/TrueHD/ALAC/WMA/WavPack/AMR. | 18+ format rows in `formatCatalog.ts` are still `unverified` or partially verified (RMVB, RV30/40, Lagarith, VVC/H.266, EVC, AVS2/AVS3, AV2, DTS-HD, DTS:X, Atmos, APE, DSD, Cook, AC-4, MPEG-H, xHE-AAC/USAC, IAMF, PGS, CEA-608/708, Dolby Vision, HDR10+). |
| **HDR & Dolby Vision** | mpv 0.42.0 includes `vo=gpu-next` (`libplacebo`), `target-colorspace-hint=auto`, Dolby Vision P5/P7/P8, and zero-copy 4:4:4/10-bit D3D11VA. FFmpeg fallback enforces `zscale` tone-mapping. | No user-facing **Picture & Sound** settings panel yet (HDR Auto / Tone-map / Pass-through, Dolby Vision mode, HDMI/S/PDIF audio passthrough `audio-spdif`, WASAPI exclusive mode, hardware decode policy). Not yet validated on real HDR displays or AV receivers. |
| **Page engine (Chromium + hls.js + Shaka)** | Direct play for MP4/WebM (H.264/VP8/VP9/AV1 + AAC/Opus/MP3/FLAC), HLS (`hls.js`), DASH (`Shaka`), ClearKey EME, progressive audio-only mode (`audioContainer.ts`). | **Shaka DASH audio track picker** missing; **`ExtractorLink.audioTracks`** (separate external audio tracks) parsed but not played; **TTML/IMSC1** only inside DASH; **CEA-608/708** and **HLS SAMPLE-AES** unverified; **LL-HLS / LL-DASH** unverified. |
| **Subtitles** | Auto-loads local sidecar text subs (`SRT`, `VTT`, `ASS`, `SSA`, `SAMI`, `MicroDVD`, `MPL2`, `LRC`), charset detection (`convert.ts`), embedded text extraction, provider + OpenSubtitles merge, ASS styling in mpv. | Local VobSub **`.idx` + `.sub`** sidecars not auto-loaded; bitmap subs (PGS/VobSub/DVB) only work when routed to mpv; Teletext (`libzvbi`) unverified; MKV embedded font fallback / `libass` fontconfig config needs packaging review. |
| **Standalone Audio, Radio & Playlists** | `AUDIO_EXTENSIONS` in `mediaContainers.ts` (21 extensions), `audioPresentation.ts`, `audioContainer.ts` (FLAC/Ogg/WAV/MP3), Icecast/SHOUTcast radio. | Missing **playlist file ingestion** (`.m3u`, `.m3u8`, `.pls`, `.xspf`, `.cue` cue sheets), **gapless audio queue**, **ReplayGain** (`replaygain=track/album`), **embedded cover art & tag display** (ID3v2/Vorbis/MP4/APEv2), **M4B/Opus audiobook chapters**, and **ICY stream metadata** updates. |
| **Streaming Protocols** | HTTP(S) Range, HLS, HLS CMAF/fMP4, DASH, BitTorrent/Magnet, RTSP, RTMP, SRT, UDP, Icecast. | **RTMPS, RTP/SRTP, UDP multicast, RIST, MMS/MMSH, LL-HLS, LL-DASH** not yet verified end-to-end. |
| **DRM & Protection** | ClearKey (Chromium EME + progressive FFmpeg `-decryption_keys`), HLS AES-128. | **Widevine (L3/L1)** and **PlayReady** not integrated (requires castLabs ECS + Google Widevine agreement / EVS signing decision gate). |
| **OS Integration** | Windows default-player registration (`any-file-player-plan.md`), single `mediaContainers.ts` extension list, file-at-launch & drag-and-drop. | macOS `CFBundleDocumentTypes` / `open-file` and Linux `.desktop` MIME associations; OS media controls (**Windows SMTC, macOS Now Playing, Linux MPRIS** via `navigator.mediaSession` + main-process bridge for mpv); power-save blocker verification across engines. |

---

## 3. Complete Universal Media Support Matrix (All 9 Domains)

Priority tiers:
- **P0** — Essential for mainstream films, TV series, anime, live TV, and everyday local files. Must work out of the box on all 3 OSes.
- **P1** — Common in broadcasts, high-end rips, audiophile libraries, or regional sources. Must work out of the box where legally redistributable.
- **P2** — Archival, legacy, or professional formats. Supported automatically through bundled FFmpeg/mpv decoders where free/open-source.
- **No / Gated** — Explicitly refused or behind an owner/licensing gate, with a clear user-facing explanation.

### 3.1 Containers, Demuxers & Playlist Formats

| Format / Extension | Priority | Primary Engine | Fallback | Notes & Action Required |
|---|---|---|---|---|
| **MP4 / M4V / M4A / M4B / F4V** | P0 | Chromium / mpv | FFmpeg remux | Already routed. Add M4B chapter & cover-art extraction. |
| **MKV / MKA / WebM** | P0 | mpv (in-window) | Chromium (WebM) / FFmpeg remux | Chromium only demuxes VP8/VP9/AV1 + Opus/Vorbis; all other MKV routes to mpv. Preserve chapters, editions, and embedded font attachments. |
| **MPEG-TS / M2TS / MTS** | P0 | mpv | FFmpeg remux | Used by Blu-ray remuxes, IPTV, and HLS segments. Includes PNG-header-disguised TS stripping in `MediaProxy`. |
| **MPG / MPEG / M2V / VOB / EVO** | P0 | mpv | FFmpeg | Unencrypted DVD/broadcast streams. |
| **MOV (QuickTime)** | P0 | mpv / Chromium | FFmpeg | ProRes/PCM MOV routes to mpv; H.264/AAC MOV plays directly. |
| **AVI / DivX (`.divx`)** | P0 | mpv | FFmpeg | Legacy releases; verify packed B-frames & OpenDML >4 GB AVI. |
| **FLV / WMV / ASF** | P0 | mpv | FFmpeg | Legacy web/Windows streams. |
| **OGG / OGV / OGM / OGA / OPUS** | P1 | mpv / Chromium | FFmpeg | Verify OGM (Ogg Media with embedded SRT/chapters). |
| **3GP / 3G2** | P1 | mpv | FFmpeg | Mobile recordings. |
| **RM / RMVB (RealMedia)** | P1 | mpv | — | Add RMVB (RV30/RV40 + Cook) test fixture. |
| **MXF / NUT / GXF / Y4M** | P2 | mpv | FFmpeg | Broadcast/pro/archival containers. |
| **Audio Containers:** `.mp3`, `.flac`, `.wav`, `.aiff`/`.aif`, `.wv`, `.ape`, `.tta`, `.dsf`, `.dff`, `.caf`, `.au`, `.amr`, `.ac3`, `.eac3`, `.dts`, `.thd`, `.wma` | P0–P1 | mpv / Chromium | FFmpeg (`-vn`) | Add `.aif`, `.caf`, `.tta`, `.mka`, `.ogg` consistently to `AUDIO_EXTENSIONS` in `mediaContainers.ts`. |
| **Playlist Formats:** `.m3u`, `.m3u8`, `.pls`, `.xspf`, `.asx`, `.cue` | P1 | App Playlist Parser → Queue | mpv | **Missing today for local drop/open.** Parse playlists into the player queue (preserving `#EXTINF`, `#EXTVLCOPT` headers, and `.cue` track offsets for single-file FLAC/APE albums). |
| **Archive Streaming (uncompressed `.zip`/`.rar`/`.tar`)** | P2 | — (optional) | Extract first | mpv supports `archive://` when built with `libarchive`. Low priority; document if enabled. |
| **DVD ISO / `VIDEO_TS`, Blu-ray ISO / `BDMV`** | No | — | — | Interactive disc menus (`libdvdnav`/`libbluray` BD-J JVM) are out of scope. Keep refused with clear message ("Disc images and menus are not supported; play the `.m2ts` or `.vob` stream directly"). |
| **SWF (Flash)** | No | — | — | Dead runtime; refuse explicitly. |

### 3.2 Video Codecs

| Codec | Priority | Engine | Hardware Decode | Bundling / License / Action |
|---|---|---|---|---|
| **H.264 / AVC** (8-bit & Hi10P 10-bit) | P0 | Chromium (8-bit) / mpv (Hi10P) | D3D11VA, NVDEC, VideoToolbox, VA-API (8-bit); SW for Hi10P | Shipped. Always route Hi10P (anime releases) to mpv software decode. |
| **H.265 / HEVC** (Main, Main 10, 4:2:2, 4:4:4) | P0 | mpv (primary) / Chromium (if platform HEVC) | D3D11VA, NVDEC, VideoToolbox, VA-API (mpv 0.42 adds 4:4:4/10-bit zero-copy D3D11VA) | Shipped. Verify hardware decode on Intel/NVIDIA/AMD/Apple Silicon. |
| **AV1** (8-bit & 10-bit) | P0 | Chromium / mpv (`libdav1d`) | D3D11VA (RTX 30+/RX 6000+/Intel Arc/11th+), Apple M3+, VA-API | Shipped (`libdav1d` software fallback is fast even at 4K). |
| **VP8 / VP9 / VP9 Profile 2 (10-bit HDR)** | P0 | Chromium / mpv | D3D11VA, NVDEC, VideoToolbox, VA-API | Shipped. YouTube 4K HDR uses VP9 Profile 2. |
| **H.266 / VVC** | P1 | mpv (FFmpeg native `vvc` / `libvvdec`) | Intel QSV / Lunar Lake+ (where supported); AVX2 SW | **FFmpeg 7.1+ ships a stable native LGPL v2.1+ VVC decoder** (AVX2-optimized). Verify with a real VVC fixture; optionally prefer builds with `libvvdec` if faster. Note patent-pool disclaimer in legal review. |
| **MPEG-1 / MPEG-2** | P0 | mpv | D3D11VA, NVDEC, VA-API | Shipped. Broadcast TV / DVD rips. |
| **MPEG-4 Part 2 (DivX / Xvid / MSMPEG4)** | P1 | mpv | SW (fast) | Shipped. |
| **VC-1 / WMV1 / WMV2 / WMV3** | P1 | mpv | D3D11VA / SW | Shipped. Legacy Blu-ray & Windows Media. |
| **H.263 / Sorenson FLV1 / VP6 / VP7 / Theora / MJPEG / RealVideo (RV10–RV40)** | P1–P2 | mpv | SW | Shipped. Add RV30/RV40 test fixtures. |
| **ProRes / DNxHD / DNxHR / CineForm (`cfhd`) / FFV1 / HuffYUV / Lagarith / UtVideo / MagicYUV** | P2 | mpv | VideoToolbox (ProRes on macOS) / SW | Shipped in FFmpeg/mpv. Add Lagarith fixture. |
| **AVS / AVS2 / AVS3** | P2 | mpv (`cavs`, `libdavs2`, `libuavs3d`) | SW | Present in full builds; verify with broadcast fixtures. |
| **MPEG-5 EVC** | P2 | mpv (`libxevd`) | SW | Only if build includes `libxevd`; low priority. |
| **AV2** | P2 | Track only | — | Not in mainstream release builds yet; track `dav2d`. |
| **MPEG-5 LCEVC** | No / P2 | Base layer only | — | Enhancement layer requires proprietary/separate integration; base layer (H.264/HEVC/AV1) plays normally. |

### 3.3 Audio Codecs, Spatial Audio & Bitstream Passthrough

| Codec | Priority | Engine | License & Bundling Status | Playback Behaviour & Action |
|---|---|---|---|---|
| **AAC / AAC-LC / HE-AAC / HE-AAC v2** | P0 | Chromium / mpv | Native LGPL | Shipped. |
| **xHE-AAC / USAC** | P1 | mpv (FFmpeg 7.1+ native `aac` USAC decoder) | **Native LGPL v2.1+ in FFmpeg 7.1+** (does **not** require non-free FDK-AAC!) | **Correction from earlier draft:** FFmpeg 7.1+ decodes xHE-AAC/USAC natively inside `libavcodec`'s `aac` decoder. Add a real xHE-AAC test vector and verify loudness/DRC handling (`--audio-normalize-downmix`). |
| **MP3 / MP2 / MP1 / Opus / Vorbis** | P0 | Chromium / mpv | Native LGPL / BSD | Shipped. |
| **FLAC / ALAC / PCM (WAV/AIFF/Blu-ray/DVD)** | P0 | Chromium (FLAC/PCM) / mpv (all) | Native LGPL | Shipped. Route >2ch or >48kHz/24-bit lossless to mpv to preserve bit-depth/layout. |
| **AC-3 (Dolby Digital) / E-AC-3 (Dolby Digital Plus)** | P0 | mpv / FFmpeg fallback | Native LGPL | Shipped. Chromium cannot decode; `auto` policy routes 5.1+ to mpv automatically. |
| **DTS / DTS-HD HRA / DTS-HD MA** | P0 | mpv (`dca`) | Native LGPL | Software-decodes core + lossless MA to multi-channel PCM, or bitstreams untouched via `audio-spdif=dts,dts-hd`. |
| **Dolby TrueHD / MLP** | P0 | mpv (`truehd`) | Native LGPL | Software-decodes lossless 5.1/7.1 PCM, or bitstreams untouched via `audio-spdif=truehd`. |
| **Dolby Atmos (E-AC-3 JOC & TrueHD)** | P0 | mpv | Native LGPL (bed decode) / Passthrough (objects) | **Software decode preserves the 5.1/7.1 bed (objects lost); full Atmos requires HDMI bitstream passthrough** (`audio-spdif=eac3,truehd` + WASAPI exclusive on Windows). Surface this clearly in Settings → Picture & Sound. |
| **DTS:X** | P0 | mpv (`dca`) | Native LGPL (bed) / Passthrough (objects) | Same passthrough rule: `audio-spdif=dts-hd` to a DTS:X AVR. |
| **IAMF (Immersive Audio Model and Format)** | P2 | mpv / FFmpeg 7.1+ | **Native LGPL v2.1+ & AOMedia royalty-free** | FFmpeg 7.1+ has production-ready IAMF demuxer/muxer. Track mpv spatial downmix integration as YouTube/AOMedia adoption grows. |
| **WMA / WMA Pro / WMA Lossless** | P1 | mpv | Native LGPL | Shipped; verify WMA Pro / Lossless fixtures. |
| **APE (Monkey's Audio) / WavPack / TTA / Shorten / TAK** | P1–P2 | mpv | Native LGPL | Shipped; verify APE fixture. |
| **DSD (`.dsf` / `.dff`)** | P2 | mpv (`dsd_lsbf`/`dsd_msbf`) | Native LGPL | Decoded to high-res PCM in mpv. Verify fixture. |
| **AMR-NB / AMR-WB / Speex / G.726 / Cook (RealAudio) / ATRAC3** | P2 | mpv | Native LGPL | Legacy/mobile/broadcast; verify AMR-WB & Cook fixtures. |
| **Dolby AC-4** | P1 (gated) | — (unless patched) | **Not in upstream FFmpeg.** Out-of-tree patches exist (e.g. `librempeg`), with patent/licensing implications. | Do **not** bundle unreviewed AC-4 patches by default. If a user's system FFmpeg/mpv carries `ac4`, `formatInventory` detects and uses it automatically. |
| **MPEG-H 3D Audio** | P1 (gated) | — | **Requires `--enable-libmpeghdec --enable-nonfree` in FFmpeg — legally non-redistributable!** | **Cannot be bundled.** Never enable `--enable-nonfree` in shipped builds. Detect system binary if user-installed; otherwise report honestly. |

### 3.4 Subtitles, Captions & Lyrics

| Format | Priority | Engine | How & Missing Work |
|---|---|---|---|
| **SRT (SubRip) / WebVTT (`.vtt`)** | P0 | Chromium / mpv | Already routed with tolerant parser + fatal-UTF-8 / `chardet` charset detection (`electron/subtitles/convert.ts`). |
| **ASS / SSA (SubStation Alpha)** | P0 | mpv (`libass`) / Chromium (plain fallback) | Full animation, positioning, `\pos`/`\move`/`\clip`, karaoke, and **embedded MKV fonts** work natively in mpv (`libass`). Ensure `sub-fonts-dir` / fontconfig works cleanly in packaged builds on Windows/macOS/Linux. Optional future enhancement: `JASSUB` (WASM `libass`) if styled ASS is ever needed on the Chromium path. |
| **PGS / SUP (Blu-ray bitmap)** | P0 | mpv (`pgssub`) | Works in mpv; **never** route a stream with active/selected PGS subtitles to Chromium. Add PGS test fixture. |
| **VobSub (`.idx` + `.sub` DVD bitmap)** | P0 | mpv (`dvdsub`) | Works embedded in MKV/VOB via mpv. **Missing work:** auto-detect companion `.idx`+`.sub` pairs beside local files and pass them to mpv via `sub-add`. |
| **DVB Bitmap Subtitles (`dvbsub`)** | P0 | mpv | Common in European/Asian IPTV & MPEG-TS live TV. Works in mpv. |
| **TTML / DFXP / IMSC1 / SMPTE-TT** | P1 | Shaka (DASH) / mpv (extracted) | **Missing work:** convert standalone `.ttml`/`.dfxp` sidecar files to WebVTT in `electron/subtitles/convert.ts` so they also work outside DASH. |
| **CEA-608 / CEA-708 Closed Captions** | P1 | hls.js / Shaka / mpv (`cc_dec`) | **Missing work:** verify captions in HLS, DASH, and MPEG-TS live streams across both engines; expose CC tracks in the unified subtitle menu. |
| **MicroDVD (`.sub`), MPL2, SAMI (`.smi`), LRC (`.lrc`)** | P1 | Chromium / mpv | Already routed for local sidecars. Add timed lyrics view support for LRC in audio-only mode. |
| **WebVTT-in-MP4 (`wvtt`) & Timed Text (`tx3g`/`mov_text`)** | P1 | mpv / FFmpeg extraction | Handled by mpv and `TEXT_SUBTITLE_CODECS` in `decisionEngine.ts`. |
| **Teletext (`libzvbi`)** | P2 | mpv | Broadcast IPTV only; verify if bundled mpv includes `libzvbi`, else mark conditional. |

### 3.5 Streaming Protocols & Network Transports

| Protocol | Priority | Engine | How & Missing Work |
|---|---|---|---|
| **HTTP / HTTPS (with Range, custom headers, redirects)** | P0 | `MediaProxy` → Chromium / mpv | Built. Handles forbidden browser headers (`Referer`, `Origin`, `Cookie`, `User-Agent`), token security, abort-on-close, and DNS-rebinding protection. |
| **HLS (`.m3u8`, MPEG-TS & fMP4/CMAF)** | P0 | `hls.js` / mpv | Built. Includes playlist rewriting, PNG-disguised segment stripping, and FFmpeg 7.1+ `-extension_picky 0`. |
| **MPEG-DASH (`.mpd`)** | P0 | Shaka (`DASH_NATIVE`) / mpv | Built with directory-route proxy rewriting (`/base/<token>/...`). **Missing:** Shaka audio track switching. |
| **BitTorrent / Magnet (`magnet:`, `.torrent`)** | P0 | WebTorrent → loopback → Chromium / mpv | Built with sparse piece storage and sequential head/tail windowing. |
| **Local Files (`file://`, drag-drop, Open With, CLI arg)** | P0 | Local proxy / mpv | Built. Single extension list in `mediaContainers.ts`. |
| **Icecast / SHOUTcast (HTTP audio + ICY metadata)** | P0 | Chromium / mpv | Built for radio. **Missing:** live ICY `StreamTitle` updates surfaced to the audio bar. |
| **RTSP / RTMP / SRT / UDP** | P0 | mpv | Built in Live TV step 5. Verify **RTMPS** (TLS RTMP) and **UDP multicast** (`udp://@239.x.x.x:port`). |
| **Low-Latency HLS (LL-HLS) & Low-Latency DASH (LL-DASH)** | P1 | `hls.js` / Shaka | Supported by upstream libraries; enable low-latency config on live manifests and test against a real LL-HLS/LL-DASH stream. |
| **RTP / SRTP** | P1 | mpv | Listed in mpv protocols; add test fixture & allow `rtp://` in Live TV URL intake. |
| **RIST / MMS / MMSH / MMST** | P2 | mpv | Test against public streams or mark unsupported if absent from bundled builds. |
| **HLS `SAMPLE-AES`** | P1 | `hls.js` | Verify with a `SAMPLE-AES` test stream (distinct from `AES-128`). |
| **SMB / NFS / WebDAV / SFTP (LAN NAS shares)** | P2 | OS mount / WebDAV HTTP(S) | OS-mounted shares work via local files today; WebDAV works via HTTP(S) with Basic/Digest auth headers. Direct `smb://` / `sftp://` is optional future work. |
| **Microsoft Smooth Streaming (`.ism`), Adobe HDS (`.f4m`)** | No | — | Legacy/deprecated; refuse explicitly. |
| **WebRTC / WHEP, WebTransport / MoQ** | No / P2 | — | Not needed for mainstream media; do not promise. |

### 3.6 Video Technologies, HDR, Color Management & Picture Quality

| Technology | Priority | Engine | Exact Implementation Rule |
|---|---|---|---|
| **4K UHD (2160p) & 8K UHD (4320p)** | P0 | mpv (GPU hwdec) | `decisionEngine.ts` already forces >4K to `NATIVE_MPV` and enforces pixel-rate guard on software fallback. |
| **8-bit, 10-bit, 12-bit** | P0 | Chromium (8-bit) / mpv (10/12-bit) | Never conflate 10-bit SDR (common anime/WEB-DL) with HDR (`docs/agents/media.md` §6.16). |
| **4:2:0, 4:2:2, 4:4:4 Chroma** | P1 | mpv | mpv 0.42 supports zero-copy 4:4:4 D3D11VA on compatible GPUs; automatic SW fallback otherwise. |
| **HDR10 (PQ / ST 2084 + static MDCV/MaxCLL)** | P0 | mpv (`vo=gpu-next`) | Pass through on HDR displays (`target-colorspace-hint=auto`); `libplacebo` dynamic tone-map (`bt.2446a` / `spline`) on SDR displays. |
| **HLG (Hybrid Log-Gamma / ARIB STD-B67)** | P0 | mpv (`vo=gpu-next`) | Broadcast 4K HDR. Handled automatically by `gpu-next`. |
| **HDR10+ (Dynamic Metadata ST 2094-40)** | P0 | mpv (`vo=gpu-next`) | Dynamic tone-mapping / HDR10-style dynamic output via `libplacebo`. Disclose that output is HDR10-hinted, not certified HDR10+ HDMI signaling. |
| **Dolby Vision Profiles 5, 7 (MEL/FEL), 8, 9** | P0 | mpv 0.42+ (`vo=gpu-next`) | **Critical rule:** never hand DV to Chromium or any decoder ignoring the RPU (Profile 5 turns green/magenta). mpv 0.42+ reads RPU and Profile 7 enhancement layer natively in `gpu-next`. Label honestly as "Dolby Vision tone-mapped / HDR10 output (not licensed Dolby Vision)". |
| **HDR → SDR Fallback (FFmpeg transcoder)** | P0 | FFmpeg (`zscale`) | Keep existing rule: only tone-map when `zscale` (`libzimg`) is detected; never use bare `tonemap` without `zscale`. |
| **High Frame Rate (60 / 120 / 144 fps)** | P1 | mpv / Chromium | GPU decode + swapchain sync (`video-sync=audio` default; optional `display-resample` in future). |
| **Interlaced Video (1080i / 480i / 576i)** | P1 | mpv (`deinterlace=auto`) / FFmpeg (`bwdif`/`yadif`) | Enable `--deinterlace=auto` in mpv so interlaced broadcasts/DVDs deinterlace automatically without combing artifacts. |
| **Display Rotation Metadata (`rotate` tag)** | P1 | mpv (`video-rotate=auto`) / Chromium | Mobile phone recordings carry 90°/180°/270° rotation tags; mpv honors them by default (`video-rotate=auto`). |
| **3D (SBS/TAB/MVC), 180°/360° VR, Alpha Video** | P2 / No | — | Play 3D as 2D (mpv default); play alpha as opaque video; no VR projection shader planned. |

### 3.7 Encryption & DRM

| System | Priority | Can Ship Today? | Architecture & Licensing Gate |
|---|---|---|---|
| **Unencrypted Media** | P0 | Yes | All engines. |
| **HLS `AES-128`** | P0 | Yes | `hls.js` / mpv (when key URI is reachable via `MediaProxy`). |
| **HLS `SAMPLE-AES`** | P1 | Verify | `hls.js` supports identity fMP4; verify with test vector. |
| **W3C ClearKey (CENC / CBCS)** | P0 | Yes | Chromium EME (`src/utils/clearKeySession.ts`) + progressive FFmpeg `-decryption_keys`. |
| **Google Widevine (L3 / L1)** | Gated (P3) | **Requires decision + agreement** | Requires replacing stock Electron with **castLabs Electron for Content Security (ECS)**, signing a **Google Widevine License Agreement** (free, requires approval), signing release binaries via **castLabs EVS** (VMP), and calling `components.whenReady()` at startup so Google's updater downloads the CDM on first run (never bundled). Linux has no VMP; persistent offline licenses are deprecated in modern Chromium CDMs. |
| **Microsoft PlayReady** | Gated (P3) | No (licence required) | Windows EME (`com.microsoft.playready.recommendation`) via Shaka; requires Microsoft PlayReady licensing and a CDM not present in stock Electron. |
| **Apple FairPlay** | No | No | macOS Safari/AVFoundation only; not available in Chromium/Electron. |
| **Marlin, Adobe Access, AACS, BD+, DVD CSS** | No | No | Refuse clearly with human-readable message. |

### 3.8 Standalone Audio, Music, Audiobooks & Radio (Missing Domain Added)

A truly universal desktop media player must handle pure audio files and live radio as first-class citizens, not an awkward blank video box:

| Capability | Priority | Implementation Path |
|---|---|---|
| **Lossless & High-Res Audio** (FLAC, ALAC, WAV, AIFF, WavPack, APE, TTA, DSD) | P0 | Already in `AUDIO_EXTENSIONS` (add `.aif`, `.tta`, `.caf`). Route lossless/hi-res/surround audio to mpv with `--vid=no` (or `--audio-display=no` + separate cover art extraction) so bit-depth and sample rate aren't resampled unnecessarily. |
| **Embedded Metadata & Cover Art** | P1 | Extract `format.tags` (`title`, `artist`, `album`, `track`, `date`, `genre`) and attached picture stream (`disposition.attached_pic === 1`) via `ffprobe`/FFmpeg or mpv `metadata` property; render in the audio player bar (`2026-12-24-audio-player-sidebar-services-live-ux.md`). |
| **Chapters & Audiobooks (`.m4b`, `.opus`, `.mka`, `.cue`)** | P1 | Read `chapter-list` from mpv (or `ffprobe -show_chapters`) and `.cue` track timestamps; display chapter markers on the seekbar and a chapter picker. |
| **Gapless Playback & Queue** | P1 | Use mpv's playlist (`loadfile <url> append` + `--gapless-audio=yes`) for multi-track albums/playlists so live albums and classical tracks transition with zero silence. |
| **ReplayGain / Loudness Normalization** | P2 | Expose mpv `--replaygain=track|album|no` in Settings → Picture & Sound. |
| **Live Radio ICY Metadata** | P1 | Observe mpv's `metadata/by-key/icy-title` (and `media-title`) so Icecast/SHOUTcast stations show the currently playing song in the audio bar. |

### 3.9 Container Extras, Multi-Track & OS Integration (Missing Domain Added)

| Capability | Priority | Implementation Path |
|---|---|---|
| **Video Chapters & Editions (MKV Ordered Chapters)** | P1 | Observe mpv `chapter-list` and `edition-list`; render chapter ticks on the seekbar alongside AniSkip/intro-skip markers. |
| **Multi-Audio Track Switching (All Engines)** | P0 | Direct `<video>` (`AudioVideoTracks`), FFmpeg remux (`planForAudioTrack`), and mpv (`aid`) work today. **Close remaining gaps:** wire **Shaka Player** `getAudioLanguagesAndRoles()` / `selectAudioLanguage()` for DASH, and wire **`ExtractorLink.audioTracks`** (separate audio URLs via mpv `audio-add` or dual-element sync). |
| **OS Media Controls (SMTC / MPRIS / Now Playing)** | P1 | Wire `navigator.mediaSession` metadata + action handlers (`play`, `pause`, `seekbackward`, `seekforward`, `previoustrack`, `nexttrack`, `seekto`) for **both** `<video>` and `mpv` sessions so hardware media keys, Windows Lock Screen/Volume Flyout (SMTC), macOS Control Center, and Linux MPRIS control mpv seamlessly. |
| **File Associations (All 3 OSes)** | P1 | Windows default-player registration is built (`any-file-player-plan.md`). Add macOS `CFBundleDocumentTypes` + `app.on('open-file')` and Linux `.desktop` `MimeType=` entries in `electron-builder.yml` generated from `mediaContainers.ts`. |
| **Prevent Display Sleep** | P0 | Ensure Electron `powerSaveBlocker.start('prevent-display-sleep')` is active whenever **either** `<video>` or `mpv` is actively playing (and released on pause/idle/close). |

---

## 4. Bundling & Packaging Strategy: Out of the Box on All 3 OSes

To be truly universal out of the box, **every OS package** must ship a complete, verified, license-compliant media runtime in `resources/media/` (via `tools/package/build-media-runtime.mjs`), while preserving the System-First, App-Fallback resolution rule (`electron/platform/toolResolver.ts`, PRD-57) and `--slim` build option.

### 4.1 Target Runtime Matrix per Platform

| Platform / Arch | FFmpeg + FFprobe | mpv / libmpv | Hardware Decode Backends | Current Status & Required Change |
|---|---|---|---|---|
| **Windows x64** | GyanD / BtbN GPL FFmpeg 9.1+ (`ffmpeg.exe`, `ffprobe.exe`) | Official `mpv-player/mpv` `v0.42.0+` `x86_64-w64-mingw32-full` (`mpv.exe`, `mpv.com`) + `libmpv-2.dll` (Step B) | `d3d11va`, `nvdec`, `vulkan` | **FFmpeg + mpv already bundled.** Add `libmpv-2.dll` + N-API addon in Step B. |
| **Windows arm64** | BtbN / GyanD arm64 GPL build (or x64 emulation fallback) | Official `aarch64-w64-mingw32` mpv build | `d3d11va` | Add `win32-arm64` entry to `SOURCES` in `build-media-runtime.mjs` when arm64 installer ships. |
| **macOS arm64 (Apple Silicon)** | Martin Riedl signed/notarized static arm64 FFmpeg + FFprobe | **Currently `required: false` — MUST CLOSE.** Bundle signed/relocated `mpv` binary + `libmpv.2.dylib` (from official/stolendata or CI-built Homebrew bottle with `@loader_path` rpaths rewritten via `install_name_tool` and ad-hoc/Developer-ID signed in `after-pack.cjs`). | `videotoolbox` (zero-copy via `IOSurface`) | **High-priority packaging fix.** Without bundled mpv, fresh macOS installs fall back to FFmpeg transcoding on every MKV/AC-3/HEVC file. |
| **macOS x64 (Intel)** | Martin Riedl signed/notarized static amd64 FFmpeg + FFprobe | Same bundled `mpv` + `libmpv.2.dylib` (x86_64) | `videotoolbox` | Same as arm64. |
| **Linux x64 & arm64** | BtbN GPL static `ffmpeg` + `ffprobe` | **Dual strategy:** (1) `.deb`/`.rpm` packages declare `mpv` / `libmpv2` as package dependencies (uses distro VA-API/VDPAU drivers cleanly); (2) **AppImage** bundles `mpv` + `libmpv.so.2` (or uses system `mpv` first via `toolResolver.ts` and falls back to bundled) so portable AppImage users need zero `apt install`. | `vaapi`, `vdpau`, `nvdec`, `vulkan` | Update `electron-builder.yml` (`deb.depends`, `rpm.depends`) and optionally bundle fallback `mpv` in AppImage. |

### 4.2 Required FFmpeg & mpv Capabilities (Parity Gate)

Every bundled build across Windows, macOS, and Linux must pass an automated capability check in `tools/package/build-media-runtime.mjs --verify` confirming the presence of:
- **Video decoders:** `h264`, `hevc`, `libdav1d` (or `av1`), `vp8`, `vp9`, `mpeg2video`, `mpeg4`, `vc1`, `wmv3`, `vvc`, `prores`, `dnxhd`, `ffv1`, `theora`, `rv40`.
- **Audio decoders:** `aac` (with FFmpeg 7.1+ native USAC/xHE-AAC), `mp3`, `opus`, `vorbis`, `flac`, `alac`, `ac3`, `eac3`, `dca` (DTS/DTS-HD), `truehd`, `wmav2`, `wmapro`, `ape`, `wavpack`, `dsd_lsbf`, `pcm_s16le`.
- **Subtitle decoders / libs:** `subrip`, `webvtt`, `ass` (`libass` + `harfbuzz` + `fribidi` + `freetype`), `pgssub`, `dvdsub`, `dvbsub`, `cc_dec`.
- **Filters:** `zscale` (`libzimg` — mandatory for HDR→SDR fallback), `bwdif`, `yadif`, `aresample`, `loudnorm`.
- **Protocols & rendering:** `http`, `https` (TLS), `rtsp`, `rtmp`, `rtmps`, `srt`, `udp`, `rtp`, `icecast`, `file`; mpv `vo=gpu-next` (`libplacebo`), `hwdec` support for host OS.

### 4.3 License & Compliance Matrix

CloudStream 3 Desktop is **GPL-3.0** (`LICENSE`).

| Component | License | Compatible with GPL-3.0? | Action |
|---|---|---|---|
| **FFmpeg (GPL-3.0 / LGPL-2.1+ build)** | GPL-3.0 (when `--enable-gpl --enable-version3`) or LGPL-2.1+ | **Yes** (avoid GPL-2.0-only components unless dual-licensed or LGPL) | Verify `ffmpeg -version` configuration flags; record exact build URL, version, and source-offer pointer in `THIRD-PARTY-NOTICES.md`. |
| **mpv / libmpv** | GPL-2.0+ (or LGPL-2.1+ if built `--lgpl`) | **Yes** | Record version, build flags, and source link in `THIRD-PARTY-NOTICES.md`. |
| **Shaka Player & hls.js** | Apache-2.0 | **Yes** (Apache-2.0 is GPL-3.0 compatible) | Already in `THIRD-PARTY-NOTICES.md`. |
| **FFmpeg native VVC, xHE-AAC/USAC, IAMF** | LGPL-2.1+ | **Yes** (software copyright) | Note patent-pool disclaimer in release/legal docs if commercially distributed. |
| **`libfdk_aac`, `libmpeghdec` (`--enable-nonfree`)** | Non-free | **NO — redistribution prohibited** | **Never bundle.** Rely on FFmpeg 7.1+ native LGPL USAC decoder for xHE-AAC. |
| **Widevine CDM (castLabs ECS)** | Proprietary (Google) | Separate runtime download (never bundled in GPL package) | Downloaded by Google's updater at first run only if ECS is adopted. |

---

## 5. Architecture & Implementation Blueprint ("How to Do It")

### 5.1 Unified Engine Routing Pipeline

```text
Source (URL / Local File / Torrent / Live Stream / Playlist)
  │
  ▼
1. MediaProxy (127.0.0.1 loopback, random 16-byte token, headers, HLS/DASH rewrite, PNG-TS strip)
  │
  ▼
2. MediaInspector (ffprobe + 64 KiB body sniff + DRM/DV/HDR/track detection, cached by origin URL)
  │
  ▼
3. decisionEngine.ts (pure function of metadata + rendererCaps + hostEncoder + nativePolicy)
  │
  ├──► ClearKey / EME-required ───────────────► Chromium <video> + EME (clearKeySession.ts / Shaka)
  │
  ├──► Browser-native DASH ───────────────────► Shaka Player (DASH_NATIVE)
  ├──► Browser-native HLS ────────────────────► hls.js (HLS_NATIVE)
  ├──► Browser-native MP4/WebM (≤4K, ≤2ch,
  │    8-bit SDR, text subs only) ────────────► Chromium <video> (DIRECT)
  │
  ├──► Everything else (MKV, TS, AVI, HEVC,
  │    10/12-bit, >4K, HDR/DV, AC-3/DTS/
  │    TrueHD/Atmos, >2ch, PGS/VobSub/ASS,
  │    RTSP/RTMP/SRT/UDP, Hi-Res Audio) ──────► Native mpv / libmpv Engine (NATIVE_MPV)
  │                                               ├── Step B (Target): libmpv N-API addon in
  │                                               │   utilityProcess → Electron sharedTexture
  │                                               ├── Step A (Windows, built): Win32 --wid child
  │                                               │   HWND + transparent overlay window
  │                                               └── Fallback: standalone mpv window (JSON IPC)
  │
  └──► Last-resort fallback (mpv unavailable
       or failed to open) ────────────────────► MediaTranscoder (FFmpeg fMP4 remux / transcode
                                                with zscale HDR→SDR + pixel-rate 4K guard)
```

### 5.2 Evolving In-Window `mpv` from Step A (Built on Windows) to Step B (Cross-Platform `libmpv`)

**Step A (Already built on Windows):**
- `desktop/electron/media/mpvWindowsSurface.ts` creates a `WS_CHILD | WS_DISABLED | WS_CLIPCHILDREN` Win32 HWND via `koffi`, passes it to `mpv` as `--wid`, and applies `SetWindowRgn` cutouts for mini-mode.
- `desktop/electron/media/mpvOverlayWindow.ts` attaches a transparent owned `BrowserWindow` on top so React controls sit over the video while the main window keeps taskbar/fullscreen/focus ownership.
- **Limitation:** Does not work on macOS (`--wid` yields black frames under Metal/Cocoa) or Linux Wayland (no window handles), and Win32 airspace still requires a second overlay window.

**Step B (Target cross-platform architecture — `libmpv` + Electron `sharedTexture`):**
1. **Isolate `libmpv` in an Electron `utilityProcess`** (`desktop/electron/media/mpvUtilityWorker.ts`):
   - Prevents a native decoder/driver crash from taking down the main Electron process.
   - Avoids allocator/symbol collisions on Linux between Electron's bundled `libffmpeg`/PartitionAlloc and `libmpv`.
   - Exposes the **exact same TypeScript interface** as `MpvEngine` (`MpvSnapshot`, `MpvOpenRequest`, `MpvTrack`, `mpvEmitPolicy.ts`), so `PlaybackEngine`, `VideoPlayer.tsx`, and all unit tests require zero contract rewrite.
2. **Small N-API addon (`native/cs3-libmpv/`)** in C++ or Rust (wrapping `libmpv` dynamically loaded via `dlopen`/`LoadLibrary` from `resources/media/`):
   - Initializes `mpv_handle` with `--vo=libmpv` (or D3D11 render API on Windows) and `mpv_render_context`.
   - **Windows:** Uses mpv 0.42+'s `MPV_RENDER_API_TYPE_D3D11` (or ANGLE/D3D11) to render into a triple-buffered D3D11 texture (`RGBA16F` for HDR, `BGRA8` for SDR) with a shared NT handle (`ntHandle`) → `sharedTexture.importSharedTexture()` → `sharedTexture.sendSharedTexture()` to the renderer.
   - **macOS:** Uses `vo=libmpv` + CGL/Metal into an `IOSurfaceRef` pool → `sharedTexture.importSharedTexture({ ioSurface })` → renderer `VideoFrame` / WebGPU canvas.
   - **Linux:** Uses headless GBM + EGL into DMA-BUF FDs (`nativePixmap`) → `sharedTexture.importSharedTexture()` (with X11 `--wid` and standalone `mpv` as automatic fallbacks if headless EGL/GBM is unavailable).
   - **Software fallback:** If GPU texture sharing fails (e.g., broken VM/RDP driver), falls back to `MPV_RENDER_API_TYPE_SW` or automatically drops down to Step A (`--wid` on Windows) / standalone `mpv`.
3. **Renderer presentation (`src/components/player/LibMpvCanvas.tsx`):**
   - Receives transferred `VideoFrame`s via preload bridge and draws zero-copy onto a `<canvas>` (WebGPU/WebGL2) inside the normal React DOM.
   - Eliminates the separate transparent overlay window completely: React controls, subtitles, tooltips, modals, and mini-player CSS work natively on top of the video on Windows, macOS, and Linux.

### 5.3 Exact `mpv` / `libmpv` Configuration Blueprint

Never load a user's personal `mpv.conf` (`--no-config`). Always pass explicit, deterministic options from `mpvEngine.ts`:

```text
# Core safety & control
--no-config
--ytdl=no
--volume-max=100
--keep-open=yes
--demuxer-max-bytes=128MiB
--demuxer-max-back-bytes=128MiB
--deinterlace=auto
--video-rotate=auto

# Hardware decoding (user-selectable: auto-safe | auto-copy-safe | no)
--hwdec=auto-safe

# Video output & HDR / Dolby Vision (mpv 0.42+)
--vo=gpu-next
--gpu-api=d3d11                         # Windows (metal/opengl on macOS, vulkan/opengl on Linux)
--target-colorspace-hint=auto           # Auto HDR pass-through on HDR displays; libplacebo tone-map on SDR
--target-colorspace-hint-mode=target    # Or 'source' / 'source-dynamic' when user selects Always Pass-through
--tone-mapping=bt.2446a                 # High-quality HDR→SDR curve on SDR displays

# Audio output & spatial passthrough (controlled by Settings → Picture & Sound)
--audio-channels=auto-safe              # Preserves 5.1/7.1 on surround outputs; 'stereo' when downmix selected
--audio-normalize-downmix=yes           # Prevents dialogue clipping on 5.1→2.0 downmix
# When "HDMI / Receiver Bitstream Passthrough" is enabled:
--audio-spdif=ac3,eac3,dts,dts-hd,truehd
--audio-exclusive=yes                   # Windows WASAPI exclusive (required for TrueHD/Atmos & DTS-HD MA)

# Subtitles
--sub-auto=no                           # CloudStream manages sidecar discovery & language selection
--embeddedfonts=yes                     # Required for styled ASS anime releases
--blend-subtitles=no                    # Render subs at full display resolution

# Audio-only / Radio / Playlists
--gapless-audio=yes                     # Zero-gap transitions for multi-track albums
--replaygain=no                         # User-selectable: no | track | album
```

### 5.4 Settings → Playback → "Picture and Sound" Panel

Add one concise settings group (following `docs/agents/design-system.md` and `settings-plan.md` rules) persisted in app settings and applied live over IPC to mpv:

| Setting | Options | Default | Effect |
|---|---|---|---|
| **HDR Output** | `Auto (Recommended)` · `Always tone-map to SDR` · `Always pass through HDR` | `Auto` | Maps to `target-colorspace-hint=auto` / `no` / `yes` on `vo=gpu-next`. |
| **Hardware Decoding** | `Auto (Safe)` · `Auto (Copy-back)` · `Software only` | `Auto (Safe)` | Maps to `hwdec=auto-safe` / `auto-copy-safe` / `no`. |
| **Audio Channels** | `Match output device` · `Force stereo (2.0)` | `Match output device` | Maps to `audio-channels=auto-safe` vs `stereo`. |
| **Audio Bitstream Passthrough (AVR / Soundbar)** | `Off` · `Standard (AC-3, E-AC-3, DTS)` · `Full HD (adds TrueHD/Atmos, DTS-HD/DTS:X)` | `Off` | Maps to `audio-spdif=...` + optional WASAPI exclusive toggle on Windows. Displays plain-English note: *"Required for full Dolby Atmos and DTS:X objects on an AV receiver; disables in-app volume control while active."* |
| **Deinterlacing** | `Auto` · `On` · `Off` | `Auto` | Maps to `deinterlace=auto|yes|no`. |
| **ReplayGain (Audio)** | `Off` · `Track` · `Album` | `Off` | Maps to `replaygain=no|track|album`. |

### 5.5 Closing Every Page-Engine & Subtitle Gap

Concrete file-level tasks to eliminate the remaining gaps in Chromium / hls.js / Shaka / Subtitles:

1. **Shaka DASH audio track selection** (`src/components/VideoPlayer.tsx` + Shaka controller):
   - Read `player.getAudioLanguagesAndRoles()` / `player.getVariantTracks()` on `trackschanged`.
   - Map into the unified `AudioTrack[]` picker and call `player.selectAudioLanguage(lang, role)` without triggering a forced engine switch or reload.
2. **Separate audio files (`ExtractorLink.audioTracks`)** (`desktop/electron/media/playbackEngine.ts` + `mpvEngine.ts`):
   - When a provider returns separate video + external audio URLs, proxy each audio URL through `MediaProxy` and pass them to mpv via `audio-add <proxiedUrl> auto <title> <lang>` (or route to mpv automatically in `decisionEngine.ts` when external audio tracks exist).
3. **Standalone TTML / DFXP sidecar subtitles** (`desktop/electron/subtitles/convert.ts`):
   - Add a lightweight XML-to-WebVTT converter for `<p begin="..." end="...">` TTML/DFXP cues (handling `hh:mm:ss.mmm`, `123.4s`, and tick/frame timestamps) so external `.ttml`/`.dfxp` files work in both Chromium and mpv.
4. **Companion VobSub (`.idx` + `.sub`) sidecars** (`desktop/electron/subtitles/` + `mpvEngine.ts`):
   - Detect `<basename>.idx` paired with `<basename>.sub` beside local files; route playback to mpv when selected and attach via `sub-add <idxPath>`.
5. **CEA-608 / CEA-708 & HLS `SAMPLE-AES` & LL-HLS/LL-DASH**:
   - Enable `enableCEA708Captions: true` in `hls.js` config and expose text tracks from both `hls.js` and Shaka into the unified subtitle picker.
   - Enable `lowLatencyMode: true` on `hls.js` only when a manifest carries `#EXT-X-PART` / `#EXT-X-SERVER-CONTROL` (live low-latency), and verify Shaka low-latency DASH streaming.
6. **Playlist ingestion (`.m3u`, `.m3u8`, `.pls`, `.xspf`, `.cue`)** (`desktop/electron/media/playlistParser.ts`):
   - Parse dropped/opened playlists into a playable queue (supporting local paths, HTTP/RTSP/RTMP/SRT/Icecast URLs, `#EXTVLCOPT:http-referrer=`/`http-user-agent=` headers, and `.cue` track offsets).
   - Register playlist extensions alongside `VIDEO_CONTAINER_EXTENSIONS` and `AUDIO_EXTENSIONS`.

---

## 6. Deterministic Format Verification Corpus & Truthful Compatibility UI

Today, `formatCatalog.ts` + `formatInventory.ts` (`Settings → Help → Media compatibility`) checks what decoders/demuxers the installed `ffmpeg` and `mpv` *advertise*, and only 31 FFmpeg-synthesized samples were manually played on 2026-12-22.

### 6.1 Build a Deterministic Fixture Generator (`tools/media-corpus/generate-corpus.mjs`)

- Keep **only the generator script and `corpus-manifest.json` in git** (binary media files stay in `.cache/media-corpus/`, gitignored).
- **Tier 1 (Synthesized by FFmpeg, ~45 files, <25 MB total):** Deterministically generate 3-second clips with a 440 Hz tone + testsrc2 pattern covering every container, video codec, audio codec, bit-depth (8/10/12-bit), chroma (4:2:0/4:2:2/4:4:4), interlaced (`tinterlace`), HDR10/HLG metadata (`-color_primaries bt2020 -color_trc smpte2084`), subtitle format (SRT, VTT, ASS, MicroDVD, SAMI, MPL2, LRC, TTML), and ClearKey CENC MP4.
- **Tier 2 (Curated Public Test Vectors, SHA-256 pinned in `corpus-manifest.json`):** Download small Creative Commons / standards-body test clips (Kodi/Jellyfin/FFmpeg FATE/DASH-IF/Apple HLS samples) for formats FFmpeg cannot synthesize locally:
  - Dolby Vision Profiles 5, 7 (MEL/FEL), 8.1
  - HDR10+ dynamic metadata
  - Dolby Atmos (E-AC-3 JOC & TrueHD), DTS-HD MA, DTS:X
  - xHE-AAC / USAC, IAMF, APE, DSD (`.dsf`), RealMedia RMVB (RV40 + Cook), Lagarith
  - H.266 / VVC, AVS2 / AVS3
  - Bitmap subtitles: PGS (`.sup` in MKV), VobSub (`.idx`+`.sub`), DVB-Sub (`.ts`), CEA-608/708 captions
  - HLS `AES-128`, HLS `SAMPLE-AES`, LL-HLS, LL-DASH

### 6.2 Automated Matrix Runner (`tools/e2e/format-matrix.mjs`)

- For every row in `FORMAT_CATALOG` that has a fixture:
  1. Run `MediaInspector.inspect()` and `decideStrategy()` (asserting expected codec/HDR/DV/DRM classification and routing—never silent audio drop, never DV→Chromium).
  2. Play via headless mpv (`--vo=null --ao=null`, real-time, 3 s) and/or Chromium `<video>`/hls.js/Shaka in Electron where applicable; assert `time-pos > 1.0`, decoded video frames (if video), and decoded audio frames (if audio) with zero fatal errors.
  3. Write a machine-readable report (`format-verification-report.json`) with `{ id, engine, status: 'verified' | 'failed' | 'untested', verifiedAt, toolVersions }`.
- Update `formatInventory.ts` / `MediaCompatibilityPanel.tsx` to distinguish:
  - **Verified** (played cleanly on this build)
  - **Tool Ready (Unverified)** (decoder/demuxer present, no fixture run yet)
  - **Hardware / Receiver Dependent** (HDR pass-through, Atmos/DTS:X bitstream, GPU hwdec)
  - **Not Supported (Licensed / Out of Scope)** (Widevine/PlayReady/FairPlay, disc menus, Flash)

---

## 7. Phased Delivery Plan & Exit Criteria

Each phase ships independently without breaking existing playback:

| Phase | Scope | Concrete Deliverables | Exit Criteria |
|---|---|---|---|
| **Phase 1: Corpus & Truthful Catalogue** | Build `tools/media-corpus/generate-corpus.mjs` + `tools/e2e/format-matrix.mjs`; add verified-playback state to `formatCatalog.ts` / `MediaCompatibilityPanel.tsx`. | All ~80+ rows in `formatCatalog.ts` mapped to a synthesized fixture, public vector, or explicit "impossible/gated" reason. | Matrix runner passes on Windows; every `verified` row has real playhead + A/V decode evidence. |
| **Phase 2: Cross-Platform Bundling Parity** | Close macOS & Linux `mpv` bundling gap in `build-media-runtime.mjs` + `electron-builder.yml`; add codec/filter parity verification to `--verify` & `verify-package.mjs`. | Fresh installs on Windows, macOS (arm64/x64), and Linux (AppImage + `.deb`/`.rpm` deps) all have working `ffmpeg`, `ffprobe`, and `mpv` with zero user setup. | `verify-package.mjs` and `smoke-package.mjs --deep` pass on all 3 OSes with MKV+E-AC-3 and 10-bit HEVC fixtures. |
| **Phase 3: Picture & Sound Settings + HDR/Audio Polish** | Add Settings → Playback → **Picture & Sound** panel (HDR mode, hwdec, audio channels, HDMI/S/PDIF passthrough, deinterlacing, ReplayGain); wire live IPC updates to `mpvEngine.ts`. | Safe defaults (`vo=gpu-next`, `target-colorspace-hint=auto`, `deinterlace=auto`, `hwdec=auto-safe`). | Verified on real HDR and SDR displays and a 5.1/AVR setup (manual hardware checklist). |
| **Phase 4: Page-Engine, Subtitle & Audio/Playlist Gaps** | Shaka DASH audio picker; `ExtractorLink.audioTracks`; standalone TTML converter; `.idx`/`.sub` VobSub auto-load; CEA-608/708 & SAMPLE-AES verification; `.m3u`/`.pls`/`.xspf`/`.cue` playlist parser; embedded cover art/chapters/ICY metadata; OS SMTC/MPRIS/NowPlaying bridge. | Every non-DRM gap in §3.4, §3.5, §3.8, and §3.9 closed with unit tests (`*.test.mts`, fail-with-bug verified). | All new unit tests pass; dual-audio DASH, VobSub sidecar, `.cue` FLAC album, and ICY radio stream verified end-to-end. |
| **Phase 5: Cross-Platform `libmpv` Shared-Texture Addon (Step B)** | Build `native/cs3-libmpv` N-API addon + `mpvUtilityWorker.ts` (`utilityProcess`) + `LibMpvCanvas.tsx` using Electron `sharedTexture` (D3D11 NT handles on Windows, `IOSurface` on macOS, GBM/EGL DMA-BUF on Linux). | In-window GPU-composited mpv on all 3 OSes with native React overlays, crash isolation, and automatic fallback to Step A (`--wid`) / standalone `mpv`. | 4K 10-bit HEVC + HDR + ASS subs play smoothly inside the React layout on Windows, macOS, and Linux; killing the utility process recovers cleanly without crashing the app. |
| **Phase 6: DRM Decision Gate (Widevine / PlayReady)** | Measure actual Widevine/PlayReady link prevalence via `bun run audit:providers` (S0–S10). If demand justifies it, adopt castLabs ECS + Google Widevine agreement + EVS signing. | Written decision record; if adopted, Widevine L3 test stream plays in Shaka and non-DRM installs remain functional offline. | Owner sign-off on decision gate D-1 below. |

---

## 8. Risks & Owner Decisions Required

| Risk | Mitigation |
|---|---|
| **Native `libmpv` addon increases CI/packaging complexity** | Keep addon surface minimal (lifecycle + commands + shared-texture frame pump), isolate in `utilityProcess`, build prebuilds in GitHub Actions per OS/arch, and retain `--wid` / standalone `mpv` as automatic fallback. |
| **macOS Gatekeeper / notarization breaks bundled `libmpv` dylibs** | Rewrite all `@loader_path` / `@rpath` references at staging time (`build-media-runtime.mjs`) and sign every Mach-O inside `Resources/media/` before signing the `.app` bundle (`after-pack.cjs`). |
| **License violation from non-free decoders** | Enforce an automated check in `build-media-runtime.mjs --verify` that rejects any FFmpeg binary built with `--enable-nonfree`. Update `THIRD-PARTY-NOTICES.md` on every runtime bump. |
| **HDR looks washed out or flickers on mixed SDR/HDR multi-monitor setups** | Default to `vo=gpu-next` + `target-colorspace-hint=auto`; provide one-click override to `Always tone-map to SDR` in Settings → Picture & Sound. |
| **Widevine ECS fork ties Electron upgrades to castLabs** | Gate behind empirical provider audit (Phase 6); do not switch Electron forks until real provider demand is measured. |

### Open Owner Decisions
1. **D-1 (DRM):** Adopt castLabs ECS + Google Widevine License Agreement + EVS signing (Phase 6), or keep Widevine/PlayReady explicitly unsupported?
2. **D-2 (macOS/Linux mpv bundling):** Confirm bundling `mpv`/`libmpv` inside macOS `.dmg`/`.zip` (~35–45 MB increase) and Linux AppImage, while `.deb`/`.rpm` declare `mpv` as a distro package dependency.
3. **D-3 (Native addon in release matrix):** Approve adding the `cs3-libmpv` N-API prebuild step to `release.yml` across Windows, macOS, and Linux for Phase 5.

---

## References

- **mpv / libmpv & D3D11 / HDR:** [mpv manual (`--target-colorspace-hint`, `vo=gpu-next`)](https://mpv.io/manual/stable), [libmpv render API (`render.h`, `render_d3d11.h`)](https://github.com/mpv-player/mpv/tree/master/include/mpv), [mpv v0.42 release notes](https://github.com/mpv-player/mpv/releases)
- **Electron Shared Textures & libmpv:** [Electron `sharedTexture` API](https://www.electronjs.org/docs/latest/api/shared-texture), [electron-libmpv](https://github.com/REVENGE977/electron-libmpv), [empv](https://github.com/linmi/empv), [IPTVnator embedded mpv architecture](https://github.com/4gray/iptvnator/blob/master/docs/architecture/embedded-mpv-native.md)
- **FFmpeg 7.1+ Codecs & Licensing:** [FFmpeg 7.1 release notes (VVC, native USAC/xHE-AAC, IAMF)](https://ffmpeg.org/index.html), [FFmpeg LICENSE.md](https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md)
- **DRM & Adaptive Players:** [castLabs Electron for Content Security (ECS)](https://github.com/castlabs/electron-releases), [castLabs EVS](https://github.com/castlabs/electron-releases/wiki/EVS), [Shaka Player DRM & formats](https://shaka-project.github.io/shaka-player/docs/api/tutorial-drm-config.html)
- **In-repo evidence:** `desktop/electron/media/formatCatalog.ts`, `desktop/electron/media/decisionEngine.ts`, `desktop/electron/media/mpvEngine.ts`, `desktop/electron/media/mpvWindowsSurface.ts`, `desktop/electron/media/mpvOverlayWindow.ts`, `desktop/src/utils/mediaContainers.ts`, `tools/package/build-media-runtime.mjs`, `docs/agents/media.md`
