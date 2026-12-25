# Full-app audit register

> **Status 2026-12-17 (Plan or proposal; not a statement of current code).** A repository-wide check found 2 file name(s) here that no longer exist in the code, e.g. `cs3_datastore.json`, `.info.json`. The text below is kept as written at its date. See [docs/doc-status-register.md](../doc-status-register.md).

**Audited revision:** `4ffee59`; fixed through `c8e756f` (§6) · **Passes:** 2026-12-05 (desk review), 2026-12-09 (evidence pass, area-by-area sweep, then the fix pass recorded in §6) · **Scope:** the whole desktop app, its Java sidecar, the Android-compatibility layer, extensions, sources, build and docs.

This is the one consolidated audit file asked for by the comprehensive audit PRD (§34). It holds the inventory, coverage register, findings, backlog, fixes, test and performance results, decisions and remaining issues. Status of PRDs stays in [`ROADMAP.md`](./ROADMAP.md); domain rules stay in `AGENTS.md` and `docs/agents/`. Older lists it supersedes or links: [`product-hardening-backlog.md`](./product-hardening-backlog.md) (2026-08), [`../audits/2026-10-14-codebase-audit.md`](../audits/2026-10-14-codebase-audit.md).

---

## 0. How to read this

**Classification** (PRD §28): Confirmed Bug · Reliability · Security · Data Integrity · Performance · UX · UI Inconsistency · Architecture · Tech Debt · Test Gap · Documentation · Potential Risk · Enhancement · External Limitation.

**Priority** (PRD §29): **P0** data loss, serious security, crash · **P1** major failure, serious reliability or performance · **P2** incorrect behaviour, recoverable failure, real usability problem · **P3** minor inconsistency, maintainability · **P4** optional.

**Status** (PRD §30): Confirmed · Investigating · In Progress · Resolved · Verified · Deferred · Blocked · Rejected.

**Evidence** (every finding carries one):

| Mark | Meaning |
|---|---|
| **RUN** | Reproduced, measured, or shown by a test that fails without the fix. |
| **READ** | Shown by the code at a named line; the failure follows from it, but it was not run. |
| **DOC** | Recorded in an earlier PRD, field note or audit; not re-checked in this pass. |
| **RISK** | Plausible, needs a measurement. Never reported as a bug. |

"Resolved" means changed and tested at the level stated. "Verified" means the original symptom was shown not to recur. **§6 holds the current status of every finding**; the status line inside a finding is the one it was filed with.

---

## 1. Baseline (Phase 1)

Run on Windows 11, Node 24.22.3, Bun 1.3.14, JDK 21.0.2, Maven 3.9.6, in a clean worktree at `4ffee59`.

| Check | Result |
|---|---|
| `bun install --frozen-lockfile` | **Failed**: `node-datachannel`'s install script (`prebuild-install -r napi`, then a source build) exited 2. Worked around with `--ignore-scripts` and the main checkout's built `.node`. See AUDIT-0016. |
| `tsc -b` | Exit 0, 31 s. |
| `oxlint` | 31 warnings, 0 errors: 21 `only-export-components`, 8 `exhaustive-deps`, 1 `no-control-regex` (`main.ts:5400`), 1 `no-unsafe-optional-chaining` (a test). |
| `bun run test --fast` | 208 of 208 suites pass, 84 s. After this pass's fixes: 209 of 209. |
| `mvn -o test` (sidecar) | 56 tests, 0 failures, 0 errors. |
| `bun audit` | 113 advisories: 1 critical, 63 high, 38 moderate, 11 low (most in build tooling). Runtime-relevant ones in AUDIT-0010. |
| Not run | The app itself (no Electron binary in the worktree), the e2e harnesses, the provider audit, slow suites, packaging. |

---

## 2. Application inventory

Counted at `4ffee59`. The architecture map is `AGENTS.md` §2–§4; this table only sizes it.

| Part | Size | Notes |
|---|---|---|
| Main process (`desktop/electron`) | 215 files, 85,744 lines | `main.ts` alone is 7,919 lines with 382 `ipcMain.handle` calls. |
| Renderer (`desktop/src`) | 273 files, 76,230 lines | `VideoPlayer.tsx` 6,701 lines; `DetailView.tsx` 2,720; `App.tsx` 2,885. |
| Tests | 211 `*.test.mts` files; 8 Java test classes | Pure decision logic is well covered; React components have no test harness. |
| Sidecar (`sidecar/src/main`) | 77 Java files | Runs `.cs3` extensions; DEX→JVM translation; Android shims. |
| Dependencies | 13 runtime, 12 dev | One unused (AUDIT-0017). |
| Persistent stores | Datastore (`cs3_datastore.json`), 12 `JsonFileStore` files, logs, caches | Ownership rules in `AGENTS.md` §12 and `storage/appStorage.ts`. |
| Engines | `<video>`/hls.js/Shaka, ffmpeg conversion, mpv (separate window), WebTorrent, aria2, yt-dlp | `AGENTS.md` §6–8. |

---

## 3. Coverage register (PRD §31)

Updated after the second sweep (§4b). "Static" means the code was read at its decision points; nothing here was run in the app.

| Area | Status | What was checked | Findings | Not covered |
|---|---|---|---|---|
| Downloads and file system | Static, complete | Whole state machine, row actions, restore | 0005, 0018–0023 | Removable drives and moves not reproduced |
| Persistence, backups, shutdown | Static + unit | Every store's load and write, quit order, restore and undo | 0003, 0004 | Power loss not reproduced |
| Profiles, privacy, incognito | Static, complete | Lock, attempts, privacy mode, logger, PRD-52 | 0001, 0002, 0024–0026 | Not run in the app |
| Search, discovery, recovery | Static, partial | Cache path, failover bounds, cancellation, name clashes | 0027, 0028 | Matching quality (S-02) needs real answers |
| Torrents and network | Static, partial | Client settings, stall rule, failure taxonomy, cooldown | 0029 | Start-up speed vs a reference client (T-P-01) |
| Extensions and sidecar | Static + tests | Install integrity, sandbox, stdout guard, reflection, 56 Java tests | 0030, 0031 | Provider audit not re-run |
| Playback and local servers | Static, partial | Four loopback servers, WebTorrent server source, history effect | 0007, 0011 (rejected), 0032 | Multi-audio, lease refresh, subtitles not run |
| Security boundary | Static, complete | Windows, navigation, open-external, CSP, permissions, IPC wrapper | 0033, 0034 | No penetration test |
| Dependencies | Run | `bun audit`, unused imports | 0010, 0017 | Upgrades need network |
| Error handling and diagnostics | Static + tests | Error idiom, swallowed errors, log rotation | 0006, 0012 | Log volume not measured |
| Performance | Static | Persistence cost during downloads; earlier measurements | 0020 | Start-up, memory, soak not measured |
| Caching | Static | Store inventory, flush coverage, incognito gating | 0027 | Hit rates not measured |
| Interface and design system | Counts + static | Buttons, styles, colours, row actions | 0008, 0035 | No visual review |
| Accessibility | Scans | Mouse-only targets, hover-only reveals, labels, motion, focus | 0009 | No screen reader or contrast run |
| Wording | Partial | Two components; terminology table | 0036 | No full string inventory |
| Configuration | Partial | Literal setting keys | — | Keys behind constants |
| Code maintainability | Static | Lint, sizes, TODOs (2), `any` (41) | 0014 | — |
| Testing | Run | Fast suites, sidecar tests, component seams | 0015, 0026 | Slow suites and e2e |
| Build and distribution | Run (install) | Fresh worktree | 0016 | Packaging not run |
| Documentation | Static | Counts, PRD-52 filing | 0013 | — |

**Totals:** 36 findings (AUDIT-0001…0036): 1 P0, 9 P1, 11 P2, 12 P3, 2 P4, and 1 rejected (AUDIT-0011). 5 resolved in code during the first sweep (0001, 0003, 0004, 0006, and the message half of 0005); none verified in the running app.

---

## 4. Findings register

New findings use the PRD §30 template, condensed. Items carried from the 2026-12-05 desk pass are in §5 with their old IDs.

### AUDIT-0001 · Lock screen: "Open" did nothing for an unprotected profile

- **Class / Priority / Status:** Confirmed Bug · P1 · Resolved (code, not run in the app)
- **Where:** `src/components/profiles/ProfileRoot.tsx` `ProfileLockScreen.open`; introduced by `afb30af` (2026-11-11).
- **Current:** `open` began with `if (!withSecret) return;`. The Open button of an unprotected profile calls `open(id)` with no secret, so it returned at once. On a gated launch the viewer could reach a locked profile only.
- **Expected:** Open switches to the unprotected profile (`AGENTS.md` §4.4: "on an unprotected profile chosen on the lock screen, the Open button has focus").
- **Evidence:** READ. Every locked path (Unlock submit, PIN auto-submit) already checks for a secret before calling `open`.
- **Fix:** Guard removed; `lastFailedAttempt` takes `withSecret ?? null`.
- **Regression risk:** A locked call without a secret now reaches `verify('')` and counts one failed attempt; no caller does that.
- **Verification:** `tsc -b` clean, lint unchanged (31). React components have no test harness here, so there is no automated regression test. Manual check needed: gated launch → pick an unprotected profile → Open.

### AUDIT-0002 · PIN auto-unlock makes 6-digit PINs fail once and 7+-digit numeric PINs impossible to type

- **Class / Priority / Status:** Confirmed Bug · P1 · Resolved (D-7 decided: silent auto-attempts, option b)
- **Where:** `ProfileRoot.tsx` (lock screen) and `ProfilesDialog.tsx:312` (unlock dialog); `244e0f5`, `afb30af`.
- **Current:** Any secret that reaches exactly 4 or 6 digits is submitted automatically. A failure clears the field and records the attempt. Typing the PIN `123456`: `1234` is submitted and fails, the field clears; the second try skips `1234` (it equals the last failure) and unlocks at 6. Typing `12345678`: fails at `1234`, then at `123456`, then at `1234` again, for ever. Each failure counts toward the 60 free attempts (`userProfiles.ts:93`), after which unlocking is throttled. Pasting the whole PIN works.
- **Expected:** Any PIN or password from 1 to 128 characters can be typed (`AGENTS.md` §12).
- **Evidence:** READ, traced step by step through both effects and `userProfiles.ts:390–405`.
- **Root cause:** The renderer cannot know the stored PIN's length, so it guesses at 4 and 6.
- **Options:** (a) Store the PIN length when the lock is set or next verified, and auto-submit only at that length (Windows Hello does this; it discloses the length on the lock screen). (b) Keep guessing, but make a failed auto-submit silent: keep the typed text, no error, no shake; only Enter or Unlock shows the error. No disclosure, but a mistyped 4-digit PIN gets no feedback until Enter. (c) Remove auto-submit.
- **Regression risk:** (a) changes the stored profile record; (b) changes the feedback built in `afb30af`.

### AUDIT-0003 · A damaged datastore file was overwritten with an empty one

- **Class / Priority / Status:** Data Integrity · P0 · Resolved (unit-tested)
- **Where:** `electron/datastore.ts` `loadFromFile`.
- **Current (before):** If `cs3_datastore.json` failed to parse (truncated, or zero-filled after a power cut), the app logged to the console and started empty. The next debounced save, 250 ms after any setting change, replaced the damaged file. Library, history, settings, profiles and every other datastore key were lost, including the bytes someone could have repaired.
- **Expected:** Starting empty is acceptable; destroying the only copy is not.
- **Evidence:** READ for the overwrite; RUN for the fix (below).
- **Fix:** `readJsonOrSetAside` (`electron/util/jsonFileStore.ts`) renames an unparseable file to `<name>.corrupt-<time>` before the caller starts empty. A missing file is still the first run.
- **Test:** `electron/util/jsonFileStore.test.mts` (5 cases: damaged, empty, absent, good, flush). Fails when the rename is removed (checked).
- **Remaining:** The viewer is not told; the message goes to the console only. Writes do not `fsync` before the rename, so a power cut can still produce the damaged file in the first place. Both are follow-ups (AUDIT-0003a, P2).

### AUDIT-0004 · Saved searches and page snapshots were written in place

- **Class / Priority / Status:** Data Integrity · P1 · Resolved (unit-tested for behaviour, atomicity by reading)
- **Where:** `electron/util/jsonFileStore.ts` `writeNow`.
- **Current (before):** `writeFileSync` straight onto the target. A crash mid-write truncated it, and `load()` then returned `null`: the store started empty. The class comment calls these "caches and exhaust", but `savedSearches.ts` (results the viewer chose to keep) and `pageSnapshot.ts` (what saved pages open from) are not caches.
- **Fix:** Temp file plus rename, the same pattern as the datastore.
- **Test:** The flush case checks content and that no temp file remains. A test cannot simulate the crash, so atomicity is verified by reading only.

### AUDIT-0005 · A deleted download still shows as playable and fails with a raw `ENOENT`

- **Class / Priority / Status:** Confirmed Bug · P2 · Partly resolved
- **Where:** `downloadService.getTasks` (no disk check); `DownloadCenter.tsx:362` (Play shown for every `Completed`); `main.ts` `download:getPlayableUrl`.
- **Current:** A file deleted or moved outside the app keeps its "Completed" row and Play button. Play showed `ENOENT: no such file or directory, stat '…'`. `download:request` already restarts such a task (`downloadService.ts:485`), but only from the title's page.
- **Fix in this pass:** Play now answers in words: the file was moved or deleted, download it again or remove it from the list.
- **Still open:** The row should say the file is missing and offer Download again and Remove, checking the disk when the list is opened, not on every progress push. This is a UI change (AUDIT-0005a, P2).
- **Evidence:** READ; the message change was typechecked, not run.

### AUDIT-0006 · `describeError` rule broken in 9 places

- **Class / Priority / Status:** Tech Debt (diagnostics) · P3 · Resolved
- **Where:** `appUpdateService.ts` (2), `backupSections.ts` (2), `clearance.ts`, `clearanceRelay.ts`, `ottService.ts`, `smokeTest.ts`, `TrailerResults.tsx`.
- **Current (before):** `error instanceof Error ? error.message : String(error)`, which `AGENTS.md` §12 bans because Node puts the real network cause in `error.cause` and this prints `fetch failed`. Update checks, backup restores of repositories, clearance solves and OTT availability reported the network family as one phrase.
- **Fix:** `describeError` at each site. `tsc -b`, the fast suites and the clearance tests pass.
- **Prevention:** A lint-style test that fails on the idiom would stop it returning (AUDIT-0006a, P3).

### AUDIT-0007 · mpv still opens its own window; the embedding parameter is unused

- **Class / Priority / Status:** Architecture / Enhancement · P1 (by the earlier brief) · Blocked on D-1
- **Where:** `mpvEngine.ts:759` passes `--wid=<handle>` when `MpvOpenRequest.windowHandle` is set (`src/types/mpv.ts:128`); no caller sets it.
- **Current:** mpv renders in a separate window (`docs/roadmap/support_libmpv.md`, option B not built).
- **Note:** `--wid` with the Electron window's native handle is the cheapest embedding to try on Windows; mpv then owns a rectangle the app must keep in step on resize, fullscreen and minimise. It needs a spike before a decision.

### AUDIT-0008 · Design-system drift is large and measurable

- **Class / Priority / Status:** UI Inconsistency · P3 · Confirmed
- **Evidence (RUN, counts):** 624 raw `<button>` vs 150 shared `<Button>`; 271 private `btn` class uses (most in `HistoryView` 17, `UnifiedComponentManager` 14, `BackupPanel` 13, `SourceScopeDialog` 13); 446 inline `style={{…}}`; 306 hex colours in `.tsx`.
- **Rule broken:** `AGENTS.md` §12, "Controls come from `src/components/ui`".
- **Proposal:** Keep the existing rule, migrate a file when it is next changed, and add the counts to `design-system.md` so drift is visible. No bulk rewrite.

### AUDIT-0009 · Keyboard and colour-only gaps in History, Library and the mini player

- **Class / Priority / Status:** UX (accessibility) · P2 · Confirmed
- **Evidence (READ):** History's selection marks are `<div onClick>` with no role, key handler or focus (`HistoryView.tsx:817`, `:1296`) and show selection by colour `#60a5fa`; 38 mouse-only click targets in total (some are dialog backdrops, which are fine). The mini player's top bar and controls appear on `:hover` only (`sources.css:1271`), with no `:focus-within` equivalent; 14 such hover-only reveals in all.
- **Proposal:** Use the shared `Checkbox` for selection; add `:focus-within` beside each hover reveal.

### AUDIT-0010 · Runtime dependencies with published advisories

- **Class / Priority / Status:** Security · P1 · Confirmed, upgrade not done
- **Evidence (RUN, `bun audit`):** `electron` 43.4.0 is below 43.4.1 (4 high, 1 moderate: sandbox inheritance for opened windows, cross-origin reads via file/http protocol handlers, preload code-cache poisoning, `<webview>` worker Node integration). `ws` (direct) below 8.23.0 (high, pong memory exhaustion). `fast-xml-parser` (direct) ≤ 5.11.2 (moderate, ReDoS on hostile XML: torrent RSS indexers parse untrusted XML). `ip` and `ip-address` via `webtorrent` (SSRF categorisation). `cross-spawn` critical via build tooling and `webtorrent › nat-api › default-gateway › execa` (command injection when spawning batch files on Windows; the runtime path spawns fixed system commands).
- **Proposal:** Patch-level bumps of `electron`, `ws` and `fast-xml-parser`, then the release smoke run. Not done here: it needs network access and a lockfile change you should review.

### AUDIT-0011 · Stale-closure warnings on the history record and download task

- **Class / Priority / Status:** Potential Risk · P3 · **Rejected** after the second sweep (Area 7)
- **Where:** `DetailView.tsx:1566` and `:1700` (`mediaItem.originalTitle`, `provenance.*` missing from deps); `VideoPlayer.tsx:1969` (15 missing deps in the history-record effect).
- **Risk:** A download or session started after the provenance changes on the same page could record the earlier provider. Not shown to happen; needs a reproduction before any change.

### AUDIT-0012 · Silent swallows in recovery paths

- **Class / Priority / Status:** Potential Risk · P3 · Investigating
- **Evidence:** 25 empty `catch {}` and 63 `.catch(() => {})`. Most are cleanup (unlinking temp files) and correct. Worth a look: `downloadService.ts:1238` (a source-cache write after a refresh), `App.tsx:2086` (history event on download start), `privacyMode.ts:172` (a session clearer that throws leaves data behind silently).

### AUDIT-0013 · Documented counts have drifted

- **Class / Priority / Status:** Documentation · P3 · Confirmed
- **Evidence:** `AGENTS.md` says 373 `ipcMain.handle` calls (§4) and "~580 cases across 42 suites" / "120 suites" (§3.1); the code has 382 calls and 209 suites. `AGENTS.md` itself says not to trust its counts; the IPC figure should be recounted when the next channel lands.

### AUDIT-0014 · `main.ts` and `VideoPlayer.tsx` carry too much

- **Class / Priority / Status:** Architecture · P3 · Confirmed (size), no rewrite proposed
- **Evidence:** 7,919 and 6,701 lines. Both are where most recent regressions in this register live (AUDIT-0005, -0011).
- **Proposal:** No split for its own sake (`AGENTS.md` §14.1 explains why the last `ipc/*` split was refused). Extract a pure module when a change needs a test, as `audioTrackSwitch.ts` and `playbackRecovery.ts` already were.

### AUDIT-0015 · No test harness for React components

- **Class / Priority / Status:** Test Gap · P2 · Confirmed
- **Evidence:** AUDIT-0001 and -0002 are logic inside components; neither could get an automated regression test. The repo's pattern is to move the decision into a pure `*.ts` beside the component and test that.
- **Proposal:** For the PIN rule, put "should this secret auto-submit?" in a pure function with tests when D-7 is decided.

### AUDIT-0016 · A fresh worktree cannot install dependencies

- **Class / Priority / Status:** Build · P2 · Confirmed (RUN)
- **Evidence:** `bun install --frozen-lockfile` failed in `node-datachannel`'s install script under Node 24.22.3 (prebuilt download, then source build). Cause not established (network, or no prebuild for this ABI). `bun run setup` (`doctor.mjs --fix`) was not tried.
- **Proposal:** Run `bun run setup` in a fresh clone; if it fails the same way, have `doctor.mjs` name this failure and its fix.

### AUDIT-0017 · `parse-torrent` is a direct dependency nothing imports

- **Class / Priority / Status:** Tech Debt · P4 · Confirmed (RUN, import scan)
- **Note:** `webtorrent` still pulls it in. Removing it shortens the dependency list only; do it with the next dependency change.

---

## 4b. Area-by-area review (2026-12-09, second sweep)

Each area below was read end to end at its decision points. No code was changed in this sweep; fixes wait for the fix phase (§14).

### Area 1 · Downloads and file-system consistency

Read: `electron/downloadService.ts` (whole state machine), `DownloadCenter.tsx` row actions, `download/restoredTask.ts`.

**AUDIT-0018 · A download caught mid-refresh is stuck after a restart** — Confirmed Bug · P2 · READ
- `loadQueueFromStorage` (`downloadService.ts:167`) resets only `Downloading` and `Queued` to `Paused`. A task saved as `Retrying` or `RefreshingSource` keeps that state with nothing running.
- `resume()` accepts only `Paused` and `Failed` (`:1323`); `request()` answers "Already downloading this source" (`:467`); the row shows neither Pause nor Resume for those states (`DownloadCenter.tsx:117–119`). Only Remove works.
- Fix: treat `Retrying` and `RefreshingSource` like `Downloading` on load. One line; a pure test can cover the load rule.

**AUDIT-0019 · Pause or Remove during a source refresh is undone, and a removed download can keep running unseen** — Confirmed Bug · P1 · READ
- `markFailed` (`:1160`) awaits `contentService.getSources` (seconds to a minute), then sets `Retrying` and schedules `startTask` after 1–8 s (`:1257`). Neither step checks whether the viewer paused or removed the task meanwhile.
- `pause()` during that window sets `Paused`, then the refresh overwrites it and starts the transfer again. `remove()` deletes the entry, but `startTask` still runs on the orphaned object: it creates the folder and downloads the file, untracked, with no row to stop it.
- `AttemptTokens` does not help here: `startTask` begins a new attempt.
- Fix: after each await and inside the timer, continue only if the queue still holds this task in the state this path set.

**AUDIT-0020 · Every progress tick rewrites the whole datastore** — Performance · P2 · READ (sizes from `AGENTS.md` §12)
- `applyProgress` (`:668`), the aria2 poll (`:271`, once per task per second) and the torrent poll (`:316`) all call `saveQueueToStorage`, which writes `download_queue_list` into the datastore and pushes the whole list to the renderer.
- The datastore then re-serialises everything with indentation and rewrites the file every 250 ms window. At the 7.1 MB measured in `AGENTS.md`, that is about 7 MB of disk writes and a ~29 ms serialisation per second for as long as anything downloads, plus one IPC push per task per second.
- Fix: persist on state changes only; push progress without persisting. Measure before and after.

**AUDIT-0021 · aria2 errors skip the recovery every other engine gets** — Confirmed Bug · P2 · READ
- An aria2 `error` status sets `Failed` directly (`:266`). HTTP and yt-dlp failures go through `markFailed`, which refreshes an expired link, records history and analytics, and frees the slot (`pump()`).
- So an expired link downloaded through aria2 (the default when aria2 is installed) fails at once, where the same link through the built-in downloader would refresh and resume.
- A range error also `return`s out of the poll loop (`:264`), skipping the remaining tasks for that tick (P4).

**AUDIT-0022 · Removing a download with its file leaves the companion files** — Tech Debt · P3 · READ
- `remove(id, true)` deletes the media and `.part` only (`:1425–1441`). `.info.json`, `.info.txt` and `Name.<lang>.srt` written on completion (`:770–771`) stay in the folder.

**AUDIT-0023 · The provenance file stores the direct link in plain text** — Potential Risk (privacy) · P3 · READ
- `.info.txt` and `.info.json` include `link.url` (`:853`, `:908`), often a signed URL with a token, beside the film, and in a private session too. Downloads are explicit actions and are not gated by incognito (`AGENTS.md` §4.3), so this is by design today; whether the token belongs there is your call.

**Checked, no finding:** completion is verified against the file and its size before `Completed` (`finalizeCompletion`); target paths are de-duplicated across the queue (`claimTargetPath`); a deleted completed file can be started again from the title (`request`); a finished download survives Remove by default; backups re-derive each record from the disk (`restoreTasks`).

### Area 2 · Persistence, backups, migrations, shutdown

Read: `before-quit` and `shutdownServices` (`main.ts:2279–2375`), every `JsonFileStore` owner, `backupService.ts` restore and undo, `datastore.ts` load and write.

**Checked, no finding:**
- Shutdown flushes the datastore first (synchronously), then every store holding user data or costly state: diagnostics, analytics, page snapshots, saved searches per profile, the issue ledger, enrichment, catalogues, repository listings, torrent imports, the provider registry (`pluginManager.shutdown`) and the detail cache (`contentService.shutdown`). It is raced against 5 s and logs which step hung.
- Backup restore reads and compares everything before writing, keeps a recovery copy, upgrades each section through its own migrations, reports per section, refuses a second concurrent restore, and offers Undo. Backup files are written through a temp file.
- Only the ratings and related-media caches are not flushed on quit; both are rebuilt from the network (P4, no action).

Findings from this area are AUDIT-0003, -0003a and -0004 (above).

### Area 3 · Profiles, privacy and incognito

Read: `userProfiles.ts` (lock, attempts, summary), `privacyMode.ts`, the incognito PRD (`docs/done/52-incognito-mode-private-streaming.md`), `logging/logger.ts`, `logging/redact.ts`, lock screen and unlock dialog.

**AUDIT-0024 · Incognito does not reach the log file** — Security/Privacy · P1 · READ
- PRD-52 §12.1 requires that in a private session the logger "redact titles, search queries, URLs and other user activity identifiers". `logger.ts` and `redact.ts` have no private-session check, and `main.ts` wires none (`privacyMode.onChange` at `:353` updates the window and menu only).
- Log lines that carry a title: discovery (`contentService.ts:1227`), mpv state and failures (`mpvEngine.ts:1219`, `:1281`), downloads (`downloadService.ts:694`), playback sessions (`main.ts:443`). `redact.ts` removes URL credentials but keeps host and path, which name the title.
- So a private session's titles are written to the NDJSON logs in `userData/logs`, the file users are asked to attach to bug reports. The PRD is filed as done.
- Fix: in the logger, when the session is private, drop or mask the title, query and URL fields (one place, the existing redaction step).

**AUDIT-0025 · Chromium's own caches outlive a private session** — Potential Risk (privacy) · P3 · READ
- Posters and pages fetched in a private session go into Chromium's HTTP cache, and site cookies (including bot-wall clearances) into the persistent session. `privacyMode.clearSession` clears page snapshots and the inspection store only (`main.ts:845`, `:1047`). PRD-52 does not ask for more; this is a gap beyond it, for you to rule on.

**AUDIT-0026 · No test holds the incognito guarantee in place** — Test Gap · P3 · READ
- Fourteen modules check `isPrivateSession()` at write time. Nothing fails if a new store forgets to; the guarantee depends on review (carried P-03).

**Documentation note · The profile lock protects the interface, not the files** — External Limitation · P4
- Every profile's data sits unencrypted in `cs3_datastore.json`; the PIN stops another person using the app, not reading the disk. That is reasonable for a household lock but nothing on screen says so.

**Checked, no finding:** secrets are salted scrypt, compared in constant time (`secretMatches`), and never leave main (`summary()` exposes only `locked`); attempts reset on success and back off after 60; a duplicated profile starts with adult content off.

Profile findings from the first sweep: AUDIT-0001 (resolved), AUDIT-0002 (decision D-7).

### Area 4 · Search, discovery, duplicates and source recovery

Read: `contentService.discover` (cache path), `sourceCache.read/peek`, `playbackSession.widenAndContinue` and failover bookkeeping, prefetch and search cancellation in `DetailView.tsx` and `App.tsx`, provider name clashes in `pluginManager.ts`.

**AUDIT-0027 · A partly expired cache hit never refreshes the expired links** — Confirmed Bug · P2 · READ
- `sourceCache.read` splits a hit into `fresh` and `expired` (`sourceCache.ts:279`). `discover` returns the fresh part as the whole answer as soon as it is non-empty (`contentService.ts:1280–1307`) and never looks at `expired`, though the comment above it says expired provider links "are re-resolved below".
- Magnets never expire, so a title whose cache held both reopens hours later with only its torrents; the provider streams are gone from the list until the viewer presses Find more sources or the whole entry lapses.
- Fix: when `expired` is non-empty, serve the fresh part at once and start the normal discovery behind it (the detail cache already does stale-while-revalidate this way).

**AUDIT-0028 · A provider name owned by a disabled extension may stay unavailable** — Potential Risk · P3 · READ
- When two extensions register the same provider name, the second is refused and explained (`explainNoProviders`, `pluginManager.ts:2832`): the first loaded wins. Whether disabling or uninstalling the winner hands the name to the other extension without a restart was not traced. Needs one test with two fixture archives.

**Checked, no finding:**
- Failover is bounded: one automatic widen per session (`autoWidened`), failed sources kept in `unplayable`, a widened result offered rather than started, and a `generation` check after every await so a viewer's choice or a closed player wins (`playbackSession.ts:769–819`).
- Leaving a detail page cancels its prefetch (`DetailView.tsx:1518`); a new query cancels the previous search (`App.tsx:1152–1193`); late `search:update` pushes for an old search are dropped by id (`App.tsx:688`).
- Expiry is tracked per source; magnets are permanent; a 403 is not treated as final.

Carried and not re-checked: S-01, S-02, S-05, S-06, S-07, D-01…D-05, R-01…R-06 (§5).

### Area 5 · Torrents and network failure

Read: `torrentEngine.ts` client construction, timeouts and stall rule; `networkResilience.ts`; `failureTaxonomy.ts`; `providerCooldown.ts`; the offline banner in `App.tsx`.

**AUDIT-0029 · A network outage is blamed on every provider** — Reliability · P2 · READ
- Offline, every provider call fails with `ENOTFOUND`, `ERR_INTERNET_DISCONNECTED` or similar, which `classifyFailure` files as `network` (`failureTaxonomy.ts:122–128`). `network` is scored (it is not in `UNSCORED_FAILURE_KINDS`, `:212`), so analytics counts a failure against each provider and the persisted ranking moves.
- `network` also triggers `ProviderCooldown` (`providerCooldown.ts:24`): two failed searches while the Wi-Fi is down put every provider on a 1-minute cooldown, escalating to 5, 15 and 60 minutes on later drops. Automatic searches skip cooling providers, so the first searches after reconnecting come back thin with nothing to say why.
- This is the case the earlier brief names (§7: temporary loss must not mark providers unavailable).
- Fix: do not score or cool down a `network` failure while the machine is offline, or when it hits many providers at once. One check, before `record` and `observe`.

**Torrent engine, checked, no finding:** per-torrent connection cap raised above WebTorrent's default; DHT node id and port persisted and seeded through `addNode` (with the reason the bootstrap list stays short); PEX, local discovery, web seeds and uTP detection on; metadata timeout 25 s; a stall is reported after 45 s without bytes instead of showing 0 B/s; shutdown is raced. Why some torrents start slower than in other clients (T-P-01) still needs a timed comparison against a reference client on the same infohash; reading the code cannot settle it.

**Network, checked, no finding:** an offline banner exists, deliberately advisory (`App.tsx:489–508`); `networkResilience.ts` retries transient HTTP/2 failures and guards body streams so a torn-down request cannot crash the app; DNS over HTTPS with system fallback is the default.

### Area 6 · Extensions, repositories and the Java sidecar

Read: install and verification in `pluginManager.ts`, `newExtensions.ts` and the updater, `PluginClassLoader.java` (sandbox), `Main.java` stdout guard, reflection catches in `PluginHost.java`, `sidecarSupervisor.ts`.

**AUDIT-0030 · Extensions run with the user's full access, and the app never says so** — Security · P2 · READ
- On Android each app is sandboxed; here an extension is arbitrary JVM code running as the user. `PluginClassLoader` stops it reaching the sidecar's own classes and nothing else. Its own `SANDBOX_GAPS` admits raw sockets and process creation (`PluginClassLoader.java:47–49`), and file-system access (reading any file the user can) is not even listed.
- The sidecar reports the gaps so "the UI can tell the truth about the sandbox", and `sidecarSupervisor.ts:319` receives them, but no renderer code reads `sandboxGaps`. The install flow and Settings say nothing about it.
- Proposal: add file access to the gap list and show the list once, where repositories are added (that is where trust is given). An OS-level restriction (a Windows job object with a restricted token, as the class comment plans) is a separate, larger piece of work.

**AUDIT-0031 · Newly published extensions install under the update switch** — Enhancement (trust) · P3 · READ
- New extensions from repositories already in use are installed automatically under the same setting as updates (`newExtensions.ts` header). The rules are careful (only repositories the viewer installed from, never one uninstalled before, never marked down, never adult-only with adult off), but there is no way to keep updates automatic while choosing new extensions by hand. The earlier brief asked for that to be configurable (§9). Decision D-4 covers it.

**Checked, no finding:** archives are verified against the repository's published SHA-256 when it publishes one (Android's rule), written to a temp path and renamed; the sidecar redirects `System.out` to stderr at start (`Main.java:99`), so a plugin `println` cannot corrupt RPC; reflection entry points catch `LinkageError`/`Throwable` (10 sites); a failed `load()` closes its class loader and `unload` withdraws registrations (pinned by `PluginUnloadTest`); 56 sidecar tests pass.

Carried: E-02 (repository URL moves), J-05 (no check that a runtime change bumps `RUNTIME_GENERATION`), X-01…X-05 (provider audit not re-run).

### Area 7 · Playback, local servers, mpv, subtitles and audio

Read: the stream-attach and history effect in `VideoPlayer.tsx`, the four loopback servers (`mediaProxy.ts`, `mediaTranscoder.ts`, `torrentEngine.ts`, `externalPlayerControl.ts`), aria2's RPC flags, and WebTorrent's own server (`node_modules/webtorrent/lib/server.js`, 3.0.21).

**AUDIT-0032 · The torrent stream server answers any website and lists what is playing** — Security/Privacy · P1 · READ (app config and the installed library's source)
- `torrentEngine.ts:634` starts WebTorrent's server with `{ pathname: '/webtorrent' }` only. With no `origin`, WebTorrent defaults to `'*'` and sends `Access-Control-Allow-Origin: *` (`server.js:13`, `:186`); with no `hostname`, it skips its DNS-rebinding Host check (`server.js:282`).
- The path is fixed and needs no token; `/webtorrent/` serves an index of every torrent's name (`server.js:18–23`, `:210`), and each file is readable by infohash.
- So any page open in any browser on the machine that finds the loopback port can read the titles being streamed or downloaded, and their contents. The other three loopback servers use random 16-byte route tokens plus a Host check (media proxy) or a session token (transcoder); aria2 uses an RPC secret.
- Fix: pass `origin: false` and `hostname: '127.0.0.1'`. The player attaches torrent URLs as a plain media `src`, which needs no CORS; confirm by playing a torrent after the change.

**AUDIT-0011 · re-checked → Rejected.** The history-record effect (`VideoPlayer.tsx:1969`) runs when the stream URL changes, so it captures the title of the stream it attaches; `DetailView`'s callbacks are recreated when `detail` changes, which is when `mediaItem` and provenance change. The lint warnings are noise, not stale data.

**Checked, no finding:** every local server binds `127.0.0.1`; the media proxy refuses a non-loopback `Host` and mints 16-byte tokens; aria2's RPC is loopback-only with a secret (`aria2Engine.ts:178–180`); mpv is driven over its own IPC socket and torn down on quit.

Carried: M-01…M-06 (mpv embedding, D-1), multi-audio switching and lease refresh (built, not run in the app; `ROADMAP.md`), subtitle requirements not checked one by one.

### Area 8 · Security boundary, settings, diagnostics, build and docs

Read: every `BrowserWindow` (`main.ts:1553`, `:4690`, `webViewHost.ts:289`), navigation and window-open guards, `shell:openExternal`, the CSP in `index.html`, the `ipcMain.handle` wrapper (`main.ts:345`), permission handlers, logger retention, `src/main.tsx`.

**AUDIT-0033 · The floating player window can be navigated to any page, which then gets the app's full API** — Security · P1 · READ
- The main window refuses navigation (`will-navigate` and `will-frame-navigate`, `main.ts:1731–1746`) because a drop nobody handles navigates the window (`AGENTS.md` §9–11, Lifecycle). The floating player window (`main.ts:4690`) has `setWindowOpenHandler` but no `will-navigate` guard, and it renders `FloatingPlayerWindow` alone (`src/main.tsx:27`), so `App`'s drop handlers (`App.tsx:1082–1086`) are not installed there.
- A link or file dragged onto that always-on-top window would load in it, and the preload runs for whatever page that webContents loads, so a remote page would receive `window.cloudstream`: every IPC channel.
- Fix: give the floating window the same two navigation guards as the main window (one shared function).

**AUDIT-0034 · IPC handlers do not check who is calling** — Security (defence in depth) · P2 · READ
- No handler checks `event.senderFrame`; every channel trusts any page the preload is attached to. The one wrapper that every handler already passes through (`main.ts:345–347`) is the natural place to refuse frames that are not the app's own page. This would have contained AUDIT-0033.

**Checked, no finding:** all three windows run with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and no window weakens `webSecurity`; `shell:openExternal` and `setWindowOpenHandler` allow only `http(s)` (and a `mailto:` pattern); the CSP forbids inline script, frames, objects, forms and `base` changes; session permissions are allow-listed (`security/permissions.ts`); logs rotate at 8 MB and are pruned by age and count; credentials in URLs are redacted (`redact.ts`).

**Build and docs:** AUDIT-0016 (fresh install), AUDIT-0013 (stale counts), Q-01…Q-03 carried. PRD-52 is filed under `docs/done/` while its logging requirement is unmet (AUDIT-0024); the filing should say so until that is fixed.

**Settings:** the 12 settings written with literal keys from the renderer all have a reader; settings behind constants were not traced (coverage limit).

### Found while fixing (2026-12-09)

**AUDIT-0037 · After a sidecar crash, providers were reported loaded in a JVM that no longer had them** — Confirmed Bug · P2 · READ
- `PluginManager.liveInJvm` survived the supervisor's restart, so `activate()` skipped reloading archives into the new JVM and every call on them failed until the app restarted. Resolved: the set is cleared whenever the supervisor's run number changes (`d88f474`).

**AUDIT-0038 · Transcoder sessions were addressed by a counter** — Security · P2 · READ
- `/media/1` was the film playing; anything on the machine could guess it. Resolved: 16 random bytes per session (`7880813`).

**AUDIT-0039 · VLC's control password came from `Math.random`** — Security · P3 · READ
- VLC's web interface can browse files. Resolved: `crypto.randomBytes` (`7880813`).

**AUDIT-0040 · Windows lets AppContainer code reach loopback servers** — External Limitation · P2 · RUN
- Measured 2026-12-09: inside the extension sandbox, connections to user-mode servers on 127.0.0.1 succeed. So the sandbox does not protect the app's local servers; their secrets do. Every local server now requires one (`AGENTS.md` §12).

### Area 9 · Interface, accessibility and wording (against the UI skills)

Read: `DownloadCenter.tsx` rows and group actions, `HistoryView.tsx` selection, hover-reveal rules across all CSS, `index.css` motion rules; counts of focus styles and labels. Not done: a walkthrough in the running app (the skills' Step 7), which needs the Electron binary in this worktree.

**AUDIT-0035 · Every download row shows a developer action and its full control set at rest** — UX · P3 · READ
- Each row always shows Copy Download Metadata & Debug Info, plus Pause or Resume, Play, Show in Folder and Remove (`DownloadCenter.tsx:336–380`), for every viewer in every mode. `enterprise-interface-design` (playbook: per-row actions always visible; technical metadata in the primary view) and `ambient-controls-and-interactions` (row actions revealed on hover and focus, one visible trigger for touch) both ask for the debug copy to sit in Developer mode or a row menu, and for the rest to stay quiet until the row is engaged.
- The same rows are private `btn` buttons named by `title` only (3 `aria-label`s in the file), so they also fall under AUDIT-0008.

**AUDIT-0036 · Labels mix Title Case and sentence case** — UI Inconsistency (wording) · P4 · READ
- "Copy Download Metadata & Debug Info", "Pause Download", "Pause All Episodes", "Show in Folder" beside "Clear completed from the list" and "Play here" in the same component. Pick sentence case (the newer screens use it) and apply it when each file is next touched.

**Checked, no finding:** one global `prefers-reduced-motion` rule covers every animation and keeps the spinner turning slowly (`index.css:154–168`); 96 `:focus-visible` rules; every icon-only shared `Button` checked had an accessible name; bulk actions appear only with a selection, with a count (`SelectionToolbar`); standard mode turns internal errors into one plain sentence (`plainMessage`).

Skill gaps from the first sweep stand: AUDIT-0005 (missing vs completed), AUDIT-0008 (parallel button implementations), AUDIT-0009 (hover-only and colour-only controls), AUDIT-0002 (unpredictable PIN feedback).

---

## 5. Items carried from the 2026-12-05 desk pass

Re-checked in this pass where marked; the rest keep their earlier evidence level (DOC or READ) and are listed so nothing drops off.

| Old ID | Finding | This pass | Now |
|---|---|---|---|
| M-01…M-06 | mpv embedding and engine parity | Embedding still not built; `--wid` unused | AUDIT-0007 |
| B-01 | Completed download with missing file | Confirmed by reading; message fixed | AUDIT-0005 |
| B-02…B-07 | Moved files, changed folder, removed drive, crash mid-download, duplicate records | Area 1: crash recovery and path collisions are sound; a refresh in progress at quit sticks | AUDIT-0018…0022 |
| P-01 | Stale `.tmp` after a crash | The datastore overwrites it on the next save; harmless | Rejected |
| P-02 | Corrupt stored JSON | Confirmed and fixed for the datastore | AUDIT-0003 |
| P-03 | Incognito coverage | Stores are gated; the log file is not | AUDIT-0024, -0026 |
| P-04…P-06 | Quit hooks, migrations, push coalescing | Area 2: quit and restore are sound; download progress persists too often | AUDIT-0020 |
| S-01…S-07 | Discovery dedupe, alternate titles, stale cache, slow tails, failure reasons | Area 4: stale-cache bug found; cancellation sound | AUDIT-0027; S-02, S-05 open |
| D-01…D-05 | Duplicate providers and ranking | Area 4: name clashes detected and explained | AUDIT-0028; D-02 open |
| R-01…R-06 | Source selection and recovery | Area 4: failover bounded, offered not started | R-01 still needs a live run |
| T-P-01…06 | Torrent start-up and stalls | Not re-checked; needs instrumentation | Open, DOC |
| N-01…N-05 | Network loss | Offline banner exists (N-03 done); outages are scored against providers | AUDIT-0029 |
| E-01…E-07 | Repositories and extension lifecycle | Area 6: integrity sound; new extensions follow the update switch | AUDIT-0031; E-02 open |
| J-01…J-06 | Sidecar | Area 6: stdout guard and `LinkageError` catches present (J-03, J-04 closed) | AUDIT-0030; J-01, J-05 open |
| X-01…X-05 | Individual providers | Provider audit not re-run | Open, DOC |
| U-01…U-08 | UI and terminology | Counts and scans added | AUDIT-0008, -0009 |
| F-01…F-05 | Performance | No new measurement | Open (§8) |
| Q-01…Q-03 | CI and test gates | Unchanged | Open |
| T-01…T-05 | Terminology | Unchanged | §12 |

---

## 6. Implementation report (Phase 4)

One commit per fix-order group, on `claude/optimistic-shtern-4528b3`. Status after the fix pass:

| Finding | Status | Commit | Evidence |
|---|---|---|---|
| 0001 lock-screen Open | Resolved | `93bb7cf` | READ; not clicked in the app |
| 0002 PIN auto-submit | Resolved (D-7: b) | after `5aaa7e8` | RUN (unit test, 6 of 6 mutations caught; in the built app: 8-digit PIN typed through and opened on the lock screen and in the unlock dialog, 4-digit PIN opened on its own, wrong 4-digit PIN silent until Enter, PIN and Enter at once opened once) |
| 0003 damaged datastore overwritten | Resolved | `6c9d770` | RUN (unit test, mutation-checked) |
| 0003a viewer not told; no fsync | Resolved | `be31c08` | RUN (set-aside and both writers in a harness; 7 MB write with fsync 40 ms off the main thread); dialog not seen |
| 0004 in-place JSON writes | Resolved | `6c9d770` | RUN (unit test) |
| 0005 deleted download: raw ENOENT | Resolved | `11cab77` | READ |
| 0005a Completed over a missing file | Resolved (`feat/26-11-misc-updates`: `Missing` and `Unavailable` states, `download/fileState.ts`; this branch's flag was dropped in the merge) | `1265893` | READ; row not seen |
| 0006 describeError at 9 sites | Resolved | `11cab77` | Fast suites |
| 0006a idiom can return | Resolved | `be31c08` | RUN (`codeRules.test.mts` fails with the idiom) |
| 0007 mpv window | Open, decision D-1 | — | — |
| 0008 design-system drift | Contained | `be31c08` | Ceiling test (619 raw buttons after the merge); counts in `design-system.md` |
| 0009 keyboard and colour gaps | Resolved | `be31c08` | CSS scan: no actionable hover-only reveal left; not driven by keyboard in the app |
| 0010 dependency advisories | Resolved | `c8e756f` | RUN (`bun audit`: none left on a runtime dependency; vite, a dev tool, remains) |
| 0011 stale closures | Rejected | — | READ |
| 0012–0015 | Open (not scheduled) | — | — |
| 0016 fresh install fails | Not reproduced | `c8e756f` | RUN (frozen install in a clean folder: 492 packages, native modules built) |
| 0017 unused parse-torrent | Resolved | `c8e756f` | Import scan, suites |
| 0018 stuck after restart | Resolved | `116bd01` | RUN (unit test) |
| 0019 pause/remove undone by refresh | Resolved | `116bd01` | RUN (harness on the real service, before and after) |
| 0020 progress rewrites the datastore | Resolved | `116bd01` | RUN (3 transfers, 1 min: 180 queue writes → 2) |
| 0021 aria2 errors skip recovery | Resolved | `116bd01` | RUN (harness: refresh now asked) |
| 0022 companions left on remove | Resolved | `116bd01` | RUN (harness) |
| 0023 token in .info files | Resolved (D-9: link kept, signatures removed) | `46d6d7f` | READ |
| 0024 incognito not in logs | Resolved | `46d6d7f` | RUN (logger test, mutation-checked) |
| 0025 private-session caches | Resolved (D-10: HTTP cache cleared, cookies kept) | `46d6d7f` | READ |
| 0026 no incognito coverage test | Open | — | — |
| 0027 partly expired cache | Resolved | `7e7aeb6` | RUN (harness on the real `discover` and `SourceCache`) |
| 0028 provider name hand-over | Open | — | — |
| 0029 outage blamed on providers | Resolved | `7e7aeb6` | RUN (`localOutage.test.mts`, mutation-checked) |
| 0030 extensions run with full access | Resolved (D-11 superseded): Windows AppContainer sandbox, said where repositories are added and in Settings → Privacy | `d88f474` | RUN (file reads denied, child processes refused, same search results; started from the real app) |
| 0031 new extensions under the update switch | Open, decision D-4 | — | — |
| 0032 torrent server open to any page | Resolved: secret path and Host check (CORS `*` kept: the player's `crossOrigin` video needs it) | `7880813` | RUN (WebTorrent 3.0.21: secret path 206; old path, listing, wrong Host refused) |
| 0033 floating window navigable | Resolved | `7880813` | READ; no drop test in the app |
| 0034 IPC trusts any frame | Resolved | `7880813` | RUN (unit test, mutation-checked; real IPC answered from the app's page in the built app) |
| 0035, 0036 download row | Resolved | `be31c08` | Typechecked; not seen |
| 0037–0039 (found while fixing) | Resolved | `d88f474`, `7880813` | READ |
| 0040 loopback reachable from the sandbox | Mitigated (secrets on every server) | `7880813` | RUN |

No IPC channel was added except `runtime:getSandbox` and `runtime:setSandbox` (`d88f474`). Stored formats: `DownloadTask.fileMissing` (optional) and the `cs3_extension_sandbox_off` setting (never carried by a backup). `RUNTIME_GENERATION` is 18.

---

## 7. Regression test report (Phase 5)

| Check | Before | After |
|---|---|---|
| `tsc -b` | Exit 0 | Exit 0 |
| `oxlint` warnings | 31 | 31 |
| Fast suites | 208/208 | 213/213 |
| New tests that fail without their fix | — | jsonFileStore, ipcSender, logger (private session), restoredTask (`wasRunning`), localOutage, codeRules, extensionSandbox |
| Sidecar `mvn package` (tests included) | 56/56 | Pass (`d88f474`) |
| Built app, smoke self-check on a throwaway profile (Electron 43.9.2, JDK 21 via `JAVA_HOME`) | Not run | renderer, sidecar (Java 21, sandbox on), torrent, persistence, network pass; ffmpeg, ffprobe, mpv fail only because this worktree has no media runtime built |
| Real IPC from the app's page in the built app | Not run | `download:getQueue`, `runtime:getSandbox` answer |

**Manual checks still needed:** lock screen Open (0001); a deleted file's row and Download again (0005a); keyboard-only History selection and mini player (0009); a damaged `cs3_datastore.json` → the dialog (0003a); a dropped link on the floating window (0033); playing a torrent through the secret path in the player (0032); Settings → Privacy sandbox switch off and on (0030).

## 8. Performance report

No new measurements in this pass; the PRD forbids optimising without one. Baselines on record:

| Measure | Value | Source |
|---|---|---|
| Search grid scroll, 247 titles | p50 17 ms, p95 36 ms per frame; 0 long tasks | `ROADMAP.md` (2026-10-23) |
| Card-state summaries, 738 cards | 14,681 ms → 9.1 ms after the memoised parse | `AGENTS.md` §12 |
| Cold module-scope imports | `webtorrent` 2,762 ms before deferral | `AGENTS.md` §12 |
| Typecheck / fast tests | 31 s / 84 s | This pass |

**Not measured, needed next:** cold and warm start to first usable frame (`app:getStartupProfile` already records it), memory over a 4-hour session, time to first torrent piece against a reference client (T-P-01), search at thousands of rows.

---

## 9. Root causes shared by several findings

1. **Feedback built on a guess.** The PIN auto-submit (AUDIT-0002) and the "Completed" label (AUDIT-0005) both show what the app assumes, not what is true. The rule that fixes both is already in `AGENTS.md`: show what was measured.
2. **Rules that live only in prose come back.** The `describeError` idiom (AUDIT-0006) and private buttons (AUDIT-0008) were each cleaned once and regrew, because nothing fails when they return. Where a rule can be checked lexically, check it in a test, as `ipcSurface.test.mts` already does for IPC.
3. **Stores classed as caches hold user data.** `JsonFileStore` was designed for exhaust and now also stores saved searches and page snapshots (AUDIT-0004); the datastore had the same "start empty" rule as a cache (AUDIT-0003).
4. **Logic inside large components has no test seam** (AUDIT-0001, -0002, -0014, -0015).
5. **Async work does not re-check its owner after waiting.** A download refresh (AUDIT-0019) resumes after seconds of awaiting without asking whether the viewer paused or removed it. The playback session already does this right with its `generation` check; the download service needs the same habit.
6. **A protection on one surface is missing on its sibling.** The main window refuses navigation, the floating window does not (AUDIT-0033); three loopback servers need a token, the torrent server does not (AUDIT-0032); HTTP failures refresh the link, aria2 failures do not (AUDIT-0021). Each time the rule exists and one path skipped it.
7. **Temporary conditions recorded as verdicts.** A network outage is scored and cooled down against every provider (AUDIT-0029); a partly expired cache is served as the whole answer (AUDIT-0027).

---

## 10. Decisions (architecture decision record)

**Made in this pass**

| Decision | Why | Trade-off |
|---|---|---|
| Set a damaged datastore aside instead of trying to recover it automatically | Keeps the bytes and the change small; recovery from the import snapshot could restore something weeks old | The viewer starts empty, now told so once (AUDIT-0003a) |
| D-8: patch `electron`, `ws`, `fast-xml-parser` within their majors; override WebTorrent's nested `ws` | Security first, as asked for this pass | Lockfile change; the release smoke run on packages is still to do |
| D-9: keep the link in `.info` files, without signatures and tokens | Host and path still say where the file came from | A copied link no longer works by itself |
| D-10: clear Chromium's HTTP cache when a private session ends; keep cookies | Cookies hold bot-wall clearances for sites, not titles | A site visited in private keeps its clearance |
| D-11 superseded: extensions run in a Windows AppContainer, fail closed, with a Settings switch to run them unconfined | Third-party code should not read the viewer's files | Windows only; loopback stays reachable (AUDIT-0040) |
| Keep CORS `*` on the torrent server, protect it with a secret path and Host check | The player's `crossOrigin="anonymous"` video needs CORS | Any page that learned the secret could read it; it never leaves the app |

**Needed from you**

| ID | Decision |
|---|---|
| D-1 | Embed mpv (spike `--wid` first), or keep its own window and only unify controls? |
| D-2 | Give built-in providers a link resolver so expired links refresh? |
| D-3 | Re-link a moved download by file name, with a confirmation? |
| D-4 | Discover new repositories automatically: list only, or also install? |
| D-5 | Add a light theme? |
| D-6 | Run `tsc -b` and the fast suites on every branch push? |
| D-7 | PIN auto-unlock: store the PIN length (a), silent auto-attempts (b), or remove auto-submit (c)? (AUDIT-0002) **Decided 2026-12-09: (b).** |

---

## 11. Alignment with the four skills

Checked against `enterprise-interface-design`, `ambient-controls-and-interactions`, `data-first-workspaces` and `universal-architecture-simplifier` as written in `~/.agents/skills/`.

### This register

| Skill rule | Status |
|---|---|
| Never present assumptions as verified (simplifier, hard rules) | Met: every finding carries RUN, READ, DOC or RISK; §7 lists what was not run. |
| Never claim tests passed unless run (simplifier) | Met: only `tsc -b`, `oxlint`, fast suites, `mvn test` and `bun audit` are claimed. |
| Severity not inflated; distinguish verified from potential (simplifier) | Met: AUDIT-0012, -0025, -0028 stay Potential Risk; AUDIT-0011 was rejected when re-checked. |
| Smallest change, reuse, no new abstraction (simplifier, global rules) | Met: the one new function reuses the datastore's own write pattern; no dependency or channel added. |
| Merge decision (simplifier, output §10) | **APPROVED WITH REFACTOR REQUIRED** for this pass's fixes: correct and tested at the stated level; AUDIT-0001 and -0005 still need the manual checks in §7. |

### The app

| Skill rule | Finding |
|---|---|
| Distinguish data states: completed, missing, unavailable, error (data-first §3, §9) | **Gap.** A missing file reads as Completed (AUDIT-0005). |
| Errors name what failed and the next step (ambient, feedback) | **Improved** for deleted downloads and 9 network paths (AUDIT-0005, -0006). Raw error text remains elsewhere (AUDIT-0012). |
| Hover and keyboard focus reveal the same actions; no hover-only (ambient, enterprise §8) | **Gap.** 14 hover-only reveals, the mini player's controls among them (AUDIT-0009). |
| State not by colour alone; icon-only controls named (enterprise §8, data-first §5) | **Gap.** History selection is colour and an icon in a `div` (AUDIT-0009). Icon-only shared `Button`s checked were all labelled. |
| Reuse existing components; no parallel implementations (enterprise step 6, ambient) | **Gap.** 624 raw buttons and 271 private button classes beside the shared set (AUDIT-0008). |
| Predictable interactions; feedback reflects the real outcome (enterprise §6, ambient) | **Gap.** PIN auto-submit fails a correct 6-digit PIN once (AUDIT-0002). |
| Bulk actions only with a selection, with a count and a clear path (ambient) | **Met** where `SelectionToolbar` is used (Library, History, Downloads; `listSelection.ts`). |
| Signal by exception (enterprise §9) | **Mostly met** in cards (`cardState.ts`: failure always marked, success almost never). Not re-checked screen by screen. |
| Settings grouped by outcome; advanced behind one entry (enterprise, ambient) | **Met** by design (`settingsLevel.ts`, Simple and Everything); not walked in the app. |
| Per-row actions quiet until engaged; technical detail out of the primary view (enterprise playbook, ambient row actions) | **Gap.** Every download row shows a debug copy and its full control set (AUDIT-0035). |
| Feedback reflects the real outcome; partial success never shown as success (ambient, data-first §9) | **Gap.** A paused or removed download restarts after a refresh (AUDIT-0019); a partly expired source list is shown as complete (AUDIT-0027). |
| Disabled or unavailable actions explain why (ambient, action hierarchy) | **Gap.** A download stuck in `RefreshingSource` after a restart offers no action and no reason (AUDIT-0018). |

A screen-by-screen review in the running app (the skills' Step 7 and §11 checklists) has not been done. It is the next UX step and should start with Downloads, History and the player.

---

## 12. Terminology reference

Unchanged from the first pass. Use these words in UI strings, settings and docs; change a label only after reading the function it names.

| Term | Meaning | Not for |
|---|---|---|
| **Source** | One playable link or torrent for a title | A website or a catalogue |
| **Provider** | The code that finds sources for a title | The app or the viewer |
| **Extension** | A downloaded `.cs3` package containing providers | A built-in provider |
| **Repository** | A list of extensions the app can download from | One extension |
| **Add-on** | Viewer-facing word for an extension or a server the viewer added | Internal names |
| **Source list** | A saved search setup (`profiles:*` in code) | A viewer |
| **Profile** | A viewer on this machine (`userProfiles:*`) | A search setup |

Open: apply the table to Settings, the player overlay and the extensions tree (T-02); one viewer-facing reason per failure kind from `failureTaxonomy.ts` (T-03).

---

## 13. Cross-functional scenarios (PRD §26)

| Scenario | Status | Evidence or gap |
|---|---|---|
| First-time use | Not run | Region onboarding exists (PRD-54); fresh-worktree install failed (AUDIT-0016). |
| Repeated use | Not run | — |
| Rapid interactions | Partly read | PIN typing (AUDIT-0002). |
| Concurrent operations | DOC | RPC lanes and provider slots measured earlier. |
| Interrupted operations | Unit | Store writes are atomic now (AUDIT-0004). |
| Network degradation | Read | Outages scored against providers (AUDIT-0029). |
| External service failure | DOC | Provider audit 2026-10-29. |
| Application restart | Read | A download mid-refresh sticks (AUDIT-0018). |
| Unexpected termination | Unit | Damaged datastore kept (AUDIT-0003). |
| Missing resources | Read | Deleted download (AUDIT-0005). |
| Corrupted data | Unit | AUDIT-0003. |
| Configuration changes | Not run | — |
| Large datasets | DOC | Search grid, 247 titles. |
| Extended usage | Not run | Soak test needed. |
| Limited resources | Not run | — |
| Application updates | DOC | App update flow verified by checksum (`appUpdate/*`). |
| Conflicting operations | Read | Pause or Remove during a download refresh is undone (AUDIT-0019); the extension job queue refuses conflicts correctly. |
| Unsupported inputs | Read | PIN formats (AUDIT-0002). |
| Partial success | DOC | Backup restore lists failures per item. |
| Repeated failures | Read | PIN throttling after 60 attempts. |
| **Added:** profile switch with a locked last profile | Read | AUDIT-0001. |

---

## 14. Fix order (one commit per item)

Ordered by priority, then by how little each depends on a decision. Each item is one commit with its own test where a test seam exists; the register is updated in the same commit. Items marked **(decide)** wait for the decision named.

| # | Fix | Findings | Pri | Test |
|---|---|---|---|---|
| 1 | Commit the first-sweep fixes: damaged datastore set aside, atomic `JsonFileStore` writes | 0003, 0004 | P0/P1 | `jsonFileStore.test.mts` (exists) |
| 2 | Commit: lock-screen Open for unprotected profiles | 0001 | P1 | Manual |
| 3 | Commit: `describeError` at 9 sites; plain message for a deleted download | 0006, 0005 (part) | P3/P2 | Fast suites |
| 4 | Torrent server: `origin: false`, `hostname: '127.0.0.1'` | 0032 | P1 | Manual torrent play |
| 5 | Floating window navigation guards, shared with the main window | 0033 | P1 | Manual drop test |
| 6 | IPC sender check in the existing handler wrapper | 0034 | P2 | Pure check, unit test |
| 7 | Logger masks titles, queries and URLs in a private session | 0024 | P1 | Logger unit test |
| 8 | Download refresh re-checks the task after each wait | 0019 | P1 | Pure rule, unit test |
| 9 | Restart turns `Retrying`/`RefreshingSource` into `Paused` | 0018 | P2 | Unit test |
| 10 | aria2 errors go through `markFailed` | 0021 | P2 | Unit test with a stubbed engine if practical |
| 11 | Persist download state on transitions, not progress | 0020 | P2 | Before/after write count |
| 12 | Partly expired cache: serve fresh, refresh behind | 0027 | P2 | Unit test |
| 13 | Network outage not scored or cooled down | 0029 | P2 | `providerCooldown` test |
| 14 | Downloads row: Missing state with Download again and Remove | 0005a, 0022 | P2 | Pure state rule, manual |
| 15 | Tell the viewer a damaged datastore was set aside | 0003a | P2 | Manual |
| 16 | Keyboard and colour fixes: History selection, hover-only reveals | 0009 | P2 | Manual, keyboard only |
| 17 | Download row: debug copy to Developer mode; quiet row actions | 0035, 0036 | P3 | Manual |
| 18 | Lexical tests: error idiom, private buttons | 0006a, 0008 | P3 | New tests |
| 19 | Fresh-clone install explained by `doctor.mjs` | 0016 | P2 | Fresh worktree |
| 20 | PIN auto-submit **(decide D-7)** | 0002, 0015 | P1 | Pure rule, unit test |
| 21 | Dependency patches **(decide D-8)** | 0010, 0017 | P1 | Smoke run |
| 22 | Sandbox disclosure **(decide D-11)**; `.info` token **(D-9)**; private-session caches **(D-10)** | 0030, 0023, 0025 | P2/P3 | Manual |
| 23 | mpv `--wid` spike **(decide D-1)** | 0007 | P1 | Manual |
| — | Measurements: start-up, 4-hour soak, first torrent piece | §8 | — | Recorded numbers |

Not scheduled (no fix needed or evidence too thin): 0011 (rejected), 0012, 0013, 0014, 0026, 0028, 0031.

---

## 15. Final verification report

- **Audit status:** every area in §3 has had one review pass. 40 findings, each with its evidence level (four found while fixing: AUDIT-0037…0040).
- **Fixed in the fix pass:** 31 of the 40 findings resolved, contained, mitigated or closed (§6), in 11 commits from `6c9d770` to `c8e756f`; 9 stayed open; 0002 was resolved afterwards (D-7), leaving 8 (0007, 0012–0015, 0026, 0028, 0031). Seven new tests fail without their fix.
- **Run in the built app:** the smoke self-check and real IPC from the app's page, on a throwaway profile. Nothing was clicked through by hand (§7, manual checks).
- **Waiting on you:** D-1 to D-6.
- **Not covered:** live providers end to end, packaging and the release smoke run on installed packages, macOS and Linux, the measurements in §8. The audit is not complete under PRD §35 until those runs are done.
