---
issue: 56
url: https://github.com/dipenparmar12/cs3/issues/56
created: 2026-12-16
github_state: open
status: completed
tags: [completed, enhancement, bug, ux]
---

# #56 Extension Management: Bulk Installation, User Exclusions, and Navigation Improvements

- **Issue:** [#56](https://github.com/dipenparmar12/cs3/issues/56)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `completed` `enhancement` `bug` `ux`

## Update 2026-12-27: checked against the code

Built: one rule, `exclusionOf` in `electron/cs3/exclusions.ts`, answers for every install, update and region change, and `exclusions.test.mts` runs every reason against each of them (2026-12-22). **Install everything** takes the newest copy that works, and what cannot be installed is under **Problems** with its reason (2026-12-25).

Checked today: the tests, and the review window and Excluded tab in the app. Installing everything was not run again.

Left: nothing known. Open for the owner's review.

## Update 2026-12-22: checked against the code

In the code: Install all shows what it will do first (`BulkInstallDialog.tsx`) and leaves out what is off, uninstalled or excluded.

Left: the rest of "excluded means excluded" in the [viewer experience plan](../roadmap/2026-12-22-viewer-experience-plan.md), item 3.

## Summary

"Install All" does not reliably install every eligible extension, and explicit user decisions (disabled, uninstalled, excluded) can be undone by bulk actions. Add a review dialog for bulk install, fix the install state, add an **Excluded** tab, merge Installed into All, and make Available mean "what is new".

## Details

- **Bulk install dialog:** "Install All" opens a compact list of eligible repositories, extensions and providers, all pre-selected. Users can uncheck items, select all, deselect all, invert, search or filter, and see the count before confirming.
- **Install All bug:** clicking it several times still leaves some extensions uninstalled. Find the root cause (queueing, state sync or the eligible-count calculation) rather than patching the button. Required: no duplicate requests, accurate progress, failed items distinct from pending, retry only failed items, and hide the button when nothing is eligible.
- **Respect preferences:** bulk actions (Install All, Enable All, Install Repository) must not undo a disabled repository or extension, an uninstalled extension, a provider excluded from search, or an item excluded from bulk install. Keep these states distinct: never installed, disabled by default, disabled by the user, uninstalled by the user, excluded from search, excluded from install.
- **Excluded tab:** one view for repositories, extensions and providers that the user excluded, disabled or uninstalled. Shows type, parent repository or extension, exclusion type, date if known, and whether it applies to search, install or activation. Actions: remove exclusion, re-enable, reinstall, include in search, include in bulk install, restore selected.
- **Tabs:** merge Installed into All (with filters for install status, enabled state, repository and provider). Redefine Available as discovery of new repositories, extensions, providers and versions, with "new" items clearly marked. Updates stays the place for version updates, progress, failures and retries. Final tabs: All, Available, Updates, Excluded, Built-in Sources.
- **Shared state:** an action in one place (for example disabling a provider from search results) must show everywhere and survive later bulk actions.

## Current state in the repo

- Install All with a confirmation over 10 items exists (`src/components/extensions/catalogInstall.ts`, `CatalogInstallBar`), so the dialog should reuse it.
- Install and update work goes through the background queue in `cs3/extensionJobs.ts` (one job per target, retry, cancel). This is the likely place to check for missed or duplicate requests.
- Exclusions are stored as exceptions in `util/disabledSet.ts`, and search results can be hidden or left out (`ResultContextMenu.tsx`). Those stores are the ones the Excluded tab should read.
- The current tabs are All, Installed, Available, Updates and Built-in Sources (see #41 and #42, which overlap this).

## Open questions / next steps

- Merge this with #41 and #42 (same screen) and #43 (background updates) before building, to avoid three specs.
- Reproduce the Install All miss first, and record which extensions stay uninstalled and what the job queue shows for them.
- Decide where "excluded from bulk install" is stored, since no such store exists yet.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
