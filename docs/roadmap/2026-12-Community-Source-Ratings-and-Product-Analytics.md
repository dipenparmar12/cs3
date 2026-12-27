# PRD: Community Source Ratings and Product Analytics, Without a Server

> **Status 2026-12-17 (Plan or proposal; not a statement of current code).** A repository-wide check found 4 file name(s) here that no longer exist in the code, e.g. `provider-ratings.json`, `.github/workflows/ratings.yml`, `data/provider-ratings.json`. The text below is kept as written at its date. See [docs/doc-status-register.md](../doc-status-register.md).

Filed 2026-12-12. Status: **Proposed**; nothing in §5–§8 is built. Decisions: §10.

> **Update 2026-12-18: D-2 decided as Supabase, client built.** See §11. The Apps Script + Sheet + GitHub Action design in §5 and §7 step 2 is superseded for ratings; GA4 product analytics (§6, §7 step 1) is unchanged.

Extends [Playback Source Resolution v2](./2026-10-Playback-Source-Resolution-Priority-Match-Verification-and-Viewer-Feedback-2.md) Part E (§9), which designs the local thumbs control and ranking rows and defers community-wide aggregation "without a separate privacy and abuse review" (§9.6). This document is that review and that design.

## 1. Why (the owner's brief, 2026-12-12)

CS3 is a platform, not a content host. Hundreds of community extensions and providers, written by maintainers in many languages and regions, do the finding. The developer cannot test them all, and cannot tell from one machine which ones serve the right title, which return a subscription advert or a trailer in its place, which flood search with unrelated rows, and which do not answer at all.

The app already measures this, but **only for one installation**: `cs3/providerAnalytics.ts` counts each provider's stages (search, detail, links, playback, download), `cs3/providerRanking.ts` scores them, `cs3/providerHitMatch.ts` judges whether a hit is the requested work, `src/utils/mediaSanity.ts` catches a clip played in place of a film. Viewer A's evidence never helps viewer B, and the developer sees none of it.

Two needs, kept apart because they answer different questions with different tools:

1. **Source quality, across users.** Which repositories, extensions and providers return the right content, play, and keep playing. Used to rank sources for everyone, to flag weak repositories, and to tell maintainers what breaks.
2. **Product analytics.** Which screens and features are used, how, and which sit idle, so the roadmap follows real use: improve what people need, remove what nobody touches.

Constraints from the owner:

- **No server to run.** No API server, database host or infrastructure the developer must maintain. Free third-party services the developer only configures are acceptable.
- **No personal data.** No names, accounts, titles watched, queries, URLs or IP-derived identity. Only what makes the app better.
- **Calm UI.** The rating control is small, ambient, one click, and gone. It never covers the picture, never takes focus, never comes back for the same thing.

## 2. Decision summary (recommended)

| Need | Tool | Why |
|---|---|---|
| Product analytics | **GA4**, through the existing Apps Script relay (`tools/telemetry/`) | Already built and tested; only the owner's deployment is missing (`docs/release/distribution.md` §2). Screens, engagement and operations are already sent. GA4 is built for counts over time. |
| Source quality | **Apps Script web app + a private Google Sheet**, with a daily aggregate published as a static JSON the app downloads | GA4 is the wrong store for this (§4.2). A Sheet the developer can read and sort is what the owner asked for; nobody else can open it. Apps Script runs as the owner, so the Sheet is never shared. |
| Feeding rankings back to the app | A scheduled GitHub Action writes `provider-ratings.json` to the repository; the app reads it via jsDelivr or raw GitHub once a day | A CDN serves every user; Apps Script serves only the one Action call a day, so its 30-concurrent-execution ceiling never matters. |

No server, no database host, no cost at the expected volume. Alternatives are in §9.

## 3. What is measured

### 3.1 Explicit: the viewer says so

In the player, after playback has been stable (§5.2), a small thumbs-up / thumbs-down pair appears in the control bar's edge, at control-bar opacity, and hides with the controls.

- **Up**: right content, plays fine. One click; the pair fades out.
- **Down**: one click records it, then a single row of reason chips appears for a few seconds, optional: *Wrong title* · *Advert or subscription page* · *Wrong language* · *Poor quality* · *Stopped or broke*. No chip chosen = a plain down.
- Never again for the same **provider + work** on this profile. Other providers and other titles can ask again, at most once per playback session.
- Later (§10, D-5): a 5-star variant on the same component.

### 3.2 Implicit: what the viewer does

Recorded as their own signals, **never as a thumbs-up** (Part E §9.3: "Do not infer a thumbs-up from playback alone"):

| Signal | Rule | Meaning |
|---|---|---|
| `engaged` | ≥ 5 min of real playback on one source (playhead advanced, not paused), or ≥ 50% of a short item | The source delivered something watchable |
| `abandoned` | < 60 s of playback, then the viewer switched to another source of the same work | Likely wrong or unusable |
| `clip` | `mediaSanity` skipped the source (expected ≥ 20 min, got < 6 min and < 15%) | Trailer, advert or subscription page in place of the work |
| `failed` | Playback failed after links resolved (already counted locally) | Technical failure |
| `search_match` / `search_mismatch` | `providerHitMatch` verdict counts for a provider's hits in one search, as two numbers | How bloated or accurate its search results are |

Seeks, track and language changes and resumes count as engagement only through playback time; they are not sent.

### 3.3 What one event carries

```
install      random UUID, per installation, resettable (the analytics id already exists: telemetry_client_id)
app_version, platform, release_channel
provider     provider name as the extension registers it
extension    extension internal name
repository   repository id (public catalogue id or the repo URL's host+path; never a local path)
signal       up | down | engaged | abandoned | clip | failed | search
reason       wrong_title | advert | wrong_language | poor_quality | broken | (none)
content      movie | series | anime | live | other
link         hls | dash | progressive | torrent | other
engine       element | conversion | mpv
counts       for signal=search: matched, mismatched (integers)
day          UTC date only
```

**Never sent**: the title, IMDb or any work id, the query, any URL (page, link or stream), the file name, IP-derived location, profile names. "Title says X but plays Y" is answered per provider by the `wrong_title` and `clip` rates; it never needs the title.

## 4. Why these tools

### 4.1 GA4 for product analytics: yes

The relay exists (`tools/telemetry/ga4-relay.mjs`, generated into Apps Script by `apps-script.mjs`). It validates every field against `src/types/telemetry.ts` and holds the API secret, so the app never does. Events today: launches, updates, screen views, screen engagement, and ten operations (search, playback, download, update, region setup…). Missing for roadmap decisions: **feature use** (§6).

Activation is the owner's (§7 step 1). Until `CS3_ANALYTICS_URL` is set, every build sends nothing; v1.0.0 and v1.0.1 were built without it.

### 4.2 GA4 for source quality: no

> **Update 2026-12-23.** For the owner's planning, GA4 now does carry counts per extension, repository and provider: [spec](./2026-12-23-usage-and-reliability-analytics-prd.md) §8 says why and when it stops being enough. For the app's ranking the reasons below still hold. Google folds values into "(other)" at a table's row limit, not at 500 values.

- **Cardinality.** GA4 treats a dimension with more than 500 values a day as high-cardinality and folds the overflow into an "(other)" row. The corpus has hundreds of repositories and well over a thousand providers; the long tail, exactly what the owner wants to see, would land in "(other)".
- **Custom dimension budget.** 50 event-scoped custom dimensions per standard property, shared with all product analytics.
- **No way back.** Getting numbers out for the app's ranking means BigQuery export or the Data API: a pipeline to maintain.
- **Latency.** Standard reports take 24–48 h.

### 4.3 Apps Script + private Sheet for source quality: yes

- The Sheet is owned by the developer and **not shared**. The web app runs *as the owner* and appends rows; callers never get the Sheet's address or any read access. Anyone holding the `/exec` URL can only post an event the validator accepts.
- The owner reads it as a spreadsheet: sort, filter, pivot by repository, no tooling.
- Limits (Google's published quotas, consumer account; Google may change them without notice): 30 simultaneous executions per user, 20,000 URL fetches/day, 50,000 property reads/writes/day, 90 min/day of trigger runtime. A spreadsheet holds up to 10 million cells.
- Fit: events are rare (one rating or a few implicit signals per playback session), batched by the app (as `Telemetry` already batches), so each install makes a few calls a day. At 13 columns, 10 million cells is about 750,000 raw rows; the daily trigger rolls raw rows into per-day aggregates and moves raw rows older than 30 days to an archive file.

## 5. Design

### 5.1 Flow

```
App (opted in) ──batch POST──► Apps Script doPost ──validate, dedupe, cap──► Sheet "events" (raw, private)
                                     daily trigger ──aggregate──► Sheet "daily" + "ranking" (private)
GitHub Action (daily, cron) ──GET doGet?key=<secret>──► ranking JSON ──commit──► data/provider-ratings.json
App (everyone) ──once a day──► jsDelivr / raw GitHub ──► community criterion in providerRanking.ts
```

### 5.2 Rating control (renderer)

- Component under `src/components/player/` (never inline in `VideoPlayer.tsx`, Part E §9.8), from `src/components/ui` controls (`Button` `iconOnly` + `ambient`, `aria-label`).
- Shown once playback has run 90 s on this source, or at the first pause after 60 s, or near the end. Hidden while `playbackPrivacy` is `protected`/`blocked`, in Incognito, during adult content, and in mpv's own window (the in-app bar only).
- Takes no focus; reachable by Tab; Escape is not consumed by it.
- Local effect first (Part E): the verdict feeds this profile's ranking and "wrong title" acts at once (`playback:skipSource` path). Sharing is a second, consent-gated step.

### 5.3 Consent

The privacy model stays as `PRIVACY.md` states it: every sharing category starts off, each separate.

- New consent key **`sourceRatings`** in `telemetryConsentKeys` ("Share source ratings": provider names and the signals in §3.3, no titles).
- The first time a viewer rates, the chip row offers it once: *Share ratings anonymously to improve source rankings for everyone?* **Share** / **Only on this device**. Their answer is the setting; Settings → Privacy changes it.
- Paused, as the other categories are, in Incognito and while adult content is enabled. `PRIVACY.md` gains a fourth bullet.
- Reading the community ranking (§5.5) needs no consent: it is a download of public aggregate data, like the extension catalogue.

### 5.4 Relay (Apps Script)

Same pattern as the GA4 relay: the validator lives in `tools/telemetry/` as plain JS with tests, and the Apps Script file is generated from it, so the two never drift.

- `doPost`: body ≤ 16 KB; batch ≤ 20 events; every field from an allow-list (§3.3); strings length-capped; `provider`, `extension`, `repository` must match `^[\w .+:/@-]{1,120}$`.
- **Abuse limits**, enforced in the script: at most one `up`/`down` per install + provider + day; at most 200 events per install per day (`CacheService` counter); global daily budget like the GA4 relay's 15,000 (`retry` past it). The ranking counts **distinct installs**, not events, so one install cannot outvote many.
- `doGet?key=…`: returns the `ranking` sheet as JSON, only with the key held in Script Properties and in the repository secret `RATINGS_READ_KEY`. The app never calls it.
- Daily time-driven trigger: aggregates yesterday's raw rows into `daily` (per day × provider × signal × reason: event count and distinct installs), recomputes `ranking`, archives raw rows older than 30 days.

### 5.5 Ranking, published and consumed

- `ranking` per provider (and rolled up per extension and repository): distinct installs, ups, downs by reason, engaged, abandoned, clip, failed, search matched/mismatched, over the last 90 days with 30-day half-life decay.
- Score: **Wilson lower bound** of the up share (95%), shown only with ≥ 5 distinct installs and ≥ 10 ratings; below that, `null` (neutral), as `providerRanking.ts` already treats unmeasured criteria.
- `.github/workflows/ratings.yml` (daily cron): `curl` the `doGet`, validate, write `data/provider-ratings.json` with a `generatedAt`, commit only when it changed. The app reads it via jsDelivr (`cdn.jsdelivr.net/gh/<owner>/<repo>@master/data/provider-ratings.json`) through `electron/torrent/http.ts`, at most once a day, and caches it in `cacheDir()`.
- In the app: one new row in the `providerRanking.ts` criteria table, `community-approval` (weight modest, sample floor as above, `null` when absent). Wrong-title and clip rates reduce match accuracy, as Part E §9.4 asks. **Nothing is ever auto-disabled.** The source picker may show it as a quiet word through `providerHealth.ts` ("Often wrong title"), never a number.

### 5.6 What the developer gets

The private Sheet: a `ranking` tab sortable by repository, extension and provider; reason breakdowns (who serves adverts in place of films, who serves the wrong title); a watch-list of repositories with many installs and low approval, to deprioritise in defaults (`starterPlugins.ts`, `searchOrder.ts`) or to report to maintainers.

## 6. Product analytics additions

> **Built 2026-12-23** on `claude/2026-12-usage-analytics`, with a longer list of features and with how searches and playback end: [spec](./2026-12-23-usage-and-reliability-analytics-prd.md).

GA4 already receives screen views, screen engagement and operation outcomes. For roadmap decisions add **feature use**, with fixed names, no free text:

- New event `desktop_feature_used` with `feature` from a closed list in `src/types/telemetry.ts` (e.g. `source_picker_open`, `subtitle_search`, `audio_switch`, `quality_switch`, `pip`, `float_player`, `download_season`, `saved_search`, `source_list_switch`, `people_search`, `trailer_play`, `external_player`, `incognito_on`, `profile_switch`), extended in the relay's allow-list in the same commit.
- Register `feature`, `screen_name` and `operation_type` as event-scoped custom dimensions in GA4 (3 of 50).
- Decision reports in GA4 Explorations: feature use per active user per week; screens by engagement time; operation failure rates by version.

## 7. Owner setup (one time, no server)

1. **GA4 relay**: `docs/release/distribution.md` §2 *Google Analytics*: Measurement Protocol secret, Apps Script deployment, `CS3_ANALYTICS_URL` variable, then a release.
2. **Ratings Sheet and relay** (when §5 is built): create the Sheet (keep it private), a bound Apps Script from the generated file, Script Properties `RATINGS_READ_KEY`; deploy as a web app (Execute as *Me*, access *Anyone*); repository variable `CS3_RATINGS_URL` (the `/exec` URL) and secret `RATINGS_READ_KEY`; add a daily trigger in the script editor.
3. Both relays can live in one Apps Script project; keeping them separate keeps quotas and redeploys apart. Recommended: separate.

Secrets are pasted by the owner into Script Properties and GitHub; they never pass through an agent or a chat.

## 8. Phases

| Phase | Scope | Done when |
|---|---|---|
| 0 | Owner deploys the GA4 relay; a release built with `CS3_ANALYTICS_URL` | GA4 Realtime shows `desktop_launch` from an opted-in build |
| 1 | Part E local control: thumbs + reasons, local ranking rows, `wrong title` acts now (Part E §9.7) | Tested locally; no network |
| 2 | Implicit signals (§3.2) into local analytics | `engaged`, `abandoned`, `clip` counted, tested |
| 3 | `sourceRatings` consent, ratings relay + validator + tests, app batches and sends | Rows arrive in the Sheet from an opted-in build; abuse caps tested |
| 4 | Daily aggregation, `ratings.yml`, `provider-ratings.json`, `community-approval` ranking row | App ranks with community data; unmeasured stays neutral |
| 5 | Feature-use events (§6); optional 5-star variant | GA4 reports per feature |

## 9. Alternatives considered

| Option | Verdict |
|---|---|
| GA4 for everything | Rejected for ratings (§4.2). |
| PostHog Cloud (1M events/month free, EU or US hosting, funnels, feature flags) | Better product-analytics tool than GA4 and needs no relay (project key is public by design). Reconsider if GA4 reports prove too coarse; it does not solve the ratings Sheet. |
| Supabase (free Postgres, insert-only with row level security) | Real database, no server code; but free projects pause after a week of low activity, 500 MB per project, and it is a database to administer. Use if the Sheet outgrows Apps Script. |
| Cloudflare Workers + D1 | Free and fast, but it is code the developer deploys and maintains: the server the owner wants to avoid. |
| GitHub Issues or Discussions as feedback | Needs a GitHub account per viewer; not one click. |

## 10. Decisions

Decided 2026-12-27, by the recommendations here; the owner left the choice to the build:

- **D-1** GA4 stays; no move to PostHog.
- **D-2** Ratings store: **Supabase** (2026-12-18, §11).
- **D-3** Sharing is off. After the first vote the player's message says once where the switch is (Settings, Sources). No question over the picture.
- **D-4** Watched is 5 minutes, left is under 60 seconds; to be looked at again after a month of real data.
- **D-5** Thumbs only.
- **D-6** The ranking is public: it holds source names and rates, nothing about viewers. It becomes so when the owner's Supabase project runs.

## 11. Decision and build, 2026-12-18 (issue #38)

### Why Supabase over the Sheet

- **Counters stay correct under concurrent writes.** The issue requires that simultaneous submissions never corrupt counts. Postgres does this with a unique key and `on conflict … do update`; a Sheet appended from Apps Script has no atomic increment and needed a daily GitHub Action to aggregate.
- **No pipeline to run.** Reads come from a function (`get_provider_ratings`) over a daily materialized view refreshed by `pg_cron`; no Action, read key, jsDelivr file or Apps Script quota.
- **Locked down by construction.** The app's publishable key can call exactly two `security definer` functions; the tables live in a schema the API does not expose, so the key cannot read, change or delete a row.
- **Free tier fits.** 500 MB database, 5 GB egress, unlimited API requests; a project pauses after a week with no activity (API calls count), and the owner already has two paused projects, so a new active one is within the two-active-project limit (pricing page, 2026-12-18). Cloudflare Workers + D1 remains the fallback if the project outgrows it (100,000 requests a day free), at the cost of code to deploy.

### What is built

| Part | Where |
|---|---|
| Data shape (batch of day-bucketed rows, schema 1) | `src/types/community.ts`, `electron/cs3/community/feedbackModel.ts` |
| Local store, queue, consent, retries (1 min → 12 h backoff, idempotent batch id), daily ratings cache | `electron/cs3/community/communityFeedback.ts` |
| Supabase client (two RPCs, 10 s timeout, no cookies, no redirects) | `electron/cs3/community/communityTransport.ts` |
| Scoring: Wilson lower bound, thresholds (5 installs, 5 votes, 10 plays) | `electron/cs3/community/communityScore.ts` |
| Ranking criteria `viewer-rating` (1.2) and `community-approval` (0.6, only when the viewer turns it on) | `electron/cs3/providerRanking.ts` |
| Measured outcomes shared from the same filtered funnel as local scores | `ProviderAnalytics.onObserve` |
| IPC `community:*`, Settings group, thumbs beside the source's name in the player (`SourceVote`) | `main.ts`, `preload.ts`, `src/components/settings/CommunityRatingsGroup.tsx`, `src/components/feedback/` |
| Database: tables, validation, caps, aggregate, cron | `tools/community/supabase/schema.sql`, checked by `verify.sh` (local Postgres 16) |

Abuse limits: one vote per install per provider per day counted; implicit counts capped at 200 per row per day; 48 batches per install per day; 20,000 batches an hour across the service; up/down in the aggregate are distinct installs' net verdicts. A determined attacker can still mint installation ids; that is why community data is off by default, weighted below local evidence, and never disables a provider.

Since 2026-12-27 the player also says when a source was watched for five minutes, left within a minute for another provider, or was not the title (`player/useSourceUse.ts`). Still to do: developer view of `community.provider_report`.

### Owner setup

See `tools/community/README.md`. In short: create a Supabase project, run `schema.sql` in its SQL editor, then build with `CS3_COMMUNITY_URL` and `CS3_COMMUNITY_KEY` (the publishable key). Keys are pasted by the owner; they never pass through an agent.

## Sources (2026-12-12)

- Apps Script quotas: https://developers.google.com/apps-script/guides/services/quotas
- GA4 cardinality and "(other)": https://support.google.com/analytics/answer/12226705
- GA4 custom dimension limits: https://support.google.com/analytics/answer/14240153
- PostHog pricing: https://posthog.com/pricing
- Supabase pausing: https://supabase.com/docs/guides/platform/free-project-pausing
