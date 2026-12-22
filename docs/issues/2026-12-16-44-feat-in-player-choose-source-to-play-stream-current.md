---
issue: 44
url: https://github.com/dipenparmar12/cs3/issues/44
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, player]
---

# #44 feat - In Player choose source to play/stream current media

- **Issue:** [#44](https://github.com/dipenparmar12/cs3/issues/44)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `player`

## Update 2026-12-22: checked against the code

Built: the player can play a saved source, as well as add, replace and remove one (`VideoPlayer.tsx`, `onPlaySaved`).

Left: nothing known.

## Summary

Let a viewer play a saved source straight from the in-app player, not only update, delete or save it as a new entry.

## Details

- Add a play icon beside each saved source in the player.
- Playing it should keep the saved release and track choices.

## Current state in the repo

- Saved source list exists in the library (`library/SavedSourcesList.tsx`) with a playable state for usable links.
- Player source panel: `player/SourcePanel.tsx`.

## Open questions / next steps

- Decide what happens when the saved link has expired (fallback to 'Find again').

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
