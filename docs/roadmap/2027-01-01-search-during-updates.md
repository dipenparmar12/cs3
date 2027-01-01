# Search and source finding at full speed while extensions update

2027-01-01. Asked by dpn: "when we update the extensions are updating in bg. search did not working and search take time [...] every day we auto update this [...] we need to have something parallaled so nothing is blocked and work all", and the same for finding sources in the player.

## Objective

Extensions update every day without the viewer noticing. A search, the sources panel, a title page and a Play press give the same answers, as fast, whether an update is running or not.

## What held them up

Measured on Linux in the real app: 1,462 installed extensions, 184 of them with an update, 40 searched test sources that answer after 0.2 to 1.4 s each.

1. **An update took the extension away first.** It was unloaded, its file replaced, and only then was the new version translated and loaded: 1 to 5 s. A search in between found the source missing, a search already inside it failed, and one that asked for it waited for the update.
2. **An answer was thrown away at the moment of the swap.** A search remembered which version it had asked, and dropped the answer when that was no longer the installed one. The source stayed "pending" for good.
3. **Only as many sources as the computer has processors could be asked for links at once** (4 here, 2 on a small computer), although they only wait for a site. This held up source finding with no update running too. An extension being loaded took one of those places.
4. **One extension that asks its site while it loads held up every other load**, up to 5 s here, and the searches that needed one.

Before 31 December there was a fifth, and the largest: a search shared those few places as well, and took 9 s instead of 3 s. `WorkPriorityCoordinator` (a8657ad3) ended that.

## Requirements

1. The installed version stays usable until the new one has loaded. It is then replaced in one step.
2. A call that is under way finishes on the version it began with, and its answer counts.
3. A new version that does not load, an update that fails, and an app closed half way all leave the old version installed and working. The failure is listed under Problems as before.
4. Nothing a person waits for queues behind an update: not for a worker, not for a lock, not for somebody else's load.
5. The same for the daily update, Update all, Install everything, one update, and Restore previous version.
6. No new screen. The existing progress and Problems tab say it all.

## How it works now

- **Files.** The new archive goes beside the old one (`Name.<hash>.<sha12>.cs3`), never over it. It is on the list of files to delete until it is in use; then the old one is. `PluginManager.swapIn`.
- **Order.** Place, translate and check, load, take over, and only then write the install record.
- **Runtime.** `PluginHost.load` of an id that is loaded already loads the new version next to it, moves the provider names over under a short lock, and closes the old version when the last call in it has ended (or after 2 minutes).
- **Loads still take turns**, because providers register in one global list. A provider is now told apart by its own class loader and stamp, so a load somebody waits for passes a slow one after 250 ms.
- **Workers** (`RpcLanes`): source lookups have no fixed number (the app asks at most 8 per title), loading has its own, and translating has half the processors at the lowest priority.
- Searching while an extension that is not loaded yet is being updated loads the old version for that search; the update then loads the new one again.

An extension that is off, or that is known not to work, is replaced the old way: nobody can be using it.

## Measured

Same computer, same data, before (4d6f8f66) and after. Times in seconds.

| | Before | After |
|---|---|---|
| Full search, no update | 2.7 to 3.1 | 2.9 to 3.1 |
| Full search while the searched sources are updated | 2.8 to 5.8 | 2.7 to 3.1, the first 3.8 |
| Searches that lost an answer or a source during that | 12 of 15 | 0 of 16 |
| First result of a search during an update | 0.2 to 0.4 | 0.2 to 0.4, the first 0.7 |
| All links of a title, 4 processors, no update | 12.2 (78 links) | 8.9 to 9.5 (78) |
| All links of a title, 4 processors, during an update | 12.2 (72 to 76) | 8.8 to 9.4 (78) |
| All links of a title, 2 processors, during an update | 18.7 to 19.2 (72 to 76) | 8.7 to 9.3 (78) |
| First playable link, 2 processors, during an update | 4.8 to 5.2 | 4.4 to 4.5 |
| Update of everything, one search meanwhile | 152 done after 245 s | 191 done after 235 s, none failed |

The daily update that starts by itself after launch gives the same figures as Update all. The app answered an empty question within 90 ms throughout.

Run it:

```bash
node tools/e2e/search-during-update.mjs prepare --profile <a user data folder with extensions>
node tools/e2e/search-during-update.mjs run --scenario idle|update|own|startup --searches 5
```

`own` updates the very sources that are being searched. `--cores 0,1` is the small computer, `--finish` waits for the last update.

## Tests

- `PluginUnloadTest`: the old version answers while the new one loads; a new one that fails leaves it; a call under way finishes in the old one; an awaited load passes a slow one.
- `RpcLanesTest`: ten slow sources do not hold up an eleventh; an update being translated or loaded holds up no search and no row.
- `updateInUse.test.mts`: the same through the extension manager, with failures, a search that loads the old version meanwhile, and an app closed half way.
- `providerSearchQueue.test.mts`, `searchSession.test.mts`: an answer from a source updated meanwhile counts.

Each fails on the code before.

## Not proven, and open

- **Windows.** There a file that is open cannot be replaced or deleted. The new file never goes over the old one, and the old one is deleted once it is free, which is built on what `archivePlacement.ts` has done since September, but only Linux was run. To confirm: search during an update, then look for leftover `.cs3` files after a restart.
- **Real sites.** The cloud computer cannot reach most of them. The searched sources were test ones; the updated ones were 140 real extensions and 44 test ones.
- **A video that is playing** comes from its site, not from the extension, so an update does not touch it. Play was pressed 14 times during updates and started each time; an hour of playback was not watched.
- **A title opened from a source that has nothing** asks that source first and the others only when it has answered (issue #80). In these runs that is 3 of the 4.4 s to the first link, with and without an update. Left as it is: it is a choice, not a fault.
