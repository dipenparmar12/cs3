# Extensions: say what failed once, exclude for good, fix in the background

2026-12-25. Asked by dpn (Windows, 78 extensions still "Not installed" after installing everything, more than once).

## Objective

One press on **Install everything** or **Update** ends in a state that explains itself: each extension is installed, excluded by the viewer, or listed once under **Problems** with the reason and a way to try again. No number asks for the same press twice.

## Why 78 stayed "Not installed"

Measured on the live catalogue, 2026-12-25 (70 of 75 repository lists, adult off): 2,960 entries, 1,167 of them the same extension listed by a second repository, 1,381 to install.

1. **The first listed copy was installed, not a working one.** For 82 of them that copy's file is missing or refused at its publisher (64 answered 404). For 31 of the 82 another repository has a copy that downloads.
2. **A failure was kept only in the open window.** The row went on counting as "Not installed", as did those marked not working by their maker, video platforms, and those the viewer had uninstalled or excluded. Installing again could not change any of them.
3. **The first listed copy was often an older one.** Straight after "install everything", 161 extensions had an update in another repository, which is the "update required" seen seconds later.
4. **A skipped job was counted as installed**, and one failed update was skipped for every later version too, without a word.

A real full install with the old build (Linux, 1,375 installed) left 43: 24 marked not working by their makers, 12 video platforms, 7 failed downloads, none with a reason. 174 updates showed straight after. The same profile with this change: Not installed 0, failures under Problems.

5. **"Install everything" skipped repositories that were dead when the catalogue was last checked**, while the screen lists them once they answer again. AllForU Repo did: 35 extensions stayed "Not installed" after every run.

The scroll: the Extensions screen was given the window's height inside a page that adds its own padding, so the page scrolled over nothing while the table scrolled inside it.

## Requirements

**Installing**

1. A run on many takes the newest copy that its makers do not mark as not working, from repositories that are neither excluded nor adult while that is off. The published hash is still checked.
2. If a copy cannot be downloaded, or is not the file its list describes, the next copy is tried. The job says which repository it came from, and the extension is filed under it, so its updates come from there.
3. **Install everything** also updates what is installed. One press adds the repositories, installs, updates and switches on. Extensions in other languages stay off unless ticked, because each one that is on makes a search slower.
4. A job that is skipped is counted as skipped.

**Problems** (beside All, Installed, Not installed, Updates)

5. Holds what could not be installed, what could not be updated, what its maker marks as not working, and what is installed but does not run here. Each has the reason in plain words, when it was tried, **Try again** and **Exclude**. Both work on a selection.
6. Kept across restarts. Gone when it installs, is excluded, or its maker publishes another file.
7. **Not installed** is exactly what installing all of it would install. **Updates** is what an update would update.
8. A run on many tries a temporary failure again (no connection, site refusing). A lasting one (file missing, wrong file, does not run) waits for a new file or for the viewer's **Try again**.

**Excluded**

9. An extension or a source excluded from Search, from a table or by uninstalling goes to Excluded, is left out of searches and bulk actions, and no longer counts in Search's warning or in Not installed. Restore brings it back.

**Scrolling**

10. The page scrolls; the table does not. Its header and tools stay in reach. A table scrolls sideways inside its frame only when its columns are wider than the window. Lists inside dialogs keep their own scroll.

**Search's fix window**

11. Lists what the chosen sources are missing: turned off, not installed, cannot be fixed here. Has a search, All, None and Invert, and says what the button will do.
12. The work runs in the background. The window can be minimised or closed and Search, playback and the other screens stay usable. A small window shows progress, then what failed and why.
13. **Exclude** drops the selected sources from searches and from the warning.

## States

| State | What shows |
|---|---|
| Nothing failed | No Problems filter unless it is the one open |
| Everything selected in Search is excluded | Search says so, with a way to choose sources |
| Fixing | A small window with the progress, over any screen; the warning says it is being fixed |
| Fixed | The warning says how many work again and offers the search again; results are not swapped by themselves |
| Closed the app while fixing | What was not done is offered again by the warning |
| Offline | One temporary reason; tried again by the next run |

## Not in this change

Repairing an extension at its maker, or adding a repository the app does not list. An extension marked as not working by its maker while it is installed and still answers stays in Installed, with its existing notice.

## Tested by

`extensionFailures.test.mts`, `extensionCopies.test.mts`, `everythingPlan.test.mts`, `extensionUpdater.test.mts`, `extensionJobs.test.mts`, `drilldownModel.test.mts`, `problemsModel.test.mts`, `fixSourcesModel.test.mts`, `sourceFixes.test.mts`, `installEverything.test.mts`, `searchSession.test.mts`, and the app itself on the live catalogue.
