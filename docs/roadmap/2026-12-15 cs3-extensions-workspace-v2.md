# CS3 Desktop | Extensions Workspace 2.0

> **Status 2026-12-17 (Plan or proposal; not a statement of current code).** A repository-wide check found 3 file name(s) here that no longer exist in the code, e.g. `SourceTree.tsx`, `ProvenancePanel.tsx`, `BulkActionBar.tsx`. The text below is kept as written at its date. See [docs/doc-status-register.md](../doc-status-register.md).

**Implementation-ready UX and functional specification**  
Revision: 2.0 | 2026-12-15 | Status: proposed, not implemented

> **2026-12-22:** the screens are replaced by the [Extensions wireframes](./2026-12-22-extensions-wireframes.md). The eligibility rules in §8 are background for item 3 of the [viewer experience plan](./2026-12-22-viewer-experience-plan.md).

This document supersedes the previous Extensions Manager Redesign specification. It is self-contained and intended for product review and direct handoff to a coding agent. All wireframes are text-only; sample names, counts, times and states are illustrative, not live measurements. No external links, image assets or visual framework are required.

## 1. Product direction

Build one calm, powerful workspace for managing every source available to CS3. A user should be able to find a source, understand its origin, change its state, install missing items, exclude unwanted items, manage automatic maintenance and recover failed operations without leaving the current working context.

The user should not have to understand repository indexes, archive formats, runtime registration, provider identity or update infrastructure to operate the application. The UI must nevertheless expose these relationships and details when requested.

**Core principle: show the decision first, supporting information second, and the complete technical detail on demand.**

The existing filters, categories, content facets, selection capabilities, CS3 theme, app shell, shared UI primitives and functioning extension runtime are valuable and should be retained. This is an interaction and workflow redesign, not an artistic redesign. Avoid hero sections, metric cards, decorative illustrations, unnecessary animations and additional navigation surfaces.

### 1.1 Changes from the first proposal

| Earlier proposal | Revised direction |
|---|---|
| Five task tabs | One inventory, with lightweight task views and in-place scope changes; no compulsory tab navigation |
| Search results outside the view require switching views | Search all known entities by default and display their state in the same surface; keep explicit scoped search available |
| Inspector mainly for details | Inspector is an actionable relationship navigator, with a context trail and back/forward |
| Bulk installation only as one large operation | Separate Add, Install, Enable and Include intents, with precise global/filtered/selected scope and a reviewable plan |
| Disabled extensions could receive maintenance updates | Disabled repositories/extensions and extensions with no effectively enabled participating providers are excluded from automatic maintenance under the new policy |
| Automation settings grouped | Central automation policy plus per-repository overrides, visible effective state and a clear explanation of what is skipped |
| Directory discovery and automatic inclusion | Remote directory discovery can be opted into; newly registered remote repositories remain off unless explicitly opted into activation |
| Failure messages mostly in Updates | Attention is a live projection of the same inventory; row-level recovery anywhere |

### 1.2 Source basis and constraints

Reviewed the ten supplied screenshots, previous `cs3-extensions-manager-redesign.md`, `skills-info-consolidated.md`, `AGENTS.md`, `extensions.md`, `repositories.md`, `overview.md`, `core-concepts.md`, `wireframes.md`, and the generated `2026-12-15-project-context.md` (HEAD `d137dad`, 2026-12-13; generated 2026-12-15). The latest bundle indexes `newRepositories.ts`, `repositoryDirectory.ts`, `newExtensions.ts` and the existing UI. Relevant current implementation excerpts are truncated. Older architectural notes describe different schedules and repository layouts; treat the checked-out source as authoritative before coding.

Apply the enterprise-interface-design, ambient-controls-and-interactions and data-first-workspaces skills to interface decisions. Apply universal-architecture-simplifier for implementation review. Keep control visibility intentional: persistent, contextual or on demand. No common task should become harder just to remove a visible control.

Known existing foundations: PluginManager owns the enable cascade; provider names currently serve as global runtime identity; cached provider registration allows an inventory without loading all archives; ExtensionJobQueue handles background jobs; downloads can overlap but archive registration is serialized; updater supports same-version republish and rollback; native sources have separate identity and APIs. The newer domain notes describe automatic checks once per calendar day. Preserve these mechanics unless verified source and the requirements below demand a change.

## 2. The conceptual model users need

```text
Community directory / curated list / manually added address
                         |
                         v
Repository (publishes a list of extensions)
                         |
                         v
Extension (one installable package)
                         |
                         v
Provider(s) (sources the app can use)

Built-in sources and personal connections: separate source type,
not fictional repositories or downloaded extension packages.
```

A repository may be known but not added; an added repository may be off; an extension may be available but not installed; an installed extension may register zero, one or several providers. Extractor-only packages may legitimately register no providers. An uninstalled package's future provider registrations are not necessarily known. No guessed provider count or fabricated ownership.

Keep four concepts distinct:

| User intent | Question answered |
|---|---|
| Add / remove repository | Is this publisher's index registered locally? |
| Install / uninstall extension | Is the package present on this machine? |
| Turn on / off | Can this source participate in the application's source workflows? |
| Include / exclude | Can broad operations or automation include this item in the future? |

Updates, discovery and runtime health are additional dimensions, not substitutes for these four. A source can be installed, off, excluded from automation, and have a known available update simultaneously.

## 3. One workspace, not a collection of screens

### 3.1 Layout

Use the full available content width of the existing desktop shell. The main workspace consists of a compact header, search and facets, an inventory toolbar, a virtualized record list and an optional nonmodal inspector. The application sidebar and global media search remain untouched.

```text
+---------------------------------------------------------------------------------------------------+
| Extensions                       [Activity] [Refresh] [Automation] [+ Add repository]            |
| 64 repositories added | 1,366 extensions installed | 1,008 providers enabled                      |
|                                                                                                   |
| All     Installed     Available     Updates (4)     Built-in sources                             |
| [ Search repositories, extensions or providers...            ] [Everywhere v] [More filters]    |
| Category  [All] [Regional] [Community] [Movies & Shows] [Anime] [Official] [Compatibility]          |
| Content   [Movies 614] [TV Series 592] [Anime 409] [Live TV 120] [More...]                           |
|                                                                                                   |
| 70 repositories     [Group: Repositories v] [State v] [Sort v] [View v] [Select] [Install available]|
|---------------------------------------------------------------------------------------------------|
| Name / origin                                Installed       Sources on      Action / state        |
| > Adam Knight Mega Repo                     113 / 113       62 / 90         [On]          [...]   |
| > CNC Verse                                 46 / 47          40 / 44         [On] [Install 1]      |
| > German Providers                          20 / 22          18 / 20         [On]          [...]   |
| > Arabic Media Repo                         35 / 35          33 / 34         [On]          [...]   |
| > Regional repository                        Not added        Unknown        [Add]         [...]   |
| > Community repository                       Added            0 / 0          [Off]         [...]   |
|                                                                                                   |
|---------------------------------------------------------------------------------------------------|
| 70 matching repositories | 64 added | 6 available                       Listings: 68/70 checked   |
+---------------------------------------------------------------------------------------------------+
```

The tab-like labels are view presets, not separate stores or compulsory routes. Keep familiar Installed, Available (replacing Browse), Updates and Built-in sources labels. All is the suggested initial view; remember returning users' last view. Selecting an entity, checking updates, changing filters, opening details, performing an action or following a relationship should not force a preset change. Use the same underlying inventory and state everywhere.

- Header: one global Add repository entry, one refresh control, one Automation control, one Activity control. No persistent extra row for expand/collapse, selection guidance or automation switches.
- Header counts: repository count, installed extensions and enabled providers; clicking a count is an optional shortcut to its matching view. Use compact, readable count labels. Show attention counts only when actionable.
- Main toolbar: current result count, view/group/sort, selection entry and one context-sensitive primary action. Secondary commands live in one named control group, not nested menus.
- Rows: name, decision-relevant state, ownership or compact counts and one useful action. Secondary row actions are in a consistent menu. Normal rows do not have a wall of badges.
- Footer: coverage and result counts only where useful. Unknown counts remain unknown. Avoid an additional dashboard.

### 3.2 Lightweight views

| View preset | What it answers | Default action |
|---|---|---|
| All | What sources are known, and what can I do with them? | Install available |
| Installed | What is installed or configured and how is it used? | Select / enable / disable as appropriate |
| Available | What is missing, new, or ready to add? | Install available or Add repositories when only repositories match |
| Updates | What installed items need maintenance or recovery? | Update all eligible / Check now |
| Built-in sources | What native or personal connections can I use? | Add source |

New, Off, Excluded, Needs attention, Ignored, Recently updated and Update paused are filters or saved shortcuts, not permanent extra tabs. Do not introduce a second navigation sidebar in the default layout. Use an optional compact saved-views menu for expert users only.

### 3.3 Focus behavior

The right inspector is closed by default. It opens in place when a user chooses a name, parent link, Details action or diagnostic entry. Expanding a hierarchy via its chevron is separate from inspecting. Switches and buttons act without selecting the row, opening the inspector or expanding the tree. Double-click is never required. An explicit selection mark is separate from focus and enablement.

In normal mode a row click inspects; in explicit selection mode it can select, with the name/link remaining an intentional inspection target. Escape closes the innermost layer first, then inspector or selection mode as appropriate. The selected item stays visible where possible. Keep focus return and scroll restoration predictable.

## 4. Search and navigate without moving between tabs

### 4.1 One searchable inventory

Search repository names, aliases, extension names/internal names, actual registered provider names, languages and known content types. Rank exact name matches first, then prefix, then token matches. Show which entity matched and its relationship trail. Search across cached known entities by default even if the user started from Installed or Updates. An explicit scope selector can limit to Current view, Repositories, Extensions, Providers or Built-in sources (grouping remains a separate choice). Keep the current preset visible and indicate search override; clearing the query restores it and its filters. Never silently override an explicit scope or adult/privacy constraints.

```text
Installed (current view)     [ Search: Bilibili________________ ] [Everywhere v] [Clear]
Searching all known sources | Installed + available | 3 matches
-----------------------------------------------------------------------------------
TYPE        NAME                 FROM                            STATE          ACTION
Extension   BilibiliProvider      CNC Verse                       Not installed  [Install]
Provider    Bilibili              Other repo / BiliExtension      On             [Off switch]
Repository  Bilibili collection   Community directory             Not added      [Add]
-----------------------------------------------------------------------------------
[Limit to Installed]                                      [Clear search to return]
```

Sample result relationships are illustrative. Do not invent provider records from uninstalled extension names. Search local metadata immediately, with a clear `Checking more listings...` indicator if cached coverage is incomplete. Never contact every provider or load extensions merely to search the inventory. Remote directory search is separately authorized by the user's discovery setting or a manual explicit search. No hidden background probes for disabled repositories.

Preserve current facets, selection semantics and category/content counts. Category applies to repository metadata; content/language apply to extension/provider evidence as appropriate. Counts must describe the actual entity population; no double counting because one item has several tags. Preserve existing facet semantics after checking code; if changing a rule, document the migration and tests. Search/filter never weakens user exclusions or operational eligibility. Searching for an excluded or disabled entity may show it, but does not restore or enable it.

### 4.2 Group, flatten and pivot in place

```text
[Group: Repositories v]           [Columns / density / expand or collapse v]
  Repositories (tree)
  Extensions (flat)
  Providers (flat)
```

Tree view shows repository -> extension -> registered provider. Extension view has a clickable repository origin; provider view has clickable extension and repository origins. Each view uses the same filter state. Sorting operates on siblings in the tree, records in a flat view. Group changes preserve a focused entity if representable, otherwise explain how to reveal it. Provide expand matching / collapse all in View options (not a dedicated full-width row). Default collapsed groups except paths to direct search matches. Do not render thousands of hidden descendants.

```text
REPOSITORIES (expanded)
 v CNC Verse                       46 / 47    [On] [...]
   v CastleTvProvider              Installed  [On] [...]
       Castle TV                   Provider   [On] [...]
   > AniKoto                       Installed  [On] [...]
     BilibiliProvider              Available       [Install]

EXTENSIONS (flat)
 CastleTvProvider   CNC Verse [parent link]    Installed  [On] [...]
 BilibiliProvider   CNC Verse [parent link]    Available       [Install]

PROVIDERS (flat)
 Castle TV          CastleTvProvider / CNC Verse          [On] [...]
                    ^ extension link   ^ repository link
```

### 4.3 Bidirectional relationship navigation

A link must lead to the related entity by stable identity, never copy the display name into search and hope to find it. Parent and child navigation works from every row, inspector, update result and activity result. Use a relationship trail within the inspector, not a full application route transition.

```text
Inventory (unchanged, still interactive)   | < Back   Forward >       [Close]
                                          | CNC Verse / CastleTvProvider / Castle TV
                                          | Provider: Castle TV            [On]
                                          | Origin
                                          |   Extension    CastleTvProvider [open]
                                          |   Repository   CNC Verse        [open]
                                          | [Show in inventory]  [More ...]
                                          | Movies, TV series | Tamil (declared)
                                          | Search participation: Enabled
                                          | [About] [Diagnostics]
```

Click Extension -> same inspector shows extension and provider children. Click Repository -> same inspector shows repository and its extension list. Clicking any child moves down. Back/Forward restores the inspected entity, inspector scroll and nested list query. `Show in inventory` explicitly pivots/reveals the entity in the main list, restoring the previous context with Back; do not silently change main filters simply because a parent link was opened. If the entity is outside the current filter, say so and offer a one-click reveal or temporary focus scope with Clear. No dead end for removed or missing parents: show last known origin, explain current absence and offer supported recovery. Handle aliases and same-name providers without guessing which package owns them.

## 5. The inspector is a working surface

Desktop: nonmodal, docked at the right, approximately 340-420 logical pixels to start; resizable only if it fits existing UI conventions. No dimmed main view, no nested drawers. Smaller windows use a full-width detail surface with Back and complete context restoration. Close without losing the inventory position.

```text
+-----------------------------------------------+-----------------------------------+
| [Search...] [Filters]                         | < Back   CNC Verse        [Close]|
|                                               | Repository    [On]       [More]  |
| > Adam Knight Mega Repo     [On]               | 46 / 47 extensions installed     |
| v CNC Verse                [On]               | 40 / 44 providers enabled       |
|    AniKoto                 [On]               | Maintenance: Automatic          |
|    CastleTvProvider        [On]               | [Install 1] [View policy]        |
|    BilibiliProvider         [Install]          |-----------------------------------|
| > German Providers         [On]               | Extensions (47)   About         |
|                                               | [Find in repository...] [State v]|
|                                               | AniKoto                 [On]     |
|                                               | CastleTvProvider        [On]     |
|                                               | BilibiliProvider        [Install]|
|                                               | [Show all in inventory]          |
+-----------------------------------------------+-----------------------------------+
```

Use the same shared row actions and selectors inside the inspector. A child search is local and labeled. Bulk selection spanning a large repository is better performed using the inspector's `Show all in inventory` shortcut or a local scope with clear count. Do not maintain two conflicting global selection models.

| Inspector | Primary information | On-demand information |
|---|---|---|
| Repository | Added state, On/Off, installed/available counts, eligible updates, maintenance policy, children | Description, directory origin, publisher, resolved index, verification, aliases, latest listing check, diagnostics |
| Extension | Installation state, On/Off, current version, available update, parent, registered providers | Package identity, maintainer, declared types, hashes, compatibility, previous version, raw error |
| Provider | Effective participation, own preference, blocked reason, parent links, declared language/content | Measured health with sample count, last successful use, runtime diagnostics, supported capabilities |
| Native source | Effective state, connection status, meaningful configure action | Description, server settings, diagnostics (redacted) |
| Update / activity result | What changed, outcome, reason, next action | Stage timings, technical error, copy diagnostics, rollback availability |

Do not conflate maintainer status, verified directory index, runtime compatibility and observed playback health. Do not label an untested provider as working or a transient failure as permanently broken. A source can be enabled and untested. Standard mode uses plain language; developer mode reveals detailed technical fields. Raw errors are available even when the simplified message is insufficient.

## 6. Controls that appear at the right moment

| Control | Visibility | Behavior |
|---|---|---|
| Add repository, search, filters, current scope | Persistent | Direct action; no redundant explanations |
| On/Off and Install/Add for the current row | Persistent | Immediate, unambiguous, accessible name |
| Install available / Update all / Retry failed | Persistent when relevant | One primary action per task; changes label with scope |
| Row menu | Quiet persistent or visible on focus with stable reserved space | All secondary actions one reveal away; touch/keyboard equivalent |
| Selection actions | Contextual | Replace normal toolbar only while selection is engaged |
| Automation | One persistent named entry | Grouped policy settings and current state |
| Sort, density, columns, expand/collapse | On demand | One compact View menu; sort can stay directly reachable |
| Repository description, version metadata, raw errors | On demand | Inspector sections; no repetitive badges or URLs |
| Critical failures, exclusions, paused maintenance | Persistent when they affect an action | Plain-language reason and recovery |

### 6.1 Context menu examples

```text
Repository (added, on)       Extension (installed)       Provider (registered)
----------------------       ---------------------       ---------------------
Install missing (12)         View providers (3)           View extension
Turn off repository          Turn off extension           View repository
Maintenance settings        Update now (if available)    Turn off provider
View extensions             Maintenance settings         Exclude / Include
Exclude / Include           Exclude / Include            Details
Details                     Details                     Copy diagnostics
Remove repository           Uninstall extension
```

Show only applicable commands. Primary row action is not buried in the menu. For a repo not added: Add, Add and install, Exclude, Details. For an available extension: Install, View repository, Exclude, Details. For failed updates: Retry, Ignore update, Details, available rollback. No `Enable` on something not installed. Use textual labels for consequential actions. Never expose a raw file URL or API key merely to show provenance.

### 6.2 Selection becomes an operating mode

```text
Normal:
  147 matching extensions     [Group v] [State v] [View v] [Select] [Install matching]

After selecting:
  [x] 32 selected   [All matching 147] [Invert] [None]          [Done]
  [Install 7] [Turn on 8] [Turn off 17] [More v]
  More: Exclude 32 / Include 3 / Update eligible 5 / Uninstall 25 (as applicable)
```

These numbers are illustrative eligible subsets, not necessarily mutually exclusive. Only show actions valid for some selected records and report which ones will be skipped. A selection is a set of stable IDs, not indexes of mounted rows. All matching applies to the complete filtered, known result set; if discovery is incomplete, state that selection covers known matching records only. Invert complements that same universe. Shift-click selects an ordered range, Ctrl-click toggles selection, Ctrl+A selects matching when focus is in the list and not a text input. None clears; Done exits. Provide accessible controls without keyboard shortcuts.

Parent selection marks are tri-state based on the selected eligible descendants for the current scope. A filtered parent selection must not act on nonmatching children unless the user explicitly chooses `Entire repository`. Mixed entity selection is normalized into action-specific targets, deduplicated when both a parent and child are selected. Never install the same extension twice because two of its providers matched. Do not use a tri-state enable switch: repository's switch represents its own flag, while `40/44 providers on` conveys child/effective counts.

Recommended selection scope rule: filter or preset changes retain only still-matching selected IDs, with a quiet notice of how many were cleared; a new listing cannot add selected IDs automatically. Group changes preserve selections only where the action targets map unambiguously. Keep selection stable during background state updates; mark items changed or ineligible and revalidate on execution. A failed subset remains selected when still present in scope. Clearing selection never changes enablement.

## 7. Independent state model and exclusions

### 7.1 Lifecycle and effective enablement

```text
Known, not added -> Added, off -> Added, on
        |               |             |
      Exclude       Add/install    Discover eligible children

Available extension -> Installed, off -> Installed, on
          |                  |                  |
       Exclude           Uninstall          Turn off (retain archive)

Provider participates only when:
  registered + installed owner + repository on + extension on
  + provider preference on + existing content/eligibility gates
```

This is conceptual, not a new parallel runtime state machine. `PluginManager.enabledProviderNames` and existing native registry remain authoritative; adapt the existing gates rather than recompute a competing boolean in the renderer. The actual active search scope/profile remains a separate strict filter. Turning a repository on is not equivalent to enabling every child. Turning a parent off preserves child preferences and registration metadata. Existing enabled-child choices may become effective again on parent re-enable, but excluded or individually disabled children stay off.

### 7.2 User-facing state matrix

| State / intent | Installed files | Source participation | Automatic maintenance | Automatic new inclusion |
|---|---|---|---|---|
| On, eligible | Retained | Allowed by current search scope | Allowed by policy and runtime eligibility | Allowed by policy |
| Individually off | Retained | No | Paused for that item | No reversal of off choice |
| Parent off | Retained | No | Paused for descendants | No new descendants automatically installed/activated under that repo |
| Excluded | If installed, retained | No for the excluded entity and effective descendants | Paused | Blocked |
| Removed/uninstalled by user | Removed | No | None | Blocked by remembered removal |
| Update ignored | Retained | Unchanged | That ignored update skipped | Unchanged |
| Runtime temporarily unavailable | Retained | Unavailable until recovered | Defer automatic execution, do not rewrite preferences | Policy unchanged |

Exclusion is durable: stop use of that item, protect against automatic add/install/enable/update and broad default operations, preserve archive unless user explicitly removes it. Include restores eligibility only; it does not automatically install, enable or remove an ancestor exclusion. This is a proposed product semantic replacing the earlier optional exclusion-disable choice, to make the action predictable. Show `Exclude and keep installed` as the default, with `Uninstall and exclude` a distinct confirmed action. Provider exclusion affects its own participation and future activation, not the entire package if other eligible providers remain. Preserve provider-specific exceptions across update and reload. Excluding a parent blocks descendants without overwriting child preferences.

An explicit user removal creates a suppression record after successful removal; ensure it cannot be re-added by directory sync, bootstrap, automatic inclusion or global Install all. If existing code already records removed repositories (`recordRemovedRepository` is indexed in the latest bundle), extend/reuse that behavior. Do not infer old removals from missing files, or convert ignored updates into excluded extensions. Do not erase previous user choices on migration.

### 7.3 Explain inherited states, do not expose misleading switches

```text
Repository: CNC Verse                     [Off]
  Maintenance paused for 46 installed extensions
  Extension: CastleTvProvider             Off (repository off)
    Own preference: On                    [Change preference]
    Provider: Castle TV                   Off (repository off)
      Own preference: On                  [Change preference]
  Extension: BilibiliProvider             Off (excluded) [Include]
```

Default rows show effective state. If a child is blocked by a parent, show an understandable reason and a direct link to that parent. Do not render a switch that appears enabled when actual participation is off. A child enable action must not silently turn the parent on, especially when it would activate many siblings. Offer a one-step recovery review:

```text
Turn on Castle TV
Repository CNC Verse is off.
Turning it on would also restore 39 previously enabled sources.
[Cancel] [Review affected sources] [Turn on repository and Castle TV]
```

Where current semantics can support it without changing siblings unexpectedly, offer a focused alternative to keep other descendants off, with explicit preview of modified preferences. Otherwise do not promise it. All parent/child decisions are computed by the main process. Never auto-disable for low rankings, empty search results or temporary failures.

## 8. Automation: explicit policy, effective eligibility and safe defaults

This section is a functional requirement, not merely a rearrangement of switches. It supersedes the first specification's suggestion that disabled extensions could continue receiving automatic updates.

### 8.1 Separate the five operations

| Operation | What it does | Proposed default for fresh installations |
|---|---|---|
| Check installed extensions | Check eligible publisher indexes for newer versions | Daily, using existing update mode |
| Apply updates | Download and replace eligible installed archives | Automatic for eligible active extensions, consistent with existing default |
| Discover remote repositories | Read the remote community directory | Off until opted in; manual discovery remains available |
| Add discovered repositories | Register new eligible repository indexes locally | Off; if enabled, register newly discovered remote repositories as Off |
| Install newly published extensions | Install missing, eligible new packages in active, permitted repositories | Opt-in; do not silently change existing choices |

Directory discovery alone must not download executable archives, register repositories, or enable providers. Adding a repository and installing an extension remain separate operations, even if offered together in one review. Remote repository = discovered from the remote community directory for this policy; all repository indexes may be remote HTTP resources, so do not classify an already deliberately configured repository as untrusted/inactive solely because it uses a network URL. Preserve origin type separately from enablement.

New directory-discovered repositories default to Off when first registered. They can be discovered and listed without being registered or activated. A deliberate `Add and turn on` action is allowed. Optionally support an explicitly enabled, narrowly scoped `Activate new approved repositories` preference, default Off, only if the existing trust policy can support it safely. Do not treat a directory entry as publisher approval. Do not introduce broad automatic execution from unknown publishers. Keep this advanced preference out of the default configuration until implemented and tested. Existing manually selected, curated or onboarded repositories retain their current states; do not disable them through migration.

### 8.2 One automation control; policy visible wherever needed

```text
Automation                                             [Close]
--------------------------------------------------------------
Maintain installed sources
  Updates          [ Automatically install v ]
                   Check daily, ask first / Manual only
  Scope            Active installed extensions only
  Last check       Today, 11:25 AM | 62 repositories checked
  Skipped          2 off repositories, 91 off or excluded items
                   [View skipped items] [Check now]
--------------------------------------------------------------
Discover new sources
  Community directory sync                           [Off]
  Automatically add approved new repositories        [Off]
  Install new extensions in active repositories      [Off]
  New remote repositories                            Added off
  New providers in installed extensions              [Review first v]
--------------------------------------------------------------
Preferences
  Allowed regions and languages          [Use existing settings]
  Exclusions                              23 items [Manage]
  Repository-specific maintenance         2 overrides [View]
--------------------------------------------------------------
Changes apply immediately. Running work finishes at a safe boundary.
```

Do not invent exact next-check times if the scheduler cannot predict them. Last check is a timestamp of the check, not last successful update. Show partial checks and last successful check separately when they differ. `View skipped items`, `Manage exclusions` and `View overrides` activate matching filters in the same workspace or open a scoped inspector list; the user can return to their previous view in one action.

The existing automatic update mode is the master policy for extension version maintenance. Do not add another competing auto-update master switch. Daily check with ask first may discover update candidates for eligible active items but does not install without consent. Manual only performs no scheduled version maintenance. Directory discovery, auto-add and auto-install-new are distinct explicit opt-ins. They must be separately gated and communicate dependencies. If directory sync is Off, no scheduled remote directory fetch; an explicit refresh may be offered. Auto-add can act on approved cached discoveries only within an explicit documented policy; recommended behavior is suspend its scheduled path until sync is On rather than silently add stale records. Auto-install-new can still discover new packages from already active repositories under its own explicit setting, using a shared scheduled listing pass. No duplicated network scans solely because two switches are enabled.

Per-repository maintenance settings: `Follow global` (default) or `Manual only`. A global Manual only policy, repository Off, exclusion, content restriction or trust block cannot be overridden by a child. A child extension-level pause can be included when the existing model can express it without duplication; default is inherited. UI shows effective policy and why. Do not add individual provider update switches: providers are delivered by their owning package.

```text
CNC Verse / Maintenance                             [Close]
  Repository                               [On]
  Updates                                  [Follow global v]
  Effective maintenance                    Automatic
  Install new extensions                   [Follow global v]
  New providers                            [Follow global v]
  Excluded extensions                       3 [Show]
  [Check updates for this repository]

When repository is turned off:
  Repository                               [Off]
  Effective maintenance                    Paused (repository off)
  Scheduled checks and installations        Paused
  [Turn on repository]   [Check once manually]
```

The preferences remain stored while paused. Re-enabling does not reset overrides or exclusions. It may resume scheduled checks according to the normal schedule; do not create a surprise immediate large update batch unless the UI explicitly offers it. Manual check once is a read-only metadata exception and does not turn the repository on or install anything. A separate explicit maintenance operation can update an inactive installed package while preserving its Off state, subject to trust/content gates and a safe validation path; never make that operation implicit in Update all or Retry all.

### 8.3 Automatic update eligibility

User intent has priority over update availability. An update must target an installed archive, not a newly published uninstalled package. At minimum the main process checks all of the following before scheduling automatic updates and before executing each queued target:

```text
Automatic update pass
        |
        v
Global automatic update mode permits installation?
   No -> Stop auto-install; check-only if policy permits
   Yes
        |
        v
Repository added + on + not excluded + maintenance allowed?
   No -> Skip entire repo (no scheduled repo index fetch)
   Yes
        |
        v
Installed extension on + not excluded + maintenance allowed?
   No -> Skip extension
   Yes
        |
        v
Effectively enabled participating provider(s), or explicitly
approved active shared/extractor-only dependency?
   No / unknown -> Skip or defer; explain why
   Yes
        |
        v
Existing adult gate, trust, integrity and runtime prerequisites satisfied?
   No -> Block/defer, do not reset preferences
   Yes
        |
        v
Available non-ignored update, including same-version republish?
   No -> No update job
   Yes -> Enqueue once -> Recheck policy at execution -> Validate -> Commit or rollback
```

For this specification, `currently working` means **installed, effectively enabled and eligible to participate**, not proven playback success on every provider. A provider can be enabled but untested, a source can be temporarily unavailable, and a search returning no results is not a maintenance exclusion. Do not require a recent playback success score: that could prevent a broken extension from ever receiving a corrective update. Use known runtime status and compatibility evidence to defer unsafe automatic execution, and expose a manual recovery path. A known broken package may be explicitly repaired; do not silently re-enable it. Existing runtime transport failure is not evidence of bad compatibility.

For a multi-provider extension, updating any one eligible provider requires replacing the shared package. An individually disabled provider may therefore receive new implementation bytes as part of that package, but must remain disabled. If all registered providers are individually off/excluded, skip the whole automatic update. Active extractor-only/shared dependencies are an exception only when actual dependency usage can be established by existing metadata or an explicit user-approved maintenance policy; otherwise skip with `No active providers` and allow manual repair. Do not load every archive merely to determine eligibility; use a valid cached registry and defer unknowns. A missing runtime should not result in automatic package churn.

An active repository's listing is shared across its extensions. Checking the listing for eligible extensions may naturally reveal metadata for off extensions; it must not trigger download, update, loading or activation for those off extensions. If the repository itself is Off, no automated path may fetch its listing for maintenance, install descendants or update any existing archive. This applies to startup background refresh, scheduled updater, retry scheduler, directory auto-add, region/bootstrap reruns and discovery enrichment where they would contact that disabled repository. Cached metadata remains visible with its age and `Paused` status. A community directory-wide fetch can list a disabled repository as metadata, but must not dereference that repository's index. Explicit manual inspection/check is allowed with a visible one-time scope, not permission for future background work.

### 8.4 Eligibility examples

| Scenario | Scheduled check of repository | Automatic extension update | Result in UI |
|---|---|---|---|
| Repository on, active installed extension, new version | Yes | Yes, if permitted | Update available / Updating |
| Repository off, children previously on | No | No | Paused by repository |
| Repository on, extension off, other active extensions exist | Yes for active items | No for off extension | Off; update paused |
| Extension on, all its providers off | If other eligible work exists | No | No active providers |
| Extension has two providers, only one on | Yes | Yes for shared package | Disabled provider stays off |
| Extension excluded or previously removed | Not for that item alone | No | Excluded / Not installed |
| Active extension, update ignored | Eligible check | No for ignored candidate | Ignored |
| Runtime cannot be reached | Metadata check if permitted | Defer execution | Runtime unavailable; retry later |
| New repository discovered, not approved | Directory metadata only | No | Available / Review required |
| Remote repository added off | No scheduled index check | No | Added, off |
| Manual one-time check of off repo | Explicit only | No | Checked manually; still off |
| Manual update of off extension | Explicit only | Only explicit target if safe | Updated; remains off |

### 8.5 New repository, extension and provider workflows

```text
Remote directory (optional sync)
    -> Identify new repository by stable normalized identity
    -> Excluded / removed / adult-blocked / unapproved?
       Yes: retain permitted metadata only, no automated addition
       No: show as Available / New
    -> Auto-add enabled for this approved scope?
       No: wait for user
       Yes: register as Off, no archive installation
    -> Explicit activation (or future separate approved activation opt-in)
       -> Active repository becomes eligible for normal configured policy

Active repository listing (one bounded refresh)
    -> Compare successful listing with last known successful listing
    -> New extension identity, not previously removed or excluded?
       -> Auto-install-new allowed and package eligible?
          No: show New / Available
          Yes: enqueue installation, validate, apply provider policy
    -> Existing installed version/hash changed?
       -> Separate update eligibility path

Extension installed or updated
    -> Runtime registers actual providers
    -> Reconcile existing provider IDs and origin
    -> Preserve prior enabled/disabled/excluded preferences
    -> Newly registered provider policy determines effective participation
    -> Never restore removed or excluded choices implicitly
```

New is a discovery state, not a synonym for missing. Store first-seen / last-seen metadata where needed in the existing catalogue/cache owning model. A successful first scan establishes a baseline, unless user explicitly chooses to include the existing backlog. A failed listing must not replace a baseline or manufacture a wave of new items. `New since last check` must have a well-defined successful checkpoint; offer `Mark seen` independent of installation. Keep an Available view for all missing eligible packages, regardless of discovery age.

For newly registered providers in an installed/updated extension, offer global policy `Review first` (recommended fresh default for automatic background operations) or `Turn on eligible new providers`. Review first means new provider is known but Off/pending review, with one-click Include/Turn on and bulk selection. Explicit user installation can present a separate `Turn on eligible providers after install` choice (default on for deliberately installed trusted extensions) to avoid surprising users who expect immediate use. Existing providers retain their preferences. This is a proposed behavior change from the documented default-on exception model: migration must treat already-known registered providers as existing, not brand-new. If first registry hydration cannot establish identity, do not mass-disable or auto-activate uncertain existing records. Test update introducing, renaming and withdrawing provider names; no name-only inference that transfers choices between unrelated publishers. When a provider is withdrawn, retain its preference so it can be reapplied safely if the same identity returns.

### 8.6 Changing policy during a running operation

Turning a repository off must commit the user's preference immediately, pause future scheduling and invalidate waiting jobs that no longer qualify. The queue must re-evaluate policy before fetch, before archive mutation/activation and at safe transaction boundaries. Do not kill a JVM during class registration or leave a half-replaced archive. A running job can complete a safe rollback or commit its already-started atomic step as required for integrity, but must not re-enable descendants. Report the exact outcome; do not claim no bytes were transferred after a cancellation request if some were already in flight. Cancel in-flight network fetches where existing cancellation support safely permits. A disabled repository must not start another automatic maintenance step after the policy change. No automatic retry while paused. Re-enabling does not replay stale plans; re-evaluate with current data and policy.

```text
Repository turned off
  4 waiting maintenance jobs cancelled
  1 running operation finishing safely
  46 installed extensions retained
  Future automatic checks and updates paused
  [View activity] [Undo]
```

Undo restores the previous flag only; it does not resurrect cancelled jobs without re-evaluation. The same rules apply to exclusion, explicit removal and global automatic maintenance changes. Manual jobs remain subject to the target-specific consent captured at planning, current trust/content restrictions and any subsequently changed intent. A user turning off a repo during a manual install can cancel that work; do not keep executing a previously granted activation intent after it is revoked.

## 9. Install everything without visiting individual repositories

### 9.1 Primary action always communicates scope

```text
All / no filters              [Install available v]
Filtered to Anime             [Install matching v]
Selected 32 extensions        [Install 7]
Repository inspector          [Install missing 12]
Available new repositories    [Add repositories v]
```

The split action can expose `Install all available`, `Install matching`, `Add missing repositories only`, `Enable eligible installed`, and `Review new sources` as applicable. No menu command changes scope invisibly. `Install all available` explicitly includes discovery from eligible known repositories, not just currently expanded rows. It does not mean turning everything on, removing exclusions or downloading every remote directory entry. Offer a deliberate `All permitted repositories` scope that can include approved, not-yet-added repositories, after user reviews the scope and activation choices. Existing disabled repositories remain off and are skipped by default. If the user wants a disabled repository's packages installed without using it, provide a targeted manual action `Install while off` with explicit confirmation, preserving Off. Do not overload a global bulk install to override that state.

### 9.2 Scope and preview

```text
Install available extensions                                     [Close]
------------------------------------------------------------------------
Scope           [All permitted repositories v]
                Active added / Current filters / Selected / All permitted
Checking        68 of 70 repository listings checked [Cancel checking]

Plan (checked items)
  4 new approved repositories to add
  214 extensions to install
  1,366 existing installations unaffected

Not included in this plan
  2 off repositories and their descendants       [View]
  23 excluded or previously removed items        [View]
  2 repositories need trust review                [View]
  2 listings could not be checked                 [Retry]
  Adult-gated / marked down / unavailable          [View reasons]

New additions
  New repositories                                [Keep off v]
  New providers in active repositories            [Use current policy v]
  Existing disabled and excluded choices           Preserved

[Cancel]              [Finish checking]          [Install checked items]
```

Counts are illustrative and not a reconciled real dataset. Production counts must distinguish repositories, extension archives and providers; never add those into a single total. Group skipped candidates by a primary reason for reconciliation, with secondary reasons available in details. Unknown extension counts in unchecked repositories remain unknown. Adding and installing into a new repository that is to remain Off is an explicit manual combined operation, not automatic maintenance. The preview must clearly state that those downloaded packages will not participate. If the user chose only active added repositories, no newly registered repo or off-repo archive belongs in that plan. `Keep off` must never silently become `Turn on` merely because installation succeeds.

Start preview from cached metadata, then revalidate as needed with bounded concurrency. If remote discovery is disabled, use known permitted records and offer explicit `Search community directory once` as a separate action. Trust review must distinguish curated index verification from approval to run code, show relevant publisher identity, and never auto-install unapproved executable packages. Revalidate the immutable target list before execution. If the set grows after review, show a separate new-items opportunity; never silently append targets. If some targets become ineligible, skip and report rather than expanding or enabling them. If all listings were checked successfully, label final action `Install 214 extensions`; if incomplete, use `Install checked items`. No false all-installed claim.

### 9.3 Add repository in one focused dialog

```text
Add repository                                      [Close]
----------------------------------------------------------
Repository address
[ Paste repository index or project address____________ ]
[Check address]

Or find a known repository
[ Search known directory...____________________________ ]
  CNC Verse                 Already added [Open]
  Regional repository       Available     [Select]
  Other directory entry     Review needed [Details]
[Search remote directory once]  (only on explicit intent)

After validation:
  Regional repository | 24 extensions known
  Origin: Community directory | Publisher review required
  [Review publisher]
  Repository state              [Keep off v]
  Install eligible extensions   [ ]
  [Cancel] [Add repository]
```

The dialog expands only the relevant state. If a URL resolves to an already-known installed identity, show Open existing and no duplicate add. Do not silently merge distinct publishers or change existing installation paths. The existing resolver handles supported URL forms; use canonical identity/aliases where proven. A manual inspection fetch can validate the address even though the resulting repository is kept Off. Store a user-approved origin only after validation. For multiple pasted addresses or a selected directory subset, use a single grouped review with per-address validation outcomes; do not require N dialogs. Explicitly separate repository-add success from extension-install failure. A new directory entry is Off by default; manually adding a trusted publisher may offer `Add and turn on` as a clear choice. Avoid hidden activation.

### 9.4 Result and recovery

```text
Installation finished
  4 repositories added (off)
  208 extensions installed
  3 failed | 3 skipped after policy changed
  1,366 existing installations unchanged
  [View installed] [Retry failed] [Review skipped]
```

Only retry current eligible failed targets. Preserve exclusions, ignore states and existing Off flags. Keep partial success visible in Activity and row state. An installation result must not claim a provider is usable until it is actually registered/eligible. If validation yields no registered providers, report the known reason rather than treating extractor-only as a failure. Do not simulate progress percentages for setup/validation if no measurable denominator exists.

## 10. Updates and attention: work from any view

Updates is a filtered projection of the same extension records, not a separate place where users must go to perform maintenance. A row with a known update displays a quiet `Update` action in All, Installed, search results and the inspector. Failed or ignored states likewise have contextual actions. On a repository row, an update count is a direct shortcut to its matching children. An Activity failure links to the actual record, not merely the Updates tab.

```text
Extensions > Updates                      [Check now] [Update all eligible (4)]
Last checked today 4:39 PM | 60/62 eligible repositories checked | 2 unavailable
[Available 4] [Failed 3] [Ignored 19] [Paused] [History]
---------------------------------------------------------------------------------
Extension           Origin          Installed -> Available    State / action
AsyaFanatikleri     Regional repo   v16 -> v17                [Update] [...]
Cinebetix           Community repo  v3 -> v4                  [Update] [...]
DDizimag            Community repo  v11 -> v12                [Update] [...]
Eclipsia            Regional repo   v22 rebuilt               [Update] [...]
---------------------------------------------------------------------------------
3 failures  [Show] [Retry eligible]        19 ignored [Show]    [Automation]
```

View presets are not mutually exclusive entity states. Within Updates use a clear default actionable view and lightweight status filters; if failures exist show their summary and direct retry without requiring another tab. If an item has an available update and an earlier failure, group it into the actionable failure state rather than count it twice in a total. Preserve historical failure information in the inspector. Off/excluded items with cached update information display `Paused`, not actionable `Available`. No stale cached result should be presented as current remote truth.

### 10.1 Commands by update state

| State | Primary action | Secondary / bulk actions |
|---|---|---|
| Available, eligible | Update | Update all eligible, selected, ignore |
| Failed, eligible | Retry | Retry failed, inspect, ignore where supported |
| Ignored | Restore update | Restore all/selected; explicit retry after review |
| Paused (Off, excluded, no active providers, manual policy) | View reason | Check once / explicitly update inactive package where safe |
| Checking | Show progress | Cancel checking if supported |
| Waiting | Cancel waiting | Select queued jobs; cancel selected |
| Running | View activity | Cancel at safe boundary if supported |
| Recently updated | View changes | Rollback if kept generation exists |

Restore update only removes an ignore decision; it must not silently enqueue, enable or include an item. `Retry all eligible` must not retry ignored or inactive items. `Retry ignored` must clearly state whether this is a one-time retry or restoration of the ignore policy; recommended one-time retry if supported, otherwise use an explicit Restore and retry action. A manual `Update all eligible` performs the existing fresh check and plans from current results, not only persisted candidate rows. Respect user flags during that fresh check. Manual check can use an explicitly selected inactive repository scope, with no automatic installation. Retain same-version republish labels, archive verification and rollback of a bad update. Update failure does not mean the older installed version is unusable.

```text
Dizilla                                   [Retry] [...]
Regional repo / Extension
Installed: v5 (retained)
Update: v6 could not be downloaded
Reason: The publisher's extension file is unavailable.
Last attempt: Today, 4:39 PM | 3 attempts
[View repository] [Ignore this update] [Copy diagnostics]
> Technical details: HTTP 404, stage, sanitized request information
```

Do not show `Everything is up to date` when checks have failed, have not run, or were incomplete. Prefer `No eligible updates found` with coverage, `Updates paused for 2 repositories` or `Could not check 2 repositories`. Cached candidates may remain visible with a stale indicator. Successful history does not need to occupy the first view. If durable update history is not currently implemented, use existing recorded outcomes and session jobs; extend only if needed and do not claim older history is recoverable.

## 11. Compact activity center

Background work stays independent of the screen. Keep one compact activity indicator in the header (or one fixed-height status line if needed for readability). Do not let the old expanding tray push the inventory downward. Clicking it opens a nonmodal activity panel; do not stack it over the inspector without a predictable focus/close rule. A small persistent failure count is visible until acknowledged or resolved; clearing successful jobs does not clear unresolved errors or ignored-update history.

```text
Header: [Activity: 3 running, 12 waiting, 2 failed]

Activity                                             [Close]
-------------------------------------------------------------
Install 214 extensions                    208 finished of 214
  Running 3 | Waiting 0 | Failed 2 | Skipped 1
  [Cancel waiting] [Retry eligible failed] [Clear finished]
-------------------------------------------------------------
AniKoto             Downloading 42%            [Details]
Cinebetix           Registering providers       [Details]
DDizimag            Verifying archive           [Details]
Dizilla             File unavailable            [Retry] [...]
Other extension     Skipped (repository off)    [Open repo]
-------------------------------------------------------------
Previous operations                               [Show]
```

The numbers are an illustrative batch (finished includes outcomes; the UI must define exactly which outcomes are terminal). Use known bytes for determinate download progress; show phase names and indeterminate activity for nonmeasurable setup. Batch progress is based on terminal target counts, not averaged fake percentages. Job stages and labels reflect actual job capabilities. Preserve existing queue target deduplication; automatic and manual requests for the same action join or report conflict instead of launching duplicate jobs. Add prerequisite dependencies for repo registration before extension installation. Failure of one repo prevents only its dependent jobs. Cancellation of queued parent work stops dependent waiting children. Never claim an active installation can be cancelled mid-registration if the service cannot do so safely.

Navigation away must not cancel operations; returning rehydrates current queue snapshot. Do not promise process-restart job persistence unless implemented. Keep summary of last completed batch and relevant failed/ignored records where existing durable state supports it. Retry re-plans current failed targets and never re-runs successful targets or overrides exclusions.

## 12. Built-in sources and personal connections

Native sources belong in the same workspace and search, but use their own identity and native registry APIs. No invented parent repository. Source description, connection parameters and secrets appear only when relevant.

```text
Built-in sources                                         [+ Add source]
[Search sources...]                                     [State v] [Select]
------------------------------------------------------------------------
Internet Archive       Films, documentaries, classic TV     [On] [...]
PeerTube               Creator-published videos              [Off] [...]
Live TV                Free-to-air channels                  [On] [...]
------------------------------------------------------------------------
Your connections
Jellyfin - Home        Connected                            [On] [...]
Stremio add-on         Needs attention                      [Fix] [...]
------------------------------------------------------------------------
```

`Add source` opens a small chooser with only supported options, then one focused connection form. Example:

```text
Add source -> Media server                          [Close]
Server type       [Jellyfin / Emby v]
Server address    [______________________________________]
API key           [************************] [Show]
                  [Test connection] (where supported)
[Cancel] [Connect]
```

Stremio uses a manifest address field. Form validation appears inline. Existing API keys must not be returned by the main process or revealed in inspector; show/reveal applies only to a key the user is currently entering. Editing a connection with a stored key uses a replace-secret flow if supported. Remove, edit, refresh and test are exposed only where available or explicitly implemented. Native source enablement follows existing native gates. Native sources ship with the app or are configured connections; they do not receive downloaded extension OTA updates unless a separate supported mechanism exists. Never describe network-based built-ins as incapable of failure.

## 13. Key user journeys and interaction budgets

Count intentional clicks from the relevant resting workspace, excluding typing and scrolling. Review for destructive or broad operations is valuable; do not remove it merely to hit a number. These are targets, not measured results.

| Goal | Desired flow | Target |
|---|---|---|
| Turn off a provider | Search if needed -> switch | 1 click once found |
| Find its owning repository | Click repository origin -> inspector | 1 click |
| Go from repository to extension | Open child -> extension inspector | 1 click from displayed child |
| Return to prior entity | Back in inspector | 1 click |
| Install missing extensions globally | Install available -> review/confirm | 2 clicks, plus optional trust or incomplete checks |
| Install missing from one repo | Install N -> review when broad | 1-2 clicks |
| Add and install a known repo | Add/row action -> configure/confirm | 2-4 clicks depending on review |
| Exclude all matching unwanted items | Select -> all matching -> Exclude -> confirm scope | 4 clicks, no per-row repetition |
| Restore excluded sources | Exclusions shortcut -> select -> Include | 2-4 clicks |
| Retry eligible failed updates | Retry failed from status summary | 1 click, plus review if scope changes |
| Suspend an entire repo's maintenance | Turn repository off | 1 click once found; warn on active work |
| Review newly discovered repos/providers | New shortcut -> inspect or bulk action | 1-3 clicks |
| Adjust automation | Automation -> setting | 2 clicks |

### Journey A: install every available source except my exclusions

Open Extensions -> Install available -> choose all permitted repositories -> review exact added/installed/skipped counts -> confirm. Activity opens only if requested or needed for recovery. After completion, the inventory updates in place. No per-repository navigation. Existing Off and exclusions are respected; new remote repositories default Off unless the user explicitly chooses activation.

### Journey B: search for a provider that is not installed

Type the name -> show actual registered provider matches and separately extension/repository metadata matches -> select likely extension -> inspect known publisher and declared content -> Install -> show actual registered provider records. Do not claim a provider exists inside an uninspected package just because its name is similar.

### Journey C: disable a repository temporarily

Toggle repository Off -> archive retained, children effectively Off, background checks and maintenance paused -> show affected counts and Undo. Child preferences are retained. Later toggle On -> previously eligible child preferences resume; no excluded child is restored. No background update replay without fresh policy evaluation.

### Journey D: permanently exclude selected unwanted languages or publishers

Set filters -> Select all matching or individual records -> Exclude -> review effective descendants and future automation consequences -> confirm. Search still finds excluded items with an explicit label and Include action. Future directory and updater passes respect suppression. Clearing filters has no effect on exclusion.

### Journey E: discover new providers automatically but remain in control

Automation -> enable directory discovery if desired -> optionally auto-add approved repos (Off) -> enable install-new in active approved repos -> select new provider activation policy -> close. New discoveries appear as inventory New filters/quiet actionable count. No unsolicited auto-activation of off or excluded entities. Review first can turn on new providers in bulk without reopening each repository.

### Journey F: update one source and recover from failure

Search its provider -> extension parent link -> Update -> job updates in place -> on failure show prior version retained if rollback succeeds -> Retry or Copy diagnostics. Back returns to provider. If the source has been turned off, show Paused and offer targeted maintenance rather than silently scheduling it.

## 14. Information design, accessibility and window behavior

- Use current design-system tokens and components. Standard row typography should remain legible; do not sacrifice contrast to achieve density. Compact/comfortable density can be a local remembered view preference. Suggested row heights 40-48 logical pixels in compact mode and 52-64 in comfortable mode, adjusted for actual existing controls and Windows scaling. Do not impose sizes that conflict with accessibility.
- Keep primary record name and effective state visible. Optional columns: language, content, repository, version, last checked, installed count, enabled count. No permanent raw URLs, Java exceptions, repetitive `verified`/`installed` badges, descriptions or duplicated labels. Only deviations needing attention deserve strong visual emphasis. Verification does not imply safe code or playback health.
- Use color consistently: existing accent for primary controls/selection, warning for recoverable attention, error for actual failure. Never rely on color alone. Off is neutral, not an error. Show concise reasons for inherited states.
- Virtualize the large list/tree; sticky search or table headers only where they improve the task without crowding small windows. Horizontal scroll confined to the table when unavoidable. Collapse low-priority columns at smaller sizes, preserving state and actions. Keep focus target visible when virtualization mounts/unmounts rows. Use appropriate accessible tree/table/list semantics consistent with keyboard behavior; avoid fake nested interactive roles.
- Keyboard: Tab, Shift+Tab, Enter/Space for deliberate controls, arrow navigation and expand/collapse where tree semantics apply, Shift range selection, Ctrl+A for matching records in list focus, Ctrl+F for inventory search only when Extensions owns that shortcut, Escape for layer close. Do not override global media search or text editing unintentionally. Show shortcuts in relevant menus. Focus/hover reveal equivalent actions; touch has a direct trigger.
- Maintain selected/focused state independently. Do not reset scroll or collapse all groups on every queue update. Support Windows 100%, 125%, 150% scaling, both supported themes, high contrast and reduced motion. Avoid decorative transition delays.

### Narrow-window wireframe

```text
+----------------------------------------------------+
| Extensions [Activity] [Automation] [+ Add]         |
| [Search................................] [Filters] |
| All  Installed  Available  Updates  Built-in       |
| 70 results       [Group v] [Select] [Install]      |
|----------------------------------------------------|
| CNC Verse                    46 / 47    [On] [...] |
| German Providers             20 / 22    [On] [...] |
+----------------------------------------------------+

Open details (same workspace, full-width focus surface):
+----------------------------------------------------+
| < Back to inventory          CNC Verse             |
| Repository | 46 of 47 installed | [On]             |
| [Install 1] [Maintenance] [...]                    |
| [Search children...]                               |
| AniKoto                                [On]        |
| BilibiliProvider                        [Install]  |
+----------------------------------------------------+
```

## 15. Implementation plan and ownership

### 15.1 Reuse, do not recreate infrastructure

| Existing area | Intended change |
|---|---|
| `desktop/src/components/extensions/ExtensionsScreen.tsx` | Host shared workspace state, view projections, inspector and activity entry |
| `FilterBar.tsx`, `useExtensionFilters.ts`, `useExtensionCatalog.ts`, `useCatalogListings.ts` | Preserve existing facets, unify search and scoped result projections, cache-first listing reads |
| `SourceTree.tsx`, `RepositoryCatalog.tsx`, `ExtensionCatalog.tsx` | Share row model and controls; reduce duplicated layouts; virtualize large tree/flat views |
| `ProvenancePanel.tsx` | Extend into docked relationship inspector with identity-based navigation |
| `BulkActionBar.tsx`, `BulkConfirmDialog.tsx`, `bulkSelection.ts`, `catalogInstall.ts`, `CatalogInstallBar.tsx` | Contextual selection and action planning; reuse tested matching semantics |
| `AddRepositoryDialog.tsx` | Shared add/validate/review workflow and explicit Off default for directory discoveries |
| `JobsTray.tsx`, `useExtensionJobs.ts`, `ExtensionUpdates.tsx`, `ExtensionUpdateNotice.tsx` | One activity projection, update states available in inventory, reliable retry and pause |
| `BuiltInSources.tsx` | Compact list and on-demand connection forms |
| `desktop/src/components/ui/` and shared controls | Use existing Button, Menu, Dialog, Switch, SelectMark, SelectionToolbar, secret/form inputs, FacetMenu and focus helpers |
| `desktop/electron/pluginManager.ts`, `cs3/providerRegistry.ts` | Authoritative lifecycle, effective enablement, stable origin, exclusion-aware decisions |
| `desktop/electron/cs3/extensionUpdater.ts`, `updateSchedule.ts`, `newExtensions.ts` | Shared maintenance eligibility, scheduling, candidate detection, existing rollback and ignore behavior |
| `desktop/electron/cs3/newRepositories.ts`, `repositoryDirectory.ts`, `repositoryListingCache.ts`, `bootstrap.ts`, `regions.ts` | Directory identity, removed suppression, discovery/registration separation and Off-aware background work |
| `desktop/electron/cs3/extensionJobs.ts` | Revalidate intent for queued work; dependency and cancellation behavior; reuse controlled concurrency |
| `desktop/electron/cs3/nativeProviderRegistry.ts` | Native state and connection paths remain independent |

File names are grounded in the supplied source inventory and previous document; confirm actual paths and APIs in the latest checkout. Do not add a new UI framework, generic workflow engine, duplicate persistence store, second provider registry or alternative job queue. Use existing design-system documentation (`docs/agents/design-system.md`) and project conventions. Only introduce a helper/model where real duplication or shared eligibility needs justify it.

### 15.2 One read model, authoritative mutations

```text
Repository directory / curated catalogue / installed repositories
       + listing cache + installed archives + provider registry
       + native registry + update records + intent / policy + jobs
                              |
                  Join by stable existing identity
                              |
                Unified inventory (derived read model)
                     /           |           \
              Tree / flat     Inspector     Updates / Activity
                     \           |           /
                         User action intent
                              |
                Main-process eligibility + planning
                              |
             Existing manager / updater / job queue / native API
                              |
                       Coalesced state push
```

The unified read model is a projection, not another persistent source of truth. Separate repository identity (canonical where existing normalization supports it), archive identity (existing repository/install record + internal name or authoritative ID), and registered provider identity (global provider name today, with actual recorded origin). Do not identify archives by display name. Same-name provider collisions must be shown or resolved using existing runtime rules; do not introduce synthetic provider identities that break search scope, saved pages or playback. Use batched provenance map where possible. Show missing/orphaned references honestly and retain recoverable origin evidence.

Main owns effective state, update eligibility, trust/content gates and mutations. Renderer does not fetch or modify files directly. If new IPC is needed, update the service, handler in `main.ts`, typed API in `preload.ts`, shared types and caller together; keep existing result-envelope conventions and test unregistered channels. No secrets in row data or diagnostic exports. Apply policy at the service owning the operation, not just by disabling a UI button.

### 15.3 Persistence and migration

Inspect existing disabled sets, removed-repository suppression, ignore lists, updater settings, region choices, profile behavior and backups before adding state. Reuse the owning stores. A proposed new persistent intent distinction is explicit extension removal/exclusion and pending-review provider activation if not already represented. Store it using stable identity and migrate deterministically; keep ignore-update semantics separate. Existing On/Off settings are never reset. New remote repository default Off applies only to newly added directory records, not existing ones. Preserve existing user's automation opt-ins rather than silently resetting them; the new mandatory Off/exclusion rules take precedence over their historical automatic settings. Explain any changed effective behavior once without adding a persistent onboarding banner.

Do not infer user intent from a cache miss, registry outage, stale listing, failed fetch or missing archive. Back up and restore intent with existing backup sections after verifying profile/global ownership. If install/enablement is shared across profiles in current code, say so in settings; do not invent per-profile archive installations. Search profiles remain independent of maintenance eligibility: a currently selected narrow search scope must not globally deactivate other installed sources or stop their maintenance unless explicitly configured by the user.

### 15.4 Performance and concurrency

Use cache-first metadata reads, lazy inspector detail, batched joins, stable identities, memoized filtered projections and virtualization of flattened visible tree rows. No per-row IPC, eager sidecar activation, or full repository-network fanout on every keypress. Coalesce state pushes; preserve queue's documented three concurrent jobs and serialized archive registration unless measured evidence supports a safe change. Avoid expensive synchronous joins on the Electron main thread. Use existing background scheduling and shared fetch deduplication. Do not poll a disabled repository for display counts; use cache and mark stale. Measure baseline and after with approximately 1,400 existing extensions plus a 5,000+ record fixture. Proposed target: cached filtering and selection under 100 ms p95 on a documented reference Windows machine; maintain responsive input during thousands of queued operations. Do not present targets as measured performance.

### 15.5 Delivery sequence

1. Audit latest source and establish tests for current filters, selection, identity, queue, automation and enable cascade. Record baseline screenshots and responsiveness. Confirm current remote sync/default behavior from source.
2. Implement main-process policy and persistent intent rules before exposing broad automation. Test disabled repo no-fetch, disabled child skip, queue policy changes, suppression and migration. Integrate all entry points, not just the updater screen.
3. Implement shared inventory projections and identity navigation. Preserve existing filters. Add contextual row actions and nonmodal inspector with Back/Forward.
4. Implement global/filtered/selected installation planning, repository addition, selection and preview. Reuse existing queue and trust checks. Validate counts and partial coverage.
5. Consolidate update, failure, ignored, paused and Activity workflows; implement automation panel and native connection forms.
6. Test performance, accessibility, window scaling and real Windows interaction. Remove unused components/styles only after reachability and regression checks. Update documentation to match verified implementation. Do not claim production-ready merely because the new screen renders.

## 16. Acceptance criteria and test matrix

### 16.1 UX and data correctness

| ID | Scenario | Required outcome |
|---|---|---|
| UX-01 | Search repository, extension or provider from Installed, Available and Updates | Matching known records in place; explicit scope honored; clear restores previous view |
| UX-02 | Provider -> extension -> repo -> another extension -> Back | Exact identity, preserved list context, inspector history; no repeated search |
| UX-03 | Parent outside active filter | Inspector works without clearing filter; explicit reveal and reversible pivot |
| UX-04 | All matching/invert/range/none on virtualized list | Complete matching set, not mounted rows; hidden targets not silently executed |
| UX-05 | Select parent and child simultaneously | Action targets normalized and deduplicated |
| UX-06 | Change filters or incoming inventory during selection | No silent target expansion; removed targets clear/report |
| UX-07 | Bulk install with 2 unreachable repos | Partial coverage explicit; checked items only; unknown counts not zero |
| UX-08 | Add duplicate via alias or project URL | Existing identity opened; no duplicate install path |
| UX-09 | Same-named providers or missing origin | No guessed ownership; actual runtime identity preserved |
| UX-10 | Off ancestor / excluded child / zero providers | Clear reason and action; no misleading enabled switch or fake health claim |
| UX-11 | Keyboard, touch fallback, scaled narrow window | All critical actions accessible; focus and Back restore; no modal nesting |
| UX-12 | Built-in source credentials | Inputs only on demand; stored keys never returned/logged |

### 16.2 Automation and operation correctness

| ID | Scenario | Required outcome |
|---|---|---|
| AUTO-01 | Scheduled run with repository Off | Zero scheduled requests to its index, zero descendant automatic install/update/load jobs |
| AUTO-02 | Repo On, one installed extension Off | Shared index may be fetched for eligible siblings; no update job for off extension |
| AUTO-03 | All providers in installed extension Off | No automatic update unless approved active dependency exception proven |
| AUTO-04 | Mixed provider flags in shared archive | Update eligible package; disabled/excluded child remains off |
| AUTO-05 | Remote directory sync Off | No scheduled remote directory request; manual discovery separate |
| AUTO-06 | Auto-add enabled, approved remote discovered | Registered Off by default; no automatic descendant archive download/activation |
| AUTO-07 | Unapproved publisher / adult gate / excluded repo | No automatic add or execution beyond allowed metadata; clear reason |
| AUTO-08 | New extension in active approved repo, opt-in on | Installed once; existing exclusions and removal records respected |
| AUTO-09 | New provider after automatic update, Review first | Pending review and Off; old provider choices unchanged |
| AUTO-10 | User removed repository or extension, restart/sync/bootstrap | No automatic re-add/reinstall; explicit Include required |
| AUTO-11 | Off parent turned On | Child preferences restored only as previously allowed; exclusions remain; no stale jobs replayed |
| AUTO-12 | Turn Off while automatic work waiting | Waiting targets cancelled/skipped, no later automatic start |
| AUTO-13 | Turn Off mid-download or archive replacement | Stop safely, no partial corruption, no re-enable; truthful result |
| AUTO-14 | Ignored update, Retry all | Ignored excluded; Restore separate; no unintended reinstall |
| AUTO-15 | Manual check on off repo | One explicit metadata check only, no state/automatic policy change |
| AUTO-16 | Manual maintenance on off package | Target-specific explicit consent, retains Off, safe validation or refuse with reason |
| AUTO-17 | Runtime transport outage or empty results | No false compatibility verdict, no auto-disable, defer unsafe execution |
| AUTO-18 | Same version, changed matching-lane published hash | Existing republish behavior preserved; eligibility still enforced |
| AUTO-19 | Update breaks compatibility | Existing rollback and previous archive preservation; report failure honestly |
| AUTO-20 | Existing install migrates to new policy | No mass-disable, no unapproved activation, retained user settings and suppressions |
| AUTO-21 | Partial/failed directory or index refresh | Last good cache retained; no fabricated new candidates or false all-up-to-date |
| AUTO-22 | Scheduled/manual duplicate, conflicting actions | One per-target operation, deterministic conflict handling, no duplicate jobs |
| AUTO-23 | Search scope changes to one provider | Other global installed-source maintenance settings unchanged |
| AUTO-24 | Existing region onboarding or recommendation path | Cannot restore excluded/off sources automatically or bypass new remote default |
| AUTO-25 | Restart with restored backup | Intent and preferences survive; no silent permission/trust escalation |

For AUTO-01, AUTO-05 and AUTO-12 use instrumented request/job assertions, not just UI tests. Prove forbidden network and archive work did not occur. Test race cases with gated fake runners and deterministic transitions. Test scheduling under existing once-per-calendar-day behavior and manual checks, including dates/timezone and restart. Test policy truth table independently of JSX. Use real Windows test for runtime/archive replacement and actual interaction responsiveness, with no live unauthorized publisher installs in test fixtures.

### 16.3 Release checks

From `desktop/`, run `bun run test --list` to confirm current suite names, then the relevant existing/new bulk selection, catalog install, directory/new repositories, new extensions, updater, schedule, jobs, registry, regions, native provider and IPC tests. Run `bun run typecheck` (the solution-style TypeScript config requires `tsc -b`), `bun run test --fast` and `bun run build`. Add focused regression tests for each new eligibility policy and UI interaction. Run real Electron Windows smoke/keyboard tests at 1024x768, 1366x768 and 1920x1080, with Windows scaling. Report actual tests, failures, skipped tests and timings; do not claim the app was run if only static review occurred. Verify existing media search, streaming, downloads and source profile behavior remain unchanged except intended source eligibility.

## 17. Open decisions and verification limitations

The following are explicit proposed defaults or implementation decisions introduced in this revision, not established behavior of the current source:

- All is the initial view and search defaults to Everywhere while clearly preserving the active preset; explicit scopes remain strict.
- Remote directory sync and auto-add default Off for fresh installs; newly registered directory repositories default Off. Existing preferences are preserved. Optional automatic activation of newly approved repositories is separate, default Off and contingent on trust implementation.
- Newly registered providers introduced by automatic operations default to Review first. Deliberate trusted manual installation may activate eligible new providers with a visible choice. Confirm migration against the existing default-on exception model.
- `Currently working` is interpreted as installed and effectively enabled/eligible, rather than requiring proven recent playback success. Shared archive and extractor dependency handling is specified in section 8.3. If the product instead requires empirical playback success as an update prerequisite, this changes maintenance behavior and needs a separate policy decision.
- Exclude means stop participation and automatic inclusion/maintenance while retaining installed files by default; Include removes that exclusion without implicitly enabling. Removal suppression is durable. Confirm exact existing store coverage and migration.
- Manual inactive-package maintenance is an optional explicitly scoped exception, contingent on safe validation without re-enabling; no scheduled exception. Manual metadata inspection of off repositories is read-only and explicit.
- Selection retains only still-matching items on scope changes; inspector uses local navigation history. Proposed widths and interaction/performance targets require actual testing.

No live repository, full source checkout, Electron instance or test environment was operated for this document. The supplied consolidated context contains relevant source inventories and documentation, but its main implementation excerpts for these components are truncated. Therefore exact current defaults, cancellation guarantees, runtime activation rules, trust representation, store scope and API signatures require source verification. This is a design and functional specification, not a claim of implementation or tested behavior.

## 18. Final implementation directive

Build one complete operational workspace, not a restyled version of the existing four independent screens. Keep the information accessible without keeping it all visible. The primary interface should answer: what is this source, where does it come from, is it installed, is it active, what requires attention and what can I do now? All deeper answers should be one contextual reveal away.

Most importantly, automation must follow user intent: a disabled repository is not maintained in the background, an excluded source is not silently restored, a new remote repository starts inactive, and active installed sources receive only the maintenance the user permits. Implement these rules in the owning main-process services and prove them with tests before shipping the new UI.
