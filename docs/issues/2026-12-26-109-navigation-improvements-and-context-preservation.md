---
issue: 109
url: https://github.com/dipenparmar12/cs3/issues/109
created: 2026-12-26
github_state: open
status: completed
tags: [completed, enhancement, ux]
---

# #109 Navigation Improvements and Context Preservation

- **Issue:** [#109](https://github.com/dipenparmar12/cs3/issues/109)
- **GitHub state:** open
- **Created:** 2026-12-26
- **Priority:** P1
- **Tags:** `completed` `enhancement` `ux`

## Update 2026-12-27: checked against the code

Built 2026-12-27 and walked through in the app. The sidebar always opens a screen itself. Open pages, a "Show all" grid and an open torrent wait behind it, and a small notice offers **Resume** for 12 seconds. Forward (Alt+Right, the mouse's forward button) does the same for as long as no other page is opened. Scroll and filters are kept. One mechanism for every screen: `utils/tabNavigation.ts`.

Left: Settings still opens at its top on purpose. Selected rows on Extensions are not kept. Pages are kept for the session, not across a restart.

## Summary

Pressing Search in the sidebar showed the film opened there earlier, with nothing to say it was a page inside Search. Wanted: the sidebar opens the main screen, what was open is kept per screen, and a quiet way to resume it.

## Details

- Same behaviour on every screen, not one fix per screen.
- Queries, results, filters and scroll are kept.
- Back and Forward are predictable.
- The notice must not be in the way.

## Open questions / next steps

- Use it for a few days. The issue stays open for review.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
