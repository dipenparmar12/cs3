---
issue: 39
url: https://github.com/dipenparmar12/cs3/issues/39
created: 2026-12-14
github_state: open
status: WIP
tags: [WIP, enhancement, performance]
---

# #39 Task: Optimize Player Seeking, Timeline Navigation and Playback Responsiveness

- **Issue:** [#39](https://github.com/dipenparmar12/cs3/issues/39)
- **GitHub state:** open
- **Created:** 2026-12-14
- **Tags:** `WIP` `enhancement` `performance`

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
