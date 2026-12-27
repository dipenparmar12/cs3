---
issue: 110
url: https://github.com/dipenparmar12/cs3/issues/110
created: 2026-12-26
github_state: open
status: to-do
tags: [to-do, enhancement, ux]
---

# #110 Download Organisation and Intelligent File Naming And Restart, Redownload, Bulk Actions, and UI/UX Improvements

- **Issue:** [#110](https://github.com/dipenparmar12/cs3/issues/110)
- **GitHub state:** open
- **Created:** 2026-12-26
- **Priority:** P1
- **Tags:** `to-do` `enhancement` `ux`

## Update 2026-12-27: checked against the code

Built: Files go to `Shows/<title>/<variant>/<title>_S01E02.ext` or `Movies/<title>/<variant>/<title>.ext` (`mediaDownloadResolver.ts`); the variant folder exists so that two copies never write to one file.

Left: All of it. Existing downloads must keep working, so old files are not moved without asking. The variant has to go into the file name before the folder is dropped, or two copies would write into one file.

## Summary

Two parts. Folders and names: one folder per series or film, with season, episode, quality and provider in the file name. Managing: resume, restart and download again, small popovers instead of large dialogs, and actions on several downloads at once.

## Details

- Names are readable, valid on Windows and never collide.
- Metadata beside the file is kept.
- A finished file is never overwritten without asking.
- Several downloads can be paused, resumed, retried or removed together.

## Open questions / next steps

- A short plan first: names and folders, then Restart and Download again, then selecting several.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
