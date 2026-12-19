---
issue: 45
url: https://github.com/dipenparmar12/cs3/issues/45
created: 2026-12-16
github_state: open
status: to-do
tags: [to-do, enhancement, player]
---

# #45 In AppPlayer show internet speed and downlaoded content info

- **Issue:** [#45](https://github.com/dipenparmar12/cs3/issues/45)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `to-do` `enhancement` `player`

## Summary

When the player shows buffering or loading, also show a subtle line with current network speed and how much is buffered.

## Details

- Keep it low-key text, not a highlighted panel.
- Show download speed and buffered size (for example '4.2 MB/s · 180 MB buffered').
- Show it only while buffering or loading.

## Current state in the repo

- Buffering state is in `VideoPlayer.tsx` (`isBuffering`).

## Open questions / next steps

- Source of speed: element buffered ranges, torrent engine stats, or the media proxy byte count.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
