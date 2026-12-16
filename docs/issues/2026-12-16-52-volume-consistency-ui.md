---
issue: 52
url: https://github.com/dipenparmar12/cs3/issues/52
created: 2026-12-16
github_state: open
status: to-do
tags: [to-do, bug]
---

# #52 Volume consistency UI bug

- **Issue:** [#52](https://github.com/dipenparmar12/cs3/issues/52)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `to-do` `bug`

## Summary

Volume resets to zero and stays muted when a stream starts. Add a setting to start at the last used volume or at zero.

## Details

- Volume state is inconsistent: it becomes zero/empty/muted.
- Requested: a setting for start volume (last used, or zero).

## Current state in the repo

- Volume is handled in `VideoPlayer.tsx` and the native engine stages; the persisted value was not traced in this pass.

## Open questions / next steps

- Reproduce on element and mpv engines separately.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
