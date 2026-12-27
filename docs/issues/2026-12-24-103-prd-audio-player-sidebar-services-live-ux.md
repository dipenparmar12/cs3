---
issue: 103
url: https://github.com/dipenparmar12/cs3/issues/103
created: 2026-12-24
github_state: open
status: WIP
tags: [WIP, enhancement, prd, ux]
---

# #103 PRD: Audio Player, Customizable Navigation, Streaming Services and Live TV/Radio UX Enhancements

- **Issue:** [#103](https://github.com/dipenparmar12/cs3/issues/103)
- **GitHub state:** open
- **Created:** 2026-12-24
- **Priority:** P2
- **Tags:** `WIP` `enhancement` `prd` `ux`

## Update 2026-12-27: checked against the code

Built 2026-12-25: the audio bar (`player/AudioBar.tsx`, `audioPresentation.ts`) plays radio and sound-only streams while browsing. Streaming services can be pinned and reordered in the sidebar.

Left: Reordering or hiding the sidebar's own rows, the services window, list and set-top-box views for channels, region first instead of as a filter. Tasks and questions are in the [plan](../roadmap/2026-12-24-audio-player-sidebar-services-live-ux.md).

## Summary

Four areas: a compact player for sound-only streams, a sidebar the viewer can arrange, streaming services that are found and managed more easily, and Live TV and radio laid out like a television, with the viewer's region first.

## Details

- Sound never opens the full video player.
- Sidebar rows can be moved, hidden and reset.
- Services: search, pinned and recent in the sidebar, the rest in one window.
- Channels grouped, with logos, quick filters and the region first.

## Open questions / next steps

- Sidebar order (N1), then the services window (S1 to S3).

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
