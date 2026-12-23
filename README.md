# CloudStream 3 Desktop

A Windows-first desktop application that runs the [CloudStream 3](https://github.com/recloudstream/cloudstream) (Android, Kotlin) extension ecosystem on Electron, React 19 and TypeScript, with an out-of-process JVM sidecar for the extensions.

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
- [How it works](#how-it-works)
- [Install and run (end users)](#install-and-run-end-users)
- [Build from source (developers)](#build-from-source-developers)
- [Tests](#tests)
- [Repository layout](#repository-layout)
- [Documentation](#documentation)
- [Privacy and updates](#privacy-and-updates)
- [Troubleshooting](#troubleshooting)
- [Contributing](#contributing)
- [Licence and credits](#licence-and-credits)

---

## What it is

CloudStream 3 is an Android app that ships with no content. Users install modular **extensions** (`.cs3` packages written by community developers) that know how to search and resolve links on third-party sites.

CloudStream 3 Desktop keeps that extension model working on desktop computers, without asking extension authors to change anything:

- `.cs3` files are ZIP archives of Android DEX bytecode. The app translates that bytecode to JVM bytecode and runs it in a separate JVM process (the *sidecar*), so a misbehaving extension cannot take the window down.
- The user interface, library, search, player, downloads and settings are native to the desktop.

Design principle: **the Android implementation defines expected behaviour; the Electron implementation defines desktop delivery.**

---

## Features

- **Extension compatibility** — installs and runs `.cs3` extensions from repositories the user adds, through a DEX → JVM translator and a compatibility shim layer. Extensions run in a Windows AppContainer sandbox by default.
- **Multi-source search** — fans out across enabled sources and streams results as they arrive. Search scopes and reusable *source lists* let the user choose which sources a search may ask.
- **Playback** — inspects each stream, decides how it can be played (directly, through an adaptive FFmpeg conversion, or through the native mpv engine), and shows a player with subtitles, audio-track choice, quality choice and resume.
- **Torrents and downloads** — WebTorrent streaming with range requests, and a download manager that uses aria2c or yt-dlp with verified resume.
- **Metadata** — cast, crew, ratings and descriptions from several keyless catalogues (Wikidata, TVmaze, AniList, Cinemeta, Wikipedia).
- **Library and history** — watch progress, continue watching, saved pages, saved searches, and viewer profiles with optional PIN or password.
- **Privacy controls** — incognito mode, an adult-content gate that is off until enabled, and separate, optional diagnostics switches (see [Privacy and updates](#privacy-and-updates)).
- **Backup** — exports and imports settings and library data in a format compatible with Android CloudStream backups.

---

## How it works

```
Renderer (React 19, src/)
        │  typed, allow-listed IPC (electron/preload.ts)
Main process (electron/)
  ├─ ContentService / SearchSession / PlaybackSession   search → resolve → play
  ├─ PluginManager ── SidecarSupervisor ── JVM sidecar   runs .cs3 extensions (JSON-RPC over stdio)
  ├─ Media engine     ffprobe → decision → ffmpeg / direct / mpv
  ├─ TorrentEngine    WebTorrent + loopback HTTP server
  ├─ DownloadService  aria2c / yt-dlp
  └─ Datastore, LibraryStore, BookmarkStore      local JSON storage in the user's app-data folder
```

- All network and media traffic from sources goes through the app's own proxy, so provider headers are applied in the main process and never exposed to the renderer.
- Local servers (media proxy, torrent server, transcoder) require a random secret in their address.

For the detailed architecture see [`AGENTS.md`](AGENTS.md) and the domain guides in [`docs/agents/`](docs/agents/).

---

## Install and run (end users)

Pre-built packages, when published, are on the project's GitHub Releases page.

**Requirements (Windows, primary target):** Windows 10 or 11, x64. Java 21 is bundled in full installers; a `--slim` build needs a system Java 21+, ffmpeg and mpv.

1. Download the installer or portable build from the Releases page.
2. Verify the SHA-256 checksum listed with the release if you need to.
3. Launch the app. On first run, choose the regions and languages you want. Nothing is installed until you choose.
4. Add extension repositories only from sources you trust and have the right to use.
5. Settings → Privacy, Sources and Updates control what is contacted and when.

Unsigned builds show a Windows SmartScreen warning. The release notes say whether a build is signed.

---

## Build from source (developers)

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | 20+ (22 used in CI) | Electron and Vite |
| Bun | current | Package manager and script runner (`bun.lock`) |
| JDK | 21+ | Sidecar build. `bun run setup` can fetch JDK 21 into `tools/toolchain/` |
| Maven | 3.8+ (3.9.9 used) | Sidecar and bridge build. `bun run setup` can fetch it |
| Windows `tar.exe` | built into Windows | Used by packaging |

Never installed system-wide or added to PATH by the setup script; it prints the command instead.

### Fresh clone

```powershell
git clone <this repository> cs3
cd cs3
cd desktop
bun run setup          # deps, Electron binary, sidecar jar, bridge, optional JDK 21 and Maven
```

`repositories/` (git submodules of community corpora) are not needed to run or develop the app and are empty in a fresh clone. Do not run `git submodule update --init --recursive` unless you need them; it is large, and needs SSH access unless you use the HTTPS command in `AGENTS.md`.

### Run in development

```powershell
cd desktop
bun run dev            # Vite on :5173 and Electron; rebuilds main and preload on change
```

Other useful scripts (from `desktop/`):

| Command | What it does |
|---|---|
| `bun run doctor` | Reports what is missing, without changing anything |
| `node_modules/.bin/tsc -b` | Typecheck. Use this; plain `tsc` checks nothing (solution-style config) |
| `bun run build` | `tsc -b` then `vite build` |
| `bun run dist:win` | Full Windows package in `release/` (installer and portable) |
| `bun run dist:win:fast` | Same, reusing existing sidecar and media runtimes |

Sidecar build (from `sidecar/`): `mvn package`.

### Tests

```powershell
cd desktop
bun run test --fast    # main-process suites that CI runs (247 suites, ~66 s measured 2026-10-08)
bun run test           # all main-process suites (249 suites)
bun run test --list    # list the suites and presets

cd ..\sidecar
mvn test               # JVM sidecar unit tests (61 test methods)
```

Some end-to-end harnesses need network access and live providers and are not part of CI. They are described in `AGENTS.md` §3.1. Those harnesses fetch from third-party sites; run them only where you are allowed to.

---

## Repository layout

| Path | Contents |
|---|---|
| `desktop/` | Electron main process (`electron/`), React renderer (`src/`), build and tests |
| `sidecar/` | Java 21 / Maven JVM sidecar that runs extensions, plus the Kotlin provider bridge |
| `tools/` | Packaging (`tools/package/`), e2e and audit harnesses, toolchain helpers |
| `docs/` | PRDs, domain guides, field notes, audits, roadmap and changelog |
| `repositories/` | Optional git submodules (research corpus), empty by default |
| `AGENTS.md` | Developer and AI-agent guide: architecture, rules, commands |
| `PRIVACY.md` | Privacy notice for the optional diagnostics and analytics |
| `LICENSE`, `THIRD-PARTY-NOTICES.md` | GPL-3.0 licence and third-party notices |

---

## Documentation

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Start here for development: commands, architecture, rules |
| [`docs/agents/`](docs/agents/) | Domain guides: extensions, media, torrents and search, library and UI, design system |
| [`docs/agents/doc-code-conflicts.md`](docs/agents/doc-code-conflicts.md) | Where documents and source code disagree, and what was corrected |
| [`docs/agents/field-notes/`](docs/agents/field-notes/) | Dated post-mortems with the reasoning behind rules |
| [`docs/roadmap/ROADMAP.md`](docs/roadmap/ROADMAP.md) | Open work register |
| [`docs/CHANGELOG.md`](docs/CHANGELOG.md) | Day-by-day change log |
| [`docs/release/distribution.md`](docs/release/distribution.md) | Signing, notarisation and release process |
| [`docs/troubleshooting/`](docs/troubleshooting/) | Known problems and recovery steps |
| [`docs/PRD/`](docs/PRD/) | Reference specifications (Android-era), with the index in `00-index.md` |

Some files under `docs/docs_cs3/` describe the original Android app and are upstream reference material, not this project's behaviour.

---

## Privacy and updates

- **Diagnostics and analytics are optional.** Error reports, performance diagnostics and usage analytics can each be turned off in Settings → Privacy. The full data categories, recipients and controls are in [`PRIVACY.md`](PRIVACY.md).
- **Incognito mode** stops history, progress and similar records from being written.
- **Adult content is off by default.** It is enabled only by the user, and sharing of analytics pauses while it is on.
- **Sources receive requests.** Searching, resolving or playing contacts the sources you use. Each source applies its own privacy policy.
- **Updates.** The app checks GitHub for new releases and can download them with SHA-256 verification. Automatic app and extension updates can be turned off in Settings.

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
<summary><b>How do I enable adult content?</b></summary>

Adult content is gated and off by default. It can be enabled in Settings. It is never shown without that explicit choice.
</details>

More: [`docs/troubleshooting/`](docs/troubleshooting/).

---

## Contributing

Contributions are welcome. Before you start:

1. Read [`AGENTS.md`](AGENTS.md) and the domain guide for the area you change.
2. Keep changes minimal and in the existing style. Typecheck with `node_modules/.bin/tsc -b` and run `bun run test --fast` (and `mvn test` for the sidecar) before opening a pull request.
3. Keep extensions working without modification: do not introduce changes that require `.cs3` authors to change their code.
4. Report unavailable sources with a reason, not with synthetic or placeholder content.
5. Do not add content, links to copyrighted material, or sources whose purpose is piracy. Pull requests that do so will be declined.

---

## Code signing policy

Windows releases are being prepared for free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/). Until that is in place, releases are unsigned and say so in their title.

- Committers and reviewers: [Dipen Parmar](https://github.com/dipenparmar12)
- Approvers: [Dipen Parmar](https://github.com/dipenparmar12)

Signed files are built by this repository's [release workflow](.github/workflows/release.yml) from the tagged source, and every signing request is approved by hand.

---

## Licence and credits

- **Licence:** GNU General Public License v3.0 (GPL-3.0). See [`LICENSE`](LICENSE). This software comes with **no warranty**, as stated in the GPL and in the disclaimer above.
- **Upstream:** [CloudStream 3](https://github.com/recloudstream/cloudstream) by Lagradost and contributors.
- **Third-party libraries:** see [`THIRD-PARTY-NOTICES.md`](THIRD-PARTY-NOTICES.md). Notable projects include dex2jar, Electron, React, Vite, FFmpeg, mpv, WebTorrent and aria2.
