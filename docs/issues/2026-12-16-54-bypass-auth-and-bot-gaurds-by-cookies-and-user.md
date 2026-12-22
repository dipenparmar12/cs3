---
issue: 54
url: https://github.com/dipenparmar12/cs3/issues/54
created: 2026-12-16
github_state: open
status: WIP
tags: [WIP, enhancement, provider, security]
---

# #54 Bypass auth and bot gaurds by cookies and user sessions

- **Issue:** [#54](https://github.com/dipenparmar12/cs3/issues/54)
- **GitHub state:** open
- **Created:** 2026-12-16
- **Tags:** `WIP` `enhancement` `provider` `security`

## Update 2026-12-22: checked against the code

In the code: a site's check is passed once in a hidden page and its clearance kept (`cs3/clearance.ts`).

Left: a page the viewer can see and sign in on.

## Summary

When a provider hits a bot check or login wall, show the real browser tab so the user can log in or solve it. Save cookies and sessions, and do not skip such providers.

## Details

- Android CloudStream has no login-and-save-cookies flow; desktop should add one.
- Open a visible browser tab on challenge, let the user complete it, then reuse the session.
- Stop filtering out providers that are only blocked by guards.

## Current state in the repo

- Cloudflare clearance is solved in an offscreen window: `cs3/clearance.ts`, `cs3/clearanceRelay.ts`, `cs3/webViewHost.ts`.
- A user-visible tab and per-host session save are not found.

## Open questions / next steps

- Define per-host session storage and what it may read (security review needed).

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
