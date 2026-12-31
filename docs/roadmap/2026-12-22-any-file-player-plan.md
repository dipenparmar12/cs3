# Any file, any stream: CloudStream as the computer's video player

**Status:** items 1 to 4 built, 2026-12-22; item 5 comes with live TV. What is built is in [ROADMAP](./ROADMAP.md) §2. Follows [issue #64](https://github.com/dipenparmar12/cs3/issues/64) and Settings, Help, Media compatibility.

## 1. What was found

31 short samples were made with FFmpeg 9.1 and opened in the app the way a dropped file is. mpv and Chromium between them play nearly all. What stops a file is the app, not the engine:

| Gap | Effect |
|---|---|
| Three lists of file types (open dialog, drop, file server) that disagree | A `.vob`, `.mxf`, `.rm`, `.divx`, `.nut`, `.ogm` or `.wma` is refused although mpv plays it |
| A video given to the app at start is ignored; only torrents and links are read | Double-click in Explorer, or "Open with", opens an empty app |
| Windows is told only about `.torrent` and magnet links | CloudStream cannot be chosen as the default player |
| "Not tested yet" on formats that do play | Media compatibility says less than is true |

## 2. Work

1. One list of file types, used by the dialog, the drop, the file server and the start.
2. A video given at start, or to an app that is already open, plays.
3. A row in Settings that puts CloudStream on Windows' own list of players and opens that page. Windows asks the viewer; the app never takes a file type by itself, and the installer does not either.
4. Every sample played again, and the compatibility page says what was played and when.
5. Network streams (RTSP, RTMP, SRT, UDP, Icecast) open from `+ Add` on the Live screen (built 2026-12-22, see the live TV plan). MMS and RTP go the same way and have not been tried.

Left out: disc images and protected discs, Widevine, PlayReady and FairPlay (no licence to decode them).

Added while building:

- **Subtitles beside the film** (`Film.srt`, `Film.en.srt`) load by themselves, as in VLC: SRT, VTT, ASS, SSA, SAMI, MicroDVD, MPL2 and LRC. The wanted language is chosen; one without a language in its name is chosen when nothing better is there. DVD picture subtitles (`.idx` with `.sub`) are not read.
- **Subtitles never reached mpv.** The page was not allowed to read back its own subtitle text, so every online or saved subtitle failed silently there. Fixed.

### Results, 2026-12-22

| Checked | Result |
|---|---|
| 31 samples opened in the app | All play; first movement 0.25 to 2 s |
| Sound decoded | AAC, AC-3, E-AC-3, DTS, TrueHD, WMA |
| Start with a file; hand a file to the open app | Both play |
| Six subtitle formats beside a film | Right language selected, once, in both engines; a film without any shows none |
| Choose in Windows | Registry text checked under a throwaway key. The button itself has not been pressed |

No sample could be made for: RMVB, RV30/40, Lagarith, H.266, the AVS family, DTS-HD, DTS:X, Atmos, APE, DSD, RealAudio Cook, xHE-AAC, IAMF, picture subtitles, CEA-608/708, Dolby Vision, HDR10+.

## 3. Screen

Settings, Playback:

```
Playback
┌───────────────────────────────────────────────────────────────┐
│ Open video files with CloudStream   ⓘ      [ Choose in Windows ] │
└───────────────────────────────────────────────────────────────┘
ⓘ  Adds CloudStream to Windows' list of players and opens Default
   apps, where you pick the file types. Nothing changes until you do.
```

Shown on Windows only.
