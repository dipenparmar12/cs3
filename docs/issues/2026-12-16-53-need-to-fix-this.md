---
issue: 53
url: https://github.com/dipenparmar12/cs3/issues/53
created: 2026-12-16
github_state: open
status: to-do
tags: [to-do, bug, needs-info]
---

# #53 Need to fix this issue

- **Issue:** [#53](https://github.com/dipenparmar12/cs3/issues/53)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `to-do` `bug` `needs-info`

## Update 2026-12-22: checked against the code

The words in the screenshot are not in the app's code, so the message comes from a site or an extension.

Left: which title and source showed it.

## Summary

A dialog says "The site failed to load" for a CSS file hosted on a MEGA static server, with an unexpected flag 'Flipped to default static: no'.

## Details

- Screenshot (2026-12-16 10:23 UTC) shows the app's own dialog naming `css/BDL-1_…css` and `eu.static.mega.co.nz`.
- The dialog asks the user to refresh and to disable browser extensions, which does not fit a desktop app.
- Title is generic; the cause is unknown.

## Current state in the repo

- Look for the dialog text in `desktop/src` and the static-host fallback logic before assuming.

## Screenshots

![53-mega-css-error.png](assets/53-mega-css-error.png)

## Open questions / next steps

- Ask: which screen, which provider or site was open, and whether it recurs.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
