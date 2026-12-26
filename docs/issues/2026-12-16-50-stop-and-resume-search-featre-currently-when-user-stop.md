---
issue: 50
url: https://github.com/dipenparmar12/cs3/issues/50
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, search]
---

# #50 Stop and Resume Search featre currently when user stop there is no way to resume where it was stoped searching for results in search input

- **Issue:** [#50](https://github.com/dipenparmar12/cs3/issues/50)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `search`

## Update 2026-12-22: checked against the code

Built: Resume after a stop, in the search and in the player's source list.

Left: nothing known.

## Summary

After Stop, a search should be resumable from where it stopped, not restarted.

## Details

- Title holds the full request (the GitHub body is empty).
- Stop currently discards the rest of the fan-out; the user has no way to continue.

## Current state in the repo

- Stop button is in `desktop/src/views/SearchView.tsx`; `search:cancel` abandons remaining providers (`searchSession.ts`).

## Open questions / next steps

- Keep partial results and the list of providers not yet asked, so Resume asks only those.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
