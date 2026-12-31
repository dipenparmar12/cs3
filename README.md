# CloudStream 3 Desktop

A Windows-first desktop application that runs the [CloudStream 3](https://github.com/recloudstream/cloudstream) (Android, Kotlin) extension ecosystem on Electron, React 19 and TypeScript, with an out-of-process JVM sidecar that runs the extensions.

> ## ⚠️ Disclaimer — please read before using this software
>
> **CloudStream 3 Desktop is provided "AS IS", without warranty of any kind**, express or implied, including but not limited to warranties of merchantability, fitness for a particular purpose, accuracy, availability, and non-infringement.
>
> - **Execution and educational purpose only.** This project is a software tool: a user interface, a media player, and an engine that executes third-party code and connects to third-party services. It is intended for software engineering, research and educational use.
> - **No content is hosted, stored, or provided by this project.** This repository contains source code only. The project does not operate, host, index, or distribute any films, series, music, books, or other copyrighted material, and it claims no ownership of any content that the software may display or access.
> - **Integrations, not content.** The application can connect to third-party catalogues, community-maintained extension repositories, online providers, scrapers, torrent indexers, subtitle services and other sources that **the user chooses** to install or enable. Those sources are operated by independent third parties. This project does not control, vet, endorse, or take responsibility for them, or for the legality, accuracy, safety, or availability of anything they return.
> - **Not a tool for piracy.** This project does not endorse, encourage, or support copyright infringement, piracy, or any other illegal activity. The authors are opposed to piracy. Do not use this software to access, copy, or distribute content you do not have the legal right to access, copy, or distribute.
> - **You are responsible for your use.** You alone are responsible for the content you access, the sources you add, the software you install, and for complying with the copyright, licensing, broadcasting, and other laws that apply in your country or region. Check those laws before you use any source.
> - **No liability.** The developers, contributors, and maintainers are **not responsible or liable** for any damages, losses, legal claims, data loss, device or account problems, or any other consequences arising from the use of, or inability to use, this software or any third-party source it connects to. You use it entirely at your own risk.
> - **No affiliation.** CloudStream 3 Desktop is an independent, community project. It is not affiliated with, endorsed by, or sponsored by the CloudStream project, Android, Google, Microsoft, or any content provider named in the code, documentation, or settings.
>
> If you do not accept these terms, do not use, build, or distribute this software.

---

## Contents

- [What it is](#what-it-is)
- [Features](#features)
- [Architecture](#architecture)
- [How the main flows work](#how-the-main-flows-work)
- [Install and run (end users)](#install-and-run-end-users)
- [Build from source (developers)](#build-from-source-developers)
- [Tests and checks](#tests-and-checks)
- [Release and packaging](#release-and-packaging)
- [Repository layout](#repository-layout)
- [Documentation](#documentation)
- [Privacy and updates](#privacy-and-updates)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Code signing policy](#code-signing-policy)
- [Licence and credits](#licence-and-credits)

---

## What it is

CloudStream 3 is an Android app that ships with no content. Users install modular **extensions** (`.cs3` packages written by community developers) that know how to search and resolve links on third-party sites.

CloudStream 3 Desktop keeps that extension model working on desktop computers, without asking extension authors to change anything:

- `.cs3` files are ZIP archives of Android DEX bytecode. The app translates that bytecode to JVM bytecode and runs it in a separate JVM process (the **sidecar**), so a misbehaving extension cannot take the window down.
- The user interface, library, search, player, live TV, downloads, backup and settings are native to the desktop.

Design principle: **the Android implementation defines expected behaviour; the Electron implementation defines desktop delivery.**

Current version: **1.0.3** (`desktop/package.json`). Development is on the `claude/2026-12-updates` branch; the day-by-day record is in [`docs/CHANGELOG.md`](docs/CHANGELOG.md).

---

## Features

- **Extensions** — one *Extensions* screen for installed, browsable, updatable and excluded extensions. Repositories can be added and explored by drill-down tables. *Install everything* installs a repository's extensions from one button, with a review of what is included and skipped. Updates run from a single button in the header, with progress, per-item failures and retry. Extensions can be reviewed for compatibility and run in a Windows AppContainer sandbox by default.
- **Multi-source search** — fans out across enabled providers and streams results as they arrive. Providers are chosen from a mix of reliable, fitting, recent, new and random sources, asked through one steady queue, and ranked by what they actually play. Several searches can run at once in floating *Searches* windows. Search scopes and reusable *source lists* let the user choose which sources a search may ask.
- **Saved sources across providers** — one title's saved sources are shown together, whichever provider they came from.
- **Playback** — inspects each stream and decides how it can play (directly, through an adaptive FFmpeg conversion, or through the native mpv engine). The player has subtitles, audio-track and quality choice, resume, up-next, a minimise mode that keeps a corner player, and source fallback when a link fails. Any local file can be opened with its subtitles beside it.
- **Live TV and radio** (beta, on unless turned off) — an endless list of TV channels and radio stations that loads as you scroll. Filter by country, language, category and source; countries start from your region. Channels of installed extensions appear with their platform, and you can add your own playlists and stream addresses. A single search box finds channels and stations, and a *what is on now and next* line is shown per channel.
- **Torrents and downloads** — several torrent engines (WebTorrent-based streaming with range requests, and more engines that answer), with swarm health and piece planning. A download manager uses aria2c or yt-dlp with verified resume, and series can be downloaded in batches.
- **Metadata** — cast, crew, ratings, trailers and descriptions from keyless catalogues (Wikidata, TVmaze, AniList, Cinemeta, Wikipedia, YouTube for trailers). Titles show what is on screen first, and the rest fills in as it arrives.
- **Library and history** — watch progress, continue watching, saved pages, saved searches, and viewer profiles with optional PIN or password.
- **Settings** — one page with tabs to narrow it, a plain name for every setting, a "what you changed" view with undo, a search, and quick settings.
- **Onboarding** — a first-run dialog asks about regions and languages, Live TV and radio, Stable or Beta updates, and whether to share anonymous usage. A backup found on the computer is offered at the top.
- **Backup, restore and reset** — backups are made and restored from their own dialogs. Restore asks to *Merge* or *Replace*, shows what will change before anything does, and can be undone. Merge brings two copies of a record together. *Reset the app* returns to the first start after a backup of every profile. Backups are compatible with Android CloudStream backups where the formats overlap.
- **Appearance** — *Modern*, light and dark themes, following the system by default.
- **Privacy controls** — incognito mode, an adult-content gate that is off until enabled, and separate, optional diagnostics and usage-analytics switches (see [Privacy and updates](#privacy-and-updates)).

---

## Architecture

```
RENDERER (React 19, TypeScript, desktop/src/)
  App.tsx · views/ (Home, Search, Detail, Library, History, Live, OTT platform, Torrent, Settings)
  components/ (player, extensions, live, search, settings, backup, downloads, regions, …)
        │  contextBridge, allow-listed and typed (desktop/electron/preload.ts)
MAIN PROCESS (desktop/electron/, Electron 43)
  main.ts wires every service as a singleton and registers ~437 ipcMain.handle channels
  ├─ ContentService / SearchSession / PlaybackSession   search → resolve → play
  ├─ PluginManager ── SidecarSupervisor ── JVM sidecar   runs .cs3 extensions (JSON-RPC over stdio)
  │                                        └─ Kotlin provider bridge and android shim (sidecar/)
  ├─ Media engine      probe → decision → direct / ffmpeg transcode / native mpv
  ├─ Torrent engines   WebTorrent + loopback HTTP server, indexer registry, ranker
  ├─ DownloadService   aria2c (RPC) / yt-dlp / direct HTTP, with verified resume
  ├─ Live services     channel lists kept on disk, programme data, regions
  ├─ Backup / reset    backupService, restore plan, user-data reset
  ├─ Telemetry         opt-in diagnostics (Sentry) and usage analytics (relay → GA4)
  └─ Stores            Datastore, LibraryStore, BookmarkStore, historyStore, per-profile data
                       (JSON in the user's app-data folder, per profile)
```

- **Four things change together.** Crossing the process boundary changes (1) the service in `desktop/electron/`, (2) the `ipcMain.handle('ns:name', …)` registration in `main.ts`, (3) the method and type in `preload.ts`, and (4) the caller in `desktop/src/`. `desktop/electron/ipcSurface.test.mts` pins this lexically.
- **Envelopes.** Fallible IPC handlers return `{ ok, error?, …payload }` and do not reject.
- **Shared types** live in `desktop/src/types/` and are imported by both sides on purpose.
- **Network isolation.** All network and media traffic from sources goes through the app's own proxy, so provider headers are applied in the main process and never exposed to the renderer. Local servers (media proxy, torrent server, transcoder) require a random secret in their address.
- **Profiles.** Each viewer profile has its own library, history, settings and backup scope; per-profile storage keys are resolved through `desktop/electron/profiles/`.
- **Extension isolation.** Extensions run in the sidecar process, supervised and restarted by `sidecarSupervisor`. Extension jobs (install, update) are queued and survive a restart.

For the detailed, file-level architecture see [`AGENTS.md`](AGENTS.md) and the domain guides in [`docs/agents/`](docs/agents/).

---

## How the main flows work

1. **Search.** The renderer asks the main process for a search. `SearchSession` picks providers through the provider queue and mix, asks them in parallel with a limit, and streams each result to the UI as it arrives. Results that a provider cannot resolve are reported with a reason, never replaced by placeholder content.
2. **Open a title.** The detail view shows the title first from the catalogue data already at hand. Metadata enrichment, sources and trailers fill in afterwards. Sources from one provider are reused on every page of the title.
3. **Play.** `PlaybackSession` resolves a link, probes it, chooses direct, transcoded or mpv playback, and falls back to another source if the link fails. Resume position, up-next and the minimise corner player are kept per profile.
4. **Extensions.** Adding a repository lists its extensions; installing or updating goes through the job queue and the sidecar. A failed job keeps its reason, and the user can retry it.
5. **Backup and restore.** A backup captures settings, library and theme; a restore is planned first (merge or replace), shows the changes, and writes what was chosen. A restore cut short can be finished or undone.
6. **Reset.** Reset returns the app to its first start after taking a backup of every profile. Downloads and backups are left in place.

---

## Install and run (end users)

Pre-built packages are on the project's GitHub Releases page.

**Requirements (Windows, primary target):** Windows 10 or 11, x64. Java 21 is bundled in full installers; a `--slim` build needs a system Java 21+, ffmpeg and mpv.

1. Download the installer or portable build from the Releases page.
2. Verify the SHA-256 checksum listed with the release if you need to.
3. Launch the app. The first-run dialog asks about regions and languages, Live TV and radio, update channel, and sharing. Nothing extra is installed until you choose.
4. Add extension repositories only from sources you trust and have the right to use.
5. Settings control what is contacted and when: Privacy, Sources and Updates.

Unsigned builds show a Windows SmartScreen warning. The release notes say whether a build is signed.

---

## Build from source (developers)

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 20+ (22 used in CI) | Electron 43 and Vite 8 |
| Bun | current | Package manager and script runner (`bun.lock`) |
| JDK | 21+ | Sidecar build. `bun run setup` can fetch JDK 21 into `tools/toolchain/` |
| Maven | 3.8+ (3.9.9 used) | Sidecar and bridge build. `bun run setup` can fetch it |
| Windows `tar.exe` | built into Windows | Used by packaging |

The setup script never installs anything system-wide or changes PATH; it prints the command instead.

### Fresh clone

```powershell
git clone <this repository> cs3
cd cs3\desktop
bun run setup          # deps, Electron binary, sidecar jar, bridge, optional JDK 21 and Maven
```

`repositories/` (git submodules of community corpora) is not needed to run or develop the app and is empty in a fresh clone. Do not run `git submodule update --init --recursive` unless you need it; it is large and needs SSH access unless you use the HTTPS command in `AGENTS.md`.

### Run in development

```powershell
cd desktop
bun run dev            # Vite and Electron; rebuilds main and preload on change
```

Useful scripts (from `desktop/`):

| Command | What it does |
|---|---|
| `bun run doctor` | Reports what is missing, without changing anything |
| `bun run typecheck` | Typecheck (`tsc -b`). Plain `tsc` checks nothing, because the config is solution-style |
| `bun run build` | `tsc` then `vite build` |
| `bun run electron:build` | Builds the runtimes and the app, then runs electron-builder |
| `bun run dist:win` | Full Windows package in `release/` (installer and portable) |
| `bun run dist:win:fast` | Same, reusing existing sidecar and media runtimes |

Sidecar build (from `sidecar/`): `mvn package`.

---

## Tests and checks

```powershell
cd desktop
bun run test --fast    # the main-process suites CI runs
bun run test           # all main-process suites
bun run test --list    # list the suites and their aliases
bun run test live      # run the suites matching a filter

cd ..\sidecar
mvn test               # JVM sidecar unit tests
```

Some suites are slow or need a real tool: the ffmpeg pipeline and the native mpv suite skip themselves when the tool is absent. Some end-to-end harnesses in `tools/e2e/` need network access and live providers, are not part of CI, and fetch from third-party sites; run them only where you are allowed to. `AGENTS.md` §3 has the test rules.

Before you open a pull request, run the typecheck and `bun run test --fast`, and `mvn test` if you changed the sidecar.

---

## Release and packaging

- **Packaging.** `tools/package/` builds the runtimes, the media runtime, the sidecar, the bridge, the icons and the installers (`build-installer.mjs`), then verifies the package and a smoke run (`verify-package.mjs`, `smoke-package.mjs`).
- **Release workflow.** `.github/workflows/release.yml` builds from the tagged source and runs `verify-release.mjs`. A release run warns, as a note on its page, when optional services are not set up (usage analytics relay, crash reports); those warnings do not fail the run. `beta.yml` builds the beta channel; `ci.yml` runs the checks on every push.
- **Signing.** See [Code signing policy](#code-signing-policy). The process is in [`docs/release/distribution.md`](docs/release/distribution.md).

---

## Repository layout

| Path | Contents |
|---|---|
| `desktop/` | Electron main process (`electron/`), React renderer (`src/`), build, tests and scripts |
| `desktop/electron/` | Services: `cs3/` (extensions, backup, jobs, updates), `media/`, `torrent/`, `download/`, `telemetry/`, `profiles/`, `storage/`, `subtitles/`, `metadata/`, `platform/`, `security/` |
| `desktop/src/` | Renderer: `views/`, `components/` (`live/`, `extensions/`, `settings/`, `player/`, `backup/`, `regions/`, `search/` and others), `types/`, `theme/` |
| `sidecar/` | Java 21 / Maven JVM sidecar that runs extensions, the Kotlin provider bridge (`bridge/`) and the Android shim |
| `tools/` | Packaging (`package/`), telemetry relay and reports (`telemetry/`), e2e and audit harnesses (`e2e/`, `audit/`), toolchain helpers |
| `docs/` | Current guides (`agents/`, `roadmap/`, `CHANGELOG.md`, `release/`, `troubleshooting/`), audits, and the Android-era reference (`PRD/`, `docs_cs3/`) |
| `repositories/` | Optional git submodules (research corpus), empty by default |
| `AGENTS.md` | Developer and AI-agent guide: architecture, rules, commands |
| `PRIVACY.md` | Privacy notice for the optional diagnostics and analytics |
| `LICENSE`, `THIRD-PARTY-NOTICES.md` | GPL-3.0 licence and third-party notices |

---

## Documentation

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Start here for development: commands, architecture, rules, current state |
| [`desktop/README.md`](desktop/README.md) | The desktop package: scripts and directory layout |
| [`docs/agents/`](docs/agents/) | Domain guides: extensions, media, torrents and search, library and UI, design system |
| [`docs/agents/doc-code-conflicts.md`](docs/agents/doc-code-conflicts.md) | Where documents and source code disagree, and what was corrected |
| [`docs/agents/field-notes/`](docs/agents/field-notes/) | Dated post-mortems with the reasoning behind rules |
| [`docs/roadmap/`](docs/roadmap/) | Open work register ([`ROADMAP.md`](docs/roadmap/ROADMAP.md)) and dated plans and specs |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Day-by-day change log |
| [`docs/release/distribution.md`](docs/release/distribution.md) | Signing, notarisation and release process |
| [`docs/troubleshooting/`](docs/troubleshooting/) | Known problems and recovery steps |
| [`docs/PRD/`](docs/PRD/) | Reference specifications, written for the Android-era app; index in `00-index.md` |

Documents under `docs/PRD/` and `docs/docs_cs3/` describe the original Android app and are upstream reference material. Where they disagree with this README or with `AGENTS.md`, the code wins.

---

## Privacy and updates

- **Diagnostics and analytics are optional.** Error reports (Sentry), performance diagnostics and usage analytics can each be turned off in Settings → Privacy. Usage analytics send screens, active time, features used and operation outcomes through a relay (a Google Apps Script that passes on only validated fields) to Google Analytics 4. **Community source ratings** are off until turned on and go to the project's Supabase database; titles, searches, links and viewing history are never sent. The full data categories, recipients and controls are in [`PRIVACY.md`](PRIVACY.md).
- **First-start notice.** The first-run dialog says what is shared, with **Don't share** on the same line. People who update from a version that did not share are shown the same notice once.
- **Incognito mode** stops history, progress and similar records from being written.
- **Adult content is off by default.** It is enabled only by the user, and sharing of analytics pauses while it is on.
- **Sources receive requests.** Searching, resolving or playing contacts the sources you use. Each source applies its own privacy policy.
- **Updates.** The app checks GitHub for new releases and can download them with SHA-256 verification. Stable or Beta is chosen during onboarding. Automatic app and extension updates can be turned off in Settings.

---

## Troubleshooting

<details>
<summary><b>"JVM sidecar failed to start" or "Java 21 required"</b></summary>

The sidecar needs Java 21 or newer. Run `bun run setup` in `desktop/` to fetch a JDK into `tools/toolchain/`, or install [Eclipse Temurin 21](https://adoptium.net/temurin/releases/?version=21) and point `JAVA_HOME` at it. Set `CS3_PREFER_BUNDLED=1` to prefer the app's own copies.
</details>

<details>
<summary><b>"Extension sidecar (cs3-sidecar.jar) is missing"</b></summary>

A fresh clone has no built sidecar. Run `bun run setup` in `desktop/`, or `mvn package` in `sidecar/`.
</details>

<details>
<summary><b>A source fails with 403, a bot check, or a captcha</b></summary>

Some sites use bot protection. The app can open an off-screen browser window to solve a genuine challenge. Blocks and rate limits do not open a browser. If a source keeps failing, disable it or remove it; the app reports the reason rather than showing placeholder results.
</details>

<details>
<summary><b>An extension update or install failed</b></summary>

Open the Extensions screen and look at the failed job. Each failure keeps its reason. Use Retry for that job; a job stopped by a restart or a closed window can be tried again. A check made while offline does not mean "up to date".
</details>

<details>
<summary><b>A restore or reset was interrupted</b></summary>

A restore cut off half way is found again at the next start and can be finished or undone from Settings → Backup. A reset ends either as it was or fresh, never in between.
</details>

<details>
<summary><b>How do I enable adult content?</b></summary>

Adult content is gated and off by default. It can be enabled in Settings. It is never shown without that explicit choice.
</details>

More: [`docs/troubleshooting/`](docs/troubleshooting/).

---

## Contributing

Contributions are welcome. Before you start:

1. Read [`AGENTS.md`](AGENTS.md) and the domain guide for the area you change.
2. Keep changes minimal and in the existing style. Typecheck with `bun run typecheck` and run `bun run test --fast` (and `mvn test` for the sidecar) before opening a pull request.
3. Keep extensions working without modification: do not introduce changes that require `.cs3` authors to change their code.
4. Report unavailable sources with a reason, not with synthetic or placeholder content.
5. Add a short, dated entry to [`docs/CHANGELOG.md`](docs/CHANGELOG.md) for each change to code.
6. Do not add content, links to copyrighted material, or sources whose purpose is piracy. Pull requests that do so will be declined.

---

## Code signing policy

Windows releases are being prepared for free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/). Until that is in place, releases are unsigned and say so in their title.

- Committers and reviewers: [Dipen Parmar](https://github.com/dipenparmar12)
- Approvers: [Dipen Parmar](https://github.com/dipenparmar12)

Signed files are built by this repository's [release workflow](.github/workflows/release.yml) from the tagged source, and every signing request is approved by hand.

---

## Licence and credits

- **Licence:** GNU General Public License v3.0 (GPL-3.0). See [`LICENSE`](LICENSE). This software comes with **no warranty**, as stated in the GPL and in the disclaimer above. Bundled FFmpeg builds are GPL.
- **Upstream:** [CloudStream 3](https://github.com/recloudstream/cloudstream) by Lagradost and contributors.
- **Third-party libraries:** see [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md). Notable projects include dex2jar, Electron, React, Vite, FFmpeg, mpv, WebTorrent and aria2.
