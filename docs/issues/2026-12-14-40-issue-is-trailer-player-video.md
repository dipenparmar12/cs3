---
issue: 40
url: https://github.com/dipenparmar12/cs3/issues/40
created: 2026-12-14
github_state: open
status: completed
tags: [completed, bug, needs-info]
---

# #40 Issue is trailer player video/audio

- **Issue:** [#40](https://github.com/dipenparmar12/cs3/issues/40)
- **GitHub state:** open
- **Created:** 2026-12-14
- **Tags:** `completed` `bug` `needs-info`

## Summary

Trailer player has video or audio problems. The GitHub body is empty.

## Details

- Title only: "Issue is trailer player video/audio".

## Current state in the repo

- Trailer playback is in `TrailerPopup.tsx`; the element/engine path is in `VideoPlayer.tsx`.

## Update 2026-12-22: trailers that stopped partway

- Cause, measured: YouTube answered 206 for the first part of a trailer's separate files (1 MB of audio, about 9 MB of video) and 403 for the rest. One trailer in three stopped partway; retrying could not help.
- Now: `pickPromoStream` takes the HLS ladder, played by hls.js without ffmpeg. The parts sampled across seven trailers were all served to the last one; the trailer that had stopped played to its end.
- Also fixed: a dubbed trailer opened in German (first track at the highest bitrate); the original language is chosen now.
- Start: the page is read ahead (`videos:prefetch`), first picture 2.1–2.5 s after the press when that has finished, 4.3–5.9 s when pressed within about 3 s of opening the page (6.9 s before).
- A failure is now written to the log with the second it stopped at. The issue stays open until the reporter confirms.

## Open questions / next steps

- Ask for the trailer, platform, what fails (no video, no audio, desync) and a screenshot or log.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
