# Library, downloads, UI and lifecycle

Domain notes for CloudStream 3 Desktop, covering §9, §10 and §11.

**Read `AGENTS.md` first.** It carries the repository map, the build and test commands, the
IPC contract, the service table and the rules that cut across every area. This file assumes it.

Section numbers here match `AGENTS.md`'s, so a cross-reference like `§6.10` resolves whichever
file you are in. **If this contradicts the code, the code wins — fix this file in the same commit.**

---

## 9. Library, pages, downloads

### 9.1 A links handle is not a page address

Upstream's `MainAPI` has two incompatible handle kinds under one `String` type: `load(url)` (a page address, fetched) and `loadLinks(data)` (an opaque provider-built blob, often JSON). Handing a links blob to `load()` reached OkHttp's `HttpUrl.get`, threw, **was scored against the provider** and shown as the reason playback failed — while the provider was fine. Reached from 3 directions, unified into `cs3/extensionAddress.ts`'s `looksLikeLinksHandle`. The test is narrow: JSON is definitely not a page; anything else might be (Internet Archive's `load()` takes a URL while `loadLinks` takes a bare id).

**The persisted form of the same bug**: `DetailView` recorded the playback handle as `progress.mediaUrl`, breaking library and Continue-Watching rows on the *second* visit. `libraryStore.recordProgress` keys on `canonicalKey(title, year)` + season + episode, **never `mediaUrl`**, so nothing is orphaned. Pre-fix rows are unrecoverable (a page address isn't derivable from a links blob); the failure screen offers "Find `<title>` again".

Two Play buttons wrote the same bug: `App.handleQuickPlay` and `DetailView.handlePlaySource` wrote `episode.url` into `progress.mediaUrl`, so series played that way always wrote a dead address and disabled next-episode prefetch. Fixed centrally — **`LibraryStore` refuses a links handle on the way in.**

**Play must not restart a series at episode one.** `src/utils/resumePoint.ts` (pure): **a null episode means "Play"**, not "play the series URL"; the rule is **furthest episode with history wins**, never most-recently-updated — otherwise re-watching an early episode of a finished show sends every later Play backwards.

### 9.2 A saved page had nothing behind it

A library row carries a title, poster and year copied when it was added, so the **list** always looked right. The **page** behind it was drawn entirely from what the provider answered at that moment — and when the provider was switched off, uninstalled, throttled or had changed shape, that was nothing. Reported as "the app lost my saved content". It was never lost; it was never written down.

`cs3/pageSnapshot.ts` writes it down, captured in **`ContentService.load`** — the one funnel catalogue, native-provider and extension pages all pass through, and the only side that knows a provider's ancestry (`provenanceOf`). A page is kept by being *looked at*; saving or adding to the library only **pins** it against eviction (`MAX_SNAPSHOTS` 600, unpinned LRU).

Stored: the display copy, the repository ▸ extension ▸ provider chain, the search query, and **every address known to reach the work**. Those addresses are half the fix — a merged row's `alternates` live only as long as the row is on screen, so a page saved in March had one address in June and it was the one that had stopped working. `DetailView` tries the row's alternates *and* the snapshot's routes. **No playable link is stored** (that is `SourceCache`/`PlayedSource`, which have deadlines; a page that opens and cannot play is worse than one that re-resolves).

**The one rule: a later load may add and may correct, but may never blank.** A provider answering with a title and no poster has said nothing about the poster; reading that silence as "there is no poster" is what made a complete page degrade every time it was opened. Implemented twice on purpose — `mergeSnapshot` (main) and `savedPage.ts`'s `mergeDetail` (display). **Episode listings are all-or-nothing, never field-merged** — splicing two partial scrapes invents a season no provider offers.

The page draws from the copy **before** the provider is asked, so a revisit is instant; the live answer folds over it. When every route fails the copy **stands**, with a banner naming the reason and the copy's **age** — "saved today" beside a failing provider and "saved 8 months ago" call for different responses.

Its own file, not the datastore (episode lists run to hundreds of rows, and the datastore round-trips through Android backups) — but **a backup section of its own**, since restoring a library without the pages behind it reproduces the whole bug on a new machine. Only pinned rows are exported; the rest is cache.

### 9.3 The library remembers which source actually played

`PlayedSource` (per title + season + episode — episode-level, else ep6 overwrites ep5) holds the full `StoredSource` plus an `origin` query. **The link is stored but never the identity** — `origin` re-resolves a fresh link for the same release. Recorded on playback (10s of real play, past every "started then stopped" failure), not on selection. `library:resolvePlayedSource` returns `reused`/`refreshed`/`unavailable` — marked, not deleted, and alternatives offered.

`cs3/playedSource.ts`: torrents match a real infohash; everything else matches the **durable triple** (provider, normalised release name, resolution) — never the synthetic per-URL `infoHash`. Strict, with containment allowed either direction for decoration drift like `[Dual Audio]`; **a wrong-release match is worse than no match**. **No recorded deadline is treated as expired** — guessing "expired" costs one provider call, guessing "still good" costs a full ffmpeg startup and player timeout before failing over anyway.

### 9.4 Downloads

- With `CS3_MEDIA_COMPATIBILITY=1`, only `DownloadService.finalizeCompletion` records evidence for playback. The receipt requires an exact nonzero byte count, even though the queue tolerates small size differences. Keep the receipt on the live queue object. Import, restore and renderer input cannot supply it. `skipMediaRecovery` carries a protected or multipart exclusion without copying provider keys into the task. The IPC handler assigns the active request profile.

- **A download is addressed by its source variant, not its title.** Duplicate detection once matched by title prefix, so one film at any resolution collapsed into one slot — and the target path was title-derived, so allowing two would corrupt one file via interleaved writes. `src/utils/downloadIdentity.ts`: torrents key on a real infohash; everything else on the durable description (media + season + episode + provider + release name + resolution + quality + language + audio), **never** on `infoHash` (synthesised per-URL, changes on re-resolve). The provider is stored, not the extractor host (`indexerName` changes between resolves). Recovery matches the variant key first, resolution-bound after — the old unconditional `directSources[0]` could silently rebind 2160p→480p and report success. The target path carries the variant, de-duped with a numbered suffix at enqueue. **The batch downloader must not stamp a run-specific batch id into the identity field** (it broke recovery and caused duplicate re-queues).
- **aria2 says `complete`, not `completed`.** A literal string-comparison typo meant `pollAria2Tasks` never matched, so finished transfers sat at 100% "Downloading" forever and the gid was never released. `removed`/`paused` were unhandled too.
- **Completion is verified, not reported.** `finalizeCompletion` on all 3 engines checks the file exists, no `.part` remains, and the size is within 1% (many sources send no `Content-Length`) — else `Failed` with a retryable reason.
- **Delete is two actions** (`remove(id, deleteFile)`); "remember my choice" defaults off — a preference learned from one click nobody consciously set.
- **A partial download must be *proved* to match before resuming.** The old check compared provider-declared size and restarted if >20% different — both wrong (the declared size is often absent, so the check never ran; and 20% is huge, so wrong-encode tail-appends silently corrupted files that "finished"). **One ranged 64KB request at the resume point** answers Range support (206), real length (`Content-Range`) and byte-identity in one shot. `download/resumePlan.ts` (pure) checks cheapest-first: identity → exact size → Range support → byte comparison. `no-range` is its own cause (the server always sends the whole file — nothing is wrong with either file). An unreadable comparison window **restarts**, never "assume match".
- **`res.resume()` discards data but does not stop the transfer** — this trap has appeared **three times**. `FastChunkDownloader.probeUrl`'s `bytes=0-0` request used it, harmless against Range-honouring hosts and catastrophic against one that ignores Range and returns the whole 6GB (measured: 5.6MB pulled in the 5s after "resolving", competing with the real download for the same throttled URL). Destroy both response **and** request once headers are read. Also: a chunk worker accepting `200` mid-transfer now **fails that chunk with a reason** instead of writing whole-file bytes at a chunk offset.
- **Pressing Download is a request, not a command** (`download:request`). Old behaviour: any existing entry → "Already downloading" regardless of state. Now: `Downloading/Retrying/RefreshingSource` → no-op and says so; `Queued` → says when; `Paused` → resumes; `Failed` → recovers (clears the retry budget, re-resolves, retries); `Completed` → checked against the filesystem and re-downloaded if gone; nothing → starts.
- The confirm gate lives in `App.handleEnqueueDownload`, the one funnel all four press sites reach, and works by resolving a promise the callers already awaited. Default `immediate` — the delete prompt asks because deletion is unrecoverable; a download is a cancellable transfer.

### 9.5 Backup

`electron/cs3/backupService.ts`. **Sections are a table**, not switch statements — a store added to export-but-not-restore silently drops rows. Deliberately excluded: `.cs3` archives and media (large, re-fetchable — the backup records *which*), tokens and device ids (filtered on export by `DatastoreManager.snapshot`), diagnostics and logs (they describe the wrong machine), caches (stale is worse than empty). **Restore asks: Merge or Replace** (a copy is saved first, and either can be undone; rules in the [spec](../roadmap/2026-12-23-reset-restore-and-first-run.md)). Three dialogs in `src/components/backup/` (`BackupDialog`, `RestoreDialog`, `ResetDialog`), opened from Settings → Storage; `restoreModel.ts` holds their arithmetic, and the counts start from the main process's own projection. A throwing section is recorded while the rest still restore. Unrelated JSON is refused **by format marker**, else you get "restored 0 of 9 sections" instead of "not a CloudStream backup".

### 9.6 Source list provenance and export

`indexerName` on an extension link is the file **host** ("Voe"), not the provider — both lists also carry `repository ▸ extension ▸ provider`, batched via `api:getProviderProvenanceMap`. `src/utils/sourceExport.ts` defaults to CSV (sortable/filterable). **The exported address is always the provider's, never loopback** (`sourceAddress` — loopback dies when the app closes). RFC 4180 quoting matters: `Dune, Part Two` unquoted silently shifts every later column, attributing links to the wrong provider.

### 9.6a The player's sources panel (2026-12-25)

- `player/SourcePanel.tsx` + `SourcePanelRow.tsx`, styled only in `styles/sourcePanel.css`. One flat surface: a provider header is a lighter band, not a box, and its stuck shadow is a scroll-state container query. Quality and size stay the largest and bluest text on a row (`--accent-light`; dpn asked for it). No sideways scroll and no chip strip; the **N providers** menu goes to one.
- Folding holds the pressed header in place (`holdHeader`); keep that when changing the list, or folding from a stuck header throws the reader elsewhere.
- Quality and size come from `SourceQuality` / `resolveSourceSize`, never from the row's own reading.
- A menu opened over the picture is portalled to the body; `PopoverPortal` marks it `data-on-media` so it keeps the player's dark palette.

### 9.7 Viewer profiles (2026-10-19)

Optional by construction: every install has the default profile (`id: 'default'`, never deletable), opens straight into it, and nothing asks a single viewer for a name, a choice or a PIN. The avatar at the top right (`ProfileMenu`) is the only new surface a single viewer sees.

**Where the separation lives.** In the datastore, so no store had to learn profiles exist. `profileKeys.ts` lists the per-person keys; `DatastoreManager` resolves each one for the *current* profile (`profileContext.ts`) — plain key for the default profile, `profile:<id>:<key>` for the rest. Consequences worth knowing:
- **The upgrade moves nothing.** An existing install's `library_entries` *is* the default profile's library; `initialise()` only writes the profile list, and running it twice changes nothing (tested). A half-finished copy cannot lose a library because there is no copy.
- **In-memory stores are per profile** (`perProfile.ts`): the library, history and bookmarks keep arrays/maps, and re-reading them on a switch is not enough — a discovery begun on profile A that lands after the switch would write B's rows into A's key. Each profile gets its own instance on a datastore view pinned to it.
- **Every IPC handler runs as the profile active when it was called** (the `ipcMain.handle` wrap in `main.ts`), and `AsyncLocalStorage` carries that through the work it starts. A download's history row is written with `runAsProfile(task.profileId)` because it finishes outside any handler.
- **Saved searches** live in their own file: default in `userData/`, others in `userData/profiles/<id>/`.
- `backups/rows/export` read `visibleEntries` — **a backup carries the profile it was taken in**, and the Android import lands in the profile it was run in. `cs3_user_profiles` (lock hashes) and the active id are non-transferable.

**Switching** (`useUserProfiles.switchProfile`): verify a PIN first (a wrong one must not cost the screen), then unmount `App`, wait two frames + 30 ms so its teardown writes (the player's last progress) reach main *before* the switch, then `activate` — main's `beforeSwitch` stops mpv and flushes. `App` is keyed on the active profile, and `clearSessionState`/`forgetScreenQueries` drop the module-level screen memory, so nothing is held over. Switching while playing therefore stops playback, with the progress saved to the profile that was watching.

**Locks** are a privacy screen, not encryption, and the UI says "lock". Salted scrypt; 1–128 characters of anything (a PIN is suggested, not required); 60 free attempts, then 30 s doubling to 5 min. A 4- or 6-digit entry is tried as it is typed; a wrong guess keeps the text and shows nothing, so a longer PIN can be typed through it (`profiles/pinAutoTry.ts`). A locked profile other than the one in use needs its secret to be entered, edited, duplicated or deleted. A launch whose last profile is locked opens **gated**: main's current profile is `LOCKED_PROFILE_ID` (reads empty, writes dropped) and the renderer draws only the lock screen, with the other profiles one click away.

**Duplicate** copies `PREFERENCE_KEYS` (player, subtitles, sidebar platforms, search set-ups) and the per-profile `localStorage` keys; never the library, history, progress, bookmarks, searches or the lock.

**Shared on purpose:** downloads (files on disk; the queue is the computer's), the source cache and page snapshots (caches, keyed by address), provider analytics (aggregates), incognito, the adult gate, extensions, repositories, network. A per-profile adult setting would be a natural next step for a kids profile; it is not built.

---

---

## 10. UI conventions

- **Every setting is always reachable; rare ones fold beside their subject** (2026-12-09, replacing the Simple/Everything level). The level hid every `advanced` row until a switch was found whose name did not say "the setting you want is behind me"; it was tied to the app-wide technical-details mode, so reaching one control also changed the player, the source list and every error message; and it could empty a whole page. Now an `advanced` row sits under its own group's **More options** (remembered per group, closed until opened), and a search shows every row it matches, folded or not. **`advanced` still means one thing: understanding the label needs knowledge of how the app is built**, or the setting only matters once something went wrong — not "rare", not "dangerous". **An unclassified row is basic.** `settingsLevel.test.mts` (8) enforces it: no page entirely advanced, a majority of rows basic per file, `advanced` only on rows. The Technical details switch (Help) now only decides how much of its workings the rest of the app shows. `rowVisible` lives in a plain `.ts` because JSX cannot load under Node's type stripping.
- **Settings is organised by what the viewer is trying to do** (redesign 2026-12-09). It opens on **All settings**, the first tab, at its top (2026-12-22): every page in order, and the other tabs narrow it to one. Something that leads to a page (Help → Licences, a missing part) does so for one visit (`openSettingsTab` in `App.tsx`). The tabs are one Tab stop; arrow keys, Home and End move between them (`utils/tabKeys.ts`). Pages: General (Home screen, Regions, Marks on posters), Appearance, Playback, Subtitles, Downloads, Sources (finding videos, quality, torrent sites, source scores), Privacy, Storage; then Help (parts of the app, Sites that will not load, Technical details, Reports for troubleshooting — folded), Keyboard shortcuts, About. Connection and Advanced are gone as pages: blocked sites is a repair job, and the diagnostics are reports a viewer sends with a bug, so both sit in Help. Each page is a heading and one line; a group is a title and one plain line over one card, no icon; a row is a label and **one** plain sentence, the long text behind ⓘ (`hint`), `note` only for live state. A long list starts as a one-line summary with its action ("Sites searched · 2 of 4 switched on", top 8 of the source ranking). Labels name what the viewer gets ("Keep looking after the first good source", "Sites that will not load", "Look up sites with: Recommended"), mechanism words stay in `keywords`. Destructive actions confirm in place (`ConfirmButton`: question, Cancel focused, red confirming button; Escape backs out); a dialog only when the consequence needs more than a sentence. Toasts only for outcomes a control cannot show (a refused folder, an import's result); "Saved" toasts are gone — the header says changes save automatically. Search results are grouped under their page's name, which opens the page; "Nothing matches" offers to clear the search and is re-read whenever a panel finishes loading (once read, it stood above the row it said was missing). Narrow windows: the page list becomes a scrolling strip at ≤ 760 px of the settings view, rows stack at ≤ 540 px of the content (container queries, so a docked panel counts too). No feature was removed: every control is on some page and on All settings.
- **Never name a `.tsx` and `.ts` alike but for casing.** `settingsLevel.ts` beside `settingsLevel.ts` are **one name on Windows' case-insensitive filesystem**, and module resolution tries `.ts` first — so the import silently resolved to the pure module. A missing named export is an ESM **link** error, not catchable by `ErrorBoundary`: it failed the whole `App.tsx` import graph and **blanked the entire window**. `tsc -b` and `vite build` both refuse it; the gap was shipping without running either. `componentReachability.test.mts` folds every module path to lowercase and checks uniqueness.
- **Reachability has four failure directions**, all invisible to `tsc` and to every passing test:

  | # | Shape | Real consequence | Guard |
  |---|---|---|---|
  | 1 | channel **invoked, never registered** | first-run installer always failed | `electron/ipcSurface.test.mts` |
  | 2 | channel **registered, never invoked** | runtime repair path unreachable | same |
  | 3 | component **built, never mounted** | `ExtensionUpdates` | `src/componentReachability.test.mts` |
  | 4 | module **built, tested, never constructed** | see below | `electron/moduleReachability.test.mts` |

  **The fourth is the most deceptive, because the test suite is what hides it.** A green suite over an unreachable module answers "is this correct?" when the question was "does this run?". The guard checks two shapes: no production importer at all, and — the subtler one — **every production import being `import type`**, which is erased at build time and therefore carries no behaviour. Orphans are allow-listed **with a reason**; an entry without one becomes precedent, and a second test fails on stale entries. Mutation-verified in both directions.
- **Escape is consumed in capture phase, only when it actually closed something.** `VideoPlayer` binds `keydown` on `window` as "leave playback"; 5 of 8 hand-rolled dismiss effects listened on `document` in **bubble** phase without stopping the event, so a menu's Escape also reached the player and called `onBack()` — closing a menu ended playback. `useDismissable` uses `pointerdown`, not `click` (click fires after release, so outside-click-close plus the trigger's own toggle would reopen it).
- **The app is dark-only and must say so.** `.btn-ghost` had no colour and nothing set `color-scheme`, so twenty ghost buttons fell through to Chromium's `buttontext` — near-black on `--bg-card` — along with every native `<select>` popup. `.btn` also had no `:disabled` rule while a dozen bespoke buttons each grew their own.
- Global `:focus-visible` floor (8 `outline:none` sites had no replacement); `prefers-reduced-motion` honoured everywhere; poster cards keyboard-reachable; window bounds persist and clamp to an existing display; one offline banner beats 30 separate provider errors.
- `src/components/Poster.tsx` has an `onError` for the actually-common case (expired/hotlink-blocked scraped posters) — otherwise Chromium's broken-image icon everywhere. Per-call-site `fallback` kept, not one glyph.
- `src/components/EmptyState.tsx` gives every empty route an *action* (search-empty offers "Search all sources", clearing the stored scope).
- `useFlash` replaced 20+ hand-rolled toast timers that **crossed** (a second flash's timer cleared by the first) and leaked past unmount. Durations stay per-call-site (1500–5000ms, deliberate).

### 10.x The home screen: rows, "Show all", the row picker (2026-09-24)

- **Home froze the whole window for seconds, and the cause was the main process, not rendering.** Card states peeked the 1.94MB source cache twice per poster, each a full `JSON.parse`; 738 home cards measured **14,681ms → 9.1ms** after memoising the parse (§12). Each poster also asked `library:getEntryForUrl` on mount — 834 round trips; the bucket now rides on the batched `TitleInteraction.library` and the button asks only when its menu opens.
- **A rail draws at most `RAIL_LIMIT` (20) posters and only when within ~700px of the viewport** (`HomeRow`); it used to draw every item every catalogue returned (834 on one install). The rest is behind **"Show all"**, which opens `CategoryGrid`: the whole row, paging via `discover:more` as the sentinel nears (re-observed after each page, or a short page stalls it one page in). A page that adds nothing new after de-duplication is the end of the row — catalogues shift between requests, so overlap is normal.
- **The grid's state lives in `App` (`homeCategoryState.ts`)**, so a title opened from it returns to the same grid and scroll; Back from the grid restores the rows' scroll after two frames. A page landing after Back must not reopen the grid (unmount guard).
- **Rows are switched on and off per row** (`RowPicker`), grouped by source; a hidden row is **not fetched**. `discover:rows` lists every row without fetching so a hidden one can be switched back on. Stored in `localStorage` (`home_hidden_rows`); the old `home_include_anime` switch is read once and becomes the `trending-anime` row.

### 10.z The detail page holds still while metadata lands (2026-10-19)

The page opens with the provider's answer; a cached catalogue record, four live catalogues and a ratings lookup land over the next seconds. Measured with Chromium's layout-shift API on a running build: a revisited title scored **CLS 0.262** (poster moved 85px, text 54px, then oscillated ±19/63px as the ratings row flickered), a first visit ~0.12; after, **0** and **0.0003**. The causes, each now a rule:

- **No geometry depends on a backdrop.** `.detail-hero--with-backdrop` added 76px of height and padding when a catalogue's backdrop arrived. The frame is constant (`min-height: 440px`); the poster, blurred past recognition, stands in until the backdrop has *loaded* (`useLoadedImage`), which then fades in.
- **Text is pinned to the top** (`.detail-hero__inner { align-items: flex-start }`). Bottom-aligned to the poster, every row added above Play lifted the title.
- **Above Play only what the page opened with**: title, the original title the row or provider carried, the meta line. Below it, latest last: plot + description sources, genres, ratings, fallback note, a catalogue-only original title, provenance. A new late field goes below Play; `detailStability.test.mts` checks the order lexically.
- **Ratings are one request per work, not per render.** `identity` was rebuilt every hero render and keyed the fetch, so every source-count tick refetched and flipped back to loading — for a title with no ratings the row appeared and collapsed repeatedly. Keyed on title/year/type, refined by ids; a refinement never blanks; the newest request wins; the row holds one chip row while the first answer is out and is omitted if none.
- **A refinement of the same page never clears its catalogue record** (`clearsExtended`). The effect re-ran when `detail` refined (snapshot → live, background refresh) — and on every refresh via `providerVideos`, a fresh array each time — blanking backdrop, cast and genres and drawing them again. Now cleared only on navigation; the trailer list is a dependency by content.
- **The cached record is asked for with the page**, not after it draws, so a revisit renders once (it arrived one frame late and every section below rearranged).
- **Loading is the page's own frame** (`DetailHeroSkeleton`, static blocks — a shimmer for ten seconds reads as busy), not a centred spinner the page then replaces. The quiet "showing your saved copy" note lives in the top bar; the failure warning sits below the masthead — inserted above it, each moved the whole page.

What still moves, deliberately: sections below the masthead appear as their data lands (Chromium's scroll anchoring keeps a scrolled reader in place), and a title with no ratings closes its one placeholder row, which moves only the provenance line under it.

### 10.y Standard mode: the player's centre and the first run (2026-09-24)

- **Standard mode shows what a streaming service shows**: the title, "N links found", "Trying link 3 of 12…", and "Skip and play" (Android's skip-loading). No release names, host names, error codes or "Search all sources" — failover and widening happen by themselves (`persistent` sessions, see §7–8). Only when everything, everywhere has failed: one sentence, **Try again / Choose a link / Back**. Developer mode keeps every detail and action.
- **`PlaybackErrorPanel` while a retry is running is not an error.** The forced second attempt at a source (`forceTranscodeRef`) sets `converting`; standard mode shows "Trying another way to play this…" instead of the panel, and "That link did not work — trying another one…" while failover walks.
- **One setup offer, on the first launch that needs it.** `BinarySetupModal` opens once (`localStorage: cs3.setupOffered`) when the download or media components are missing; the runtime is not counted — it provisions itself. Plain copy in standard mode, component names in developer mode.

---

---

## 11. Lifecycle, navigation, shipping behaviour

- **Closing a window is not quitting.** `window-all-closed` used to tear down every service unconditionally (macOS: a dock icon holding a dead sidecar; `activate` reopened onto the wreckage). All teardown lives in `before-quit`, which calls `preventDefault()` and races a 5s deadline — else the window closes but the process survives, locking the cache dir for next launch. The pending service is logged as `shutdown_timeout`.
- **Shutdown is explicit**: `downloadService.stop()`, `extensionUpdater.stop()`, `pluginManager.shutdown()` (kills the JVM), `torrentEngine.destroy()`, mpv. **Any new service owning a socket, handle, timer or child process must wire in here.**
- **A dropped file used to replace the whole app.** `setWindowOpenHandler` doesn't cover top-level navigation (Electron's default for a dropped file), and `setApplicationMenu(null)` meant no View→Reload existed to recover. `will-navigate`/`will-frame-navigate` refuse it; the renderer's `drop` handler routes the file through `media:prepare` instead — this was always possible via `/local/<token>`, the capability existed with no entry point.
- **F12 was bound twice** — `before-input-event`'s `preventDefault()` suppressed the page's own F12 handler, making `ProviderInspector` unreachable. DevTools is `Ctrl+Shift+I` only. Reload is gated on `app.isPackaged` (`Ctrl+R` in a packaged build destroys the renderer mid-playback).
- **A real menu is back** (it was `null`, which broke `Cmd+C` in the search box on macOS since Cut/Copy/Paste are menu *roles* there, and removed Quit/About/zoom-reset). Hidden behind Alt via `autoHideMenuBar`.
- **aria2 probes upward from 6800 by test-binding**, captures stderr, and confirms via a `getVersion` RPC before reporting success. It was pinned to 6800 (which collides most with aria2's own users), used `stdio:'ignore'` so the reason was discarded, and returned `true` from `spawn` returning — but a port conflict is not a spawn error, aria2 dies milliseconds later and `isRunning()` lied. `getLastError()` carries the reason.
- **External links open in the system browser**, never in-app (`setWindowOpenHandler`).
- **The font is vendored.** `@import url('https://fonts.googleapis.com/…')` in `src/index.css` meant a packaged desktop app phoned a third party on every start, invisibly, plus a hang or silent failure offline. Inter is in `src/assets/fonts/` (7 variable-font subsets, 213KB — non-latin subsets kept because provider titles aren't English).

---
