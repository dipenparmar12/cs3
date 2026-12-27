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

## Update 2026-12-27: the relay was out of date

Found: the analytics relay in Google Apps Script was still the first version (2026-12-12) and refused what every newer build sent, so usage figures were lost. The release run of 2026-12-23 had warned about it.

- The relay is updated to version 2, at the same address. `check-relay.mjs` says it is up, set up and current.
- `CS3_ANALYTICS_URL` is now a repository variable, as the notes ask; the secret of the same name is no longer used.
- Checked with a build that has the live settings, in a throwaway profile. The relay answered `ok` to its usage events. **Sentry works:** a deliberate test error arrived as CS3-DESKTOP-6, named only `renderer_exception`, because the app sends no message texts.

Left, for **Google Analytics**: there is no property for this app yet. The relay sends to the stream `G-DKBYRHZX4E`, which is in none of the owner's accounts, and Google does not say when a stream or key is wrong. The owner decided on 2026-12-27: a new property in their first Google account.

1. Analytics → Admin → Create → Property `CloudStream 3 Desktop`, India, with a web stream for the repository's address.
2. In that stream: Measurement Protocol API secrets → Create. The owner does this and puts the secret into the relay's script properties as `GA4_API_SECRET`, with the stream's ID as `GA4_MEASUREMENT_ID`.
3. Put the new ID in `tools/telemetry/apps-script.mjs`, `report.gs` and their tests, and deploy the relay once more.
4. Set up the daily sheet (`tools/telemetry/report.gs`), which also registers the fields. Best before the next release: Google splits by a field only from the day it is registered.
5. Look at Reports, Realtime with the app running.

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
