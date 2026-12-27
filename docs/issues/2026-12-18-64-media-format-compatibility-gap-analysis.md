---
issue: 64
url: https://github.com/dipenparmar12/cs3/issues/64
created: 2026-12-18
github_state: open
status: completed
tags: [completed, enhancement, player, audit]
---

# #64 CS3 Desktop: Media format compatibility and gap analysis

- **Issue:** [#64](https://github.com/dipenparmar12/cs3/issues/64)
- **GitHub state:** open
- **Created:** 2026-12-18
- **Priority:** P2
- **Tags:** `completed` `enhancement` `player` `audit`

## Update 2026-12-27 (3): the rest of the list

- **RTSP** plays: a stand-in for a camera, H.264 with AAC, 25 pictures a second, none dropped.
- **12-bit** HEVC plays in mpv, decoded by the processor, no picture dropped at 720p.

Decided:

- **DVD and Blu-ray images** are not opened. They need the disc's own menus, which the app does not have; Media compatibility says so. A single file from a disc (VOB, M2TS) plays.
- **12K, 16K and VR** depend on the graphics card and have no made-up sample that proves anything; the list calls them conditional.

## Update 2026-12-27 (2): network streams tried

UDP, RTMP and SRT streams made on this PC play in the app from **Live TV, Add**: H.264 with AAC sound, 25 pictures a second, none dropped. The addresses were already accepted.

Left: RTSP was not tried (it needs a camera or a server); DVD and Blu-ray images; 12-bit, 12K/16K and VR video.

## Update 2026-12-27: checked against the code

Built: Settings, Help, Media compatibility lists every format against this machine's tools (`formatCatalog.ts`, `formatSupportService.ts`). 31 of 31 made samples play in the app. See the [any-file plan](../roadmap/2026-12-22-any-file-player-plan.md).

Left: RTSP, RTMP and UDP addresses; DVD and Blu-ray images; formats no sample could be made for (named in the plan); 12-bit, 12K/16K and VR video. Protected (DRM) and SWF stay unsupported.

## Summary

An analysis of what CloudStream can play, in seven parts: containers, video codecs, audio codecs, protocols, subtitles, video technologies, protection. It asks to extend and verify the engines there are, not to add one per format.

## Details

- Tell architectural support from playback that was tried.
- Detect at run time what the installed tools can do.
- Say plainly what is conditional or unsupported.

## Open questions / next steps

- Network streams (RTSP, RTMP, UDP) and disc images, when a sample exists to test with.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
