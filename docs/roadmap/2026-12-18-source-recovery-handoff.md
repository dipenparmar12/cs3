# Handoff: persistent source cache, link recovery, seamless playback (2026-12-18)

> **Update 2026-12-22.** Since built on top: what one source gave is reused on every page of the title, and a source with nothing leads to others being asked ([provider search plan](./2026-12-22-provider-search-plan.md)). Open work: [ROADMAP](./ROADMAP.md) §2.

Written so a cloud session can pick this up cold. Branch `claude/festive-volta-eoy27y` (PR #58). Status of open items lives in `ROADMAP.md`; this file is the plan and the reasoning.

## 1. The request (condensed)

The user's spec ("Persistent Source Caching, Intelligent Link Recovery, and Seamless Playback", sections 1–17):

- A title like *The Odyssey* is found across ~50 providers. After a restart only 1–2 sources remained. Find out why and fix it.
- Persist the **whole** source collection with identity, provider, headers, timestamps, status, play history and progress.
- Separate stable source identity from the temporary URL.
- On reopen: restore the last successful source and resume position. Refresh **only** the provider that last played; try an equivalent source (same quality/language) before any global search.
- Recovery ladder (9 steps), bounded concurrency, start playing on the first success.
- Cache merges per provider; an empty or failed response never overwrites history.
- Lifecycle: Discovered, Available, Previously Played, Unverified, Expired, Refreshing, Temporarily Unavailable, Failed, Removed.
- Automatic recovery with plain status messages in the player ("Restoring previously played source", "Refreshing 4K HD Hub sources").
- Rank sources by reliability. One central source-management service shared by every screen.
- No mass validation at startup; lazy, bounded, loop-free. Incognito = session-only, no persistent ranking influence.
- 18-scenario test matrix.
- Goal: minimise the time between Play and content playing.

## 2. Root causes found (all in `desktop/electron`)

1. `SourceCache.write` dropped any previous direct-link row past its deadline (20 min for links stating none). One provider's refresh therefore erased every other provider's findings.
2. `peek`/discover surfaced only fresh rows and refreshed at most 2 stale providers per open.
3. `refreshOrigin` cleared the provider's cache rows *before* asking, then wrote an empty `replace`: a failed refresh left that provider with nothing.
4. Direct-link identity is `ext-` + sha1(URL), so a re-signed link looked like a new source and lost play history.
5. Entry TTL was 7 days from creation, not last use.
6. `recordFailure` deleted rows on 404/410 or 3 failures.
7. `LibraryStore.MAX_STORED_SOURCES` was 30.

## 3. What is built (committed and pushed)

| Area | File | Change |
|---|---|---|
| Cache core | `electron/sourceCache.ts` (+ `.test.mts`, 23 tests) | Rows outlive links. `write` merges; a row leaves only on authoritative provider refresh that returned rows (`replace`), when superseded by a re-signed link of the same `releaseKeyOf` (provider + release + resolution; play history moves), after 30 days expired+unseen+never played, or on the viewer's `force` clear. Empty batch without `force` = no-op. `SourceLifecycle` type; `peek()` returns `lifecycle` per hash and `lastPlayed`. Direct link with `failures >= 3` reads as expired. `recordFailure` keeps direct rows, removes torrents. TTL 30 days from `lastUsedAt`; 400 rows/entry; 600 entries. |
| Reopen | `electron/contentService.ts` | Cache-hit branch: fresh rows sorted last-played first, then previously played. If no fresh rows but expired ones exist (not `standalone`): emit "Refreshing X", await `refreshStaleFirst`, re-peek. Up to 4 stale providers refresh in the background (`refreshExpired`). `replaceOriginInCache(..., force)`. `runDiscovery` keeps partial results on error/abort (`keepPartial`). |
| Stale refresh policy | `electron/cs3/staleRefresh.ts` (+ test, 5) | `orderStaleProviders` (last-played provider first), `refreshUntilFirst` (concurrency 3, 15 s timeout, resolves true on first success). |
| Failover | `electron/playbackSession.ts`, `playbackFailover.test.mts` (23) | `selectSource(..., {failover})` ("Play best" walks on when a source fails). `MAX_AUTO_RECOVERIES` 2→4. `refreshOrigin` no longer pre-clears; restores old rows if the refresh returns nothing. After a refresh the equivalent release (`pickReplacement`) is tried first. Each failed attempt is recorded in the cache. |
| IPC | `main.ts`, `preload.ts`, `DetailView.tsx`, `SourcePicker.tsx` | `playback:selectSource` takes optional `{failover}`. |
| Library | `cs3/libraryStore.ts` | 30→120 stored sources per title. |
| Player UI | `SourceResolveOverlay.tsx`, `useSettledPhase.ts`, `PlaybackErrorPanel.tsx` | "Refreshing X…" lines; error cards delayed 1.4 s so intermediate errors don't flicker; developer view groups attempts by reason. |
| Popover bug | `ui/PopoverPortal.tsx`, `VideoPlayer.tsx`, `player/popoverGuards.test.mts` | Portaled menus bubble through the React tree; the player's pointer/wheel/key guards now also accept `[data-popover]`. This fixed dead in-player dropdowns and the save-page menu. |

Checks run before the handoff: `tsc -b` clean; `bun run test --fast` 253/253; `vite build` OK; suites above individually. Mutation checks: restoring drop-on-expiry fails 3 cache tests; reverting the pointer-down guard fails `popoverGuards`.

**Not run:** the real Electron app, real-provider playback, an end-to-end restart with real sources. `contentService.ts` and `playbackSession.ts` wiring is verified by types and existing suites only; there is no ContentService-level test harness.

## 4. Remaining work, in the order I would do it

### 4.1 Show cached stale rows in the picker (highest value, the user-visible gap)

Today the cache-hit response returns **fresh rows only**; expired and failed rows live in the cache but the picker never sees them. Plan:
- Add `lifecycle?: SourceLifecycle` (or a smaller UI enum) to the source row type in `src/types` (find it from `SourceResponse` / the picker's row type).
- In `contentService.ts` cache-hit branch, append expired/failed rows after fresh ones, tagged from `peek().lifecycle`. They must be excluded from auto-play candidates: check `playbackSession.ts` candidate selection (`preferFirst`, `beginStream` walk, `widenAndContinue`) and filter on lifecycle there, not in the UI.
- `SourcePicker.tsx`/`SourcePanel.tsx`: a quiet badge ("Expired", "Refreshing", "Previously played") using the shared `Chip`. Selecting an expired row triggers a same-provider refresh (`refreshOrigin`) rather than a direct attempt.
- Tests: pure helper for "playable candidates" with a test; mutation-check that an expired row is never auto-started.

### 4.2 Player status messages

Spec section 9: "Restoring previously played source", "Checking cached streaming sources". The overlay currently only has "Refreshing X…". Add the two phases to the discovery progress lines in `contentService.ts` and render in `SourceResolveOverlay.tsx`. The final failure message must appear only after the ladder is exhausted (same-provider refresh, equivalent release, sibling, global widen).

### 4.3 Reliability ranking

Currently only last-played then previously-played are boosted. Add a pure `sourceReliability` score (success count, recent failures, freshness, startup time if recorded, provider rate from `cs3/providerRanking.ts`) in its own module with a table-shaped criteria list like `providerRanking.ts` (null excluded from the denominator, smoothed prior). Use for ordering inside "Play best" and the picker default sort. Never drop a source; ordering only.

### 4.4 Central source-management service

Spec section 12 wants one service consumed by Downloads, Bookmarks, Continue Watching. The library's `mergeDiscoveredSources` is still a separate store keyed the same way (`releaseKeyOf` is reusable). Do this last and keep it small: a thin facade over `SourceCache` + `LibraryStore` (peek, record outcome, forget), not a new store. Check `electron/moduleReachability.test.mts` (every module needs a production caller) and `ipcSurface.test.mts` if an IPC channel is added.

### 4.5 Test matrix gaps

Cache-level scenarios (restart, merge, empty refresh, re-sign, TTL) are covered. Session-level ones need a harness: restore last played, refresh only that provider, equivalent-quality fallback, Incognito stays in memory, no startup mass validation, no loops. `playbackFailover.test.mts` has a stub content service that can be extended; start there. Add an Incognito test on `SourceCache.setVolatileMode` (write, restart, confirm nothing persisted).

### 4.6 Housekeeping

- Refresh the PR #58 body (it predates the player, popover and source-cache work): `gh api repos/dipenparmar12/cs3/pulls/58 -X PATCH -F body=@<file>`.
- Update the ROADMAP entry and `AGENTS.md` if the picker/IPC surface changes.

## 5. Other open items (carry-over, not source recovery)

- EXT Torrents "Unknown indexer 'extto'": the indexer registry has no case for it.
- ~24 overlay-skinned raw `<button>`s in `VideoPlayer.tsx` deliberately left (player chrome).
- Browse shows two filter toolbars in Table/List view.
- Ad-hoc dropdowns not yet on `PopoverPortal`: in-player `HoverMenu`, search suggestions, Sidebar `ott-side-menu`, `DetailHero` menu, `SearchScopePicker`, `ProfileMenu`. If any is moved, give its list to `useDismissable` as an extra ref and keep the `[data-popover]` guards in mind.
- Real-data check of streaming titles and the Recommended-score chip.

## 6. Gotchas for whoever continues

- Run from `desktop/`: typecheck `node_modules/.bin/tsc -b` (plain `tsc` is a no-op), tests `bun run test --fast`, single file `node --experimental-strip-types <file>.test.mts`.
- Electron cannot launch in the cloud container. Do not claim the app was run. Playwright against `dist/` can check static layout only.
- `docs/CHANGELOG.md` takes an entry per code change, newest first under today's date. Another session pushes extension work to this branch, so changelog merge conflicts recur: keep both sides.
- Never push to `master`. No new PR unless asked. If a push is rejected: `git fetch origin claude/festive-volta-eoy27y && git merge --no-edit FETCH_HEAD`, never force or rebase.
- A regression test must be shown to fail with the bug restored.
- Cache rule to keep: **empty or failed answers erase nothing; only `force` clears.** Any new write path must go through `SourceCache.write` and respect it.
- Direct-link hashes change when a link is re-signed; always compare by `releaseKeyOf`, never by `infoHash`, when asking "is this the same source".
