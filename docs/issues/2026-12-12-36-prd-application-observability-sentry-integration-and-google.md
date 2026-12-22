---
issue: 36
url: https://github.com/dipenparmar12/cs3/issues/36
created: 2026-12-12
github_state: open
status: WIP
tags: [WIP, enhancement, prd]
---

# #36 PRD: Application Observability, Sentry Integration and Google Analytics

- **Issue:** [#36](https://github.com/dipenparmar12/cs3/issues/36)
- **GitHub state:** open
- **Created:** 2026-12-12
- **Tags:** `WIP` `enhancement` `prd`

## Update 2026-12-22: checked against the code

In the code: `electron/telemetry/`, each kind of report behind its own consent.

Left: not checked today against a live Sentry or Analytics account.

## Summary

Add Sentry (errors, performance, releases) and Google Analytics 4 (usage, screens, features) with strict privacy rules and user consent.

## Details

- Sentry: main and renderer errors, unhandled rejections, breadcrumbs, performance, release tagging.
- GA4: standard events, screen navigation, feature use; parameters and privacy settings.
- Distribution referral attribution (where the user got the app).
- Prohibited data list (no titles, queries, file paths or viewing history); user opt-out.
- Phased rollout and acceptance criteria are in the issue.

## Current state in the repo

- Release CI has Sentry steps (`continue-on-error`) and `CS3_ANALYTICS_URL` relay is referenced in `AGENTS.md` and `docs/release/distribution.md`.
- `desktop/electron/telemetry/` exists; its coverage against this PRD was not checked.

## Open questions / next steps

- Confirm the privacy settings UI and the data allow-list before enabling collection.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
