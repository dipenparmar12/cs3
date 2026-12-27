---
issue: 30
url: https://github.com/dipenparmar12/cs3/issues/30
created: 2026-11-23
github_state: open
status: completed
tags: [completed, enhancement, prd]
---

# #30 PRD: Trailer Experience, Source Discovery, Automatic Source Switching, and Saved Source Management

- **Issue:** [#30](https://github.com/dipenparmar12/cs3/issues/30)
- **GitHub state:** open
- **Created:** 2026-11-23
- **Tags:** `completed` `enhancement` `prd`

## Update 2026-12-27: trailers that are not on YouTube

Two trailers from Dailymotion opened through the app's own code, in 4 seconds each, and were ready to play. Vimeo shows its videos only to people who are signed in there; the app now says that, instead of the tool's own advice about its command line, and offers the browser. None of the sources the app takes trailers from names Vimeo.

## Update 2026-12-22: checked against the code

Theme: trailers. They play to the end, in the original language, and start sooner (first picture 2.1 to 2.5 s when looked up ahead). Switching source and several saved sources were built earlier.

Left: trailers that are not on YouTube were not tried.

## Summary

Improve trailers (UI, discovery from open sources), automatic source switching, source health flags, source grouping and saved-source versioning.

## Details

- Trailer layout, thumbnails, loading/empty/error states; clearly separate trailers from clips, teasers and featurettes.
- Research open trailer sources (YouTube, PeerTube, Dailymotion, Internet Archive).
- Automatic source switching and recovery with a documented selection strategy.
- Flag failing sources and group sources by release.
- Saved-source versioning: update vs save-as-another.

## Current state in the repo

- Trailer popup and `videos:resolve` exist (`TrailerPopup.tsx`, `metadata/videoTitles.ts`).
- Automatic failover exists in `playbackSession.ts` (`playbackFailover.test.mts`).
- Saved-source list exists (`library/SavedSourcesList.tsx`).

## Open questions / next steps

- Trailer source research (section 2) is not started in code.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
