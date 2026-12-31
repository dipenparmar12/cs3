---
issue: 47
url: https://github.com/dipenparmar12/cs3/issues/47
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, search]
---

# #47 Automatic Provider Discovery Through Infinite Scrolling

- **Issue:** [#47](https://github.com/dipenparmar12/cs3/issues/47)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `search`

## Update 2026-12-22: checked against the code

Built: the end of the results asks more providers as you scroll, and how many are asked first is a setting (30 by default, [provider search plan](../roadmap/2026-12-22-provider-search-plan.md)).

Left: nothing known.

## Summary

Search more providers automatically while the user scrolls to the end of results, and let the user set how many providers are searched first (default 90, or all).

## Details

- Load more providers as the user nears the end of the list; show a subtle loading state.
- No duplicate provider requests or duplicate results; keep filters and scopes.
- Initial provider limit: default 90, custom number, or all enabled; saved across sessions.
- The initial limit is separate from the concurrency limit.

## Current state in the repo

- The manual "Search more providers" control exists in `desktop/src/views/SearchView.tsx`.
- Ranking and walk logic exist (`cs3/discoveryWalk.ts`, `cs3/providerSearchQueue.ts`).

## Open questions / next steps

- Confirm whether the 90 default counts providers or extensions.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
