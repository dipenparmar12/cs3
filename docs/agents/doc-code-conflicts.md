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
| 11 | `AGENTS.md`: "ipcMain.handle calls: 404" | 404 exact `ipcMain.handle(` calls; 406 lines mention the string (includes comments) | `electron/main.ts` | Confirmed 404 |

## Confirmed as matching the code (no change needed)

- `RUNTIME_GENERATION = 21` (`electron/cs3/runtimeProvisioner.ts:245`).
- `CACHE_GENERATION = 4` (`DexTranslator.java:88`).
- `AUDIO_ECHO_MS = 700` (`src/components/VideoPlayer.tsx:369`).
- Indexer deadline: floor 4 s, ceiling 20 s, p90 × 2.5 (`electron/torrent/indexerBudget.ts:74–118`).
- Provider slots per provider: 4 (`electron/cs3/providerSlots.ts:14`).
- Search session retention: 8 (`electron/searchSession.ts:143`).
- Preload invoke channels: 404 (`electron/preload.ts`).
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
