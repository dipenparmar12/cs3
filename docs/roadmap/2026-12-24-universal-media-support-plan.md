# Universal Media Support: Out-of-the-Box Architecture, Format Matrix & Implementation Guide

> **2026-12-25:** the Dec 24 build broke playback through mpv. What was wrong, and which rows below have been played in the real app, is in [the repair spec](./2026-12-25-media-playback-repair-and-smooth-4k.md). Where the two differ, that one is right. Widevine and PlayReady do **not** play: stock Electron carries neither module.
>
> **Widevine and PlayReady, later the same day:** built for Windows on Edge WebView2, not castLabs. [Protected streams](./2026-12-25-protected-streams-widevine-playready.md) replaces §3.7, §5.6 and the DRM parts of §15. castLabs signing needs no Google agreement, and castLabs' build has no PlayReady.

**Status:** Partially implemented on 2026-12-24 (Phases 3 & 4 + DRM/runtime/packaging seams shipped and unit-tested: expanded containers/audio/playlists `.m3u`/`.pls`/`.xspf`/`.asx`/`.cue`, standalone TTML/DFXP + VobSub `.idx`/`.sub` & PGS `.sup` sidecars + bitmap-sub routing to `mpv`, Shaka `LICENSE` header filter + PlayReady/Widevine/LL-DASH/DASH multi-audio, castLabs ECS `drmRuntime.ts` + live EME & FFmpeg 7.1+ USAC inventory, `ExtractorLink.audioTracks`, Settings → **Picture and sound** HDR/passthrough/hwdec/deinterlace/ReplayGain, `mpv` chapters/ICY radio metadata/`powerSaveBlocker`, and `--enable-nonfree`/P0 build verification). Remaining open work: Phase 1 fixture corpus runner, Phase 2 macOS/Linux bundled `mpv`, Phase 5 `libmpv` `sharedTexture` addon, and Phase 6 ECS Electron fork decision. Builds on [the format catalogue](../../desktop/electron/media/formatCatalog.ts), [domain media notes](../agents/media.md), [any-file-player-plan](./2026-12-22-any-file-player-plan.md), [live-tv-and-radio-plan](./2026-12-22-live-tv-and-radio-plan.md), [audio-player-plan](./2026-12-24-audio-player-sidebar-services-live-ux.md), [universal_playback](./universal_playback.md), and [the compatibility PRD](./2026-12-16%20CS3-PRD-Universal-Media-Compatibility.md). Open work is tracked in [ROADMAP](./ROADMAP.md) §2.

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
| **HLS (`.m3u8`, MPEG-TS, fMP4/CMAF, AV1-in-HLS, Byte-Range, Discontinuity)** | P0 | `hls.js` / mpv | Built. Includes playlist rewriting, PNG-disguised segment stripping, and FFmpeg 7.1+ `-extension_picky 0`. Verify `#EXT-X-BYTERANGE`, `#EXT-X-DISCONTINUITY`, and AV1-in-HLS CMAF playlists. |
| **MPEG-DASH (`.mpd` — `SegmentTemplate`, `SegmentTimeline`, `SegmentList`, `SegmentBase`)** | P0 | Shaka (`DASH_NATIVE`) / mpv | Built with directory-route proxy rewriting (`/base/<token>/...`). **Missing:** Shaka audio track switching; verify all four MPD addressing modes (`SegmentTemplate`, `SegmentTimeline`, `SegmentList`, `SegmentBase` with `sidx` byte ranges). |
| **CMAF Multi-DRM (`cenc` & `cbcs` unified HLS + DASH)** | P1 | Shaka / `hls.js` + EME | Standard modern delivery for Widevine + PlayReady + FairPlay using one encrypted fMP4 segment set. Requires `cbcs` + `cenc` EME negotiation and PSSH parsing (§5.6). |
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
| **Display Rotation Metadata (`rotate` tag)** | P1 | mpv (its default) / Chromium | Mobile phone recordings carry 90°/180°/270° rotation tags; mpv honors them by default. Do not pass `--video-rotate=auto`: it is not a value mpv takes, and mpv exits on it. |
| **3D (SBS/TAB/MVC), 180°/360° VR, Alpha Video** | P2 / No | — | Play 3D as 2D (mpv default); play alpha as opaque video; no VR projection shader planned. |

### 3.7 Encryption, Widevine CDM & Multi-DRM

Widevine CDM is the single most widely adopted DRM format across modern web, OTT, IPTV, and DASH/HLS streaming ecosystems, followed by Microsoft PlayReady (Windows hardware-backed 4K/HDR), HLS `AES-128`/`SAMPLE-AES`, and W3C ClearKey. Stock Electron does **not** ship a Widevine CDM, which is why supporting Widevine requires a dedicated runtime & signing pipeline (§5.6).

| System / Format | Key System ID / Scheme | Priority | Current Status | OS Support (with ECS) | Architecture & Licensing Gate |
|---|---|---|---|---|---|
| **Unencrypted Media** | `none` | P0 | Shipped | Win / macOS / Linux | All engines. |
| **HLS `AES-128`** | `METHOD=AES-128` | P0 | Shipped | Win / macOS / Linux | `hls.js` / mpv (when key URI is reachable via `MediaProxy` with provider headers). |
| **HLS `SAMPLE-AES` / `SAMPLE-AES-CTR`** | `METHOD=SAMPLE-AES` | P1 | Verify | Win / macOS / Linux | `hls.js` / Shaka handles identity fMP4 and MPEG-TS `SAMPLE-AES`; verify with test vectors. |
| **W3C ClearKey (`cenc` / `cbcs`)** | `org.w3.clearkey` | P0 | Shipped | Win / macOS / Linux | Chromium EME (`src/utils/clearKeySession.ts` / Shaka) + progressive FFmpeg `-decryption_keys`. |
| **Google Widevine CDM (L3 Software & L1 Hardware)** | `com.widevine.alpha` (`cenc` & `cbcs`) | **P1 (High Adoption)** | Not integrated (`EME_NATIVE` classifies & reports by name) | **Win** (L3 + L1/VMP), **macOS** (L3 + VMP), **Linux** (L3 only, no VMP) | Requires **castLabs Electron for Content Security (ECS)**, `components.whenReady()` runtime CDM fetch (never bundled in installer), **castLabs EVS** (`castlabs-evs`) production VMP signing, and a Google Widevine license agreement (free for qualified apps). Full blueprint in **§5.6**. |
| **Microsoft PlayReady (SL2000 / SL3000)** | `com.microsoft.playready.recommendation` (`cenc` & `cbcs`) | **P1 / P2** | Not integrated | **Windows 10/11 only** (OS Media Foundation CDM) | Supported via Shaka Player EME on Windows when running a PlayReady-enabled Chromium/Edge/ECS build; required by some 4K HDR Windows OTT streams (SL3000 hardware security). |
| **CMAF Multi-DRM (`cenc` + `cbcs` + `pssh`)** | Combined Widevine + PlayReady + ClearKey | **P1** | Partial (ClearKey only) | Win / macOS / Linux (per CDM) | Single fMP4 segment set with multiple `<ContentProtection>` / `PSSH` boxes; Shaka automatically picks the highest-robustness key system available on the host OS. |
| **Apple FairPlay Streaming (FPS)** | `com.apple.fps.1_0` | No | Unsupported | macOS Safari / AVFoundation only | Not exposed in Chromium/Electron EME; refuse clearly with reason. |
| **Marlin, Adobe Access, Nagra, Verimatrix (non-EME)** | Proprietary | No | Unsupported | — | No EME CDM exists; refuse clearly. |
| **Optical Disc DRM (Blu-ray AACS / BD+, DVD CSS)** | Disc encryption | No | Unsupported | — | No licensed decryption path; refuse clearly. |

> **Important architectural rule:** `mpv` and `FFmpeg` have **no DRM CDM**. Every stream where `MediaInspector` detects `requiresEmeDecryption` (`widevine`, `playready`, `clearkey`, `unknown`) **must stay on the Chromium / Shaka EME path** (`DASH_NATIVE` / `EME_NATIVE`) and never be routed to `NATIVE_MPV` or FFmpeg transcoding (already enforced in `decisionEngine.ts`).

### 3.8 Standalone Audio, Music, Audiobooks & Radio (Missing Domain Added)

A truly universal desktop media player must handle pure audio files and live radio as first-class citizens, not an awkward blank video box:

| Capability | Priority | Implementation Path |
|---|---|---|
| **Lossless & High-Res Audio** (FLAC, FLAC-in-MP4, ALAC, Opus-in-MP4, WAV, AIFF, WavPack, APE, TTA, DSD) | P0 | Already in `AUDIO_EXTENSIONS` (add `.aif`, `.tta`, `.caf`). Route lossless/hi-res/surround audio to mpv with `--vid=no` (or `--audio-display=no` + separate cover art extraction) so bit-depth and sample rate aren't resampled unnecessarily. |
| **Embedded Metadata & Cover Art (JPEG, PNG, WebP, AVIF)** | P1 | Extract `format.tags` (`title`, `artist`, `album`, `track`, `date`, `genre`) and attached picture stream (`disposition.attached_pic === 1`) via `ffprobe`/FFmpeg or mpv `metadata` property; support modern WebP/AVIF artwork in addition to JPEG/PNG; render in the audio player bar (`2026-12-24-audio-player-sidebar-services-live-ux.md`). |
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

### 5.6 Widevine CDM, PlayReady & Multi-DRM Implementation Blueprint

CloudStream's type system (`desktop/src/types/media.ts`) and `MediaInspector` already classify `widevine`, `playready`, `clearkey`, `aes-128`, `sample-aes`, `fairplay`, `marlin`, and `unknown`, and `decisionEngine.ts` already keeps protected streams off FFmpeg and `mpv`. Enabling real **Widevine CDM** (and optional **PlayReady** on Windows) out of the box requires five concrete engineering steps:

#### 1. Swap Electron Runtime to castLabs ECS (`desktop/package.json`)
- Replace stock `electron` with the matching **castLabs Electron for Content Security (ECS)** release (`https://github.com/castlabs/electron-releases`, e.g., `v43.x.y+wvcus` matching our current Electron major).
- **Important:** Do **not** bundle the proprietary Widevine CDM binary inside the GPL-3.0 installer. ECS uses Google's Component Updater to download and verify the Widevine CDM into `userData` on first run.
- Keep stock Electron compatibility as a clean fallback flag (or gracefully handle missing `components` API) so local forks and offline Linux builds still boot cleanly.

#### 2. Explicit CDM Initialization at Startup (`desktop/electron/main.ts`)
- Starting in **ECS v46+** (and best practice on all ECS versions), Widevine CDM is no longer installed implicitly at launch. Call `components.whenReady()` (from `'electron'`) before opening DRM playback—ideally non-blocking in the background after `app.whenReady()` so cold startup is never delayed for non-DRM users, and awaited on-demand inside `PlaybackEngine.prepare()` when `requiresEmeDecryption` is true:
  ```ts
  // desktop/electron/media/drmRuntime.ts
  import { components } from 'electron';

  let cdmReadyPromise: Promise<void> | null = null;
  export function ensureWidevineCdmReady(): Promise<void> {
    if (!components?.whenReady) return Promise.resolve();
    cdmReadyPromise ??= components.whenReady().catch((err) => {
      cdmReadyPromise = null; // allow retry if user was offline at launch
      throw err;
    });
    return cdmReadyPromise;
  }
  ```
- Expose live CDM status (`available` / `downloading` / `unavailable` / `cdmVersion` / `robustnessLevel`) via `media:getFormatSupport` so Settings → Help → **Media compatibility** reports the real Widevine CDM state on the user's machine (never a static guess).

#### 3. Multi-DRM Shaka Player Configuration & License Header Proxying (`desktop/src/components/VideoPlayer.tsx` + `desktop/electron/mediaProxy.ts`)
- Wire `ProviderDrm` (`licenseUrl`, `licenseHeaders`, `serverCertificate`, `drmType`, `clearKeys`) straight into Shaka Player's `player.configure({ drm: ... })`:
  - **`drm.servers`**: map `'com.widevine.alpha'` and `'com.microsoft.playready.recommendation'` (and `'com.microsoft.playready'` legacy alias) to the provider's license URL (proxied through `MediaProxy` whenever forbidden browser headers like `Referer`/`Origin`/`Cookie` are required, or directly via `networkingEngine.registerRequestFilter` for `RequestType.LICENSE` custom headers such as `Authorization` / `X-AxDRM-Message`).
  - **`drm.advanced`**: configure `videoRobustness` / `audioRobustness` (`HW_SECURE_ALL` / `SW_SECURE_CRYPTO` fallback ladder for Widevine; `SL3000` / `SL2000` for PlayReady), plus optional `serverCertificate` (`Uint8Array`) to avoid an extra license round-trip.
  - **`cenc` & `cbcs` CMAF**: Shaka handles both `cenc` (AES-CTR) and `cbcs` (AES-CBC pattern encryption used in CMAF) automatically once the CDM supports them.
- **Keep `MediaProxy` DRM-safe:** Never strip `<ContentProtection>` or `cenc:pssh` elements when rewriting `.mpd` manifests or `#EXT-X-KEY` (`urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed` for Widevine, `urn:uuid:9a04f079-9840-4286-ab92-e65be0885f95` for PlayReady) when rewriting `.m3u8` playlists.

#### 4. Production VMP Signing in CI (`castlabs-evs` in `.github/workflows/release.yml`)
- Prebuilt ECS binaries carry **development VMP signatures** (sufficient for Widevine UAT / Shaka demo test vectors during development).
- Production Widevine license servers require **Verified Media Path (VMP)** signing on **Windows and macOS** (Linux does not use VMP):
  1. Register with castLabs **EVS** (Electron Verification Service) and obtain a **Google Widevine License Agreement** (no license fee; required for production CDM access).
  2. In `release.yml`, right after `electron-builder` creates the unpacked bundle and **before** OS code-signing / installer creation (`.exe`/`.dmg`), run `python3 -m castlabs_evs.vmp sign-pkg <unpacked-dir>` using CI secrets (`EVS_ACCOUNT`, `EVS_PASSWORD`).
  3. Then run normal Windows Authenticode / SignPath signing and macOS Developer-ID signing + notarization (`docs/release/distribution.md`).
  4. Verify VMP signatures in `tools/package/verify-signatures.mjs`.

#### 5. Honest UX & Fallback Matrix for DRM
- **Offline / CDM not yet downloaded:** Show a clear status ("Downloading Widevine playback component…") with retry if offline, never a generic "corrupt file" error.
- **L1 vs L3 resolution caps:** Some providers restrict Widevine L3 (software CDM, standard on Linux and non-VMP/virtualized setups) to 720p/1080p; surface the active security level in playback diagnostics (`media:getPlaybackDiagnostics`).
- **Missing license URL:** If a manifest is Widevine/PlayReady-encrypted but the extension supplied no `licenseUrl`, fail immediately with an explicit message ("This stream is protected by Widevine DRM and did not include a license server") instead of hanging on a blank player.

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
  - HLS `AES-128`, HLS `SAMPLE-AES`, LL-HLS, LL-DASH, AV1-in-HLS, DASH `SegmentList`/`SegmentBase`
  - **Multi-DRM & Widevine CDM vectors:** Shaka / DASH-IF Widevine UAT (`com.widevine.alpha`, both `cenc` and `cbcs` CMAF) and PlayReady test manifests (run when ECS CDM is active)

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

## 9. User-Facing Refusal Copy (Approved Wording)

When the app cannot play a file, it must say why in plain words. No error codes. No generic "unsupported format" without a reason. These are the approved messages for each refused category (the UI uses them verbatim):

| Refused category | Approved user-facing message |
|---|---|
| DRM-protected content (Widevine/PlayReady/FairPlay) | "This file is protected by DRM. This app does not support DRM-protected content." |
| Disc menus (DVD ISO, Blu-ray ISO/BDMV) | "Disc menus are not supported. The video files on the disc can still be played if you open them directly." |
| Flash (SWF) | "Flash (SWF) files are not supported." |
| Legacy streaming (Smooth Streaming, HDS/F4M) | "This streaming format is no longer supported." |
| WebRTC / WHEP | "Live WebRTC streams are not supported." |
| WebTransport / MoQ | "This protocol is not supported." |
| LCEVC enhancement layer | "The base video plays without the LCEVC enhancement layer." |
| 3D / VR / alpha video | "3D, VR and alpha-channel video play as flat 2D video." |
| Missing decoder (AC-4, MPEG-H, xHE-AAC without FDK-AAC) | "This audio codec is not supported on this machine. The video may still play without sound." |
| Disc DRM (AACS, BD+, DVD CSS) | "This disc is protected by DRM and cannot be played." |
| Marlin / Adobe Access | "This DRM system is not supported." |
| Missing hardware (HDR on SDR display, Atmos without receiver) | "This feature needs hardware this machine does not have. [Feature name] is unavailable." |

Rules for refusal copy:

- Never say "all media" or "everything" in any message.
- Never promise a format the catalogue marks `not-integrated` or `unverified`.
- Name the real reason (missing decoder, DRM, dead format, missing hardware), not a generic error.
- If a fallback exists (base layer without LCEVC, 2D instead of 3D), say so.
- The compatibility page (Settings → Help → Media compatibility) lists every row with its status on this machine.

---

## 10. Per-Format Sample Manifest with Expected Tracks

Phase 1 (`tools/media-corpus/generate-corpus.mjs`) must produce a deterministic manifest (`corpus-manifest.json`) listing every format row with its expected tracks. Each entry has:

```json
{
  "id": "mkv-hevc-ac3-5.1",
  "container": "MKV",
  "video": { "codec": "hevc", "bitDepth": 10, "chroma": "4:2:0", "resolution": "1920x1080", "fps": 24 },
  "audio": [{ "codec": "ac3", "channels": 6, "sampleRate": 48000, "bitRate": 640000 }],
  "subtitles": [{ "format": "srt", "language": "en" }],
  "chapters": 3,
  "expectedEngine": "NATIVE_MPV",
  "expectedPlayheadMin": 2.0,
  "expectedAudioFramesMin": 100,
  "expectedVideoFramesMin": 48,
  "hardwareDependent": false,
  "tier": 1
}
```

Fields every entry must include:

| Field | Type | Description |
|---|---|---|
| `id` | string | Unique slug matching `formatCatalog.ts` row id |
| `container` | string | Container format (MKV, MP4, TS, etc.) |
| `video` | object or null | `{ codec, bitDepth, chroma, resolution, fps, hdr, dv }` or null for audio-only |
| `audio` | array | List of `{ codec, channels, sampleRate, bitRate, language }` |
| `subtitles` | array | List of `{ format, language, embedded }` |
| `chapters` | number | Expected chapter count (0 if none) |
| `expectedEngine` | string | `DIRECT` / `HLS_NATIVE` / `DASH_NATIVE` / `NATIVE_MPV` / `CLEARKEY_EME` |
| `expectedPlayheadMin` | number | Minimum playhead position (seconds) to count as "played" |
| `expectedAudioFramesMin` | number | Minimum decoded audio frames |
| `expectedVideoFramesMin` | number | Minimum decoded video frames (0 for audio-only) |
| `hardwareDependent` | boolean | True if HDR/Atmos/DTS:X/bitstream needs real hardware |
| `tier` | 1 or 2 | Tier 1 = synthesized; Tier 2 = curated public vector |
| `source` | string or null | Public URL for Tier 2 vectors (null for Tier 1) |
| `sha256` | string or null | SHA-256 of the file (for Tier 2 vectors) |
| `impossibleReason` | string or null | If no sample can be made, the reason (licence, no encoder, etc.) |

Tier 1 (synthesized by FFmpeg, ~45 files) covers every container, codec, bit-depth, chroma, interlaced, HDR10/HLG, subtitle format, and ClearKey CENC MP4 that FFmpeg can encode.

Tier 2 (curated public test vectors, SHA-256 pinned) covers what FFmpeg cannot synthesize: Dolby Vision P5/P7/P8, HDR10+, Atmos, DTS-HD MA, DTS:X, xHE-AAC/USAC, IAMF, APE, DSD, RMVB, Lagarith, H.266/VVC, AVS2/AVS3, PGS, VobSub, DVB-Sub, CEA-608/708, HLS SAMPLE-AES, LL-HLS, LL-DASH.

Every row in `formatCatalog.ts` must map to a manifest entry or be marked `impossibleReason` (with the reason). The matrix runner (`tools/e2e/format-matrix.mjs`) reads this manifest and produces `format-verification-report.json`.

---

## 11. Migration and Rollout Plan for Flipping Defaults

Today the page engine (Chromium + hls.js + Shaka) is the default for everything it can decode. The plan flips the default to mpv for formats the page engine handles poorly (MKV, AC-3, HEVC, etc.) without breaking existing playback. The flip is staged:

### Stage 0: Current state (no change)
- Page engine handles MP4/WebM (H.264/VP8/VP9/AV1 + AAC/Opus/MP3/FLAC), HLS, DASH, ClearKey.
- mpv handles everything else via `shouldRouteToNativeEngine` in `decisionEngine.ts`.
- No in-window mpv on macOS/Linux (standalone window fallback).

### Stage 1: Windows in-window mpv (Phase 2, Step A)
- Flip: Windows users with `mpvWindowsSurface` get in-window mpv instead of standalone window.
- No routing change: same formats go to mpv, just displayed differently.
- Rollback: if `mpvWindowsSurface` fails to create the child window, fall back to standalone `mpv.exe`.
- Gate: `nativePolicy` setting `mpvPresentation: 'in-window' | 'standalone' | 'auto'` (default `auto`).

### Stage 2: libmpv render API on Windows (Phase 5, Step B)
- Flip: Windows users get `libmpv` shared-texture rendering instead of `--wid` child window.
- Rollback: if the addon fails to load or shared texture import fails, fall back to Step A (`--wid`).
- Gate: `nativePolicy` setting `mpvRenderApi: 'shared-texture' | 'child-window' | 'auto'` (default `auto`).

### Stage 3: macOS and Linux in-window mpv (Phase 5, Step B)
- Flip: macOS and Linux get in-window mpv for the first time (no more standalone window).
- Gate: `nativePolicy` setting `mpvPresentation: 'in-window' | 'standalone' | 'auto'` (default `auto`), but on macOS/Linux `auto` means `in-window` only if the addon loads successfully.
- Rollback: if the addon fails, fall back to standalone `mpv` (which requires bundled mpv on macOS — Phase 2 must ship first).

### Stage 4: HDR and audio settings (Phase 3)
- Flip: HDR defaults to `Auto` (pass-through on HDR displays, tone-map on SDR).
- Flip: Audio passthrough defaults to `Off` (safe default; user opts in for receiver bitstream).
- Gate: settings persisted in app config; no routing change.

### Stage 5: Codec additions (Phase 5)
- Flip: VVC, AVS2/AVS3, AC-4 (if licensed) move from `unverified` to `verified` after fixture tests pass.
- Flip: xHE-AAC moves from `conditional` to `verified` (FFmpeg 7.1+ native decoder).
- Gate: `formatInventory` marks row `verified` only after `format-matrix.mjs` passes.

### Stage 6: Page fixes (Phase 4)
- Flip: DASH audio picker, separate audio files, CEA-608/708, TTML, SAMPLE-AES enabled.
- No routing change: these are page-engine improvements, not new routes.
- Gate: each feature behind a setting (`pageEngine.dashAudioPicker`, etc.) defaulting to `true`.

### Stage 7: DRM decision (Phase 6)
- If adopted: Widevine L3 test stream plays in Shaka; non-DRM installs remain functional offline.
- If not adopted: DRM stays "not supported" with clear message (§9).
- Gate: owner decision D-1.

### Rollback policy
- Every stage has a rollback path documented above.
- If a stage causes regressions (crashes, black screens, audio drops), revert the gate setting to its previous default via a patch release.
- No stage removes the previous code path until the next stage has been stable for one release cycle.

---

## 12. Performance Budgets per Format

Each format must meet these budgets when played through the universal pipeline. Budgets are measured on a mid-range machine (4-core CPU, 8 GB RAM, integrated GPU, 1080p display) unless noted.

| Format / Scenario | Metric | Budget | Measurement |
|---|---|---|---|
| H.264 1080p 30fps (DIRECT) | CPU usage | < 15% | Chromium `<video>` decode, no mpv |
| H.264 1080p 30fps (NATIVE_MPV) | CPU usage | < 10% | mpv hwdec, shared texture |
| HEVC 10-bit 4K 30fps (NATIVE_MPV) | CPU usage | < 25% | mpv hwdec (d3d11va/videotoolbox/vaapi) |
| HEVC 10-bit 4K 30fps (software fallback) | CPU usage | < 80% | mpv swdec; warn user if > 80% |
| AV1 4K 30fps (NATIVE_MPV) | CPU usage | < 30% | mpv libdav1d hwdec |
| VP9 4K 60fps (DIRECT) | CPU usage | < 40% | Chromium hwdec |
| AC-3 / E-AC-3 5.1 (NATIVE_MPV) | CPU usage | < 5% | mpv decode + passthrough |
| DTS-HD MA 7.1 (NATIVE_MPV) | CPU usage | < 10% | mpv decode to PCM |
| TrueHD 7.1 (NATIVE_MPV) | CPU usage | < 15% | mpv decode to PCM |
| FLAC 24-bit 96kHz stereo (DIRECT) | CPU usage | < 3% | Chromium decode |
| FLAC 24-bit 96kHz 5.1 (NATIVE_MPV) | CPU usage | < 5% | mpv decode |
| DSD 2.8 MHz (NATIVE_MPV) | CPU usage | < 20% | mpv dsd_lsbf decode |
| HDR10 4K (NATIVE_MPV, SDR display) | CPU usage | < 35% | mpv libplacebo tone-map |
| HDR10 4K (NATIVE_MPV, HDR display) | CPU usage | < 25% | mpv pass-through, no tone-map |
| Dolby Vision P7 (NATIVE_MPV) | CPU usage | < 35% | mpv RPU read + tone-map |
| Live HLS 1080p (HLS_NATIVE) | CPU usage | < 20% | hls.js segment fetch + decode |
| Live DASH 1080p (DASH_NATIVE) | CPU usage | < 20% | Shaka segment fetch + decode |
| RTSP 1080p (NATIVE_MPV) | CPU usage | < 15% | mpv rtsp decode |
| SRT stream 1080p (NATIVE_MPV) | CPU usage | < 15% | mpv srt decode |
| BitTorrent 1080p (NATIVE_MPV) | CPU usage | < 30% | WebTorrent + mpv (head/tail window) |
| First-frame time (any format) | Latency | < 3 s | From `playback:start` to first decoded frame |
| First-frame time (mpv spawn) | Latency | < 1.5 s | From mpv process start to first frame |
| First-frame time (libmpv addon) | Latency | < 0.5 s | From addon load to first frame |
| Engine switch (page → mpv) | Latency | < 2 s | Including mpv spawn and seek to position |
| Subtitle load (local sidecar) | Latency | < 0.5 s | From file open to subtitle visible |
| Chapter seek (mpv) | Latency | < 0.3 s | From seek command to new frame |
| Memory (idle, no video) | RSS | < 150 MB | Electron + main process |
| Memory (1080p H.264 playing) | RSS | < 300 MB | Including mpv + shared texture |
| Memory (4K HEVC HDR playing) | RSS | < 600 MB | Including mpv + shared texture + tone-map |
| Memory (mpv crash recovery) | RSS | < 200 MB after recovery | After utility process restart |

Budgets that exceed these values should trigger a warning in the compatibility page ("This format may not play smoothly on this machine") and a log entry in the playback telemetry record.

---

## 13. Telemetry Fields for New Formats

The playback telemetry record (`media:reportPlayback`, `player/playbackStats.ts`) must be extended with these fields when new formats are played:

| Field | Type | When recorded | Description |
|---|---|---|---|
| `engine` | string | Prepare | `DIRECT` / `HLS_NATIVE` / `DASH_NATIVE` / `NATIVE_MPV` / `CLEARKEY_EME` / `FFMPEG_FALLBACK` |
| `container` | string | Inspect | Container format (MKV, MP4, TS, etc.) |
| `videoCodec` | string or null | Inspect | Video codec (h264, hevc, av1, vvc, etc.) |
| `videoBitDepth` | number or null | Inspect | 8, 10, or 12 |
| `videoChroma` | string or null | Inspect | 4:2:0, 4:2:2, or 4:4:4 |
| `videoResolution` | string or null | Inspect | e.g. "1920x1080", "3840x2160" |
| `videoFps` | number or null | Inspect | Frames per second |
| `hdrType` | string or null | Inspect | `SDR`, `HDR10`, `HLG`, `HDR10+`, `DV_P5`, `DV_P7`, `DV_P8`, `DV_P9` |
| `audioCodec` | string or null | Inspect | Audio codec (aac, ac3, eac3, dts, truehd, etc.) |
| `audioChannels` | number or null | Inspect | Number of audio channels |
| `audioSampleRate` | number or null | Inspect | Sample rate in Hz |
| `subtitleFormat` | string or null | Inspect | Subtitle format (srt, ass, pgs, vobsub, etc.) |
| `hardwareDecode` | boolean | Play | Whether hardware decoding was used |
| `hwdecBackend` | string or null | Play | `d3d11va`, `videotoolbox`, `vaapi`, `nvdec`, `vulkan`, or `software` |
| `hdrPassthrough` | boolean or null | Play | Whether HDR was passed through (vs tone-mapped) |
| `audioPassthrough` | boolean or null | Play | Whether audio was bitstreamed to receiver |
| `mpvRenderApi` | string or null | Play | `child-window`, `shared-texture-d3d11`, `shared-texture-iosurface`, `shared-texture-dmabuf`, or null |
| `firstFrameMs` | number or null | Play | Time from prepare to first decoded frame |
| `mpvSpawnMs` | number or null | Play | Time from mpv process start to first frame |
| `addonLoadMs` | number or null | Play | Time from addon load to first frame (Step B only) |
| `engineSwitchMs` | number or null | Play | Time for engine switch (page → mpv) |
| `stallCount` | number | Play | Number of playback stalls |
| `stallDurationMs` | number | Play | Total stall duration in ms |
| `seekCount` | number | Play | Number of seeks |
| `seekLatencyMs` | number | Play | Average seek latency in ms |
| `compatibilityPageViewed` | boolean | Session | Whether user opened Media compatibility page |
| `refusalShown` | string or null | Session | Which refusal message was shown (if any) |

These fields feed into Settings → Playback sessions and the provider audit (S10). They must be included in the `media:reportPlayback` IPC payload and stored in the playback telemetry record.

---

## 14. Accessibility Notes for Media Playback

Media playback must be accessible. These requirements apply to all engines (page, mpv, FFmpeg fallback):

### 14.1 Keyboard and screen reader

- **All player controls must be keyboard-navigable** (Tab, Space, Enter, Arrow keys, Esc). No mouse-only interactions.
- **Screen reader announcements**: play/pause state, volume change, seek position, track change, subtitle toggle, fullscreen toggle.
- **Focus management**: when the player opens, focus moves to the play button. When the player closes, focus returns to the triggering element.
- **Skip links**: "Skip to video" and "Skip to controls" links at the top of the player.

### 14.2 Captions and subtitles

- **Closed captions (CEA-608/708)** must be available when present in the stream, not just when sidecar files exist.
- **Subtitle styling**: user-configurable font size, color, background, position (Settings → Subtitles). Must meet WCAG 2.1 AA contrast ratio (4.5:1 minimum) for text on background.
- **Audio descriptions**: if an audio description track exists, it must be selectable in the audio track picker.
- **Sign language**: if a sign language video track exists, it must be displayable in a picture-in-picture overlay (future, not in this plan).

### 14.3 Visual and motor

- **High contrast mode**: player controls must remain visible in Windows High Contrast mode and macOS Increase Contrast.
- **Reduced motion**: disable non-essential animations (seek bar thumbnails, transition effects) when `prefers-reduced-motion: reduce` is set.
- **Large text**: player controls must scale with system font size settings (up to 200% without clipping).
- **Touch targets**: minimum 44×44 CSS pixels for all interactive elements (buttons, sliders, track selectors).
- **Focus indicators**: visible focus ring (2px solid, high-contrast color) on all focusable elements.

### 14.4 Audio and hearing

- **Volume control**: must be adjustable in fine increments (1% steps) via keyboard and screen reader.
- **Mute toggle**: single-key shortcut (M) with screen reader announcement.
- **Audio balance**: stereo balance control for users with hearing differences (future, not in this plan).
- **Mono audio option**: downmix stereo to mono for users with single-ear hearing (future, not in this plan).

### 14.5 mpv-specific accessibility

- **mpv OSD**: when mpv plays in-window, its OSD (on-screen display) must not conflict with React controls. OSD should be disabled (`--osd-level=0`) and all status information shown through React UI.
- **mpv keyboard shortcuts**: mpv's built-in shortcuts must be disabled (`--input-default-bindings=no`) so they don't conflict with the app's keyboard shortcuts. All input goes through React → IPC → mpv command.
- **Screen reader compatibility**: mpv's window must not steal focus from the React UI. The in-window mpv surface is a rendering target only, not an interactive window.

---

## 15. End-to-End Application Integration Blueprint

This section maps every capability in §3–§14 onto the **actual files, IPC channels, service boundaries, and build scripts** in CloudStream 3 Desktop so everything integrates cleanly into one cohesive pipeline without duplicate engines, race conditions, or IPC drift.

### 15.1 End-to-End Wiring Map (Main ↔ Preload ↔ Renderer ↔ Packaging)

```text
┌──────────────────────────────────────────────────────────────────────────────┐
│ RENDERER (desktop/src/)                                                      │
│  • App.tsx (mount) ──► media:setCapabilities (canPlayType + EME keySystems)  │
│  • VideoPlayer.tsx (single player shell; INV-RACE-1: only attaches after     │
│    media:prepare returns)                                                    │
│      ├── DIRECT / EME_NATIVE ──► <video> + clearKeySession.ts                │
│      ├── HLS_NATIVE          ──► hls.js (+ CEA-708 + LL-HLS + SAMPLE-AES)    │
│      ├── DASH_NATIVE         ──► shakaSession.ts (audio/subs/Widevine/PR)    │
│      └── NATIVE_MPV          ──► LibMpvCanvas.tsx (Step B sharedTexture)     │
│                                  OR mpvWindowsSurface + overlay (Step A)     │
│                                  OR NativeEngineStage (standalone fallback)  │
│  • PlayerSettings.tsx ──► "Picture & Sound" group (HDR, hwdec, passthrough)  │
│  • MediaCompatibilityPanel.tsx ──► live tool + CDM + verified-corpus status  │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │ Typed IPC (preload.ts + electron.d.ts)
                                │ Pinned by `bun run test ipc`
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ ELECTRON MAIN PROCESS (desktop/electron/)                                    │
│  • main.ts ──► boots MediaProxy, MediaTranscoder, MpvEngine, PlaybackEngine, │
│                FormatSupportService, drmRuntime (non-blocking CDM init),     │
│                powerSaveBlocker, file-open/CLI/playlist intake               │
│  • media/playbackEngine.ts ──► single prepare() gate (SharedDiscovery,       │
│      MediaInspector, decisionEngine.ts, InspectionStore, PlaybackTelemetry)  │
│  • media/mpvEngine.ts ──► owns MpvBackend interface:                         │
│      ├── LibMpvUtilityBackend (Step B: utilityProcess + N-API + sharedTex)   │
│      └── SpawnedMpvBackend (Step A: mpvWindowsSurface.ts / standalone IPC)   │
│  • media/formatSupportService.ts ──► ffmpeg + mpv + CDM + corpus report      │
│  • media/playlistParser.ts ──► .m3u/.m3u8/.pls/.xspf/.cue → player queue     │
└───────────────────────────────┬──────────────────────────────────────────────┘
                                │
┌───────────────────────────────▼──────────────────────────────────────────────┐
│ PACKAGING & VERIFICATION (tools/package/ + desktop/ + .github/workflows/)    │
│  • build-media-runtime.mjs ──► Win/macOS/Linux ffmpeg+ffprobe+mpv+libmpv,    │
│      rejects --enable-nonfree, verifies codec/filter parity + SHA-256        │
│  • electron-builder.yml + after-pack.cjs ──► MIME/UTI file associations,     │
│      macOS dylib rpath/signing, Linux deb/rpm mpv deps                       │
│  • release.yml ──► castlabs-evs VMP signing (before OS code-signing)         │
│  • verify-package.mjs + smoke-package.mjs --deep + tools/e2e/format-matrix   │
└──────────────────────────────────────────────────────────────────────────────┘
```

### 15.2 Concrete File-by-File Integration Changes (Including Bugs Found in Code)

#### A. Shaka Player Multi-DRM, Audio & Captions (`desktop/src/utils/shakaSession.ts`)
Auditing `shakaSession.ts` revealed three concrete seams to fix during integration:
1. **Fix license request header injection (existing bug):** `shakaSession.ts` currently sets `advanced: { [keySystem]: { headers: drm.licenseHeaders } }`. Shaka Player ignores `advanced[keySystem].headers`; custom license headers **must** be registered on `player.getNetworkingEngine().registerRequestFilter((type, request) => { ... })` when `type === shaka.net.NetworkingEngine.RequestType.LICENSE`. Forbidden browser headers (`Referer`, `Origin`, `Cookie`) must route the license URL through `MediaProxy` first.
2. **Add modern PlayReady & robustness/certificate support:** Map `playready` to both `'com.microsoft.playready.recommendation'` (Windows 10/11 hardware SL3000) and `'com.microsoft.playready'` (legacy SL2000); pass `videoRobustness`/`audioRobustness` and optional `serverCertificate` (`Uint8Array`) under `drm.advanced`.
3. **Expose DASH audio & text tracks on `ShakaAttachment`:** Add `audioTracks`, `selectAudioTrack(language, role)`, `textTracks`, and `selectTextTrack(id)` using `player.getAudioLanguagesAndRoles()` / `player.selectAudioLanguage()` and `player.getTextTracks()` / `player.selectTextTrack()` so `VideoPlayer.tsx` drives DASH multi-audio, TTML/IMSC1, and CEA-608/708 captions through the existing unified track menus without reloading the stream.

#### B. `PlaybackEngine` & `decisionEngine.ts` (`desktop/electron/media/`)
1. **Lazy Widevine CDM readiness (`desktop/electron/media/drmRuntime.ts`):** When `PlaybackEngine.prepare()` sees `drm.type === 'widevine'` and ECS is active, await `ensureWidevineCdmReady()` before returning `DASH_NATIVE`/`EME_NATIVE`, emitting a clear status ("Downloading Widevine playback component…") rather than failing with an opaque EME error.
2. **Separate audio tracks (`ExtractorLink.audioTracks`) & bitmap sidecars (`.idx`/`.sub`):** Extend `decisionEngine.ts` so a stream carrying external audio tracks or an active VobSub/PGS/DVB track routes to `NATIVE_MPV` (when mpv is available). In `playbackEngine.ts`, proxy each external audio URL through `MediaProxy` and pass them on `MpvOpenRequest.externalAudioTracks` so `mpvEngine.ts` attaches them with `audio-add`.
3. **Preserve all four race invariants (`INV-RACE-1`..`INV-RACE-4`):** Never bypass `media:prepare`, never cache verdicts in `InspectionStore` (only measurements), and always add any new source fields (such as `externalAudioTracks` or `drm.serverCertificate`) to `activeSourceKey` in `VideoPlayer.tsx`, never as raw object dependencies.

#### C. `MpvEngine` Clean Backend Split (`desktop/electron/media/mpvEngine.ts`)
1. **Extract a thin `MpvBackend` interface** (`start`, `sendCommand`, `observeProperty`, `onEvent`, `stop`) with two implementations:
   - `SpawnedMpvBackend` — existing JSON-RPC over Windows named pipe / Unix socket (used for Windows Step A `--wid` and standalone fallback).
   - `LibMpvUtilityBackend` — Step B Electron `utilityProcess` hosting `native/cs3-libmpv` and forwarding `sharedTexture` handles to `mainWindow.webContents`.
   - Because `MpvEngine` keeps the exact same public API, `mpvEmitPolicy.ts`, `mpvAudioState.ts`, `MpvSnapshot`, `NATIVE_KEY_BINDINGS`, and all existing tests in `mpvEngine.test.mts` remain valid across both backends.
2. **Live Picture & Sound profile updates:** Add `applyMediaOutputSettings(settings)` to `MpvEngine` that maps Settings → Picture & Sound (§5.4) into launch flags and live `set_property` calls (`target-colorspace-hint`, `target-colorspace-hint-mode`, `hwdec`, `audio-channels`, `audio-spdif`, `audio-exclusive`, `deinterlace`, `replaygain`).
3. **Observe chapters & radio metadata:** Add `'chapter-list'`, `'edition-list'`, and `'metadata/by-key/icy-title'` to `OBSERVED` in `mpvEngine.ts`, and register the new `MpvSnapshot` fields in `mpvEmitPolicy.ts` (so the exhaustiveness test stays green).

#### D. Unified File Types, Playlists & Subtitles
1. **`desktop/src/utils/mediaContainers.ts`:** Add missing audio extensions (`aif`, `caf`, `tta`) to `AUDIO_EXTENSIONS` and export `PLAYLIST_EXTENSIONS = ['m3u', 'm3u8', 'pls', 'xspf', 'asx', 'cue']` alongside `isPlayableFile()` so open dialog, drag-drop, CLI launch args, and OS associations all read from one source of truth.
2. **`desktop/electron/media/playlistParser.ts` (+ `playlistParser.test.mts`):** Pure parser for M3U/M3U8 (with `#EXTINF` and `#EXTVLCOPT` headers), PLS, XSPF, and CUE sheets (track start/end offsets for single-file FLAC/APE/WAV albums). Dropping a playlist populates the player queue directly.
3. **`desktop/electron/subtitles/convert.ts` (+ tests):** Add standalone TTML/DFXP XML → WebVTT conversion; detect companion `<basename>.idx` + `<basename>.sub` VobSub pairs beside local video files and pass them to mpv via `sub-add`.

#### E. `FormatSupportService` & `MediaCompatibilityPanel`
1. **Extend `FormatSupportService` (`desktop/electron/media/formatSupportService.ts`):** Alongside `ffmpeg` and `mpv` probes, include a live **DRM CDM probe** (`widevine` CDM version/status from `drmRuntime.ts` + renderer `requestMediaKeySystemAccess` results sent via `media:setCapabilities` for Widevine L3/L1 and PlayReady SL2000/SL3000).
2. **Join verified corpus results:** Load optional `format-verification-report.json` (shipped or generated by `tools/e2e/format-matrix.mjs`) inside `formatInventory.ts` so `MediaCompatibilityPanel.tsx` distinguishes **Verified** from **Tool Ready (Unverified)** and **Hardware / Receiver Dependent**.

#### F. Player Shell, OS Media Controls & Accessibility (`desktop/src/components/VideoPlayer.tsx`)
1. **Shared `LibMpvCanvas.tsx` stage:** Render the Step B `sharedTexture` `<canvas>` inside the exact same `.player__video` stage slot as `<video>` so mini-player CSS (`useMiniFrame.ts`), React controls, subtitle overlays, shortcuts, and focus management work identically with zero separate overlay window.
2. **Unified OS Media Controls (`navigator.mediaSession`):** Drive `mediaSession.metadata` (respecting `mediaSessionRecord(privacy.state, ...)` in `player/playbackPrivacy.ts` so incognito never leaks titles) and action handlers (`play`, `pause`, `seekbackward`, `seekforward`, `previoustrack`, `nexttrack`, `seekto`) for **both** `<video>` and `mpv` sessions—giving Windows SMTC, macOS Now Playing, and Linux MPRIS control over every engine.
3. **Power-save blocker (`desktop/electron/main.ts`):** Tie `powerSaveBlocker.start('prevent-display-sleep')` to active playback state across both `<video>` and `mpv`, releasing on pause, idle, or player close.

### 15.3 Four-Side IPC Contract (`AGENTS.md` §4.1)

Every new or extended IPC channel must be updated in all four places together (`electron/media/*`, `electron/main.ts`, `electron/preload.ts`, `src/types/electron.d.ts` + renderer caller) and verified with `bun run test ipc`:

| Channel | Direction | Purpose | Files Touched |
|---|---|---|---|
| `media:setPictureAndSound` / `media:getPictureAndSound` | Renderer → Main (`invoke`) | Persist & live-apply HDR, hwdec, audio channels, `audio-spdif` passthrough, deinterlace, ReplayGain; invalidates capability cache when needed | `main.ts`, `preload.ts`, `mpvEngine.ts`, `PlayerSettings.tsx` |
| `media:getDrmStatus` | Renderer → Main (`invoke`) | Returns Widevine CDM / PlayReady availability, version, download state, and robustness level | `drmRuntime.ts`, `main.ts`, `preload.ts`, `MediaCompatibilityPanel.tsx` |
| `media:openPlaylist` | Renderer → Main (`invoke`) | Parses local `.m3u`/`.m3u8`/`.pls`/`.xspf`/`.cue` into ordered queue items with headers & offsets | `playlistParser.ts`, `main.ts`, `preload.ts`, `App.tsx` |
| `mpv:setChapter` / `mpv:setEdition` | Renderer → Main (`invoke`) | Jumps to MKV/M4B chapter or switches MKV ordered edition | `mpvEngine.ts`, `main.ts`, `preload.ts`, `VideoPlayer.tsx` |
| `mpv:addAudioTrack` | Renderer → Main (`invoke`) | Attaches proxied external audio track (`ExtractorLink.audioTracks`) to running mpv session | `mpvEngine.ts`, `main.ts`, `preload.ts`, `VideoPlayer.tsx` |
| `mpv:sharedFrame` (Step B) | Main → Renderer (`sendSharedTexture`) | Zero-copy GPU `VideoFrame` handoff from `mpvUtilityWorker.ts` to `LibMpvCanvas.tsx` | `mpvUtilityWorker.ts`, `main.ts`, `preload.ts`, `LibMpvCanvas.tsx` |

### 15.4 Settings UI Integration (`desktop/src/components/PlayerSettings.tsx` & `settingsSearch.ts`)

- Add a single collapsible **Picture and sound** group inside `PlayerSettings.tsx` using `SettingRow.tsx` and existing design-system tokens (`docs/agents/design-system.md`), keeping Settings calm and scannable (`settings-plan.md`).
- Register every control label and plain-English synonym (`HDR`, `Dolby Vision`, `Atmos`, `DTS:X`, `Passthrough`, `HDMI`, `Hardware decoding`, `Deinterlace`, `ReplayGain`, `Widevine`, `DRM`) in `desktop/src/components/settings/settingsSearch.ts` so Settings search finds them immediately.
- Include the new settings keys in backup/restore (`desktop/electron/backup/`) while keeping machine-local caches (`cs3-media-format-inventory.json`, `InspectionStore.recoveries`, downloaded Widevine CDM) **excluded** from backups.

### 15.5 Packaging, CI & Release Integration

1. **`tools/package/build-media-runtime.mjs`:**
   - Enable `required: true` for `mpv` + `libmpv.2.dylib` on `darwin-arm64` and `darwin-x64` (rewriting `@loader_path` rpaths at staging time).
   - Add an automated `--verify` gate that parses `ffmpeg -version` / `ffmpeg -decoders` / `ffmpeg -filters` / `mpv --vd=help` and **fails the build** if `--enable-nonfree` is present or if any required P0 decoder/filter (`zscale`, `bwdif`, `libdav1d`, `dca`, `truehd`, `hevc`, `vvc`) is missing.
2. **`desktop/scripts/after-pack.cjs` & `desktop/electron-builder.yml`:**
   - Ad-hoc / Developer-ID sign every Mach-O binary and `.dylib` inside `Resources/media/` before signing the macOS `.app` bundle.
   - Generate macOS `CFBundleDocumentTypes` and Linux `.desktop` `MimeType=` entries from `VIDEO_CONTAINER_EXTENSIONS`, `AUDIO_EXTENSIONS`, and `PLAYLIST_EXTENSIONS`.
   - Declare `mpv` in `electron-builder.yml` Linux `deb.depends` / `rpm.depends` (while AppImage bundles fallback `mpv`).
3. **`.github/workflows/release.yml`:**
   - Step B: build/stage `native/cs3-libmpv` N-API prebuild per OS/arch before `electron-builder`.
   - Phase 6 (if D-1 approved): run `castlabs-evs` VMP signing on unpacked Windows & macOS bundles **after** `electron-builder --dir` and **before** OS code-signing / installer packaging, and verify VMP in `tools/package/verify-signatures.mjs`.
4. **`tools/package/verify-package.mjs` & `smoke-package.mjs --deep`:**
   - Verify target-CPU PE/Mach-O/ELF headers for `libmpv` and `cs3-libmpv.node` alongside `ffmpeg`, `ffprobe`, and `mpv`.
   - Run `smoke-package.mjs --deep` against an MKV+E-AC-3 5.1 fixture and a 10-bit HEVC fixture end-to-end.

### 15.6 Integration Anti-Patterns to Avoid & Verification Checklist

**Do not introduce:**
- A second decision engine or URL/extension-based codec guessing (all routing stays in `decisionEngine.ts`).
- Stale-runtime shadowing: always resolve bundled `resources/media/` before stale `userData/bin/` copies (`toolResolver.ts` System-First / App-Fallback rules).
- Un-coalesced mpv property spam: every new `OBSERVED` property must be classified in `mpvEmitPolicy.ts`.
- Synchronous main-thread tool probing: all `ffmpeg`/`mpv` inventory probes must stay off-thread (`runToolOffThread`).
- `mpv` or `ffmpeg` touching encrypted streams (`requiresEmeDecryption` always stays on Chromium/Shaka EME).

**Verification commands after each integration phase:**
```powershell
# Typecheck (never plain `tsc`)
cd desktop; .\node_modules\.bin\tsc -b

# Targeted media, IPC, subtitle, and compatibility suites
bun run test ipc media native playbackEngine playbackRecovery formatInventory formatSupport mediaCompatibilityModel mediaContainers subtitles

# Full fast test suite (CI parity)
bun run test --fast

# Format corpus verification & packaged smoke checks (from repo root)
node --experimental-strip-types tools/e2e/format-matrix.mjs
node tools/package/verify-package.mjs --version <v>
node tools/package/smoke-package.mjs --installed --version <v> --deep
```

---

## References

- **mpv / libmpv & D3D11 / HDR:** [mpv manual (`--target-colorspace-hint`, `vo=gpu-next`)](https://mpv.io/manual/stable), [libmpv render API (`render.h`, `render_d3d11.h`)](https://github.com/mpv-player/mpv/tree/master/include/mpv), [mpv v0.42 release notes](https://github.com/mpv-player/mpv/releases)
- **Electron Shared Textures & libmpv:** [Electron `sharedTexture` API](https://www.electronjs.org/docs/latest/api/shared-texture), [electron-libmpv](https://github.com/REVENGE977/electron-libmpv), [empv](https://github.com/linmi/empv), [IPTVnator embedded mpv architecture](https://github.com/4gray/iptvnator/blob/master/docs/architecture/embedded-mpv-native.md)
- **FFmpeg 7.1+ Codecs & Licensing:** [FFmpeg 7.1 release notes (VVC, native USAC/xHE-AAC, IAMF)](https://ffmpeg.org/index.html), [FFmpeg LICENSE.md](https://github.com/FFmpeg/FFmpeg/blob/master/LICENSE.md)
- **DRM & Adaptive Players:** [castLabs Electron for Content Security (ECS)](https://github.com/castlabs/electron-releases), [castLabs EVS](https://github.com/castlabs/electron-releases/wiki/EVS), [Shaka Player DRM & formats](https://shaka-project.github.io/shaka-player/docs/api/tutorial-drm-config.html)
- **In-repo evidence:** `desktop/electron/media/formatCatalog.ts`, `desktop/electron/media/decisionEngine.ts`, `desktop/electron/media/mpvEngine.ts`, `desktop/electron/media/mpvWindowsSurface.ts`, `desktop/electron/media/mpvOverlayWindow.ts`, `desktop/src/utils/mediaContainers.ts`, `tools/package/build-media-runtime.mjs`, `docs/agents/media.md`
