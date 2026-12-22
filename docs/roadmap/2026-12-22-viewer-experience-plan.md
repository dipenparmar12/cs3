# Viewer experience plan: start-up, player window, search, Extensions

**Status:** agreed 2026-12-22; ROADMAP §2 says what is built. **Screens:** [wireframes](./2026-12-22-extensions-wireframes.md). **Progress:** [ROADMAP](./ROADMAP.md) §2.

Seven pieces of work from the owner's request of 2026-12-22, in the order to build them. Each ships on its own. Section 2 holds the measurements, section 3 the choices, section 4 the items.

"Read in code" means nobody has run it. "Measured" and "reproduced" mean somebody has.

## 1. Order of work

| # | Item | What the viewer notices | Size |
|---|---|---|---|
| 1 | Start-up (§4.1) | Extensions opens at once. The long "Reading what is installed…" is gone | M |
| 2 | Player window (§4.2) | Alt+Tab works normally. mpv stays in the mini player | S |
| 3 | Excluded means excluded (§4.3) | No bulk or background action touches an excluded extension. "Hidden" becomes "Excluded" | M |
| 4 | Automatic fallback and reuse (§4.4) | No sources on A? The app tries B, C, D and three random providers, and B's page keeps what was found | L |
| 5 | Random search (§4.5) | Every new title asks 30 random providers | M |
| 6 | Onboarding picker (§4.6) | Search, filter, select all, expand all | S |
| 7 | One Extensions tab (§4.7) | Installed, Browse and Updates are one tab with one button per row | L |

Item 3 comes before 7 because the new tab uses its rule. Items 4 and 5 share the random pick.

## 2. Measurements

One Windows PC, development build, 2026-12-22, from the app's own log, provider registry and file times. It is one launch, so it shows where the time goes, not an average.

| What | Value |
|---|---|
| Extensions installed (the numbers fit "Also download every repository now") | 1,335 from 62 repositories; 630 of them turned off |
| Time the next launch spent loading them, one by one | 816 s; 798 were loaded when that session ended |
| How often each one was loaded | 3 times (all 834 provider registrations came in multiples of 3) |
| Time per extension | median 0.2 s, 90% under 1.3 s, slowest 84 s |
| The slowest 8 | 341 s, 42% of the total. Five spent it in their own start-up code; three of those logged failed connections |
| Translating, and starting (approximate) | 464 s and 351 s |

The Extensions screen and every title search waited for that whole pass. It happens whenever no saved registration can be reused: a first run, a lost registry, or an app update that raises `RUNTIME_GENERATION` (`electron/cs3/runtimeProvisioner.ts:245`). On this PC the extension runtime was set up only after the installs had finished, so nothing had been saved.

**After item 1**, the same 1,335 extensions with nothing saved, in the built app:

| What | Before | After |
|---|---|---|
| Click on Extensions until its rows show | the whole pass (816 s had loaded 798 of them) | 0.45 s |
| Results for a title | after the same pass | within 2 s, with 634 extensions still to load |
| Extensions loaded | 1,335, three times each | 705, once each |
| 1, 10, 30 and 50 sources ready after | the pass | 1.7 s, 5 s, 31 s, 53 s |
| Next launch, after the first was cut short | from the beginning | 156 extensions with their sources at once; it went on with the other 522 |

The pass itself is not faster. It takes about 1 s per extension, so some 12 minutes for 705 (worked out from 160 extensions and from the first minute, not timed to the end). Nothing waits for it, and it does not slow a search: sources that were ready answered in 0.3 to 1.8 s while it ran.

Two ideas gained nothing. Loading three times cost little (160 extensions: 181 s three times over, 154 and 179 s once), and translating the next extension while the current one starts was no faster (182 and 187 s), so it was not built.

## 3. Choices

Fixed by the request:

- Minimising never separates mpv. Only "Open in separate mpv window" does. This overrides P1 of the [window-focus note](../issues/2026-12-21-01%20Diagnose%20Window%20Focus%20Issue.md), which proposed a detached mpv.
- An excluded item is skipped by every bulk and automatic action.
- A fallback asks the next three providers that showed the same title, plus three random ones.
- The small floating player keeps appearing over other apps on Alt+Tab, on by default (confirmed 2026-12-22).
- Updating turned-off extensions and repositories is asked, never assumed: "Update all" asks, and a setting holds the default, on or off (decided 2026-12-22).

Chosen here, easy to change:

| Choice | Value | Reason |
|---|---|---|
| Providers per search | 30 | Finishes sooner than 50; "Ask 30 more" is one click |
| Liked providers per search | up to 10 of the 30 | They keep working well and the rest stays random |
| A counts as "not responding" after | 8 s | A keeps running, and its late answer still counts |
| Fallback on a title page stops at | 18 providers or 45 s | It runs on every page that comes up empty, so it needs a limit |
| New name for "Hidden" | Excluded | The tab's own empty message already uses it |
| "Update turned-off extensions too" starts as | Off | Same as every other bulk action; an extension is updated anyway when it is turned back on |

## 4. Items

### 4.1 Start-up

**Built** (`electron/cs3/coldLoads.ts`, `pluginManager.ts`)

1. **Each extension is loaded once.** Whoever needs the sources while the pass runs joins it. It used to start another.
2. **Nothing waits for it**, first run included. Extensions and the source picker show what is installed and known; a row says "Getting ready" until its extension has loaded.
3. **A search takes in extensions that load while it runs**, until it has its answer, its number of providers, or 45 s.
4. **Only what is turned on is loaded**, most used first. Turning something on loads it next, without a restart.
5. **Slow ones go last.** One that ever took over 10 s waits behind the rest: the runtime holds one lock while an extension starts (`PluginHost.java:513`).
6. **An app update hides nothing.** When it changes the extension runtime, the sources known before stay listed while their extensions load again.
7. **mpv's final check** allows 30 s instead of 10 and is repeated once. It had failed twice on this PC, the first time about 11 s after the file was written.

**Checked**

- In the built app, on a throwaway profile with these 1,335 extensions: the numbers in section 2, no error in the window, and a clean quit in the middle of the pass.
- Three callers, 5 extensions, 5 loads (15 before).
- A turned-off extension is not loaded. Turned on, it had its source 11 s later, right after a launch.

### 4.2 Player window

**Today.** What stays above other apps after minimising the player and pressing Alt+Tab (read in code):

| Settings | Stays on top |
|---|---|
| Defaults, built-in player | A small floating player only. Intended: "Float above other apps while you are away" is on by default |
| Defaults, mpv | Nothing |
| "Keep CloudStream above other windows" on, or minimise style "Above other apps" | **The whole CloudStream window. This is the bug** |

`src/components/player/useFloatingPlayer.ts:206` is the only code that puts the main window on top. If the whole window stays on top with both settings at their defaults, there is a second cause, so the first step is to reproduce it on Windows in both states.

With mpv, the "Picture-in-picture" minimise style and the Picture-in-Picture button hide the player, and the picture with it, while the sound plays on (`src/components/VideoPlayer.tsx:4618`).

**The patch described in the review is not in this repository.** `windowManager.ts` and `windowPolicy.ts` are on no branch, in no commit and in no stash (checked 2026-12-22). Its "Fixed in code" rows do not apply here; this item starts from the current code.

**Change**

1. The main window is never put on top. The call goes, with `window:setAlwaysOnTop`, `window:getAlwaysOnTop` and their preload entries.
2. Only the separate small player can stay on top, with its own pin button. The setting "Keep CloudStream above other windows" goes; where it was on, "Float above other apps while you are away" is turned on. A saved "Above other apps" style becomes "Picture-in-picture", the separate small window.
3. mpv minimises to the attached mini player in every style except "Audio only", and from the Picture-in-Picture button too.

**Done when** (Windows, each with mpv and the built-in player)

- Play, minimise, Alt+Tab: the other app is fully in front and keeps the keyboard. Repeated with each old setting value saved.
- mpv keeps its picture in the mini player, and the sound neither stops nor doubles.
- "Open in separate mpv window" and back still work.
- `electron/codeRules.test.mts` fails if anything puts the main window on top again.

Linux and macOS are not covered: mpv can be embedded on Windows only (`electron/main.ts:5280`), so there it always has its own window.

### 4.3 Excluded means excluded

**Rule.** Everything listed under Excluded is left alone by every bulk and automatic action: not installed, not updated, not turned on, not searched. Only an action on that one item changes it.

**One exception, and only when the viewer says so:** updating what is turned off. "Update all" asks "Also update 12 that are turned off?" when there are any, for extensions and for repositories. The tick starts from the setting "Update turned-off extensions too" (off by default). Automatic updates have nobody to ask, so they follow the setting. An updated extension stays off. Extensions you excluded by name or uninstalled are never part of the question.

| Action | Today (read in code) | After |
|---|---|---|
| Install the rest, Install missing | Skips excluded items | Same |
| Select all, then Install N | **Installs the ones you left out** (`src/components/extensions/drilldownModel.ts:250`) | Skips them and says how many |
| Update all | **Includes turned-off extensions** without saying so (`src/components/ExtensionUpdates.tsx:333`) | Asks; the setting is the default answer |
| Automatic updates | **Include turned-off extensions** (`electron/cs3/extensionUpdater.ts:631`) | Follow the setting: skipped unless it is on |
| Automatic install of newly published extensions | **Does not check for a turned-off repository or a video platform** (`electron/cs3/newExtensions.ts:43`) | Skips both |
| Changing regions | Skips excluded extensions, but **adds back a repository you removed** (`electron/cs3/bootstrap.ts:683`) | Leaves it out |
| Download every repository | Skips excluded extensions, but **adds back removed repositories and installs from turned-off ones** (`bootstrap.ts:964`) | Skips both |
| Search and fallback | Never ask an extension that is off | Same |

Related faults:

- **Setup's choices look like yours.** Extensions in other languages are turned off in the same list as the ones you turned off (`bootstrap.ts:1030`). They fill the Hidden tab, about 630 rows on the measured PC, and adding that language later does not turn them on, because setup skips anything that is off (`bootstrap.ts:897`). They get their own list, shown as one line, and adding a language turns them on.
- **Adding a removed repository back installs nothing.** Removing it marks each of its extensions as uninstalled by you, and adding it back does not clear the marks (`pluginManager.ts:1608`, `:2023`, `:1404`). Record one decision, for the repository.
- **A button says the opposite of what it does.** Browse's remove button promises "installed extensions stay until you uninstall them" (`src/components/extensions/RepositoryCatalog.tsx:793`), but removing a repository uninstalls them. Correct the text first.

**Change**

1. One pure function, `exclusionOf(extension, repository)` in `electron/cs3/exclusions.ts`, returns the reason or nothing. Every bulk and automatic path asks it, and a queued job asks again when it starts.
2. An installed extension is excluded by turning it off. One that is not installed has "Exclude", today's "Leave out". There is nothing else to learn.
3. Installing, including or turning on one item by hand clears its mark. An update no longer does (`pluginManager.ts:1928` clears it on every successful install).
4. Turning an extension on installs any update that was skipped.
5. One setting, "Update turned-off extensions too", read by the updater, not by the screen, so a background check and the button cannot disagree.
6. The "Hidden" tab is renamed "Excluded".

**Done when**

- One test runs every reason against every action in the table.
- After Update all with the question left unticked, a turned-off extension keeps its version. Ticked, it gets the new one and stays off.
- With the setting off, an automatic run updates nothing that is turned off; with it on, it does.
- After a region change, a removed repository is still removed.

### 4.4 Automatic fallback and reuse

**Today** (read in code). On a title page nothing falls back: with no sources on A it says "No sources found". The wider search starts only on Play or Choose sources. It asks the other providers that showed the title, then the rest in random groups of 10, by default until every enabled provider has been asked (`electron/contentService.ts:1377`). What it finds for B is kept on B's page for films only, not for episodes, and "B had nothing" is not remembered there (`contentService.ts:2115`).

**Change: who is asked**

```text
Results for "The Odyssey":  A  B  C  D  E            You open A.

A has sources                  ->  done, nobody else is asked
A has none, fails, or is still silent after 8 s:

  Group 1    B  C  D  + 3 random providers
  Group 2    E        + 5 random providers      only if group 1 found nothing
  Group 3               6 random providers      only if group 2 found nothing
  Stop       after 18 providers or 45 s, and offer "Try more providers"
```

- B, C and D are the next providers on screen that showed the same title, going back to the top of the list when it ends. When fewer are left, random ones fill the group.
- "Same title" keeps today's strict test: the same IMDb id, or the same title with years at most one apart (`electron/cs3/searchSiblings.ts`). A random provider is searched for the title first and passes the same test.
- Random means turned on and not yet asked for this title. Disliked providers come last.
- A late answer from A still counts and is listed first. Every source shows its provider's name.
- Pressing Play during a group joins it. After the groups, Play carries on as Settings → Find other copies says.
- The page never starts playing by itself. After Play, the best source found starts, as today.
- When "Get ready to play in advance" is off, nothing is asked until Play.

**Change: reuse**

- One record per title, and per episode, keeps what each provider answered: its sources, or "nothing", and when. It extends `SourceCache`; nothing existing is cleared.
- Opening B shows B's sources first, then the others. B is not asked again while its answer is fresh (today's times: 6 h for sources, 24 h for none; `electron/cs3/providerAttempts.ts:58`).
- Going back to the results does not search again.
- Only "Check again" asks again. An expired link is renewed when it is about to play, by its own provider only.

**Done when**

- Five providers, A empty: exactly B, C, D and three random ones are asked, each once.
- A silent: the group starts at 8 s, and A's late answer appears.
- Back, open B: no provider is called and B's sources are on screen. The same for an episode.
- Over 1,000 picks, no excluded provider is chosen.

### 4.5 Random search

**Today** (read in code). The order is already shuffled by default, but a search stops early: it asks about 10 providers and ends when one has the exact title or two have something relevant (`electron/searchSession.ts:463`, `electron/cs3/discoveryWalk.ts:22`). The setting says 80 (`src/types/api.ts:228`), which is rarely reached. Built-in providers are not shuffled, so the same ones come first every time.

**Change**

1. Each new title asks 30 random providers, all 30. Results appear as they arrive.
2. If none of them has the title, it goes on in groups of 30, up to 90 providers or 45 s. The first 30 always finish.
3. The 30 are: pinned providers, then up to 10 liked ones picked at random, then random ones. Disliked ones only when the others run out, excluded ones never. Built-in providers are shuffled with the rest.
4. A slow provider holds up nobody. Today a group of 8 waits for its slowest: one search stood still for 40 s on two slow sites while 93 sources were waiting to be asked (measured 2026-12-22).
5. "Initial provider limit" becomes "Providers per search": 10, 20, 30 (default), 50, 100, All. A saved choice is kept.
6. The results say how many were asked, "30 of 705 providers", beside "Ask 30 more".
7. The same title searched again within 30 minutes shows the saved answers, as today.

**Done when**

- Over 1,000 searches with 200 providers, neutral ones are picked about equally often, pinned ones always, excluded ones never.
- A search that finds the exact title early still asks all 30.
- The first result comes no later than today on the same PC, from the search log.

### 4.6 Onboarding picker

**Today.** The regions step and its one-line summary work well and stay. Opened, the list has a tick per extension and per language, but no search, no select all, and no way to fold a language (`src/components/regions/RegionExtensionReview.tsx`).

**Change** (wireframe 8). Same place, same data, still closed by default:

- One search box, one Filter button (All, Selected, Not selected; repository), one "Select all" tick and one "Expand all" link.
- "Select all" acts on what is shown and says so: "Select all 3 shown".
- Each language folds. While searching, languages with a match open by themselves.
- "Select all" never includes video platforms. They are ticked one by one, as everywhere else.
- The dialog moves to the shared `Dialog` component.

**Done when**

- The rules are in `regionReviewModel.ts` with tests: filter, select all on a filtered list, video platforms left alone.
- Ticks survive a search, a fold and a region change.
- It works with the keyboard alone, and the controls fit one row at 1024 px.

### 4.7 One Extensions tab

The [wireframes](./2026-12-22-extensions-wireframes.md) are the specification. The joined list already exists (`buildInventory` in `inventoryView.ts`) and Installed already shows every repository from it, so this is mostly screen work. Steps, each shippable:

1. One tab over the joined list, with All, Installed, Not installed and Updates as filters. A saved old tab opens the matching filter.
2. One main control per row, and plain status words.
3. Search across repositories and extensions; a match inside a repository opens it.
4. The updates banner. The Updates tab goes.
5. Browse's own table and panel are deleted once nothing uses them.

**Done when**

- Everything in the wireframes' "Where everything goes" table can be reached.
- Installing an extension by name takes one click after typing. Updating everything takes one click.
- Typing in the search box with 1,335 extensions filters within 100 ms.
- It is checked at 1024×768 and at 125% and 150% Windows scaling.

## 5. Documents to correct with the code

- `AGENTS.md:515` says a result found by the wider search "is offered, never auto-started". `playbackSession.ts` starts it, both on a first Play and after a failed one (read in code). Correct with item 4.
- The help texts in `PlayerSettings.tsx` describe pinning the whole window. Rewrite with item 2.

## 6. How this fits the older documents

| Document | Still counts | Changed here |
|---|---|---|
| [Performance PRD, Dec 21](./2026-12-21%20cs3-performance-scalability-prd.md) | Its targets and phases | Section 2 is a first piece of its phase 0; item 1 is its first fix |
| [Window-focus note, Dec 21](../issues/2026-12-21-01%20Diagnose%20Window%20Focus%20Issue.md) | Its diagnosis of the whole-window pin | mpv stays attached; P1 is not adopted |
| [Extensions screen plan, Dec 17](./2026-12-extensions-screen-ux-plan.md) | Its one-word-per-action rule | One tab instead of "Your extensions" and "Browse" |
| [Manager redesign review](./2026-12-extensions-manager-redesign-review.md), [Workspace 2.0](./2026-12-15%20cs3-extensions-workspace-v2.md) | Background on eligibility rules | The new wireframes replace their screens |
| [Issue 56](../issues/2026-12-16-56-extension-management-bulk-installation-user-exclusions.md) | Its requirement | Item 3 delivers it |

## 7. Not checked

- Items 2 to 7 have not been run in the app. Their faults come from reading the code.
- The "before" numbers are from a development build, the "after" ones from a production build run from the source folder. No installer was built.
- Whether the whole-window pin also happens with default settings.
- Why the mpv check failed. It now allows 30 s and is repeated once; whether that was the cause is not proven.
- Anything on Linux or macOS.
