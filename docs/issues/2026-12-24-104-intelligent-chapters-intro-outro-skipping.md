---
issue: 104
url: https://github.com/dipenparmar12/cs3/issues/104
created: 2026-12-24
github_state: open
status: WIP
tags: [WIP, enhancement, prd, player]
---

# #104 CS3 Desktop: Intelligent Chapters, Intro and Outro Skipping

- **Issue:** [#104](https://github.com/dipenparmar12/cs3/issues/104)
- **GitHub state:** open
- **Created:** 2026-12-24
- **Priority:** P2
- **Tags:** `WIP` `enhancement` `prd` `player`

## Update 2026-12-27: step 1 built (the file's own chapters)

Built:

- **Chapters** come from the file: mpv's list, or ffprobe's for the other engine (`MediaMetadata.chapters`). Marks on the timeline, and the chapter's name when pointing at it.
- **Skip recap, intro, credits and preview** (`src/utils/mediaSegments.ts`, `player/useSkipSegment.ts`): a button, or the I key, when a chapter has such a name and a likely length. In a film "Opening" and "Ending" are scenes, so they count only in an episode. When nothing follows the credits, the button plays the next episode.
- **Settings → Player → Intros, recaps and credits**: show a button (default), skip them, or play them. Skipping by itself happens only when playback runs into the part, never after a seek or a resume, and a button goes back.

Checked: tests, and a made episode (MP4 and MKV) in the built app. The last rule for skipping by itself was run in the app with the MP4 only.

Left:

- Timestamp databases (IntroDB, AniSkip and others). They would be told what is being watched, so this needs the owner's decision.
- Finding an intro by its sound, and scenes after the credits that the file does not name.
- Not in the floating window. Not tried with a real release.

## Summary

One system for chapters and segments: skip intro, recap, credits and preview, detect scenes after the credits, start the next episode. It compares free timestamp databases (IntroDB, TheIntroDB, SkipDB, AniSkip), chapters in the file, and detection by sound.

## Details

- Chapters in the file first, then databases, then detection.
- Timestamps of another cut must not be trusted blindly: act by confidence.
- Never skip by itself unless the viewer asked for it.
- No slower start of playback.

## Open questions / next steps

- For the owner: may the app ask an outside database for intro times, off until the viewer turns it on?

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
