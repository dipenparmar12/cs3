---
issue: 34
url: https://github.com/dipenparmar12/cs3/issues/34
created: 2026-12-06
github_state: closed
status: completed
tags: [completed, bug, enhancement]
---

# #34 Source discovery consistency, player source panel UX, multi-source saves, and opt-in provider ranking

- **Issue:** [#34](https://github.com/dipenparmar12/cs3/issues/34)
- **GitHub state:** closed · labels: bug, enhancement
- **Created:** 2026-12-06
- **Tags:** `completed` `bug` `enhancement`

## Summary

Closed. Fixed source-discovery cache inconsistencies, compacted the player source panel, added saved multi-source entries with Library sorting, and turned provider score ranking off by default.

## Details

- Merged `origin` and `#all` cache buckets in `ContentService.discover()`; merged fresh entries in `SourceCache.write()`.
- Compact 2-line source rows, one expand/collapse toggle, inline Refresh / All sources / Stop.
- Save as another source vs update saved source; per-source removal; Library sorting by updated, created, title or opens.
- `applyToRanking` default changed to off; `cs3_discovery_mode` default not ranked.

## Current state in the repo

- Closed on GitHub 2026-12-06. One comment exists on the issue (not reproduced here).

> 1 GitHub comment(s) not reproduced here; see the issue.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
