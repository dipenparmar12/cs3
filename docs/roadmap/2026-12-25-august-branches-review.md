# What the August branches still had to give

**Asked by dpn, 2026-12-25.** Reviewed against `claude/2026-12-updates-v2` at `b6f8d4b9`. Built on `claude/2026-12-august-work`, merged into `claude/2026-12-updates-v2` the same day at dpn's word. The four August branches stay as they are.

## 1. Objective

Find out what `claude/refine`, `claude/fixes-features-2`, `dev/feature-2` and `claude/android-media-desktop-dybtml` built, what today's app has of it, and bring in what is missing and useful without changing what works today.

Rules: today's behaviour wins. Nothing is merged or cherry-picked; an idea is written again on today's code, one commit each, with a test. Code that hides automation from sites, or gets round their checks, stays out.

## 2. How it was checked

80 commits (62 + 12 + 6; the 14 of `fixes-features-2` are the first 14 of `refine`), 79 without the one merge commit.

1. For each commit, every added line of code was looked up in today's tree, and what was not found was read.
2. For each fix, the lines it removed were looked up too. A removed line that is still there is a fix that never arrived. This found the two that earlier passes missed (§4, 1 and 2).
3. For each feature, the behaviour was found in today's code, not only its name.

## 3. Per branch

### `claude/refine` (62) and `claude/fixes-features-2` (its first 14)

| August | Today |
|---|---|
| The exact source that played, saved and reopened (`b2cd015` … `1733d20`) | In: `libraryStore.ts`, `cs3/playedSource.ts`; still recorded after 10 s of playback |
| Where a source came from, copying and exporting lists, Download when a link will not play, one error panel (`1be9bec`) | In, larger: `utils/sourceExport.ts` (also files and Markdown), `PlaybackErrorPanel.tsx` |
| Container chosen from the codecs, output predicted (`a284970`) | Replaced: `decisionEngine.ts` decides per codec, VP8 is never copied into MP4 (Dec 25). A WebM target would only spare a re-encode for VP8 inside MKV: left out |
| Structured, redacted, crash-safe log (`ff8a55c`, `5fb8bc9`) | In: `logging/logger.ts`, `logging/redact.ts` |
| Loggers that follow the installed one (`d324b22`, `68f3666`) | In, except three modules. **Brought in** (§4, 1) |
| mpv inside the window (`1bfec7f`, `40e3d72`) | Replaced: a Win32 child window with the app's controls over the picture (`mpvWindowsSurface.ts`, `mpvOverlayWindow.ts`); August had to reserve bands above and below |
| A setting for mpv in its own window (`40e3d72`, `27e6fc0`) | Was only a button, for one film. **Brought in** (§4, 4) |
| Volume, mute and speed kept level between mpv and the app, seeking in mpv | In: `VideoPlayer.tsx` (`handleMpvSnapshot`), `seekController` |
| Overlapping mpv opens (`8a79143`, `722e031`, `d8df94d`) | In: `MpvEngine.serialize`. "Ready means a live channel" was missing. **Brought in** (§4, 3) |
| Continue watching: remove, clear, switch off; home catalogue with health checks (`f1be3c2`, `3ef8363`) | In: `ContinueWatchingGrid.tsx`, `cs3/continueWatching.ts`, `homeProviders.ts`, `homeProviderRegistry.ts`, `HomeSettings.tsx` |
| One owner for subscriptions, switches, JSON files and formatters (`7473605`, `1aaa464`, `cb18682`, `f3bbe35`) | In: `util/disabledSet.ts`, `util/jsonFileStore.ts`, `utils/format.ts` |
| One wrapper for IPC answers and `main.ts` in 24 files (`e7a7255`, `578da10`, 22 extractions, `60da305`, `b72ec55`, `40d2b0c`) | Left out: §5. Its channel check lives on, stricter, as `ipcSurface.test.mts` |
| A silent torrent is not a dead link (`c1ac15f`, `9f8755a`) | In since Dec 25: `media/responseEvidence.ts` |
| The extension runtime's errors in the log (`2c241ad` … `b46d4f4`) | In, larger: `cs3/sidecarStderr.ts` |
| Copied HEVC tagged `hvc1` (`97b9eb1`, `4c22ec3`, `0d0d6ef`) | Left out: §6 |
| A re-encode not described as a copy (`4c22ec3`) | **Brought in** (§4, 2) |
| YouTube links through NewPipe (`33566fb`, `0fda6e2`, `d2ef440`) | In: `NewPipeBootstrap.kt`; the jar was rebuilt from both sources |

### `dev/feature-2` (12)

| August | Today |
|---|---|
| Played sources, Continue watching (`1be1608`, `739429d`) | In, as above |
| CXXX repository, shortcodes, community links (`fa0020b`, `278330c`) | In, but the link and the shortcode were shown nowhere. **Brought in** (§4, 5) |
| Android `:app` stand-ins for extensions (`c0bc442`, `e50b2bd`, `31011cc`) | In, larger: `AcraApplication.kt` and the rest store values now |
| mpv's own controls; no second control bar (`b48ada0`, `3a9310d`) | In when mpv has its own window. mpv's default keys stay off: its `q` skipped to the next episode |
| `Referer` for direct links (`1aa4d5d`) and its removal for Google (`81ccfde`) | Replaced: a provider's own `Referer` is kept (`cs3/providerLinks.ts`), the app adds none since Aug 24, which was the cause |
| "A web page, not a video" (`1aa4d5d`) | In, larger: `media/nonMediaResponse.ts` |
| The end of a film against a cut link (`8d12d5c`) | In since Dec 25: `player/endOfFilm.ts` |

### `claude/android-media-desktop-dybtml` (6)

| August | Today |
|---|---|
| Ask the provider a title came from first; widen on request (`58226eb`) | In, larger: `cs3/sourceScope.ts`, `SourceExpansionMenu.tsx` |
| Extensions screen from the restored parts (`b9fbcfc`) | Replaced by one Extensions tab (`InstalledTables.tsx`); the switch that names what turned a source off, and the half-ticked box, are still there |
| Torrent downloads out of order, what limits a swarm (`292acca`) | In: `torrent/swarmHealth.ts`; `torrent/piecePlan.ts` replaced the switch between modes |
| `ext.to` and a verification window (`ee3e010`, `41d658b`) | Left out: §6 |

## 4. Brought in

| # | What was wrong today | Now | Proof |
|---|---|---|---|
| 1 | The home catalogue, discovery and the built-in providers logged to a logger nobody reads: a catalogue that fell back, a stored server that failed, a Live list that did not load left no trace | They use `scopedLogger`, and a rule in `codeRules.test.mts` refuses the old form | The rule fails on the old code |
| 2 | After the player refused a first plan, the log and the player's note said "FULL_TRANSCODE: … not re-encoded" | "Fully re-encoded in place of REMUX_CONTAINER, which was: …" | New test in `playbackEngine.test.mts`, fails on the old code |
| 3 | An mpv that had closed its control channel but not yet exited was asked to play the next film, answered "not running", and the film went to a re-encode. Waiting commands took 8 s to give up | It is replaced by a new mpv; waiting commands end at once | Two new tests in `mpvLaunch.test.mts`; the first fails on the old code with "not running" |
| 4 | mpv's own window had to be asked for on every film | Settings → Playback → **Where it plays** (Windows). Inside CloudStream is the default | `nativeWindow.test.mts`; the row was used in the real app |
| 5 | A repository's community link and shortcode were stored and never shown | Rows in the repository's details | Seen in the real app |

### Acceptance criteria

- [x] With nothing changed in Settings, playback behaves as on `b6f8d4b9`.
- [x] Each fix has a test that fails without it.
- [x] Type check and every suite pass on Linux: 356 quick, the pipeline (33) and mpv suites.
- [x] The format samples play in the real app on Linux: 97 of 98. The 98th, H.266, is a sample this week's FFmpeg writes without a picture (the same on `b6f8d4b9`); an H.266 file made by hand plays.
- [x] Type check and quick suites on Windows and Linux (GitHub, `544a3698`).
- [ ] On dpn's PC: **Its own window** opens mpv beside the app, the next episode too, and the player's button brings it back in.

Sound-only samples used a stand-in sound output: the cloud machine has none.

## 5. Splitting `main.ts`: a recommendation

**Not as one big change. One area at a time, when that area is being worked on anyway.** August's version cannot be used: it was written for 188 channels and today has 437.

Measured on `b6f8d4b9`: `main.ts` is 9,521 lines. Its 439 handlers are about 3,850 of them, in 53 areas; 38 areas share no changing variable with the rest and could move as they are.

- **What it gives:** a file that is easier to read. It fixes nothing a viewer sees. August's other reason was that a failed call could crash a screen that expects a list; 28 handlers answer a failure with less than a success, and every place that calls them checks first.
- **What it costs:** 104 of the 557 commits since Dec 1 touch `main.ts`, so a big move conflicts with every branch in progress. `ipcSurface.test.mts` reads `main.ts` alone and has to learn the new folder first, or a lost handler goes unnoticed.
- **How to start, if wanted:** the test first, then `ott`, `library`, `search` and `download`, one commit each. `mpv`, `floating`, `extension` and the window code last: they share changing variables. The check that only the app's own page may call (`security/ipcSender.ts`) wraps `ipcMain.handle` in `main.ts` and must keep covering moved handlers.

## 6. Left out, and why

- **`ext.to` and the verification window** (`ee3e010`, `41d658b`). `ee3e010` showed a site's check to the viewer and reused the session. `41d658b` added a browser switch that hides automation from sites, and headers that claim to be Google Chrome. dpn dropped `ext.to` on Nov 2 (`ROADMAP.md` §14.0): the check on its mirror could not be passed inside Electron even by a person.
- **`hvc1` on copied HEVC.** August assumed browsers accept only `hvc1`. That is Safari; Chromium, which Electron is, [takes both](https://github.com/StaZhu/enable-chromium-hevc-hardware-decoding). Films it still refuses go to mpv.
- **mpv's default keys, a WebM target for VP8, a `Referer` rule for Google:** §3.
