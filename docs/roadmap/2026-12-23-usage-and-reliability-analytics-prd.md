# PRD: Usage and Reliability Analytics

Filed 2026-12-23. Status: **built on `claude/2026-12-usage-analytics`, waiting for the owner's review and set-up (§9)**. Owner's ask (2026-12-23): find out whether the published app's analytics work; if not, make them, so that planning can follow what people use, and so that reliable extensions, repositories and providers can be told from unreliable ones.

Related: [Community Source Ratings and Product Analytics](./2026-12-Community-Source-Ratings-and-Product-Analytics.md) (§6 there is built here), issue #36, issue #38.

## 1. Did the published app send anything? (checked 2026-12-23)

Each published package was unpacked, then the real app was started in an isolated network with a stand-in for the relay, so that no test event reached the live figures.

| Link in the chain | 1.0.3 (Latest) | 1.1.0-beta.20261219.12 | How it was checked |
|---|---|---|---|
| Relay address is inside the build | Yes | Yes | Read from `app.asar` in the Windows installer and the Linux `.deb`. 1.0.2 and older predate the fix (`fa3ee70f`) |
| Sharing is on for a new install | **No** | Yes | `getTelemetrySettings()` in the running app. The default changed in `952a724e` (Dec 16), after 1.0.3 |
| The app sends | Only after the viewer turns it on in Settings | Yes: launch, screens, operations | Requests captured by the stand-in |
| The relay code accepts what was sent | Yes | Yes | The captured requests, run through the Apps Script generated from `cc0ff7bb` |
| The deployed relay answers | Not seen | Not seen | The work session may not reach `script.google.com` |
| Google Analytics receives | Not seen | Not seen | Only the owner can open Realtime |

Faults found on the way:

1. **One unknown value lost a whole batch.** The relay refused all 20 events when one was new to it. The Live TV screen added on Dec 22 is unknown to the relay deployed on Dec 12, so the next build would have lost every batch that contains it.
2. **A refusal was retried** as if it were an outage, up to three times, holding back everything behind it.
3. **The daily room was small.** One event and one request for every 15 seconds of use: 15,000 events a day is about 60 hours of use for all viewers together.
4. **"Playback request completed" meant the player opened**, not that anything played. "Search request completed" meant the search started.
5. **Coming back to the window counted as opening the screen again**, so screen views were too high for anyone who switches windows.
6. **Nothing says when the chain breaks.** 1.0.2 shipped with no address and no warning.

## 2. What the owner wants to know, against what is collected

| Question | Answered before | Answered now | Still open |
|---|---|---|---|
| How many people use it, on which version and system? | `desktop_launch`, `desktop_first_launch`, `desktop_updated` with `app_version`, `platform`, `release_channel` | Same | Viewers who turn sharing off, use Incognito or allow adult content are not counted |
| Where in the app are they? | `desktop_screen_view`, `desktop_screen_engagement` with `screen_name` | Same, without the double counting | Which country: not collected (§7) |
| What do they do there? | Ten operations | `desktop_feature_used`: 26 named actions, with how often | A new feature needs one line in the list |
| Do searches find anything? | No | `desktop_search_result`: found, nothing or stopped; seconds; sources asked and failed | What was searched for: never collected |
| Does Play play? | No | `desktop_playback_result`: played, failed or left; how long the start took; sources tried; kind of link; whether it was kept open | What was played: never collected |
| Which extensions and providers work? | No | `desktop_source_health`: attempts, worked, nothing found, failed, main reason, response time, by stage and extension version | |
| Which repositories work? | No | The same event, by repository, plus its own `index` stage: does the repository's list load | Repositories that are on no public list are counted as `unlisted`, without a name |
| Did an extension break with a version? | No | `extension_version` and `app_version` on the same event | |
| Is it a real failure or too few tries? | No | Attempts and distinct installs per row; the report says "Not enough data" below 20 judged tries or 3 installs (§6) | |

## 3. Requirements

1. Everything above that says "Answered now".
2. Counts are summed on the viewer's computer before they are sent. One search across 200 providers is one row per provider, not 200 requests.
3. A failure that is not the provider's (cancelled, the viewer's own connection, the app's extension runtime being down) is not counted against it. The figures come from the same filtered funnel as the app's own ranking (`ProviderAnalytics.onObserve`).
4. What was not sent when the app closed is sent at the next launch, for up to 48 hours. The first minutes of someone who gave up matter most.
5. A relay that is older than the app loses only what it does not know.
6. A release says so when its relay is missing, does not answer or is out of date.

## 4. Events

Every event also carries `app_version`, `release_channel`, `platform`, `distribution_channel`, `session_id` and `engagement_time_msec`.

| Event | Parameters |
|---|---|
| `desktop_source_health` | `stage` (`index`, `install`, `update`, `search`, `detail`, `links`, `playback`, `download`), `repository`, `extension`, `provider`, `extension_version`, `attempts`, `worked`, `nothing_found`, `failed`, `failure_reason` (the most frequent), `response_total_ms` |
| `desktop_feature_used` | `feature`, `uses` |
| `desktop_search_result` | `outcome` (`found`, `nothing`, `stopped`), `duration_ms`, `sources_asked`, `sources_failed` |
| `desktop_playback_result` | `outcome` (`played`, `failed`, `left`), `startup_ms`, `sources_tried`, `link_type` (`hls`, `dash`, `file`, `torrent`, `other`), `kept` (`under_1_min`, `1_to_5_min`, `over_5_min`) |

In a search, `nothing_found` is not a failure: an anime provider with nothing for a western film works. In `links` and `index` it is: a title page without a link, or an empty repository, leaves the viewer with nothing. Success rate = `worked / (worked + failed)`, with `nothing_found` added below the line for those two.

What is not in the figures:

- Built-in sources are counted for playback and downloads only. Their searches and links do not pass through the app's analytics funnel.
- Torrent sites are not told apart; a torrent playback is `link_type: torrent`.

## 5. Limits, and how the volume fits them

Checked 2026-12-23 in Google's own documents (list at the end).

| Limit | Value | This design |
|---|---|---|
| Apps Script URL fetches | 20,000 a day | One per batch. The relay stops at 19,000 |
| Apps Script property reads and writes | 50,000 a day | Two per batch (was four) |
| Apps Script executions at once | 30 per user | Batches go out every 5 minutes instead of 15 seconds |
| Measurement Protocol | 25 events a request, 25 parameters an event, names up to 40 characters, values up to 100, 130 kB a request | At most 25 events, 17 parameters; names are cut at 80 characters |
| Backdating | 72 hours | 48 hours in the app |
| Custom definitions | 50 dimensions, 50 metrics | 15 dimensions, 11 metrics |
| Rows in a table | Above the table's row limit (Google gives no number for a standard property), rare values fold into "(other)" | The report script says so when Google reports it; BigQuery is the way out (§8) |

Volume: two hours of use a day is about 24 batches of usage and up to 8 of source counts, so 19,000 batches carry about 600 viewers a day. Before, the room ran out at about 30.

## 6. Telling failures from small samples

The report (`tools/telemetry/report.gs`) gives each extension and repository a word:

- **Not enough data**: fewer than 20 judged tries, or fewer than 3 installs.
- **Reliable**: the low end of the 95% Wilson interval of the success rate is 80% or more.
- **Failing**: the high end is 50% or less.
- **Mixed**: anything between.
- **Many sources**: the `unlisted` row, which is every private repository together.

The word is that of the source's worst stage. A provider that answers every search and never gives a link is failing.

Installs are counted by the random installation id, so one person's bad connection cannot mark an extension as failing.

## 7. Privacy

- Titles, searches, links, addresses, file names, error messages and profile names are never part of any event. The relay builds each event from a list of allowed fields, so an unexpected one cannot pass.
- **Names of repositories and extensions** are sent only when the repository is on a public list: the app's own catalogue or the CloudStream community directory. For any other (added by hand, side-loaded, a personal server or playlist) the row says `unlisted` for all three names and carries no version.
- Built-in sources are named; a media server or addon the viewer added is `unlisted`.
- Sharing still pauses in Incognito and while adult content is allowed, and unsent counts are thrown away at that moment.
- Turning off "Share anonymous usage analytics" or resetting the identifier deletes what is waiting on disk.
- `PRIVACY.md` and the setting's own words name the new counts.

**A line on first start** (owner's yes, 2026-12-23) stands above the buttons of the first-start dialog: *CloudStream shares anonymous usage, crash reports and timings, never titles, searches or links.* with **Don't share** beside it (`components/sharing/SharingLine.tsx`). It names only what is on in that build. Pressed before the first send, about 15 seconds after the start, nothing leaves at all.

**The same line, one time, after an update** (owner's yes, 2026-12-23). Sharing was off in 1.0.3 unless the viewer turned it on, and that default was never saved, so the update turns it on; the first-start dialog is not shown again. The line stands in the page under the search bar with an **OK**, and is not shown a second time (`SharingNotice`, `telemetry_told`). People on a beta, who were not told either, see it once too. Whoever has set a sharing switch does not.

One choice is the owner's and is **not** built:

- **Country.** Not known today: Google sees the relay's address, not the viewer's. It could be sent as the country set in the operating system (never from the IP address). Recommended only if regional planning needs it.

## 8. Reading the results

| Route | Cost | What it shows | What it needs |
|---|---|---|---|
| **A. Daily summary sheet from Google Analytics (recommended)** | Free | Installs, screens, features, search and playback results, extensions, repositories, failure reasons, by version. Refreshed each morning in a private Google Sheet. Claude can read the sheet through the Drive connection the owner already has | A 10-minute set-up by the owner (§9). No key or password leaves Google |
| B. Google Analytics screens | Free | The same data, by hand | The custom definitions registered (route A's set-up does it) |
| C. BigQuery export | Free in the sandbox: no card, 10 GiB, 1 TiB of queries a month, tables expire after 60 days. After that, storage and queries are billed | Every event, no "(other)", any question in SQL | A Google Cloud project, the link in Analytics, the BigQuery connector for Claude |
| D. The relay writes a sheet itself | Free | Only totals the relay was told to keep | Gives a script that anyone can call write access to a file. Not recommended |

Start with A. Add C when the summary notes "(other)" or a question comes up that A cannot answer.

The [plan of 2026-12-12](./2026-12-Community-Source-Ratings-and-Product-Analytics.md) §4.2 kept source quality out of Google Analytics, because the long tail could fold into "(other)" and because the app's ranking could not read it back. The second still holds: this feeds the owner's planning, not the ranking. The first is a risk at a volume the app does not have yet, and the sheet says when it happens. The community ratings of that plan stay the way to improve ranking for everyone; they are opt-in and their server is not set up, so they cannot answer the question today.

## 9. Owner's set-up

Steps are in [`docs/release/distribution.md` §2, Google Analytics](../release/distribution.md). In short: update the relay **before** the next build goes out, run the report's set-up once, release.

## 10. Acceptance criteria

- [x] The published stable and beta builds were each checked link by link (§1).
- [x] A batch with one unknown event delivers the others.
- [x] A refused batch is dropped, an outage is retried.
- [x] A name from an unlisted repository never leaves the app (test: `sourceNames.test.mts`).
- [x] Unsent counts survive a restart, expire after 48 hours and are deleted when sharing is turned off.
- [x] The relay generated for Apps Script accepts what this app sends, run in tests with Google's services replaced.
- [x] The daily sheet's script writes every tab from what the relay passes on, run in tests with Google's services replaced (`tools/telemetry/report.test.mjs`).
- [x] `tsc -b` and the test suite pass on Windows and Linux (CI run 51325445340, 2026-12-23: 322 of 322 test files).
- [x] The first-start line switches all sharing off and on. The component was run inside the published beta's own dialog, with this branch's styles, in both themes and in a narrow window; with sharing off, nothing was sent.
- [x] A profile made by the published 1.0.3 and opened by the published beta goes from all sharing off to all on without the first-start dialog. The one-time line, run inside that beta on that profile, shows, switches all three off, and closes with OK.
- [ ] The new counts were seen leaving the real app.
- [ ] `node tools/telemetry/check-relay.mjs` says the deployed relay is current (needs the owner's update).
- [ ] Realtime shows `desktop_launch` from the owner's own computer.
- [ ] The first daily sheet is written, and Claude has read it.

## Sources (read 2026-12-23)

- Apps Script quotas: https://developers.google.com/apps-script/guides/services/quotas
- Measurement Protocol limits: https://developers.google.com/analytics/devguides/collection/protocol/ga4/sending-events
- Event limits: https://support.google.com/analytics/answer/9267744
- Custom definition limits: https://support.google.com/analytics/answer/12229528
- The "(other)" row: https://support.google.com/analytics/answer/13331684
- BigQuery export and sandbox: https://support.google.com/analytics/answer/9823238, https://docs.cloud.google.com/bigquery/docs/sandbox
- Analytics Data and Admin services in Apps Script: https://developers.google.com/apps-script/advanced/analyticsdata, https://developers.google.com/analytics/devguides/config/admin/v1
