# Documentation vs source code: conflict register

Last audited: **2026-12-17**. Each row says what a document **proposed or stated**, what the **source code currently does**, where the code is, and what was done. The code is the source of truth. A row marked *doc kept* means the document describes a design that is not built yet, or a historical decision, and the document says so.

Scope of this audit: identifiers, file paths, numeric constants, and key bindings quoted in `AGENTS.md` and `docs/agents/*.md`. Not every sentence of the long narrative sections was re-verified. Unverified areas are listed at the end.

| # | Document (proposed) | Source code (implemented) | Where in code | Status |
|---|---|---|---|---|
| 1 | `media.md`: `C` is a subtitle shortcut; `>`/`<` are the only speed keys | `C` toggles the mini player. `V` cycles subtitles, `S` opens the subtitles panel. Speed is also `.`/`]` (faster) and `,`/`[` (slower) | `src/components/VideoPlayer.tsx` (key switch, ~4970–5125) | Fixed in `media.md` |
| 2 | `media.md`: `NativeEngineStage` reports paused via `onPausedChange` | No such callback exists. The stage takes a `paused` prop | `src/components/player/NativeEngineStage.tsx` | Fixed in `media.md` |
| 3 | `AGENTS.md`: inspection cache `MEASUREMENT` is 4 | `MEASUREMENT = 5` | `electron/media/inspectionStore.ts:55` | Fixed in `AGENTS.md`. The dated field note `field-notes/media.md` keeps "4", because it records the change at the time |
| 4 | `AGENTS.md`: extension job queue runs 3 at once | Default 5, configurable 1–20 (setting-backed) | `electron/cs3/extensionJobs.ts:104–106` | Fixed in `AGENTS.md` |
| 5 | `AGENTS.md`: search fan-out capped at 8 in flight | Default 8, configurable 1–32 (`cs3_provider_search_concurrency`) | `electron/pluginManager.ts:675–678` | Fixed in `AGENTS.md` (default kept, setting added) |
| 6 | `AGENTS.md`: sidecar has 60 `@Test` methods | 61 | `sidecar/src` (grep `@Test`) | Fixed |
| 7 | `AGENTS.md`: `bun run test` ~580 cases across 42 suites; `--fast` 120 suites | 249 suites discovered; 247 run under `--fast`, 2 are slow. Case count not re-measured | `desktop/scripts/test-runner.mjs --list` | Fixed suite counts. Case count left unverified |
| 8 | `README.md` (earlier draft): Cloudflare WebView bridge "in development" | Built: off-screen `BrowserWindow` solver with cookie harvest | `electron/cs3/webViewHost.ts`, `clearance.ts` | Fixed in `README.md` |
| 9 | `README.md` (earlier draft): setup via `tools/fetch_toolchain.mjs` | Setup is `bun run setup` (`tools/package/doctor.mjs --fix`) | `desktop/package.json` `scripts.setup` | Fixed in `README.md` |
| 10 | `docs/agents/media.md` and `AGENTS.md`: segment-read deadline 8 s "in `fetchBytes`" | The 8 s value is correct; the probe deadline lives in the media path around `main.ts` | `electron/main.ts` (probe `8_000`) | Value confirmed; location left as written |
| 12 | `AGENTS.md` §4.3 table row for `src/components/ui/` lists `FacetMenu` among the ui components | `FacetMenu` is in `src/components/FacetMenu.tsx`, not in `ui/`. `design-system.md` gives the correct path | `src/components/FacetMenu.tsx` | Doc kept: `design-system.md` is correct. `AGENTS.md` row left as a grouping; flagged here |
| 13 | `field-notes/extensions.md` (2026): `pluginManager` ignores `jarUrl`, `jarHash`, `jarFileSize` | Current code reads them: `pluginManager.ts` ≈148–153, 1707, 1753; `extensionUpdater.ts` ≈45–47, 240 | `electron/pluginManager.ts`, `electron/cs3/extensionUpdater.ts` | Superseded. Annotated in place; the dated note is kept |
| 14 | `field-notes/media.md` (2026): transport via `onPausedChange` | The name is not in the code; the stage takes a `paused` prop | `src/components/player/NativeEngineStage.tsx` | Superseded. Annotated in place |
| 15 | `field-notes/extensions.md`: `ensureJarCompatibility`, `writeCacheEntry` | Upstream Gradle-plugin functions (recloudstream/gradle), not in this repository | n/a | Correct as cited; no change |
| 16 | `sidecar/README.md`: "Raw network egress and process creation: Not enforced" | True for the sidecar process alone. On Windows the AppContainer launcher (`sidecar/sandbox/Cs3Sandbox.cs`, `electron/cs3/extensionSandbox.ts`) closes both; `SANDBOX_GAPS` is a fixed list that does not reflect the launcher | `sidecar/src/.../PluginClassLoader.java` | Fixed: the README now states the platform split |
| 11 | `AGENTS.md`: "ipcMain.handle calls: 404" | 404 exact `ipcMain.handle(` calls; 406 lines mention the string (includes comments) | `electron/main.ts` | Confirmed 404 |

## Confirmed as matching the code (no change needed)

- `RUNTIME_GENERATION = 21` (`electron/cs3/runtimeProvisioner.ts:245`).
- `CACHE_GENERATION = 4` (`DexTranslator.java:88`).
- `AUDIO_ECHO_MS = 700` (`src/components/VideoPlayer.tsx:369`).
- Indexer deadline: floor 4 s, ceiling 20 s, p90 × 2.5 (`electron/torrent/indexerBudget.ts:74–118`).
- Provider slots per provider: 4 (`electron/cs3/providerSlots.ts:14`).
- Search session retention: 8 (`electron/searchSession.ts:143`).
- Preload invoke channels: 404 (`electron/preload.ts`).
- DHT default port 6882 (`electron/torrent/dhtNodeCache.ts`); aria2 preferred port 6800 (`electron/aria2Engine.ts`).
- Library cap of 30 stored sources per title: `MAX_STORED_SOURCES` (`electron/cs3/libraryStore.ts:181`).
- Profile lock: PIN/password length 1–128 (`src/types/profiles.ts:73–74`); 60 free attempts, first backoff 30 s, maximum 5 min (`electron/profiles/userProfiles.ts`).
- Provider ranking default weight 0.4 for a maintainer `status` (`electron/cs3/providerRanking.ts:295`).
- Sidecar RPC worker lanes `max(2, cores)` (`sidecar/.../Main.java:37`).
- Progress push 250 ms (`electron/downloadService.ts:73`); datastore save debounce 250 ms (`electron/datastore.ts:59`).
- Resume detail wait 4 s (`src/App.tsx:144`).
- MediaProxy and torrent-server secrets are 16 random bytes (`electron/mediaProxy.ts:525`).
- Played source recorded after ten seconds of playback: the code comment in `src/components/VideoPlayer.tsx` (~line 1009) says ten seconds. No named constant was found, so this is confirmed by comment only.
- Button variants `default | prominent | ambient | destructive`, sizes `default | compact` (`src/components/ui/Button.tsx:21–22`). `SecretInput` is in `src/components/ui/` (exported from `index.ts`).
- Domain files named in the docs exist: `HostBridge.kt`, `WebViewResolver.kt`, `Cs3Sandbox.cs`, `PlayerShortcutsPanel.tsx`, `NativeEngineStage.tsx`.

## Named in the docs but not in this repository (expected)

These are upstream Android names or historical files. They are correctly labelled as such:

- `HomeViewModel`, `M3u8Helper`, `tvType`, `unshortenLinkSafe`, `commonMain` (upstream Android/KMP).
- `RepositoryManager.kt`, `SyncRepo.kt` (upstream Android).
- `cs3ArchiveLoader.ts`, `jvmProviderBridge.ts` (`docs/done/33` names them. They no longer exist; the documented role is `cs3/sidecarSupervisor.ts` plus the sidecar).
- `mpvSurface.ts` (a branch refinement that `AGENTS.md` §14.1 says was not merged).

## Not verified in this audit

- Total test case count and per-suite case counts.
- The 19 built-in indexer adapter count (the registry has 20 `case` labels, as documented).
- Fast-suite run time (~66 s, measured 2026-10-08).
- Long narrative rules in `docs/agents/*.md` and the `field-notes/` post-mortems. These are dated records; their claims were not re-measured.
- Whether the text-input guard for shortcuts behaves as `media.md` describes. The `isTextInput` name is not in the code, so the rule is stated without its identifier.
