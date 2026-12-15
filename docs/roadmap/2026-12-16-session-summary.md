# 2026-12-15 / 2026-12-16 — Engineering Session Summary

Comprehensive record of all changes landed on branch `feat/2026-12-updates` across **18 commits** (`8a85bf0`..`c5068fa`).

---

## 1. Player Seeking, Timeline Navigation & Responsiveness (Issue #39)

**Commits:** `3653dd3`, `c5068fa`

### Root Causes Identified
1. **120 ms blanket debounce** in `VideoPlayer.tsx` delayed every single click and ±10 s keypress before dispatching to `<video>` or `mpv`.
2. **Exact-frame decoding on ±10 s skips & scrubbing in `mpv`**: `['seek', seconds, 'absolute']` invoked mpv's default `--hr-seek=absolute` (full GOP frame-by-frame decode), whereas standalone mpv's `LEFT`/`RIGHT` uses fast keyframe seeking.
3. **`playback-restart` overhead & 200 ms coalesce lag**: `mpvEngine.ts` ran `applyStoredSubtitleStyle()` (8 sequential IPC `set_property` round-trips) on every seek, forced `state = 'playing'` even when paused, and held the post-seek `time-pos` snapshot behind `COALESCE_MS = 200 ms`.
4. **No in-flight seek coalescing in `MpvEngine`**: rapid seeks queued sequentially on the named pipe instead of superseding intermediate targets with the latest position.
5. **Triple-firing seek bar & broken drag state**: React's `onChange` on `<input type="range">` cleared `scrubbingTime` on every drag pixel, `onPointerUp` fired `seekTo` a second time, and click bubbling to `onSeekClick` fired it a third time.
6. **Hardcoded 400 ms settling timer**: remote seeks taking >400 ms allowed stale pre-seek `time-pos` updates to snap the timeline backward.
7. **Missing explicit demuxer back-buffer**: backward `-10s`/`-30s` seeks on high-bitrate 4K streams could miss RAM cache.

### Changes
- **`desktop/src/components/player/seekController.ts`** (+ **`seekController.test.mts`**, 8 tests):
  - Leading-edge **0 ms immediate dispatch** for single seeks on direct/HLS/DASH/mpv streams, with **50 ms trailing burst coalescing** for rapid consecutive skips/scrubbing and **100 ms debounce** for live FFmpeg transcodes (`isConverted`).
  - Accumulates rapid `seekBy` deltas from the latest requested target so no inputs are lost.
  - Uses `'fast'` (keyframe) mode for skips `|delta| >= 5 s` and live scrubbing, and `'exact'` mode for fine ±3 s nudges and final drop/click.
  - Anti-snapback `acceptEnginePosition` / `onSeekSettled` ignores stale pre-seek positions until the engine lands near target (or a 1.5 s safety cap elapses).
- **`desktop/electron/media/mpvEngine.ts`**, **`desktop/electron/main.ts`**, **`desktop/electron/preload.ts`**:
  - Added optional `mode?: 'fast' | 'exact'` to `mpvSeek` / `externalSeek` (`absolute+keyframes` vs `absolute`) and in-flight seek coalescing in `MpvEngine.seek()`.
  - Moved `applyStoredSubtitleStyle()` to `file-loaded` only; `playback-restart` now calls `deriveState()` (preserving paused state) and `deliver()` immediately.
  - Added `--demuxer-max-back-bytes=128MiB`.
- **`desktop/src/components/VideoPlayer.tsx`**:
  - Wired `SeekController` into `seekTo`, `seekBy`, `<video>` `timeupdate`/`seeked`, and `NativeEngineStage` `onProgress`.
  - Fixed `<input className="player__seek-input">` to stop click bubbling, track scrubbing cleanly via `isScrubbingRef`, scrub live in `'fast'` mode, and flush an `'exact'` seek on `onPointerUp`.

---

## 2. Player Options (`...`) Menu & Minimal Default Toolbar

**Commit:** `c5068fa`

- **`desktop/src/components/player/PlayerCopyMenu.tsx`**, **`desktop/src/components/VideoPlayer.tsx`**, **`desktop/src/components/PlayerSettings.tsx`**, **`desktop/src/sources.css`**:
  - Extended the in-player Options (`...`) menu with a **Controls** section using persistent toggle switches (menu stays open while toggling):
    - **Playback speed** — off by default (`player_show_playback_speed` / `playback_speed_enabled_key`).
    - **Aspect ratio** — off by default (`player_show_aspect_ratio` / `player_resize_enabled_key`).
    - **Player switcher button** — off by default (`player_show_native_player_btn`, synced with Settings).
    - **Buffered time** — off by default (`player_show_buffered_time`), keeping the clock as a clean `running / total` display that toggles to remaining time on click.
    - **Download button** — **on by default** (`player_show_download_btn`); toggling off hides the toolbar download button and closes the download panel if open.
  - Replaced the plain `Play in ...` text items under `Copy` with a dedicated **Open in player** section featuring app-specific icon badges (VLC cone, mpv, desktop media players, system default), subtitles, and hover launch arrows.

---

## 3. Developer UI Inspector Overhaul (App Source Only, Live Content & Rendered Items)

**Commit:** `3baddf5`

- **`desktop/vite-plugins/sourceLocator.ts`** (+ **`sourceLocator.test.mts`**, 10 tests):
  - Added `describeSourceNode()` and dev-server middleware `/__cs3-debug/node?loc=src/...:line:col` reading only `src/` files via TypeScript AST to return the exact JSX `snippet`, meaningful `bindings`, and enclosing `.map()` / `&&` / ternary `conditions`.
- **`desktop/src/components/devtools/inspectorModel.ts`** (+ **`inspectorModel.test.mts`**, 13 tests):
  - Enforced strict `src/`-only filtering (`isAppSourcePath`) across hierarchy, owner, immediate children, handlers, and `openSource` — zero library, framework, or `node_modules` files/props/trees.
  - Filtered `visibleProps` to exclude `undefined`, `children`, `className`, `style`, `tabIndex`, `role`, `aria-*`, and `data-*`.
  - Added `describeContent()` (rendered text, input value/checked, link, image), `findRepeatedItemPosition()` (`Item N of M`), and `groupChildComponents()` (`PosterCard ×24`).
  - Removed verbose `Role` / `Data & Dependencies` / raw `Contexts` clutter from both UI and `formatForAgent()`.
- **`desktop/src/components/devtools/UiInspector.tsx`** & **`uiInspector.css`**:
  - Displays exact source location + JSX snippet, **Content & Rendered Items** (current content, item position, JSX bindings/conditions, grouped app child items), app-only **Source tree**, meaningful **Props**, filtered **State**, and app **Interaction** handlers.
  - Removed the `Show library and framework components` toggle and redundant sections; moved parent/child DOM navigation to compact header icon buttons.

---

## 4. Onboarding & Live First-Run Activation

**Commit:** `4d51e53`

- **`desktop/electron/cs3/bootstrap.ts`**, **`desktop/electron/main.ts`**, **`desktop/electron/mediaTranscoder.ts`**, **`desktop/src/components/FirstRunBanner.tsx`**, **`desktop/src/components/MediaComponentsCard.tsx`**, **`desktop/src/components/extensions/useExtensionCatalog.ts`**, **`desktop/src/components/regions/RegionOnboarding.tsx`**:
  - Set bootstrap locale before creating the window so first-run region suggestions never see an uninitialised fallback.
  - Refreshed the extension catalog live on bootstrap and provider-load events (no restart needed).
  - Guarded `RegionOnboarding` against late event overwrites and stale optional-tool selections.
  - Re-showed `FirstRunBanner` when a new bootstrap run starts in the same session.
  - Invalidated transcoder encoder cache, playback capability cache, and dependency snapshots across all tool install and preference paths.

---

## 5. Search & Navigation Improvements

**Commit:** `531dfb4`

- **`desktop/src/views/SearchView.tsx`**, **`searchUiState.ts`** (+ tests), **`resultGroups.ts`** (+ tests), **`tabNavigation.ts`** (+ tests), **`App.tsx`**:
  - Added hidden providers management and a dead-row visibility toggle persisted in search UI state.
  - Expanded tab navigation and result group helpers with unit test coverage.

---

## 6. Scrolling Fixes Across Dialogs & Workspaces

**Commit:** `93f29f9`

- **`desktop/src/components/SourcePicker.tsx`**, **`desktop/src/components/search/SourceScopeDialog.tsx`**, **`desktop/src/components/extensions/extensions.css`**, **`desktop/src/sources.css`**:
  - Wrapped grouped results in `SourcePicker` with a flex scroll container (`.source-picker__scroll`).
  - Replaced RAF-dropping scroll handler in `SourceScopeDialog` with synchronous `scrollTop` updates and clamped resync on list length changes.
  - Bounded `.ext-workspace` grid rows to `minmax(0, 1fr)` so `InventoryList` and `EntityInspector` always scroll within the viewport.

---

## 7. Extensions Manager Workspace v2 Redesign & Fixes

**Commits:** `8a85bf0`, `53819e3`, `4c478ee`, `c68d69c`, `4ce90a0`, `0147b62`, `48aec13`, `a9de4bc`, `9fd7d48`, `edb0764`, `fad7a9d`, `bee1ae5`

- **Architecture & Planning Docs:**
  - Added `2026-12-extensions-manager-redesign-review.md`, `2026-12-15 cs3-extensions-workspace-v2.md`, and `Source Cache and Adaptive Search Architecture.md`.
- **Workspace & Inspector (`InventoryList.tsx`, `EntityInspector.tsx`, `ExtensionsScreen.tsx`, `inventoryView.ts`, `inspectorModel.ts`):**
  - Built virtualized `InventoryList` (switched to flow-based virtual padding for smooth scrolling and instant Clear-all reset) and bidirectional `EntityInspector` with navigation history trail (replacing `RepositoryInspector`).
  - Added 50/50 split layout, keyboard navigation, expand/collapse all, global Install all, Exclude/Invert matching with bulk Turn off and Uninstall, Regions & Export actions, and floating activity tray.
  - Reclaimed vertical workspace height with ambient on-demand filters and hid non-working extensions by default with an on-demand toggle.
- **Updates & Concurrency (`extensionUpdater.ts`, `extensionJobs.ts`, `pluginManager.ts`, `ExtensionUpdates.tsx`):**
  - Decoupled update downloads from installation and added configurable concurrency (default 5, presets 3/5/10/20, runtime `setConcurrency(1..20)`) with unit tests.
- **Filtering, Flags & Inventory Recognition (`FilterBar.tsx`, `inventoryView.ts`):**
  - Canonicalized language filter chips with SVG `FlagIcon` rendering instead of flag emoji.
  - Fixed recognition of added repositories and installed extensions in All inventory, Clear-all synchronous reset, and multi-region repository language filtering at repository, extension, and provider levels.

---

## Verification Summary (Current Session)
- `node --experimental-strip-types vite-plugins/sourceLocator.test.mts`: **10/10 passed**
- `node --experimental-strip-types src/components/devtools/inspectorModel.test.mts`: **13/13 passed**
- `node --experimental-strip-types src/components/player/seekController.test.mts`: **8/8 passed**
- `node --experimental-strip-types electron/media/mpvEmitPolicy.test.mts`: **14/14 passed**
- `bun run test ipc`: **5/5 passed**
- `node_modules/.bin/tsc -b`: **passed (0 errors)**
