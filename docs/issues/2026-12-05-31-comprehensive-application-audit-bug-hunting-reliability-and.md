---
issue: 31
url: https://github.com/dipenparmar12/cs3/issues/31
created: 2026-12-05
github_state: open
status: WIP
tags: [WIP, enhancement, audit, prd]
---

# #31 Comprehensive Application Audit, Bug Hunting, Reliability and User Experience Improvements

- **Issue:** [#31](https://github.com/dipenparmar12/cs3/issues/31)
- **GitHub state:** open
- **Created:** 2026-12-05
- **Tags:** `WIP` `enhancement` `audit` `prd`

## Update 2026-12-22: checked against the code

Theme: reliability. mpv plays inside the app window (`player/NativeEngineStage.tsx`), and installs from its own release, recommended by default. Today: a notice from a site is never shown in place of the film, and a torrent closed at the wrong moment cannot close the app.

Left: an umbrella; the open parts are rows of ROADMAP §2.

## Summary

Umbrella application audit: bugs, reliability and UX. The first priority is playing mpv inside the app instead of a separate window.

## Details

- Priority 1: unify MPV playback with the in-app player (embedding, libmpv or native window), reusing controls, sources, subtitles and audio tracks.
- Then: source discovery and search reliability, duplicate providers/sources, torrent performance, network recovery, download file consistency, repository and extension lifecycle.
- Also: state and persistence, performance, terminology, UI consistency.
- Method: evidence-based audit, prioritise, implement, regression-test.

## Current state in the repo

- Fixes listed in `docs/audits/application-reliability-2026-12-06.md` are treated as regression-only by #33.
- mpv runs as its own window through `mpvEngine.ts`; an overlay/child-HWND fix is recorded as done.

## Open questions / next steps

- Whether mpv embedding is still a goal or is replaced by the in-app Chromium path.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
