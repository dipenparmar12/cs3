---
issue: 46
url: https://github.com/dipenparmar12/cs3/issues/46
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, prd]
---

# #46 PRD: Unified Bulk Downloader and Intelligent Episode Download Management

- **Issue:** [#46](https://github.com/dipenparmar12/cs3/issues/46)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `prd`

## Update 2026-12-27: a batch of 1,000

Tried with 1,000 made-up episodes in the built app. It was bad, and is fixed:

| | Before | Now |
|---|---|---|
| Queueing all 1,000 | 60 s | 7 s |
| Opening Downloads | 7.8 s | 0.4 s |
| Longest freeze while files arrive | 5.4 s | none over 50 ms |

The whole list was sent to the window on every change, and every row was drawn each time. Now it is sent at most four times a second (`downloadService.ts` `announce`), and rows are drawn as they come near the view (`downloads/drawnRows.ts`). Tests cover both.

Left: nothing known. Real providers were not asked for 1,000 episodes. Open for the owner's review.

## Update 2026-12-22: checked against the code

In the code: season and batch downloads with their own tray (`cs3/batchDownloader.ts`, `SeasonDownloadDialog.tsx`).

Left: a batch of 1,000 was not tried.

## Summary

Unified bulk downloader for series, seasons and selected episodes (up to 1,000+ items), with download modes and reuse of the existing download queue.

## Details

- One download path for movies, episodes, selections, seasons and full series.
- Download modes (for example Quick Download) with clear choices of quality and source.
- Scales to 1,000+ episodes without freezing the app.
- Reuse `downloadService` and the existing variant identity.

## Current state in the repo

- Single-item downloads and the batch orchestrator `cs3/batchDownloader.ts` exist.

## Open questions / next steps

- Confirm the download mode list and the quality policy from the issue table.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
