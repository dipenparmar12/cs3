# Standalone Media Player, Universal Format Support & Startup Performance Plan

**Date:** 2026-12-29  
**Status:** Active — Milestone 2 (Standalone Playback & Windows Integration) and Milestone 3 (Startup & Performance Fast-Path)  
**Related Specs:** [Any file: the computer's video player (#64)](./2026-12-22-any-file-player-plan.md) · [Universal Media Support Plan](./2026-12-24-universal-media-support-plan.md) · [Player Controls Visibility UX](./2026-12-29-player-controls-visibility-ux.md)

---

## 1. Objective

Position CloudStream 3 Desktop not only as an online streaming hub, but also as a **fast, lightweight, standalone local media player** competitive with VLC, mpv, and PotPlayer:

- Open and play virtually any video, audio, subtitle, or playlist format completely **offline** with hardware-accelerated decoding and automatic engine fallback.
- Support opening **single files, multiple files, folders, and multi-entry playlists** via drag-and-drop, File menu, CLI arguments, and Windows Explorer (**Open with** and **Play with CloudStream 3 Desktop** context menu).
- Boot straight into local playback in **standalone launch mode** without initializing the JVM sidecar, extension ecosystem, WebTorrent/DHT, repository listings, or streaming home feeds until the viewer actually enters the streaming app.

---

## 2. Audit of Existing Infrastructure (Reuse First)

Before designing new abstractions, we audited the shipped codebase to reuse every existing engine and seam:

| Capability | Existing Implementation | Current Status |
|---|---|---|
| **Unified container/codec extension catalog** | `desktop/src/utils/mediaContainers.ts`, `desktop/electron/security/localFiles.ts` | Built: 31 video extensions (`mp4`, `mkv`, `webm`, `mov`, `avi`, `ts`, `m2ts`, `wmv`, `flv`, `mpg`, `vob`, `ogv`, `3gp`, `divx`, `rm`, `rmvb`, `mxf`, `nut`, `dv`, …), 32 audio extensions (`mp3`, `m4a`, `aac`, `flac`, `opus`, `ogg`, `wav`, `wma`, `ac3`, `eac3`, `dts`, `thd`, `ape`, `wv`, `dsf`, `aiff`, …), 7 playlist extensions (`m3u`, `m3u8`, `pls`, `xspf`, `asx`, `cue`, `mpd`), 13 subtitle extensions (`srt`, `vtt`, `ass`, `ssa`, `ttml`, `dfxp`, `smi`, `idx`, `sub`, `sup`, `mpl`, `lrc`). |
| **Inspect → Decide → Execute media pipeline** | `MediaInspector`, `decisionEngine.ts`, `MediaTranscoder`, `MpvEngine`, `Shaka`, `hls.js`, `ProtectedEngine` | Built: local files serve over loopback `/local/<token>` (`MediaProxy.serveFile`), get probed via `ffprobe`, and route intelligently across Chromium `<video>` (`DIRECT`), adaptive engines (`HLS_NATIVE`/`DASH_NATIVE`), hardware-accelerated `mpv` (D3D11VA/NVDEC/Vulkan/VideoToolbox + HDR + surround/passthrough + automatic light-drawing fallback), or live `ffmpeg` remux/transcode (NVENC/QSV/AMF + `zscale` HDR tone-mapping). Failure ladder (`playbackRecovery.ts`) automatically escalates failed browser playback to `mpv` or transcode. |
| **Companion subtitle & playlist parsing** | `readCompanions`, `desktop/electron/media/playlistParser.ts` | Built: auto-discovers adjacent text (`.srt`, `.vtt`, `.ass`, `.ssa`, `.ttml`, `.smi`, `.lrc`) and bitmap (`.idx`+`.sub`, `.sup`) subtitles; parses `.m3u`/`.m3u8` (including `#EXTVLCOPT` headers & `#KODIPROP` DRM), `.pls`, `.xspf`, `.asx`, `.cue`. |
| **Windows player registration** | `desktop/electron/windowsPlayer.ts`, `PlayerSettings.tsx` (`app:chooseAsPlayer`) | Built (basic): registers `HKCU\Software\Classes\CloudStream3.Media`, `Capabilities\FileAssociations`, `OpenWithProgids`, and `RegisteredApplications` for video & audio extensions (no UAC). |
| **Startup profiling & background queue** | `desktop/electron/startupProfile.ts`, `desktop/electron/util/startupQueue.ts` | Built: measures module load, service construction, window creation, and event-loop stalls; schedules `ffmpeg-options`, `providers` (8 s), `torrent-engine` (16 s), `repository-listings` (20 s), and `storage-sweep` (45 s) on named lanes. |

---

## 3. Verified Limitations & Gaps

Our audit identified concrete gaps preventing CloudStream Desktop from feeling like a first-class standalone player:

### 3.1 Single-File-Only Opening & Dropped Folders/Playlists
1. **Multi-file & folder drops fail (`desktop/src/App.tsx:1366`, `desktop/src/utils/dropSupport.ts`):** Dropping multiple media files silently discards files `2..N` (`handleOpenLocalFile(media[0])`). Dropping a folder fails with *"is not a torrent or a video or audio file"* because `classifyDroppedPaths` checks extensions only.
2. **Multi-entry playlists discard tracks 2..N (`desktop/electron/main.ts:7038`):** Opening `.m3u`, `.m3u8`, `.pls`, `.xspf`, `.asx`, or `.cue` only returns `parsed.entries[0]` and drops every remaining track.
3. **CLI & Explorer launch arguments drop extra paths and folders (`desktop/electron/util/launchArgument.ts`):** `openableFromArgv` returns a single `string | null` and ignores directories (`isPlayableFile` is false for directories) and multi-file selections.
4. **File menu lacks multi-file and folder open (`desktop/electron/main.ts:2018`):** `openLocalMediaDialog` uses `properties: ['openFile']` without `multiSelections` and offers no **Open Folder…** command.

### 3.2 Windows Explorer Integration Gaps
1. **Playlists omitted from Windows registration (`desktop/electron/windowsPlayer.ts:24`):** `PLAYLIST_EXTENSIONS` (`.m3u`, `.m3u8`, `.pls`, `.xspf`, `.asx`, `.cue`) are not included in `FileAssociations` or `OpenWithProgids`.
2. **No Windows Explorer Context Menu (`Play with CloudStream 3 Desktop`):** Right-clicking a video file, audio file, or media folder in Explorer does not offer **Play with CloudStream 3 Desktop** (with icon) under per-user `HKCU\Software\Classes\SystemFileAssociations\video\shell`, `SystemFileAssociations\audio\shell`, and `Directory\shell`.
3. **Missing `Applications\<exe>\SupportedTypes` registration:** Windows 10/11 uses `HKCU\Software\Classes\Applications\<exe>` (`FriendlyAppName`, `SupportedTypes`, `shell\open\command`) to reliably display the app in the **Open with** menu.
4. **No clean unregister action:** Users who register Windows shell integration have no one-click way to remove the per-user registry entries cleanly.

### 3.3 Startup & Standalone Fast-Path Overhead
1. **Full streaming ecosystem boots when launching a local file (`desktop/electron/main.ts:2728-3032`):** Double-clicking a local `.mkv` or `.mp3` unconditionally triggers:
   - `downloadService.start()` and `batchDownloader.load()` immediately on `whenReady`.
   - `bootstrap.start()`, `extensionUpdater.schedule()`, and `appUpdates.schedule()`.
   - `pluginManager.warmProviders()` at 8 s — spawning Java 21 + loading `.cs3` archives.
   - `torrentEngine.warmUp()` at 16 s — starting WebTorrent + UDP DHT bootstrap.
   - `repository-listings` at 20 s — making remote HTTP requests while watching an offline file.
   - `warmJavaProbe()` in the `ffmpeg-options` startup lane even when no extension is needed.
2. **Offline background network noise:** `repository-listings`, `extensionUpdater`, `appUpdates`, and `torrent-engine` run or schedule network work without short-circuiting cleanly when offline (`!net.isOnline()`).
3. **Eager renderer streaming hydration on standalone launch (`desktop/src/App.tsx`):** When launched directly to play a local file, the renderer still mounts `HomeView` (triggering catalogue/metadata fetches), `listOttPlatforms()`, and extension component checks underneath the fullscreen/windowed player.

---

## 4. Technical Architecture & Design

### 4.1 Local Media Queue & Folder/Playlist Expansion (`desktop/electron/media/localQueue.ts`)
- Pure + bounded filesystem resolver (`expandLocalMediaTargets(paths, options)`):
  - Accepts any mix of local file paths, directories, and playlist files (`.m3u`, `.m3u8`, `.pls`, `.xspf`, `.asx`, `.cue`).
  - Recursively scans directories with **natural alphanumeric sorting** (`Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })`, so `Episode 2.mkv` comes before `Episode 10.mkv`), bounded depth (`MAX_DEPTH = 4`) and item cap (`MAX_ITEMS = 500`) to stay instantaneous even on large drives.
  - Expands multi-entry playlists via the existing `parsePlaylist()` without duplicating parser logic; leaves HLS/DASH manifests (`kind: 'manifest'`) intact as single adaptive streams.
  - Resolves companion subtitles on demand when each item plays (never scanning subtitles for 500 queued tracks up front).
- **Zero duplicate player UI:** Multi-item local queues map directly onto `VideoPlayer`'s existing `series` / `previousEpisode` / `nextEpisode` / `onSelectEpisode` / `EpisodePanel` props — giving instant Next (`N`), Previous (`P`), queue drawer (`E`), and automatic next-track advancement across both video and audio playback!
- **IPC surface (`media:expandLocalTargets`):** Main process resolves dropped/opened paths (including directories) into playable items, keeping `fs` out of the sandboxed renderer and reusing `isPlayableFile` / `parsePlaylist`.

### 4.2 Windows Explorer Integration (`desktop/electron/windowsPlayer.ts`)
Per-user `HKCU\Software` registration (zero UAC, never hijacks user defaults):
- `HKCU\Software\Classes\CloudStream3.Media` (ProgId, `DefaultIcon`, `shell\open\command`).
- `HKCU\Software\Classes\Applications\<exeName>` (`FriendlyAppName`, `DefaultIcon`, `shell\open\command`, `SupportedTypes` for all video, audio, and playlist extensions).
- `HKCU\Software\Classes\.<ext>\OpenWithProgids` for `VIDEO_CONTAINER_EXTENSIONS`, `AUDIO_EXTENSIONS`, and `PLAYLIST_EXTENSIONS`.
- `HKCU\Software\CloudStream3\Capabilities\FileAssociations` + `HKCU\Software\RegisteredApplications` for Windows Default Apps.
- Per-user Explorer context menu entries:
  - `HKCU\Software\Classes\SystemFileAssociations\video\shell\PlayWithCloudStream` ("Play with CloudStream 3 Desktop", `Icon`, `command`).
  - `HKCU\Software\Classes\SystemFileAssociations\audio\shell\PlayWithCloudStream` ("Play with CloudStream 3 Desktop", `Icon`, `command`).
  - `HKCU\Software\Classes\Directory\shell\PlayWithCloudStream` ("Play with CloudStream 3 Desktop", `Icon`, `command`).
- `unregisterWindowsPlayer()` removes the exact per-user keys written above without touching user default choices.

### 4.3 Launch Mode & Lazy Streaming Activation (`desktop/electron/util/launchMode.ts`)
- Pure launch-mode state machine (`LaunchModeController`) + classifier (`classifyLaunchTarget`):
  - `'standalone-media'`: launched with a local playable media file, playlist, or media folder (`isStandaloneMediaTarget`).
  - `'streaming'`: normal app launch, `.torrent`, `magnet:`, or `cloudstream://` share link.
- **In `'standalone-media'` mode**:
  - `main.ts` **only** runs the minimal media-playback lane (`binaryDownloader.warmSystemProbes()`, `dropDeadPlayer()`, `refreshFfmpegOptionSupport()` — skipping `warmJavaProbe()`).
  - All streaming services (`downloadService.start()`, `batchDownloader.load()`, `bootstrap.start()`, `extensionUpdater.schedule()`, `appUpdates.schedule()`, `providers` JVM warmup, `torrent-engine` warmup, `repository-listings`) are registered as **deferred streaming activators** and do **not** run while watching local media.
  - `App.tsx` checks `app:getLaunchMode`: while in `'standalone-media'` mode with local playback active, it avoids mounting `HomeView`, skips `listOttPlatforms()` and `refreshMissingComponents()` streaming checks, and renders the player immediately.
- **Seamless one-shot promotion (`promoteToStreaming` / `app:activateStreaming`)**:
  - Triggered automatically the moment the user closes the local player to browse the app, switches to any streaming tab, or receives a torrent/magnet/share link via `second-instance`.
  - Runs each deferred streaming initializer once (idempotent), respecting `net.isOnline()` so offline sessions still avoid wasted network retries.

---

## 5. Compatibility & Performance Budgets

| Metric | Target Budget | Measurement Method |
|---|---|---|
| Cold launch to window ready (`app_ready → createWindow`) | < 600 ms | `startupProfile.ts` (`app:getStartupProfile`) |
| Standalone local file launch → first video frame | < 1,200 ms (direct / mpv) | `PlaybackTelemetry` (`firstFrameMs`) + `startupProfile` |
| JVM sidecar processes spawned during standalone local playback | **0** | Process list / `SidecarSupervisor.status()` |
| WebTorrent / DHT sockets opened during standalone local playback | **0** | `TorrentEngine` warmup gate |
| Outbound network requests during offline standalone playback | **0** | `net.isOnline()` guard + deferred tasks |
| Folder scan (500 media files, depth ≤ 4) | < 100 ms | `localQueue.test.mts` |
| Memory footprint during standalone local playback (no JVM) | Save ~150–400 MB vs full streaming boot | No Java heap allocated until streaming promoted |

---

## 6. Incremental Execution Roadmap

| Milestone | Scope | Verification & Commit |
|---|---|---|
| **M1 (Done — `7e579cf3`)** | Player controls visibility state machine, fullscreen/windowed timeouts, quiet Spacebar/double-click pause, cursor auto-hide, leak-free menus/drag guards, `TrailerPopup` & `FloatingPlayerWindow` alignment | `tsc -b`, `controlsVisibility.test.mts` (10), `popoverGuards.test.mts`, `minimizeAnytime.test.mts`, `componentReachability.test.mts`, `codeRules.test.mts` |
| **M2 (Done)** | Standalone local media queue (`localQueue.ts`: multi-file, folders, multi-entry playlists), `launchArgument.ts` multi-path/folder support, File → Open Files / Open Folder, drag-and-drop folders & multi-file playlists, enhanced Windows Explorer integration (`windowsPlayer.ts`: playlists, `Applications\SupportedTypes`, Explorer context menu for video/audio/folders, unregister helper) | `tsc -b`, `localQueue.test.mts` (6), `launchArgument.test.mts` (5), `windowsPlayer.test.mts` (4), `dropSupport.test.mts` (10), `ipcSurface.test.mts` (5), `moduleReachability.test.mts` (3), `componentReachability.test.mts` (3), `codeRules.test.mts` (4) |
| **M3 (Next)** | `LaunchModeController` (`launchMode.ts`) for lightweight standalone fast-path, deferring JVM/extensions/torrents/repositories/downloads until promotion, `net.isOnline()` guards on background network tasks, renderer standalone fast-path (`App.tsx` skipping eager streaming fetches while launched into local playback) | `tsc -b`, `launchMode.test.mts`, `startupQueue.test.mts`, `ipcSurface.test.mts`, `componentReachability.test.mts`, `moduleReachability.test.mts`, full fast test verification + conventional commit |
