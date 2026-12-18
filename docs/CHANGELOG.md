# Project Change Log

Chronological day-by-day record of changes, features, and bug fixes across the project.
**Format:** newest date first, `HH:MM` local time + short 1–2 line summary (max 3 lines) + commit hash/area. Keep entries compact—no essays.

---

## 2026-12-18
- `13:10` **feat(extensions)** : Cards/List/Table on every table (Installed, Browse, Updates, Hidden); multi-select dropdown and text filters; opaque sticky header; Built-in is a tab that opens its dialog; Sources-on notes clip and expand; Extensions overrides moved after the lazy extensions.css (fixes the squeezed drawer); Downloads get Expand/Collapse all and a compact theme-safe group card.
- `11:40` **fix(ui)** : Player dialog actions (bring playback back, pick episode/source, mismatch warning) on the shared Button; streaming-page 18+ badge, notice and row error get dark light-theme colours (pastel-on-light).
- `11:05` **fix(ui)** : Library status filters use the History pill style with tighter spacing under the tabs; Home Rows and Categories pickers use theme tokens (were dark-only in light theme).
- `10:45` **feat(extensions)** : Inspector identity is one chip line (repository, version, language, types, count), About is a visible chevron section open by default, inspector capped to a side column so the table keeps its width.
- `10:20` **feat(extensions)** : Installed (extensions, repositories), Browse (cards/list/table), Added by you and Hidden are now one shared `DataTable` (search, per-column filters, sorting, column choice, select all/invert); Built-in sources open from the ⋯ menu as a dialog; Show in inventory reveals the row; drawer text no longer squeezed.

## 2026-12-17
- `19:35` **feat(extensions)** : Repository drawer picker: one header that changes with the selection (Install/Uninstall/Invert/Clear), no avatars, one-line descriptions, row buttons on the shared Button.
- `19:31` **feat(extensions)** : Browse cards cut to name, two-line summary, language and one action; project/community links and first-run note moved into the repository drawer.
- `19:29` **feat(extensions)** : Installed tab opens as one flat extension list (switch + tick per row, repository as a label, sticky Turn on/off/Uninstall bar); the repository tree is one click away via the Extensions/Repositories switch.
- `19:24` **feat(extensions)** : Installed tab (was All): one primary Install action plus a Bulk actions menu (exclude matches, turn off, uninstall, expand/collapse, show unavailable) instead of six inline controls.
- `19:18` **feat(sources)** : Seven unreachable, switched-off torrent sites (Nyaa, BitSearch, TheRARBG, Comet, KnightCrawler, YTS, AnimeTosho) fold behind "Show N hidden sites"; Test all skips them; EXT Torrents stays.
- `19:11` **fix(search)** : Search sources chips: tick, flag, name and count laid out in a flex row with gaps (they were glued together in one text span).
- `19:10` **fix(detail,sources)** : Adult notice button now turns adult content on (ask mode); a session unlock alone did nothing while the setting was Off. Torrent Test all runs 12 sites at once (was 3).
- `19:05` **fix(settings)** : Page list wraps onto rows instead of scrolling sideways; every label visible, no shift-scroll.
- `19:01` **feat(settings)** : One navigation: the settings page list is a single horizontal strip with title and search on one line (no second sidebar); page descriptions hidden; the sticky strip stays while scrolling.
- `19:01` **docs(settings)** : Longest settings descriptions cut to one short line (eight rows, privacy, Regions); support banner copy one line.
- `18:57` **feat(extensions)** : Browse cards: title row shows state only (installed, unverified, installing); category, language, shortcode and source move to the subtitle line; "verified" no longer badged on every card.
- `18:57` **fix(ui)** : Recommended good-score text uses the accent-light token (~3.4:1 to 6:1+ contrast on dark and light). Settings → Appearance icon cards checked in both themes; minimise button on Button.
- `18:54` **refactor(player)** : Play/pause, mute, fullscreen and episodes buttons on `Button` (aria-pressed); 33 raw buttons left, 4 with badges. Not checked in a real playback.
- `18:54` **check(ott)** : Streaming page rendered with stubbed titles (4 theme/navigation combinations): titles keep their colour; the reported white-on-white bug is not reproduced.
- `18:50` **feat(player)** : Saved-source controls before the saved list ("Save as source"); source panel shows Resume search after a stop; provider chips scroll with the wheel; source titles truncate with full text on hover.
- `18:50` **feat(export)** : Copy as Markdown in the source export menu (same report as the Markdown download).
- `18:45` **feat(ui)** : Library tabs (Watching / Bookmarks / Saved searches); "Saved pages" renamed "Bookmarks"; poster play buttons solid and always visible; PIN field focused on unlock.
- `18:45` **feat(ui)** : Icon choice cards (`ChoiceCards`) for Appearance, playback speed, player minimise, background, scrolling and high-performance policy; source explorer checkboxes and All/None links restyled; built-in sources collapsed behind an eye; history and detail-link contrast fixed; Home settings text shortened.
- `18:36` **feat(settings)** : Disclaimer group at the end of Settings → About (adapted from the README; plain prose). Analytics and diagnostics were already on by default when configured; unchanged.
- `18:34` **fix(ui)** : Light-theme contrast: incognito pill and keycaps use tokens, detail back button is a solid pill, ranking badges use status tokens; download remove is quiet until hover.
- `18:34` **feat(extensions)** : Tab "Available" renamed "Browse"; "Built-in" shown only to advanced users (falls back to All).
- `17:40` **docs(roadmap)** : Extensions screen usability analysis and plan (`2026-12-extensions-screen-ux-plan.md`): where users get lost, target model, phases, measures, decisions.
- `17:36` **refactor(player)** : VideoPlayer icon toggles on `Button` (aria-pressed); 4 converted, 35 raw buttons left in the core player (unverified in a real playback session).
- `17:35` **refactor(ui)** : Source picker group chips on `Chip`; the download group episode count is a badge, not a chip.
- `17:33` **refactor(ui)** : Library and History chips on `Chip`; btn-class and icon-only buttons across components and views on `Button` (302 raw buttons left, mostly tree, card and row controls).
- `17:29` **refactor(ui)** : Bulk move of plain `btn`-class and icon-only buttons across components and views onto `Button`; leftover `btn` classes dropped; spinners and fills kept.
- `17:14` **refactor(player)** : Mini bar, resume toast, up-next, error panel, external players, episode and resolve overlays, floating window and source/subtitle icon buttons on `Button`/`Chip`; inline-styled buttons removed. VideoPlayer left as is (no visual check path for the core player).
- `17:10` **refactor(ui)** : Streaming picker, variant chips, extension filter chips (`ext` `Chip` now wraps the shared one), trailer results and DetailView back/season/episode controls moved onto `Button`/`Chip`.
- `17:08` **refactor(player,detail)** : PlayerDownloadPanel, DetailHero plot choices and title search, ReviewsAndExplanations and TrailerPopup buttons moved onto `Button`/`Chip`; trailer surfaces keep their dark palette by design.
- `16:17` **refactor(player)** : SourcePanel header, group chips, search pills and source-group refresh/remove on `Button`/`Chip`; SubtitlePanel choice, preset and reset buttons on `Chip`/`Button`; toggled icon buttons get an `aria-pressed` style.
- `16:00` **refactor(player)** : Copy menu rebuilt on the shared `Menu` (toggles, headings, placement above); `Menu` gains `checked`, `heading`, `keepOpen`, `placement`; 19 dead `player-copy__*` rules removed.
- `20:20` **docs(agents)** — Corrected `AGENTS.md` counts to measured values: 61 sidecar `@Test`s, 249 suites (247 fast, 2 slow), 404 `ipcMain.handle` calls; README test counts aligned.
- `20:08` **docs(readme)** — Rewrote root `README.md`: added the as-is, no-hosting, no-piracy, no-liability disclaimer at the top; corrected setup commands (`bun run setup`), test counts and stale claims (WebView host is built).

- `18:55` **fix(extensions)** — Removed dead orphan components (`BulkActionBar.tsx`, `SourceTree.tsx`, `ProvenancePanel.tsx`) left unreferenced after the Extensions tab consolidation, fixing `componentReachability.test.mts` across CI checks.
- `18:40` **fix(library)** — Fixed `Menu` prop (`label`) and `MenuItem` fields (`trailing`, `separatorBefore`) in `LibraryView.tsx` so `tsc -b` and `bun run dist:installer` succeed cleanly.
- `18:04` **feat(player)** — Added a quiet bottom-right floating startup notification (`ResumeLastMediaToast`) offering one-click Continue for the last in-progress media from the previous session, respecting adult mode and auto-dismissing when ignored or when playback starts.
- `17:58` **feat(player)** — Auto-start playback as soon as first discovered/widened sources arrive with a live background search pill, added muted buffering bytes-received/speed readout across torrent/mpv/HLS, added an ambient opt-out bottom-right prev/next source switcher above the timeline, rebound `C` to mini-player toggle (keeping `V` for subtitles), and expanded Source Panel Markdown export with full current media, playback, provider and retrievable stream metadata.
- `17:22` **fix(player)** — Fixed player and trailer timeline seeking, arrow-key shortcuts (±10s/±3s), pointer-capture scrubbing, and trailer A/V playback sync: prevented transport/volume range sliders and checkboxes from hijacking keyboard arrows, routed `TrailerPopup` through `SeekController` with `avoidNativeEngine: true`, scoped `MediaTranscoder` process cleanup per spawn so overlapping seeks never kill the new stream, enabled `delay_moov` on dual-input trailer muxes, and filtered `pickPromoStream` to prefer stereo AAC over E-AC-3/5.1.
- `16:58` **feat(media)** — Recover same-origin HLS masters on demand. Verify each selected rendition at reload, reject nested or protected playlists and decode separate audio and video in the FFmpeg fixture.
- `16:51` **fix(media)** — Pass an absent trailer group heading as an optional prop so ungrouped trailers typecheck and keep their fallback label.
- `16:50` **fix(ui)** — Fixed screenshot-audited Light/Glass regressions: removed navbar/sidebar `backdrop-filter` modal clipping, themed `ui-menu__list`, isolated Video Player/source panel/saved-source menu and Detail Hero dark contexts, purged rgba-white/light-hex text across About/Episodes/Behind the Scenes/Ratings/Detail Nav, fixed OTT & Built-in Sources inputs, calmed Cast placeholders, omitted `0 min per episode`, adopted `HorizontalRail` in Cast/Trailers/OTT with hover-only scrollbars, and compacted Library Saved Pages filters.
- `16:49` **feat(media)** — Recover inline JSON HLS and DASH manifests with bounded parsing and same-origin checks on reload. Added moving live windows and a real VOD decode fixture.
- `16:43` **feat(media)** — Cancel superseded player and trailer preparations, share probes until their last viewer leaves, and bound manifest and segment reads even if the origin ignores Range. Refreshes supersede stale cache writes.
- `12:48` **fix(ui)** — Completed appearance visual craft remediation (F1–F10): purged hardcoded white text and dark surfaces across views/CSS, replaced dark missing-poster holes with shadowless `ImageOff` placeholders and theme-aware skeletons, unified hover/selected states, upgraded Glass materials (luminance elevation, edge-light, subtle noise, optical typography, motion curves, WCAG AA accents), fixed RTL/gap-aware stable rails, contrast-safe compact sidebar marks, and cross-window theme sync.
- `13:00` **docs(roadmap)** — Reviewed the five-module "Apex Predator" PRD against the code: adopted, reframed or declined per module (Module 1 evasion declined); added `docs/roadmap/2026-12-17-apex-predator-master-prd-review.md` and its ROADMAP row. Docs only; nothing run.
- `14:00` **docs(roadmap)** — Expanded the Apex Predator review into a full per-module document (goal, current state, design, IPC impact, acceptance, decisions D-1…D-8); Module 1 is recorded as proposed, not declined. Docs only.
- `12:08` **feat(ui)** — Added centralized appearance system (`appearanceModel`, `AppearanceContext`, `theme.css`) with System/Light/Dark palettes, Classic/Glass styles, reduced-transparency/motion fallbacks, collapsible adaptive sidebar (`expanded`/`compact`/`auto`), shared `HorizontalRail` controls in `HomeRow`, and Appearance settings panel.
- `11:58` **feat(media)** — Added structural FLAC, Ogg audio, WAV and MP3 recovery and offline audio-only playback. FFmpeg now emits timed AAC fragments without mapping a missing video track.
- `11:50` **feat(media)** — Remember verified in-app conversions for matching automatic renderer retries. Scope evidence to the authorized source, profile, provider revision and runtime, with expiry and a 128-entry cap.
- `11:42` **feat(media)** — Recognize completed Matroska and WebM files by their EBML structure, validate clear track tables and preserve language selection and video-only playback. Finite local inputs stop at EOF.
- `11:23` **feat(media)** — Added opt-in recovery from matching completed MP4 downloads for range and transport failures. Guarded local reads preserve profile and file identity. Real FFmpeg fixtures cover seeking, denial, playback and audio conversion.

## 2026-12-16

- `18:27` **refactor(extensions)**: Applied ambient data-first UI polish across Extensions — grouped header options into one menu, removed noisy tab badges, demoted `Install all` to ambient, redesigned `ExcludedTab` with hairline rows/contextual actions/pagination, folded Updates automation toggles into `Update settings`, and replaced `BuiltInSources` category pills with quiet inline metadata.
- `18:16` **feat(extensions)**: Respected disabled repositories/extensions, user-uninstalled extensions, and bulk-install exclusions across `planRepositoryInstall` and `planCatalogInstall`; added bulk install review dialog (`BulkInstallDialog`), consolidated Installed into All, and added the Excluded tab (`ExcludedTab`) (#56).
- `18:08` **feat(search)**: Anchored infinite-scroll provider loading (`SearchTail`) with a centered "Load more results" button directly above "Also returned by these sources" in `SearchView.tsx` so scrolling or clicking fetches more providers without scrolling past unrelated rows.
- `17:52` **fix(search)**: Matched trailing release years (e.g. `Reva 2018`), compound/hyphenated spellings (`Spiderman` vs `Spider-Man`), `originalTitle`, and Latin diacritics in `resultGroups.isRelevant` so real matches stay in Matching results instead of collapsing under "Also returned by these sources".
- `17:12` **feat(media)** Added opt-in recovery for mislabeled clear playlists and isolated inspection records by viewer. Fixed native DASH, protected retries and concurrent proxy startup.

- `12:33` **fix(release)**: Replaced `electron-builder`'s `dmgbuild` step with mount-free `hdiutil create -srcfolder` (plus `ditto` + `/Applications` symlink) in `tools/package/build-installer.mjs`, eliminating macOS 15 `hdiutil: couldn't eject "diskN" - Resource busy` failures.
- `12:13` **fix(release)**: Disabled Spotlight indexing on macOS CI runners (`release.yml`) and added macOS DMG detach-and-retry recovery in `tools/package/build-installer.mjs` to fix `hdiutil: couldn't eject "diskN" - Resource busy` on `macos-15-intel`.
- `11:56` **ci(release)**: Upgraded `actions/setup-java` (`v4` → `v5`) and `actions/cache` (`v4` → `v5`) in `.github/workflows/release.yml` for native Node 24 support; logged deferred CI/runtime and major dependency upgrades in `docs/roadmap/ROADMAP.md`.
- `11:49` **ci(beta)**: Removed the `master`-only branch restriction in `.github/workflows/beta.yml` so beta prereleases can be dispatched from feature branches as well as `master`.
- `11:36` **feat(release)**: Hardened `tools/package/release.mjs` with change detection since the latest `vX.Y.Z` tag, clean-tree/upstream-sync/merge-state guards, surgical `desktop/package.json` version edits, `--only` commit + atomic push, and unit/git tests (`release.test.mjs`).
- `11:25` **docs**: Established `docs/CHANGELOG.md` and added project-level rule in `AGENTS.md` requiring compact daily session entries for all changes.
- `11:21` **feat(sources)** (`6dcaae0`): Extracted missing stream file sizes from titles and URLs (`extractSizeBytes` / `resolveSourceSize`) in `contentService`, `SourcePanel`, and `SourcePicker`.
- `11:20` **feat(ui) / fix(extensions)** (`99d32a8`, `d154739`): Synced extensions, updates, and search scope with the 18+ adult toggle; hid only adult-only extensions when off.
- `10:57` **feat(privacy)** (`952a724`): Updated default consent settings and clarified the privacy notice.
- `10:53` **feat(release)** (`c416a8e`): Added version check and release script for `package.json` updates.
- `10:40` **feat(package)** (`ab282bc`, `08b6120`): Added root `package.json` with project setup and management scripts.
- `03:53` **feat(source-picker)** (`dc1cbdb`): Redesigned `SourcePicker` modal (1-row header, single-line provider strip, compact 2-line clickable rows) and expanded full selectable source metadata on the `Info` icon.
- `03:44` **feat(source-picker, source-panel)** (`ca5dc7c`): Moved torrent folding per provider group so `Show N more torrents` renders only inside its expanded group instead of floating below collapsed groups.
- `03:40` **fix(player)** (`13bd7ab`): Auto-closed and hid all player side panels (`Episode`, `Source`, `Subtitle`, `Download`) when entering mini player mode.
- `03:38` **feat(sources)** (`6e009e1`): Persisted source group collapse state and filter-bar toggle in `localStorage`; added per-provider Refresh (cache invalidation + re-fetch) and Remove actions in `SourcePanel` and `SourcePicker`.
- `03:28` **fix(media)** (`77064f8`): Fixed proxied DASH `.mpd` inspection (`hintDash` from `originUrl`), routed HEVC DASH to native `mpv` under `auto`, fixed file `<BaseURL>` & XML `&amp;` rewriting in `mediaProxy`, and aligned `DetailView` failover order.
- `03:24` **feat(source-filter, playback)** (`a641641`, `b6488c2`): Highlighted quality and file size in accent blue in `SourcePanel`; switched source failover to walk sequentially one by one in `SourcePanel` grouped order.
