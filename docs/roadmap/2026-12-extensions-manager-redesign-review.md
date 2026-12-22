# Extensions Manager Redesign — review, architecture and roadmap

> **Status 2026-12-17 (Plan or proposal; not a statement of current code).** A repository-wide check found 4 file name(s) here that no longer exist in the code, e.g. `SourceTree.tsx`, `BulkActionBar.tsx`, `src/components/extensions/inventoryModel.ts`. The text below is kept as written at its date. See [docs/doc-status-register.md](../doc-status-register.md).

Status: review and proposal, 2026-12-15. Source-only inspection of HEAD `d137dad`. No app run, no screenshots reviewed (none were attached to the session), no benchmark, no code changed. Interaction counts are click-path counts taken from the code, not measured timings.

> **2026-12-22:** the screens in §4 are replaced by the [Extensions wireframes](./2026-12-22-extensions-wireframes.md). Kept for its inventory and eligibility analysis.

Scope: the Extensions screen and the services it calls. Other screens are out of scope.

Evidence read: `ExtensionsScreen.tsx`, `useExtensionFilters.ts`, `useCatalogListings.ts`, `useExtensionCatalog.ts`, `useExtensionJobs.ts`, `FilterBar.tsx`, `SourceTree.tsx`, `RepositoryCatalog.tsx`, `ExtensionCatalog.tsx`, `BuiltInSources.tsx`, `ExtensionUpdates.tsx`, `JobsTray.tsx`, `CatalogInstallBar.tsx`, `BulkActionBar.tsx`, `BulkConfirmDialog.tsx`, `AddRepositoryDialog.tsx`, `bulkSelection.ts`, `catalogInstall.ts`, `extensions.css`, `types/plugin.ts`, `extensionJobs.ts`, `extensionUpdater.ts`, `newExtensions.ts`, `newRepositories.ts`, `repositoryDirectory.ts`, `nativeProviderRegistry.ts`, `pluginManager.ts` (`getProviderTree`, enable setters, `addRepository`, `planRepositoryInstall`, `removeRepository`), `main.ts` job runner, `backup/datastoreCategories.ts`, plus the shared UI catalogue (`src/components/ui/index.ts`).

---

## 1. Assessment of the current screen

### 1.1 What ships today

`ExtensionsScreen` is one 658-line component that owns four tabs and all of their shared state.

| Tab | What it shows | Source |
|---|---|---|
| **Installed** | Repository → extension → provider tree for installed archives, with enable switches and a bulk bar | `SourceTree.tsx`, `bulkSelection.ts` |
| **Browse** | Curated + synced repository cards; a modal right-hand drawer previews one repository's extensions | `RepositoryCatalog.tsx`, `ExtensionCatalog.tsx`, `AddRepositoryDialog.tsx` |
| **Built-in Sources** | Native providers (Internet Archive, PeerTube, IPTV), Stored Stremio add-ons and Jellyfin/Emby servers; two add forms always visible | `BuiltInSources.tsx` |
| **Updates** | Update summary, check, update all, ignore/restore, failures, updated history, and the automation switches | `ExtensionUpdates.tsx` |

Shared pieces already exist and work: `FilterBar` with multi-select content tags, language/category facets, debounced query; `FilterBar` status options per tab; `useExtensionCatalog` (re-read after mutation, never predict the cascade); `useExtensionJobs` (module-level whole-snapshot store); `ExtensionJobQueue` (3 concurrent, one job per target, join/refuse rules); `planCatalogInstall`; `BulkConfirmDialog`; `ProvenancePanel`; `CompatibilityReport`; `JobsTray`.

### 1.2 Gaps against the requested experience

| # | Gap | Current evidence | Consequence |
|---|---|---|---|
| G1 | Four tabs, not one inventory with task views | `TABS` in `ExtensionsScreen.tsx`: Installed, Browse, Built-in Sources, Updates | Seeing whether an available extension is installed, enabled or updatable means switching tabs |
| G2 | Available repositories and their contents are separate | `useCatalogListings` runs only when `tab === 'repositories'` **and** a query/facet is active; it reads `peekRepository` per catalogue repo into a session `Map` | There is no complete "available" projection. Unchecked repositories have no total, and "Not checked" cannot yet be shown honestly |
| G3 | No flat provider projection | The only provider view is leaves under Installed; Browse only lists installed deep matches | Searching for a provider by name does not show its origin when it is uninstalled, disabled, or in a repository not opened |
| G4 | Relationship drawer is modal and Browse-only | `RepositoryCatalog` drawer has `.ext-drawer-backdrop`, `role="dialog"`, `aria-modal="true"`, fixed `clamp(420px, 50vw, 780px)`; backdrop blocks the list | The workspace is not usable while inspecting; no inspector for an installed extension/provider; no one-step jump from provider to extension/repository |
| G5 | Adding a repository is minimal | `AddRepositoryDialog`: URL input, a native `<select>` of unseen directory addresses, "Look first" / "Add"; no name match against existing records, no resolved identity before add, no install option in the same review | Duplicate aliases can be added; the user cannot tell what was resolved or choose Add + install |
| G6 | Bulk actions cover Installed only; selection is hidden from other tabs | `BulkActionBar` is always rendered above the installed tree; `ExtensionCatalog` keeps a separate local `picked` set; no repository selection, no install/update selection | "Select all", "Install eligible" and "Update selected" are not one model; two selection systems can disagree |
| G7 | Repository-level selection and actions are absent | `planBulk` accepts `ext:` and `prov:` keys only; no repo keys | Cannot select repositories, enable/disable them together, install eligible from several, remove several, or exclude them |
| G8 | Bulk enable/disable always opens a modal | `BulkActionBar` calls `onAction(verb)` for all three verbs; `BulkConfirmDialog` handles `uninstall`, `disable`, `enable` | Routine reversible changes cost a dialog; only broad/destructive/costly actions should need review |
| G9 | "Select all matching" covers only mounted/visible tree rows and full installed tree; no filtered install selection, no invert across an Available set | `selectMatching(visibleTree)`; `selectEverything(state.tree)`; `matching.size` | Cannot select filtered uninstalled extensions, newly available extensions, repositories, or providers outside the installed tree |
| G10 | Install planning is Browse-search only | `planCatalogInstall` is built only when `narrowed` (query, categories or languages non-empty); an unread repository is queued whole only when `matchedItself`; `RepositoryCatalog` cannot install with no filter | No global "Install available"; no preview by repository/extension/constraint; no main-side revalidation or immutable target snapshot |
| G11 | Eligibility model is incomplete | `planCatalogInstall` excludes installed, queued, `status === 0`, adult-only, duplicate. It does not know exclusions, disabled parents, trust, unknown listing status, or partial discovery | A plan cannot truthfully say what it leaves out; future broad automation would silently override intent |
| G12 | No persistent exclusion for extensions, providers or general repositories | Only `cs3_removed_repositories` (blocks directory auto-add until re-add), `extension_ignored_updates`, and the three disabled sets (`cs3_disabled_*`) exist. Uninstall has no durable "do not reinstall" record; `planRepositoryInstall` clears the removed-repository record on read/add before anything is installed | Manual Install all, Browse install, and direct installs can re-add something the user removed; "excluded" cannot be represented |
| G13 | Built-in Sources ignores its own data model | `NativeProviderSummary` has `requiresConfig`, `capabilities`, `sections`; the screen renders description, types, adult, toggle and Remove only | No capability cue, no edit/configure for add-ons or servers, no connection retest, no search/filter/bulk |
| G14 | Built-in copy makes a false claim | `BuiltInSources.tsx`: "Ship with the app — nothing to install, and they cannot break on an update." | Network and credentials can fail. The sentence hides the main failure mode |
| G15 | Two add forms are permanently visible, with hand-built inputs | `BuiltInSources.tsx` renders `.ext-builtin__addrow input` and plain buttons; uses `<input type="password">`, not shared `SecretInput` | Visual weight, no shared form semantics, inconsistent with `docs/agents/design-system.md` |
| G16 | Updates does not have task filters or selected updates | `ExtensionUpdates.tsx` groups `waiting`, failed, ignored, completed. Automation switches live inline in the same component | Cannot view All / Available / Failed / Ignored / Updated recently; cannot update a chosen subset; Automation is not one named place |
| G17 | Activity is a permanent strip, not an on-demand panel | `JobsTray` renders whenever any job exists; auto-opens on failure; no batch grouping, no retry-all-failed, only queued cancel | Failed work is visible but noisy; job history and batches read as one long list; no "Activity" button with count |
| G18 | `filterTree` repository-name match leaves an empty parent | It keeps a repository when its name/URL matches even if every extension was filtered out; it does not add children | Search for a repository name in Installed can show a collapsed row with nothing under it |
| G19 | Alias normalisation is duplicated and drifting | `RepositoryCatalog` has local `normalizeRepoUrl` / `repositoryKey`; main has `canonicalRepoAddress` / `repositoryIdentity` in `newRepositories.ts` | A repository can be "installed" in one place and "not installed" in another; duplicate detection is not one rule |
| G20 | Search state and view context are not modelled | One `FilterBar` state is shared across tabs; updates/built-in have no filter bar; tree open/closed state lives in `SourceTree`; drawer state and scroll are not preserved across view changes | Context loss when moving between related items; the same query means different searches per tab |
| G21 | Performance work is unstarted | No list or tree virtualisation; `SourceTree` maps every visible node, every provider; `RepositoryCatalog` maps all cards; job snapshots rebuild all rows; no measurements at 1,400 / 5,000 records | Large inventories will freeze or lag. Targets in the spec are targets, not results |
| G22 | Backup and restore do not treat extension intent as one category | `cs3_removed_repositories` and `extension_ignored_updates` are not named in `datastoreCategories.ts`; they fall through to `other` | User intent survives only under a generic section, and a new exclusion store would do the same unless classified |
| G23 | Provider identity is the display name at runtime | `getProviderTree` sets `provider.id = provider.name`; `bulkSelection` keys providers by name; extension identity is `internalName`, repository identity is URL/id | Two same-named providers cannot coexist in a keyed selection; exact origin cannot be kept if a design keys only on name |

### 1.3 Existing defects to fix on the way (not redesign work)

- Installed search for a repository name shows a repository row with zero visible extensions (G18). Decide explicitly: either include its children for a repository-name match or do not keep an empty parent. The brief allows children only on explicit repository intent.
- "Cannot break on an update" copy (G14).
- Alias duplication (G19): make the main-process identity functions the only rule; remove local copies from the renderer.
- `BulkConfirmDialog` is used for routine enable/disable (G8).
- `planRepositoryInstall` persists the repository and clears its removed record even before the user confirms installing anything (G12). Planning must be side-effect free.

---

## 2. Capabilities to preserve and reuse

| Capability | Where it lives | Keep as is |
|---|---|---|
| Enable cascade and effective state | `pluginManager.ts`: `enabled`, `effectivelyEnabled`, disabled sets, adult gate | Main stays authoritative; renderer re-reads after mutation |
| Whole-tree read model | `getProviderTree()`: repository → extension → provider with provenance | Extend into a single joined read model; do not duplicate storage |
| Filter semantics | `matchesTags` (OR inside facet), `matchesLanguages`, `matchesQuery` (AND across facets), `tagLabel`, `languageLabel`, dynamic facets | Keep names, labels and counts; add explicit result counts |
| Installed bulk rules | `bulkSelection.ts`: select matching, everything installed, invert, split shown/hidden, fold providers into selected extensions, busy exclusion, no double action, change-only counts | Generalise by adding keys; keep tested rules |
| Catalog install plan | `catalogInstall.ts`: installed/queued/down/adult/duplicate exclusions, unread repository rule | Extend input with intent, trust, parent state and discovery coverage |
| Update engine | `extensionUpdater.ts`: newer + republished, ignored (manual and auto), notices, warnings, atomic install, rollback, daily schedule | Do not reimplement comparison or scheduling in the renderer |
| New-extension rule | `newExtensions.ts`: first look records only; only used repositories; down/adult skipped; known list prevents return | Feed it exclusions instead of inventing a second rule |
| Directory sync and removed repositories | `repositoryDirectory.ts`, `newRepositories.ts` | Generalise to exclusion intent; keep its auto-add rules |
| Job queue | `ExtensionJobQueue`: 3 at once, one job per target, install/update join, uninstall refuses conflict, whole snapshots, 120 ms coalesce, serialised JVM load | Extend with intent checks and batch metadata; do not add a parallel queue |
| Native registry | `nativeProviderRegistry.ts`, `nativeProviders/*`: 3 built-ins, Stremio add-ons, Jellyfin/Emby; same adult gate and disabled set | Keep separate IDs and storage; add no fake repository |
| Shared UI | `Button`, `Dialog`, `DialogActions`, `Menu`, `SearchInput`, `Select`, `FormField`, `Input`, `SecretInput`, `Checkbox`, `Switch`, `SelectionToolbar`, `SelectMark`, `FacetMenu` | Use these; no third kit |
| Notices and update tab entry | `ExtensionUpdateNotice` opens Updates via `initialTab` | Keep |

---

## 3. Proposed information architecture

### 3.1 One joined inventory, five task views

Views are filters over one read model, not five components with separate stores.

| View | Question it answers | Contents | Default |
|---|---|---|---|
| **All** | What do I have and what could I add? | Every known repository, installed extension, registered provider, and available extension from checked listings; grouped, default collapsed | Yes (remember last view) |
| **Installed** | What is on disk? | Installed repositories → extensions → providers; includes disabled, excluded, pending activation and broken rows | |
| **Available** | What can I add? | Repositories (curated, directory, custom) and their known installable extensions; includes unread repositories with "Not checked" | Replaces Browse |
| **Updates** (4) | What needs maintenance? | Installed extension records with pending, failed, ignored or recently updated state; one row per extension | |
| **Built-in Sources** | What ships with the app or is a direct connection? | Native providers only, same list/inspector pattern, separate IDs | |

Saved filter shortcuts, not tabs: **New**, **Excluded**, **Disabled**, **Failed**, **Ignored**. Each is a named predicate over the same inventory, shown as a removable filter chip.

### 3.2 Header and controls

- Header line: `Extensions` · `64 repositories · 1,366 installed · 1,008 enabled providers` with each count defined before it is shown.
- Account: `not checked` when a catalogue repository has no stored listing; never show `0 / 0`, never guess a denominator.
- Header actions: **Activity** (with running/waiting/failed count), **Refresh**, **Automation**, **+ Add repository**. One prominent action per surface; on Available without a selection or query, **Install available** is the main action if eligible work exists. On Updates, **Update all** is main. On Installed, none is globally prominent.
- View tabs as above.
- One filter block, not two: global inventory search (`Search repositories, extensions and providers`), scope selector (Everything / current view), More filters (state, compatibility, source, language, category), active filter chips with Reset. The existing Category and Content chip rows stay, in that order.
- Quiet row: Group by (Repository · Extension · Provider), Sort, Select, View options (density, collapse all, column choices).
- Rows: Name, Language / Content, Installed, State, row menu. Grouped views show repository/extension rows with counts; expanding shows children. No hover-only command: row menu button and `Shift+F10` / context-menu key open the same menu.

### 3.3 Search and scope rules

- Inventory search matches repository name/URL/aliases, extension name/`internalName`/author, provider name/extension/repository, and listing plugin name when a listing is loaded.
- Search stays inside the current view. If matches exist outside it, show one explicit line: `12 matches outside Installed — Show in All`. Never expand the current view's scope silently.
- Repository-name match: show the repository, and show its children only when the user explicitly chooses to see repository contents (or when the existing "repository matched" rule is deliberately confirmed). A description-only match never reveals all children.
- Keep filter/query/scroll/open rows while opening or closing the inspector and when switching between related records. Remember per-view query/filters for the session; restore them on Back from a detail route.
- Status options per view are derived from what can actually change the result; do not show a status that would filter nothing in that view.

### 3.4 Counts vocabulary

| Count | Definition | Source |
|---|---|---|
| Repositories | Rows in the repository inventory (installed + catalogue/directory known + custom) | `installedRepositories`, `official`, `installedPlugins` provenance |
| Installed | Installed extension records | `getInstalledPlugins()` / tree |
| Providers (registered) | Providers registered by installed extensions | tree |
| Providers (enabled) | `effectivelyEnabled === true` after own flag, ancestors and adult gate | tree |
| Available | Extensions in a checked listing that are not installed | stored listing; unknown when never read |
| Updates | Installed extensions with a non-ignored pending update from the last check | updater cache + ignored map |

Repository counts are counts of repositories; extension counts are counts of extensions. Never add them into one "selected N" without naming each kind.

---

## 4. Low-fidelity mockups

### 4.1 All (default, grouped by repository, comfortable density)

```text
Extensions   64 repositories · 1,366 installed · 1,008 of 1,204 providers enabled
                                                        [Activity 3] [Refresh] [Automation] [+ Add repository]
 All | Installed | Available | Updates 4 | Built-in Sources

 [Search repositories, extensions and providers...............] [Everything v] [More filters]
 CATEGORY  All  Regional  Community  Movies & Shows  Anime  Official
 CONTENT   Movies  TV Series  Anime  Anime Films  Asian Drama ...
 [All states v] [Group by repository v] [Sort: Name v] [Select]

 Name                         Language / Content       Installed    State
 v Adam Knight Mega Repo     Multilingual             113 / 160    Mixed          [...]
   | AnimeExt                Anime                     v1.2.0       On             [...]
   | HindiExt                Movies                     —            [Install]      [...]
 > CNC Verse                  Multilingual              46 / 47     Mixed          [...]
 > German Providers           German                     0 / 45     [Install all]  [...]
 > Arabic Media Repo          Arabic                    35 / 35     On             [...]
   ...
 70 repositories shown · Listings checked today 09:42 · 3 repositories not checked   [View options]
```

### 4.2 Inspector docked beside the inventory (desktop)

```text
Inventory (still usable)                    | CNC Verse                      [Close]
> CNC Verse            46 / 47              | Repository · community
  AniKoto             Installed            | 46 of 47 extensions installed
> German Providers                          | [Install 1] [On] [More v]
                                            | Extensions (47) | About
                                            | [Search within repository]
                                            | AniKoto             [On]    [...]
                                            | BilibiliProvider    [Install]
```

- ~320–420 px right dock, resizable; no backdrop, no dimming, list remains interactive.
- Narrow window: full-width detail with Back; list state kept.
- Clicking a row sets the inspector's subject; clicking a related item (provider → extension → repository) moves the inspector there with a breadcrumb/back path, not a new modal.
- Information order: title, origin, effective state + reason, primary action, About, Technical details (version, maintainer, hashes, URLs, compatibility, raw errors) collapsed.
- Zero-provider extension states are named separately: `Pending activation`, `Extractor only` (only when known), `No registration`, `Blocked`, `Runtime unavailable`.

### 4.3 Selection mode

```text
[32 selected] [All matching] [Invert] [None] | [Enable 8] [Disable 12] [Install 7] [More v] [Done]
```

- Enter by Select, checkbox, keyboard shortcut, or Shift-click range.
- `All matching` selects the complete filtered result set, including off-screen/virtualised rows in the current scope.
- `Invert` complements within that same result set. `None` clears it.
- Parent marks are tri-state. Selecting a repository/extension acts on its matching descendants unless the user explicitly picks the whole parent; overlapping targets are deduplicated.
- Scope change or view change does not silently carry a hidden selection into an action. Either clear with a notice, or show `N selected outside this view` with a way back; the action bar only counts in-scope targets.
- Only eligible counts appear on buttons. Ineligible selected rows stay selected with a reason in the plan (excluded, disabled parent, busy, adult gate, unchecked, trust).
- Failures stay selected for retry.
- Routine single enable/disable and bulk enable/disable act immediately (bulk with undo where safe). Uninstall, remove repository, broad install, exclusion changes and policy changes open one scope review.

### 4.4 Global install review (no query needed)

```text
Install 38 extensions?                                      [Cancel] [Install 38]
-------------------------------------------------------------------------------
 From 4 repositories:
   CNC Verse                                      2 new extensions
   German Providers                              31 new extensions
   Arabic Media Repo                              5 new extensions
   New repository: AnimeVault                   +1 repository, 3 unread
 Left out: 12 installed · 3 excluded · 2 adult · 1 marked down · 4 duplicate
 Not checked: 3 repositories — listing unavailable. [Check again]
 [x] Re-check listings before starting
```

- If coverage is partial: title says `Install 38 checked extensions`; never call it all.
- Counts by entity: repositories added, extensions downloaded, already installed, excluded, disabled-parent, marked down, adult-gated, duplicate, unavailable, trust-required.
- Provider counts are not promised before install: "Providers become known after each extension loads."

### 4.5 Updates

```text
Updates 4                                                       [Check now] [Update all 4]
Checked today 09:42 · 61 repositories answered, 1 failed       [All] [Available 4] [Failed 1] [Ignored 2] [Updated recently]
------------------------------------------------------------------------------------------------------------
 AnimeExt        CNC Verse            v1.2.0 → v1.2.1            Pending     [Update] [Ignore] [...]
 BilibiliExt     CNC Verse            v2.0.0 rebuilt            Pending     [Update] [Ignore] [...]
 HindiExt        Hindi Hub            v1.0.0 → v1.0.2            Failed: checksum mismatch   [Retry] [...]
 OldProvider     German Providers     update to v0.9.1           Ignored     [Restore] [Retry] [...]
------------------------------------------------------------------------------------------------------------
 Earlier update 1.2.0 still works; failed update left it in place.
 Updated recently (3)                                                                    [Show]
```

- Failed update row shows the failure and the working installed version separately.
- `Check now` reports coverage: `61 checked, 1 failed`; never "up to date" after a partial check.
- Ignore/restore, retry all failed, retry ignored explicitly (one review because it changes policy), ignore selected.
- No automation switches here; the header's **Automation** opens the panel.

### 4.6 Activity panel (nonmodal, right side or overlay panel)

```text
Activity                                                     [Cancel waiting] [Clear finished] [x]
3 running · 5 waiting · 1 failed
------------------------------------------------------------------------------------------------
 Batch: Install 7 from CNC Verse                             2 done · 3 running · 2 waiting
   AniKoto             Installing · translating             [finish safely]  (active, not cancellable)
   BilibiliProvider    Downloading 64%                       [Cancel waiting]
 ...
 Batch: Install 2 from Arabic Media Repo                    1 failed · 1 done
   XProvider           Failed: archive hash mismatch         [Retry] [Details]
   YProvider           Installed
```

- Active jobs say "finishing safely" unless a safe cancellation boundary exists. Queued jobs say "Cancel waiting".
- No fake percent for indeterminate stages (translation/load).
- Jobs keep running across navigation; do not claim survival across app exit (queue is in memory).
- Retry is scoped to the failed batch/target, never successful or excluded targets.

### 4.7 Automation panel

```text
Automation                                                                             [Close]
Updates
  ( ) Install updates automatically
  ( ) Check daily and ask
  ( ) Only when I check
New extensions
  [x] Auto-install newly published extensions
  [x] Sync community directory
  [x] Auto-add new repositories from the directory
Scope
  ( ) Repositories I installed from   ( ) Selected repositories   ( ) All permitted repositories
Excluded items (3)                                                              Manage
Last check today 09:42 · Next check tomorrow 00:00:30
```

- Checking, adding and installing are separate toggles with separate consequences.
- Defaults preserve stored `UpdateSettings` and the existing once-per-calendar-day schedule; no auto-enable and no auto-restore.
- Broad new opt-ins (e.g. all permitted repositories) need explicit confirmation.
- Exclusions shortcut shows the count and the same exclusion list the inventory uses.

### 4.8 Add repository

```text
Add repository                                                                     [Close]
[Search the directory or paste a repository address............................]
Suggested: AnimeVault · community · 12 extensions
Resolved: https://github.com/owner/repo — 12 extensions, 9 not installed
It will be added to your list; extensions install only if you choose.
                         [Cancel] [Add repository] [Add and install 9 eligible]
```

- Existing alias: `Already in your list — CNC Verse. [Show it]`; no silent merge.
- Fetch failure for add and install shown separately; retry each.

### 4.9 Built-in Sources

```text
Built-in Sources                                          [Search...] [More filters] [Select]
 All | Enabled | Disabled | Needs attention
-----------------------------------------------------------------------------------------
 Internet Archive      Public-domain films, TV, audio     On     [...]
 PeerTube              Federated video                    On     [...]
 Live TV               Free-to-air streams (iptv-org)     Off    [...]
 My Jellyfin           Media server · 42 libraries         On     [...]
 My Stremio add-on     Add-on · catalog, streams          Needs attention  [...]
[+ Add source]
```

- Add source opens a compact type chooser: Stremio add-on (manifest URL) or Media server (Jellyfin/Emby URL + API key via `SecretInput`). Validation and test connection inline. No always-visible inputs.
- Row description is one line; full description, capabilities, sections and technical IDs live in the inspector.
- Remove/Edit available only where the native API supports it (currently add/remove; no edit endpoint exists — see §10).

---

## 5. Flows

### 5.1 Common flows

| Task | Today (code path) | Proposed |
|---|---|---|
| Find and install one extension by provider name | Search must be typed in Browse (1); wait for deep/listing matches; open modal drawer (2); scan; Install (3); drawer stays over list | Type in any view (1); row shows origin/state (2); Install on row (3); progress visible in Activity |
| See what a repository contains and what is missing | Browse (1) → open drawer (2, modal) → read status; close (3) | One row in All/Available (1) → inspector shows `46 of 47` and `Install 1` (2) |
| Turn a provider off, then find why it still does not answer | Installed tree → expand repository (1) → expand extension (2) → read tooltip | Row or inspector states `Switched off by <ancestor>`; one click offers ancestor recovery |
| Disable a repository | Browse/Installed → toggle on its card or tree row | Installed/All row toggle, same |
| Update everything | Updates tab (1) → Update all (2) (re-checks) | Updates view → Update all; or Activity when a check already found updates |
| Check for updates and know coverage | Updates tab → Check now → read message | Same, plus success/failure coverage in Activity |

### 5.2 Advanced flows

1. **Install all eligible with no query.** All view with no filters → header shows `Install available (38)` → review plan (repositories added, extensions, exclusions, unchecked) → confirm → per-target jobs → Activity shows batch.
2. **Install matching with a filter.** Filter Content = Anime, Language = German → `Install matching (12)` → plan respects filter and exclusions → confirm.
3. **Select repositories and install across them.** Enter Select → tick CNC Verse and German Providers → `Install 31` → plan lists both repositories and missing repository additions.
4. **Exclude and verify persistence.** Row menu → Exclude → confirm whether to also disable installed targets → repository sync, bootstrap, auto-install and Install available skip it → restart → Excluded shortcut still lists it → Restore is explicit and does not enable or install.
5. **Remove a repository without silent re-add.** Remove repository → confirm count of extensions uninstalled → exclusion record prevents directory sync and manual "Add all" from returning it; adding it explicitly clears the record.
6. **Failed bulk action retry.** Batch has 5 failed → selection/plan keeps only failed selected → Retry failed enqueues only those; successes are not repeated.
7. **Conflict and cancel.** Uninstall queued while an update runs → queue refuses with reason; a waiting uninstall is cancelled; a running install says "finishing safely" and reconciles when it reaches a safe boundary.
8. **Built-in connection failure.** Add a media server with a wrong key → inline error names connection/credentials; key is cleared; no log or returned payload contains it. Toggle shows network failure as a status, not "cannot break on an update".

### 5.3 Click-path comparison (estimated from code)

| Task | Current | Proposed | Saved |
|---|---|---|---|
| Install one named extension from a provider search | Type query (search box focus + type) + open repo + Install ≈ 4 interactions + modal close | Type + Install ≈ 2–3 | ~1–2 interactions, no modal |
| See repository status and install missing | Switch to Browse + open + read + Install + close ≈ 5 | Open inspector + Install ≈ 2 | ~3 |
| Bulk enable/disable 10 installed items | Select all + Turn off + confirm modal ≈ 3–4 | Select + Disable (immediate, undo) ≈ 2 | ~1–2 |
| Exclude a repository permanently | Not possible (Remove deletes extensions; auto-add can return only until manual re-add) | Menu + Exclude + confirm ≈ 3 | New capability |
| Install all from a repository | Browse + open drawer + Install all ≈ 3–4 | All/Available row + Install all + review ≈ 3 (but preview counts first) | Similar click count, far more truth |
| Update subset | One row at a time | Updates → Select → Update selected | New capability |

---

## 6. Unified selection, eligibility and exclusions

### 6.1 Keys and scopes

Extend `SelectionKey` beyond `ext:` and `prov:`:

- `repo:<repository identity>` — repository row.
- `ext:<internalName>` — installed or available extension record.
- `prov:<origin + name>` — registered provider; display shows the name. Existing data keys providers by name, so introduce `origin` when the read model is built; keep a compatibility key for current tests/UI until the model carries origin.

A selection belongs to a **scope**: `{ view, query, facets, group, expanded }`. `All matching` and `Invert` operate on the complete scope result, not DOM rows. Changing scope either clears the selection with a notice or keeps a counted out-of-scope set that actions never touch. The current hidden-selection rule is a good base; the new requirement adds explicit scope visibility.

### 6.2 Eligibility plan (pure, main-revalidated)

Build one pure planner that takes:

- target snapshot (repository/extension/provider identities and owning extension),
- user intent (exclusions, disabled flags, ignored updates),
- current state (installed, active jobs, listings checked/unchecked/failed),
- policy (adult gate, trust/provenance, maintainer status, duplicate archive identity),
- requested verb.

It returns per-target: `eligible`, `alreadyDone`, `blocked` with reason, `unknown`, `requiresReview`. The UI renders counts from this plan. Main re-runs the same planner inside the queue runner before doing work; queued jobs no longer eligible are cancelled or refused at the safe boundary and reported.

Rules to keep: no double action (provider selected with its extension acts through the extension); only count what would change; busy is excluded; uninstall only on extensions; adult gate read in main; no automatic disable from errors/low score/notices.

### 6.3 Exclusions and other intent

Proposed datastore shape (single owning service, whole-state backup section):

- repository exclusions: repository identity, display label, reason/date, whether installed targets were disabled.
- extension exclusions: `internalName`, owning repository identity, reason/date.
- provider exclusions: origin + provider name, owning extension, reason/date.
- Existing `cs3_removed_repositories` and `extension_ignored_updates` migrate into/remain compatible with this record; ignored updates keep their updater meaning and are not auto-converted to install exclusions.
- `cs3_disabled_*` remain preferences, separate from exclusions.

Semantics:

| Action | Effect |
|---|---|
| Disable | Keep archive and configuration; not queried; child flags preserved |
| Enable | Set own flag; if an ancestor or adult gate blocks, say so and offer explicit ancestor recovery with preview |
| Exclude | Block future automatic add/install and broad plans. For a repository/extension/provider, confirm separately whether installed targets should also be disabled; exclusion does not delete archives |
| Restore / Include | Remove only the exclusion. Does not install or enable unless the user explicitly chooses that extra action |
| Uninstall | Remove archive via queue; record explicit user removal as an exclusion-like "do not auto-reinstall" intent |
| Remove repository | Existing cascading uninstall with counts + confirmation; record repository exclusion |
| Ignore update | Updater-only suppression; distinct from disable/remove |

Ancestor rules: excluded ancestor blocks descendant automation. Restoring a child alone does not clear an ancestor exclusion. Explicit child settings are not overwritten. Execution re-checks intent after queueing. Existing backup/restore migration must carry the new record; add it to a named backup section, not `other`.

---

## 7. Relationship model (one read model)

```text
RepositoryRecord
  id (main identity: canonical/identity), url, rawUrl, name, aliases[], origin (curated|directory|custom|sideloaded)
  installed (bool), listing { status: loaded|unchecked|stale|failed, plugins[] | null, checkedAt }
  state: enabled, excluded, extension counts, provider counts

ExtensionRecord
  internalName (archive identity), name, repositoryId, version, installed (bool), available (bool)
  listingEntry (SitePlugin | null), enabled, effectiveEnabled, excluded, update { state, installedVersion, availableVersion, reason }
  registeredProviders[]

ProviderRecord
  originExtension (internalName), repositoryId, name, id (name today), enabled, effectiveEnabled, adult, blockedBy
```

- **Identity:** repository by main's `repositoryIdentity` / `canonicalRepoAddress`; extension by `internalName` (not display name); provider by owning extension + provider name until a stable runtime origin exists. Never key on display name alone.
- **Joins:** installed tree gives registered providers and provenance; catalogue gives repository metadata; stored listings give available extensions and provider names only where a listing is loaded; updater gives update/ignored state; job queue gives live activity; exclusions give intent.
- **Unknowns:** an uninstalled extension's provider list is unknown until its listing is read. Do not invent provider names, do not predict provider counts after install. A repository with no listing shows `Not checked`.
- **Provider flat view** is a projection of the same records: each row shows provider → extension → repository; clicking moves the inspector, not a new list with independent selection.
- **Source of truth:** main computes enabled/effective/exclusion/state decisions; renderer joins and renders. No second store.

---

## 8. Roadmap and file-level plan

### P0 — one workspace (no new persistence risk)

1. **Inventory read model** (pure + tested): build `src/components/extensions/inventoryModel.ts` (or main-provided DTO if data belongs there) from tree, official repos, installed lists, stored listings, update cache, jobs and disabled flags. Keep existing types; add derived types only. Pure tests for joins, unknowns, counts, excluded/unknown states, alias dedupe.
2. **Task views + search/scope:** refactor `ExtensionsScreen.tsx` to views All / Installed / Available / Updates / Built-in Sources; remember last view; move view-specific state into a small reducer/model; fix `filterTree` repository-match empty-parent rule; unify search across views with explicit "matches outside this view".
3. **Rows and grouping:** new list projection in `ExtensionsScreen` or a small `InventoryList.tsx`; repository rows expandable; flat extension/provider rows show origin; reuse `SourceTree` rows or extract shared row primitives, not a copy. Density toggle.
4. **Docked inspector:** replace Browse-only modal drawer with a nonmodal docked inspector (desktop) and full-width narrow mode; reuse `ProvenancePanel` for technical details; add relationship links and repository/extension/provider states; keep `aria-modal` off; Escape closes the top layer and restores focus. Update `RepositoryCatalog` to render into it or retire its drawer.
5. **Shared selection model:** extend `bulkSelection.ts` with repository keys, available/installed mixed plans, scope snapshot, invert/all matching over virtualised rows, tri-state parents, dedupe; reuse `SelectMark` / `SelectionToolbar` patterns. Switch `ExtensionCatalog`'s local `picked` to the shared selection or make it a scoped child with an explicit boundary.
6. **Global install entry + review:** generalise `catalogInstall.ts` to no-query scope, repository additions, unchecked/unavailable coverage, excluded/disabled-parent/trust reasons; move eligibility into one planner; side-effect-free preview; only after preview, queue through existing `ExtensionJobs`; add `AddRepositoryDialog` searchable suggestions and resolved identity.
7. **Quick wins:** fix Built-in copy; remove local alias normalisers; routine enable/disable no longer modal; clear selection rules.
8. **Verification:** pure tests for model, filter, selection, planner (vacuous cases: empty inventory, never-checked listing, zero providers, no matches); `tsc -b`; existing `bulkSelection.test.mts`, `catalogInstall.test.mts`; `bun run test --fast`; Electron smoke later.

### P0b — intent before broad automation

1. **Intent store** in main (new `cs3/extensionIntent.ts` or inside an existing owning service): exclusions for repositories/extensions/providers; explicit uninstall/removal records; migration from `cs3_removed_repositories`; backup category; API shape returns whole intent.
2. **Wire enforcement** into `planCatalogInstall`/main planner, `newExtensions.ts`, `repositoryDirectory.ts` (`planDirectoryAutoAdd`), `bootstrap.ts`, `installRepository`/`planRepositoryInstall`, `installPlugin` direct paths, and `extensionJobs` before execution.
3. **IPC changes together** if a new call is needed: service → `main.ts` handler → `preload.ts` types+method → renderer; `ipcSurface.test.mts` updated; no new channel if an existing whole-state read can carry intent.
4. **UI:** Exclude/Restore in row menu and inspector; confirmation for disable-installed choice; Excluded shortcut; conflict/outcome messaging.
5. **Tests:** planner with every exclusion and ancestor case; migration from existing removed/ignored; bootstrap/sync/new-extension/install paths blocked; restore does not enable/install; uninstall does not auto-reinstall. Verify each regression fails with the old rule restored.

### P1 — maintenance and native sources

1. **Updates view:** task filter tabs All / Available / Failed / Ignored / Updated recently; selection and Update selected; keep `checkExtensionUpdate` recheck before update all; retry failed; ignore/restore selection; show coverage and failures separately; same-version republished row; rollback status.
2. **Activity:** rename/reframe `JobsTray` as on-demand Activity with count, batch grouping from request metadata, retry failed batch, cancel waiting, clear finished; precise running-job wording. Active cancel only if the runner is given a safe boundary (download abort before placement; never interrupt the serialised place/translate/load step).
3. **Automation panel:** group existing `UpdateSettings` toggles and policy into one named panel; add scope only if the planner can enforce it; no new defaults without consent.
4. **Built-in Sources:** list + search/filter + shared controls; type chooser for Add source; `FormField` + `SecretInput` + validation/test connection where supported; edit only if native registry API exists (currently it does not; see §10); credential never returned/logged; statuses name network/auth failure.
5. **Tests:** `extensionUpdater.test.mts`, `newExtensions.test.mts`, `extensionJobs.test.mts`, native registry tests, UI pure models.

### P2 — polish and performance

1. Saved views (if approved), compact/comfortable density, keyboard accelerators, focus and high-contrast checks.
2. Virtualise flattened visible rows in All/Installed/Available (reuse patterns from search virtual grid), keep expanded tree state outside row components, memoise projections, avoid per-row IPC, batch provenance/counts.
3. Measure cached local search/filter and selection response at 1,400 and 5,000 records on a reference Windows machine; measure bulk install UI responsiveness. Targets: under 100 ms p95 for local search/filter/selection; report actuals, do not present targets as results.
4. Remove superseded code (`RepositoryCatalog` drawer pieces, local selection in `ExtensionCatalog` if migrated), update `docs/agents/design-system.md` and `field-notes/extensions.md` only after verification.

---

## 9. Decisions requiring approval or code confirmation

1. **“All” as default view and the five task view names**, with last-view memory. The spec recommends it; current default is Installed.
2. **Docked nonmodal inspector** rather than the current modal drawer. Layout at 1024×768 needs a full-width detail route.
3. **Persistence shape and backup section for exclusions**, including whether uninstall records become exclusions and whether removing a repository records the same way.
4. **Trust policy for global install** of unread repositories and newly discovered directory repositories: automatic add/install must not bypass existing trust rules. Code today trusts curated `verified` and directory probes; confirm before broadening.
5. **Scope choices in Automation** (known repositories vs all permitted). Needs enforcement in planner first.
6. **Active job cancellation.** Current queue only cancels queued jobs and its runner has no cancellation contract. Either add a safe download/analysis boundary later or keep the wording "finishing safely".
7. **Built-in editing.** `nativeProviderRegistry` exposes add/remove and enable only; no edit API. Add “Edit” only after a native registry update path exists; otherwise row menu offers Remove and prerequisites.
8. **Provider identity with origin.** Runtime provider names are global today. A provider selection keyed on origin requires the joined model to carry origin through; confirm this is acceptable before changing keys.

---

## 10. Verification limitations

- No application code was changed, so no build or test was required for this review.
- No app was launched; no Electron screenshot, keyboard path, scaling level, theme or screen size was checked.
- No benchmark was run. Performance statements are architecture observations from source; all numeric targets are unmeasured.
- Findings are based on the files listed at the top at `d137dad`. The source excerpts in the supplied context were truncated and were not relied on where the full file was read.
