---
issue: 41
url: https://github.com/dipenparmar12/cs3/issues/41
created: 2026-12-15
github_state: open
status: completed
tags: [completed, enhancement, ux]
---

# #41 Extension Management Screen: Complete UI/UX Redesign

- **Issue:** [#41](https://github.com/dipenparmar12/cs3/issues/41)
- **GitHub state:** open
- **Created:** 2026-12-15
- **Tags:** `completed` `enhancement` `ux`

## Update 2026-12-27: checked against the code and in the app

Built 2026-12-23 and 2026-12-25: one **Extensions** tab over every repository and extension, with filters for installed, not installed, updates and problems; **Excluded** and **Built-in** are tabs beside it. Installing opens a review first. Seen in the app today with 68 repositories in a new profile.

Left: nothing known. Open for the owner's review.

## Update 2026-12-22: checked against the code

Theme: one Extensions tab. Bulk install with a review, repository pages, cards and table are in the code. The next screen is agreed in the [viewer experience plan](../roadmap/2026-12-22-viewer-experience-plan.md).

Left: joining Installed and Browse into one tab.

## Summary

Redesign the extension management screen: fewer tabs, actions in context, better drawers and bulk operations, with minimum clicks.

## Details

- Current tabs (Browse, Catalog, Installed, Updates, Built-in Sources) make simple tasks take many steps.
- Show repository, state and actions where the user is looking.
- Keep existing filters and selection; hide technical detail until asked.
- Consistent interaction across repositories, extensions, providers and sources.

## Current state in the repo

- Overlaps closely with #42 (same screen, same goal). Merge planning before building.

## Open questions / next steps

- Decide whether #41 and #42 become one spec.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
