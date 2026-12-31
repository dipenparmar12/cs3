---
issue: 29
url: https://github.com/dipenparmar12/cs3/issues/29
created: 2026-11-11
github_state: open
status: completed
tags: [completed, enhancement, prd]
---

# #29 PRD: Subtitle Module UX & Interactive Controls Redesign

- **Issue:** [#29](https://github.com/dipenparmar12/cs3/issues/29)
- **GitHub state:** open
- **Created:** 2026-11-11
- **Tags:** `completed` `enhancement` `prd`

## Update 2026-12-27: position and preview checked

Tried in the built app: a line can be picked up and put anywhere, Escape puts it back, the place is saved, and the panel has Tracks, Sync, Position and Appearance with a live preview.

Left: nothing known for the built-in player. Dragging over mpv's own picture was not tried. Open for the owner's review.

## Update 2026-12-22: checked against the code

Theme: subtitles by hand. In the code: a timing slider (`player/SubtitleSyncSlider.tsx`), the panel and the overlay. Changed today: a subtitle site is asked once per play.

Left: drag to position and the live preview were not checked against this document.

## Summary

Make subtitles a visual, direct-manipulation feature: timing sync slider, drag-to-position, live appearance preview and clear persistence scopes.

## Details

- Replace millisecond entry with a bidirectional slider (Earlier/Later), fine/coarse steps and optional bookmark-based calibration.
- Long-press (2 s) then drag to move subtitles, backed by a normalised coordinate adapter for `<video>` and mpv.
- Presets (Default White, etc.) plus granular controls and a WYSIWYG preview.
- Define which settings are per title, per profile or global.
- Cross-engine capability matrix (HTML5 vs mpv).

## Current state in the repo

- Foundation exists: `subtitles/convert.ts`, `subtitleLibrary.ts`, `subtitleStyle.ts` (one record for `::cue` and mpv), keyboard timing offset.
- `SubtitlePanel.tsx` is the current panel referenced by the audit (#33).

## Open questions / next steps

- Phase order is in the issue's roadmap section (section 9).

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
