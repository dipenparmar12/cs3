# CloudStream 3 Desktop — End-to-End Application Audit Requirements

> **Status 2026-12-17 (Dated audit record).** A repository-wide check found 1 file name(s) here that no longer exist in the code, e.g. `dist-electron/preload.cjs`. The text below is kept as written at its date. See [docs/doc-status-register.md](../doc-status-register.md).

- **Date:** 2026-12-06
- **Tracking Issue:** https://github.com/dipenparmar12/cs3/issues/33 (reconciled with #31, #28, #29, #30, #32)
- **Scope:** Full-application technical, reliability, security, performance, and user experience audit (Electron main process, React 19 renderer, TypeScript, JVM Java 21 sidecar, DEX translation, media/mpv/FFmpeg pipeline, torrents, downloads, extensions, UI/UX, packaging).
- **Primary Source of Truth:** The live codebase (`desktop/`, `sidecar/`, `tools/`). Documentation provides context and intent; if a doc contradicts the code, the code wins and the doc must be corrected.
- **Format:** Execution-ready, text-based Markdown specification (no visuals or mockups).

> **Verification limitation:** This is an execution-ready audit requirements document derived from the repository's current documentation, completed audit records, and source-code structure. The proposed execution order, issue templates, and reporting structure are organizational recommendations.

---

## 0. Mandatory Pre-Audit Reconciliation

Before proposing any change or filing any bug, every coding agent **must** reconcile against existing completed work and open issues so we do not duplicate fixes, regress shipped behavior, or re-open resolved items:

1. **Completed audit fixes (regression checks only unless a new failure is proven):**
   - [`docs/audits/application-reliability-2026-12-06.md`](./application-reliability-2026-12-06.md) — Already implemented and verified:
     - Windows mpv Win32 child HWND + transparent React overlay (`mpvEngine.ts`, `mpvOverlayWindow.ts`, `NativeEngineStage.tsx`, `mpvViewport.ts`)
     - Direct magnet URL preservation & tolerant magnet parsing (`contentService.ts`, `torrent/indexers/base.ts`)
     - Header-bearing direct-stream source ID deduplication (`torrent/indexers/base.ts`)
     - Per-file torrent download pause without interrupting playback (`torrent/torrentEngine.ts`, `downloadService.ts`)
     - External blob subtitle transfer to mpv without premature revocation (`addNativeSubtitle.ts`, `VideoPlayer.tsx`)
     - Download file existence/size reconciliation & restart state recovery (`downloadService.ts`, `download/fileState.ts`)
     - Ignored extension update restore & partial-check reporting (`cs3/extensionUpdater.ts`, `ExtensionUpdates.tsx`)
     - Public repository directory suggestions with 6h cache (`cs3/repositoryDirectory.ts`, `AddRepositoryDialog.tsx`)
     - Private torrent tracker isolation (`torrent/torrentEngine.ts`)
   - [`docs/done/`](../done/) — Shipped PRDs (drop-in `.cs3` compatibility, universal playback engine, multi-engine downloads, security/anti-bot, runtime provisioning, push search/source profiles, custom repos, incognito mode, regional onboarding).
   - [`docs/roadmap/ROADMAP.md`](../roadmap/ROADMAP.md) — Open-work register and already-built partial phases.
2. **Open GitHub issues to reconcile against (do not duplicate):**
   - `#31` — Comprehensive Application Audit, Bug Hunting, Reliability and User Experience Improvements (prior reliability audit & open P1–P3 backlog)
   - `#30` — PRD: Trailer Experience, Source Discovery, Automatic Source Switching, and Saved Source Management
   - `#29` — PRD: Subtitle Module UX & Interactive Controls Redesign
   - `#28` — PRD: Settings Navigation and User Experience Redesign
   - `#32` — Web Server Deployment & Browser-First Architecture (VPS + Supabase Postgres)
3. **Evidence-first rule:** Never file a bug or claim a defect without concrete evidence (file path + line range, reproduction steps or failing test, and observed vs. expected behavior). Investigate beyond the listed checklists whenever a real systemic issue is uncovered.

---

## 1. CloudStream Android Compatibility & Ecosystem Parity

- **Targets:** `sidecar/`, `desktop/electron/cs3/`, `docs/PRD/`, `docs/docs_cs3/`
- **Audit requirements:**
  - Verify `.cs3` drop-in compatibility against upstream CloudStream 3 (v4.8.0+) API contracts (`MainAPI`, `ExtractorApi`, `LoadResponse`, `SearchResponse`, `ExtractorLink`, `SubtitleFile`).
  - Audit Android-only API shims (`Context`, `SharedPreferences`, `WebView`, `Base64`, `Uri`, `Json`, `Coroutines`) for silent no-ops, locale-dependent date parsing failures, or missing stub methods that break community plugins.
  - Check parity gaps where desktop intentionally diverges from Android (e.g., multi-profile source lists, mpv, torrents, incognito) and confirm desktop-specific additions do not break upstream `.cs3` expectations.
  - **Completed modules (regression only):** Core drop-in loader (`31-cs3-dropin-compatibility.md`, `36-enabling-provider-execution.md`).

---

## 2. Java Sidecar, DEX Translation & Runtime Reliability

- **Targets:** `sidecar/`, `desktop/electron/cs3/sidecarSupervisor.ts`, `desktop/electron/cs3/runtimeProvisioner.ts`, `desktop/electron/platform/toolResolver.ts`
- **Audit requirements:**
  - Audit DEX-to-JVM translation edge cases, classloader isolation across plugins, memory leaks on plugin reload/unload, and JVM heap sizing (`cs3/jvmHeap.ts`).
  - Verify RPC two-lane scheduling (`RpcLanes.java`: priority playback/detail lane vs. background search/catalogue lane), queue wait instrumentation (`rpc_queued`), and timeout/cancellation propagation from Electron to JVM.
  - Test sidecar crash recovery, watchdog restarts, orphan JVM cleanup on Electron exit/crash, and startup readiness races.
  - Verify System-First, App-Fallback runtime resolution (`toolResolver.ts`: Java 21+ JPMS modules, Maven, FFmpeg, mpv, `CS3_PREFER_BUNDLED`) including invalid/older system JDK rejection diagnostics.

---

## 3. Repository Discovery & Extension Lifecycle Management

- **Targets:** `desktop/electron/pluginManager.ts`, `desktop/electron/cs3/extensionUpdater.ts`, `desktop/electron/cs3/newExtensions.ts`, `desktop/electron/cs3/repositoryDirectory.ts`, `desktop/src/components/extensions/`
- **Audit requirements:**
  - Audit repository add/remove/refresh flows, malformed manifest handling, HTTP timeout/retry behavior, and offline resilience.
  - Verify extension install, update, rollback, disable, uninstall, and corrupted `.cs3` recovery.
  - **Open backlog check (from `application-reliability-2026-12-06.md`):**
    - Publisher authority divergence during automatic cross-repository updates (`extensionUpdater.ts`).
    - Genuine new extensions marked known before install result completes (`newExtensions.ts`) — ensure failed/discovered/ignored states support deliberate retry.
  - Audit UI clarity in Extensions & Updates panels (progress states, partial check errors, bulk install/update feedback, repository directory suggestions).
  - **Regression only:** Ignored update restore, 6h directory cache.

---

## 4. Individual Provider Integrations & Duplicate Detection

- **Targets:** `desktop/electron/pluginManager.ts`, `desktop/electron/contentService.ts`, `desktop/electron/cs3/providerCooldown.ts`, `desktop/electron/cs3/providerSlots.ts`, `desktop/electron/cs3/providerAnalytics.ts`, `tools/audit/provider-audit.mjs`
- **Audit requirements:**
  - **Open backlog check:** Provider display-name shadowing across repositories/extensions (`pluginManager.ts`) — verify installation-scoped identity vs. display name across routing, preferences, ranking, and durable URLs.
  - Audit duplicate detection between providers exposing the same upstream API or identical streams without discarding legitimate alternative headers/mirrors.
  - Audit per-provider concurrency slots (`providerSlots.ts`), rate-limit/timeout cooldown backoff (`providerCooldown.ts`), and provider analytics accuracy (`providerAnalytics.ts`, `validationCounts.ts`).
  - Verify built-in native providers (`nativeProviders/*`, `ottService`) adhere to the same error classification, cancellation, and ranking contracts as `.cs3` providers.

---

## 5. Search, Metadata, Content Identity & Source Discovery

- **Targets:** `desktop/electron/contentService.ts`, `desktop/electron/sourceCache.ts`, `desktop/electron/metadata/`, `desktop/electron/cs3/providerHitMatch.ts`, `desktop/src/components/search/`
- **Audit requirements:**
  - Audit title identity matching across providers (IMDb/TMDB/AniList IDs, release year, season/episode, sequel numbers, alternate/regional/romaji titles) to prevent wrong-title playback.
  - **Open backlog check:** Opening the same title from a different provider re-running widened discovery (`contentService.ts`, `sourceCache.ts`) — verify safe cache sharing keyed by stable title ID, episode, scope, and provider eligibility.
  - Audit progressive streaming of search results, cancellation on navigation/new query, late-result dropping, and virtualized grid rendering (`SearchView.tsx`, `searchVirtualGrid.ts`).
  - Audit Source Scope / Source Lists (`sourceProfiles.ts`, `sourceScopeModel.ts`) — default profile at launch, language/type filter intent, NSFW filtering, and saved searches.
  - Audit metadata enrichment (`enrichmentService.ts`, Wikidata/TMDB/TVmaze/AniList) for rate limits, 429 cooldowns, stale cache eviction, and people/studio/franchise navigation.

---

## 6. Automatic Source Selection, Switching & Recovery

- **Targets:** `desktop/electron/playbackSession.ts`, `desktop/electron/media/decisionEngine.ts`, `desktop/electron/media/playbackEngine.ts`, `desktop/electron/media/sourceLease.ts`, `desktop/src/components/player/`
- **Audit requirements:**
  - **Open backlog check:** Prepared source marked played too soon (`playbackSession.ts`, `contentService.ts`, `VideoPlayer.tsx`) — unify around one renderer-confirmed decoder/playhead milestone before scoring success or updating UI.
  - Audit automatic failover order, unplayable source tracking, widened search handoff (offer vs. auto-start), and manual source switching mid-playback without losing timestamp or subtitle/audio selection.
  - Audit `SourceLease` refresh on expiring signed URLs (`sourceLease.ts`, `linkOrigins.ts`) across extension links, cached hits, and built-in providers.
  - Audit next-episode continuity, source selection memory, and saved source versioning (`Bookmark.previousPlaybacks`).
  - Audit offline/reconnect behavior (`useOnline.ts`, `VideoPlayer.tsx`) so transient drops pause/hold gracefully rather than skipping through every source.

---

## 7. Player Experience, Multi-Engine Playback & Controls

- **Targets:** `desktop/src/components/VideoPlayer.tsx`, `desktop/src/components/player/`, `desktop/electron/media/mediaProxy.ts`, `desktop/electron/media/mediaTranscoder.ts`, `desktop/electron/media/mpvEngine.ts`, `desktop/electron/media/mpvOverlayWindow.ts`
- **Audit requirements:**
  - Audit routing across all playback tiers (`DIRECT`, `HLS`, `DASH/Shaka`, `REMUX`, `FULL_TRANSCODE`, `MPV`) ensuring unsupported codecs (AC-3/DTS/HEVC 10-bit/MKV) never route to broken `<video>` direct playback and DRM never routes to FFmpeg.
  - Audit Windows embedded mpv child HWND + transparent overlay (`mpvOverlayWindow.ts`, `mpvViewport.ts`) under mixed-DPI monitors, window resize, minimize/restore, fullscreen toggle, mini-player transitions, and modal layering; verify macOS/Linux standalone fallback parity.
  - Audit player UI/UX: seekbar buffer-ahead & single seek preview, keyboard shortcuts, OSD feedback, source panel fold persistence (`sourceGroupFold.ts`), playback info/diagnostics panel, and trailer player consistency (`TrailerPopup.tsx`, reconcile with `#30`).
  - Audit `MediaProxy` header forwarding, range requests, seek abort cleanup, and non-media response detection (`nonMediaResponse.ts`).

---

## 8. Torrent Streaming, Downloads & Network Resilience

- **Targets:** `desktop/electron/torrent/`, `desktop/electron/downloadService.ts`, `desktop/electron/download/`, `desktop/electron/aria2Engine.ts`, `desktop/electron/ytdlpEngine.ts`, `desktop/electron/networkResilience.ts`, `desktop/src/components/DownloadCenter.tsx`
- **Audit requirements:**
  - **Open backlog checks:**
    - Torrent deduplication merging different files in a season pack by infoHash alone (`torrent/ranker.ts`, `contentService.ts`).
    - Shared stall clock across different files of the same infoHash when streaming one episode and downloading another (`torrent/torrentEngine.ts`, `downloadService.ts`).
    - Offline-to-online recovery across active streams, torrents (12s no-peer bail / 25s metadata ceiling), downloads, metadata, subtitles, and repository sync (`networkResilience.ts`).
    - Deferred: explicit "Locate file" action for moved downloads (`download/fileState.ts`, `resumePlan.ts`).
  - Audit sparse piece storage (`sparseStore.ts`, `piecePlan.ts`), read-ahead caps, disk-full error handling, `.torrent` export, and magnet/history resumption (`torrent://`).
  - Audit multi-engine downloads (HTTP `FastChunkDownloader`, `aria2`, `yt-dlp`, WebTorrent): progress smoothing, per-attempt cancellation tokens (`attemptTokens.ts`), batch TV series/season downloads, speed limits, and verified resume integrity.
  - **Regression only:** Per-file pause isolation, private torrent tracker isolation, direct magnet cleanup, file existence check on restart.

---

## 9. Subtitles, Audio Tracks & Language Preferences

- **Targets:** `desktop/electron/subtitles/`, `desktop/src/components/player/SubtitlePanel.tsx`, `desktop/src/components/player/addNativeSubtitle.ts`, `desktop/electron/media/audioTrackSwitch.ts`
- **Audit requirements:**
  - Audit embedded, sidecar-provided, external file, and online subtitle discovery/matching (encoding detection via `chardet`, SRT/ASS/VTT conversion, timing offset/sync, styling preferences, RTL/non-Latin rendering).
  - Audit subtitle handoff across `<video>`, `hls.js`, `shaka-player`, FFmpeg transcode, and `mpv` (including rapid switching and source failover).
  - Audit multi-audio track enumeration and live switching in HTML5 (`AudioVideoTracks`), remux (`preferredAudioIndex`), DASH/Shaka, and `mpv`, plus `ExtractorLink.audioTracks` handling.
  - Audit global & per-profile preferred audio/subtitle language defaults and reconcile UX improvements with open issue `#29`.
  - **Regression only:** External blob subtitle text transfer to mpv.

---

## 10. Internal Architecture, IPC Surface & Application State

- **Targets:** `desktop/electron/main.ts`, `desktop/electron/preload.ts`, `desktop/electron/ipc*`, `desktop/src/`
- **Audit requirements:**
  - Audit the IPC contract (~387 channels in `preload.ts`, `ipc` test suite) for orphan handlers, mismatched payload types, unhandled rejections, and missing cancellation tokens.
  - Audit renderer data-fetching & state synchronization (`desktop/src/`, reconcile with `2026-10-Renderer-Data-Layer-and-Fetch-Patterns.md`): stale async responses after navigation, duplicate `useEffect` fetches, listener leaks on unmount, and global vs. session-scoped snapshots.
  - Audit module boundaries and dead code using `.agents/skills/cs3-architecture-simplifier/SKILL.md` criteria (no stale-runtime shadowing, no `Object`-widening, no URL-sniffing heuristics, no silent early returns).

---

## 11. Library, History, Caching, Persistence, Profiles & Backup

- **Targets:** `desktop/electron/datastore.ts`, `desktop/electron/profiles/`, `desktop/electron/storage/`, `desktop/electron/cs3/bookmarkStore.ts`, `desktop/electron/cs3/privacyMode.ts`, `desktop/src/components/library/`, `desktop/src/components/profiles/`
- **Audit requirements:**
  - Audit atomic persistence (`datastore.ts` coalesced temp-write + rename) under rapid updates, concurrent profile switches, and abrupt crashes/power loss.
  - Audit multi-profile isolation (bookmarks, watch history, resume points, provider attempts, source lists, settings) and **Incognito mode** guarantees (zero disk writes to history, attempts, search history, or resume points).
  - Audit cache eviction, size caps, stale invalidation, and disk cleanup (`sourceCache.ts`, thumbnail/metadata caches, temp download/transcode artifacts).
  - Audit backup/export and restore flows (schema versioning, partial-restore safety, sensitive data handling).

---

## 12. Security, Privacy & Extension Trust

- **Targets:** `desktop/electron/security/`, `desktop/electron/preload.ts`, `desktop/electron/main.ts`, `desktop/electron/media/mediaProxy.ts`, `desktop/electron/cs3/webViewHost.ts`, `desktop/electron/cs3/extensionUpdater.ts`
- **Audit requirements:**
  - Verify Electron hardening: sandboxed preload (`dist-electron/preload.cjs`), `contextIsolation: true`, `nodeIntegration: false`, strict CSP, external URL allow-listing (`shell.openExternal`), and navigation/new-window blocking.
  - Audit `MediaProxy` loopback binding, token/origin protection, SSRF exposure, and header/cookie leakage across domains.
  - Audit extension supply-chain & trust boundaries: hash verification, rollback integrity, publisher-switch warnings, and NSFW privacy/blur/lock protections (`2026-10-Comprehensive NSFW Content Privacy and Visibility Protection.md`).
  - Audit secret/credential handling in logs, diagnostic exports, and crash reports (no cookies, auth tokens, or private passkeys leaked into logs).

---

## 13. Screen-by-Screen UI, UX, Panels, Settings & Accessibility

- **Targets:** `desktop/src/views/`, `desktop/src/components/` (`home`, `search`, `detail`, `library`, `player`, `downloads`, `extensions`, `profiles`, `regions`, `settings`, `ui`), `docs/agents/design-system.md`
- **Audit requirements:**
  - Audit every primary screen and panel end-to-end: **Home**, **Search**, **Details**, **Player** (Source, Subtitle, Audio, Downloads, Info panels), **Library**, **History**, **Torrent**, **Downloads**, **Extensions & Updates**, **Profiles**, and **Settings** (reconcile with `#28`).
  - **Open backlog checks:**
    - Terminology standardization across views: **Source** (playable option), **Provider** (service), **Extension** (installable code), **Repository** (catalogue); unify Downloads vs. Player Downloads status labels (`Waiting/Reconnecting` vs. `Queued/Refreshing Expired Link`).
    - Shared control consistency (`src/components/ui`) across player and download rows.
  - Audit keyboard navigation, focus traps/restoration in dialogs & menus, Esc handling, screen-reader labels/ARIA live regions, empty/loading/error states, and responsive behavior at narrow window widths.

---

## 14. Performance, Resource Utilization & Application Stability

- **Targets:** `desktop/electron/main.ts`, `desktop/src/`, `sidecar/`, `desktop/scripts/`
- **Audit requirements:**
  - Establish repeatable baselines for cold & warm startup, renderer mount/paint, sidecar readiness, torrent engine warm-up, search input latency, and large-list scroll frame times (1,000+ search/library items).
  - Profile CPU, RAM, file descriptor, and GPU usage during idle, active search fan-out, 1080p/4K playback (HTML5, FFmpeg, mpv), active downloads, and long-running/overnight sessions (sleep/wake recovery).
  - Audit frontend bundle sizes and lazy-loading splits for heavy modules (`shaka-player`, `hls.js`, settings/devtools panels).

---

## 15. Diagnostics, Debugging, Packaging & Release Engineering

- **Targets:** `desktop/electron/logging/`, `desktop/electron/cs3/diagnostics.ts`, `desktop/electron/appUpdate/`, `tools/package/`, `tools/audit/`, `.github/workflows/`
- **Audit requirements:**
  - Audit structured logging, log rotation, diagnostic bundle export, and user-facing error advice (`cs3/runtimeAdvice.ts` — never point a user to a fix that cannot resolve the gap).
  - Audit packaging scripts (`build-installer.mjs`, `build-runtime.mjs`, `build-media-runtime.mjs`, `verify-package.mjs`, `smoke-package.mjs`, `--slim` mode) across Windows, macOS, and Linux, including jlink module completeness (`jdk.crypto.ec`, `jdk.unsupported`, `jdk.localedata`, `java.sql`) and font/offline asset checks.
  - Audit in-app update verification (`SHA256SUMS.txt` digest check, stable vs. beta channel tag parsing, unsigned preview handling).

---

## 16. Cross-Module Bug Hunting & Edge-Case Discovery

Coding agents must actively test **seams between modules**, where single-unit tests pass but real journeys fail:
- **Search → Detail → Play → Failover → Bookmark → Restart → Resume** (including provider rename/disable between sessions).
- **Concurrent Torrent Stream + Season Pack Download + Pause/Resume + Disk Full + Offline/Online** on the same infoHash.
- **Profile Switch / Incognito Toggle mid-search or mid-playback** (verify no state cross-contamination or stray writes).
- **Extension Update / Uninstall while provider is actively resolving links or playing** (verify clean cancellation and no stale classloader crash).
- **Rapid Player Replacement / Episode Next / Fullscreen + DPI change** across HTML5, FFmpeg transcode, and Windows embedded mpv.
- **Unicode, RTL, special characters, malformed URLs/magnets, empty/null provider responses, and 429/5xx bursts**.

---

## 17. Methodology, Independent Review, Roadmap & Reporting Templates

### 17.1 Execution Methodology
1. **Reconcile first:** Check `application-reliability-2026-12-06.md`, `ROADMAP.md`, `docs/done/`, and open GitHub issues (`#28`–`#32`) before filing or editing.
2. **Code-as-truth inspection:** Trace the full path (Renderer → Preload/IPC → Main Service → Sidecar/Media/Disk) and verify with targeted tests or live runs.
3. **Minimal, root-cause fixes:** Reuse existing modules; avoid parallel abstractions; every bug fix must include a regression test verified to **fail with the bug restored**.
4. **Independent review:** Before merging any batch, review against `.agents/skills/cs3-architecture-simplifier/SKILL.md` and run `tsc -b`, `bun run test --fast`, relevant impure/real-binary suites (`pipeline`, `native`), and `mvn test` in `sidecar/`.
5. **Honest verification reporting:** Explicitly separate what was **typechecked**, **unit-tested**, **integration-tested**, and **verified in the running packaged app**.

### 17.2 Prioritized Execution Roadmap

| Priority | Category | Focus Areas |
|---|---|---|
| **P0** | Critical failures, data loss, security | Preload/IPC security, Incognito write leaks, datastore corruption, crash/orphan-process bugs |
| **P1** | Playback, discovery & core reliability | Unify playback confirmation milestone, torrent season-pack dedup & per-file stall clock, provider identity shadowing, publisher update trust, offline→online recovery |
| **P2** | State consistency & major UX | Cross-provider discovery cache sharing, failed new-extension retry state, moved-download reattach, unified Source/Provider/Extension/Repository & download terminology |
| **P3** | Performance, UI polish & accessibility | Startup/memory/overnight profiling, shared `ui/` control alignment across Player/Downloads, full-screen keyboard/ARIA/theme pass |
| **P4** | Refinements & enhancements | Deferred optimizations, non-blocking ergonomic improvements |

### 17.3 Standardized Audit Finding & Issue Template

Every reported finding must use this structure:

```markdown
### [P0|P1|P2|P3|P4] <Short descriptive title>

- **Status:** Confirmed by code | Reproduced live | Risk | Needs profiling | Regression
- **Area:** <Section 1–16>
- **Reconciliation:** Checked against `application-reliability-2026-12-06.md`, `ROADMAP.md`, and issues #28–#32 (new / extends #XX).
- **Affected files:** `path/to/file.ts#L10-L40`
- **Observed behavior:** What the code/app currently does.
- **Expected behavior:** What it should do.
- **Root cause & evidence:** Exact code path, log excerpt, or failing test.
- **User impact:** Who is affected and how severely.
- **Proposed fix:** Minimal root-cause change reusing existing modules.
- **Regression test & verification plan:** How to prove the test fails before the fix and passes after.
```

### 17.4 Consolidated Audit Run Report Template

```markdown
# Audit Batch Report — <YYYY-MM-DD> (<Areas Covered>)

## 1. Reconciliation Summary
- Previously completed items regression-checked: ...
- Existing issues updated/closed: ...

## 2. New Confirmed Findings (by Priority)
| ID | Priority | Area | Summary | Evidence | Status |
|---|---|---|---|---|---|

## 3. Implemented Fixes & Verification
- Commands run: `tsc -b`, `bun run test --fast`, `mvn test`, live/e2e harnesses.
- Mutation/regression checks (confirmed failing before fix): ...

## 4. Remaining Gaps, Deferred Items & Live-App Checks Needed
- ...
```
