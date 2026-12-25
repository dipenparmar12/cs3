# Master PRD "Apex Predator": full review against the codebase

**Status:** Proposed (2026-12-17). Documentation only; no code built. Owner decisions D-1…D-8 open (§9).
**Source:** the five-module proposal "Master PRD: CS3 Desktop Apex Predator Architecture" (pasted 2026-12-17). Module numbers, task numbers and acceptance IDs (AC-1, AC-2…) are kept so each line can be traced back to the source.
**Rule:** the code wins over this file. Status for each item lives in [`ROADMAP.md`](./ROADMAP.md) only.

## 1. Purpose of this document

For each module this file records:

- **Goal** as the proposal states it.
- **Current state**: what the repo already does for the same need, with file names checked on 2026-12-17.
- **Gap**: what the proposal adds beyond that.
- **Design**: the proposed approach, the modules it touches, and the IPC contract impact (AGENTS.md §4.1: a change crossing the boundary touches four places).
- **Tests and acceptance**: the proposal's acceptance criteria, rewritten so each one has a pass/fail measure and a test or measurement to produce it.
- **Risks and dependencies**, and the **decision** still needed from the owner.

Nothing in this file is built. Each item stays "Proposed" until it has an owner, a PRD in `docs/roadmap/` and a ROADMAP row.

## 2. Summary

| Module | Name | Proposal goal | Existing base | Proposed status |
|---|---|---|---|---|
| 1 | Juggernaut | Network resilience: challenge handling, TLS identity, user network settings | `cs3/clearance.ts`, `cs3/webViewHost.ts`, `torrent/botChallenge.ts`, `torrent/http.ts`, `cs3/providerCooldown.ts` | Proposed; three tasks, two need an owner decision (§3) |
| 2 | Oracle | Zero-touch source verification and mid-playback recovery | `playbackSession.ts`, `cs3/providerHitMatch.ts`, `contentValidation.ts`, `media/sourceLease.ts`, `mediaSanity.ts` | Proposed; mostly overlaps built work (§4) |
| 3 | Lightspeed | Offline-first startup under 500 ms | `datastore.ts` (lazy), `cs3/providerRegistry.ts`, `util/startupQueue.ts`, `startupProfile.ts`, `cs3/catalogueCache.ts` | Proposed; measure before change (§5) |
| 4 | Leviathan | Bulk downloader with verification and spooling | `downloadService.ts`, `aria2Engine.ts`, `ytdlpEngine.ts`, `download/resumeWindow.ts`, `cs3/batchDownloader.ts` | Proposed; phased (§6) |
| 5 | Omni | Local search over metadata graph; subtitle UX; companion subtitles | `src/utils/screenSearch.ts`, `metadata/entitySearch.ts`, `subtitles/*`, `subtitleService.ts`, `src/utils/subtitleStyle.ts` | Proposed; three tasks (§7) |

Build order is in §8. Owner decisions are in §9.

## 3. Module 1: Juggernaut (network resilience)

### 3.1 Goal (from the proposal)

Stop anti-bot failures, Cloudflare challenges and IP-based rate limiting from reaching the viewer as 403 or 503 errors, by making the network layer handle them. Acceptance: AC-1 plays a stream behind a Cloudflare JS challenge with no viewer action; AC-2 gets past IP rate limits by rotating through viewer-supplied proxies.

### 3.2 Current state

| Need | Existing mechanism | File |
|---|---|---|
| Genuine JS challenge | One offscreen solve per host, single-flight, 10-minute cooldown after failure, Chrome-shaped user agent; clearance held in the webview partition | `cs3/clearance.ts`, `cs3/clearanceRelay.ts`, `cs3/webViewHost.ts` |
| Classify a response | Challenge vs block vs rate limit; a block or rate limit never opens a browser | `torrent/botChallenge.ts` (pure, tested) |
| Back-off on repeated limits | Per-provider cooldown | `cs3/providerCooldown.ts` |
| Third-party HTTP | Electron `net.fetch` (honours system proxy and DNS-over-HTTPS) | `torrent/http.ts`, `util/headerBytes.ts` |
| Media proxying with provider headers | Loopback `MediaProxy`, 16-byte route tokens | `mediaProxy.ts` |

Current rule (AGENTS.md §7–8): "A block or a rate limit never opens a browser. Only a genuine challenge does."

### 3.3 Task 1.1: Headless stealth browser pool (`WebViewResolver` evolution)

**Proposal:** add `playwright-extra` with stealth plugins in the main process; when `mediaInspector.ts` detects a WAF (Cloudflare, Akamai, DataDome), hand the URL to a pooled offscreen `BrowserWindow`; the worker solves the challenge, extracts `cf_clearance` and the user-agent token, and injects them into `mediaProxy.ts`.

**Design notes:**

- Extends the existing clearance path rather than adding a second one. `clearance.get` remains the only owner of `cf_clearance` (AGENTS.md §5 rule: clearances are the host's, not the interceptor's).
- Pool size and lifetime: a bounded pool (proposed default 2 windows), each window destroyed after its solve; `before-quit` tears the pool down (AGENTS.md §12, teardown rule).
- Stealth plugins are third-party packages and must be loaded lazily (`await import()`) per the startup rule (AGENTS.md §12, "Nothing heavy runs at module scope"). Context7 documentation check required before adding `playwright-extra`.
- Detection by `mediaInspector.ts` must read the response (status, body marker), never the URL string (AGENTS.md §12 rule).
- IPC: no new renderer channel. Status shows in existing Reports (`playbackSession`/diagnostics); if a count is shown, it is added to `diagnostics:*` and the four-place rule applies.

**Acceptance (AC-1):** a fixture host that serves a JS challenge is solved once without viewer action, the clearance is reused for later requests to that host, and playback starts. Test: the fixture fails with the solver removed. Limit: the solve is only attempted on a genuine challenge.

**Risks:** provider terms and copyright law vary by jurisdiction and by provider; the owner decides whether automated solving is in scope (D-1). A challenge that requires a human is not solved; it is reported.

### 3.4 Task 1.2: TLS fingerprint identity (JA3/JA4)

**Proposal:** replace Node/Electron default fetch for provider scraping with `curl-impersonate` or a custom `https.Agent` that presents mainstream Chrome or Safari handshakes.

**Current state:** all third-party HTTP already goes through `electron/torrent/http.ts` (Electron `net.fetch`), which presents Chromium's own TLS stack. That is a single funnel, so any change is one file plus the injection point.

**Design notes:**

- A native `curl-impersonate` binary is an executable the app downloads: it must follow AGENTS.md §12 (`FastChunkDownloader` with a publisher origin or `{ url, sha256 }`; a missing digest is dropped). It also needs its own packaging entry (`verify-package.mjs`, per-OS/arch binaries).
- Preferred path to evaluate first: Chromium's own stack is already browser-identical, so the gap may be limited to the JVM sidecar's HTTP client, not the main-process fetch. Measure which client a failing provider sees before choosing.
- Per-provider selection of identity profile, stored in the datastore (installation-wide setting, not per profile).

**Acceptance:** for a fixture set of providers that the current stack fails on TLS, a per-provider identity option makes the request succeed; a request with the option off is unchanged (regression test on the same fixtures). Measured with `tools/audit/` S1 site stage and `--offline` runs.

**Decision needed:** D-2 (scope of identity spoofing).

### 3.5 Task 1.3: User network settings (proxy and cookie injection)

**Proposal:** a "Network Override" in Settings where the viewer supplies SOCKS5 or HTTP proxies and raw session cookies, which the app applies per provider request. Acceptance AC-2: rotate through a viewer-supplied proxy pool automatically.

**Current state:** the app honours the system proxy through Electron (`net.fetch`). There is no per-provider proxy setting and no cookie-injection setting in the repo (checked 2026-12-17: no `setProxy`, `proxyRules` or `socks` use in `desktop/electron`).

**Design (proposed, neutral form):**

- Settings → Privacy & safety → Network: one proxy URL (HTTP or SOCKS5) for all third-party requests, plus per-provider override list. Default off.
- Storage: proxy credentials and cookies are secrets. They live in the datastore under non-transferable keys (AGENTS.md §4.3 datastore rule: tokens and device ids filtered on backup import), are never logged (`logging/redact.ts`), and never reach the renderer after entry (write-only field, `SecretInput`).
- Routing: applied in `torrent/http.ts` and the sidecar's HTTP client; one proxy per request, no per-request rotation in this design.
- IPC: `network:getProxy` (returns host and port, never credentials), `network:setProxy`, `network:clearProxy`. Four-place rule applies (service, `main.ts`, `preload.ts`, renderer). `ipcSurface.test.mts` pins it.

**Acceptance:** with a proxy set, a fixture request is observed going through the proxy (local SOCKS fixture); with it cleared, no request uses it; credentials never appear in the log or in a backup file (test on `backupService` output).

**Scope note on rotation (AC-2):** automatic rotation of a proxy pool to avoid a provider's rate limit is a different purpose from the routing above. It is recorded as a separate decision (D-3) and is not designed here until the owner decides it.

**Decision needed:** D-3.

### 3.6 Module 1 acceptance (from the proposal)

- AC-1: covered by §3.3 acceptance.
- AC-2: routing in §3.5 is the part designed here; rotation is D-3.

## 4. Module 2: Oracle (zero-touch verification and auto-recovery)

### 4.1 Goal

The viewer never selects a source manually, never skips a fake video by hand, and never restarts a film when a stream dies mid-playback. Acceptance: AC-1 starts the correct episode in under 4 seconds after skipping three broken or fake sources; AC-2 recovers a severed stream within 3 seconds without viewer action.

### 4.2 Current state

| Need | Built | File |
|---|---|---|
| Skip sources that are not the requested work | Yes: `judgeProviderHit` (IMDb id, season, movie/series, year, instalment tokens, similarity) | `cs3/providerHitMatch.ts` |
| Widened search offered, not auto-started | Yes | `playbackSession.ts`, `playbackFailover.test.mts` |
| Ranked, budgeted widened search | Yes | `cs3/discoveryWalk.ts` |
| Non-media answers (HTML, sign-in, update-required) | Yes | `media/nonMediaResponse.ts` |
| Clip-in-place-of-film check (length) | Yes, before play and during play | `mediaSanity.ts`, `wrongMediaBeforePlay` |
| Content validation model | Yes | `contentValidation.ts` (roadmap row: Content Validation, Phases 1–5 partial) |
| Lease refresh for expired extension links | Yes, same handle, same link only; not run against a real expiry | `media/sourceLease.ts`, `cs3/linkOrigins.ts` |
| Resume at saved position | Yes | `resumePoint.ts`, `playedSource.ts` |

Open gap, from the Playback Source Resolution PRD (v2): standard-mode playback auto-started widened results (fixed by the offer behaviour); a one-at-a-time walk of 506 providers would take about 1 h 56 min (solved by the ranked walk).

### 4.3 Task 2.1: Foreground priority scheduler

**Proposal:** a priority on the IPC request queue; a Play press gets `Priority.CRITICAL`; background work (extension updates, catalogue fetches) is throttled or paused.

**Current state:** two JVM lanes (`RpcLanes.java`: sources vs background), per-provider slots (`cs3/providerSlots.ts`, at most 4 background requests per provider), `queuedMs` on each reply, catalogue work on `startupQueue`.

**Design:** the scheduler is the Playback PRD v2 Part A. This review adds the requirement that the Play press's own lookups are never queued behind any background work, and that extension updates and catalogue refresh yield while a playback is preparing. Implement through the existing lanes and slots first; add a main-process gate only if logs (`rpc_queued`, ≥ 1 s) show waits.

**IPC impact:** none new if done through the existing lanes. A gate would be internal to `main.ts` services.

**Acceptance:** p90 time from the Play press to the first prepare call under 1 second while a 17-provider search runs (measured from playback and `rpc_queued` logs on the scratch profile).

### 4.4 Task 2.2: Content identity validation ("fake media killer")

**Proposal:** before handing a URL to mpv or HTML5, download the first 2 MB; check for HTML error pages, "update your app" overlays and duration mismatches; if the duration is under 5 minutes or matches a known fake hash, discard and take the next source from the ranking matrix.

**Current state:** HTML, sign-in and update-required answers are named before playback (`nonMediaResponse.ts`); a length check runs before attach and during play (`mediaSanity.ts`: expected ≥ 20 min and actual < 6 min and < 15% of it); the inspection reads the container through `MediaInspector`, which already reads the first 64 KB for transport detection.

**Design:**

- The 2 MB read is a bounded probe through the existing `MediaInspector`, not a second downloader. Reuse its first-bytes read and extend the read only when the header is inconclusive.
- "Update your app" overlay detection is a visual property of the file's frames, not its bytes. It cannot be checked from the first 2 MB; it is covered by the viewer's existing "not the film" skip (`onSourceUnplayable`) and by a recorded report. Proposed: record the overlay as a reported case, not a byte-level detector.
- "Known fake hash" list: a list would be built from viewer reports stored in `issues:*` and `providerAnalytics`. Not shipped as a static list. Requires D-4.
- Duration: a source under 5 minutes is skipped only when the expected runtime is known and ≥ 20 min (the existing `mediaSanity` rule). A trailer that is the requested film's own trailer is not a fake.
- Discard and take the next source: `playbackSession` already moves on with a reason (`skipSource`, `sourceVerdict`).

**Acceptance:** on a fixture set (HTML answer, sign-in page, a 90-second clip labelled as a film, a real film), the three fake fixtures are skipped before play and the film plays, with zero false skips on the real-film fixture. Tests fail with the checks removed.

### 4.5 Task 2.3: Mid-playback seamless failover

**Proposal:** on a dropped stream (HTTP 500, timeout, EOF), capture `currentTime`, query the next-ranked provider, spool the new stream and seek to `currentTime − 5 s` without closing the player.

**Current state:** `playbackTelemetry.ts` records stalls and ends; `sourceLease.ts` refreshes an expired extension link from the same handle; `playbackSession.ts` moves to the next source on failure; resume uses `resumePoint.ts`.

**Design:**

- Same-source recovery first: retry the same link through `sourceLease` (already built); resume at `currentTime − 5 s` on the same source.
- Next-source recovery second: take the next source from the ranking, but offer it, as the viewer rule requires (no silent switch to a different release). Seeking to `currentTime − 5 s` on a different file is only allowed when `pickSibling` confirms the same film and a comparable runtime (the existing `mediaSanity` check runs before the seek).
- The player does not close; it shows the reason in the existing OSD.

**IPC impact:** none new; `playback:update` snapshots carry `retryingElsewhere` (exists).

**Acceptance (AC-2):** a severed fixture stream recovers within 3 seconds on the same source with no viewer action; a fixture where the same source is gone offers the next source and does not switch silently. Test: the fixture fails with the resume position removed.

### 4.6 Module 2 acceptance (from the proposal)

- AC-1: covered by §4.4 and §4.3.
- AC-2: covered by §4.5.

## 5. Module 3: Lightspeed (offline-first startup)

### 5.1 Goal

Renders the UI, loads the profile and shows the cached library in under 500 ms, independent of the network. Acceptance: AC-1 Home and Library draw under 500 ms with the adapter disabled; AC-2 no "Loading…" spinners on main navigation during cold boot.

### 5.2 Current state

- Datastore is JSON, debounced and atomic (`datastore.ts`, `util/jsonFileStore.ts`), hydrated on first use (rule: stores are not read at construction).
- Provider names load from the archive registry without starting the JVM (`cs3/providerRegistry.ts`).
- Post-window services register with `util/startupQueue.ts`; `startupProfile.ts` records stages and stalls.
- Cache of catalogue rows and page snapshots, stale-while-revalidate (`cs3/catalogueCache.ts`, `cs3/pageSnapshot.ts`).
- Library, history and saved pages draw from disk (`src/utils/savedPage.ts`).

### 5.3 Gap

The proposal's Task 3.1 asks for a SQLite database for UI state. The datastore already gives a local, synchronous-on-first-use read of that state. The real gap is unmeasured: no packaged-app cold-start number with the network off is recorded.

### 5.4 Tasks

| Task | Proposal | Design | Acceptance |
|---|---|---|---|
| 3.1 Local state hydration | SQLite/IndexedDB for watch history, favourites, enabled providers, last category | Step 1 (required): measure what the first paint waits for, using `startupProfile`. Step 2 (only if the measurement says the datastore read is on the critical path): move the hot keys to a dedicated, lazily opened store that keeps the Android key grammar for backup. The storage engine (SQLite via a native module, or a file store) is chosen after a Context7 check and a size test. | Measured first paint under 500 ms, packaged build, network disabled, three runs, median |
| 3.2 Sidecar and extension lazy loading | Defer the JVM until search or playback | Already the behaviour: providers are listed from the registry, the JVM starts on first need. Verify with `startupProfile` that the JVM is not started before first paint; fix only if it is. | Trace shows no `sidecar_start` before first paint |
| 3.3 Aggressive local caching | Metadata, posters, search indices cached; offline browsing and offline download queue | Browsing offline: verify each main-navigation view draws from cache (`catalogueCache`, `pageSnapshot`, library). Posters: the poster cache exists for loaded images; add a disk poster cache only if offline posters are missing in the check. Offline download queue: the queue is already persisted; queueing while offline needs `download:enqueue` to accept it with no network (verify). | Each view listed in the check draws with the network off; no spinner on main navigation |

### 5.5 Acceptance (from the proposal)

- AC-1: §5.4 3.1 measurement, pass/fail at 500 ms.
- AC-2: §5.4 3.3 screen check with network off.

### 5.6 Risks

Moving the datastore is a large change and would touch backup import/export and profile isolation (`profiles/profileKeys.ts`). The design keeps that path closed unless step 1 proves it is needed.

## 6. Module 4: Leviathan (bulk downloader and spooler)

### 6.1 Goal

Hoard whole series in the background, verify integrity, and spool unseekable streams for local playback. Acceptance: AC-1 queues 50 episodes, downloads them concurrently while respecting provider rate limits, and verifies checksums on completion; AC-2 plays unseekable HTTP streams instantly via local background spooling.

### 6.2 Current state

| Need | Built | File |
|---|---|---|
| Batch selection for seasons and series | Built: season, series and hand-picked episodes with per-episode quality | `cs3/batchDownloader.ts`, `src/components/` batch dialog |
| Engines | aria2 (RPC, HTTP fallback), yt-dlp, HTTP | `aria2Engine.ts`, `ytdlpEngine.ts`, `httpDownloader.ts`, `fastDownloader.ts` |
| Resume proof | One 64 KB ranged request: range support, real length, byte identity | `download/resumeWindow.ts`, `download/resumePlan.ts` |
| Attempt tokens | A paused or replaced transfer cannot change the task | `download/attemptTokens.ts` |
| Completion check | File exists, no `.part`, size within 1% | `downloadService.ts` |
| Progress | Smoothed speed; per-file reads for torrents | `download/progressSmoothing.ts` |

### 6.3 Gaps and design

**Task 4.1: Matrix batch selection UI** (proposal: "Season 1–3, 1080p, English audio" in one click). Built in part: season and per-episode quality exist. Add a matrix preset (season range × quality × audio language) that writes the same batch request the dialog builds today. No new engine path. Acceptance: one click queues the 3-season request; the resulting task list matches the dialog's manual selection for the same options.

**Task 4.2: Multi-engine fallback** (yt-dlp for manifests, then aria2 chunks, then Node HTTP). Built: aria2, yt-dlp, HTTP already selectable per source. Design: confirm the order for HLS/DASH manifests (yt-dlp first) and for direct links (aria2 first, HTTP fallback). Rate limit handling: per-provider slot and cooldown apply to downloads too. Acceptance: a fixture where aria2 fails falls back to HTTP and completes with the same verified size.

**Task 4.3: Verified resume and spooling**

- Chunk-hash resume: the proposal asks for chunk hashes. Most providers publish no chunk or file hash, so the design uses: resume proof (§6.2) for identity, and the source's own digest when published (`{ url, sha256 }` pattern used for binaries). Without a digest, the file is verified by size and the probe, and the UI says "size verified, no hash published".
- Interrupted at 99%: resume from the partial with the resume proof. Acceptance: a fixture interrupted at 99% resumes with the proof and completes with no re-download of the first 99%.
- Spool for providers that refuse range requests: a background copy written to the streaming cache alongside playback, released when the stream ends, never counted as a download, and never deleted by cache cleanup while listed (`DownloadService.holdsPath`). Off by default; a setting in Downloads.

**Concurrency and limits (AC-1):** a queue of 50 episodes runs at most N per provider (N from the provider slot table) and at most the global download concurrency. A queued task waits without holding a provider slot.

### 6.4 Acceptance (from the proposal)

- AC-1: 50-episode fixture queue completes with no provider over its cap; each completed file is size-verified and, where a digest is published, hash-verified; a corrupted fixture is rejected and not marked complete.
- AC-2: spooled fixture plays from the start while spooling; after spooling completes, playback continues from the local copy.

## 7. Module 5: Omni (search, subtitles, metadata graph)

### 7.1 Task 5.1: Local full-text search and graph index

**Proposal:** index titles, directors, actors and studios from Wikidata and AniList; "Nolan" surfaces *Inception*, *Oppenheimer* and his filmography in under 50 ms with zero network latency. Acceptance: autocomplete under 50 ms with 10,000+ cached items.

**Current state:** title search over library and history (`src/utils/screenSearch.ts`); entity search for people and companies (`metadata/entitySearch.ts`, paced); filmography (`metadata/filmography.ts`) fetched on demand; catalogue cache (`cs3/catalogueCache.ts`).

**Gap and design:**

- The local index holds only what the app has already fetched: library, history, saved pages, catalogue rows, and credits from filmography lookups the viewer ran. A director the viewer has never opened is not in the index; the proposal's "zero network latency" holds only for those.
- Index build: an in-memory index (token map with prefix lookup) built at startup in the background queue (`startupQueue`), updated on writes. Persisted only if the rebuild measures above 200 ms at 10,000 rows.
- Library choice (SQLite FTS5 or a JS index): decide after a Context7 check and a measured build at 10,000 rows on this machine. No dependency is added by this document.
- Field matching uses the same accent- and punctuation-insensitive matcher as `screenSearch.ts` (one matcher, not two).
- IPC: `search:localSuggest(query)` returns rows synchronously-cached; a four-place change.

**Acceptance:** at 10,000 cached rows, a query returns in under 50 ms (median of 20 runs, measured in the built app); results equal the matcher's answer for the same fixture set (test).

### 7.2 Task 5.2: Visual subtitle direct manipulation (Issue #29)

**Proposal:** drag subtitles to reposition; a slider for A/V delay (e.g. +200 ms) in real time; font size and opacity; settings per episode or global.

**Current state:** timing offset exists (element cues, mpv `sub-delay`); style exists as one record with two renderers (`src/utils/subtitleStyle.ts`); subtitles saved per work (`subtitles/subtitleLibrary.ts`).

**Design:**

- Drag position: stored as a percentage of the video frame, applied to the cue container (element) and mpv `sub-pos`. Reset control.
- Delay slider: reuses the existing offset path; range −5 s to +5 s, step 50 ms, live.
- Font size and opacity: existing style record; two sliders on the existing `ui` controls.
- Persistence: per episode key (media, season, episode) with a global default; stored with the played-source preferences so Resume restores it (`library:updatePlayedSourcePreferences`). Profile-scoped where per-person (`profiles/profileKeys.ts`).
- Controls are placed in the player's existing subtitle menu, not a new panel (AGENTS.md design rule: controls come from `src/components/ui`).

**Acceptance:** +200 ms set with the slider applies immediately (cue time shifts by 200 ms in a test fixture); drag moves the cue container and survives a reopen of the same episode; a global default applies to an episode with no own setting.

### 7.3 Task 5.3: Companion subtitle auto-fetch on download

**Proposal:** when a download is queued, search OpenSubtitles or Addic7ed for the exact hash or release and bundle the `.srt` in the media folder.

**Current state:** keyless OpenSubtitles v3 Stremio addon by IMDb id, converted to WebVTT (`subtitleService.ts`, `subtitles/convert.ts`); saved to `Downloads/CloudStream/Subtitles` (`subtitleLibrary.ts`).

**Design:**

- Same source as today (IMDb-keyed lookup), run when a download completes, into the same saved-subtitle library, not the media folder beside the file (keeps the download folder as the viewer chose it).
- Hash-based matching (OpenSubtitles hash, Addic7ed release names): requires a provider account or API key, and Addic7ed's terms need checking. Requires D-5 before any hash or scraping work.
- The download is never blocked or failed by a subtitle lookup.

**Acceptance:** a completed download with an IMDb id gets a saved subtitle file when the addon has one; a lookup failure leaves the download complete; the saved file appears in the player's subtitle list.

## 8. Build order

Order follows dependency and measured gaps, not the proposal's phase numbers.

1. **Module 2 remaining work** (§4): the Playback PRD v2 Part A lane reading, same-source recovery (§4.5), and the fake-fixture tests (§4.4). Starts with H0 (wrong content auto-played in standard mode), already in ROADMAP.
2. **Module 3 measurement** (§5.4 step 1): packaged-build cold start with network off. Decides whether §5.4 3.1 step 2 happens.
3. **Module 5.2 subtitle controls** (§7.2): UI on existing services, no new dependency.
4. **Module 4.1 and 4.2** (§6.3): matrix preset, engine order and fallback test.
5. **Module 4.3 verification and spooling** (§6.3), after D-4 and D-5.
6. **Module 1** (§3): after D-1, D-2 and D-3; Task 1.3 routing first if approved, since it needs no solver.
7. **Module 5.1 local index** (§7.1), after D-6 (library choice).
8. **Module 5.3 companion subtitles** (§7.3), after D-5.

Each step ships with the test named in its acceptance line and a ROADMAP row.

## 9. Owner decisions

| ID | Question | Affects |
|---|---|---|
| D-1 | Is automated solving of genuine JS challenges in scope (Task 1.1), and under what review (provider terms, legal)? | §3.3 |
| D-2 | Is a per-provider TLS identity option in scope (Task 1.2), and which client is the target? | §3.4 |
| D-3 | Is automatic rotation through a viewer-supplied proxy pool in scope (AC-2), beyond the single proxy routing in §3.5? | §3.5 |
| D-4 | Is a list of known fake-source hashes built from viewer reports wanted, or viewer reports only? | §4.4 |
| D-5 | Are provider accounts or API keys acceptable for hash-based subtitle lookup and Addic7ed? | §6.3, §7.3 |
| D-6 | Local index: SQLite FTS5 or a JS index, decided after the build measurement? | §7.1 |
| D-7 | Confirm 500 ms is measured on the packaged build with network off, three runs, median. | §5.4 |
| D-8 | Confirm Module 2 is delivered through the Playback PRD v2 Part A rather than as a separate module. | §4.3 |

## 10. Verification of this document

- Documentation only. No code, test or application run was performed for this file.
- Existing-code references were checked by file search on 2026-12-17. The "no proxy setting" finding in §3.5 is a search of `desktop/electron` for `setProxy`, `proxyRules` and `socks`, with no matches.
- Acceptance numbers are targets. They are not "tested" until a run produces them.
