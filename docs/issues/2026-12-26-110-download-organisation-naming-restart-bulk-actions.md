---
issue: 110
url: https://github.com/dipenparmar12/cs3/issues/110
created: 2026-12-26
github_state: open
status: completed
tags: [completed, enhancement, ux]
---

# #110 Download Organisation and Intelligent File Naming And Restart, Redownload, Bulk Actions, and UI/UX Improvements

- **Issue:** [#110](https://github.com/dipenparmar12/cs3/issues/110)
- **GitHub state:** open
- **Created:** 2026-12-26
- **Priority:** P1
- **Tags:** `completed` `enhancement` `ux`

## Update 2026-12-27 (2): older downloads can be tidied

Built: **Tidy folders** in the menu of Downloads. It lists what would move, from where to where, and moves nothing until confirmed; **Undo** puts everything back. Subtitles and the information file move with their video. Offered, never done by itself.

Decided:

- A torrent's files keep their own names: the torrent looks for them under those names, to resume and to share.
- Files outside the download folder stay where they are.

Checked: tests, and 15 made-up downloads moved and put back in the built app.

Not checked: a real provider's link that has expired; that path is the same as Retry.

## Update 2026-12-27: built, except for torrents and old folders

Built:

- **Folders and names** (`src/utils/downloadNaming.ts`): `Interstellar (2014)/Interstellar (2014) - 1080p BluRay - Provider.mkv` and `Breaking Bad/Breaking Bad - S01E02 - <episode title> - 720p - Provider.mp4`. Only known facts are named. Two series of one name get a folder each, by year.
- **Nothing is overwritten** (`DownloadService.claimTargetPath`): a name used in the list or on disk gets a number.
- **Start over** (unfinished) and **Download again** (finished): **Replace** keeps the old file until the new one is complete and checked; **Keep both** adds a second. For one download, a season, or a selection.
- **Selecting several**: Ctrl+Click, Shift+Click, Ctrl+A, Escape; then Pause, Resume, Retry failed, Download again or Start over, Remove.
- **Small popovers at the button** instead of the large delete dialog (`components/downloads/ActionChoice.tsx`).

Fixed on the way: "Remove and delete the file" never deleted the file, because `App.tsx` dropped the choice; and `download:request` accepted a file path from the page.

Checked: tests against a local server (`electron/downloadFiles.test.mts`), the same steps with the real aria2, and a walk through the built app.

Left:

- A torrent goes into the title's folder but keeps its own file names, and has no Keep both.
- Downloads made before this keep their folders. Moving them into the new layout would have to be asked for.
- Not tried with a real provider's link that has expired; that path is the same as Retry.

## Summary

Two parts. Folders and names: one folder per series or film, with season, episode, quality and provider in the file name. Managing: resume, restart and download again, small popovers instead of large dialogs, and actions on several downloads at once.

## Details

- Names are readable, valid on Windows and never collide.
- Metadata beside the file is kept.
- A finished file is never overwritten without asking.
- Several downloads can be paused, resumed, retried or removed together.

## Open questions / next steps

- For the owner: should there be a "Tidy my old downloads" action that moves them into the new folders?

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
