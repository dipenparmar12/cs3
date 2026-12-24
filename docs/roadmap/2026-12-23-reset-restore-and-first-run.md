# Reset, backup, restore and the first run

**Status:** built 2026-12-23, not yet run in the real app, on `claude/2026-12-reset-restore`, on top of `claude/2026-12-live-tv` (the TV and radio question needs that branch's setting). What is built and how it was checked is in §9.

Asked by the owner on 2026-12-23: an option that puts the app back to how it is right after its first install, offering a backup first, also usable in development to go through onboarding again; onboarding asks about TV and radio, and about the beta version; backup and restore work but are a complex layout on a card and should be a redesigned dialog; a restore asks whether to replace or to merge, and a merge is smart: *A, B, C here and A, B, C, D, E in the backup end as A, B, C, D, E; identical records are fine as they are, different ones are merged sensibly*.

## 1. What was found

| Today | Effect |
|---|---|
| Restore already compares row by row, has *smart*, *merge* and *replace*, saves a copy first and can be undone (`cs3/backupService.ts`) | The engine stays. The five-step screen in a settings card is what is hard to use |
| *Smart* and *Merge* are two names for nearly the same thing | The viewer has to learn a difference that rarely matters |
| A setting is compared whole, also when its value is a list: favourite channels, playlists, add-ons, media servers, search set-ups, services shown, visited titles | A "merge" keeps one side's list and loses the other's |
| Two copies of one library title with different addresses are different for ever after a merge | The same backup merged twice changes something the second time |
| When this computer's copy of a title is newer, nothing the backup alone knows about it is kept | Addresses that still work are lost |
| Nothing remembers what the viewer removed on purpose | An old backup brings it back |
| Undo is offered on the result screen only; a restore cut off half way is not noticed | The copy is on disk and nobody is told |
| `app_update_releases`, `download_batch_list`, install progress and other passing state travel in "Other settings" | A restore can start another computer's queued downloads |
| Theme, technical details, folded sections and hidden home rows live in the window's own storage | They are not in a backup, though the text says "every setting" |
| Keys of media servers and indexers, the TMDB key, and playlist and add-on links that may hold a password are in the file as plain text, while the text says "sign-in tokens are left out" | The statement is not the whole truth |
| "Erase my data" clears what the viewer did, keeps settings and extensions | There is no way back to a first run |
| `app:relaunch` leaves without the orderly shutdown, and quitting a development run ends the dev server with it | A reset must not build on either |
| A backup holds the viewer profile it was taken in | A reset would lose the other profiles without a word |

Development and installed copies keep separate folders, by app name (`CloudStream 3 Desktop (Dev)` and `CloudStream 3 Desktop`). An installed and a portable copy share one.

**How others do it.** macOS' *Erase All Content and Settings* asks for a backup first, wants the account password, erases, restarts into the setup assistant ([Apple](https://support.apple.com/102664)). Taken from it: backup first, one screen that says what goes, a restart into the ordinary first run rather than a special state.

## 2. Where the app keeps things

"Reset" removes the row's data unless it says otherwise. "Backup" is whether a backup file carries it.

| What | Where (in the app's data folder) | Reset | Backup | Restore: replace | Restore: merge |
|---|---|---|---|---|---|
| Library, progress, history, saved pages, searches, ratings, visited titles, favourites | `cs3_datastore.json`, `saved-searches.json`, `page-snapshots.json`, `profiles/` | removed, every profile | yes, one profile per file | as the backup | §4 |
| Settings, regions, search set-ups, playlists, add-ons, media servers, indexers | `cs3_datastore.json` | removed | yes; keys and private links are the viewer's choice | as the backup | §4 |
| Theme, technical details, home rows, folded sections | the window's storage (`Local Storage/`) | removed | yes, new | as the backup | §4 |
| Repositories and extensions | `extensions/`, datastore, `cs3-provider-registry.json` | removed | which ones, not their files | missing ones installed, none removed | same |
| What extensions stored, sign-ins inside them | `cs3-runtime/plugin-data/`, `Partitions/` | removed | **no** | untouched | untouched |
| Download list | datastore | removed; running downloads stop | yes | missing records added, none removed | same |
| **Downloaded files**, saved subtitles | the download folder | **kept, never touched** | no | untouched | untouched |
| Media tools (mpv, FFmpeg, aria2c, yt-dlp) | `bin/` | removed, or kept when ticked | no | untouched | untouched |
| Extension runtime | `cs3-runtime/` | removed; put back at the next start | no | untouched | untouched |
| Provider statistics, thumbs, diagnostics | `cs3-provider-analytics.json`, `cs3-community.json`, `cs3-diagnostics.json`, `cs3-extension-issues.json` | removed | choices yes, measurements no | choices as the backup | §4 |
| Usage sharing | datastore | choice and anonymous id removed: like a new install | an "off", never an "on" | an off stays off | an off on either side stays off |
| Profiles, their locks | datastore | removed; another profile's lock asks for its PIN first | the profile's name only | untouched | untouched |
| Caches, temp, logs, window position, updates | `cache/`, `temp/`, `logs/`, `updates/`, datastore | removed | no | untouched | untouched |
| **Backups and safety copies** | `backups/` | **kept** | – | – | – |
| Browser engine files (cookies, code cache) | their own folders | removed | no | untouched | untouched |
| A file the app does not know | anywhere | kept, and named in the log | no | untouched | untouched |

`electron/storage/dataInventory.ts` holds this table for the reset. A test reads the sources for every file the app names in its data folder and fails when one is missing from it, so a later store cannot be forgotten.

## 3. Reset

**Settings → Storage → Back up, restore and reset → Reset the app.**

1. One dialog says what goes (with counts), what stays (downloaded files and where they are, backups, the app itself) and which copy of the app it is about. In development it says that the installed app keeps its own data.
2. **Save a backup first** is on. Each profile gets its own file in `backups/`. A locked profile other than the one in use asks for its PIN, as deleting it does; without it there is no reset.
3. **Keep the downloaded tools** (with their size) is off, because a first install has none.
4. The button names what happens: *Back up and reset*. Without a backup it is *Reset without a backup*, and needs a tick that this cannot be undone.
5. The backup is written, read back and counted against what is here. Any failure ends here with nothing removed.
6. The app shuts down in the usual order and starts again.
7. At that start, before anything opens the data, everything on the list is **moved** into one folder beside it. Moving is a rename: quick, and it can be taken back. If one file cannot be moved after a few tries, everything goes back and the app opens as it was, saying so.
8. The app opens on its first run. Once the window is up, the moved folder is deleted. If that is cut off, the next start finishes it.
9. The first run offers the backup just made (§6).

| Cut off | Next start |
|---|---|
| Before the restart | nothing has changed |
| While moving | goes on moving; if it cannot, puts everything back |
| After moving, before deleting | opens fresh, deletes the rest |
| Second copy of the app started meanwhile | it leaves; only the copy holding the app's lock moves anything |

A request written by another copy of the app (development, installed) is ignored and removed.

In development the dev server stays up: the app leaves with an agreed exit code and `vite.config.ts` starts it again.

## 4. Merging

Two choices, not three: **Merge** (default) and **Replace**. Files, plans and tests that name `smart` or `merge` keep working.

- **Merge** keeps everything here, adds what only the backup has, and brings each differing record together by the rules below.
- **Replace** makes each chosen category match the backup.

| Record | Same record when | Both have it and it differs | Only in the backup | Only here |
|---|---|---|---|---|
| Library title, list, rating | same title and year | the later change wins; addresses of both are kept | added | kept |
| Watch progress | same title, season, episode | the later one wins; taken off Continue Watching in either stays off | added | kept |
| Watch history | same event | the one watched further on | added, in order of time | kept |
| Source that played, remembered source | same title, season, episode | the later one wins | added | kept |
| Saved page | same address | the later save wins; a note, a poster and saved sources of the other are kept | added | kept |
| Search | same words | the later one wins | added; the newest 50 stay | kept |
| Saved search | same words, same sources | the later one wins | added; the newest 50 stay | kept |
| Visited titles | same title | first visit of either, last visit of either, higher count | added | kept |
| Favourite channels | same address | this computer's | added after the ones here | kept |
| Playlists, add-ons, media servers | same address | this computer's | added | kept |
| Search set-ups | same name | this computer's | added | kept |
| Services shown | same service | this computer's choice | added | kept |
| Pinned services | same service | – | added after the ones here | kept |
| Sources switched off | same name | – | added, unless the source is here and on: that is this computer's choice | kept |
| Your thumbs on sources | same title and source | the later one | added | kept |
| Repository, extension | same address / name | higher version installs | installed in the background | kept |
| Download record | same record | this computer's | added, and checked against the disk | kept |
| Indexer | same indexer | this computer's, with its key; one never connected here takes the backup's connection | added | kept |
| A single setting | same setting | **asked once for all**: keep mine (default) or use the backup's; each can be changed | added | kept |
| Usage sharing | same kind | an off wins | – | kept |

**Something removed on purpose.** The app keeps a short list of what the viewer removed one by one (titles, history rows, saved pages, searches), as a scrambled mark and a time, never a name. A backup made *before* the removal does not bring it back; the preview says how many stay out, with one tick to bring them back. Emptying a whole list or erasing data leaves no marks: after that, a restore is meant to bring things back.

**Twice is once.** Merging the same file again finds nothing to change (tested for every part).

**Order.** Read, upgrade and compare everything; save a copy of the chosen categories; write each category in one step; note that it is finished. A failed copy ends the restore with nothing changed. A restore cut off half way is found at the next visit and offered as *Finish it* or *Undo it*. The last restore can be undone from the same dialog until the next one.

## 5. The dialogs

Opened from three rows in one settings group. They use the app's `Dialog`, `Button`, `Checkbox` and `ChoiceCards`; the current card and its styles go.

**Back up.** What goes in, as three groups with counts and a tick each (*Your content*, *Sources and extensions*, *Settings and look*), and single categories behind one press. A line for keys and private links, only when there are any, saying that the file is not locked. What is not in it. *Save backup…* → where → written and read back → *Saved*, with *Show in folder*.

**Restore.** Two screens.

1. *Which backup*: the ones on this computer, newest first (made by the viewer, before a reset, before erasing), and *Choose a file…*.
2. *What happens*: the file's date and origin; **Merge** or **Replace** as two cards; what changes, in numbers and with a few names (*New: D, E*); the one question about settings; what the viewer removed; categories behind one press. The button says the result: *Merge 14 items*, *Replace and remove 5*, or *Nothing to restore*. Then the result, with *Undo* and *Restart now* where needed.

| State | What is shown |
|---|---|
| Damaged, not a backup, empty | one sentence, and the list again |
| From a newer version | what can be restored, and what is left out with the reason |
| From another system | everything but file paths of that system |
| Backup from an older version | read and converted |
| Disk full, folder not writable | the reason; nothing changed |
| Nothing differs | "Everything in this backup is already here" |
| Working | the dialog cannot be closed; what is being done in words |
| Some of it failed | what worked, what did not and why |

**Accessibility.** Focus starts on the safe control and returns to the row; every control has a name; the cards are a radio group with arrow keys; numbers and results are announced (`role="status"`), errors as `alert`; colour is never the only sign; motion is the dialog's own and off with reduced motion.

## 6. The first run

The region question stays first, and gets a second page instead of a longer first one.

1. **Where is your content from?** as today, with the list of extensions. At the foot: *Restore a backup*. After a reset, or whenever a backup is on this computer, one line above says so with its date and *Restore*.
2. **Set up your app**
   - *Live TV and radio*: a switch, on. An earlier *No thanks* or *off* stays off.
   - *Updates*: **Stable** (default) or **Beta**, with one line each. This is the existing update channel (`app_update_channel`), so the choice does what it says: the next check offers beta builds. A development build does not check for updates; the page says so and keeps the choice.
   - *Recommended tools* and *Optional content*, moved from the first page.

*Not now* is on the first page only: it keeps the suggested regions and leaves the other choices as they are. On the second it would throw away the regions just chosen, so there it is *Back* and *Finish*.

A restore from here brings everything back: where nothing says which copy is newer, the backup speaks first. If the backup holds the regions, the first run is over.

## 7. Not in this work

- A password on backup files. Today's files are readable by anyone who has them, and stay so; the dialog says it, and keys can be left out. Locking the file is a separate decision.
- One file with every profile. A reset writes one file per profile.
- Backups on a schedule or in a cloud folder.
- New usage events. Existing ones are not touched; the reset and both dialogs open inside Settings, so no new screen name reaches the relay.

## 8. Acceptance

1. The owner's example: A, B, C here, A, B, C, D, E in the backup → Merge → A, B, C, D, E; again → no change; Undo → A, B, C.
2. Each row of §4 has a test; each safety rule of §3 and §4 has one that fails with the rule taken out.
3. A reset leaves the data folder with `backups/` (and tools, when kept) and files the app does not know; downloads outside and inside it are byte for byte the same.
4. Killed at any step, the app opens either as it was or fresh, never in between.
5. Restoring the backup offered after a reset brings back library, progress, history, saved pages, settings, theme and the list of extensions.
6. Both dialogs and the first run work with the keyboard alone, at 1024×700 and at 200 % zoom.

## 9. Built and checked

| Part | Where | How it was checked |
|---|---|---|
| Merge, undo, finishing a cut-off restore | `cs3/backup/`, `backupService.ts`, `backupSections.ts` | Tests for every rule; each rule broken on purpose once to see its test fail |
| Reset | `storage/appReset.ts`, `storage/dataInventory.ts`, `restart.ts` | Tests on real folders, cut off after every step; a test that reads the sources for files nobody listed |
| Back up, Restore and Reset dialogs | `src/components/backup/` | Drawn in Chromium with the real backup service on invented data: normal, first run, nothing to do, removed titles, no backups, cut off, damaged file, full disk; keyboard, light and dark, 1024×700 and 620 wide |
| First run, second page | `regions/RegionOnboarding.tsx`, `SetupChoices.tsx` | The same way: answers kept between pages, saved once on *Finish*; earlier answers stand; restoring ends it |

**Not checked:** the app itself (Electron, its packages, Windows). Worth a look there first: *Reset the app* under `bun run dev`, which has to come back by itself; the portable build's restart; a restore of a real, large library.

**Found in the packaged app (19:30).** Restore, then *Restart now*: the queue of extensions lived in memory and went with the restart, 1 of 65 stayed. It is stored now, and the next launch goes on with it; what failed or was stopped does not come back.

**Known limits.** A backup made before this work has no record of what was removed, so a merge brings those titles back once. Undo keeps repositories that a restore added. A reset with several profiles leaves one file for each; they are restored one at a time, each into the profile in use.
