---
issue: 37
url: https://github.com/dipenparmar12/cs3/issues/37
created: 2026-12-12
github_state: open
status: WIP
tags: [WIP, enhancement, platform]
---

# #37 Cross-Platform Binary Downloads & Apple Silicon Packaging — Committed (99060b7)

- **Issue:** [#37](https://github.com/dipenparmar12/cs3/issues/37)
- **GitHub state:** open
- **Created:** 2026-12-12
- **Tags:** `WIP` `enhancement` `platform`

## Update 2026-12-22: checked against the code

In the code: `electron/dependencyManager.ts` with its page in Settings. Changed today: a newly installed mpv gets 30 s for its final check, and mpv comes from its own release.

Left: Apple Silicon and Linux were not run.

## Summary

Cross-platform binary downloads and Apple Silicon FFmpeg bundling are committed (99060b7). A background dependency manager with reminders is described as implemented; the remainder needs checking.

## Details

- Committed: static ffmpeg/ffprobe for macOS arm64/x64 and Linux x64/arm64; pinned aria2c builds; mpv.app download; archive extraction; quarantine strip and ad-hoc signing; longer yt-dlp cold-start timeouts.
- Implemented per the issue: dependency states, pure reminder rules (7/14/30 days or 45 min with 2+ sessions), cancellable downloads, a background `dependencyManager.ts` (concurrency 2, pause, resume, cancel, retry).

## Current state in the repo

- Commit `99060b7` is referenced in the title; `dependencyManager.ts` and `dependencyReminders.ts` are named in the body.

## Open questions / next steps

- Confirm the reminder UI is wired into Settings and that commit `99060b7` is on the working branch.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
