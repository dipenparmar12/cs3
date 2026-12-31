---
issue: 57
url: https://github.com/dipenparmar12/cs3/issues/57
created: 2026-12-16
github_state: open
status: completed
tags: [completed, bug, ux]
---

# #57 progress dialog used for extension installation needs UI update

- **Issue:** [#57](https://github.com/dipenparmar12/cs3/issues/57)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Priority:** P3
- **Tags:** `completed` `bug` `ux`

## Update 2026-12-27 (3): decided

A job that is already running is not cancelled. A file takes a second or two, and stopping it half way could leave a broken extension; waiting ones can be cancelled. Nothing else is open here.

## Update 2026-12-27 (2): counts, overall progress, reopening

**Built**
- Downloading, installing, waiting, done and failed are counted apart, with one bar for the whole list.
- A closed window can be brought back: **...**, **Show progress**. Before, it stayed away until new work began.

**Checked** in the app during a real repository install: minimise, bring back, close (the work went on) and reopen. The separate counts are covered by tests, not seen with several installs at once.

**Left:** a job that is already running cannot be cancelled, only one that waits. That is on purpose for now: a file takes a second or two, and stopping it half way could leave a broken extension.

## Update 2026-12-27: checked against the code

Built since it was filed: `JobsTray.tsx` in the shared `ui/FloatingTray.tsx` collapses, minimises to a pill with a count, closes without cancelling, lists each job with its state, and cancels or retries one or all. The update and Install everything runs have their own button and window. Tables refresh as jobs finish.

Left: One look at closing, minimising and reopening during a long install. Counts are per state in words (working, waiting, failed), not a separate count for downloading and installing.

## Summary

The progress window for extension installs and updates was unclear: closing it might cancel or only hide it, and it sometimes needed several clicks. Wanted: one compact window that separates minimise, dismiss and cancel, keeps work running behind, can be reopened, and shows overall and per-item progress with cancel and retry.

## Details

- Browsing goes on while extensions install.
- No duplicate windows or overlays.
- The extension screen updates as each item finishes.
- Fix the state handling, not only the look.

## Open questions / next steps

- Look at it in the app during a long install. The issue stays open for review.

> Source: GitHub issue as of 2026-12-27; the full text is there. Repo notes come from reading the code, not from a full test.
