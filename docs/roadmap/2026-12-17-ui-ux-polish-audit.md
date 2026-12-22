# CloudStream 3 Desktop — World-Class UI/UX Polish Audit

> **Update 2026-12-22.** Settings findings were taken up by the [settings plan](./2026-12-22-settings-plan.md); Extensions findings by the [viewer experience plan](./2026-12-22-viewer-experience-plan.md). Open work: [ROADMAP](./ROADMAP.md) §2.

**Date:** 2026-12-17  
**Scope:** Application-wide micro-polish, visual hierarchy, density, and interaction craft across Dark, Light, and Glass themes.  
**Screenshot Evidence Folder (gitignored):** `.temp/theme_issues/` and `.temp/theme-dark-original/`

---

## 1. Executive Summary

The core appearance architecture (Classic/Glass × Light/Dark/System, contextual dark media isolation for Player & Detail Hero, modal viewport containment, and full-height clickable `HorizontalRail` edge zones) is now in place. To move from "clean and functional" to **world-class, Apple TV / Linear / Plex-grade desktop craft**, the remaining gaps are **micro-polish details**: repetitive badges, visual noise on cards, inconsistent control density, and operational list ergonomics.

---

## 2. Application-Wide Polish Opportunities (Prioritized)

### P0 — High-Impact Visual Noise & Hierarchy

| # | Area | Current Friction | World-Class Polish |
|---|---|---|---|
| 1 | **Catalogue & OTT Poster Cards** | Every poster repeats a top-right `Movie` / `Anime` badge even inside a `Movies` or `Hindi Movies & TV` row, plus bottom-left `Continue` pills compete with poster art. | Omit the media-type pill when the row/filter context already establishes type; reserve it for mixed Search/Library results. |
| 2 | **OTT Brand Banners (`OttPlatformView`)** | Large red/pink gradient banner header (`Netflix`) looks washed out in Light mode and consumes vertical space. | Replace full-width tinted banner with a crisp neutral header + restrained 3px brand accent bar + service mark. |
| 3 | **Global Navbar Density** | `586 sources [586]` displays the source count twice; `Incognito`, `</>`, and `PROFILE Default` each sit in separate bordered boxes. | Show `586 sources` once (drop duplicate inner badge), align all navbar controls to a single 34px height, and group developer tools into a single quiet icon button. |
| 4 | **Continue Watching Deduplication** | Multiple entries for the same canonical title (e.g. `Green Book` ×3) appear side-by-side in Library/Continue Watching. | Group by canonical identity visually with a subtle `+2 sources` cue while preserving all underlying provider records. |
| 5 | **Detail Page Hero Actions** | 7 circular icon buttons sit next to `Play` and `Trailer`, competing for attention. | Keep `Play/Resume`, `Trailer`, `Save`, and `Download` directly visible; fold secondary actions (`Share`, `Sources`, `More`) into one clean `...` menu. |

### P1 — Operational Screens & Data Density

| # | Area | Current Friction | World-Class Polish |
|---|---|---|---|
| 6 | **Downloads Queue** | Completed, paused, and failed tasks share similar card weight; progress bars remain loud on completed items. | Use tabular numerals (`font-variant-numeric: tabular-nums`) for speed/ETA/size; show progress bars only on active/paused/partial items; use quiet hairline rows instead of thick cards. |
| 7 | **History View** | Inline styles still control row spacing and status badges; long titles wrap inconsistently. | Extract History rows to semantic CSS classes with sticky date headers (`Today`, `Yesterday`) and contextual hover/focus action reveals. |
| 8 | **Settings Layout** | Some setting groups still wrap every subsection in heavy bordered boxes. | Use clean section headings + 1px `--border-subtle` dividers and aligned right-hand control columns (Windows 11 Settings / Linear rhythm). |
| 9 | **Extensions Workspace** | Built-in Sources and Updates tabs look great, but `All` / `Available` still carry minor spacing inconsistencies. | Standardize row height (44px), align status pills in a fixed-width column, and keep bulk-action bars contextual to active selection. |
| 10 | **Search Progress & Empty States** | Progress indicator and filter bar shift vertically when results stream in. | Reserve a fixed 32px slim progress bar slot and keep filter chips pinned while results append below. |

### P2 — Micro-Interactions & Native Desktop Craft

| # | Area | Current Friction | World-Class Polish |
|---|---|---|---|
| 11 | **Poster → Detail Shared Element Transition** | Clicking a poster hard-cuts to DetailView. | Add optional CSS View Transitions API (`view-transition-name`) morph from poster to Detail Hero (respecting `prefers-reduced-motion`). |
| 12 | **Keyboard-Focus Tooltips on Compact Sidebar** | Compact sidebar relies on native `title` tooltips which do not appear on keyboard focus. | Wire the shared Tooltip primitive to compact sidebar nav items and OTT marks on both hover and `:focus-visible`. |
| 13 | **Appearance Persistence in Datastore + Backup** | Appearance preferences currently live in `localStorage` (with cross-window `storage` sync). | Mirror appearance preferences into the Electron typed datastore so Backup/Restore includes theme and sidebar preferences. |
| 14 | **Optional Windows 11 Mica / macOS Vibrancy** | Glass currently runs 100% portably in the renderer. | Add a capability-gated `BrowserWindow.setBackgroundMaterial('mica')` / `setVibrancy` adapter behind an opt-in setting after verifying titlebar & mpv compositing on Windows 11. |

---

## 3. Completed in Current Session

- Purged hardcoded white text (`#fff`, `#e5e7eb`, `#d1d5db`, `rgba(255,255,255,…)`) and dark surfaces across CSS and TSX (`DownloadCenter`, `HistoryView`, `ErrorBoundary`, `ProviderInspector`, `MiniPlayerBar`, `StreamingServicePicker`, `sources.css`, `index.css`, `ui.css`, `extensions.css`).
- Fixed `backdrop-filter` containing-block modal clipping on Search Source Modal and Profile PIN Dialog.
- Isolated Video Player, source panel, saved-source dropdown, and Detail Hero into dedicated dark media contexts.
- Replaced dull blue `.poster-source` pills with quiet neutral metadata captions and upgraded `.play-button-overlay` / `.detail-art__play` to frosted glass circular play buttons.
- Replaced header rail arrows with 44px full-height clickable `HorizontalRail` edge zones across Home, OTT, Cast, and Trailers, with hover-only scrollbars.
- Replaced the 5-row wall of Saved Pages provider chips in `LibraryView` with a compact source selector when `providers.length > 6`.
