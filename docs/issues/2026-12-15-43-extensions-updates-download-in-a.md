---
issue: 43
url: https://github.com/dipenparmar12/cs3/issues/43
created: 2026-12-15
github_state: open
status: WIP
tags: [WIP, enhancement]
---

# #43 Extensions updates/download in a background

- **Issue:** [#43](https://github.com/dipenparmar12/cs3/issues/43)
- **GitHub state:** open
- **Created:** 2026-12-15
- **Tags:** `WIP` `enhancement`

## Summary

Download and install extension updates in the background as soon as they are found, with a user setting for how many run in parallel (default 5).

## Details

- Today downloads and installs run together, so 'Update all' waits too long.
- Start downloading when an update is found; install separately.
- Make the parallel count configurable (the issue text reads "1020", likely 10–20 or 1–20; confirm).
- Default: 5 parallel updates.

## Current state in the repo

- Background job queue exists: `cs3/extensionJobs.ts`, with a 3-at-once cap and `extension:jobsUpdate` push (per `AGENTS.md`).
- Scheduled daily update check exists (`cs3/extensionUpdater.ts`).

## Open questions / next steps

- Make concurrency a setting and split download from install in the queue.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
