---
issue: 38
url: https://github.com/dipenparmar12/cs3/issues/38
created: 2026-12-12
github_state: open
status: completed
tags: [completed, enhancement, prd]
---

# #38 Application Analytics, Community Feedback, and Provider Quality Ranking

- **Issue:** [#38](https://github.com/dipenparmar12/cs3/issues/38)
- **GitHub state:** open
- **Created:** 2026-12-12
- **Tags:** `completed` `enhancement` `prd`

## Update 2026-12-27 (2): the ratings service runs

The owner's Supabase project is set up with `tools/community/supabase/schema.sql`, and the builds have its address and public key (repository variables `CS3_COMMUNITY_URL` and `CS3_COMMUNITY_KEY`).

- The tables now have row-level security as well, without any policy: a second lock behind the hidden schema.
- Checked on the live project: the public key can call the two functions and read no table; both daily jobs are active. A made-up rating sent by the app's own code was accepted, not counted twice when sent again, refused when malformed, and came back in the ratings. A build with the settings downloads the ratings.

The next build made by GitHub is the first to carry it; sharing stays off until a viewer turns it on. A free project pauses after a week without a call, so a build should go out within the week, or the project be resumed in the dashboard.

## Update 2026-12-27: decided, and the player reports

- The open decisions are taken by the plan's own recommendations: see §10 of the [plan](../roadmap/2026-12-Community-Source-Ratings-and-Product-Analytics.md). Sharing stays off; thumbs only; the ranking is public and names sources only.
- New: the player says when a source was watched for five minutes, was left within a minute for another provider, or was not the title. Kept only while the viewer shares, never in Incognito. The text in Settings says so.
- After the first vote the player's message says once where the switch for sharing is.
- The rating card that was never shown is removed; the thumbs beside the source's name replaced it.

Left: the owner's Supabase project (`tools/community/README.md`), without which every rating stays on the viewer's computer.

## Update 2026-12-22: checked against the code

In the code: thumbs up and down, and a community score that takes part in the order (`electron/cs3/community/`).

Left: the owner decisions D-1 to D-6 in the ratings plan.

## Summary

Application analytics plus community feedback (thumbs up/down on providers) so provider ranking learns from aggregated real-world results.

## Details

- Analytics: screen use, feature adoption, performance, GA configuration.
- Explicit feedback (positive and negative) and implicit signals (plays, abandons, failed sources).
- Community ranking merges local scores with aggregated feedback.
- Serverless storage option: Google Sheets with Apps Script, with alternatives compared.
- Privacy: no personal data, no per-user tracking.

## Current state in the repo

- Local ranking exists: `cs3/providerRanking.ts`, `cs3/providerAnalytics.ts` (aggregates only, not ranking by default since #34).

## Open questions / next steps

- Pick the collection backend (Sheets vs own endpoint) and the privacy wording.

> 1 GitHub comment(s) not reproduced here; see the issue.

> Source: GitHub issue body and title as of 2026-12-16. Repo notes come from a quick search, not a full investigation.
