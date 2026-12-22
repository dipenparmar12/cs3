---
issue: 46
url: https://github.com/dipenparmar12/cs3/issues/46
created: 2026-12-16
github_state: open
status: to-do
tags: [to-do, enhancement, prd]
---

# #46 PRD: Unified Bulk Downloader and Intelligent Episode Download Management

- **Issue:** [#46](https://github.com/dipenparmar12/cs3/issues/46)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `to-do` `enhancement` `prd`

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
