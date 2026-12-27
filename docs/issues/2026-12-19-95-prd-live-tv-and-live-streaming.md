---
issue: 95
url: https://github.com/dipenparmar12/cs3/issues/95
created: 2026-12-19
github_state: open
status: WIP
tags: [WIP, enhancement, prd, player]
---

# #95 PRD: Live TV, Live Streaming and Dedicated TV Catalogue Architecture

- **Issue:** [#95](https://github.com/dipenparmar12/cs3/issues/95)
- **GitHub state:** open
- **Created:** 2026-12-19
- **Priority:** P2
- **Tags:** `WIP` `enhancement` `prd` `player`

## Update 2026-12-27 (2): the Live screen

Every country is listed with the viewer's region first, there is a List view with groups, and Backspace returns to the last channel (built for #103). Channels show what is on now and next where a guide names it.

Left: a full programme guide (a grid over the day), and a long session with many extensions' channels.

## Update 2026-12-27: checked against the code

Built: All six steps of the [plan](../roadmap/2026-12-22-live-tv-and-radio-plan.md) are built (beta, on by default): live is a known kind of stream, a Live TV and radio screen with filters, favourites and recent, next and previous channel, own playlists, reconnecting, no resume point or length for a broadcast.

Left: What the plan lists as open. Not tried for long with many extensions' channels.

## Summary

A dedicated structure for live television and streams instead of treating them as films: own classification, catalogue, player behaviour, channel switching, recovery, programme guide and library rules.

## Details

- Live is recognised from the provider and from the stream.
- The player shows a live edge, and rewinding only where the stream allows it.
- Channels switch without leaving the player.
- Broken streams reconnect.
- Channels are not stored as watched films.

## Open questions / next steps

- A programme guide, then the open points in the plan's section 6.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
