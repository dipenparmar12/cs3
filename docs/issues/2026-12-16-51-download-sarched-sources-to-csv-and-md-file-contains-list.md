---
issue: 51
url: https://github.com/dipenparmar12/cs3/issues/51
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, export]
---

# #51 download sarched sources to csv and md file contains list of found sources with all meta details columns in Player and where we list list of sources

- **Issue:** [#51](https://github.com/dipenparmar12/cs3/issues/51)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `export`

## Update 2026-12-22: checked against the code

Built: CSV, text and Markdown, also from the player's source list (`utils/sourceExport.ts`).

Left: nothing known.

## Summary

Export the searched sources to CSV and Markdown, with all metadata columns, from the player source list.

## Details

- Title holds the full request (the GitHub body is empty).
- Columns: provider, extension, repository, release name, resolution, language, size, seeds, link state.
- Available from the in-player source list as well as search.

## Current state in the repo

- CSV and text export exist: `desktop/src/components/SourceExportButton.tsx`, `desktop/src/utils/sourceExport.ts` (RFC 4180 quoting).
- Markdown output and the in-player location are not found.

## Open questions / next steps

- Confirm the column list and whether MD is one table per search.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
