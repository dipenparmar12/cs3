---
issue: 42
url: https://github.com/dipenparmar12/cs3/issues/42
created: 2026-12-15
github_state: open
status: to-do
tags: [to-do, enhancement, ux, prd]
---

# #42 CS3 Desktop: Extensions Manager Redesign

- **Issue:** [#42](https://github.com/dipenparmar12/cs3/issues/42)
- **GitHub state:** open
- **Created:** 2026-12-15
- **Tags:** `to-do` `enhancement` `ux` `prd`

## Summary

Detailed spec for one extensions workspace: task views (All, Installed, Available, Updates, Built-in Sources), saved filter shortcuts and a right-hand inspector.

## Details

- Views: All (default, remembers last), Installed, Available (replaces Browse), Updates, Built-in Sources.
- Saved shortcuts, not tabs: New, Excluded, Disabled, Failed, Ignored.
- Inspector drawer for an extension, with metadata folded under About.
- Global inventory search across repositories and extensions (not the media search).
- Keep the adult-content gate, region onboarding, update/rollback and the provider enable cascade.

## Current state in the repo

- Spec status in the issue: proposed, no implementation or runtime check yet.
- Current screen: `desktop/src/components/extensions/`.

## Open questions / next steps

- Merge with #41 and confirm the default view.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
