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

## Update 2026-12-27 (5): times set by hand

Built: **Options → Skip times…** in the player. One row each for recap, intro, credits and preview, with the times the app has. Move the video to the place, then "Starts here" or "Ends here"; the bin says there is none in this video; the round arrow takes a change back. The Skip button and the marks on the timeline follow at once.

- What the viewer sets stands before the file's chapters, the databases and the sound (`src/utils/segmentMarks.ts`), and counts as trusted when skipping by itself is on.
- Kept per profile for that episode at that length, without its title (`electron/media/segmentMarkStore.ts`); part of a backup. In Incognito it lasts until the video closes.

Checked: tests; in the built app with a made-up episode: a recap marked and skipped, credits marked and taken back, both kept after closing and opening the episode again.

Decided: times set here are **not sent** to the databases. Each wants an account or key of its own for that, and a wrong time would reach everybody.

Left: sharing times, if the owner wants it and opens such an account. Not tried with real episodes.

## Update 2026-12-27 (4): by sound, and in the separate window

Built:

- **Finding intros by sound**, for downloaded episodes (`electron/media/downloadIntros.ts`, `soundMatch.ts`). The sound of two episodes of one season is compared; the stretch they share near the start is the intro, near the end the credits. It runs once the episode plays, on this computer only: nothing is sent, and nothing is kept after the app closes. It works in Incognito and with the online lookup off.
- **Skip in the separate window**, with the I key and the countdown to the next episode.

Fixed on the way: in the separate window a converted file was as long as what had arrived ("0:29 / 0:25"), and every jump was held back to that.

Checked: tests; two made-up episodes in different encodings: found to within half a second, 2 s for the first episode and 0.2 s for the next; both windows of the built app.

Decided against, for now: black frames and on-screen text (slow, and wrong too often), and ChaptersDB (chapter names, nothing to skip).

Left: marking or correcting times by hand, and sharing them. Not tried with real episodes.

## Update 2026-12-27 (3): the small player

Skip shows in the small player too, tried with a made-up file whose chapters name a recap and an intro.

Left: files without named chapters and without an entry in the databases show no button (finding an intro by sound is not built); marking and sharing times; the separate window outside the app has no Skip button. Looking times up online is **off** until it is turned on in Settings, Player.

## Update 2026-12-27: built from the file's chapters and three databases

Built:

- **Chapters** come from the file: mpv's list, or ffprobe's for the other engine (`MediaMetadata.chapters`). Marks on the timeline, and the chapter's name when pointing at it.
- **Skip recap, intro, credits and preview** (`src/utils/mediaSegments.ts`, `player/useSkipSegment.ts`): a button, or the I key. In a film "Opening" and "Ending" are scenes, so they count only in an episode. When nothing follows the credits, the button plays the next episode.
- **Online lookup** (`electron/media/segmentLookup.ts`), allowed by the owner on 2026-12-27: SkipDB, IntroDB and TheIntroDB, by IMDb number, season, episode and length. Two that agree are trusted; one alone gets a button only; two that disagree give nothing. Answers are cached. Off until the viewer turns it on, never in Incognito, and asked only once the video plays.
- **Settings → Player → Intros, recaps and credits**: show a button (default), skip them, or play them; and the lookup's own switch. Skipping by itself happens only when playback runs into the part, never after a seek or a resume, and a button goes back. When the credits run to the end, the next episode's countdown starts 10 seconds into them.

Measured on 20 titles: the three agree within seconds on popular series and anime; Indian series are mostly only in TheIntroDB, Indian films mostly in none. AniSkip was left out, because these already hold the anime tried, under the numbers the app has.

Checked: tests; a made episode with chapters (MP4 and MKV); and a stand-in for a known episode against the live databases, all in the built app. Not tried in the app: the countdown at the credits, which needs a series from a provider.

Left:

- Finding an intro by its sound in downloaded episodes (P1 in the issue), black frames and on-screen text.
- Marking or correcting times, and sharing them.
- ChaptersDB: named chapters for films that have none.
- The floating window has no Skip button.

## Summary

One system for chapters and segments: skip intro, recap, credits and preview, detect scenes after the credits, start the next episode. It compares free timestamp databases (IntroDB, TheIntroDB, SkipDB, AniSkip), chapters in the file, and detection by sound.

## Details

- Chapters in the file first, then databases, then detection.
- Timestamps of another cut must not be trusted blindly: act by confidence.
- Never skip by itself unless the viewer asked for it.
- No slower start of playback.

## Open questions / next steps

- Decided 2026-12-27: outside databases may be used. The switch stays off by default, because they see what is played.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
