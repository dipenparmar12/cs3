---
issue: 104
url: https://github.com/dipenparmar12/cs3/issues/104
created: 2026-12-24
github_state: open
status: to-do
tags: [to-do, enhancement, prd, player]
---

# #104 CS3 Desktop: Intelligent Chapters, Intro and Outro Skipping

- **Issue:** [#104](https://github.com/dipenparmar12/cs3/issues/104)
- **GitHub state:** open
- **Created:** 2026-12-24
- **Priority:** P2
- **Tags:** `to-do` `enhancement` `prd` `player`

## Update 2026-12-27: checked against the code

Built: Only a start: mpv's chapter list is read and is in the player's snapshot (`mpvEngine.ts`, `chapters`). No screen uses it.

Left: Everything a viewer sees: chapter marks, Skip buttons, settings. Looking up timestamps by title sends what is being watched to an outside service, so it needs the owner's decision and must be off until chosen.

## Summary

One system for chapters and segments: skip intro, recap, credits and preview, detect scenes after the credits, start the next episode. It compares free timestamp databases (IntroDB, TheIntroDB, SkipDB, AniSkip), chapters in the file, and detection by sound.

## Details

- Chapters in the file first, then databases, then detection.
- Timestamps of another cut must not be trusted blindly: act by confidence.
- Never skip by itself unless the viewer asked for it.
- No slower start of playback.

## Open questions / next steps

- Step 1 alone: show the chapters a file already has and offer Skip when one is named intro, recap or credits. No outside service needed.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
