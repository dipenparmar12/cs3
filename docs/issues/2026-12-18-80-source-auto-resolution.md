---
issue: 80
url: https://github.com/dipenparmar12/cs3/issues/80
created: 2026-12-18
github_state: open
status: completed
tags: [completed, enhancement, search, provider]
---

# #80 Saource auto resolution

- **Issue:** [#80](https://github.com/dipenparmar12/cs3/issues/80)
- **GitHub state:** open
- **Created:** 2026-12-18
- **Priority:** done
- **Tags:** `completed` `enhancement` `search` `provider`

## Update 2026-12-27: checked against the code

Built 2026-12-18 (PR #81, `93236029`): the opened provider is asked first, others follow only when it has nothing usable; provider order is as configured unless ranking is chosen. Extended 2026-12-27: when the opened provider's links turn out to be another title, the app moves on after the first and searches further after the second ([audit](../audits/2026-12-27-discovery-to-playback-audit.md)).

Left: Nothing.

## Summary

Opening a result from provider XYZ must try XYZ first, also from a bookmark or a revisit, and go to the others only when XYZ has nothing usable. Global search follows the configured order by default; ranking is optional.

## Details

- The opened provider always gets the first attempt.
- Fallback starts by itself when it fails.
- Switched-off providers, exclusions and scopes are respected.
- Caching, progressive results and concurrency stay.

## Open questions / next steps

- Nothing to build. The issue stays open for review.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
