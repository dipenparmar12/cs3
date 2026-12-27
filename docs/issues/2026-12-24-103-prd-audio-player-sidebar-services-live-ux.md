---
issue: 103
url: https://github.com/dipenparmar12/cs3/issues/103
created: 2026-12-24
github_state: open
status: completed
tags: [completed, enhancement, prd, ux]
---

# #103 PRD: Audio Player, Customizable Navigation, Streaming Services and Live TV/Radio UX Enhancements

- **Issue:** [#103](https://github.com/dipenparmar12/cs3/issues/103)
- **GitHub state:** open
- **Created:** 2026-12-24
- **Priority:** P2
- **Tags:** `completed` `enhancement` `prd` `ux`

## Update 2026-12-27 (3): start-up time and memory

The version from just before this work and the current one, built the same way and started in turn, four times each, on a used profile without the extension runtime:

| | Screen shown after (median) | Memory after 6 s (median) |
|---|---|---|
| Before | 634 ms | 414 MB |
| Now | 607 ms | 385 MB |

No difference beyond chance. Not tried: a channel of a real extension.

## Update 2026-12-27 (2): all four areas built

**Built**
- Sidebar: rows can be dragged, moved by keyboard, hidden and reset.
- Services: Pinned, the last few opened, and one **All services** window to search, group, pin and hide, also many at once.
- Live TV and radio: every country is listed with the viewer's region first; sort by region, name or country; a **List** view with groups on the left; removable chips; "All … found" in a filter menu; the playing channel is marked; **Backspace** goes back to the last channel or station.

**Checked** in the built app with a throwaway profile: the real open channel list (11,269 channels), a made-up playlist for playing, 300 made-up services, a window 900 px wide. Tests cover each step of the order.

The Live screen was also looked at in the light theme and in Incognito.

**Left:** the rest of the plan's regression pass (Q1), above all start-up time and memory compared with before. No channel of a real extension was played.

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

- The regression pass (plan, Q1), and a look by the owner at the new Live screen.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
