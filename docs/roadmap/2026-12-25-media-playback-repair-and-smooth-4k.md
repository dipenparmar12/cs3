# Media playback repair and smooth 4K

**Status:** built on `claude/2026-12-media-playback-fix`, merged into `claude/2026-12-updates-v2` on 2026-12-25. Needs a check on Windows (section 7).

## 1. Objective

- Everything that played before the Dec 24 format work plays again.
- The formats that work added stay, and really play.
- 4K is smooth on a computer that is not powerful. Where it cannot be, the app says so and says what will be.

## 2. What was wrong

Each was reproduced before it was changed.

| Cause | Since | What the viewer saw |
|---|---|---|
| mpv was started with `--video-rotate=auto`, which it does not accept, so it exited every time | Dec 24 | Formats meant for mpv failed (MPEG-1/2, VOB, Theora) or were re-encoded, 4K included |
| Local files with `#` or `?` in the name were refused | Dec 24 | "Cannot open" |
| The first video output being refused left the player on "error" after the second one worked | older | Failure on weak graphics chips and old drivers |
| Subtitle and audio files were sent to mpv before the film was open | older | Missing subtitles or sound, about half the time |
| mpv drew with its heaviest settings on every computer | older | 4K dropping frames |
| Software-decoded 4K stayed in the browser player | older | 4K dropping frames |
| 4K HDR was converted to normal colours at full size, then scaled | older | Conversion slower than playback |
| An HLS-only option was passed for DASH | older | DASH conversion never started on FFmpeg 7.1+ |
| Keys from playlists were dropped, and encrypted films lost their sound | older / Dec 24 | No picture, or silence |
| The retry after the built-in player refused an encrypted film gave up, even with its key in hand | older | "This link would not play"; HEVC on Windows, H.264 everywhere |
| A codec ffprobe could not name counted as playable; Motion JPEG counted as cover art | older | Sound over a black picture |

`--enable-nonfree` in `build-media-runtime.mjs` is a check that **rejects** such FFmpeg builds. It adds nothing that cannot be distributed.

## 3. Requirements

1. An mpv option that is not essential may be refused without stopping playback. It is left out and logged.
2. The browser player is used only for what it can decode. Above 1440p it must also decode it in hardware, or mpv plays it.
3. With mpv missing, everything FFmpeg can decode still plays, converted.
4. Encrypted streams never go to mpv. A film whose ClearKey is known is converted when the built-in player refuses it.
5. No setting is needed for smooth playback. The setting exists to override.

## 4. States: Settings, Playback, Picture and sound, Smooth playback

| Choice | Behaviour |
|---|---|
| Automatic (default) | Best picture. When 1 frame in 12 is dropped in two windows of 2 s, mpv switches to light drawing without a restart, and this computer starts light next time. |
| Always lighter | Light from the first frame |
| Always best picture | Never lightened |
| Still dropping when light | "This computer cannot keep up with a picture this large. A 1080p source will play smoothly." |

## 5. Performance

Measured in the real app on 4 cores with **no graphics chip**, 15 s of 4K, frames dropped per second at the end of the run. This is the worst case; a graphics chip takes the decoding away.

| Sample | Dec 23 | Now |
|---|---|---|
| H.264 | 8.5 | 1.2 |
| HEVC 10-bit | 18.1 | 5.0 |
| HEVC HDR10 | 22 | 18.8 (not smooth) |
| AV1 | 15.7 | 0 |
| VP9 | 0 | 0 |

4K HDR conversion without mpv: 0.88x to 1.68x of real time.

## 6. Acceptance

- [x] 351 of 351 test suites, `tsc -b` clean.
- [x] 97 of 97 samples play in the real app with mpv (Linux).
- [x] Without mpv, the samples that need converting play converted. H.266 needs FFmpeg 7.1 or later, which the app ships.
- [x] Live HLS, MPEG-TS over HTTP, SRT, UDP, AAC and MP3 radio: 7 of 7.
- [x] Windows Server 2025, GitHub's machine, no graphics chip: 94 of 94 samples play. Three more (AV1 twice, H.266) could not be made there, because that FFmpeg has no encoder for them.
- [ ] A real Windows PC, section 7.

Not tested: RTSP, RTMP, trailers, extension links, the packaged build, sound passthrough to a receiver, Dolby Vision, DTS-HD, Atmos, VC-1/WMV3, APE, DSD, RV30/40, AC-4, HLS SAMPLE-AES, low-latency HLS and DASH.

Do not play: Widevine and PlayReady. Stock Electron has neither module.

## 7. Check on Windows

```
cd desktop
bun install
bun run build:media
node_modules\.bin\vite build
node ..\tools\e2e\format-matrix.mjs
node ..\tools\e2e\format-matrix.mjs --4k
```

Pass: each line says `plays`. For `--4k`, the decoder should name the graphics chip (`d3d11va`, `nvdec`), and dropped frames stay near 0. `--dir "D:\Films"` checks your own files.

A computer with **no sound device** cannot play a sound-only file through mpv: it ends as "This link would not play". GitHub's machine has none, so those 16 samples were run there with `--audio-fallback-to-null=yes`, which the app does not pass. Films play without sound.
