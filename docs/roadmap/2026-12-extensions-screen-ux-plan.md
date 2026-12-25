# Extensions screen: usability analysis and plan

Status: proposal (2026-12-17). Nothing here is built yet. Decisions are listed at the end.

> **2026-12-22:** the screens are now the [Extensions wireframes](./2026-12-22-extensions-wireframes.md): one tab instead of "Your extensions" and "Browse". The analysis and the one-word-per-action rule here still apply.

## 1. What the screen holds today

Measured in `desktop/src/components/extensions/` (35 files, 6,055 lines):

| File | Lines | Role |
|---|---|---|
| `ExtensionsScreen.tsx` | 1,256 | Screen state (26 `useState`), tabs, header, dialogs, bulk bar |
| `EntityInspector.tsx` | 837 | Side inspector for one repository, extension or provider |
| `RepositoryCatalog.tsx` | 794 | Available tab: repository cards and their actions |
| `InventoryList.tsx` | 753 | Installed tree: repository → extension → provider |
| `inventoryView.ts` | 503 | Tree model and row states |
| `bulkSelection.ts` | 406 | Selection rules across the tree, filters and tabs |
| `ExtensionCatalog.tsx` | 432 | Browse results and "Install all" |

Five top-level tabs: **All, Available, Updates, Excluded, Built-in Sources** (`ExtensionsScreen.tsx:112`).

Five overlays or dialogs can stack on the screen: add repository, bulk confirm, bulk install review, regions, adult content. Plus the inspector drawer, the compatibility report, the jobs tray and the update notice.

## 2. Where a user gets lost

**a. Three nouns for one thing.** Users think "source" or "extension". The screen says *repository*, *extension*, *provider*, and *shortcode*. A repository holds extensions; an extension registers providers. Providers appear as their own rows in the tree even though the user chose an extension.

**b. Five tabs with overlapping meaning.** *All* and *Available* both show repositories and extensions. *Updates* repeats a slice of *All*. *Excluded* and *Built-in Sources* are rare states given the same weight as the main work. Tab hints (`ExtensionsScreen.tsx:112`) exist because the names do not explain themselves.

**c. Too many verbs for the same outcome.**
- Install: *Install*, *Install all*, *Install N more*, *Install N extensions*, *Install all N shown*, *Review bulk install*.
- Off and on: *Turn off*, *Turn on*, *Turn off repository*, *Turn off (N)*, the switch in the inspector, *Own switch*.
- Removal: *Uninstall*, *Remove repository* (which also uninstalls what it installed), *Remove from your list* (which keeps installed extensions). Two "remove" actions with opposite consequences.
- Update: per row, *Update all*, and the update notice's *Review*.

**d. Selection is hard to predict.** Selecting a row, *Select all matching*, filter-scoped selection, and "hidden selections are kept but never acted on" (`bulkSelection.ts`) mean the set acted on can differ from what the user sees.

**e. Jargon in standard view.** *Runtime ID*, *Registered providers*, *Recommended tier*, *Own switch*, *status 0*, *shortcode*, *Which addresses work*, *Bulk excluded*, *Built-in*. Several are in the inspector without a disclosure.

**f. Progress is spread out.** Job state appears in the jobs tray, on each row's button, in the sidebar badge, in the bulk bar and in the update notice. "One job per target; a second press joins it" is correct behaviour the user cannot see.

**g. Dialog for every consequence.** Bulk confirm, bulk install review, add repository and the others each have their own layout and button order. A user who has learned one does not know the next.

**h. Density.** Each row can show a name, a status, a count, a version, a language, adult or sensitive flags, a job state, a warning and an action. Scale (hundreds of providers, many repositories) makes the tree the main work surface.

## 3. Target model

1. **Two places, not five tabs.**
   - **Your extensions**: what is installed and on, with one clear status per row (Working, Update available, Off, Failed, Needs attention) and one primary action.
   - **Browse**: what can be added, from one search box, with checkboxes and one *Install selected (n)* button.
   - *Updates* becomes a count on *Your extensions* and a banner with *Update all* when relevant.
   - *Excluded* and *Built-in* move under a single *Hidden and built-in* filter.
2. **Two nouns in the UI.** *Source* (repository) and *extension*. Providers appear only in the inspector, under "What it provides".
3. **Fixed verb set**, defined once and used everywhere:
   - Add (a source), Install (an extension), Update, Turn on / Turn off (per extension or source), Remove (uninstalls too, with the count stated).
   - "Remove from your list" becomes *Stop listing this source*, and it never uninstalls.
4. **Selection that says what it will do.** Every bulk action shows "Acts on 12 extensions" in the bar before the click. No hidden selections.
5. **One progress line.** A single line under the header: "Installing 3 of 5 · Cancel". Per-row job state stays, but the tray is only for history.
6. **One review dialog.** Same layout for install, update, remove and turn off: what happens, how many, what is kept, Cancel and the verb as the button.
7. **Inspector as a slide-over with three sections**: About (plain), What it provides (providers), Actions. Runtime ID, tier, switches and registration details move under *Technical details*, shown in developer mode only.
8. **Speed targets**: the list stays responsive at 300+ extensions (virtualised rows, the same approach as the search grid), and a bulk action shows progress within 100 ms.

## 4. Measures of success

- Install one extension found by search: 2 clicks or fewer, from Browse.
- Update everything: 2 clicks or fewer, from any tab.
- Find a failing extension and see why: 2 clicks or fewer.
- Number of distinct verbs in standard view: from about 15 to 6.
- Jargon terms visible in standard view: 0.
- A first-time user can complete the three tasks above without reading a tab hint.

## 5. Phased plan

**Phase 0 — measure (1–2 days).** Script the three tasks above on a scratch profile with real repositories. Record clicks, time and where people hesitate. This sets the baseline for section 4.

**Phase 1 — vocabulary and copy (low risk).** Unify verbs, rename tabs and labels, move jargon to *Technical details*, and make *Remove* always state the uninstall. Tests pin the label set so it cannot drift.

**Phase 2 — structure.** Merge tabs into *Your extensions* and *Browse*. Add the Updates banner. Add the selection count to the bulk bar. Replace the tray with the single progress line (tray kept as history).

**Phase 3 — dialogs and inspector.** One review dialog. Inspector as a slide-over with three sections.

**Phase 4 — performance and keyboard.** Virtualise the installed list and Browse results. Keyboard: `/` to search, `U` to update all, `I` to install the selection (reuse the existing `I` shortcut on repository rows).

Each phase ships on its own, behind no flag, after the Phase 0 tasks are re-run.

## 6. Decisions needed

1. Keep the tab names *Available* or rename to *Browse*? (Proposed: *Browse*.)
2. Is *Built-in Sources* shown at all to standard users, or only in Advanced? (Proposed: under *Hidden and built-in*.)
3. *Remove repository* uninstalls its extensions. Keep that behaviour, with the count shown in the review dialog? (Proposed: yes.)
4. Should *Update all* run without a review when only version bumps are pending? (Proposed: yes, with a review when a provider's behaviour changes.)
