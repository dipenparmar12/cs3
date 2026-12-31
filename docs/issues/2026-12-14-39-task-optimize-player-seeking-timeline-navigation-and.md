---
issue: 39
url: https://github.com/dipenparmar12/cs3/issues/39
created: 2026-12-14
github_state: open
status: completed
tags: [completed, enhancement, performance]
---

# #39 Task: Optimize Player Seeking, Timeline Navigation and Playback Responsiveness

- **Issue:** [#39](https://github.com/dipenparmar12/cs3/issues/39)
- **GitHub state:** open
- **Created:** 2026-12-14
- **Tags:** `completed` `enhancement` `performance`

## Update 2026-12-27 (2): over a slow connection

Eight exact jumps in the same file from a server that waits 40 ms before each answer and sends about 5 MB a second:

| | Median | Worst | Requests |
|---|---|---|---|
| mpv alone | 176 ms | 1,012 ms | 9 |
| The app, through its proxy | 84 ms | 170 ms | 9 |

The app adds no requests and no waiting. The comparison with VLC was not made: it is not installed here, and mpv is the engine the app uses.

## Update 2026-12-27: compared with mpv on its own

Ten exact jumps in the same 1080p HEVC file (a keyframe every 10 s), on this PC:

| | Median | Worst |
|---|---|---|
| mpv alone | 39 ms | 125 ms |
| The app's mpv, until the bar shows it | 52 ms | 79 ms |
| The app's mpv, fast mode | 34 ms | 37 ms |

Twenty jumps at once end on the last one. So the app adds next to nothing.

Left: the comparison with VLC (not installed here), and a file over the network.

## Update 2026-12-22: checked against the code

In the code: one seek controller for the bar, keys and buttons (`player/seekController.ts`), with fixes for dragging and the arrow keys. Changed today: the first look at a Matroska file is one request, not three.

Left: the comparison with VLC and mpv on their own that this issue asks for.

## Summary

Make seeking (10 s skips, timeline clicks, scrubbing) as responsive as VLC or standalone mpv, after measuring where the delay really is.

## Details

- Measure latency: renderer, IPC, mpv command, decode, buffering, React re-renders.
- Coalesce rapid seeks, drop stale seek targets, accumulate repeated skips.
- Immediate visual feedback on timeline change; smooth drag/scrub.
- Keyframe vs precise seek trade-off; keep audio, subtitles, speed and tracks across seeks.
- Keep A/V sync after every seek.

## Current state in the repo

- mpv snapshots are already coalesced (`media/mpvEmitPolicy.ts`, 200 ms).

## Open questions / next steps

- Compare the same source in app mpv, standalone mpv and VLC first, as the task asks.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
