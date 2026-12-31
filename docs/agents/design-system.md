# Design system — controls and forms

One design language for every interactive control in `desktop/src`. This file is the
audit that started it (2026-10-07), the decisions, the component catalogue, and what is
still to migrate. **New controls use these components; a one-off control needs a reason
written next to it.**

## 1. Audit (before)

Counted over `src/**/*.tsx` and the four stylesheets, 2026-10-07.

| Finding | Count | Consequence |
|---|---|---|
| `.btn` family (`btn-primary/secondary/ghost/danger/sm/icon`) | 253 uses | The de-facto system — kept as the source of truth. |
| `ext-btn` — a second button system on the extensions screen | 39 uses, 8 files | Same roles, different radius/height/font; looked like another app. |
| `icon-button` + `ext-icon-button` — two icon-only buttons | 36 + 5 | Different hover, no shared focus or disabled style. |
| Bespoke `*__btn` classes in `sources.css` | 55 | Each with its own sizing. |
| `<button style={{…}}>` — inline-styled buttons | 39 in 19 files | Sizes hand-typed per call site (`0.76rem`, `0.75rem`, `0.72rem` for the same "compact" role). |
| `.input` class | used in History, **defined nowhere** | Those selects rendered as unstyled native controls with inline overrides. |
| Search fields | 6 hand-built (navbar, Settings, extensions filter, streaming picker, History, facet search) | Different Escape behaviour (some cleared, some closed, some did nothing), different clear buttons. |
| Switches | 2: `settings__switch` (a checkbox dressed as a switch, 11 uses) and the extensions `Toggle` (`aria-pressed` on an icon) | Neither announced itself as a switch. |
| Dialogs | 8 `modal-backdrop` shells + 6 hand-built `position: fixed` overlays | Escape on bubble in some (the player behind also saw it), close buttons in different places, Cancel left in some and right in others. |
| Action menus | 8 `role="menu"` implementations | No keyboard navigation in any. |
| Dropdown filter (`FacetMenu`) | 11 uses | Good model — but no arrow-key navigation and no `role="option"`. |
| Distinct `font-size` values / `border-radius` values in the CSS | 55 / 33 | The visible symptom of all of the above. |
| A "Select all visible" button that selected everything | 1 | Extensions screen; fixed in the bulk-management work. |
| A Settings "Download folder" control that saved nothing | 1 | Fixed in the storage work (`download_directory`). |

## 2. Decisions

- **Extend, don't add.** `.btn` and `FacetMenu` were already right in shape; they became the
  system. The new layer is `src/components/ui/` (components) + `src/styles/ui.css` (styles,
  loaded after `index.css`/`sources.css` so it wins equal-specificity ties) + control tokens
  in `index.css :root`.
- **Tokens, not numbers.** `--control-height` (36) / `-compact` (28), `--control-radius`
  (8) / `-compact` (6), `--control-font-size` (0.85rem) / `-compact` (0.78rem),
  `--control-padding-x`, `--control-bg/-hover/-active`, `--control-border/-hover`,
  `--control-focus-ring`, `--control-disabled-opacity` (0.45), `--control-danger*`,
  `--control-ambient-hover/-active`, `--control-selected-bg`, `--field-gap`.
- **Variants are emphasis, not new controls.**

  | Variant | Use | Button class |
  |---|---|---|
  | default | most actions, Cancel | `btn-secondary` |
  | prominent | the one main action of a view or dialog | `btn-primary` |
  | ambient | blends into the surface until pointed at: toolbars, Select all, contextual search | `btn-ghost` |
  | destructive | uninstall, delete, clear — the confirming button | `btn-danger` |
  | *(modifier)* compact | dense toolbars, rows, filters | `btn-sm` |
  | *(modifier)* danger text | a destructive action that is **not** the main one (a row's trash, "Clear all" in a header) | `btn--danger-text` |

- **Native where native is better.** `Select` is a styled native `<select>` (keyboard,
  type-to-find, screen readers for free). `Checkbox`/`RadioGroup` are native inputs.
  `Switch` is a `button role="switch"`. Custom popups only where a native one cannot do
  the job: `FacetMenu` (counts, search inside, multi-select) and `Menu` (commands).
- **One behaviour per control.** Search: Escape clears, then blurs, consumed only when it did
  something. Dialog: Escape consumed in capture, focus moved in (to Cancel for a destructive
  dialog) and restored on close, Tab trapped, `dismissable={false}` while work it started is
  running. Menus and dropdowns: ArrowDown opens, Up/Down/Home/End move, Enter/Space choose,
  Escape closes and refocuses the trigger, Tab closes.
- **Dialog actions:** bottom right, Cancel before the main action; optional content (a
  "remember" checkbox, a secondary Refresh) at the start of the row (`DialogActions start`).
- **Forms:** `FormField` owns label/`htmlFor`, `aria-describedby` (helper or error),
  `aria-invalid`, required marker `*` / "(optional)". Error replaces helper; never both.

## 3. Catalogue — `src/components/ui`

| Component | What | Notes |
|---|---|---|
| `Button` | every button | `variant`, `size="compact"`, `icon` (lucide, sized by `BUTTON_ICON_SIZE`), `loading` (spinner, `aria-busy`, disabled), `iconOnly` (TypeScript requires `aria-label`). |
| `Dialog`, `DialogActions` | every modal | `title`, `description`, `icon`, `tone`, `size` sm/md/lg/xl (xl: poster grids — "View all", filmography), `footer`, `initialFocus`, `dismissable`, `step` (a dialog with pages: one `Dialog`, a new `step` for each page; a new `Dialog` would open and flash again). |
| `FormField` | label + control + helper/error | render-prop gives the control its id and aria wiring. |
| `Input` | text-like input | `.ui-input`; `size="compact"`; `aria-invalid` turns it red. |
| `SearchInput` | every search field | variants `default` / `compact` / `ambient`; `meta` (a count), `shortcut` hint, clear button. The navbar's media search is deliberately its own, larger control. |
| `Select` | native select | `options` or children; `size="compact"`. |
| `Checkbox`, `RadioGroup` | choices | label + description in one click target; `indeterminate`. |
| `Switch` | an immediate on/off setting | `muted` for "on, but silenced by an ancestor" (extensions tree). |
| `Menu` | a list of commands | items with `description`, `icon`, `tone: 'danger'`, `disabled`; `trigger` render-prop for an icon-only `Button`. The **list-screen header** pattern (History, Library, Downloads; Extensions tabs use the table bar below): compact title, one muted status line (`.screen-head__meta`), then on the right **find (`ScreenSearch`) first**, the one bulk action that applies now, and the rest in one `MoreHorizontal` menu. Under it, `.screen-toolbar`: `type-tabs` for what to show on the left, compact `Select`s / view tabs on the right. Explanations go in an `InfoHint` (ⓘ), not a paragraph under the control. |
| `SelectionToolbar`, `SelectMark` | bulk selection on a list screen (Library, History, Downloads — PRD §116) | State from `useListSelection(idsOnScreen)` (`src/utils/listSelection.ts`): the selection is always intersected with what is on screen, so a category switch or refresh can never leave a hidden item selected for removal. Entered from a quiet "Select" (ambient button or the screen's `MoreHorizontal` menu), never shown by default. The bar is always count · All · Invert · None · the screen's own actions · Remove · Done; Remove confirms in place ("Remove 5? Press again") unless the screen keeps its own dialog (`confirmRemove={false}`, Downloads). `SelectMark` is a `role="checkbox"` with a name and a tick/dash, `overlay` for poster cards; `state` takes a boolean or `groupState(...)` for a parent row. Failures stay selected and the `status` line says how many. Inside a dialog (the series episodes panel) it is shown at once, with no Done (`onDone` optional) and `disabled` while the dialog is busy. |
| `FacetMenu` (`components/FacetMenu.tsx`) | dropdown / filter / selector / multi-select | counts, search inside the list, clear on the trigger, `multiple`, `loading`, `emptyLabel`, `trigger="icon"` (the filter button beside a table heading); an option's `icon` (flag, glyph) shows in the list and on the trigger when it is the one pick; `section` heads the options of one kind (Live's Source: playlists, extensions, open lists). Elevation is `--shadow-popover`. |
| `DataTable` (`ui/DataTable.tsx`) | any list managed in bulk | One bar: **one** `SearchInput`, toolbar, Filters (opens a `FacetMenu` row under the bar), Columns, Cards/List/Table. Every column filters unless it says `filter: false` (action columns): `select` columns get a multi-select `FacetMenu` (multi-valued cells via `values`, option pictures via `choiceIcon`), `text` columns a text box; a column that names no kind gets one from its values (`tableModel.resolveFilters`: up to 12 distinct labels → `select`; names, URLs, versions, numbers → `text`). Number columns compare: `>2`, `<=10`, `1-5`. In the table view each shown column filters from a small filter button beside its heading (`FacetMenu trigger="icon"`, or the text chip's icon form), shown on hover or focus and lit with a count while set, never a permanent row of controls; the Filters row keeps the screen's own menus and hidden columns' filters; list and card views keep everything in the Filters row. A screen whose own menu narrows a column passes it as that column's `filterControl(place)`. List view lays rows on one subgrid (`listWidth` per column) so trailing switches and buttons line up; with `onRowClick` the whole row or card opens it, its own controls and anything in a portal excepted. **Details and nesting (2026-12-19):** with `onRowClick`, the title cell (table) and the list row carry a quiet ⓘ (`detailsLabel`, default "View details") that opens the same details as the name; it lights on row hover or focus. `renderExpanded(row)` (with `canExpand`, `expandLabel`) puts a disclosure arrow before the name and draws what the row holds under it, full width, on a recessed band with an accent hairline (table and list views; rows that hold nothing keep an empty slot so names line up). A table drawn inside a row is the same `DataTable` with its own bar and a capped scroll; pass `views={['table']}` there. Clicks inside an expansion never open the outer row. Extensions pictures (flags, content/category/verdict icons, `LanguageFlags`, `IconChips`) come from `extensions/facetIcons.tsx`. A screen that searches for itself passes `search` (the box stays the table's) and `filterControls`/`filterCount`/`onClearFilters` for its own menus; never a second search field above the table. Extensions columns and labels (Language, Content, Category, Repository) come from `extensions/extensionFacets.ts`. **Column layout (table view, `ui/useColumnLayout.tsx`, rules in `utils/columnLayout.ts`):** drag a heading, or press and hold it, to move its column anywhere (a floating copy follows the pointer, an accent line marks the drop, Escape cancels, a drag never sorts); drag a heading's right edge to resize (min 56 px, max 960), double-click it or press Enter on it to fit the contents; the ⋯ beside a heading (or a right-click) moves, fits, collapses to a 36 px strip, hides, or resets; Alt+Shift+←/→/Home/End moves the focused heading; arrow keys resize on a focused edge. The browser lays the table out until the first resize, fit or collapse; that freezes every shown column at its drawn width (`table-layout: fixed`, an empty last column takes the slack). Order, widths and collapsed columns persist per `name` (`cs3.table.<name>.order|widths|collapsed`); Columns › Reset columns clears them. List and card views keep the screen's own order. |
| `ScreenSearch` (`components/ScreenSearch.tsx`) | find on this screen | `SearchInput` ambient behind an icon; Ctrl+F. |
| `FloatingTray` | a background-activity window (extension jobs, bulk episode downloads) | `label`, `summary`, `tone` busy/paused/failed/done (status icon colour), `count` (shown when minimised), `view` collapsed/open/minimized, `onClose`, `positionKey` (drag position saved per window; double-click the title bar resets), `footer`. Bottom-right by default, kept on screen. Title bar tools are ambient icon buttons: Show/Hide the list, Minimise, Close. Rows go in `ul.ui-tray__list`, the footer hint in `.ui-tray__hint`. A dialog whose work goes on in such a window offers **Minimise** (prominent, `Minus` icon) instead of Close while it runs. |

## 4. Migration status

**Drift, counted 2026-12-09** (audit AUDIT-0008): 619 raw `<button>` outside `src/components/ui` (159 shared `<Button>`), 266 private `btn` class uses, 446 inline `style={{…}}`. `electron/codeRules.test.mts` fails if raw buttons grow past its ceiling; lower the ceiling when a migration brings the count down. The Downloads row (`DownloadCenter.tsx`) and History's selection marks moved to `Button` and `SelectMark` in this pass. Every hover reveal that shows something actionable has a `:focus-within` or `:focus-visible` twin (AUDIT-0009).

Done in this pass:

- Extensions: all 39 `ext-btn` → `.btn` family; `ext-icon-button` → `icon-button`; `Toggle`
  draws `Switch`; filter-bar search → `SearchInput`, status select → `Select`; bulk bar,
  confirmation and catalogue toolbar on `Button`/`Dialog`. `.ext-btn*`, `.ext-toggle*`,
  `.ext-search*`, `.ext-select` CSS deleted.
- Settings: 11 `settings__switch` → `Switch` (CSS deleted); "Find a setting" → `SearchInput`;
  Storage panel on the `.btn` family.
- Library: status select → `Select`; "N saved sources" → `Button`; the hand-built sources
  overlay → `Dialog`; search → `ScreenSearch`.
- History: header actions → `Button`; export dropdown → `Menu`; type/sort selects → `Select`
  (the undefined `.input` is now defined anyway); confirm-clear overlay → `Dialog`.
- Dialogs: delete download, download confirmation, season download → `Dialog`
  (their own Escape listeners removed).
- Source export menu → `Menu`. The streaming services window → `Dialog`, `SearchInput`, `FacetMenu`, `SelectionToolbar`.
- Downloads, Extension updates, Components, Player settings, Error boundary: inline-sized
  buttons → `btn-sm` (/ `btn--danger-text`), disclosures → ambient buttons with `aria-expanded`.
- `.btn`, `.btn-*`, `.icon-button` restyled on the tokens; `.input` defined.

After: `<button style={{…}}>` 39 → 21; `ext-btn` 39 → 0; `settings__switch` 11 → 0;
hand-built `position: fixed` overlays 6 → 4; dialog shells outside `ui/Dialog` 8 → 4.

Done 2026-10-19: `Navbar` Clear/Search → `Button` (placeholder and incognito tooltip shortened); `ContentHoverCard`, `MediaComponentsCard`, `HistoryView` inspector delete → `Button`; `LibraryBucketSelector`'s compact dropdown redrawn on the `.ui-menu__*` classes (`menuitemradio`, `--on`) and its trigger's selected state is `.bucket-trigger--on`; `DetailHero`'s More menu → `Menu`. `Menu` gained `header`, item `leading`/`trailing` and `separatorBefore` (the profile menu uses all four). The sidebar's "V8 Sandbox Active" chip is developer-mode only (`.sidebar__status`): true, but nothing a viewer can act on. `<button style={{…}}>` outside the player: 15 → 4 (two of them data colours). The compact bucket dropdown is reachable only through the hover card, which is switched off (`ENABLE_HOVER_CARD_PREVIEW`), so it is typechecked, not seen running.

Done 2026-12-09 (Settings redesign, `library-and-ui.md` §10): every Settings page draws its controls from the kit. Player, Subtitles, Downloads, Home, Regions, Privacy (Incognito's checkboxes → `Switch`), adult content, extension sandbox, Sources (indexer rows, quality filters), source scores (`ProviderRankingPanel`: checkboxes → `Switch`, row actions → `Button`), Sites that will not load (the DNS choice cards → one `Select`, "Look up sites with"), Storage, Backup (two rows), Help (`UnifiedComponentManager`: per-part actions in a `Menu`), updates and About → `Button`/`Select`/`Input`/`Switch`. Subtitle size presets → one slider with tick marks. `SettingRow` gained `description` (one plain line, always shown); `SettingGroup` gained `description` and stopped folding by default. Left on raw controls, on purpose or for later: the restore review steps inside `BackupPanel`, and the diagnostics panels (`StartupProfilePanel`, `ExtensionIssuesPanel`, `DiagnosticsPanel`; under Help → Reports for troubleshooting, drawn flat inside that group by CSS in `sources.css` without changing them). Two settings-only pieces sit beside the kit: `settings/ConfirmButton.tsx` (confirm in place: the resting button is `default` or `ambient`, never red; the question, Cancel with focus, and the `destructive` confirming button replace it; Escape backs out) and `SettingMore` (non-row content folded under a group's More options).

Still to migrate — each is a bounded follow-up, listed so nobody re-audits:

| Where | What | Why it was left |
|---|---|---|
| `VideoPlayer`, `MiniPlayerBar`, `PlayerDownloadPanel`, `SubtitlePanel` | player overlay buttons | The player is a deliberate "glass over video" variant; it needs a `player` tone on `Button` designed against video, not a mechanical swap. Since 2026-12-18 the main player's top and bottom bars share one look, scoped in `styles/playerChrome.css` after the trailer player; the remaining raw `icon-button`s there still want the `Button` swap. |
| `SourcePicker`, `BinarySetupModal`, `TrailerPopup` | dialog shells | Large custom layouts (and a focus trap in `BinarySetupModal`); move the shell to `Dialog` one at a time, with a look at each. |
| `ProviderInspector`, `HistoryView` inspector drawer | `position: fixed` side panels | A drawer is a different pattern from a dialog; add `ui/Drawer` first. |
| `HomeView` (one `marginLeft`), `ProviderInspector` (developer tool) | 1–2 inline-styled buttons each | Small; take them with the next change to each file. `SubtitleSettings` swatches and the marks in `ServicesDialog` keep an inline *data* colour on purpose. |
| `CopyErrorButton`, `PlayerCopyMenu`, `SourceProfileBar`, `CataloguePicker`, `Sidebar`, `LibraryBucketSelector` (detail variant) | own `role="menu"` implementations | Move to `Menu` (or `FacetMenu` where they select a value). |
| 37 native checkboxes outside Settings switches | `<input type="checkbox">` | Move to `Checkbox` where a label sits beside it. |
| `sources.css` bespoke `*__btn` classes | 55 | Delete as their call sites move to `Button`. |

**Not verified in a running Electron app** (it cannot launch in the cloud container). Checked:
`tsc -b`, oxlint, the test suites, and static renders of the components with the real
stylesheets in headless Chromium.

## 5. Enterprise UI & UX Standard (2026-11)

- **Content before controls:** Primary information (titles, media identity, progress, exceptions) leads every card and row. Normal states remain visually quiet; signal by exception.
- **Surface, spacing, typography, elevation, and motion tokens** (`src/index.css :root`):
  - Surfaces: `--surface-base` (`--bg-dark`), `--surface-sunken` (`--bg-sidebar`), `--surface-raised` (`--bg-card`), `--surface-hover`, `--surface-overlay`, `--surface-subtle`.
  - Borders: `--border-subtle`, `--border-default` (`--border-color`), `--border-strong`.
  - Typography scale: `--text-xs` (`0.72rem`), `--text-sm` (`0.78rem`), `--text-base` (`0.85rem`), `--text-md` (`0.94rem`), `--text-lg` (`1.1rem`), `--text-xl` (`1.35rem`).
  - Spacing scale: `--space-1` (`0.25rem`) through `--space-6` (`1.5rem`).
  - Elevation & motion: `--shadow-sm`, `--shadow-md`, `--shadow-lg`, `--duration-fast` (`120ms`), `--duration-normal` (`180ms`), `--ease-standard`.
- **Card readability rule:** `SearchView`'s virtual grid relies on `POSTER_INFO_HEIGHT = 72` (`searchVirtualGrid.ts`). Any card carrying extra metadata or inline controls (such as Library cards via `.library-card .poster-info`) must opt into `height: auto; min-height: 72px; overflow: visible;` instead of clipping inside 72px, and must not stack overlapping badges in the same poster corner.
